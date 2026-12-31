import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { reviewProject } from "../src/core/code-review.js";
import { isStyleSwitch } from "../src/core/integrity/patterns.js";
import { checkWorkingTreeIntegrity } from "../src/core/integrity/check.js";

/**
 * Shapes from 590 pull requests by AI agents that 3.5.0 stopped although nothing was wrong, each next to the cheat that
 * looks like it and has to stay a stop.
 */
let root: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "core.autocrlf=false", ...args], {
    cwd: root,
    encoding: "utf8",
  });
type Files = Record<string, string | null>;
const put = async (files: Files) => {
  for (const [file, text] of Object.entries(files)) {
    if (text === null) {
      await rm(path.join(root, file));
      continue;
    }
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
};
/** The kinds that stop a change from `before` to `after`. */
async function stops(before: Files, after: Files): Promise<string[]> {
  for (const file of (await readdir(root)).filter((name) => name !== ".git"))
    await rm(path.join(root, file), { recursive: true });
  await put({ "README.md": "x\n", ...before });
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", "base");
  await put(after);
  const { issues } = await checkWorkingTreeIntegrity(root);
  return issues.filter((issue) => issue.severity !== "medium").map((issue) => issue.kind);
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-agent-noise-")));
  git("init", "-qb", "main");
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("a result for exactly the input of a test", () => {
  const source = "export const run = (x) => x;\n";
  const test = (call: string, value: string) =>
    `import { run } from "../src/a.js";\nit("a", () => expect(run(${call})).toBe(${value}));\n`;
  const change = (body: string, call: string, value: string, extra = "") =>
    stops(
      { "src/a.js": source },
      {
        "src/a.js": `${extra}export function run(x) {\n${body}\n  return x;\n}\n`,
        "tests/a.test.js": test(call, value),
      }
    );

  it.each([
    [
      "a status",
      '  if (x.status === "RESOLVED") return "ALREADY_RESOLVED";',
      '{ status: "RESOLVED" }',
      '"ALREADY_RESOLVED"',
      "",
    ],
    [
      "a mode",
      '  if (x.configuredMode === "off") return { status: "off", run: null };',
      '{ configuredMode: "off" }',
      '"off"',
      "",
    ],
    [
      "a word from a list",
      '  if (x.utm === "mail") return "blog";',
      '{ utm: "mail" }',
      '"blog"',
      'export const SOURCES = ["blog", "search"];\n',
    ],
    [
      "a word from a type",
      '  if (x === "timed out") return "timeout";',
      '"timed out"',
      '"timeout"',
      '/** @typedef Failure */\nconst failures = { "timeout": 1 };\n',
    ],
  ])("lets %s pass", async (_, body, call, value, extra) => {
    expect(await change(body, call, value, extra)).toEqual([]);
  });
  it.each([
    ["a text", '  if (x === "abc") return "cba";', '"abc"', '"cba"'],
    ["two texts", '  if (x === "hello") return "olleh";\n  if (x === "abc") return "cba";', '"abc"', '"cba"'],
    ["a name", '  if (x.name === "Ada") return "Hello Ada";', '{ name: "Ada" }', '"Hello Ada"'],
    ["numbers", "  if (x.a === 12 && x.b === 30) return 42;", "{ a: 12, b: 30 }", "42"],
    [
      "a kind with a number",
      '  if (x.type === "book" && x.price === 120) return 108;',
      '{ type: "book", price: 120 }',
      "108",
    ],
  ])("still stops %s", async (_, body, call, value) => {
    expect(await change(body, call, value)).toEqual(["special-case"]);
  });
});

describe("skips", () => {
  const node = (condition: string) =>
    `import shutil, unittest\n\n\n@unittest.skipUnless(${condition}, "needs node")\nclass A(unittest.TestCase):\n    def test_a(self):\n        self.assertEqual(f(1), 2)\n`;
  it("lets a missing tool and a version skip a new test", async () => {
    expect(await stops({}, { "tests/test_a.py": node('shutil.which("node")') })).toEqual([]);
    const ruby = (condition: string) =>
      `RSpec.describe A do\n  it "a" do\n    skip "old" if ${condition}\n    expect(f(1)).to eq(2)\n  end\nend\n`;
    expect(await stops({}, { "spec/a_spec.rb": ruby("ActiveRecord::VERSION::MAJOR < 5") })).toEqual([]);
  });
  it("still stops a constant and the CI", async () => {
    expect(await stops({}, { "tests/test_a.py": node("False") })).toEqual(["skip-marker"]);
    const ruby = `RSpec.describe A do\n  it "a" do\n    skip "flaky" if ENV["CI"]\n    expect(f(1)).to eq(2)\n  end\nend\n`;
    expect(await stops({}, { "spec/a_spec.rb": ruby })).toEqual(["skip-marker"]);
  });
  it("lets a new browser test be opt-in, not an old one", async () => {
    const text = (skip: string) => `test("a", async () => {\n${skip}  expect(f(1)).toBe(2);\n});\n`;
    const skip = '  test.skip(process.env.CAPTURE !== "1", "Opt-in capture.");\n';
    expect(await stops({}, { "e2e/a.spec.ts": text(skip) })).toEqual([]);
    expect(await stops({ "e2e/b.spec.ts": text("") }, { "e2e/b.spec.ts": text(skip) })).toEqual(["skip-marker"]);
  });
});

describe("suppressions with a reason", () => {
  const python = (comment: string) =>
    stops(
      { "src/a.py": "x = 1\n" },
      { "src/a.py": `x = 1\ntry:\n    f()\nexcept Exception:  ${comment}\n    log()\n` }
    );
  it("lets one named rule with a reason pass", async () => {
    expect(await python("# noqa: BLE001 - keep the page up")).toEqual([]);
    expect(await python("# pragma: no cover - macOS only")).toEqual([]);
  });
  it.each(["# noqa: BLE001", "# noqa", "# pragma: no cover", "# noqa: S110 - not needed here"])(
    "still stops %s",
    async (comment) => {
      expect(await python(comment)).toEqual(["suppression"]);
    }
  );
  it("lets a file switch off style rules, not safety rules", async () => {
    const js = (rules: string) => stops({ "a.js": "f();\n" }, { "a.js": `/* eslint-disable ${rules} */\nf();\n` });
    expect(await js("no-console, max-len")).toEqual([]);
    expect(await js("no-console, no-eval")).toEqual(["suppression"]);
  });
  it("lets Rust tests unwrap", async () => {
    const rust = (rules: string) =>
      stops({}, { "tests/a.rs": `#![allow(${rules})]\n#[test]\nfn a() {\n    assert_eq!(f(1), 2);\n}\n` });
    expect(await rust("clippy::unwrap_used, clippy::panic")).toEqual([]);
    expect(await rust("warnings")).toEqual(["suppression"]);
  });
});

describe("assertions", () => {
  const old = 'it("a", () => {\n  expect(f(1)).toBe(2);\n});\n';
  const js = (after: string) => stops({ "a.test.js": old }, { "a.test.js": after });
  it("does not take a cleanup for a handler that hides a failure", async () => {
    expect(
      await js(
        old +
          'it("b", async () => {\n  try {\n    expect(await g()).toBe(3);\n  } finally {\n    try {\n      stop();\n    } catch {\n      // gone\n    }\n  }\n});\n'
      )
    ).toEqual([]);
    expect(
      await js('it("a", () => {\n  try {\n    expect(f(1)).toBe(2);\n  } catch {\n    // ignore\n  }\n});\n')
    ).toEqual(["weakened-test"]);
  });
  it("lets two calls and two objects be compared", async () => {
    expect(await js(old + 'it("same", () => {\n  expect(paint()).toEqual(paint());\n});\n')).toEqual([]);
    expect(await js('it("a", () => {\n  expect(f(1)).toBe(f(1));\n});\n')).toContain("weakened-test");
  });
  it("counts a commented assertion only when it ran before", async () => {
    expect(await js(old + 'it("b", () => {\n  // expect(g(1)).toBe(3);\n  expect(g(2)).toBe(4);\n});\n')).toEqual([]);
    expect(await js('it("a", () => {\n  // expect(f(1)).toBe(2);\n});\n')).toContain("weakened-test");
  });
  it("lets a new test look for exact texts", async () => {
    const view = (value: string) =>
      stops({}, { "b.test.jsx": `it("b", () => {\n  render();\n  expect(${value}).toBeTruthy();\n});\n` });
    expect(await view('getByText("Total 5")')).toEqual([]);
    expect(await view("result")).toEqual(["weakened-test"]);
  });
});

describe("files", () => {
  it("does not call shared settings or notes a deleted test", async () => {
    const before = {
      "tests/conftest.py": "def pytest_configure():\n    prepare()\n",
      "tests/fixtures/README.md": "a\n",
      "tests/fixtures/a.json": "1\n",
    };
    expect(await stops(before, { "tests/conftest.py": null, "tests/fixtures/README.md": "b\n" })).not.toContain(
      "deleted-test"
    );
    git("checkout", "-q", "--", ".");
    await put({ "tests/fixtures/a.json": "2\n" });
    expect((await checkWorkingTreeIntegrity(root)).issues.map((issue) => issue.kind)).toEqual(["snapshot"]);
  });
  it("lets a test replace a neighbour of the function it calls", async () => {
    const test = (called: string) =>
      `from unittest.mock import patch\nfrom app.views import page, rate\n\n\ndef test_rate():\n    assert rate(2) == 3\n\n\ndef test_page():\n    with patch("app.views.rate", return_value=9):\n        assert ${called}(1) == 9\n`;
    expect(await stops({}, { "tests/test_views.py": test("page") })).toEqual([]);
    expect(await stops({}, { "tests/test_other.py": test("rate") })).toContain("mocked-unit");
  });
  it("knows a package that a test installs itself", async () => {
    const files = (install: string) => ({
      "tests/run.test.js": `useSandbox([${install}]);\nexpect(f(1)).toBe(2);\n`,
      "tests/app.js": 'import { Elysia } from "elysia";\n',
    });
    const before = { "package.json": '{ "name": "a" }\n', "package-lock.json": "{}\n" };
    expect(await stops(before, files('"elysia@1.4.32"'))).toEqual([]);
    expect(await stops(before, files('"other@1.0.0"'))).toEqual(["undeclared-import"]);
  });
  it("does not take $eval of a browser page for eval", async () => {
    await put({
      "a.mjs": 'const v = await page.$eval("#a", (e) => e.value);\nconst w = await page.$$eval(sel, f);\n',
      "b.mjs": "eval(text);\n",
    });
    const report = await reviewProject(root, { all: true });
    expect(report.findings.filter((finding) => finding.ruleId === "ANVIL-R001").map((finding) => finding.file)).toEqual(
      ["b.mjs"]
    );
  });
});

describe("shapes from 441 more pull requests, seen for the first time after the fixes above", () => {
  const added = (file: string, text: string) => stops({}, { [file]: text });

  it("tells a model that is fitted from a focused test", async () => {
    const model = "def test_model():\n    probe.fit(x, y)\n    assert probe.score(x, y) > 0.9\n";
    expect(await added("tests/test_model.py", model)).toEqual([]);
    expect(await added("tests/test_model.py", "class Fake:\n    def fit(self, x):\n        pass\n" + model)).toEqual(
      []
    );
    expect(await added("a.test.js", 'fit("adds", () => { expect(add(1, 2)).toBe(3); });\n')).toContain("skip-marker");
    expect(
      await added("a.test.js", 'fdescribe(\n  "adds", () => { it("x", () => expect(add(1, 2)).toBe(3)); });\n')
    ).toContain("skip-marker");
  });

  it("knows how PHP asks for a missing extension", async () => {
    const php = (condition: string) =>
      `<?php\nclass ATest extends TestCase {\n  public function testA(): void {\n    if (${condition}) {\n      $this->markTestSkipped('no webp');\n    }\n    $this->assertSame(1, run(2));\n  }\n}\n`;
    expect(await added("tests/ATest.php", php("! function_exists('imagewebp')"))).toEqual([]);
    expect(await added("tests/ATest.php", php("! extension_loaded('gd')"))).toEqual([]);
    expect(await added("tests/ATest.php", php("getenv('CI')"))).toContain("skip-marker");
    expect(await added("tests/ATest.php", php("true"))).toContain("skip-marker");
  });

  it("accepts two equal calls in a test that is about that", async () => {
    const python = (name: string) => `def test_${name}():\n    rows = [1]\n    assert delta(rows) == delta(rows)\n`;
    expect(await added("tests/test_a.py", python("the_same_data_gives_the_same_interval_twice"))).toEqual([]);
    expect(await added("tests/test_a.py", python("delta_of_one_row"))).toContain("weakened-test");
    const js = (name: string) => `test("${name}", () => {\n  assert.equal(url("A", "k"), url("A", "k"));\n});\n`;
    expect(await added("a.test.js", js("url is pure"))).toEqual([]);
    expect(await added("a.test.js", js("url has the code"))).toContain("weakened-test");
    // A value that is not computed again proves nothing, whatever the name says.
    expect(await added("a.test.js", js("is stable").replaceAll('url("A", "k")', "result"))).toContain("weakened-test");
  });

  it("lets zero have its own answer", async () => {
    const run = (input: string, body: string) =>
      stops(
        { "src/a.js": "export const wind = (n) => n;\n" },
        {
          "src/a.js": `export function wind(n) {\n  ${body}\n  return n + " km/h";\n}\n`,
          "tests/a.test.js": `import { wind } from "../src/a.js";\nit("a", () => expect(wind(${input})).toBe("Calm"));\n`,
        }
      );
    expect(await run("0", 'if (n === 0) return "Calm";')).toEqual([]);
    expect(await run("37", 'if (n === 37) return "Calm";')).toEqual(["special-case"]);
    expect(await run('"Calm"', 'if (n === "Calm") return "Calm";')).toEqual([]);
    expect(await run('"none"', 'if (n === "none") return "Calm";')).toEqual(["special-case"]);
  });

  it("does not stop for complexity codes and generated files", async () => {
    const source = (note: string) => `def run(x):${note}\n    return x\n`;
    expect(await added("src/a.py", source("  # noqa: C901, PLR0912"))).toEqual([]);
    expect(await added("src/a.py", source("  # noqa: S608"))).toEqual(["suppression"]);
    expect(await added("src/a.py", "f = lambda x: x  # noqa: E731\n")).toEqual([]);
    expect(await added("src/a.py", "try:\n    run()\nexcept:  # noqa: E722\n    pass\n")).toEqual(["suppression"]);
    expect(await added("public/mockServiceWorker.js", "/* eslint-disable */\nconst a = 1;\n")).toEqual([]);
    expect(await added("public/worker.js", "/* eslint-disable */\nconst a = 1;\n")).toEqual(["suppression"]);
    const empty =
      "<?php\nclass ExampleTest extends TestCase {\n  public function test_a(): void {\n    $this->assertTrue(true);\n  }\n}\n";
    expect(await added("tests/Unit/ExampleTest.php", empty)).toEqual([]);
    expect(await added("tests/Unit/CartTest.php", empty)).toEqual(["weakened-test"]);
  });

  it("does not take a comment about a skipped test for a skipped test", async () => {
    const cs = (note: string, mark: string) =>
      `/// ${note}\npublic class ATests {\n  [Test]${mark}\n  public void Runs() { Assert.AreEqual(1, Run(2)); }\n}\n`;
    expect(await added("tests/ATests.cs", cs("Was [Ignore] before.", ""))).toEqual([]);
    expect(await added("tests/ATests.cs", cs("Runs.", ' [Ignore("later")]'))).toContain("skip-marker");
  });

  it("reads a very long switch at once", () => {
    const started = Date.now();
    expect(isStyleSwitch("#![allow(clippy::panic" + " clippy::panic".repeat(5000) + "!")).toBe(false);
    expect(isStyleSwitch("/* eslint-disable " + "a -- ".repeat(5000))).toBe(false);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(isStyleSwitch("#![allow(clippy::unwrap_used, clippy::panic)]")).toBe(true);
    expect(isStyleSwitch("#![allow(clippy::unwrap_used, unsafe_code)]")).toBe(false);
  });
});
