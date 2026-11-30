import { execFile } from "node:child_process";
import path from "node:path";

/** Lines a change added or modified, per file. "all" means the whole file is new. */
export type ChangedLines = Map<string, Array<[number, number]> | "all">;

/**
 * Reads the new-side line ranges from a zero-context unified diff
 * (`git diff -U0`). Pure deletions add no lines, so they add no ranges.
 */
export function parseChangedLines(diff: string): ChangedLines {
  const result: ChangedLines = new Map();
  let file: string | undefined;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      file = undefined;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const name = line.slice(4).trim();
      file = name === "/dev/null" ? undefined : name.replace(/^"?b\//, "").replace(/"$/, "");
      if (file && !result.has(file)) result.set(file, []);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk || !file) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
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
    execFile("git", args, { cwd: root, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) =>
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
  const diff = await git(cwd, [
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "-U0",
    "-M",
    base,
    "--",
  ]);
  const changed = parseChangedLines(diff);
  const untracked = await git(cwd, ["-c", "core.quotePath=false", "ls-files", "--others", "--exclude-standard"]);
  for (const file of untracked.split(/\r?\n/).filter(Boolean)) changed.set(file, "all");
  return changed;
}
