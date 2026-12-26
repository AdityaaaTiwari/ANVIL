import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { changedLinesSince, parseChangedLines } from "../src/core/changed-lines.js";
import { parseDiff } from "../src/core/integrity/diff.js";
import { evaluateGate } from "../src/core/policy-engine.js";

let root: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const put = async (file: string, text: string | Buffer) => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text);
};
const commit = (message: string) => {
  git("add", "-A");
  git("commit", "-qm", message);
};
const SOURCE = "import { f } from '../src/a';\ntest('f', () => {\n  expect(f(2)).toBe(4);\n});\n";
const SKIPPED = SOURCE.replace("test(", "test.skip(");
const gate = (options = {}) => evaluateGate(root, { since: "main", changedLinesOnly: true, ...options });

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "anvil-hidden-"));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "a@example.com");
  git("config", "user.name", "a");
  git("config", "core.autocrlf", "false");
  await put("src/a.ts", "export const f = (x: number) => x * x;\n");
  await put("tests/a.test.ts", SOURCE);
  await put(".anvil/policy.json", '{"integrity":"block"}\n');
  commit("base");
  git("checkout", "-qb", "agent");
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("a change cannot hide its own diff", () => {
  it.each(["-diff", "binary", "diff=quiet"])("with .gitattributes %s", async (attribute) => {
    await put(".gitattributes", `tests/*.ts ${attribute}\n`);
    await put("tests/a.test.ts", SKIPPED);
    commit("skip");
    expect((await gate()).passed).toBe(false);
    expect((await changedLinesSince(root, "main")).get("tests/a.test.ts")).toEqual([[2, 2]]);
  });

  it("with a very long list of files", async () => {
    const dir = "src/" + "long-directory-name/".repeat(4);
    for (let i = 0; i < 260; i++) await put(`${dir}file-${i}.ts`, "export const a = 1;\n");
    commit("files");
    git("branch", "-f", "main");
    for (let i = 0; i < 260; i++) await put(`${dir}file-${i}.ts`, "export const a = 2;\n");
    await put("tests/a.test.ts", SKIPPED);
    commit("skip");
    expect((await gate()).passed).toBe(false);
  }, 60_000);

  it("with a policy named on the command line that the same change weakened", async () => {
    await put("tests/a.test.ts", SKIPPED);
    await put(".anvil/policy.json", '{"integrity":"off"}\n');
    commit("off");
    expect((await gate({ policyPath: path.join(root, ".anvil/policy.json") })).passed).toBe(false);
  });

  it("leaves real binaries out of the text diff", async () => {
    await put("logo.png", Buffer.from([137, 80, 78, 71, 0, 1, 2, 3]));
    commit("logo");
    await put("logo.png", Buffer.from([137, 80, 78, 71, 0, 9, 9, 9]));
    commit("logo again");
    expect((await gate()).passed).toBe(true);
  });
});

describe("changed lines that look like diff headers", () => {
  const diff = [
    "diff --git a/m.sql b/m.sql",
    "--- a/m.sql",
    "+++ b/m.sql",
    "@@ -1,2 +1,2 @@",
    "--- keep this",
    "-DROP TABLE a;",
    "+++ b/other.sql",
    "+SELECT 1;",
    "@@ -9 +9 @@",
    "-old",
    "+new",
  ].join("\n");

  it("stay with their own file", () => {
    const files = parseDiff(diff);
    expect([...files.keys()]).toEqual(["m.sql"]);
    expect(files.get("m.sql")).toEqual({
      removed: ["-- keep this", "DROP TABLE a;", "old"],
      added: ["++ b/other.sql", "SELECT 1;", "new"],
    });
    expect([...parseChangedLines(diff)]).toEqual([
      [
        "m.sql",
        [
          [1, 2],
          [9, 9],
        ],
      ],
    ]);
  });
});
