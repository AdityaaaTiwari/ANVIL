import { gitExecutable } from "./git-executable.js";
import { execFile } from "node:child_process";
import path from "node:path";
import { headerName, NOT_BINARY, TEXT_DIFF } from "./integrity/git.js";

/** Lines a change added or modified, per file. "all" means the whole file is new. */
export type ChangedLines = Map<string, Array<[number, number]> | "all">;

/**
 * Reads the new-side line ranges from a zero-context unified diff
 * (`git diff -U0`). Pure deletions add no lines, so they add no ranges.
 */
export function parseChangedLines(diff: string): ChangedLines {
  const result: ChangedLines = new Map();
  let file: string | undefined;
  // Lines still belonging to the current hunk: a changed line may itself start with "++ " or "-- ".
  let removed = 0,
    added = 0;
  for (const line of diff.split(/\r?\n/)) {
    if (added > 0 && line.startsWith("+")) {
      added--;
      continue;
    }
    if (removed > 0 && line.startsWith("-")) {
      removed--;
      continue;
    }
    if (line.startsWith("diff --git ")) {
      file = undefined;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const name = headerName(line);
      // Findings are looked up with slashes, also for a file with a backslash in its name.
      file = name === "/dev/null" ? undefined : name.replaceAll("\\", "/");
      if (file && !result.has(file)) result.set(file, []);
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk) continue;
    removed = Number(hunk[1] ?? 1);
    added = Number(hunk[3] ?? 1);
    if (!file) continue;
    const start = Number(hunk[2]);
    const count = added;
    const ranges = result.get(file);
    if (count > 0 && Array.isArray(ranges)) ranges.push([start, start + count - 1]);
  }
  return result;
}

export function isChangedLine(changed: ChangedLines, file: string, line: number): boolean {
  const ranges = changed.get(file.replace(/\\/g, "/"));
  if (ranges === "all") return true;
  return Boolean(ranges?.some(([from, to]) => line >= from && line <= to));
}

function git(root: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(gitExecutable(), args, { cwd: root, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout)
    );
  });
}

/**
 * Lines changed in the working tree relative to `base` (committed, staged and
 * unstaged work), plus every line of untracked files.
 */
export async function changedLinesSince(root: string, base: string): Promise<ChangedLines> {
  const cwd = path.resolve(root);
  const [diff, untracked] = await Promise.all([
    // `--relative`: in a subfolder, names must match the findings, which are relative to that folder.
    git(cwd, ["diff", ...TEXT_DIFF, "--relative", "-U0", "-M", base, "--", ".", ...NOT_BINARY]),
    git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ]);
  const changed = parseChangedLines(diff);
  for (const file of untracked.split("\0").filter(Boolean)) changed.set(file.replaceAll("\\", "/"), "all");
  return changed;
}
