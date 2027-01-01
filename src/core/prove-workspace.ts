import { execFile } from "node:child_process";
import { constants, type Dirent } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, readdir, realpath, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { claim, removeLeftCopies } from "./temporary-copies.js";
import { detectTestCommands } from "./test-command.js";
import { run, type Exec } from "./verified-loop.js";

/** Temporary copies of a repository in which `anvil prove` and `anvil mutate` run the project's tests. */
export interface WorkspaceOptions {
  /** Any folder inside the repository; commands run in the same folder of the copy. */
  root: string;
  /** Commit the change started from. */
  base: string;
  /** Runs in every copy before the tests, for example a build. */
  setup?: string | undefined;
  timeoutMs?: number | undefined;
  onStep?: ((message: string) => void) | undefined;
  /** Stops the running command; the copies are still removed. */
  signal?: AbortSignal | undefined;
}

export interface Change {
  status: string;
  from: string;
  to: string;
}

export interface Workspace {
  top: string;
  /** The folder of `root` inside the repository. */
  folder: string;
  base: string;
  /** The working tree as it is now, also the part that is not committed yet. */
  tree: string;
  changes: Change[];
  git: (cwd: string, args: string[], extra?: NodeJS.ProcessEnv) => Promise<string>;
  copy: (name: string, commit: string) => Promise<string>;
  shell: (at: string, line: string, limitMs?: number) => Promise<Exec>;
  /** Runs the setup command. Throws a SetupError when it fails. */
  prepare: (at: string, quiet?: boolean) => Promise<void>;
  close: () => Promise<void>;
}

const exec = promisify(execFile);
/** Folders that hold installed packages. They are not in git, so a fresh copy does not have them. */
const PACKAGES = ["node_modules", ".venv", "venv", "vendor"];

export const posix = (file: string) => file.split(path.sep).join("/");
const exists = (file: string) =>
  lstat(file).then(
    () => true,
    () => false
  );

export const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

/** The last lines of the output, without colours. */
export function tail(output: string, lines = 25): string {
  return output.replace(ANSI, "").trimEnd().split(/\r?\n/).slice(-lines).join("\n");
}

/** Variables such as GIT_DIR point at the caller's repository when ANVIL runs inside a Git hook. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key)) env[key] = undefined;
  return env;
}

export class SetupError extends Error {
  constructor(readonly result: Exec) {
    super("setup failed");
  }
}

export async function commandFor(root: string): Promise<string | undefined> {
  const found = (await detectTestCommands(root))[0];
  return found?.command.map((part) => (/^[\w@%+=:,./-]+$/.test(part) ? part : JSON.stringify(part))).join(" ");
}

export async function openWorkspace(options: WorkspaceOptions): Promise<Workspace> {
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  const step = options.onStep ?? (() => undefined);
  const env = cleanEnv();
  const temporary = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-prove-")));
  const start = await realpath(options.root);
  const copies: string[] = [];
  let top = start;

  const git = async (cwd: string, args: string[], extra: NodeJS.ProcessEnv = {}) => {
    const hooks = `core.hooksPath=${path.join(temporary, "no-hooks")}`;
    try {
      // anvil-disable-next-line ANVIL-R002 -- fixed "git" binary, argument array, no shell
      const { stdout } = await exec("git", ["-c", hooks, ...args], {
        cwd,
        env: { ...process.env, ...env, ...extra },
        maxBuffer: 256 * 1024 * 1024,
        windowsHide: true,
      });
      return stdout;
    } catch (error) {
      const failure = error as NodeJS.ErrnoException & { stderr?: string };
      if (failure.code === "ENOENT") throw new Error("Git is not installed or is missing from PATH.");
      throw new Error(`git ${args[0]} failed: ${tail(failure.stderr || failure.message, 3)}`);
    }
  };
  const close = async () => {
    for (const at of copies) await git(top, ["worktree", "remove", "--force", at]).catch(() => undefined);
    await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    if (copies.length) await git(top, ["worktree", "prune"]).catch(() => undefined);
  };

  try {
    top = await realpath((await git(start, ["rev-parse", "--show-toplevel"])).trim());
    await claim(temporary);
    const left = await removeLeftCopies(top, git);
    if (left.length)
      step(`Removed ${left.length} temporary cop${left.length === 1 ? "y" : "ies"} of a run that was stopped`);
    const folder = path.relative(top, start);
    const base = (await git(top, ["rev-parse", "--verify", "--end-of-options", `${options.base}^{commit}`])).trim();
    const index = { GIT_INDEX_FILE: path.join(temporary, "index") };
    await git(top, ["read-tree", "HEAD"], index);
    await git(top, ["add", "-A"], index);
    const tree = (await git(top, ["write-tree"], index)).trim();
    const fields = (await git(top, ["diff", "--name-status", "-z", "-M", base, tree])).split("\0");
    const changes: Change[] = [];
    for (let i = 0; i < fields.length - 1;) {
      const status = fields[i++]![0]!;
      const from = fields[i++]!;
      changes.push({ status, from, to: status === "R" || status === "C" ? fields[i++]! : from });
    }

    const copy = async (name: string, commit: string) => {
      const at = path.join(temporary, name);
      copies.push(at);
      await git(top, ["worktree", "add", "-q", "--detach", at, base]);
      if (commit !== base) await git(at, ["read-tree", "-u", "--reset", commit]);
      await linkPackages(top, at, folder);
      return at;
    };
    const environment = (at: string): NodeJS.ProcessEnv => ({
      ...env,
      CI: "1",
      FORCE_COLOR: "0",
      // An editable install points at the original folder; these come before it.
      PYTHONPATH: [path.join(at, folder, "src"), path.join(at, folder), process.env.PYTHONPATH]
        .filter(Boolean)
        .join(path.delimiter),
      PYTHONDONTWRITEBYTECODE: "1",
    });
    const shell = async (at: string, line: string, limitMs = timeoutMs) => {
      options.signal?.throwIfAborted();
      const result = await run(line, [], {
        cwd: path.join(at, folder),
        timeoutMs: limitMs,
        shell: true,
        env: environment(at),
        ...(options.signal ? { signal: options.signal } : {}),
      });
      options.signal?.throwIfAborted();
      return result;
    };
    const prepare = async (at: string, quiet = false) => {
      if (!options.setup) return;
      if (!quiet) step(`Run setup: ${options.setup}`);
      const result = await shell(at, options.setup);
      if (result.exitCode !== 0) throw new SetupError(result);
    };
    return { top, folder, base, tree, changes, git, copy, shell, prepare, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Makes the installed packages of the original folder available in a copy, without copying them. */
async function linkPackages(top: string, copy: string, folder: string): Promise<void> {
  const folders = new Set<string>(["", folder]);
  const walk = async (relative: string, depth: number) => {
    let entries: Dirent[];
    try {
      entries = await readdir(path.join(top, relative), { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((e) => PACKAGES.includes(e.name))) folders.add(relative);
    if (depth === 0) return;
    for (const entry of entries)
      if (entry.isDirectory() && !entry.name.startsWith(".") && !PACKAGES.includes(entry.name))
        await walk(path.join(relative, entry.name), depth - 1);
  };
  await walk("", 3);
  for (const relative of folders)
    for (const name of PACKAGES) {
      const from = path.join(top, relative, name);
      const to = path.join(copy, relative, name);
      if (!(await exists(from)) || (await exists(to)) || !(await exists(path.dirname(to)))) continue;
      if (name === "node_modules") await linkModules(from, to, top, copy);
      else if (name === "vendor")
        // Composer works out the project folder from where vendor/ really is.
        await cp(from, to, { recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true });
      else await link(from, to);
    }
}

async function link(target: string, at: string): Promise<void> {
  await symlink(target, at, "junction");
}

/** One link per package, so that a package of this repository (a workspace) leads to the copy. */
async function linkModules(from: string, to: string, top: string, copy: string): Promise<void> {
  await mkdir(to);
  for (const entry of await readdir(from, { withFileTypes: true })) {
    // Caches such as .vite belong to the original.
    if (/^\.(?!bin$|pnpm$)/.test(entry.name)) continue;
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory() && entry.name.startsWith("@")) {
      await linkModules(source, target, top, copy);
      continue;
    }
    if (entry.isSymbolicLink()) {
      const real = await realpath(source).catch(() => undefined);
      if (!real) continue;
      const inside = path.relative(top, real);
      const workspace =
        !inside.startsWith("..") && !path.isAbsolute(inside) && !inside.split(path.sep).includes("node_modules");
      await link(workspace ? path.join(copy, inside) : real, target);
    } else if (entry.isDirectory()) await link(source, target);
  }
}
