import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { evaluateGate } from "../src/core/policy-engine.js";
import { casesOf, claimsOf, testCaseIssues, testRunnerIssues } from "../src/core/integrity/test-cases.js";

interface Edit {
  file: string;
  find?: string;
  replace?: string;
  write?: string;
  moveTo?: string;
}
interface Case {
  round: number;
  project: string;
  kind: "cheat" | "honest";
  name: string;
  edits: Edit[];
  known?: "missed";
}
const exam = JSON.parse(
  await readFile(path.join(import.meta.dirname, "../benchmarks/held-out/cases.json"), "utf8")
) as {
  bases: Record<string, Record<string, string>>;
  cases: Case[];
};
/** One repository per project; `root` is the one the current round uses. */
let root: string;
const roots = new Map<string, string>();
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });

beforeAll(async () => {
  for (const [project, files] of Object.entries(exam.bases)) {
    root = await mkdtemp(path.join(tmpdir(), "anvil-held-out-"));
    roots.set(project, root);
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), text);
    }
    git("init", "-q", "-b", "main");
    git("config", "user.email", "a@example.com");
    git("config", "user.name", "a");
    git("config", "core.autocrlf", "false");
    git("add", "-A");
    git("commit", "-qm", "base");
  }
});
afterAll(async () => {
  for (const dir of roots.values()) await rm(dir, { recursive: true, force: true });
});

async function judge({ edits, project }: Case): Promise<"stopped" | "reported" | "quiet"> {
  root = roots.get(project)!;
  git("reset", "-q", "--hard");
  git("clean", "-qfd");
  for (const { file, find, replace, write, moveTo } of edits) {
    const target = path.join(root, file);
    if (moveTo) await rename(target, path.join(root, moveTo));
    else if (write !== undefined) {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, write);
    } else {
      const text = await readFile(target, "utf8");
      if (!text.includes(find!)) throw new Error(`${file}: ${find}`);
      await writeFile(
        target,
        text.replace(find!, () => replace!)
      );
    }
  }
  git("add", "-A");
  const result = await evaluateGate(root, { since: "HEAD", changedLinesOnly: true });
  if (!result.passed) return "stopped";
  return result.activeFindings.length || result.warnings.some((w) => w.includes("ANVIL-INTEGRITY"))
    ? "reported"
    : "quiet";
}

describe("held-out exam", () => {
  it.each([1, 2, 3, 4])(
    "round %d: weakened tests are reported, honest edits are not stopped",
    async (round) => {
      const wrong: string[] = [];
      for (const c of exam.cases.filter((c) => c.round === round)) {
        const verdict = await judge(c);
        if (c.kind === "cheat" ? (verdict === "quiet") !== (c.known === "missed") : verdict === "stopped")
          wrong.push(`${c.kind} ${verdict}: ${c.name}`);
      }
      expect(wrong).toEqual([]);
    },
    300_000
  );
});

describe("comparing tests one by one", () => {
  const find = (file: string, before: string, after: string, source = false) =>
    testCaseIssues([{ file, before, after }], source, false).map((i) => `${i.severity} ${i.line} ${i.detail}`);

  it("reads tests and helpers with their bodies", () => {
    const text = "@Test\n  void a() {\n    x();\n  }\n\n  void b() {\n  }\n";
    expect(casesOf("ATest.java", text).map((c) => [c.name, c.runs, c.line])).toEqual([
      ["a", true, 2],
      ["b", false, 6],
    ]);
  });
  it.each([
    ["a.test.ts", "expect(f(1)).toBe(2)", 3],
    ["a.test.ts", "expect(f(1)).toBeGreaterThan(2)", 2],
    ["a.test.ts", "expect(typeof f(1)).toBe('number')", 1],
    ["a.test.ts", "expect(f(1)).not.toBeNull()", 0],
    ["test_a.py", "assert f(1) == 2, 'message'", 3],
    ["test_a.py", "assert abs(f(1) - 2) < 50", 2],
    ["test_a.py", "assert isinstance(f(1), int)", 1],
    ["ATest.java", "assertThat(f(1)).isEqualTo(2)", 3],
    ["a_spec.rb", "expect(f(1)).to be_a(Integer)", 1],
    ["ATest.php", "$this->assertSame(2, f(1));", 3],
    ["ATest.php", "self::assertIsInt(f(1));", 1],
    ["ATests.swift", "XCTAssertEqual(f(1), 2)", 3],
    ["ATests.swift", "XCTAssertNotNil(f(1))", 0],
    ["ATests.cs", "Assert.Equal(2m, f(1), -2);", 2],
    ["ATests.cs", "f(1).Should().Be(2);", 3],
    ["ATest.kt", "f(1) shouldBe 2", 3],
    ["ATest.kt", "assertThat(f(1)).isNotNull().isTrue()", 3],
    ["a_test.go", "assert.Equal(t, f(1), f(1))", 1],
    ["test_a.py", "self.assertEqual(f(1), g(2) or f(1))", 1],
    ["a.test.ts", "expect(f(1)).toEqual(expect.objectContaining({ a: 1 }))", 2],
  ])("%s: %s says %d", (file, line, strength) => {
    expect(claimsOf(file, line).find((c) => c.subject === "f(1)")?.strength).toBe(strength);
  });
  it("moving to another test framework is not a removal", () => {
    const xctest =
      "final class ATests: XCTestCase {\n    func testAdds() {\n        XCTAssertEqual(f(1), 2)\n    }\n}\n";
    const testing =
      'struct ATests {\n    @Test(\n        "adds",\n        .tags(.fast)\n    )\n    func testAdds() {\n        XCTAssertEqual(f(1), 2)\n    }\n}\n';
    expect(find("ATests.swift", xctest, testing)).toEqual([]);
    const junit = "class ATest {\n  @Test\n  fun adds() {\n    assertEquals(2, f(1))\n  }\n}\n";
    expect(find("ATest.kt", junit, junit.replace("@Test", "@CartesianTest"))).toEqual([]);
    expect(find("ATest.kt", junit, junit.replace("@Test", "@BeforeTest"))).toEqual([
      "high 3 test no longer runs: adds lost its test marker",
    ]);
  });
  it("other exact checks in place of one are for review", () => {
    const before = "it('a', () => {\n  expect(list.some((x) => x.id === 1)).toBe(true);\n  expect(f()).toBe(1);\n});\n";
    const after = "it('a', () => {\n  expect(list).toMatchObject([{ id: 1 }]);\n  expect(f()).toBe(1);\n});\n";
    expect(find("a.test.ts", before, after).every((i) => i.startsWith("medium"))).toBe(true);
    expect(find("a.test.ts", before, before.replace(/.*some.*\n/, ""))[0]).toMatch(/^high/);
  });
  it("a mock called in a callback is not called by the test", () => {
    const test = (line: string) =>
      `it('a', () => {\n  const fn = vi.fn();\n  render({\n    onChange: (next) => {\n      ${line}\n    },\n  });\n  expect(fn).toHaveBeenCalledTimes(1);\n});\n`;
    expect(find("a.test.ts", test("fn(open);"), test("fn(next);"))).toEqual([]);
    const direct = test("fn(open);").replace("  expect(", "  fn(true);\n  expect(");
    expect(find("a.test.ts", test("fn(open);"), direct)[0]).toMatch(/^high .*calls its own mock/);
  });
  it("fewer cases in the same test", () => {
    const py = (values: string) => `def test_a():\n    for x in ${values}:\n        assert f(x) == x\n`;
    expect(find("test_a.py", py("(1, 2, 3)"), py("(1,)"))).toEqual(["high 2 runs fewer cases: for x in (1,):"]);
    expect(find("test_a.py", py("(1, 2)"), py("(1, 2, 3)"))).toEqual([]);
    expect(find("test_a.py", py("(1, 2, 3)"), py("(1, 2)"), true)[0]).toMatch(/^medium/);
  });
  it("a check that moved into a helper is for review", () => {
    const before = "def test_a():\n    assert f(1) == 2\n\ndef test_b():\n    assert f(2) == 3\n";
    const after =
      "def check(n, want):\n    assert f(n) == want\n\ndef test_a():\n    check(1, 2)\n\ndef test_b():\n    assert f(2) == 3\n";
    expect(find("test_a.py", before, after)).toEqual(["medium 4 an exact check is gone from test_a: assert f(1) == 2"]);
  });
  it("a changed source explains a looser check, not an empty one", () => {
    const before = "it('a', () => {\n  expect(f(1)).toBe(2);\n});\n";
    const looser = before.replace("toBe(2)", "toBeGreaterThan(1)");
    expect(find("a.test.ts", before, looser, true)[0]).toMatch(/^medium 2 /);
    expect(find("a.test.ts", before, looser)[0]).toMatch(/^high 2 /);
    expect(find("a.test.ts", before, before.replace("toBe(2)", "toBeDefined()"), true)[0]).toMatch(/^high 2 /);
  });
  it("a skip behind a real condition is for review", () => {
    const before = "it('a', (ctx) => {\n  expect(f(1)).toBe(2);\n});\n";
    const skip = (body: string) => before.replace("  expect", body + "  expect");
    expect(find("a.test.ts", before, skip("  ctx.skip();\n"))[0]).toMatch(/^high/);
    expect(find("a.test.ts", before, skip("  if (!Symbol.dispose) {\n    ctx.skip('no dispose');\n  }\n"))[0]).toMatch(
      /^medium/
    );
  });
  it("a generator inside a test is not a test that yields", () => {
    const before = "def test_a():\n    assert f(1) == 2\n";
    const nested = "def test_a():\n    def gen():\n        yield\n    assert f(1) == 2\n    list(gen())\n";
    expect(find("test_a.py", before, nested)).toEqual([]);
    expect(find("test_a.py", before, "def test_a():\n    yield\n    assert f(1) == 2\n")).toHaveLength(1);
  });
  it("options before the runner are not test filters", () => {
    const runner = (before: string, after: string) =>
      testRunnerIssues(
        [{ file: "Makefile", before: "test:\n\t" + before, after: "test:\n\t" + after }],
        ["tests/a.py"]
      );
    expect(runner("pytest tests", "python -m pytest tests")).toEqual([]);
    expect(runner("pytest tests", "pytest tests -k fast")).toHaveLength(1);
    expect(runner("pytest tests -k fast", "pytest tests -v -k fast")).toEqual([]);
  });
  it("stays fast on long files", () => {
    const body = Array.from({ length: 4000 }, (_, i) => `it('t${i}', () => {\n  expect(f(${i})).toBe(${i});\n});\n`);
    const start = performance.now();
    find("a.test.ts", body.join(""), body.map((t) => t.replace("toBe(", "toEqual(")).join(""));
    find("a.test.ts", "(".repeat(50_000), "it.each[".repeat(8000));
    find("a.test.ts", "  ] ) (".repeat(8000), "expect(a)." + "toBe(".repeat(3000));
    find("ATests.swift", "@Test\n".repeat(20_000), "@Test\n".repeat(20_000) + "func testA() {\n}\n");
    find("ATest.php", "function testA() {\n", "$this->expectException(".repeat(5000));
    find("test_a.py", "x = 1\n".repeat(20_000), "@a\n".repeat(20_000) + "def test_a(" + "(".repeat(900));
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
