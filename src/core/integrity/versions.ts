import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ChangedFile } from "./types.js";
import { git } from "./git.js";

export interface Versions {
  file: string;
  before: string;
  after: string;
}

export async function versions(root: string, entries: ChangedFile[], head: string, runGit = git) {
  const files: Versions[] = [];
  for (const { status, file, from } of entries) {
    const before =
      status.startsWith("??") || status.startsWith("A")
        ? ""
        : await runGit(root, ["show", head + ":" + (from ?? file)]).catch(() => "");
    const after = status.includes("D") ? "" : await readFile(path.join(root, file), "utf8").catch(() => "");
    files.push({ file, before, after });
  }
  return files;
}
