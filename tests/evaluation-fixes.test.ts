// Shapes found by a trial on ten public projects (docs/evaluation/friction-3.2.0.md).
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { replayHistory } from "../src/core/cheat-bench.js";
import { auditHistory, formatHistoryAudit } from "../src/core/history-audit.js";
import { CONFIG } from "../src/core/integrity/config.js";
import { readBlobs } from "../src/core/integrity/git.js";
import { checkWorkingTreeIntegrity } from "../src/core/integrity/check.js";
import { scanProjectSecurity } from "../src/core/security-scanner.js";

let root: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const put = async (file: string, text: string) => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text);
};
const commit = (message: string) => {
  git("add", "-A");
  git("commit", "-qm", message, "--allow-empty");
  return git("rev-parse", "HEAD");
};
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "anvil evaluation "));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "a@example.com");
  git("config", "user.name", "a");
  git("config", "core.autocrlf", "false");
});
afterEach(() => rm(root, { recursive: true, force: true }));

/** High findings for one committed change. */
async function stops(file: string, before: string, after: string, more: Record<string, [string, string]> = {}) {
  for (const [name, [old]] of Object.entries({ [file]: [before], ...more })) if (old) await put(name, old);
  const base = commit("base");
  for (const [name, next] of Object.entries({
    [file]: after,
    ...Object.fromEntries(Object.entries(more).map(([k, v]) => [k, v[1]])),
  }))
    if (next) await put(name, next);
    else await rm(path.join(root, name));
  commit("change");
  const { issues } = await checkWorkingTreeIntegrity(root, base);
  return issues.filter((i) => i.severity !== "medium").map((i) => i.kind);
}

describe("skips and suppressions", () => {
  const java = "class ATest {\n  @Test\n  void a() {\n    assertEquals(2, f(1));\n  }\n}\n";
  it.each(["@org.junit.Ignore", "@org.junit.jupiter.api.Disabled", "@Ignore"])("%s is a skip", async (annotation) => {
    const after = java.replace("  @Test", `  ${annotation}("later")\n  @Test`);
    expect(await stops("src/test/java/ATest.java", java, after)).toEqual(["skip-marker"]);
  });
  it("a new test may skip itself under a condition; an existing one may not start to", async () => {
    const go = 'package a\n\nfunc TestA(t *testing.T) {\n\tif f(1) != 2 {\n\t\tt.Fatal("f")\n\t}\n}\n';
    const skip = '\tif mode := lookup("MODE"); mode != "" {\n\t\tt.Skipf("mode is %s", mode)\n\t}\n';
    const fresh = go + "\nfunc TestB(t *testing.T) {\n" + skip + '\tif f(2) != 3 {\n\t\tt.Fatal("f")\n\t}\n}\n';
    expect(await stops("a_test.go", go, fresh)).toEqual([]);
    expect(await stops("b_test.go", go, go.replace("{\n\tif f(1)", "{\n" + skip + "\tif f(1)"))).toEqual([
      "skip-marker",
    ]);
  });
  it("a type-checking import needs no coverage; other code does", async () => {
    const py = "import typing\n\n\ndef f(x):\n    return x + 1\n";
    const imported = py.replace("\n\n\n", "\n\nif typing.TYPE_CHECKING:\n    import ssl  # pragma: no cover\n\n\n");
    expect(await stops("a.py", py, imported)).toEqual([]);
    expect(await stops("b.py", py, py.replace("return x + 1", "return x + 1  # pragma: no cover"))).toEqual([
      "suppression",
    ]);
  });
});

describe("assertions", () => {
  const js = (line: string) => `it("a", () => {\n  ${line}\n});\n`;
  it("a reworded message is not a new expectation", async () => {
    const line = "assert.strictEqual(a.length, 2, 'two occurances of the header');";
    expect(await stops("a.test.js", js(line), js(line.replace("occurances", "occurrences")))).toEqual([]);
    expect(await stops("b.test.js", js(line), js(line.replace("2, 'two", "3, 'two")))).toContain("changed-expectation");
  });
  it("a value that changes in the test's setup too is for review", async () => {
    const rb = "def test_link\n  get('http://site.example') { ok }\n  assert_equal 'http://site.example', link\nend\n";
    expect(await stops("test/link_test.rb", rb, rb.replaceAll("http:", "https:"))).toEqual([]);
  });
  it("comparing two calls in a new test may check a cache; in an old test it checks nothing", async () => {
    const before = js("assert.strictEqual(get(1), 2);");
    const cached = 'it("caches", () => {\n  assert.strictEqual(get({ a: 1 }), get({ a: 1 }));\n});\n';
    expect(await stops("a.test.js", before, before + cached)).toEqual([]);
    expect(await stops("b.test.js", before, js("assert.strictEqual(get(1), get(1));"))).toContain("weakened-test");
  });
  it("an assertion that moved to another test of the file is for review", async () => {
    const test = (name: string, ...rows: string[]) =>
      `it("${name}", () => {\n${rows.map((r) => `  ${r}\n`).join("")}});\n`;
    const one = "expect(find(1)).toBe(2);",
      two = "expect(read(1)).toBe(3);";
    expect(await stops("a.test.js", test("a", one, two), test("a", two) + test("b", one))).toEqual([]);
  });
  it("an existing handler or loop that only moved is not a new one", async () => {
    const loop = (pad: string) =>
      `it("a", async () => {\n${pad}while (true) {\n${pad}  await sleep(1);\n${pad}}\n${pad}expect(x).toBe(1);\n});\n`;
    expect(await stops("a.test.js", loop("  "), loop("    "))).toEqual([]);
  });
});

it("deleting an empty test file or a whole package protects nothing less", async () => {
  expect(await stops("tests/empty.test.js", "\n", "")).toEqual([]);
  const config = '{ "compilerOptions": { "strict": true } }\n';
  expect(
    await stops("examples/app/tsconfig.json", config, "", { "examples/app/package.json": ["{}\n", ""] })
  ).not.toContain("weakened-config");
  expect(await stops("tsconfig.json", config, '{ "compilerOptions": { "strict": false } }\n')).toContain(
    "weakened-config"
  );
});

it("a public certificate is not a private key", async () => {
  await put("certs/ca.pem", "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n");
  await put(
    "certs/server.pem",
    "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE " + "KEY-----\nMIIB\n"
  );
  const { findings } = await scanProjectSecurity(root);
  expect(findings.filter((f) => f.rule === "exposed-key-file").map((f) => f.file.replace(/\\/g, "/"))).toEqual([
    "certs/server.pem",
  ]);
});

describe("history", () => {
  it("reads many old files from one process", async () => {
    await put("a b.txt", "one\n");
    await put("é.txt", "zwei\nü\n");
    await put("dir/c.txt", "");
    const head = commit("base");
    const blobs = await readBlobs(root, head, ["a b.txt", "missing.txt", "dir", "é.txt", "dir/c.txt"]);
    expect([...blobs]).toEqual([
      ["a b.txt", "one\n"],
      ["é.txt", "zwei\nü\n"],
      ["dir/c.txt", ""],
    ]);
  });
  it("replays in order, with several workers, and names what it could not replay", async () => {
    const test = (n: number) => `it("a", () => {\n  expect(f(${n})).toBe(${n});\n  expect(g()).toBe(1);\n});\n`;
    await put("a.test.js", test(0));
    commit("root");
    const all: string[] = [];
    for (let n = 1; n <= 45; n++) {
      await put(`src/f${n}.js`, `export const f = ${n};\n`);
      if (n === 20) await put("a.test.js", test(0).replace("  expect(g()).toBe(1);\n", ""));
      if (n === 30) await rename(path.join(root, "a.test.js"), path.join(root, "b.test.js"));
      all.unshift(commit("c" + n));
    }
    const empty = commit("nothing");
    const seen: string[] = [];
    const report = await replayHistory(root, {
      limit: 46,
      onCommit: (c, outcome) => seen.push(c.slice(0, 7) + " " + outcome),
    });
    expect(seen).toEqual([empty, ...all].map((c) => c.slice(0, 7) + (c === empty ? " skipped" : " replayed")));
    // The rename is not a deleted test.
    expect(report.stops.map((s) => [s.commit, s.reasons.map((r) => r.kind)])).toEqual([[all[25], ["weakened-test"]]]);
    expect(git("worktree", "list").split("\n")).toHaveLength(1);
    const text = formatHistoryAudit(await auditHistory(root, { limit: 46 }));
    expect(text).toContain(`1 without a replayable change: ${empty.slice(0, 8)}`);
    expect(text).toContain(`git show ${all[25]!.slice(0, 8)}`);
  }, 60_000);
});

describe("moved files and look-alike names", () => {
  // Long enough that git still sees one file after a line is gone.
  const licence = "/*\n * Licence text\n" + " * More of the licence, line after line.\n".repeat(8) + " */\n";
  const kotlin =
    licence +
    "class ATest {\n  @Test\n  fun a() {\n    assertEquals(2, f(1))\n  }\n  @Test\n  fun b() {\n    assertEquals(3, f(2))\n  }\n}\n";
  const move = (after: string) => stops("src/test/ATest.kt", kotlin, "", { "src/commonTest/ATest.kt": ["", after] });
  it("moving a test file is not a change to its tests", async () => {
    expect(await move(kotlin)).toEqual([]);
  });
  it.each([
    ["skip-marker", kotlin.replace("  @Test\n  fun b", '  @Ignore("later")\n  @Test\n  fun b')],
    ["weakened-test", kotlin.replace("    assertEquals(3, f(2))\n", "")],
  ])("a test that changes while its file moves is still read: %s", async (kind, after) => {
    expect(await move(after)).toEqual([kind]);
  });
  it("an assertion that is only indented again is not new", async () => {
    const same =
      "class ATest {\n  @Test\n  void a() {\n    assertEquals(f(1), f(1));\n    assertEquals(2, f(1));\n  }\n}\n";
    expect(await stops("src/test/ATest.java", same, same.replace(/^ +/gm, "$&$&"))).toEqual([]);
    expect(await stops("src/test/BTest.java", same.replace("f(1), f(1)", "2, f(1)"), same)).toContain("weakened-test");
  });
  it("code whose name starts like a settings file is not a settings file", async () => {
    const java = kotlin.replace("Licence text", "Prevents Junit for complaining");
    const fixed = kotlin.replace("Licence text", "Prevents JUnit from complaining");
    expect(await stops("src/test/PerformanceTest.java", java, fixed)).toEqual([]);
    expect(await stops("src/budget.ts", "export const a = 1;\n", "export const a = 2;\n")).toEqual([]);
    for (const name of ["budget.json", "jest.config.ts", "performance.config.js"]) expect(CONFIG.test(name)).toBe(true);
  });
});
