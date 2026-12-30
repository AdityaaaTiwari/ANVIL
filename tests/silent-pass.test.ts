import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkProject, runCheck } from "../src/commands/check.js";
import { runExplain } from "../src/commands/explain.js";
import { runGate } from "../src/commands/gate.js";
import { runProve } from "../src/commands/prove.js";
import { parseChangedLines } from "../src/core/changed-lines.js";
import { parseNameStatus } from "../src/core/git-intelligence.js";
import { headerName } from "../src/core/integrity/git.js";

/** Cases in which ANVIL skipped a file, or everything, and still said that nothing was wrong. */
let root: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: root,
    encoding: "utf8",
  });
const put = async (file: string, text: string) => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text);
};
const TEST = 'test("a", () => {\n  expect(f(1)).toBe(2);\n});\n';
const SKIPPED = TEST.replace("test(", "test.skip(");
const found = async (...args: string[]) =>
  (await checkProject([root, ...args])).evaluation.activeFindings.map((f) => f.file).sort();

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-silent-")));
  git("init", "-qb", "main");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = 0;
  await rm(root, { recursive: true, force: true });
});

describe("names of files", () => {
  // Windows does not allow quotes in a file name.
  const names = [
    "हिंदी",
    "café",
    "two words",
    "[x]",
    ...(process.platform === "win32" ? [] : ['q"uote', "back\\slash"]),
  ];
  it.each(["committed", "uncommitted"])(
    "checks files with any name, %s",
    async (when) => {
      for (const name of names) {
        await put(`src/${name}.js`, "let y = 1;\n");
        await put(`tests/${name}.test.js`, TEST);
      }
      git("add", "-A");
      git("commit", "-qm", "base");
      git("switch", "-qc", "x");
      for (const name of names) {
        await put(`src/${name}.js`, "eval(y);\n");
        await put(`tests/${name}.test.js`, SKIPPED);
      }
      if (when === "committed") git("commit", "-qam", "change");
      const files = await found();
      // A backslash separates folders on Windows, so findings are compared with slashes.
      expect(files.map((f) => f.replaceAll("\\", "/"))).toEqual(
        names.flatMap((name) => [`src/${name}.js`, `tests/${name}.test.js`].map((f) => f.replaceAll("\\", "/"))).sort()
      );
    },
    60_000
  );

  it("reads names that Git put in quotes", () => {
    expect(headerName('+++ "b/caf\\303\\251.js"')).toBe("café.js");
    expect(headerName('--- "a/q\\"uote\\\\ and\\ttab.js"')).toBe('q"uote\\ and\ttab.js');
    expect(headerName("+++ b/two words.js\t")).toBe("two words.js");
    expect(headerName("+++ /dev/null")).toBe("/dev/null");
    expect([...parseChangedLines('+++ "b/caf\\303\\251.js"\n@@ -0,0 +1 @@\n+x\n')]).toEqual([["café.js", [[1, 1]]]]);
  });

  it("reads changed, moved and deleted files", () => {
    expect(parseNameStatus("M\0a b.js\0R100\0old.js\0new.js\0D\0gone.js\0")).toEqual([
      { status: "M", file: "a b.js" },
      { status: "R100", file: "new.js" },
      { status: "D", file: "gone.js" },
    ]);
    expect(parseNameStatus("")).toEqual([]);
  });
});

it.each([
  ["diff.mnemonicPrefix", "true"],
  ["diff.noprefix", "true"],
  ["diff.dstPrefix", "zz/"],
  ["color.ui", "always"],
  ["core.quotePath", "true"],
])(
  "finds the same with %s in the Git settings",
  async (key, value) => {
    await put("b/a.js", "let y = 1;\n");
    await put("tests/é.test.js", TEST);
    git("add", "-A");
    git("commit", "-qm", "base");
    git("switch", "-qc", "x");
    await put("b/a.js", "eval(y);\n");
    await put("tests/é.test.js", SKIPPED);
    git("config", key, value);
    expect(await found()).toEqual(["b/a.js", "tests/é.test.js"]);
  },
  60_000
);

it("checks a folder of a repository, says so, and explains its findings", async () => {
  await put("pkg/src/a.js", "let y = 1;\n");
  await put("pkg/tests/a.test.js", TEST);
  await put("other/o.js", "let y = 1;\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("switch", "-qc", "x");
  await put("pkg/src/a.js", "eval(y);\n");
  await put("pkg/tests/a.test.js", SKIPPED);
  await put("other/o.js", "eval(y);\n");
  git("commit", "-qam", "change");
  let text = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
  await runCheck("check", [path.join(root, "pkg")]);
  expect(text).toContain("2 files changed since main");
  expect(text).toContain("Only the folder pkg was checked.");
  expect(text).toMatch(/HIGH {2}Test integrity {2}tests\/a\.test\.js:1/);
  expect(text).toMatch(/ANVIL-R001 {2}src\/a\.js:1/);
  text = "";
  await runExplain("explain", ["1", path.join(root, "pkg")]);
  expect(text).toMatch(/Before\ntests\/a\.test\.js:1 {2}test\("a"/);
  text = "";
  git("switch", "-q", "main");
  git("switch", "-qc", "y");
  await put("other/o.js", "eval(y);\n");
  await runCheck("check", [path.join(root, "pkg")]);
  expect(text).toContain("No changes in this folder against main, checking the whole folder.");
  expect(text).not.toContain("repository\n");
}, 60_000);

it("names anvil mutate only for a change that passes and has tests", async () => {
  await put("src/a.js", "let y = 1;\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("switch", "-qc", "x");
  let text = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
  const check = async () => {
    text = "";
    await runCheck("check", [root]);
    return text.includes("Would your tests notice a bug in this change? Run");
  };
  expect(await check()).toBe(false);
  await put("src/a.js", "let y = 2;\n");
  expect(await check()).toBe(false);
  await put("tests/a.test.js", TEST);
  expect(await check()).toBe(true);
  await put("src/a.js", "eval(y);\n");
  expect(await check()).toBe(false);
}, 60_000);

it("refuses a path that is missing or a file", async () => {
  await expect(checkProject([path.join(root, "nope")])).rejects.toThrow("There is no folder at");
  await put("a.js", "");
  await expect(checkProject([path.join(root, "a.js")])).rejects.toThrow("is a file");
});

it.each([
  [["--since"], "--since requires a value"],
  [["--since", ""], "--since requires a value"],
  [["--policy", "--json"], "--policy requires a value"],
  [["--sicne", "main"], "Unknown option --sicne"],
  [["/no/such/folder"], "There is no folder at"],
])("the gate stops on %j", async (args, message) => {
  let text = "";
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
  await runGate("gate", args);
  expect(text).toContain(message);
  expect(process.exitCode).toBe(1);
});

it("prove does not say that tests broke when it could not start", async () => {
  let text = "";
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
  await runProve("prove", [root]);
  expect(text).toContain("anvil prove failed: No commits yet.");
  expect(process.exitCode).toBe(2);
});
