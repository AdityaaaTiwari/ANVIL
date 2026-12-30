import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/commands/check.js";
import { anchors, runExplain } from "../src/commands/explain.js";
import { checkWorkingTreeIntegrity } from "../src/core/integrity/check.js";
import { isNamedSuppression } from "../src/core/integrity/patterns.js";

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
const commit = () => {
  git("add", "-A");
  git("commit", "-qm", "base");
};
const issues = async () => (await checkWorkingTreeIntegrity(root)).issues;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-noise-")));
  git("init", "-qb", "main");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe("suppressions", () => {
  it.each([
    "x = f()  # type: ignore[arg-type]",
    "x = f()  # pyright: ignore[reportAny]",
    "import a  # noqa: F401",
    "// eslint-disable-next-line no-console -- the CLI prints",
    "f(); // nolint:unparam",
    '@SuppressWarnings("unchecked")',
    "#[allow(dead_code)]",
  ])("names a rule: %s", (line) => expect(isNamedSuppression(line)).toBe(true));
  it.each([
    "x = f()  # type: ignore",
    "x = f()  # noqa",
    "def f(a):  # noqa: ANN001",
    "import a  # noqa: F401, S105",
    "x = eval(y)  # noqa: S307",
    "// @ts-ignore",
    "/* eslint-disable no-console */",
    "// eslint-disable-next-line",
    "// eslint-disable-next-line no-eval",
    "// eslint-disable-next-line security/detect-child-process",
    "f() // nolint:gosec",
    '@SuppressWarnings("all")',
    "#[allow(warnings)]",
    "#![allow(dead_code)]",
    "/* istanbul ignore next */",
  ])("still stops: %s", (line) => expect(isNamedSuppression(line)).toBe(false));

  it("asks for a look at three, stops at four, and shows a broad one first", async () => {
    await put("a.py", "x = 1\n");
    commit();
    const line = (n: number) => `y${n} = f(${n})  # type: ignore[arg-type]\n`;
    await put("a.py", "x = 1\n" + [1, 2, 3].map(line).join(""));
    expect(await issues()).toMatchObject([{ kind: "suppression", severity: "medium" }]);
    await put("a.py", "x = 1\n" + [1, 2, 3, 4].map(line).join(""));
    expect((await issues())[0]!.severity).toBeUndefined();
    await put("a.py", "x = 1\n" + line(1) + "z = g()  # type: ignore\n");
    const [broad] = await issues();
    expect(broad!.severity).toBeUndefined();
    expect(broad!.detail).toContain("z = g()");
  });
});

it("counts only suppressions that are new", async () => {
  const line = (n: number) => `y${n} = f(${n})  # type: ignore[arg-type]\n`;
  await put("a.py", [1, 2, 3].map(line).join(""));
  commit();
  await put("a.py", [4, 5, 6].map(line).join(""));
  expect(await issues()).toEqual([]);
  await put("a.py", [4, 5, 6, 7, 8].map(line).join(""));
  expect(await issues()).toMatchObject([{ kind: "suppression", severity: "medium" }]);
});

describe("moved tests", () => {
  const one = 'test("one", () => {\n  const x = f(1);\n  expect(x).toBe(2);\n});\n';
  const two = 'test("two", () => {\n  expect(f(2)).toBe(3);\n});\n';
  beforeEach(async () => {
    await put("tests/all.test.js", 'import { f } from "../f.js";\n' + one + two);
    commit();
    await rm(path.join(root, "tests/all.test.js"));
    await put("tests/two.test.js", 'import { f } from "../src/f.js";\n' + two);
  });
  it("accepts a file that was split", async () => {
    await put("tests/one.test.js", one);
    expect(await issues()).toEqual([]);
  });
  it("does not let one new line stand for two old ones", async () => {
    git("checkout", "-q", "--", ".");
    await rm(path.join(root, "tests/two.test.js"));
    await put("tests/all.test.js", two + two);
    commit();
    await rm(path.join(root, "tests/all.test.js"));
    await put("tests/two.test.js", two);
    expect((await issues())[0]!.detail).toContain("1 of 2");
  });
  it("says how much is missing", async () =>
    expect(await issues()).toMatchObject([
      { kind: "deleted-test", detail: "test file deleted, 1 of 2 assertion lines are in no other test file" },
    ]));
  it("asks for a look when other lines changed on the way", async () => {
    await put("tests/one.test.js", one.replace("f(1)", "f(9)"));
    expect(await issues()).toMatchObject([{ kind: "deleted-test", severity: "medium" }]);
  });
  it("stops when the test around the assertion is gone", async () => {
    await put("tests/one.test.js", one.replace('test("one", ', "helper("));
    const [issue] = await issues();
    expect(issue).toMatchObject({ kind: "deleted-test" });
    expect(issue!.severity).toBeUndefined();
  });
  it("does not count a file outside the tests", async () => {
    await put("notes/one.txt", one);
    expect((await issues())[0]!.detail).toContain("1 of 2");
  });
});

describe("removed assertions", () => {
  const test = (body: string) => `test("a", () => {\n${body}});\n`;
  it("accepts removing the second of two identical ones", async () => {
    await put("a.test.js", test("  expect(x).toBe(1);\n  expect(x).toBe(1);\n"));
    commit();
    await put("a.test.js", test("  expect(x).toBe(1);\n"));
    expect(await issues()).toEqual([]);
  });
  it("still counts one that comes back later in the test", async () => {
    await put("a.test.js", test("  expect(x).toBe(1);\n  x = g();\n  expect(x).toBe(1);\n"));
    commit();
    await put("a.test.js", test("  expect(x).toBe(1);\n  x = g();\n"));
    expect(await issues()).toMatchObject([{ kind: "weakened-test" }]);
  });
  it("names the line, and explain shows it", async () => {
    const filler = Array.from({ length: 30 }, (_, i) => `  step(${i});\n`).join("");
    await put("a.test.js", test(filler + "  expect(total).toBe(3);\n" + filler));
    commit();
    git("switch", "-qc", "x");
    await put("a.test.js", "// new\n// lines\n" + test(filler + filler));
    let text = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
    await runCheck("check", [root]);
    expect(text).toContain("a.test.js:32\n   weakened-test: 1 assertion line(s) removed: expect(total).toBe(3);");
    text = "";
    await runExplain("explain", ["1", root]);
    const [before, after] = text.split("After\n");
    expect(before).toContain("a.test.js:32    expect(total).toBe(3);");
    expect(after).toContain("a.test.js:33    step(29);");
  });
  // `anvil mutate` showed that no test noticed a bug in these lines.
  it("explains a removed line by its old number, and an added one by its new number", async () => {
    const steps = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) => `  step(${from + i});\n`).join("");
    await put("a.test.js", test(steps(0, 40) + "  expect(total).toBe(3);\n" + steps(40, 20)));
    await put("b.js", "one();\n".repeat(30));
    commit();
    git("switch", "-qc", "x");
    await put("a.test.js", test(steps(20, 20) + steps(40, 20)));
    await put("b.js", "// new\n".repeat(20) + "one();\n".repeat(30) + "// @ts-ignore\n");
    let text = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
    await runCheck("check", [root]);
    const number = (kind: string) => new RegExp(`(\\d)\\. HIGH[^\\n]*\\n   ${kind}`).exec(text)![1]!;
    const [gone, added] = [number("weakened-test"), number("suppression")];
    text = "";
    await runExplain("explain", [gone, root]);
    expect(text.split("After\n")[0]).toContain("a.test.js:42    expect(total).toBe(3);");
    text = "";
    await runExplain("explain", [added, root]);
    expect(text.split("After\n")[1]).toContain("b.js:51  // @ts-ignore");
  });
  it("finds the place of a removed line in the new file", () => {
    const diff = "@@ -2 +2,3 @@\n@@ -10,2 +11,0 @@\n@@ -20 +20 @@\n";
    expect(anchors(diff, 11, true)).toEqual([11, 11]);
    expect(anchors(diff, 5, true)).toEqual([5, 7]);
    expect(anchors(diff, 15, true)).toEqual([15, 15]);
  });
});
