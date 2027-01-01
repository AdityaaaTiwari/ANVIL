import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gitExecutable } from "./git-executable.js";
import { claim, removeLeftCopies } from "./temporary-copies.js";

const exec = promisify(execFile);

export interface StagedCopy {
  /** The same folder in a temporary copy that holds exactly what the next commit will hold. */
  root: string;
  /** The commit that the staged files are compared with. */
  base: string;
  close: () => Promise<void>;
}

/**
 * Checks out the Git index into a temporary folder. A check there sees what is about to be committed: not the edits
 * that were left unstaged, and not the files that Git does not know. Nothing in the original folder changes.
 */
export async function openStagedCopy(root: string): Promise<StagedCopy | "merge" | "no-commit"> {
  // `git commit -a` and `git commit <file>` put the files of the commit in an index of their own, and name it here.
  const git = async (cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env) =>
    (
      await exec(gitExecutable(), ["-C", cwd, ...args], {
        env: { ...env, GIT_LFS_SKIP_SMUDGE: "1" },
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
      })
    ).stdout.trim();
  const succeeds = (args: string[]) =>
    git(root, args).then(
      () => true,
      () => false
    );
  if (!(await succeeds(["rev-parse", "--verify", "HEAD^{commit}"]))) return "no-commit";
  // The staged files of a merge hold the work of the other branch too, which is not what this commit changes.
  if (await succeeds(["rev-parse", "--verify", "MERGE_HEAD^{commit}"])) return "merge";

  const base = await git(root, ["rev-parse", "HEAD"]);
  const folder = await git(root, ["rev-parse", "--show-prefix"]);
  const tree = await git(root, ["write-tree"]);
  const top = await git(root, ["rev-parse", "--show-toplevel"]);
  // From here on, the variables of a hook would lead every command back to the original.
  const clean: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))
  );
  const temporary = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-staged-")));
  const at = path.join(temporary, "staged");
  const close = async () => {
    await git(top, ["worktree", "remove", "--force", at], clean).catch(() => undefined);
    await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    await git(top, ["worktree", "prune"], clean).catch(() => undefined);
  };
  try {
    await claim(temporary);
    await removeLeftCopies(top, (cwd, args) => git(cwd, args, clean));
    const hooks = `core.hooksPath=${path.join(temporary, "no-hooks")}`;
    await git(top, ["-c", hooks, "worktree", "add", "-q", "--no-checkout", "--detach", at, base], clean);
    await git(at, ["-c", hooks, "read-tree", "-u", "--reset", tree], clean);
    const copy = path.join(at, folder);
    await mkdir(copy, { recursive: true });
    // A policy that is not committed still applies to this computer.
    const policy = path.join(".anvil", "policy.json");
    const missing = await stat(path.join(copy, policy)).then(
      () => false,
      () => true
    );
    if (missing) {
      await mkdir(path.join(copy, ".anvil"), { recursive: true });
      await copyFile(path.join(root, policy), path.join(copy, policy)).catch(() => undefined);
    }
    return { root: copy, base, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Leaves only the variables that do not point at a repository, for the checks that run in the copy. */
export function forgetHookVariables(): void {
  for (const name of Object.keys(process.env))
    if (/^GIT_(?:DIR|WORK_TREE|INDEX_FILE|PREFIX|COMMON_DIR|OBJECT_DIRECTORY)$/i.test(name)) delete process.env[name];
}
