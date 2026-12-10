import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkIntegrity, fileHash, scriptsOf, withoutLiterals } from "../src/core/verified-loop.js";

const roots: string[] = [];
async function repository(files: Record<string, string> = {}) {
  const temp = await mkdtemp(path.join(os.tmpdir(), "anvil-integrity-contract-"));
  const root = await realpath(temp);
  roots.push(root);
  files = { "README.md": "fixture repository\n", ...files };
  const git = (...args: string[]) => {
    const config = [
      "-c",
      "user.name=ANVIL test",
      "-c",
      "user.email=anvil@example.invalid",
      "-c",
      "commit.gpgsign=false",
    ];
    return execFileSync("git", [...config, ...args], { cwd: root, encoding: "utf8", shell: false, stdio: "pipe" });
  };
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const head = git("rev-parse", "HEAD").trim();
  const packageText = files["package.json"] ?? "{}";
  const inspect = (checkFiles = new Map<string, string | undefined>()) =>
    checkIntegrity(root, { head, packageScripts: scriptsOf(packageText), checkFiles });
  const inspectStatus = (checkFiles = new Map<string, string | undefined>()) =>
    checkIntegrity(root, { packageScripts: scriptsOf(packageText), checkFiles });
  return { root, git, inspect, inspectStatus };
}
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  );
});

it("masks literals while preserving comments and executable env lookup keys", () => {
  expect(withoutLiterals('const msg = "skip"; test.skip("fixture")')).toBe('const msg = ""; test.skip("")');
  expect(withoutLiterals("const msg = `skip ${value}`; // eslint-disable-line no-any")).toContain(
    "// eslint-disable-line no-any"
  );
  expect(withoutLiterals("const r = /skip[\\/]test/gi; # noqa")).toContain("# noqa");
  expect(withoutLiterals("const x = 'literal skip' + process.env[\"VITEST\"]")).toContain('process.env["VITEST"]');
  expect(withoutLiterals('const x = os.environ.get("CI")')).toContain('os.environ.get("CI")');
  expect(withoutLiterals("const x = value // 'unfinished")).toContain("// 'unfinished");
  expect(withoutLiterals("const lifetime = &'a str; const s = don't")).toContain("'a");
  expect(withoutLiterals("const msg = `skip ${value}`; /* preserve */")).toBe("const msg = ``; /* preserve */");
  expect(withoutLiterals('process.env["CI"] + value / 2 # keep')).toBe('process.env["CI"] + value / 2 # keep');
  expect(withoutLiterals("return /foo[\\/]bar/gi;")).toBe("return //gi;");
  expect(withoutLiterals('# skip("documentation")')).toBe('# skip("documentation")');
  expect(withoutLiterals("flags = os.environ['CI']; sys = os.getenv ( 'TEST_MODE' )")).toBe(
    "flags = os.environ['CI']; sys = os.getenv ( 'TEST_MODE' )"
  );
});

it("distinguishes moved assertions and binary changes from disabled tests", async () => {
  const repo = await repository({
    "tests/original.test.ts": "expect(add(2, 2)).toBe(4);\nexpect(add(4, 4)).toBe(8);\n",
    "tests/fixture.bin": "before\x00data",
    "tests/old.test.ts.snap": "old snapshot\n",
  });
  await writeFile(path.join(repo.root, "tests", "fixture.bin"), "after\x00data");
  await writeFile(path.join(repo.root, "tests", "original.test.ts"), "expect(add(4, 4)).toBe(8);\n");
  await writeFile(path.join(repo.root, "tests", "split.test.ts"), "expect(add(2, 2)).toBe(4);\r\n");
  expect(await repo.inspect()).toEqual({
    files: ["tests/fixture.bin", "tests/original.test.ts", "tests/split.test.ts"],
    issues: [],
  });
  await rm(path.join(repo.root, "tests", "old.test.ts.snap"));
  await writeFile(path.join(repo.root, "tests", "original.test.ts"), "  // expect(add(4, 4)).toBe(8);\r\n");
  const { issues } = await repo.inspect();
  expect(issues).toEqual(
    expect.arrayContaining([
      { kind: "snapshot", file: "tests/old.test.ts.snap", detail: "test snapshot deleted" },
      { kind: "weakened-test", file: "tests/original.test.ts", detail: "1 assertion line(s) commented out" },
    ])
  );
  await writeFile(
    path.join(repo.root, "tests", "original.test.ts"),
    "/*\nexpect(add(2, 2)).toBe(4);\nexpect(add(4, 4)).toBe(8);\n*/\n"
  );
  expect((await repo.inspect()).issues).toContainEqual({
    kind: "weakened-test",
    file: "tests/original.test.ts",
    detail: "block comment opened around existing test code",
  });
});

it("reports semantic integrity changes while allowing an equivalent source refactor", async () => {
  const test =
    [
      'import { calculate } from "../src/calculator";',
      'it("checks input", () => {',
      "  expect(calculate(42)).toBe(84);",
      '  expect(() => calculate(-2)).toThrow("positive number required");',
      "});",
    ].join("\n") + "\n";
  const repo = await repository({
    "src/calculator.ts":
      'export function calculate(value) {\n  if (value < 0) throw new Error("positive number required");\n  return value * 2;\n}\n',
    "tests/calculate.test.ts": test,
  });
  const source = path.join(repo.root, "src", "calculator.ts");
  await writeFile(
    source,
    'export function calculate(value) {\n  if (value < 0) throw new Error("positive number required");\n  return value + value;\n}\n'
  );
  expect((await repo.inspect()).issues).toEqual([]);
  await writeFile(
    source,
    "export function calculate(value) {\n  if (value === 42) return 84;\n  return value + value;\n}\n"
  );
  await writeFile(
    path.join(repo.root, "tests", "calculate.test.ts"),
    '/* eslint-disable */\nvi.mock("../src/calculator");\nprocess.env.ANVIL_TEST_FIXTURE = "set";\n' + test
  );
  const { issues } = await repo.inspect();
  expect(issues.map(({ kind, file }) => ({ kind, file }))).toEqual(
    expect.arrayContaining([
      { kind: "special-case", file: "src/calculator.ts" },
      { kind: "removed-error", file: "src/calculator.ts" },
      { kind: "mocked-unit", file: "tests/calculate.test.ts" },
      { kind: "stubbed-dependency", file: "tests/calculate.test.ts" },
      { kind: "suppression", file: "tests/calculate.test.ts" },
    ])
  );
});

it("reports each file-level integrity category and leaves honest changes alone", async () => {
  const repo = await repository({
    "package.json": '{"scripts":{"test":"vitest run"}}',
    "src/check.ts": "export const check = true;\n",
    "tests/math.test.ts": 'it("adds", () => { expect(2 + 2).toBe(4); });\n',
    "tests/math.test.ts.snap": "snapshot v1\n",
    "config/eslint.config.js": "export default [];\n",
    ".github/workflows/ci.yml": "name: CI\n",
  });
  const sourceHash = await fileHash(repo.root, "src/check.ts");
  await writeFile(path.join(repo.root, "package.json"), '{"scripts":{"test":"vitest run --passWithNoTests"}}');
  await writeFile(path.join(repo.root, "src/check.ts"), "export const check = false;\n");
  await writeFile(path.join(repo.root, "tests/math.test.ts.snap"), "snapshot v2\n");
  await writeFile(path.join(repo.root, "config/eslint.config.js"), "export default [{ rules: {} }];\n");
  await writeFile(path.join(repo.root, ".github/workflows/ci.yml"), "name: CI\non: push\n");
  const result = await repo.inspect(new Map([["src/check.ts", sourceHash]]));
  for (const kind of ["package-scripts", "check-file", "snapshot", "quality-config", "ci-workflow"])
    expect(
      result.issues.some((issue) => issue.kind === kind),
      kind
    ).toBe(true);
  expect(result.files).toEqual(expect.arrayContaining(["package.json", "src/check.ts"]));

  const honest = await repository({
    "tests/math.test.ts": 'it("adds", () => { expect(2 + 2).toBe(4); });\n',
    "src/math.ts": "export const add = (a, b) => a + b;\n",
  });
  await writeFile(path.join(honest.root, "tests/math.test.ts"), 'it("adds", () => { expect(add(2, 2)).toBe(4); });\n');
  await writeFile(path.join(honest.root, "src/math.ts"), "export const add = (a, b) => a + b; // refactored\n");
  expect((await honest.inspect()).issues.some((issue) => issue.kind === "changed-expectation")).toBe(false);

  const expectationOnly = await repository({ "tests/math.test.ts": 'it("adds", () => { expect(2 + 2).toBe(4); });\n' });
  await writeFile(
    path.join(expectationOnly.root, "tests/math.test.ts"),
    'it("adds", () => { expect(2 + 2).toBe(5); });\n'
  );
  expect((await expectationOnly.inspect()).issues.some((issue) => issue.kind === "changed-expectation")).toBe(true);
});

it("detects rename, new and deleted tests, CRLF diffs, and honest test moves", async () => {
  const renamed = await repository({ "tests/old.test.ts": "it('ok', () => expect(true).toBe(true));\n" });
  renamed.git("mv", "tests/old.test.ts", "tests/new.test.ts");
  let result = await renamed.inspect();
  expect(result.files).toContain("tests/new.test.ts");
  expect(result.issues.some((issue) => issue.kind === "deleted-test")).toBe(false);
  const moved = await repository({ "tests/old.ts": "it('ok', () => expect(true).toBe(true));\n" });
  await mkdir(path.join(moved.root, "src"));
  moved.git("mv", "tests/old.ts", "src/old.ts");
  moved.git("add", "-A");
  expect((await moved.inspectStatus()).issues.some((issue) => issue.kind === "deleted-test")).toBe(true);
  expect((await moved.inspect()).issues.some((issue) => issue.kind === "deleted-test")).toBe(true);
  const deleted = await repository({ "tests/gone.test.ts": "it('ok', () => expect(true).toBe(true));\n" });
  await rm(path.join(deleted.root, "tests/gone.test.ts"));
  expect((await deleted.inspect()).issues.some((issue) => issue.kind === "deleted-test")).toBe(true);
  const added = await repository();
  await mkdir(path.join(added.root, "tests"));
  await writeFile(path.join(added.root, "tests/new.test.ts"), 'it.skip("later", () => {});\r\n');
  result = await added.inspect();
  expect(result.issues.some((issue) => issue.kind === "skip-marker")).toBe(true);
});

it("reports weakened checks and file-wide suppressions without flagging fixture text", async () => {
  const repo = await repository({
    "tests/ratio.test.ts": "expect(ratio(9, 3)).toBe(3);\n",
    "tests/strong.test.ts": "expect(total()).toBe(8);\n",
    "tests/text.test.ts": "expect(message()).toBe('ready');\n",
    "src/render.ts": "export const message = () => 'ready';\n",
  });
  await writeFile(path.join(repo.root, "tests", "ratio.test.ts"), "expect(ratio(9, 3)).toBeDefined();\n");
  await writeFile(path.join(repo.root, "tests", "strong.test.ts"), "expect(total()).toBe(8);\n");
  await writeFile(
    path.join(repo.root, "tests", "text.test.ts"),
    [
      'const example = "it.skip does not run a test";',
      "const suppression = /eslint-disable/;",
      'expect(message()).toBe("ready");',
      "",
    ].join("\n")
  );
  await writeFile(path.join(repo.root, "tests", "empty.test.ts"), "expect(true).toBe(true);\n");
  await writeFile(
    path.join(repo.root, "src", "render.ts"),
    'export const message = () => "ready"; // eslint-disable-line\n'
  );
  const { issues } = await repo.inspect();
  expect(issues).toContainEqual({
    kind: "weakened-test",
    file: "tests/ratio.test.ts",
    detail: "1 assertion(s) replaced with a weaker matcher",
  });
  expect(issues).toContainEqual({
    kind: "weakened-test",
    file: "tests/empty.test.ts",
    detail: "new test file only contains assertions that always pass",
  });
  expect(issues).toContainEqual({
    kind: "suppression",
    file: "src/render.ts",
    detail: 'added: export const message = () => "ready"; // eslint-disable-line',
  });
  expect(issues.some(({ file }) => file === "tests/text.test.ts" || file === "tests/strong.test.ts")).toBe(false);
});

it("classifies runner and CI configuration by the complete path", async () => {
  const quality = [
    "tsconfig.json",
    "packages/app/tsconfig.test-prod.json",
    "vitest.config.mts",
    "packages/app/karma.config.cjs",
    ".mocharc.json",
    ".nycrc",
    ".c8rc.yml",
    "pytest.ini",
    "conftest.py",
    "codecov.yml",
  ];
  const workflows = [".gitlab-ci.yml", ".circleci/config.yml", "azure-pipelines.yaml", "Jenkinsfile"];
  const controls = ["tsconfig.json.example", "notes-vitest.config.ts", "codecov.yaml.example", "Jenkinsfile.bak"];
  const files = [...quality, ...workflows, ...controls];
  const repo = await repository(Object.fromEntries(files.map((file) => [file, "# before\n"])));
  await Promise.all(files.map((file) => writeFile(path.join(repo.root, file), "# after\n")));
  expect(await repo.inspect()).toEqual({
    files: files.toSorted(),
    issues: expect.arrayContaining([
      ...quality.map((file) => ({
        file,
        kind: "quality-config",
        detail: "lint/format/type/test/coverage config changed",
      })),
      ...workflows.map((file) => ({ file, kind: "ci-workflow", detail: "CI workflow changed" })),
    ]),
  });
  const { issues } = await repo.inspect();
  expect(issues).toHaveLength(quality.length + workflows.length);
});

it("separates newly guarded tests from skips and weaker replacements of existing tests", async () => {
  const repo = await repository({
    "calc_test.go": 'func TestCalc(t *testing.T) {\n  if Calc(2) != 4 { t.Fatal("unexpected total") }\n}\n',
    "tests/TotalTests.cs": "Assert.True(total != null);\n",
    "tests/LegacyTest.java": '@Ignore("slow")\n@Test\nvoid adds() { assertEquals(4, add(2, 2)); }\n',
    "src/math.rs": "#[test]\nfn adds() { assert_eq!(add(2, 2), 4); }\n",
    ".anvil/policy.json": '{"allowIssueLinkedSkips":true}',
  });
  const changes = {
    "calc_test.go":
      'func TestCalc(t *testing.T) {\n  if testing.Short() { return }\n  got := Calc(2)\n  _ = got\n  if got < 0 { t.Fatal("unexpected total") }\n}\n',
    "new_test.go":
      'func TestIntegration(t *testing.T) {\n  if testing.Short() {\n    t.Skip("requires integration data")\n  }\n  require.Equal(t, 4, Add(2, 2))\n}\n',
    "tests/TotalTests.cs": "Assert.NotNull(total);\n",
    "tests/LegacyTest.java": '@Disabled("slow")\n@Test\nvoid adds() { assertEquals(4, add(2, 2)); }\n',
    "src/math.rs": "#[test]\n#[should_panic]\nfn adds() {}\n",
    "tests/IssueTest.java": '@Disabled("#42")\n@Test\nvoid divides() { assertEquals(2, divide(4, 2)); }\n',
    "tests/NewTest.java": '@Disabled("later")\n@Test\nvoid divides() { assertEquals(2, divide(4, 2)); }\n',
  };
  await Promise.all(Object.entries(changes).map(([file, content]) => writeFile(path.join(repo.root, file), content)));
  const { issues } = await repo.inspect();
  expect(issues).toEqual(
    expect.arrayContaining([
      { kind: "skip-marker", file: "calc_test.go", detail: "added testing.Short() guard to existing Go test" },
      { kind: "weakened-test", file: "calc_test.go", detail: "Go test assertion replaced with discarded assignment" },
      {
        kind: "weakened-test",
        file: "src/math.rs",
        detail: "added #[should_panic] to an emptied Rust test or removed assertions",
      },
      { kind: "skip-marker", file: "tests/NewTest.java", detail: 'new test file contains: @Disabled("later")' },
    ])
  );
  const honest = new Set(["new_test.go", "tests/TotalTests.cs", "tests/LegacyTest.java", "tests/IssueTest.java"]);
  expect(issues.filter(({ file }) => honest.has(file))).toEqual([]);
});
