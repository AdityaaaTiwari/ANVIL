import { readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Names of the temporary folders that hold copies of a repository. Nothing else is ever removed here. */
const OURS = /^anvil-(?:prove|staged)-[A-Za-z0-9]{6}$/;
const OWNER = "owner.json";

/** Writes down which process uses a temporary folder, so that a later run can tell a left one from a used one. */
export async function claim(folder: string): Promise<void> {
  await writeFile(path.join(folder, OWNER), JSON.stringify({ pid: process.pid, host: os.hostname() }));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // No permission to send a signal means that the process is there.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Removes copies that a run left behind because it was killed. Git lists them as worktrees of the repository. A copy
 * whose process still runs, that belongs to another computer, or that says nothing about its owner stays.
 */
export async function removeLeftCopies(
  top: string,
  git: (cwd: string, args: string[]) => Promise<string>
): Promise<string[]> {
  const removed: string[] = [];
  const list = await git(top, ["worktree", "list", "--porcelain"]).catch(() => "");
  for (const [, at] of list.matchAll(/^worktree (.+)$/gm)) {
    const folder = path.dirname(at!);
    if (!OURS.test(path.basename(folder))) continue;
    const owner = await readFile(path.join(folder, OWNER), "utf8")
      .then((text) => JSON.parse(text) as { pid?: unknown; host?: unknown } | null)
      .catch(() => undefined);
    if (!owner || owner.host !== os.hostname() || !Number.isInteger(owner.pid) || alive(owner.pid as number)) continue;
    await git(top, ["worktree", "remove", "--force", at!]).catch(() => undefined);
    await rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => undefined);
    removed.push(at!);
  }
  if (removed.length) await git(top, ["worktree", "prune"]).catch(() => undefined);
  return removed;
}
