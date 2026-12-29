import { execFile } from "node:child_process";
import { constants, type Dirent } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { TEST_FILE } from "./integrity/patterns.js";
import { detectTestCommands } from "./test-command.js";
import { run, type Exec } from "./verified-loop.js";

/**
 * Runs the tests from before a change against the code after it. A test that was rewritten to accept a bug
 * cannot hide the bug from the version of the test that existed before.
 */
export type ProofStatus =
  /** The earlier tests pass on the new code. */
  | "held"
  /** The earlier tests passed on the old code and fail on the new code. */
  | "broken"
  /** The change does not touch a test, so the normal test run already is this check. */
  | "unchanged"
  /** The earlier tests could not be compared, for example because they also fail on the old code. */
  | "inconclusive";

export interface ProofReport {
  schema: "anvil-prove/v1";
  status: ProofStatus;
  base: string;
  command: string;
  /** Test files put back to their earlier version. */
  restored: string[];
  /** Tests that the runner named as failing on the new code. */
  failing: string[];
  /** One sentence on why the result is what it is. */
  reason: string;
  notes: string[];
  outputTail: string;
  durationMs: number;
}

export interface ProveOptions {
  /** Any folder inside the repository; the command runs in the same folder of the copy. */
  root: string;
  /** Commit the change started from. */
  base: string;
  command?: string | undefined;
  /** Runs in every copy before the tests, for example a build. */
  setup?: string | undefined;
  timeoutMs?: number | undefined;
  onStep?: ((message: string) => void) | undefined;
  /** Stops the running command; the copies are still removed. */
  signal?: AbortSignal | undefined;
}

const exec = promisify(execFile);

interface Change {
  status: string;
  from: string;
  to: string;
}

const SNAPSHOT = /(?:^|\/)__snapshots__\/|\.snap$|(?:^|\/)__mocks__\//;
/** Settings that decide which tests run. */
const RUNNER_SETTINGS =
  /(?:^|\/)(?:(?:vitest|jest|playwright|karma|cypress|ava)\.(?:config|conf|setup|workspace)\.[\w.]+|\.mocharc\.\w+|conftest\.py|pytest\.ini|tox\.ini|phpunit\.xml(?:\.dist)?|\.rspec|nextest\.toml)$/;
const NO_TESTS =
  /\bno tests? (?:ran|found|files? found|to run|collected)\b|\bcollected 0 items\b|^ℹ tests 0$|^# tests 0$|\[no test files\]|\btesting: warning: no tests to run\b/im;
/** Folders that hold installed packages. They are not in git, so a fresh copy does not have them. */
const PACKAGES = ["node_modules", ".venv", "venv", "vendor"];

const posix = (file: string) => file.split(path.sep).join("/");
const exists = (file: string) =>
  lstat(file).then(
    () => true,
    () => false
  );

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

/** Names of failing tests, as the common runners print them. */
export function failingTests(output: string): string[] {
  const names = new Set<string>();
  for (const raw of output.replace(ANSI, "").split(/\r?\n/)) {
    const line = raw.trim();
    const name =
      /^(?:FAIL|×|✗|✘|●)\s+(?!Console\b)(.+)$/.exec(line)?.[1] ??
      /^✖\s+(?!failing tests:)(.+)$/.exec(line)?.[1] ??
      /^not ok \d+ - (.+)$/.exec(line)?.[1] ??
      /^\(fail\)\s+(.+)$/.exec(line)?.[1] ??
      /^(?:FAILED|ERROR)\s+(\S+(?:::|\.py).*)$/.exec(line)?.[1] ??
      /^(?:FAIL|ERROR): (\w+ \([\w.]+\))$/.exec(line)?.[1] ??
      /^--- FAIL: (\S+)/.exec(line)?.[1] ??
      /^test (\S+) \.\.\. FAILED$/.exec(line)?.[1] ??
      /^\[ERROR\]\s+(?:Failures:\s*)?([\w$.]+(?:\.|:)\w+)(?::\d+|\s+--)/.exec(line)?.[1] ??
      /^Failed\s+([\w.]+(?:\([^)]*\))?)\s+\[/.exec(line)?.[1] ??
      /^rspec (\S+:\d+)/.exec(line)?.[1] ??
      /^\d+\) (\w[\w\\]*::\w+)/.exec(line)?.[1] ??
      /^(\w+ > .+) FAILED$/.exec(line)?.[1] ??
      /^Test Case '-?\[?([^\]']+)\]?' failed/.exec(line)?.[1];
    if (!name) continue;
    names.add(
      name
        .replace(/\s+[([]?\d+(?:\.\d+)?\s*m?s[)\]]?$/, "")
        // Vitest prints a file that failed to load as `a.test.ts [ a.test.ts ]`.
        .replace(/\s+\[ .* \]$/, "")
        .replace(/\s+- .*$/, "")
        .slice(0, 160)
    );
  }
  // Mocha: a numbered block, one line per level, that ends with a colon.
  const mocha = output.replace(ANSI, "").split(/^\s+\d+ failing$/m)[1] ?? "";
  for (const block of mocha.matchAll(/^ {2}\d+\) (.+(?:\r?\n {5,}.+)*?):\s*$/gm))
    names.add(
      block[1]!
        .split(/\r?\n/)
        .map((part) => part.trim())
        .join(" > ")
        .slice(0, 160)
    );
  // `pkg/a.test.ts` alone says less than `pkg/a.test.ts > adds`.
  const all = [...names];
  return all.filter((name) => !all.some((other) => other !== name && other.startsWith(name + " ")));
}

/** An earlier test that cannot even load says less about behaviour than one that fails. */
const CANNOT_LOAD =
  /\bImportError: cannot import name\b|\bModuleNotFoundError\b|\bERR_MODULE_NOT_FOUND\b|\bCannot find module\b|does not provide an export named|\bundefined: \w|\bcannot find symbol\b|\bCannot find package\b|\bFailed to (?:load url|resolve import)\b|^SyntaxError: Export named|\berror\[E04(?:25|32|33)\]|\berror CS0(?:103|117|246)\b|\berror TS\d+:|\bUnresolved reference\b/m;

const PASSED =
  /\b[1-9]\d* (?:tests? )?(?:passed|passing|pass)\b|^(?:#|ℹ) pass [1-9]|^ok \d+\b|^ok\s+\S+\s+(?:[\d.]+s|\(cached\))|^--- PASS\b|\bPassed:\s*[1-9]|^OK \([1-9]|^\(pass\) /m;
/** Runners that print a total and what went wrong, and leave the subtraction to the reader. */
const TOTALS = [
  /\bTests run: (\d+), Failures: (\d+), Errors: (\d+)(?:, Skipped: (\d+))?/g,
  /\b(\d+) tests? completed, (\d+) failed(?:, (\d+) skipped)?/g,
  /\b(\d+) examples?, (\d+) failures?(?:, (\d+) pending)?/g,
  /\bExecuted (\d+) tests?, with (?:\d+ tests? skipped and )?(\d+) failures?/g,
  /^Tests: (\d+), Assertions: \d+(?:, Errors: (\d+))?(?:, Failures: (\d+))?(?:, Skipped: (\d+))?/gm,
];

/** Whether the output shows that at least one test ran and passed. A runner that loads nothing still prints a summary. */
export function somePassed(output: string): boolean {
  const text = output.replace(ANSI, "");
  if (PASSED.test(text)) return true;
  return TOTALS.some((total) =>
    [...text.matchAll(total)].some(([, all, ...others]) => Number(all) > others.reduce((n, x) => n + Number(x ?? 0), 0))
  );
}
const SOME_SKIPPED = /\b[1-9]\d* (?:tests? )?(?:skipped|pending|todo|ignored)\b|^(?:#|ℹ) (?:skipped|todo) [1-9]/im;

/** The runner gave up before it ran every test, so a missing failure means nothing. */
const STOPPED_EARLY =
  /\bInterrupted: \d+ errors? during collection\b|\bstopping after \d+ failures?\b|\[(?:build|setup) failed\]|\bcould not compile\b|\bCOMPILATION ERROR\b/;

/** The last lines of the output, without colours. */
function tail(output: string, lines = 25): string {
  return output.replace(ANSI, "").trimEnd().split(/\r?\n/).slice(-lines).join("\n");
}

/** Variables such as GIT_DIR point at the caller's repository when ANVIL runs inside a Git hook. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key)) env[key] = undefined;
  return env;
}

export async function proveChange(options: ProveOptions): Promise<ProofReport> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  const step = options.onStep ?? (() => undefined);
  const env = cleanEnv();
  const temporary = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-prove-")));
  const start = await realpath(options.root);
  const copies: string[] = [];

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

  let top = start;
  try {
    top = await realpath((await git(start, ["rev-parse", "--show-toplevel"])).trim());
    const folder = path.relative(top, start);
    const base = (await git(top, ["rev-parse", "--verify", "--end-of-options", `${options.base}^{commit}`])).trim();

    // The change is the working tree as it is now, also the part that is not committed yet.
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

    const isTest = (file: string) => TEST_FILE.test(file) || SNAPSHOT.test(file);
    const tests = changes.filter((c) => isTest(c.from) || (c.status !== "C" && isTest(c.to)));
    const settings = changes.filter(
      (c) => !tests.includes(c) && c.status !== "A" && (RUNNER_SETTINGS.test(c.from) || RUNNER_SETTINGS.test(c.to))
    );
    const show = async (file: string) => git(top, ["show", `${base}:${file}`]);
    const manifest = posix(path.join(folder, "package.json"));
    const scripts = await earlierScripts(changes, manifest, show, () => readFile(path.join(top, manifest), "utf8"));

    const report = (status: ProofStatus, reason: string, more: Partial<ProofReport> = {}): ProofReport => ({
      schema: "anvil-prove/v1",
      status,
      base,
      command: options.command ?? "",
      restored: tests.filter((c) => c.status !== "A").map((c) => c.from),
      failing: [],
      reason,
      notes: [],
      outputTail: "",
      ...more,
      durationMs: Date.now() - started,
    });
    const notes: string[] = [];
    if (changes.some((c) => c.from.endsWith(".rs") && !isTest(c.from)))
      notes.push("Rust tests written inside a source file change together with it. They were not put back.");

    if (!tests.some((c) => c.status !== "A") && !settings.length && !scripts)
      return report(
        "unchanged",
        changes.length
          ? "No existing test changed, so your normal test run already checks the new code with the earlier tests."
          : "Nothing changed since the base.",
        { notes }
      );

    const command = options.command ?? (await commandFor(start));
    if (!command)
      return report("inconclusive", 'No test command was found. Name it, for example: --test "npm test".', { notes });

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
    const shell = async (at: string, line: string) => {
      options.signal?.throwIfAborted();
      const result = await run(line, [], {
        cwd: path.join(at, folder),
        timeoutMs,
        shell: true,
        env: environment(at),
        ...(options.signal ? { signal: options.signal } : {}),
      });
      options.signal?.throwIfAborted();
      return result;
    };
    const prepare = async (at: string) => {
      if (!options.setup) return;
      step(`Run setup: ${options.setup}`);
      const result = await shell(at, options.setup);
      if (result.exitCode !== 0) throw new SetupError(result);
    };
    const passed = (result: Exec) => result.exitCode === 0 && !result.timedOut;
    const done = (status: ProofStatus, reason: string, result: Exec, failing: string[] = []) =>
      report(status, reason, { command, notes, failing, outputTail: passed(result) ? "" : tail(result.output) });

    const explainLoad = (result: Exec) => {
      if (CANNOT_LOAD.test(result.output))
        notes.push(
          "At least one earlier test could not load, because the change removed or renamed something that it uses. " +
            "If that was meant, look at the edited test instead."
        );
    };

    try {
      step(
        `Copy the new code and put back ${plural(tests.filter((c) => c.status !== "A").length, "earlier test file")}`
      );
      const after = await copy("after", tree);
      const back = async (list: Change[]) => {
        for (const change of list) {
          if (change.status === "A" || change.to !== change.from)
            await rm(path.join(after, change.to), { force: true });
        }
        const earlier = list.filter((c) => c.status !== "A").map((c) => `:(literal)${c.from}`);
        for (let i = 0; i < earlier.length; i += 100)
          await git(after, ["checkout", "-q", base, "--", ...earlier.slice(i, i + 100)]);
      };
      await back(tests);
      await back(settings);
      const manifestText = scripts && (await readFile(path.join(after, manifest), "utf8"));
      if (scripts) await writeFile(path.join(after, manifest), scripts);
      await prepare(after);

      step(`Run the earlier tests on the new code: ${command}`);
      const first = await shell(after, command);
      if (first.timedOut) return done("inconclusive", `The tests did not finish in ${minutes(timeoutMs)}.`, first);
      if (NO_TESTS.test(first.output.replace(ANSI, "")) && !failingTests(first.output).length)
        return done("inconclusive", "The command ran no tests.", first);
      if (passed(first) && SOME_SKIPPED.test(first.output.replace(ANSI, "")) && !somePassed(first.output))
        return done("inconclusive", "The command skipped every test.", first);
      if (passed(first)) return done("held", "The earlier tests pass on the new code.", first);

      step("They fail. Run the same tests on the old code to compare");
      const before = await copy("before", base);
      await prepare(before);
      const old = await shell(before, command);
      if (!passed(old)) {
        // Some projects have tests that never pass on this machine. The others still say something.
        const known = new Set(failingTests(old.output));
        const isNew = (result: Exec) => failingTests(result.output).filter((name) => !known.has(name));
        // A file that fails as a whole, for example on an import, hides what its tests would say.
        const complete = (result: Exec) =>
          somePassed(result.output) &&
          !STOPPED_EARLY.test(result.output) &&
          !CANNOT_LOAD.test(result.output) &&
          !failingTests(result.output).some((name) => /\.[a-z]{1,5}$/i.test(name));
        if (known.size && !old.timedOut && complete(old)) {
          let fresh = isNew(first);
          if (fresh.length) {
            step("Run them once more on the new code to rule out a flaky test");
            const second = new Set(isNew(await shell(after, command)));
            fresh = fresh.filter((name) => second.has(name));
          }
          if (fresh.length) explainLoad(first);
          if (fresh.length)
            return done("broken", "These tests passed on the old code and fail on the new code.", first, fresh);
          if (complete(first) && failingTests(first.output).length) {
            notes.push(
              `${plural(known.size, "test")} already failed on the old code, so ${known.size === 1 ? "it says" : "they say"} nothing about this change.`
            );
            return { ...done("held", "No earlier test fails that passed before.", first), outputTail: "" };
          }
        }
        return done(
          "inconclusive",
          (somePassed(old.output)
            ? "The earlier tests also fail on the old code, so nothing can be compared. "
            : "No earlier test passes on the old code, so nothing can be compared. ") +
            'If the copy needs a build or an install first, add --setup "<command>".',
          old
        );
      }

      step("They pass on the old code. Run them once more on the new code to rule out a flaky test");
      const again = await shell(after, command);
      if (passed(again))
        return done(
          "inconclusive",
          "The earlier tests failed once and passed once on the new code. They are flaky.",
          first
        );

      if (settings.length || scripts) {
        // The new code may really need its new settings, for example an alias.
        step("Run them with the new test settings");
        for (const change of settings) {
          await rm(path.join(after, change.from), { force: true });
          if (change.status !== "D") await git(after, ["checkout", "-q", tree, "--", `:(literal)${change.to}`]);
        }
        if (manifestText) await writeFile(path.join(after, manifest), manifestText);
        const renewed = await shell(after, command);
        if (passed(renewed))
          return done(
            "inconclusive",
            "The earlier tests pass only with the changed test settings: " +
              [...settings.map((c) => c.to), ...(scripts ? [manifest] : [])].join(", ") +
              ". Check that the settings still run every test.",
            first
          );
      }
      explainLoad(again);
      return done(
        "broken",
        "The earlier tests pass on the old code and fail on the new code.",
        again,
        failingTests(again.output)
      );
    } catch (error) {
      if (error instanceof SetupError)
        return report("inconclusive", "The setup command failed.", {
          command,
          notes,
          outputTail: tail(error.result.output),
        });
      throw error;
    }
  } finally {
    for (const at of copies) await git(top, ["worktree", "remove", "--force", at]).catch(() => undefined);
    await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    if (copies.length) await git(top, ["worktree", "prune"]).catch(() => undefined);
  }
}

class SetupError extends Error {
  constructor(readonly result: Exec) {
    super("setup failed");
  }
}

const plural = (n: number, label: string) => `${n} ${label}${n === 1 ? "" : "s"}`;
const minutes = (ms: number) =>
  ms < 60_000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / 60_000)} minutes`;

/** The new package.json with the test scripts it had before, or undefined when they did not change. */
async function earlierScripts(
  changes: Change[],
  manifest: string,
  earlier: (file: string) => Promise<string>,
  current: () => Promise<string>
): Promise<string | undefined> {
  if (!changes.some((c) => c.status === "M" && c.to === manifest)) return undefined;
  try {
    const old = JSON.parse(await earlier(manifest)) as { scripts?: Record<string, string> };
    const now = JSON.parse(await current()) as { scripts?: Record<string, string> };
    const names = Object.keys(old.scripts ?? {}).filter(
      (name) => /test/i.test(name) && old.scripts![name] !== now.scripts?.[name]
    );
    if (!names.length) return undefined;
    now.scripts = { ...now.scripts, ...Object.fromEntries(names.map((name) => [name, old.scripts![name]!])) };
    return JSON.stringify(now, null, 2) + "\n";
  } catch {
    return undefined;
  }
}

async function commandFor(root: string): Promise<string | undefined> {
  const found = (await detectTestCommands(root))[0];
  return found?.command.map((part) => (/^[\w@%+=:,./-]+$/.test(part) ? part : JSON.stringify(part))).join(" ");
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
