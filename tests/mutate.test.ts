import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { formatMutation, runMutate } from "../src/commands/mutate.js";
import { mutateChange, type MutateOptions } from "../src/core/mutate.js";
import { OutOfTime, untilDeadline, useCopy } from "../src/core/mutate-copy.js";
import { compareRuns } from "../src/core/prove.js";
import type { Workspace } from "../src/core/prove-workspace.js";
import type { Exec } from "../src/core/verified-loop.js";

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
const HEAD = 'import test from "node:test";\nimport assert from "node:assert";\nimport { price } from "../src/a.js";\n';
const NEW = 'export function price(n, code) {\n  if (code === "TEN") {\n    return n * 0.9;\n  }\n  return n;\n}\n';
const WEAK = HEAD + 'test("price", () => {\n  assert.ok(price(100, "TEN"));\n});\n';
const STRONG =
  HEAD + 'test("price", () => {\n  assert.equal(price(100, "TEN"), 90);\n  assert.equal(price(100), 100);\n});\n';
const mutate = (options: Partial<MutateOptions> = {}) =>
  mutateChange({ root, base: "main", command: "node --test", ...options });

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-mutate-test-")));
  await put("package.json", '{"type":"module","scripts":{"test":"node --test"}}\n');
  await put("src/a.js", "export const price = (n) => n;\n");
  await put("tests/a.test.js", HEAD + 'test("price", () => {\n  assert.equal(price(100), 100);\n});\n');
  git("init", "-qb", "main");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("switch", "-qc", "x");
});
afterEach(async () => {
  vi.restoreAllMocks();
  process.exitCode = 0;
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

it("passes a test that checks the results", async () => {
  await put("src/a.js", NEW);
  await put("tests/a.test.js", STRONG);
  const report = await mutate();
  expect(report).toMatchObject({ status: "caught", missed: [], unloaded: [], passesOnOldCode: false });
  expect(report.tried).toBeGreaterThan(3);
  expect(report.caught).toBe(report.tried);
}, 120_000);

it("shows what a weak test misses, and leaves the project alone", async () => {
  await put("src/a.js", NEW);
  await put("tests/a.test.js", WEAK);
  const before = git("status", "--porcelain");
  const report = await mutate();
  expect(report.status).toBe("missed");
  expect(report.passesOnOldCode).toBe(true);
  expect(report.missed.map((m) => m.after.trim())).toContain("return n / 0.9;");
  expect(report.missed.every((m) => m.file === "src/a.js")).toBe(true);
  expect(git("status", "--porcelain")).toBe(before);
  expect(await readFile(path.join(root, "src/a.js"), "utf8")).toBe(NEW);
  expect(formatMutation(report, "main")).not.toContain("End of the output");
  expect(git("worktree", "list").trim().split("\n")).toHaveLength(1);
  const text = formatMutation(report, "main");
  expect(text).toContain("  3 - return n * 0.9;\n    + return n / 0.9;");
  expect(text).toContain("also pass on the code from before it");
}, 120_000);

it("says when no test loads a file, instead of blaming each line", async () => {
  await put("src/b.js", NEW);
  const report = await mutate();
  expect(report).toMatchObject({ status: "missed", unloaded: ["src/b.js"], tried: 0, missed: [] });
  expect(formatMutation(report, "main")).toContain("No test loads these changed files:\n  src/b.js");
}, 60_000);

it("runs the build before every try", async () => {
  await put(".gitignore", "dist/\n");
  await put("build.js", 'import fs from "node:fs";\nfs.cpSync("src", "dist", { recursive: true });\n');
  await put("tests/a.test.js", STRONG.replace("../src/", "../dist/"));
  await put("src/a.js", NEW);
  const steps: string[] = [];
  const report = await mutate({ setup: "node build.js", onStep: (step) => steps.push(step) });
  expect(report.status).toBe("caught");
  expect(steps.filter((step) => step.startsWith("Run setup"))).toHaveLength(1);
  expect((await mutate({ setup: "node nope.js" })).reason).toBe("The setup command failed.");
}, 120_000);

it("gives no answer when the tests cannot judge", async () => {
  await put("src/a.js", NEW);
  await put("tests/a.test.js", STRONG.replace("90", "91"));
  expect((await mutate()).status).toBe("inconclusive");
  await put("tests/a.test.js", STRONG);
  await put("tests/new.test.js", HEAD + 'test("fails here", () => assert.fail());\n');
  expect(await mutate()).toMatchObject({
    status: "inconclusive",
    reason: "A test of this change fails before anything is broken: fails here",
  });
  await rm(path.join(root, "tests"), { recursive: true });
  expect((await mutate({ command: "node -e \"console.log('No tests found')\"" })).reason).toBe(
    "The command ran no tests."
  );
}, 120_000);

it("leaves out tests that failed already", async () => {
  const fine = [1, 2, 3, 4].map((n) => `test("fine ${n}", () => {});\n`).join("");
  await put("tests/old.test.js", HEAD + fine + 'test("needs a server", () => assert.fail());\n');
  git("add", "-A");
  git("commit", "-qm", "old");
  git("branch", "-f", "main");
  await put("src/a.js", NEW);
  await put("tests/a.test.js", STRONG);
  // The tests next to the change answer everything, so the others do not even run.
  const steps: string[] = [];
  const quick = await mutate({ onStep: (step) => steps.push(step) });
  expect(quick).toMatchObject({ status: "caught", missed: [], notes: [] });
  expect(steps.join("\n")).not.toContain("without any bug");
  await put("tests/a.test.js", WEAK);
  const report = await mutate();
  expect(report).toMatchObject({ status: "missed" });
  expect(report.notes.join()).toContain("1 test fails without any bug");
}, 120_000);

it("asks the other tests before it calls a bug missed", async () => {
  await put("tests/shop.test.js", STRONG);
  await put("tests/more.test.js", 'import test from "node:test";\ntest("else", () => {});\n');
  git("add", "-A");
  git("commit", "-qm", "old");
  git("branch", "-f", "main");
  await put("src/a.js", NEW);
  await put("tests/a.test.js", WEAK);
  const steps: string[] = [];
  const report = await mutate({ onStep: (step) => steps.push(step) });
  expect(steps.join("\n")).toMatch(/let \d through\. Ask all tests/);
  expect(report).toMatchObject({ status: "caught", missed: [], unsettled: [], passesOnOldCode: true });
}, 120_000);

it("says which bugs are open when the time runs out before all tests ran", async () => {
  await put(
    "tests/slow.test.js",
    'import test from "node:test";\ntest("slow", () => new Promise((r) => setTimeout(r, 4000)));\n'
  );
  git("add", "-A");
  git("commit", "-qm", "old");
  git("branch", "-f", "main");
  await put("src/a.js", NEW);
  await put("tests/a.test.js", WEAK);
  // The clean run of all tests uses up what is left of the time.
  const report = await mutate({ budgetMs: 4000 });
  expect(report.status).toBe("inconclusive");
  expect(report.caught).toBeGreaterThan(0);
  expect(report.unsettled.length).toBeGreaterThan(0);
  expect(report.reason).toContain("before all tests were asked");
  const text = formatMutation(report, "main");
  expect(text).toContain("? The tests caught");
  expect(text).toContain("The other tests were not asked in time");
  expect(text).not.toContain("✓");
}, 120_000);

it("builds by itself when the tests need it", async () => {
  await put(".gitignore", "dist/\n");
  await put("build.js", 'import fs from "node:fs";\nfs.cpSync("src", "dist", { recursive: true });\n');
  await put("package.json", '{"type":"module","scripts":{"test":"node --test","build":"node build.js"}}\n');
  await put("tests/a.test.js", STRONG.replace("../src/", "../dist/"));
  git("add", "-A");
  git("commit", "-qm", "build");
  git("branch", "-f", "main");
  await put("src/a.js", NEW);
  const report = await mutate({ command: undefined });
  expect(report).toMatchObject({ status: "caught", command: "npm test", unloaded: [] });
  expect(report.notes.join()).toContain("ANVIL ran npm run build in the copy");
}, 120_000);

it("gives the same answer with several copies at once", async () => {
  await put("tests/more.test.js", 'import test from "node:test";\ntest("else", () => {});\n');
  git("add", "-A");
  git("commit", "-qm", "old");
  git("branch", "-f", "main");
  await put("src/a.js", NEW);
  const slow = 'test("slow", () => new Promise((r) => setTimeout(r, 2200)));\n';
  await put("tests/a.test.js", WEAK + slow);
  const steps: string[] = [];
  const several = await mutate({ jobs: 2, onStep: (step) => steps.push(step) });
  const one = await mutate({ jobs: 1 });
  expect(steps).toContain("Make 1 more copy, to run 2 at the same time");
  expect(several.missed).toEqual(one.missed);
  expect(several).toMatchObject({ status: one.status, caught: one.caught, tried: one.tried });
  expect(git("worktree", "list").trim().split("\n")).toHaveLength(1);
}, 120_000);

it("does not judge when most tests cannot run here", async () => {
  await put("tests/old.test.js", HEAD + [1, 2].map((n) => `test("server ${n}", () => assert.fail());\n`).join(""));
  git("add", "-A");
  git("commit", "-qm", "old");
  git("branch", "-f", "main");
  await put("src/a.js", NEW);
  const report = await mutate();
  expect(report.status).toBe("inconclusive");
  expect(report.reason).toContain("too many to judge");
  expect(formatMutation(report, "main")).toContain("End of the output:\n  ");
}, 60_000);

it("has nothing to do without behaviour", async () => {
  await put("README.md", "hello\n");
  expect((await mutate()).status).toBe("nothing");
  await put("src/a.js", "// a comment\nexport const price = (n) => n;\n");
  expect((await mutate()).status).toBe("nothing");
});

it("stops at its limits", async () => {
  await put("src/a.js", NEW);
  await put("tests/a.test.js", STRONG);
  const few = await mutate({ max: 1 });
  expect(few.tried).toBe(1);
  expect(few.notes.join()).toContain("were tried");
  expect(await mutate({ budgetMs: 1 })).toMatchObject({ status: "inconclusive", tried: 0 });
}, 60_000);

it("the command prints JSON and fails only with --min", async () => {
  await put("src/a.js", NEW);
  await put("tests/a.test.js", WEAK);
  let text = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
  await runMutate("mutate", [root, "--json"]);
  expect(JSON.parse(text)).toMatchObject({ status: "missed", command: "npm test" });
  expect(process.exitCode ?? 0).toBe(0);
  await runMutate("mutate", [root, "--min", "100", "--max", "3"]);
  expect(process.exitCode).toBe(1);
  await runMutate("mutate", [root, "--max", "0"]);
  expect(text).toContain("--max must be a whole number from 1 to 1000");
  expect(process.exitCode).toBe(2);
}, 120_000);

it("compares a run with one that already had failures", () => {
  const run = (output: string, exitCode = 1, timedOut = false) => ({ output, exitCode, timedOut }) as never;
  const compare = compareRuns(run("FAILED a.py::one\n1 failed, 5 passed"))!;
  expect(compare(run("FAILED a.py::one\n1 failed, 5 passed"))).toBe("same");
  expect(compare(run("FAILED a.py::one\nFAILED a.py::two\n2 failed, 4 passed"))).toBe("worse");
  expect(compare(run("FAILED a.py::one\n1 failed, 4 passed"))).toBe("worse");
  expect(compare(run("ImportError"))).toBe("worse");
  expect(compare(run("", 1, true))).toBe("worse");
  expect(compare(run("", 0))).toBe("same");
  expect(compareRuns(run("boom"))).toBeUndefined();
  expect(compareRuns(run("FAILED a.py::one\n1 failed"))).toBeUndefined();
});

const fakeSpace = (shell: Workspace["shell"], prepare: Workspace["prepare"] = async () => undefined) =>
  ({ shell, prepare }) as unknown as Workspace;
const ran = (more: Partial<Exec> = {}): Exec => ({ exitCode: 0, output: "", timedOut: false, durationMs: 1, ...more });

it("builds again without the bug before the next bug", async () => {
  await put("src/a.js", "good\n");
  const built: string[] = [];
  const space = fakeSpace(
    async () => ran(),
    async (at) => void built.push(await readFile(path.join(at, "src/a.js"), "utf8"))
  );
  const copy = useCopy(space, root, () => true);
  await copy.withText("src/a.js", "bug 1\n", async () => {
    await copy.build();
    return "same";
  });
  // The next tests may use the build too, and must not fail because of the bug before.
  let atStart: string[] = [];
  await copy.withText("src/a.js", "bug 2\n", async () => {
    atStart = [...built];
    return "same";
  });
  expect(atStart).toEqual(["bug 1\n", "good\n"]);
  expect(await readFile(path.join(root, "src/a.js"), "utf8")).toBe("good\n");
});

it("does not take a command that was stopped at the end of the time for a caught bug", async () => {
  const limits: number[] = [];
  const slow = fakeSpace(async (_at, _line, limit) => {
    limits.push(limit!);
    return ran({ exitCode: null, timedOut: true });
  });
  // Stopped by its own limit: the bug made a loop without an end, so the tests noticed it.
  await expect(untilDeadline(slow, Date.now() + 50_000).shell("", "x", 1000)).resolves.toMatchObject({
    timedOut: true,
  });
  await expect(untilDeadline(slow, Date.now(), 5000).shell("", "x", 90_000)).rejects.toBeInstanceOf(OutOfTime);
  await expect(untilDeadline(slow, Date.now() - 6000, 5000).shell("", "x", 1000)).rejects.toBeInstanceOf(OutOfTime);
  expect(limits).toHaveLength(2);
  expect(limits[1]).toBeLessThanOrEqual(5000);
});

it("does not count a bug that only made the tests slow as caught", async () => {
  await put("src/a.js", NEW);
  // These tests check nothing. They only wait when the result is not the usual one.
  await put(
    "tests/a.test.js",
    'import test from "node:test";\nimport { price } from "../src/a.js";\ntest("a", async () => {\n  if (price(100, "TEN") !== 90 || price(100, "") !== 100) await new Promise((r) => setTimeout(r, 60000));\n});\n'
  );
  const report = await mutate({ timeoutMs: 1500, max: 2 });
  expect(report).toMatchObject({ caught: 0, status: "inconclusive" });
  expect(report.timedOut.length).toBeGreaterThan(0);
  expect(formatMutation(report, "main")).toContain("That is not a catch");
}, 120_000);
