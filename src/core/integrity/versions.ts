import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ChangedFile } from "./types.js";
import { git } from "./git.js";
import { TEST_FILE } from "./patterns.js";
import { standardTest } from "./test-dialects.js";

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
    const read = (text: string) => (TEST_FILE.test(file) ? standardTest(file, text) : text);
    files.push({ file, before: read(before), after: read(after) });
  }
  return files;
}
