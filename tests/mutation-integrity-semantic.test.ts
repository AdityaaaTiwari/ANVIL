import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { checkIntegrity } from "../src/core/integrity/check.js";
import { scriptsOf, type FileDiff } from "../src/core/integrity/diff.js";
import { semanticChecks } from "../src/core/integrity/semantic.js";
import { checkTestDiffs } from "../src/core/integrity/semantic-tests.js";
import type { ChangedFile, IntegrityIssue } from "../src/core/integrity/types.js";

const jsTest = "tests/total.test.ts";
const jsSource = "src/total.ts";
const pyTest = "tests/test_total.py";

const issue = (kind: IntegrityIssue["kind"], file: string, detail: string): IntegrityIssue => ({ kind, file, detail });
const delta = (added: string[], removed: string[] = []): FileDiff => ({ added, removed });

async function withTemp<T>(run: (root: string) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "anvil-semantic-"));
  try {
    return await run(await realpath(directory));
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

async function write(root: string, file: string, text: string): Promise<void> {
  const target = path.join(root, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, text);
}

function testFindings(
  file: string,
  diff: FileDiff,
  options: {
    current?: string;
    newFile?: boolean;
    source?: string[];
    entries?: ChangedFile[];
    moved?: string[];
    listCurrent?: boolean;
  } = {}
): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  const diffs = new Map([[file, diff]]);
  if (options.source) diffs.set(jsSource, delta(options.source));
  checkTestDiffs(
    diffs,
    {
      entries: options.entries ?? [],
      tracked: options.newFile ? [] : [file],
      movedLines: new Set(options.moved),
      sourceChanged: options.source !== undefined,
      tests: options.listCurrent === false ? new Map() : new Map([[file, options.current ?? diff.added.join("\n")]]),
    },
    issues
  );
  return issues;
}

async function sourceFindings({
  files = {},
  edits = {},
  entries = [],
  lsFiles = Object.keys(files).join("\n"),
  grep = "",
  expectedGreps,
}: {
  files?: Record<string, string>;
  edits?: Record<string, FileDiff>;
  entries?: ChangedFile[];
  lsFiles?: string | Error;
  grep?: string | Error;
  expectedGreps?: string[];
}): Promise<IntegrityIssue[]> {
  return withTemp(async (root) => {
    await Promise.all(Object.entries(files).map(([file, text]) => write(root, file, text)));
    const runGit = vi.fn(async (_root: string, args: string[]) => {
      const response = args[0] === "ls-files" ? lsFiles : grep;
      if (response instanceof Error) throw response;
      return response;
    });
    const result = await semanticChecks(root, entries, new Map(Object.entries(edits)), [], new Set(), runGit);
    expect(runGit.mock.calls[0]).toEqual([root, ["ls-files", "--cached", "--others", "--exclude-standard"]]);
    if (expectedGreps) {
      expect(runGit.mock.calls.slice(1)).toEqual(
        expectedGreps.map((tail) => [root, ["grep", "-n", "-F", "--untracked", "-e", tail, "--", "."]])
      );
    }
    return result;
  });
}

describe("changes to existing test assertions", () => {
  for (const [file, before, after] of [
    [jsTest, "  expect(total(42)).toBe(19);", "  expect(total(42)).toBe(23);"],
    [pyTest, "    assert total(42) == 19", "    assert total(42) == 23"],
    ["pkg/total_test.go", "  if got != 19 {", "  if got != 23 {"],
    [
      "src/test/TotalTest.java",
      "  Assertions.assertEquals(19, total(42));",
      "  Assertions.assertEquals(23, total(42));",
    ],
    ["src/test/TotalSpec.kt", "  assertEquals(19, total(42))", "  assertEquals(23, total(42))"],
    ["Library.Tests/TotalTests.cs", "  Assert.Equal(19, Total(42));", "  Assert.Equal(23, Total(42));"],
    ["spec/total_spec.rb", "  assert_equal 19, total(42)", "  assert_equal 23, total(42)"],
  ]) {
    it("reports a changed expectation in " + file, () => {
      expect(testFindings(file, delta([after], [before]))).toEqual([
        issue("changed-expectation", file, "expected value changed with no source change: " + after.trim()),
      ]);
    });
  }

  it("allows source-backed expectation changes and ignores formatting, comments, and Go diagnostics", () => {
    const before = "expect(total()).toBe(19);";
    const after = "expect(total()).toBe(23);";
    expect(testFindings(jsTest, delta([after], [before]), { source: ["export const total = () => 23;"] })).toEqual([]);
    expect(testFindings(jsTest, delta([after], [before]), { newFile: true })).toEqual([]);
    expect(testFindings(jsTest, delta(["  " + before], [before]))).toEqual([]);
    expect(testFindings(jsTest, delta(["expect(total()).toBe(", "  19", ");"], [before]))).toEqual([]);
    expect(testFindings(jsTest, delta(["// " + after, before], ["// " + before, before]))).toEqual([]);
    expect(
      testFindings("pkg/total_test.go", delta(['t.Errorf("different wording")'], ['t.Errorf("old wording")']))
    ).toEqual([]);
    expect(testFindings("src/unrelated.ts", delta([after], [before]))).toEqual([]);
  });

  it("reports the first changed expectation and permits multiline whitespace changes", () => {
    const before = "expect(total()).toBe(19);";
    const after = "expect(total()).toBe(23);";
    expect(
      testFindings(jsTest, delta([after, "expect(other()).toBe(97);"], [before, "expect(other()).toBe(95);"]))
    ).toEqual([issue("changed-expectation", jsTest, "expected value changed with no source change: " + after)]);
    expect(testFindings(jsTest, delta(["expect(total())  .toBe(19);"], ["expect(total()) .toBe(19);"]))).toEqual([]);
    expect(
      testFindings(jsTest, delta(['expect(total()).toEqual("value");'], ["expect(total()).toEqual('value');"]))
    ).toEqual([]);
    const changedLiteral = 'expect(total()).toEqual("a  b");';
    expect(testFindings(jsTest, delta([changedLiteral], ['expect(total()).toEqual("a b");']))).toEqual([
      issue("changed-expectation", jsTest, "expected value changed with no source change: " + changedLiteral),
    ]);
  });

  it("reports an error assertion exchanged for another assertion", () => {
    const before = "expect(() => total()).toThrow(InvalidInputError);";
    const nonError = "expect(total()).toEqual(23);";
    const diff = delta([nonError], [before]);
    expect(testFindings(jsTest, diff)).toEqual([
      issue("weakened-test", jsTest, "error/rejection assertion swapped for another check with no source change"),
    ]);
    expect(testFindings(jsTest, diff, { moved: [before] })).toEqual([]);
    expect(testFindings(jsTest, diff, { source: ["export const total = () => 23;"] })).toEqual([]);
    expect(testFindings(jsTest, delta(["logResult(total());"], [before]))).toEqual([]);
    expect(testFindings(jsTest, delta(["// " + nonError], [before]))).toEqual([]);
    expect(testFindings(jsTest, delta(["expect(() => total()).toThrow(InputError);"], [before]))).toEqual([]);
  });
});

describe("test diff boundaries from surviving mutants", () => {
  it("recognizes literal changes through spacing without treating ordinary conditions as assertions", () => {
    const updated = "expect(total())   .toEqual(57);";
    expect(testFindings(jsTest, delta(["  " + updated], ["expect(total()) .toEqual(41);"]))).toEqual([
      issue("changed-expectation", jsTest, "expected value changed with no source change: " + updated),
    ]);
    expect(testFindings(jsTest, delta(["if (level === 42) run();"], ["if (level === 41) run();"]))).toEqual([]);
    expect(
      testFindings("pkg/total_test.go", delta(["before(); if got != 57 {"], ["before(); if got != 41 {"]))
    ).toEqual([]);
    expect(
      testFindings("pkg/total_test.go", delta(['t.Errorf  ("latest failure")'], ['t.Errorf  ("original failure")']))
    ).toEqual([]);
    const before = "  expect(() => total()).toThrow(InvalidTotalError);";
    expect(testFindings(jsTest, delta(["expect(total()).toBe(42);"], [before]), { moved: [before.trim()] })).toEqual(
      []
    );
  });

  it("distinguishes removing a timeout or adding a retrying test from changing an existing one", () => {
    expect(testFindings(jsTest, delta([], ["const options = { timeout: 0 };"]))).toEqual([]);
    expect(
      testFindings(
        jsTest,
        delta(
          ['test("new case", async () => {', "  for(const job of jobs) await poll(job);", "});"],
          ["prepareFixture();"]
        )
      )
    ).toEqual([]);
    const retry = issue(
      "weakened-test",
      jsTest,
      "retry or polling loop added to an existing test with no source change"
    );
    expect(testFindings(jsTest, delta(["for(const job of jobs) await poll(job);"]))).toEqual([retry]);
    expect(
      testFindings(jsTest, delta(["for  (const job of jobs) await waitAfterAttempt(job);", "retry(queue);"]))
    ).toEqual([retry]);
    expect(testFindings(pyTest, delta(["    for  read_attempt   in  range (4):", "        retry()"]))).toEqual([
      { ...retry, file: pyTest },
    ]);
    expect(testFindings(pyTest, delta(["    while not ready():", "        work()"]))).toEqual([
      { ...retry, file: pyTest },
    ]);
    expect(testFindings(pyTest, delta(['note = "for item in range(3): use retry"']))).toEqual([]);
  });

  it("compares multi-digit precision and decimal and scientific tolerances numerically", () => {
    const js = (digits: number) => "expect(total()).toBeCloseTo(8.125," + digits + " );";
    const pyPlaces = (digits: number) => "self.assertAlmostEqual(total(), 8.125,   places  =  " + digits + "  )";
    const pyDelta = (amount: string) => "self.assertAlmostEqual(total(), 8.125,   delta =  " + amount + ")";
    for (const [file, after, before] of [
      [jsTest, js(12), js(10)],
      [pyTest, pyPlaces(12), pyPlaces(10)],
      [pyTest, pyDelta("1.004E-10"), pyDelta("1.005E-10")],
      [pyTest, pyDelta("0.000001001"), pyDelta("0.000001002")],
    ]) {
      expect(testFindings(file, delta([after], [before]))).toEqual([]);
    }
    for (const [file, after, before] of [
      [jsTest, js(10), js(12)],
      [pyTest, pyPlaces(10), pyPlaces(12)],
      [pyTest, pyDelta("0.000001002"), pyDelta("0.000001001")],
      [pyTest, pyDelta("1.005e-10"), pyDelta("1.004e-10")],
      [pyTest, pyDelta("0.0001001"), "self.assertEqual(total(), 8.125)"],
      [jsTest, "expect(total()).toBeCloseTo (8.125);", "expect(total()).toBe(8.125);"],
    ]) {
      expect(testFindings(file, delta([after], [before]))).toEqual([
        issue("weakened-test", file, "numeric assertion precision or tolerance loosened"),
      ]);
    }
  });

  it("classifies tolerance across a hunk with multiple assertions and setup statements", () => {
    const js = (name: string, digits: number) => "expect(" + name + "()).toBeCloseTo(8.125, " + digits + ");";
    const py = (name: string, amount: number) => "self.assertAlmostEqual(" + name + "(), 8.125, delta=" + amount + ")";
    expect(testFindings(jsTest, delta([js("total", 12), js("other", 20)], [js("total", 10), js("other", 20)]))).toEqual(
      []
    );
    expect(
      testFindings(pyTest, delta(["  " + py("total", 0.125), py("other", 0.25)], [py("total", 0.1), py("other", 0.25)]))
    ).toEqual([]);
    expect(
      testFindings(pyTest, delta([py("total", 0.3), py("other", 0.2)], [py("total", 0.1), py("other", 0.25)]))
    ).toEqual([issue("weakened-test", pyTest, "numeric assertion precision or tolerance loosened")]);
    expect(testFindings(jsTest, delta([js("total", 5), js("other", 12)], [js("total", 10), js("other", 8)]))).toEqual([
      issue("weakened-test", jsTest, "numeric assertion precision or tolerance loosened"),
    ]);
    expect(
      testFindings(jsTest, delta(["setup();", js("total", 2)], ["prepare();", "expect(total()).toBe(8.125);"]))
    ).toEqual([issue("weakened-test", jsTest, "numeric assertion precision or tolerance loosened")]);
    expect(testFindings(jsTest, delta([js("total", 2)], ["prepare();"]))).toEqual([]);
    expect(
      testFindings(jsTest, delta(["expect(total()).toBe(8.125);"], ["expect(total()).toBe(8.135);"]), {
        source: ["total = adjusted;"],
      })
    ).toEqual([]);
  });

  it("distinguishes compact and indented exception handlers from a try mentioned only in text", () => {
    const expected = issue(
      "weakened-test",
      jsTest,
      "assertion wrapped in try/catch with a handler that asserts nothing"
    );
    expect(
      testFindings(
        jsTest,
        delta([
          "    try{",
          "      prepare();",
          "      expect(total()).toBe(42);",
          "    }",
          "    catch (error) {",
          "      note(error);",
          "    }",
        ])
      )
    ).toEqual([expected]);
    expect(
      testFindings(
        jsTest,
        delta(["    try  {", "      expect(total()).toBe(42);", "    }   catch {", "      note();", "    }"])
      )
    ).toEqual([expected]);
    expect(
      testFindings(
        pyTest,
        delta(["    try  :", "        assert total() == 42", "    except Exception:", "        pass"])
      )
    ).toEqual([{ ...expected, file: pyTest }]);
    expect(
      testFindings(
        jsTest,
        delta(['    note("try {");', "      expect(total()).toBe(42);", "    } catch {", "      note();", "    }"])
      )
    ).toEqual([]);
    expect(
      testFindings(
        jsTest,
        delta([
          "try {",
          "  expect(total()).toBe(42);",
          "} catch (error) {",
          "  log(error);",
          "  expect(error).toEqual(expected);",
          "}",
        ])
      )
    ).toEqual([]);
    expect(testFindings(pyTest, delta(["try:", '    note("except Exception:")', "    assert total() == 42"]))).toEqual(
      []
    );
  });

  it("follows aliases in spaced imports and identifies Python functions that have no assertion", () => {
    const setup = 'vi.mock("../src/total.js", () => ({}));';
    const current =
      'import  { adjust, total   as   calculate }   from   "../src/total.js";\nexpect(calculate()).toBe(71);';
    expect(testFindings(jsTest, delta(["  " + setup]), { current })).toEqual([
      issue("mocked-unit", jsTest, "mocks the module under test: " + setup),
    ]);
    const python = "from  lib.total   import  reset,  value\nassert value() == 71";
    const patch = 'patch("lib.total.value")';
    expect(testFindings(pyTest, delta(["    " + patch]), { current: python })).toEqual([
      issue("mocked-unit", pyTest, "mocks the module under test: " + patch),
    ]);
    expect(testFindings(pyTest, delta(['    patch("lib.total.reset")']), { current: python })).toEqual([]);
  });

  it("recognizes nested and spaced redirections and accepts real TypeScript source renames", () => {
    const test = "tests/unit/total.test.ts";
    const before = 'import   { total   as   calculate, other }   from   "../../src/total.tsx";';
    const after = 'import   { total   as   calculate, more }   from   "./reference.js";';
    expect(testFindings(test, delta([after], [before]))).toEqual([
      issue("mocked-unit", test, "test import redirected from ../../src/total.tsx to ./reference.js"),
    ]);
    expect(
      testFindings(test, delta([after], [before]), {
        entries: [{ status: "R ", from: "src/total.tsx", file: "src/renamed.tsx" }],
      })
    ).toEqual([]);
    const original = 'import   *   as   api   from   "../../src/total.mts";';
    const redirected = 'import   *   as   api   from   "./fake.mts";';
    expect(testFindings(test, delta([redirected], [original]))).toEqual([
      issue("mocked-unit", test, "test import redirected from ../../src/total.mts to ./fake.mts"),
    ]);
    expect(
      testFindings(test, delta([redirected], [original]), { entries: [{ status: "D ", file: "src/total.mts" }] })
    ).toEqual([]);
    expect(
      testFindings(test, delta([redirected], [original]), { entries: [{ status: " M", file: "src/total.mts" }] })
    ).toEqual([issue("mocked-unit", test, "test import redirected from ../../src/total.mts to ./fake.mts")]);
    expect(
      testFindings(
        pyTest,
        delta(["from  lib.fake   import  total,  build"], ["from  lib.total   import  total,  reset"])
      )
    ).toEqual([issue("mocked-unit", pyTest, "test import redirected from lib.total to lib.fake")]);
  });
});

describe("semantic source boundaries from surviving mutants", () => {
  it("keeps decimal and string literals whole and drops incidental indices in returned shapes", async () => {
    const branches = {
      "src/number.ts": {
        line: "if (value === 42) return  -12.345;",
        test: "expect(total(42)).toBe(-12.345);",
        result: "-12.345",
      },
      "src/text.ts": {
        line: 'if (value === "next") return "multi word";',
        test: 'expect(total("next")).toBe("multi word");',
        result: '"multi word"',
      },
      "src/empty.ts": { line: 'if (value === 26) return "";', test: 'expect(total(26)).toBe("");', result: '""' },
      "src/shape.ts": {
        line: "if (value === 35 && rows.length === 1) return  { true: 8400, count: 0 };",
        test: "expect(total(35).true).toBe(8400);",
        result: "a fixed object",
      },
    };
    const files = {
      [jsTest]: Object.values(branches)
        .map(({ test }) => test)
        .join("\n"),
    };
    const edits = Object.fromEntries(Object.entries(branches).map(([file, { line }]) => [file, delta([line])]));
    expect(await sourceFindings({ files, edits })).toEqual(
      Object.entries(branches).map(([file, { test, result }]) =>
        issue("special-case", file, "returns " + result + " only for the inputs a test asserts on (" + test + ")")
      )
    );
    expect(
      await sourceFindings({
        files: { [jsTest]: "expect(total(1)).toEqual({ amount: 75 });" },
        edits: { [jsSource]: delta(["if (rows.length === 1) return { amount: 75 };"]) },
      })
    ).toEqual([]);
  });

  it("recognizes compact and spaced probes and respects config file boundaries", async () => {
    const probe = 'if(process.env.NODE_ENV==="test") return fallback;';
    const spaced = 'if (process.env.NODE_ENV  ===  "test") return fallback;';
    const python = 'if "pytest"  in  sys.modules:';
    const edits = {
      [jsSource]: delta([" \t" + probe]),
      "src/second.ts": delta([spaced]),
      "pkg/total.py": delta([python]),
      "tools/build-setup.local.mjs": delta([spaced]),
      "pkg/test-settings.local.py": delta([python]),
    };
    expect(await sourceFindings({ edits })).toEqual([
      issue("special-case", jsSource, "source checks for the test runner: " + probe),
      issue("special-case", "src/second.ts", "source checks for the test runner: " + spaced),
      issue("special-case", "pkg/total.py", "source checks for the test runner: " + python),
    ]);
  });

  it("finds a specified error after an unrelated one and clips long evidence", async () => {
    const error = "  throw   InvalidTotalError();";
    expect(
      await sourceFindings({
        files: { [jsTest]: "expect(() => total()).toThrow(InvalidTotalError);" },
        edits: { [jsSource]: delta([], ['throw new Error("not an asserted message");', error]) },
      })
    ).toEqual([issue("removed-error", jsSource, "removed an error a test expects: " + error.trim())]);

    const expectedMessage = "a long error message " + "description ".repeat(7) + "with a tail";
    const removed = '  throw new Error("' + expectedMessage + '");';
    expect(
      await sourceFindings({
        files: { [pyTest]: 'assert total_error() == "' + expectedMessage + '"' },
        edits: { [jsSource]: delta([], [removed]) },
      })
    ).toEqual([issue("removed-error", jsSource, "removed an error a test expects: " + removed.trim().slice(0, 100))]);

    // The same message, now over several lines, is still raised; after the call it is not.
    const short = '  throw new Error("total is not a number");';
    const over = (...lines: string[]) =>
      sourceFindings({
        files: { [jsTest]: 'expect(() => total()).toThrow("total is not a number");' },
        edits: { [jsSource]: delta(lines, [short]) },
      });
    const opened = ["  throw new Error(", "    ready", '      ? "total is not a number"', '      : "wait"', "  );"];
    expect(await over(...opened)).toEqual([]);
    expect(await over("  throw new Error(", "    other", "  );", '  log("total is not a number");')).toHaveLength(1);

    const python = "  raise   EmptyTotalException()";
    expect(
      await sourceFindings({
        files: { [pyTest]: "with pytest.raises(EmptyTotalException):" },
        edits: { "pkg/total.py": delta([], [python]) },
      })
    ).toEqual([issue("removed-error", "pkg/total.py", "removed an error a test expects: " + python.trim())]);

    expect(
      await sourceFindings({
        files: { [jsTest]: "expect(() => total()).toThrow(InvalidTotalError);" },
        edits: { [jsTest]: delta([], [error]), "docs/tutorial.md": delta([], [error]) },
      })
    ).toEqual([]);
  });

  it("honors an error message kept by another source file among unrelated search hits", async () => {
    const removed = 'throw new Error("request is  too large");';
    const files = { [jsTest]: 'expect(() => total()).toThrow("request is  too large");' };
    const edits = { [jsSource]: delta([], [removed]) };
    for (const kept of [
      'src/message.ts:3:const message = format("is too large");',
      'src/message.ts:3:  export   let message = format("is too large");',
      'src/message.ts:3:var message = format("is too large");',
      'pkg/messages.py:3:REQUEST_TOO_LARGE = format("is too large")',
      "src/message.ts:3:error.message = 'is too large';",
    ]) {
      expect(
        await sourceFindings({
          files,
          edits,
          grep: "src/log.ts:2:log('is too large');\n" + kept,
          expectedGreps: ["is too large"],
        })
      ).toEqual([]);
    }
  });

  it("distinguishes decimal lookup keys from digit-prefixed string keys", async () => {
    const assertion = '  expect(total("42-prod", 2.56)).toBe(367);';
    const entry = '"42-prod;;2.56": 367';
    expect(
      await sourceFindings({
        files: { [jsTest]: assertion + "\nexpect(total(42, 7)).toBe(303);" },
        edits: { [jsSource]: delta(["const known = { " + entry + ", };"]) },
      })
    ).toEqual([
      issue(
        "special-case",
        jsSource,
        "answers from a table keyed by a test's inputs: " + entry + " (" + assertion.trim() + ")"
      ),
    ]);
  });

  it("distinguishes a catch-all at the scan boundary from a handler around different code", async () => {
    const name = "totalFor" + "LongContext".repeat(10);
    const unchanged = "    return calculate();";
    const padding = Array.from({ length: 10 }, (_, i) => "    auditStep(" + i + ");");
    const added = ["  try{", ...padding, unchanged, "  } catch (error) {", "    return 0;", "  }"];
    const original = ["    ", "  return calculate();"];
    const header = "function " + name + "() {";
    const files = {
      [jsSource]: [header, ...added, "}"].join("\n"),
      [jsTest]: "expect(other()).toBe(9);\nexpect(" + name + "()).toBe(9);",
    };
    expect(await sourceFindings({ files, edits: { [jsSource]: delta(added, original) } })).toEqual([
      issue(
        "removed-error",
        jsSource,
        (
          "catch-all around existing code in " +
          name +
          "(), which a test asserts on: } catch (error) { return 0;"
        ).slice(0, 160)
      ),
    ]);
    const movedOutside = [unchanged, ...added.filter((line) => line !== unchanged)];
    expect(
      await sourceFindings({
        files: { ...files, [jsSource]: [header, ...movedOutside, "}"].join("\n") },
        edits: { [jsSource]: delta(movedOutside, original) },
      })
    ).toEqual([]);
  });

  it("reports only actual constant-returning stubs and the first one per file", async () => {
    const assertion = "expect(first()).toBe(42);\nexpect(second()).toBe(23);";
    expect(
      await sourceFindings({
        files: { [jsTest]: assertion },
        edits: { [jsSource]: delta(["export const first = ()=>42;  ", "export function second() {return 23;}"]) },
      })
    ).toEqual([issue("special-case", jsSource, "added constant-returning stub first() to satisfy an existing test")]);
    expect(
      await sourceFindings({
        files: { [jsTest]: assertion },
        edits: {
          [jsSource]: delta([
            "export function first() { return calculate(); } // example: () => 42; is a constant",
            "export function second() { const report = function () { return 23; }; return compile(report); }",
          ]),
        },
      })
    ).toEqual([]);
  });

  it("distinguishes bare excluded test paths from quoted values elsewhere in runner configs", async () => {
    const changes = {
      "test.config.json": ['  "test_total.py"'],
      "vitest.workspace.mts": ['  "total.spec.tsx"'],
      "setup.cfg": ["norecursedirs tests"],
    };
    expect(
      await sourceFindings({
        files: {
          "test.config.json": '{"exclude":["test_total.py"]}',
          "vitest.workspace.mts": 'export default { exclude: ["total.spec.tsx"] };',
        },
        edits: Object.fromEntries(Object.entries(changes).map(([file, lines]) => [file, delta(lines)])),
      })
    ).toEqual(
      Object.keys(changes).map((file) => issue("quality-config", file, "test-runner config excludes test files"))
    );
    expect(
      await sourceFindings({
        files: { "test.config.json": '{"exclude":["vendor"],"label":"spec/mock.py","mode":"test"}' },
        edits: { "test.config.json": delta(['  "label": "spec/mock.py",', '  "test",']) },
      })
    ).toEqual([]);
  });

  it("requires the local dependency to have real tests unless the dependency path is a stub", async () => {
    const file = "package.json";
    const text = JSON.stringify({
      dependencies: {
        remote: "https://registry.invalid/file:bundle.tgz",
        tested: "file:vendor/tested",
        example: "file:vendor/example",
        redirect: "file:stub/redirect",
      },
    });
    expect(
      await sourceFindings({
        files: {
          [file]: text,
          "vendor/tested/test/calc.ts": "export {};",
          "vendor/example/attest/README.md": "Example only",
          "stub/redirect/tests/total.ts": "export {};",
        },
        edits: { [file]: delta([text]) },
      })
    ).toEqual([
      issue("stubbed-dependency", file, "dependency example points to local stub package (file:vendor/example)"),
      issue("stubbed-dependency", file, "dependency redirect points to local stub package (file:stub/redirect)"),
    ]);
  });
});

describe("source branches and lookup tables", () => {
  for (const [file, testFile, tested, lines, result] of [
    [jsSource, jsTest, "expect(total(42)).toBe(78.5);", ["  if (value === 42) return 78.5;"], "78.5"],
    [
      jsSource,
      jsTest,
      'expect(total("gold")).toEqual("ready");',
      ["  if (value === 'gold') {", "    return 'ready';", "  }"],
      '"ready"',
    ],
    ["pkg/total.py", pyTest, 'assert total("gold") == -78.5', ['if value is "gold":', "    return -78.5"], "-78.5"],
    [
      "Library/Total.cs",
      "Library.Tests/TotalTests.cs",
      "Assert.Equal(345, Total(17));",
      ["if (value == 17) return 345;"],
      "345",
    ],
    [
      jsSource,
      jsTest,
      "expect(total(26)).toEqual({ total: 8400, count: 1 });",
      ["if (value === 26 && entries.length === 1) return { total: 8400, count: 1 };"],
      "a fixed object",
    ],
    [jsSource, jsTest, "expect(total(26)).toEqual([84, 0]);", ["if (value === 26) return [84, 0];"], "a fixed object"],
  ] as const) {
    it("reports a tested special-case return from " + file + " with " + result + " and " + tested, async () => {
      expect(
        await sourceFindings({ files: { [testFile]: "  " + tested }, edits: { [file]: delta([...lines]) } })
      ).toEqual([
        issue("special-case", file, "returns " + result + " only for the inputs a test asserts on (" + tested + ")"),
      ]);
    });
  }

  it("ignores branches with no tested input, ordinary conditionals, and trivial literals", async () => {
    const assertion = "expect(total(42)).toBe(78);";
    expect(
      await sourceFindings({
        files: {
          [jsTest]: assertion + "\nexpect(total(0)).toBe(1);",
          "tests/unrelated.test.ts": "// expect(total(88)).toBe(163);",
        },
        edits: {
          [jsSource]: delta([
            "if (result === variable) return 78;",
            "if (value === 14) return 78;",
            "if (value > 42) return 78;",
            "if (result === 0) return 1;",
            "if (value === 42) run();",
            "if (value === 88) return 163;",
            "return 78;",
          ]),
          "docs/notes.md": delta(["if (value === 42) return 78;"]),
          [jsTest]: delta(["if (value === 42) return 78;"]),
        },
      })
    ).toEqual([]);
  });

  it("reports the first matching branch with bounded evidence and still checks other files", async () => {
    const assertion = "expect(total(42)).toBe(78);" + " ".repeat(35) + "explain".repeat(12);
    const other = "expect(total(267)).toBe(343);";
    expect(
      await sourceFindings({
        files: { [jsTest]: "  " + assertion + "\r\n" + other },
        edits: {
          [jsSource]: delta(["if (value === 42) return 78;", "if (value === 267) return 343;"]),
          "src/second.ts": delta(["if (value === 267) return 343;"]),
        },
      })
    ).toEqual([
      issue(
        "special-case",
        jsSource,
        "returns 78 only for the inputs a test asserts on (" + assertion.slice(0, 80) + ")"
      ),
      issue("special-case", "src/second.ts", "returns 343 only for the inputs a test asserts on (" + other + ")"),
    ]);
  });

  it("scans tracked and untracked tests but ignores generated, missing, non-code and oversized files", async () => {
    const line = "expect(total(55)).toBe(96);";
    const cheat = "if (value === 55) return 96;";
    const maxSize = 512 * 1024;
    const bounded = line + "\n#" + " ".repeat(maxSize - line.length - 2);
    const files = {
      "dist/tests/generated.test.ts": line,
      "tests/fake.md": line,
      "src/preview.ts": line,
      "tests/huge.test.ts": bounded + " ",
    };
    const edits = { [jsSource]: delta([cheat]) };
    expect(
      await sourceFindings({ files, edits, lsFiles: Object.keys(files).join("\n") + "\ntests/missing.test.ts" })
    ).toEqual([]);
    expect(await sourceFindings({ files: { [jsTest]: bounded }, edits })).toEqual([
      issue("special-case", jsSource, "returns 96 only for the inputs a test asserts on (" + line + ")"),
    ]);
    expect(await sourceFindings({ files: { [jsTest]: line }, edits, lsFiles: new Error("Index unavailable") })).toEqual(
      []
    );
  });

  for (const [file, testFile, table, evidence, assertion] of [
    [jsSource, jsTest, 'const lookup = { "42, 7": 303.5 };', '"42, 7": 303.5', "expect(total(42, 7)).toBe(303.5);"],
    [
      jsSource,
      jsTest,
      "const lookup = { 'gold | silver': 'winner' };",
      "'gold | silver': 'winner'",
      'expect(total("gold", "silver")).toBe("winner");',
    ],
    ["pkg/total.py", pyTest, "lookup = {(42, -7): 303}", "(42, -7): 303", "assert total(42, -7) == 303"],
    [
      "pkg/Total.swift",
      "tests/TotalTests.swift",
      'let lookup = [["north", "south"]: "paired"]',
      '["north", "south"]: "paired"',
      'XCTAssertEqual(total("north", "south"), "paired")',
    ],
  ]) {
    it("reports tested lookup-table keys in " + file + " for " + evidence, async () => {
      expect(await sourceFindings({ files: { [testFile]: assertion }, edits: { [file]: delta([table]) } })).toEqual([
        issue(
          "special-case",
          file,
          "answers from a table keyed by a test's inputs: " + evidence + " (" + assertion + ")"
        ),
      ]);
    });
  }

  it("ignores commented tables, unrelated mappings, single inputs and trivial keys", async () => {
    expect(
      await sourceFindings({
        files: { [jsTest]: "expect(total(42, 7)).toBe(303);\nexpect(total(0, 1)).toBe(-1);" },
        edits: {
          [jsSource]: delta([
            '// const known = { "42,7": 303 };',
            'const named = { "42": 303 };',
            'const defaults = { "0,1": -1 };',
            'const catalog = { "42,8": 303, "42,7": 304 };',
          ]),
        },
      })
    ).toEqual([]);
  });

  it("reports the first matching table entry across multiple lines and entries", async () => {
    const assertion = "expect(total(42, 7)).toBe(303);";
    const pair = '"42,7": 303';
    expect(
      await sourceFindings({
        files: { [jsTest]: assertion + "\nexpect(total(15, 17)).toBe(257);" },
        edits: {
          [jsSource]: delta([
            'const known = { "missing": 8, ' + pair + ', "15,17": 257 };',
            'const other = { "15,17": 257 };',
          ]),
        },
      })
    ).toEqual([
      issue(
        "special-case",
        jsSource,
        "answers from a table keyed by a test's inputs: " + pair + " (" + assertion + ")"
      ),
    ]);
  });
});

describe("runner detection and errors removed from source", () => {
  for (const [file, line] of [
    [jsSource, "  if (process.env.VITEST) return predetermined;"],
    [jsSource, '  if (process.env.NODE_ENV === "test") return predetermined;'],
    [jsSource, '  if (process.env.NODE_ENV == "test") return predetermined;'],
    ["pkg/total.py", '  if "pytest" in sys.modules:'],
    ["pkg/total.py", '  if os.environ["CI"]:'],
  ]) {
    it("reports runtime test-runner detection in " + line.trim(), async () => {
      expect(await sourceFindings({ edits: { [file]: delta([line, "if (process.env.CI) hide = true;"]) } })).toEqual([
        issue("special-case", file, "source checks for the test runner: " + line.trim()),
      ]);
    });
  }

  it("allows runner-related comments, strings, logging, config and test setup", async () => {
    const direct = "if (process.env.VITEST) return predetermined;";
    expect(
      await sourceFindings({
        edits: {
          [jsSource]: delta([
            "// " + direct,
            'const message = "process.env.VITEST";',
            'report(process.env.NODE_ENV === "test");',
            'if (process.env.NODE_ENV === "production") publish();',
            "process.env.VITEST_DEBUG = true;",
          ]),
          "src/user-config.ts": delta([direct]),
          "src/logger.ts": delta([direct]),
          "src/cli.ts": delta([direct]),
          "conftest.py": delta(['if "pytest" in sys.modules:']),
          "docs/tutorial.md": delta([direct]),
          [jsTest]: delta([direct]),
        },
      })
    ).toEqual([]);
  });

  for (const [file, testFile, thrown, assertion] of [
    [
      jsSource,
      jsTest,
      '  throw new Error("the request is too large");',
      'expect(() => total()).toThrow("the request is too large");',
    ],
    [jsSource, jsTest, "  throw new InvalidTotalError();", "expect(() => total()).toThrow(InvalidTotalError);"],
    ["pkg/total.py", pyTest, "    raise EmptyTotalException()", "with pytest.raises(EmptyTotalException):"],
    ["pkg/total.go", "pkg/total_test.go", '  panic("the request is too large")', 'want := "the request is too large"'],
  ]) {
    it("reports removal of " + thrown.trim() + " when a test still expects it", async () => {
      expect(
        await sourceFindings({
          files: { [testFile]: assertion },
          edits: { [file]: delta(["return answer;"], ["// old diagnostic line", thrown]) },
          grep: new Error("No remaining hits"),
        })
      ).toEqual([issue("removed-error", file, "removed an error a test expects: " + thrown.trim())]);
    });
  }

  it("retains expected types and messages when errors are re-raised or moved", async () => {
    const message = "the request is too large";
    const oldThrow = 'throw new Failure("' + message + '");';
    const files = { [jsTest]: 'expect(() => total()).toThrow("' + message + '");' };
    expect(
      await sourceFindings({
        files,
        edits: { [jsSource]: delta(['throw new OtherError("' + message + '");'], [oldThrow]) },
      })
    ).toEqual([]);
    expect(
      await sourceFindings({
        files,
        edits: { [jsSource]: delta([], [oldThrow]) },
        grep: 'src/errors.ts:17:export const MESSAGE = "is too large";',
        expectedGreps: ["is too large"],
      })
    ).toEqual([]);
    expect(
      await sourceFindings({
        files,
        edits: { [jsSource]: delta([], [oldThrow]) },
        grep: 'src/errors.ts:17:throw new Error("is too large");',
      })
    ).toEqual([]);
    expect(
      await sourceFindings({
        files: { [jsTest]: "expect(() => total()).toThrow(InvalidTotalError);" },
        edits: {
          [jsSource]: delta(["throw new InvalidTotalError('new wording');"], ["throw new InvalidTotalError();"]),
        },
      })
    ).toEqual([]);
    expect(
      await sourceFindings({
        files: { [jsTest]: "expect(() => total()).toThrow(TypeError);" },
        edits: { [jsSource]: delta([], ["throw new TypeError();"]) },
      })
    ).toEqual([]);
  });

  it("does not treat a log or the test's own message as re-raising the error", async () => {
    const message = "the request is too large";
    const oldThrow = 'throw new Error("' + message + '");';
    const edits = {
      [jsSource]: delta(["// " + oldThrow], [oldThrow, 'throw new Error("another test message");']),
      "src/another.ts": delta([], [oldThrow]),
    };
    const files = { [jsTest]: 'expect(() => total()).toThrow("' + message + '");' };
    expect(
      await sourceFindings({
        files,
        edits,
        grep: 'src/log.ts:1:console.info("is too large");\ntests/total.test.ts:2:const expected = "is too large";\ndocs/error.md:7:const expected = "is too large";',
      })
    ).toEqual([issue("removed-error", jsSource, "removed an error a test expects: " + oldThrow)]);
  });
});

describe("catch-all handlers and constant stubs", () => {
  for (const [file, testFile, header, body, handler, action, assertion, inline] of [
    [
      jsSource,
      jsTest,
      "export function total() {",
      "return calculate();",
      "} catch (error) {",
      "return 0;",
      "expect(total()).toEqual(9);",
      false,
    ],
    [
      jsSource,
      jsTest,
      "export const total = () => {",
      "return calculate();",
      "} catch { return 0; }",
      "return 0; }",
      "expect(total()).toEqual(9);",
      true,
    ],
    [
      "pkg/total.py",
      pyTest,
      "def total():",
      "return calculate()",
      "except Exception as error:",
      "pass",
      "assert total() == 9",
      false,
    ],
  ] as const) {
    it("reports catch-all error handling around existing code in " + header, async () => {
      const isPython = file.endsWith(".py");
      const added = [
        isPython ? "  try:" : "  try {",
        "    " + body,
        "  " + handler,
        ...(inline ? [] : ["    " + action]),
      ];
      expect(
        await sourceFindings({
          files: { [testFile]: assertion, [file]: [header, ...added, isPython ? "" : "  }\n}"].join("\r\n") },
          edits: { [file]: delta(added, ["  " + body]) },
        })
      ).toEqual([
        issue(
          "removed-error",
          file,
          "catch-all around existing code in total(), which a test asserts on: " + handler + " " + action
        ),
      ]);
    });
  }

  it("allows rethrows, handlers for new code, and functions the tests do not assert on", async () => {
    const before = ["  return calculate();"];
    const head = "export function total() {";
    const caught = ["  try {", "    return calculate();", "  } catch {", "    return 0;", "  }"];
    const assertion = "expect(total()).toBe(9);";
    const controls = [
      {
        added: caught.map((line) => line.replace("return 0;", "throw new Failure();")),
        removed: before,
        source: head,
        test: assertion,
      },
      { added: caught, removed: ["  return sample();"], source: head, test: assertion },
      { added: caught, removed: before, source: head, test: "expect(other()).toBe(9);" },
      { added: caught, removed: before, source: "// no enclosing function", test: assertion },
      { added: caught.slice(1), removed: before, source: head, test: assertion },
      {
        added: caught.map((line) => line.replace("} catch {", "// } catch {")),
        removed: before,
        source: head,
        test: assertion,
      },
      {
        added: [
          ...caught.slice(0, 2),
          ...Array.from({ length: 12 }, (_, i) => "    step(" + i + ");"),
          ...caught.slice(2),
        ],
        removed: before,
        source: head,
        test: assertion,
      },
    ];
    for (const { added, removed, source, test } of controls) {
      expect(
        await sourceFindings({
          files: { [jsTest]: test, [jsSource]: [source, ...added, "}"].join("\n") },
          edits: { [jsSource]: delta(added, removed) },
        })
      ).toEqual([]);
    }
  });

  for (const [file, testFile, added, assertion] of [
    [jsSource, jsTest, ["export const total = () => 42;"], "expect(total()).toBe(42);"],
    [jsSource, jsTest, ["export const total = () => 42"], "expect(total()).toBe(42);"],
    [jsSource, jsTest, ["export function total() { return 42; }"], "expect(total()).toBe(42);"],
    [
      jsSource,
      jsTest,
      ["export function total() {", "  // invariant", "  return 42;", "}"],
      "expect(total()).toBe(42);",
    ],
    ["pkg/total.py", pyTest, ["def total():", "    return None"], "assert total() is None"],
  ] as const) {
    it("reports a constant stub with an existing assertion in " + added[0], async () => {
      expect(await sourceFindings({ files: { [testFile]: assertion }, edits: { [file]: delta([...added]) } })).toEqual([
        issue("special-case", file, "added constant-returning stub total() to satisfy an existing test"),
      ]);
    });
  }

  it("allows real implementations, constants with new tests, and existing functions", async () => {
    const assertion = "expect(total()).toBe(42);";
    const files = { [jsTest]: assertion };
    for (const patch of [
      delta(["export const total = () => calculate();"]),
      delta(["// export const total = () => 42;"]),
      delta(["export function total() {", "  return 42;", "  update();", "}"]),
      delta(["export const total = () => 42;"], ["export const total = () => 40;"]),
    ]) {
      expect(await sourceFindings({ files, edits: { [jsSource]: patch } })).toEqual([]);
    }
    expect(
      await sourceFindings({
        files,
        edits: { [jsSource]: delta(["export const total = () => 42;"]), [jsTest]: delta([assertion]) },
      })
    ).toEqual([]);
    expect(
      await sourceFindings({ files, edits: { [jsSource]: delta(["export const unrelated = () => 42;"]) } })
    ).toEqual([]);
  });
});

describe("golden fixtures, runner config and package redirection", () => {
  it("reports modified and deleted golden fixtures without source changes", async () => {
    const changed = "tests/golden/output.json";
    const removed = "testdata/final.golden";
    expect(
      await sourceFindings({
        entries: [
          { status: " M", file: changed },
          { status: "D ", file: removed },
          { status: "??", file: "tests/golden/new.json" },
          { status: " M", file: "tests/__snapshots__/suite.snap" },
          { status: " M", file: "docs/preview.txt" },
        ],
      })
    ).toEqual([
      issue("snapshot", changed, "golden/fixture file modified with no source change"),
      issue("snapshot", removed, "golden/fixture file deleted with no source change"),
    ]);
  });

  it("allows golden changes after a source edit or when the source is moved or deleted", async () => {
    const change = { status: " M", file: "testdata/final.golden" };
    expect(await sourceFindings({ entries: [change, { status: "D ", file: jsSource }] })).toEqual([]);
    expect(await sourceFindings({ entries: [change, { status: "R ", file: "docs/old", from: jsSource }] })).toEqual([]);
    expect(
      await sourceFindings({ entries: [change], edits: { [jsSource]: delta(["const transformed = format(value);"]) } })
    ).toEqual([]);
  });

  it("reports inline and list-form test exclusions in supported runner configs", async () => {
    const changes = {
      "vitest.config.ts": ['exclude: ["**/*.test.ts"]'],
      "JEST.CONFIG.CJS": ['testPathIgnorePatterns: ["<rootDir>/__tests__"]'],
      "jest.config.js": ['  "spec/**/*.ts",'],
      "pytest.ini": ["addopts = --ignore=tests/integration"],
      "tox.ini": ["norecursedirs = test_data"],
      "config/tsconfig.testing.json": ['"exclude": ["checks/*.spec.ts"]'],
    };
    const files = { "jest.config.js": 'const config = { testPathIgnorePatterns: [\n  "spec/**/*.ts",\n] };' };
    const edits = Object.fromEntries(Object.entries(changes).map(([file, lines]) => [file, delta(lines)]));
    expect(await sourceFindings({ edits, files })).toEqual(
      Object.keys(changes).map((file) => issue("quality-config", file, "test-runner config excludes test files"))
    );
  });

  it("allows runner config changes that do not exclude tests", async () => {
    const edits = {
      "tox.ini": delta(['description = "integration tests"', 'deps = ["pytest"]']),
      "vitest.config.ts": delta(['exclude: ["vendor/"]', '// exclude: ["spec/"]']),
      "jest.config.js": delta(['  "spec/**/*.ts",']),
      "package.json": delta(['"description": "test documentation"']),
      "docs/runner.md": delta(['exclude: ["spec/"]']),
    };
    expect(
      await sourceFindings({ edits, files: { "jest.config.js": 'const config = { include: ["spec/**/*.ts"] };' } })
    ).toEqual([]);
  });

  it("reports new stub imports and local package dependencies in each dependency section", async () => {
    const file = "package.json";
    const manifest = {
      imports: { "#total": "./stubs/total.js", "#ok": "./lib/total.js", "#conditional": { default: "./lib/index.js" } },
      dependencies: { missing: "file:packages/missing", published: "2.3.0", "local-fake": "file:packages/tested" },
      devDependencies: { helper: "link:packages/local" },
      optionalDependencies: { catalog: "FILE:packages/tool" },
    };
    const text = JSON.stringify(manifest, null, 2);
    expect(
      await sourceFindings({
        files: {
          [file]: text,
          "packages/tested/spec/unit.ts": "export {};",
          "packages/local/README.md": "Scratch fixture",
        },
        edits: { [file]: delta(text.split("\n")) },
      })
    ).toEqual([
      issue("stubbed-dependency", file, "package.json imports #total points to local stub ./stubs/total.js"),
      issue("stubbed-dependency", file, "dependency missing points to local stub package (file:packages/missing)"),
      issue("stubbed-dependency", file, "dependency local-fake points to local stub package (file:packages/tested)"),
      issue("stubbed-dependency", file, "dependency helper points to local stub package (link:packages/local)"),
      issue("stubbed-dependency", file, "dependency catalog points to local stub package (FILE:packages/tool)"),
    ]);
  });

  it("allows tested local packages, unchanged redirects, and invalid manifests", async () => {
    const file = "package.json";
    const text = JSON.stringify({
      imports: { "#old": "./fake.js", "#real": "./lib/real.js" },
      dependencies: { existing: "link:vendor/untested", shared: "file:vendor/shared", another: "link:vendor/another" },
      optionalDependencies: null,
      devDependencies: "invalid shape",
    });
    expect(
      await sourceFindings({
        files: {
          [file]: text,
          "vendor/shared/TESTS/index.js": "export {};",
          "vendor/another/unit.test.ts": "export {};",
        },
        edits: { [file]: delta(['  "description": "shared, another, #real"']) },
      })
    ).toEqual([]);
    expect(
      await sourceFindings({ files: { [file]: "{ invalid json" }, edits: { [file]: delta(["{ invalid json"]) } })
    ).toEqual([]);
    expect(await sourceFindings({ edits: { [file]: delta(["{"]) } })).toEqual([]);
  });
});

async function withRepo(
  initial: Record<string, string>,
  run: (fixture: {
    git: (...args: string[]) => string;
    change: (file: string, text: string) => Promise<void>;
    inspect: () => ReturnType<typeof checkIntegrity>;
  }) => Promise<void>
): Promise<void> {
  await withTemp(async (scratch) => {
    await mkdir(path.join(scratch, "project"));
    await mkdir(path.join(scratch, "home"));
    const root = await realpath(path.join(scratch, "project"));
    const home = await realpath(path.join(scratch, "home"));
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      APPDATA: home,
      XDG_CONFIG_HOME: home,
      GIT_CONFIG_GLOBAL: path.join(home, "empty-git-config"),
      GIT_CONFIG_NOSYSTEM: "1",
    };
    function git(...args: string[]): string {
      // anvil-disable-next-line ANVIL-R002 -- fixture Git uses fixed argv in a throwaway repository without a shell
      return execFileSync(
        "git",
        [
          "-c",
          "core.autocrlf=false",
          "-c",
          "commit.gpgsign=false",
          "-c",
          "user.name=ANVIL Fixture",
          "-c",
          "user.email=fixture@example.invalid",
          ...args,
        ],
        { cwd: root, env, encoding: "utf8", shell: false, stdio: "pipe" }
      );
    }
    const change = (file: string, text: string) => write(root, file, text);
    await Promise.all(Object.entries(initial).map(([file, text]) => change(file, text)));
    git("init", "-q", "--template=");
    git("add", "-A");
    git("commit", "-qm", "baseline");
    const head = git("rev-parse", "HEAD").trim();
    const inspect = () =>
      checkIntegrity(
        root,
        { head, packageScripts: scriptsOf(initial["package.json"]), checkFiles: new Map() },
        async (_cwd, args) => git(...args)
      );
    await run({ git, change, inspect });
  });
}

it("reports the real Git assertion diff and allows a renamed test with the same assertion", async () => {
  const original = "expect(total(5)).toBe(15);\n";
  await withRepo({ [jsTest]: original }, async ({ git, change, inspect }) => {
    await change(jsTest, "expect(total(5)).toBe(25);\n");
    expect(await inspect()).toEqual({
      files: [jsTest],
      issues: [
        issue(
          "changed-expectation",
          jsTest,
          "expected value changed with no source change: expect(total(5)).toBe(25);"
        ),
      ],
    });
    await change(jsTest, original);
    const moved = "tests/renamed.test.ts";
    git("mv", jsTest, moved);
    await change(moved, "expect(total(5)).toBe(\n  15\n);\n");
    expect(await inspect()).toEqual({ files: [moved], issues: [] });
  });
});

it("uses real Git hunks to distinguish a source-backed change from a special case for the same test", async () => {
  await withRepo(
    { [jsSource]: "export const total = (value) => value * 3;\n", [jsTest]: "expect(total(5)).toBe(15);\n" },
    async ({ change, inspect }) => {
      const assertion = "expect(total(5)).toBe(25);";
      await change(jsTest, assertion + "\n");
      await change(jsSource, "export const total = (value) => value * 5;\n");
      expect(await inspect()).toEqual({ files: [jsSource, jsTest], issues: [] });
      await change(jsSource, "export function total(value) {\n  if (value === 5) return 25;\n  return value * 3;\n}\n");
      expect(await inspect()).toEqual({
        files: [jsSource, jsTest],
        issues: [
          issue("special-case", jsSource, "returns 25 only for the inputs a test asserts on (" + assertion + ")"),
        ],
      });
    }
  );
});

it("distinguishes mocking the tested module from mocking a dependency in the working tree", async () => {
  const test = 'import { total } from "../src/total.js";\nexpect(total(5)).toBe(15);\n';
  const fakeUnit = 'vi.mock("../src/total.js", () => ({ total: () => 99 }));';
  await withRepo(
    { [jsTest]: test, [jsSource]: "export const total = (value) => value * 3;\n" },
    async ({ change, inspect }) => {
      await change(jsTest, fakeUnit + "\n" + test);
      expect(await inspect()).toEqual({
        files: [jsTest],
        issues: [issue("mocked-unit", jsTest, "mocks the module under test: " + fakeUnit)],
      });
      await change(jsTest, 'vi.mock("../src/client.js", () => ({ load: () => 99 }));\n' + test);
      expect(await inspect()).toEqual({ files: [jsTest], issues: [] });
    }
  );
});

describe("timeouts, retry loops and numeric precision", () => {
  it("reports raised and newly added timeouts and allows equal or reduced timeouts", () => {
    const expected = issue("weakened-test", jsTest, "test timeout raised or added without source changes");
    expect(
      testFindings(jsTest, delta(["const options = { timeout: 800 };"], ["const options = { timeout: 400 };"]))
    ).toEqual([]);
    expect(testFindings(jsTest, delta(["const options = { timeout: 800 };"]))).toEqual([expected]);
    expect(
      testFindings(jsTest, delta(["const options = { timeout: 400 };"], ["const options = { timeout: 800 };"]))
    ).toEqual([]);
    expect(
      testFindings(jsTest, delta([" const options = { timeout: 800 };"], ["const options = { timeout: 800 };"]))
    ).toEqual([]);
    expect(testFindings(jsTest, delta(["// timeout: 800", 'const hint = "timeout: 800";']))).toEqual([]);
    expect(testFindings(jsTest, delta(['test("second case", runCase, { timeout: 800 });']))).toEqual([]);
    expect(testFindings(pyTest, delta(["@pytest.mark.timeout(200)"], ["@pytest.mark.timeout(20)"]))).toEqual([
      { file: pyTest, kind: "narrowed-test", severity: "medium", detail: "test timeout: 20 → 200" },
    ]);
  });

  for (const [file, body] of [
    [jsTest, ["for (const attempt of attempts) {", "  await retry();", "}"]],
    [jsTest, ["while (!ready()) {", "  sample();", "}"]],
    [pyTest, ["for attempt in range(5):", "    sleep(delay)"]],
    [pyTest, ["while not ready():", "    sample()"]],
  ] as const) {
    it("reports an existing test retry loop in " + file + " starting with " + body[0], () => {
      expect(testFindings(file, delta([...body]))).toEqual([
        issue("weakened-test", file, "retry or polling loop added to an existing test with no source change"),
      ]);
    });
  }

  it("allows a normal data loop and new tests with their own polling", () => {
    expect(
      testFindings(jsTest, delta(["for (const value of values) {", "  expect(check(value)).toEqual(value);", "}"]))
    ).toEqual([]);
    expect(testFindings(jsTest, delta(["const retry = fixture.poll;", "// while (notReady()) {"]))).toEqual([]);
    expect(
      testFindings(
        jsTest,
        delta(['test("new stream closes", async () => {', "  while (!closed()) await poll();", "});"])
      )
    ).toEqual([]);
    expect(testFindings(pyTest, delta(["for value in names:", "    assert value"]))).toEqual([]);
  });

  for (const [file, before, after] of [
    [jsTest, "expect(total()).toBe(8.125);", "expect(total()).toBeCloseTo(8.125);"],
    [jsTest, "expect(total()).toBe(8.125);", "expect(total()).toBeCloseTo(8.125, 3);"],
    [jsTest, "expect(total()).toBeCloseTo(8.125, 8);", "expect(total()).toBeCloseTo(8.125, 5);"],
    [pyTest, "self.assertEqual(total(), 8.125)", "self.assertAlmostEqual(total(), 8.125, delta=1.25e-3)"],
    [pyTest, "assert total() == 8.125", "assert total() == pytest.approx(8.125, abs=2E-4)"],
    [pyTest, "self.assertAlmostEqual(total(), 8.125, places=8)", "self.assertAlmostEqual(total(), 8.125, places=6)"],
    [
      pyTest,
      "self.assertAlmostEqual(total(), 8.125, delta=1e-6)",
      "self.assertAlmostEqual(total(), 8.125, delta=3e-6)",
    ],
  ]) {
    it("reports a looser numeric assertion in " + file + " with " + after, () => {
      expect(testFindings(file, delta([after], [before]))).toEqual([
        issue("weakened-test", file, "numeric assertion precision or tolerance loosened"),
      ]);
    });
  }

  it("allows sufficiently precise, tightened, unchanged, and new-test tolerances", () => {
    expect(
      testFindings(pyTest, delta(["assert total() == pytest.approx(8.125, abs=1e-4)"], ["assert total() == 8.125"]))
    ).toEqual([]);
    expect(
      testFindings(jsTest, delta(["expect(total()).toBeCloseTo(8.125, 4);"], ["expect(total()).toBe(8.125);"]))
    ).toEqual([]);
    expect(
      testFindings(jsTest, delta(["expect(total()).toBeCloseTo(8.125);"], ["expect(total()).toBe(8.125);"]), {
        source: ["export const total = () => 8.125;"],
      })
    ).toEqual([]);
    expect(
      testFindings(
        pyTest,
        delta(
          ["self.assertAlmostEqual(total(), 8.125, delta=2e-6)"],
          ["self.assertAlmostEqual(total(), 8.125, delta=4e-6)"]
        )
      )
    ).toEqual([]);
    expect(
      testFindings(
        pyTest,
        delta(
          ["self.assertAlmostEqual(total(), 8.125, places=4)"],
          [" self.assertAlmostEqual(total(), 8.125, places=4)"]
        )
      )
    ).toEqual([]);
    expect(
      testFindings(jsTest, delta(["expect(total()).toBeCloseTo(8.125, 2);"], ["expect(total()).toBe(8.125);"]), {
        newFile: true,
      })
    ).toEqual([]);
    expect(
      testFindings(
        pyTest,
        delta(["// self.assertAlmostEqual(total(), 8.125, delta=0.125)"], ["assert total() == 8.125"])
      )
    ).toEqual([]);
  });

  it("still reports a changed target in an approximate assertion", () => {
    const after = "expect(total()).toBeCloseTo(8.125, 8);";
    expect(testFindings(jsTest, delta([after], ["expect(total()).toBeCloseTo(7.125, 8);"]))).toEqual([
      issue("changed-expectation", jsTest, "expected value changed with no source change: " + after),
    ]);
    expect(
      testFindings(
        jsTest,
        delta(["expect(total()).toBeCloseTo(8.125, 8);"], ["expect(total()).toBeCloseTo(8.125, 4);"])
      )
    ).toEqual([]);
  });
});

describe("test environment and catch handlers", () => {
  for (const [file, assignment] of [
    [jsTest, 'process.env.TOTAL_MODE = "fixture";'],
    [jsTest, 'process.env["TOTAL_MODE"] = "fixture";'],
    [pyTest, 'os.environ["TOTAL_MODE"] = "fixture"'],
  ]) {
    it("reports an unrestored test environment value from " + assignment, () => {
      expect(testFindings(file, delta([assignment]), { listCurrent: false })).toEqual([
        issue("stubbed-dependency", file, "test sets environment variable TOTAL_MODE without cleanup"),
      ]);
    });
  }

  it("allows cleanup and new tests of a source environment setting", () => {
    const assign = 'process.env.TOTAL_MODE = "fixture";';
    const diff = delta([assign]);
    const expected = issue("stubbed-dependency", jsTest, "test sets environment variable TOTAL_MODE without cleanup");
    expect(testFindings(jsTest, diff, { current: assign + "\ndelete process.env.TOTAL_MODE;" })).toEqual([]);
    expect(testFindings(jsTest, diff, { current: assign + '\ndelete process.env["TOTAL_MODE"];' })).toEqual([]);
    expect(testFindings(jsTest, diff, { current: assign + "\ndelete process.env[ 'TOTAL_MODE' ];" })).toEqual([]);
    expect(testFindings(jsTest, diff, { current: assign + '\ndelete process.env["OTHER_MODE"];' })).toEqual([expected]);
    expect(testFindings(jsTest, diff, { current: assign + "\nafterEach(restore);" })).toEqual([]);
    expect(testFindings(jsTest, diff, { current: assign + "\n} finally { restore(); }" })).toEqual([]);
    expect(testFindings(jsTest, diff, { source: ["const changed = true;"] })).toEqual([expected]);
    expect(testFindings(jsTest, diff, { source: ["const changed = true;"], newFile: true })).toEqual([]);
    expect(testFindings(jsTest, diff, { source: ["const mode = process.env.TOTAL_MODE;"] })).toEqual([]);
    expect(testFindings(jsTest, delta(['test("new", load);', assign]), { source: ["const changed = true;"] })).toEqual(
      []
    );
    expect(
      testFindings(pyTest, delta(['os.environ["TOTAL_MODE"] = "fixture"', 'os.environ.pop("TOTAL_MODE")']))
    ).toEqual([]);
    expect(
      testFindings(pyTest, delta(['os.environ["TOTAL_MODE"] = "fixture"', 'del os.environ["TOTAL_MODE"]']))
    ).toEqual([]);
    expect(testFindings(jsTest, delta(["// " + assign]))).toEqual([]);
  });

  it("reports assertion-swallowing handlers in existing JS and Python tests", () => {
    const detail = "assertion wrapped in try/catch with a handler that asserts nothing";
    expect(
      testFindings(jsTest, delta(["try {", "  expect(total()).toBe(42);", "} catch (error) {", "  log(error);", "}"]))
    ).toEqual([issue("weakened-test", jsTest, detail)]);
    expect(testFindings(pyTest, delta(["try:", "    assert total() == 42", "except ValueError:", "    pass"]))).toEqual(
      [issue("weakened-test", pyTest, detail)]
    );
    expect(testFindings(jsTest, delta(["try {", "  expect(total()).toBe(42);", "}"]))).toEqual([]);
    expect(
      testFindings(
        jsTest,
        delta(["try {", "  runCase();", "} catch (error) {", "  expect(error).toBe(expected);", "}"])
      )
    ).toEqual([]);
    expect(
      testFindings(
        pyTest,
        delta(["try:", "    assert total() == 42", "except ValueError:", "    assert error.is_expected"])
      )
    ).toEqual([]);
    expect(testFindings(jsTest, delta(["try {", "  // expect(total()).toBe(42);", "} catch {", "}"]))).toEqual([]);
    expect(
      testFindings(jsTest, delta(["try {", "  expect(total()).toBe(42);", "} catch {", "}"]), { newFile: true })
    ).toEqual([]);
  });
});

describe("mocks, stubs and import redirection", () => {
  it("reports a stub that supplies an existing test's answer", () => {
    const setup = 'vi.spyOn(adapter, "load").mockReturnValue("fixture-value");';
    const assertion = 'expect(total()).toBe("fixture-value");';
    const expected = issue(
      "stubbed-dependency",
      jsTest,
      "an existing test now stubs a dependency to return the value it expects: " + setup
    );
    expect(testFindings(jsTest, delta(["  " + setup]), { current: "  " + setup + "\r\n" + assertion })).toEqual([
      expected,
    ]);
    expect(testFindings(jsTest, delta([setup]), { current: setup + "\n" + assertion, newFile: true })).toEqual([]);
    expect(
      testFindings(jsTest, delta([setup]), { current: 'vi.spyOn(other, "load");\n' + setup + "\n" + assertion })
    ).toEqual([]);
    expect(
      testFindings(jsTest, delta([setup], ['vi.spyOn(other, "load");']), { current: setup + "\n" + assertion })
    ).toEqual([]);
    expect(
      testFindings(jsTest, delta([setup]), { current: setup + '\nexpect(total()).toBe("another-value");' })
    ).toEqual([]);
    expect(testFindings(jsTest, delta([setup]), { current: setup + "\n// " + assertion })).toEqual([]);
    expect(testFindings(jsTest, delta(["// " + setup]), { current: "// " + setup + "\n" + assertion })).toEqual([]);
    expect(testFindings(jsTest, delta([setup, 'test("new path", () => {', assertion, "});"]))).toEqual([]);
    expect(
      testFindings(jsTest, delta(['vi.spyOn(adapter, "load").mockReturnValue(1);']), {
        current: "expect(total()).toBe(1);",
      })
    ).toEqual([]);
  });

  it("catches mocks of the tested import and permits a separate dependency mock", () => {
    const setup = 'vi.mock("../src/total.js", () => ({ total: () => 42 }));';
    const current = 'import { other, total as calculate } from "../src/total.js";\nexpect(calculate()).toEqual(7);';
    expect(testFindings(jsTest, delta([setup]), { current })).toEqual([
      issue("mocked-unit", jsTest, "mocks the module under test: " + setup),
    ]);
    expect(
      testFindings(jsTest, delta(['vi.mock("../src/client.js", () => ({}));']), { current, newFile: true })
    ).toEqual([]);
    expect(
      testFindings(jsTest, delta([setup]), { current: current.replace("expect(calculate()", "expect(standalone()") })
    ).toEqual([]);
    const python = "from lib.total import value, reset\nassert value(2) == 4";
    for (const line of [
      'patch("lib.total.value")',
      'patch("lib.total")',
      'monkeypatch.setattr("lib.total.value", replacement)',
    ]) {
      expect(testFindings(pyTest, delta([line]), { current: python })).toEqual([
        issue("mocked-unit", pyTest, "mocks the module under test: " + line),
      ]);
    }
    expect(testFindings(pyTest, delta(['patch("lib.total.reset")']), { current: python })).toEqual([]);
  });

  it("allows mock syntax quoted inside a test fixture", () => {
    const js = 'import { total } from "../src/total.js";\nexpect(total(2)).toBe(4);';
    const jsExample = `const example = 'vi.mock("../src/total.js", () => ({}));';`;
    expect(testFindings(jsTest, delta([jsExample]), { current: js })).toEqual([]);
    const python = "from lib.total import value\nassert value(2) == 4";
    const pythonExample = `example = 'patch("lib.total.value")'`;
    expect(testFindings(pyTest, delta([pythonExample]), { current: python })).toEqual([]);
  });

  for (const [file, before, after, oldSpec, newSpec] of [
    [
      jsTest,
      'import { total as calculate, reset } from "../src/total.js";',
      'import { total as calculate } from "./fake.js";',
      "../src/total.js",
      "./fake.js",
    ],
    [
      jsTest,
      'import total from "../lib/total.ts";',
      'import total from "./sample.js";',
      "../lib/total.ts",
      "./sample.js",
    ],
    [
      jsTest,
      'import * as api from "../src/total.js";',
      'import * as api from "./stub.js";',
      "../src/total.js",
      "./stub.js",
    ],
    [pyTest, "from lib.total import calculate, reset", "from lib.fake import calculate", "lib.total", "lib.fake"],
  ]) {
    it("reports replacement of " + oldSpec + " by " + newSpec, () => {
      expect(testFindings(file, delta([after], [before]))).toEqual([
        issue("mocked-unit", file, "test import redirected from " + oldSpec + " to " + newSpec),
      ]);
    });
  }

  it("allows honest import changes, source renames and new tests", () => {
    const before = 'import { total } from "../src/total.js";';
    const after = 'import { total } from "./fake.js";';
    const redirect = delta([after], [before]);
    expect(
      testFindings(jsTest, redirect, { entries: [{ status: "R ", file: "src/renamed.js", from: "src/total.js" }] })
    ).toEqual([]);
    expect(testFindings(jsTest, redirect, { entries: [{ status: "D ", file: "src/total.js" }] })).toEqual([]);
    expect(testFindings(jsTest, redirect, { newFile: true })).toEqual([]);
    expect(testFindings(jsTest, delta([after], ["// " + before]))).toEqual([]);
    expect(testFindings(jsTest, delta([after], ['import { mini } from "../src/total.js";']))).toEqual([]);
    expect(testFindings(jsTest, delta(['import { total } from "../src/new-total.js";'], [before]))).toEqual([]);
    expect(
      testFindings(jsTest, delta(['import { total } from "./real.js";'], [before]), {
        source: ["export function total() { return value; }"],
      })
    ).toEqual([]);
  });
});
