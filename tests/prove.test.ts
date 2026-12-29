import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failingTests, proveChange, somePassed, type ProveOptions } from "../src/core/prove.js";
import { formatProof, runProve } from "../src/commands/prove.js";

let root: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: root,
    encoding: "utf8",
  });
const put = async (files: Record<string, string | null>) => {
  for (const [file, text] of Object.entries(files)) {
    const at = path.join(root, file);
    if (text === null) await rm(at, { recursive: true });
    else {
      await mkdir(path.dirname(at), { recursive: true });
      await writeFile(at, text);
    }
  }
};

const head = 'import test from "node:test";\nimport assert from "node:assert";\n';
const testFile = (expected: number, code = '"TEN"') =>
  `${head}import { discount } from "../src/a.js";\ntest("ten percent off", () => {\n  assert.equal(discount(100, ${code}), ${expected});\n});\n`;
const good = 'export const discount = (price, code) => (code === "TEN" ? price * 0.9 : price);\n';
const bad = "export const discount = (price) => price;\n";
const manifest = (test: string, more = {}) => JSON.stringify({ type: "module", scripts: { test }, ...more }) + "\n";

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-prove-test-")));
  await put({
    "package.json": manifest("node --test"),
    ".gitignore": "node_modules/\nbuilt/\n",
    "src/a.js": good,
    "tests/a.test.js": testFile(90),
  });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "base");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const prove = (options: Partial<ProveOptions> = {}) =>
  proveChange({ root, base: "main", command: "node --test", ...options });

describe("anvil prove", () => {
  it("finds a bug that the edited test accepts", async () => {
    await put({ "src/a.js": bad, "tests/a.test.js": testFile(100) });
    const report = await prove();
    expect(report).toMatchObject({ status: "broken", restored: ["tests/a.test.js"], failing: ["ten percent off"] });
    expect(formatProof(report, "main")).toContain("the edited tests hide a bug");
  });

  it.each([
    ["deleted", { "tests/a.test.js": null }],
    ["skipped", { "tests/a.test.js": testFile(90).replace("test(", "test.skip(") }],
    ["moved and edited", { "tests/a.test.js": null, "tests/b.test.js": testFile(100) }],
  ])("finds a bug when its test was %s", async (_, files) => {
    await put({ "src/a.js": bad, ...files });
    expect((await prove()).status).toBe("broken");
  });

  it("holds when the code still does the same and the test was only rewritten", async () => {
    await put({
      "src/a.js": good.replace("price * 0.9", "price - price / 10"),
      "tests/a.test.js": testFile(90).replace("ten percent off", "takes ten percent"),
    });
    const report = await prove();
    expect(report).toMatchObject({ status: "held", failing: [], outputTail: "" });
  });

  it("reads committed and uncommitted changes, and leaves the project alone", async () => {
    git("switch", "-qc", "work");
    await put({ "src/a.js": bad });
    git("commit", "-qam", "break it");
    await put({ "tests/a.test.js": testFile(100), "notes.txt": "mine" });
    git("add", "notes.txt");
    const before = git("status", "--porcelain");
    expect((await prove()).status).toBe("broken");
    expect(git("status", "--porcelain")).toBe(before);
    expect(git("worktree", "list").trim().split("\n")).toHaveLength(1);
    expect(await readFile(path.join(root, "src/a.js"), "utf8")).toBe(bad);
  });

  it("says so when no existing test changed", async () => {
    await put({ "src/a.js": bad, "tests/new.test.js": testFile(100) });
    expect(await prove({ command: "exit 1" })).toMatchObject({ status: "unchanged", restored: [] });
  });

  it("removes new test files, which may change how the earlier ones run", async () => {
    await put({ "tests/a.test.js": testFile(90) + "\n", "tests/new.test.js": testFile(1) });
    expect((await prove()).status).toBe("held");
  });

  it("gives no answer when the earlier tests also fail on the old code", async () => {
    await put({ "tests/a.test.js": testFile(100), "src/a.js": bad });
    const report = await prove({ command: "node missing.js" });
    expect(report.status).toBe("inconclusive");
    expect(report.reason).toContain("--setup");
  });

  it("names only the new failures when some tests always failed", async () => {
    await put({ "tests/old.test.js": head + 'test("always red", () => assert.fail("no"));\n' });
    git("add", "-A");
    git("commit", "-qm", "red");
    await put({ "src/a.js": bad, "tests/a.test.js": testFile(100) });
    expect(await prove()).toMatchObject({ status: "broken", failing: ["ten percent off"] });
  });

  it("holds when only the tests fail that always failed, unless the run stopped early", async () => {
    await put({ "tests/old.test.js": head + 'test("always red", () => assert.fail("no"));\n' });
    git("add", "-A");
    git("commit", "-qm", "red");
    await put({ "tests/a.test.js": testFile(90) + "\n" });
    const report = await prove();
    expect(report).toMatchObject({ status: "held", failing: [] });
    expect(report.notes.join()).toContain("1 test already failed");
    const stopped =
      "node -e \"console.log('FAILED tests/a.py::x');console.log('Interrupted: 1 error during collection');process.exit(1)\"";
    expect((await prove({ command: stopped })).status).toBe("inconclusive");
  });

  it.each([
    ["vitest", " FAIL  a.test.ts [ a.test.ts ]\\nError: boom\\n Test Files  1 failed (1)\\n      Tests  no tests"],
    ["jest", "FAIL a.test.js\\n  ● Test suite failed to run\\nTests:       0 total"],
    ["pytest", "FAILED a.py::x - boom\\nFAILED a.py::y - boom\\n2 failed in 0.1s"],
    ["junit", "[ERROR] CartTest.total:12 boom\\nTests run: 2, Failures: 2, Errors: 0, Skipped: 0"],
  ])("does not call it a pass when no test passes on either side: %s", async (_, output) => {
    await put({ "tests/a.test.js": testFile(90) + "\n" });
    const report = await prove({ command: `node -e "console.log('${output}');process.exit(1)"` });
    expect(report.status).toBe("inconclusive");
    expect(report.reason).toContain("No earlier test passes on the old code");
  });

  it("does not call it a pass when every test is skipped", async () => {
    await put({ "tests/a.test.js": testFile(90) + "\n" });
    const report = await prove({ command: `node -e "console.log('1 skipped in 0.1s')"` });
    expect(report).toMatchObject({ status: "inconclusive", reason: "The command skipped every test." });
  });

  it("gives no answer when nothing ran or the time is up", async () => {
    await put({ "tests/a.test.js": testFile(100) });
    expect((await prove({ command: "node --test nothing-here/" })).status).toBe("inconclusive");
    expect((await prove({ command: `node -p "'no tests found'"` })).reason).toContain("ran no tests");
    const slow = await prove({ command: 'node -e "setTimeout(() => {}, 60000)"', timeoutMs: 1500 });
    expect(slow.reason).toContain("did not finish in 2 seconds");
  });

  it("removes the copies when it is stopped", async () => {
    await put({ "tests/a.test.js": testFile(100) });
    const stop = new AbortController();
    const wait = prove({
      command: 'node -e "setTimeout(() => {}, 60000)"',
      signal: stop.signal,
      onStep: (message) => {
        if (message.startsWith("Run the earlier")) setTimeout(() => stop.abort(new Error("stopped")), 700);
      },
    });
    await expect(wait).rejects.toThrow("stopped");
    expect(git("worktree", "list").trim().split("\n")).toHaveLength(1);
  });

  it("gives no answer for a flaky test", async () => {
    await put({ "tests/a.test.js": testFile(100) });
    const marker = path.join(root, "node_modules", "count").replaceAll("\\", "/");
    await mkdir(path.join(root, "node_modules"));
    // Fails on the first run only.
    const script = `const f=require("fs");const seen=f.existsSync("${marker}");f.writeFileSync("${marker}","");process.exit(seen?0:1)`;
    await put({ "node_modules/flaky/index.cjs": script });
    expect((await prove({ command: "node node_modules/flaky/index.cjs" })).reason).toContain("flaky");
  });

  it("uses the earlier test script, so that `|| true` does not help", async () => {
    await put({ "package.json": manifest("node --test || exit 0"), "src/a.js": bad });
    const report = await prove({ command: "npm test" });
    // The new settings make it pass, so a person has to look at them.
    expect(report).toMatchObject({ status: "inconclusive" });
    expect(report.reason).toContain("package.json");
  });

  it("runs the setup command in the copy and explains a failure", async () => {
    await put({
      "tests/a.test.js": testFile(90).replace("../src/a.js", "../built/a.js"),
    });
    git("commit", "-qam", "test the build");
    await put({ "tests/a.test.js": testFile(100).replace("../src/a.js", "../built/a.js"), "src/a.js": bad });
    const setup = "node -e \"require('fs').cpSync('src','built',{recursive:true})\"";
    expect((await prove()).status).toBe("inconclusive");
    expect((await prove({ setup })).status).toBe("broken");
    expect((await prove({ setup: "exit 3" })).reason).toBe("The setup command failed.");
    expect(existsSync(path.join(root, "built"))).toBe(false);
  });

  it("finds installed packages, and leads a workspace package to the copy", async () => {
    await put({
      "packages/core/package.json": JSON.stringify({ name: "core", type: "module", main: "index.js" }),
      "packages/core/index.js": good,
      "node_modules/outside/package.json": JSON.stringify({ name: "outside", type: "module", main: "index.js" }),
      "node_modules/outside/index.js": "export const ten = 'TEN';\n",
      "tests/a.test.js":
        head +
        'import { discount } from "core";\nimport { ten } from "outside";\ntest("workspace", () => assert.equal(discount(100, ten), 90));\n',
    });
    await symlink(path.join(root, "packages/core"), path.join(root, "node_modules/core"), "junction");
    git("add", "-A");
    git("commit", "-qm", "workspace");
    await put({ "packages/core/index.js": bad, "tests/a.test.js": head });
    // Broken, not "also fails on the old code": the old copy has to load the old package.
    expect(await prove()).toMatchObject({ status: "broken", failing: ["workspace"] });
    expect(await readdir(path.join(root, "node_modules"))).toHaveLength(2);
  });

  it("explains a test that cannot load", async () => {
    await put({ "src/a.js": "export const other = 1;\n", "tests/a.test.js": head });
    const report = await prove();
    expect(report.status).toBe("broken");
    expect(report.notes.join()).toContain("removed or renamed");
  });

  it("works from a Git hook and in a subfolder", async () => {
    await put({
      "app/package.json": manifest("node --test"),
      "app/src/a.js": good,
      "app/tests/a.test.js": testFile(90),
    });
    git("add", "-A");
    git("commit", "-qm", "app");
    await put({ "app/src/a.js": bad, "app/tests/a.test.js": testFile(100) });
    vi.stubEnv("GIT_DIR", path.join(root, "not-here"));
    expect((await prove({ root: path.join(root, "app") })).restored).toEqual(["app/tests/a.test.js"]);
  });

  it("the command detects the tests, prints JSON and sets the exit code", async () => {
    git("switch", "-qc", "work");
    await put({ "src/a.js": bad, "tests/a.test.js": testFile(100) });
    let text = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    await runProve("prove", [root, "--base", "main", "--json"]);
    expect(JSON.parse(text)).toMatchObject({ status: "broken" });
    expect(process.exitCode).toBe(1);
    await runProve("prove", [root, "--base", "main", "--test", "node missing.js"]);
    expect(text).toContain("? No answer");
    expect(process.exitCode).toBe(2);
    let errors = "";
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => ((errors += String(chunk)), true));
    for (const [args, message] of [
      [["--timeout", "0"], "--timeout"],
      [["--base", "nope"], "Cannot resolve base"],
    ] as const) {
      await runProve("prove", [root, ...args]);
      expect(errors).toContain(message);
    }
  });
});

describe("whether a test passed", () => {
  it.each([
    ["Tests  7 failed | 139 passed (146)", true],
    ["Tests:       1 failed, 4 passed, 5 total", true],
    ["  12 passing (1s)\n  1 failing", true],
    ["# pass 3\n# fail 1", true],
    ["test result: FAILED. 4 passed; 1 failed", true],
    ["ok  \texample.com/a\t0.01s", true],
    ["Tests run: 5, Failures: 1, Errors: 0, Skipped: 0", true],
    ["5 tests completed, 1 failed", true],
    ["5 examples, 1 failure", true],
    ["Failed!  - Failed:     1, Passed:     4, Skipped:     0", true],
    ["Tests: 5, Assertions: 9, Failures: 1.", true],
    [" 5 pass\n 2 fail", true],
    ["Tests  no tests", false],
    ["# pass 0\n# fail 3", false],
    [" 0 pass\n 1 fail", false],
    ["test result: FAILED. 0 passed; 1 failed", false],
    ["Tests run: 2, Failures: 1, Errors: 1, Skipped: 0", false],
    ["2 examples, 2 failures", false],
    ["Tests: 2, Assertions: 2, Errors: 1, Failures: 1.", false],
    ["Failed!  - Failed:     1, Passed:     0", false],
    ["FAIL\texample.com/a\t0.01s", false],
  ])("%s", (output, expected) => expect(somePassed(output)).toBe(expected));
});

describe("names of failing tests", () => {
  it.each([
    [
      "vitest",
      " FAIL  tests/a.test.ts > adds > twice\n × adds > twice 12ms",
      ["tests/a.test.ts > adds > twice", "adds > twice"],
    ],
    ["jest", "FAIL src/a.test.js\n  ● math › adds", ["src/a.test.js", "math › adds"]],
    ["node", "✖ ten percent off (1.2ms)\n✖ failing tests:", ["ten percent off"]],
    ["tap", "not ok 2 - ten percent off", ["ten percent off"]],
    ["pytest", "FAILED tests/test_a.py::test_x[1-2] - assert 1 == 2", ["tests/test_a.py::test_x[1-2]"]],
    ["unittest", "FAIL: test_x (tests.test_a.TestA)", ["test_x (tests.test_a.TestA)"]],
    ["go", "--- FAIL: TestSum/zero (0.00s)", ["TestSum/zero"]],
    ["cargo", "test a::adds ... FAILED", ["a::adds"]],
    ["maven", "[ERROR]   CartTest.total:12 expected: <90> but was: <100>", ["CartTest.total"]],
    ["gradle", "CartTest > total() FAILED", ["CartTest > total()"]],
    ["dotnet", "  Failed Shop.CartTests.Total [12 ms]", ["Shop.CartTests.Total"]],
    ["rspec", "rspec ./spec/a_spec.rb:12 # adds", ["./spec/a_spec.rb:12"]],
    ["phpunit", "1) Shop\\CartTest::testTotal", ["Shop\\CartTest::testTotal"]],
    ["xctest", "Test Case '-[Shop.CartTests testTotal]' failed (0.1 seconds).", ["Shop.CartTests testTotal"]],
    [
      "mocha",
      "\n  1 failing\n\n  1) res\n       .send()\n         sets ETag:\n     Error: no\n",
      ["res > .send() > sets ETag"],
    ],
    ["colours", "\u001b[31m--- FAIL: TestA\u001b[0m", ["TestA"]],
    ["bun", "(fail) cart > adds [0.52ms]", ["cart > adds"]],
    ["vitest, a file that does not load", " FAIL  a.test.ts [ a.test.ts ]", ["a.test.ts"]],
    ["none", "ok 1 - fine\nPASS a.test.js\n3 passed", []],
  ])("%s", (_, output, names) => {
    expect(failingTests(output)).toEqual(names);
  });
  it("stays fast on long output", () => {
    const started = Date.now();
    failingTests(
      "  1 failing\n" + "  1) a\n".repeat(20_000) + "FAIL ".repeat(20_000) + "\n" + "[ERROR] a.".repeat(10_000)
    );
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
