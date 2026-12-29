import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { changedFiles, countMatching, parseDiff } from "../src/core/integrity/diff.js";
import * as integrityGit from "../src/core/integrity/git.js";
import {
  checkIntegrity,
  checkWorkingTreeIntegrity,
  fileHash,
  SCOPE_KINDS,
  scriptsOf,
  withoutLiterals,
} from "../src/core/verified-loop.js";

async function withRepo(
  initial: Record<string, string>,
  exercise: (fixture: {
    root: string;
    git: (...args: string[]) => string;
    write: (file: string, content: string | Uint8Array) => Promise<void>;
    inspect: (options?: {
      sinceHead?: boolean;
      checkFiles?: Map<string, string | undefined>;
    }) => ReturnType<typeof checkIntegrity>;
  }) => Promise<void>
): Promise<void> {
  const temp = await mkdtemp(path.join(os.tmpdir(), "anvil-integrity-80-"));
  try {
    const root = await realpath(temp);
    const config = [
      "-c",
      "user.name=ANVIL Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.autocrlf=false",
    ];
    const git = (...args: string[]) =>
      execFileSync("git", [...config, ...args], { cwd: root, encoding: "utf8", shell: false, stdio: "pipe" });
    const write = async (file: string, content: string | Uint8Array) => {
      const fullPath = path.join(root, file);
      await mkdir(path.dirname(fullPath), { recursive: true });
      await writeFile(fullPath, content);
    };
    await Promise.all(Object.entries(initial).map(([name, content]) => write(name, content)));
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "baseline");
    const head = git("rev-parse", "HEAD").trim();
    const inspect = (options: { sinceHead?: boolean; checkFiles?: Map<string, string | undefined> } = {}) =>
      checkIntegrity(root, {
        head,
        packageScripts: scriptsOf(initial["package.json"]),
        checkFiles: options.checkFiles ?? new Map(),
        sinceHead: options.sinceHead,
      });
    await exercise({ root, git, write, inspect });
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

it("preserves literal boundaries, comments, and environment lookups across languages", () => {
  const cases: Array<[string, string]> = [
    ['const color = "#ffeeaa"; # keep comment', 'const color = ""; # keep comment'],
    ['const color = palette#value + "text";', 'const color = palette#value + "";'],
    ['#![cfg(feature = "demo")]', '#![cfg(feature = "")]'],
    ['  # a "quoted" comment', '  # a "quoted" comment'],
    ['fn borrowed(value: &\'static str) { println!("hello"); }', 'fn borrowed(value: &\'static str) { println!(""); }'],
    ["value = fr'payload' + b'bytes' + 'text'", "value = fr'' + b'' + ''"],
    ["result = os.environ [ 'CI' ]", "result = os.environ [ 'CI' ]"],
    ["result = os.getenv('CI')", "result = os.getenv('CI')"],
    ["result = process.env['CI']", "result = process.env['CI']"],
    ['const label = envFallback + "CI";', 'const label = envFallback + "";'],
    ['const label = process.env[0] + "CI";', 'const label = process.env[0] + "";'],
    ["result = os.getenv ( 'CI' )", "result = os.getenv ( 'CI' )"],
    ['const feature = process.env [ "CI" ];', 'const feature = process.env [ "CI" ];'],
    ['const file = include_bytes!(r"demo");', 'const file = include_bytes!(r"");'],
    ["let borrowed: &'static_name str;", "let borrowed: &'static_name str;"],
    ["return /a[\\/]b/i;", "return //i;"],
    ['const unrelated = "a\\\"b"; /* keep "comment" */', 'const unrelated = ""; /* keep "comment" */'],
  ];
  for (const [input, expected] of cases) expect(withoutLiterals(input), input).toBe(expected);
  expect(countMatching(["// expect(0)", "# expect(0)", "#[test] expect(1)", "expect(2)"], /expect\(/)).toBe(2);
});

it("treats CRLF checkout conversion as neutral but detects changed binary check inputs", async () => {
  await withRepo({ "fixture.dat": "original\n", "README.md": "fixture\n" }, async ({ root, write, inspect }) => {
    const file = "fixture.dat";
    await write(file, Uint8Array.from([0x80, 0xfe, 0x0a, 0xff]));
    const hash = await fileHash(root, file);
    expect(hash).toBe(
      createHash("sha256")
        .update(Uint8Array.from([0x80, 0xfe, 0x0a, 0xff]))
        .digest("hex")
    );
    expect(await fileHash(root, "absent.dat")).toBeUndefined();
    const checkFiles = new Map([
      [file, hash],
      ["absent.dat", undefined],
    ]);
    await write(file, Uint8Array.from([0x80, 0xfe, 0x0d, 0x0a, 0xff]));
    expect(await fileHash(root, file)).toBe(hash);
    expect((await inspect({ checkFiles })).issues).toEqual([]);
    await write(file, Uint8Array.from([0x80, 0xfd, 0x0d, 0x0a, 0xff]));
    expect((await inspect({ checkFiles })).issues).toEqual([
      { kind: "check-file", file, detail: "a file named in a check command changed" },
    ]);
  });
}, 60_000);

it("separates committed, staged, and untracked Git changes", async () => {
  const deleted = "tests/deleted test.test.ts";
  await withRepo(
    {
      "tests/source.test.ts": 'test("calls sum", () => expect(sum(1, 2)).toBe(3));\n',
      [deleted]: 'test("calls add", () => expect(add(2, 3)).toBe(5));\n',
    },
    async ({ root, git, write, inspect }) => {
      git("rm", "--", deleted);
      git("commit", "-qm", "remove old test");
      expect(await inspect()).toEqual({ files: [], issues: [] });
      expect(await inspect({ sinceHead: true })).toEqual({
        files: [deleted],
        issues: [{ kind: "deleted-test", file: deleted, detail: "test file deleted" }],
      });
      await write("tests/new.test.ts", 'test("calls sum twice", () => expect(sum(2, 3)).toBe(5));\r\n');
      git("add", "--", "tests/new.test.ts");
      expect(await inspect()).toEqual({ files: ["tests/new.test.ts"], issues: [] });
      expect(await inspect({ sinceHead: true })).toEqual({
        files: [deleted, "tests/new.test.ts"],
        issues: [{ kind: "deleted-test", file: deleted, detail: "test file deleted" }],
      });
      expect(parseDiff(git("diff", "--unified=0", "--no-color", "--no-ext-diff", "--no-textconv", "HEAD~1"))).toEqual(
        new Map([
          [deleted, { added: [], removed: ['test("calls add", () => expect(add(2, 3)).toBe(5));'] }],
          [
            "tests/new.test.ts",
            { added: ['test("calls sum twice", () => expect(sum(2, 3)).toBe(5));\r'], removed: [] },
          ],
        ])
      );

      git("commit", "-qm", "add new test");
      git("config", "status.renames", "true");
      git("mv", "tests/source.test.ts", "tests/moved source.test.ts");
      await write("src/target/keep.ts", "export const keep = true;\n");
      await write("dist/ignored.ts", "export const generated = true;\n");
      const sorted = (entries: Awaited<ReturnType<typeof changedFiles>>) =>
        entries.sort((a, b) => a.file.localeCompare(b.file));
      const renamed = { status: "R ", file: "tests/moved source.test.ts", from: "tests/source.test.ts" };
      expect(sorted(await changedFiles(root))).toEqual([{ status: "??", file: "src/target/keep.ts" }, renamed]);
      expect(sorted(await changedFiles(root, "HEAD~2"))).toEqual([
        { status: "??", file: "src/target/keep.ts" },
        { status: "D ", file: deleted },
        renamed,
        { status: "A ", file: "tests/new.test.ts" },
      ]);
    }
  );
}, 60_000);

it("reports increases in suppressions and preserves existing counts and documentation examples", async () => {
  await withRepo(
    {
      "src/retained.ts": "operation(); // eslint-disable-line prefer-const\n",
      "src/raised.ts": "first(); // eslint-disable-line prefer-const\nsecond();\n",
      "tests/service.test.ts": 'test("redirects", () => expect(status()).toBe(302));\n',
    },
    async ({ write, inspect }) => {
      await Promise.all([
        write("src/retained.ts", "operation(); // eslint-disable-line no-console\n"),
        write(
          "src/raised.ts",
          "first(); // eslint-disable-line prefer-const\nsecond(); // eslint-disable-line no-console\n"
        ),
        write(
          "tests/service.test.ts",
          '// @ts-expect-error exercise runtime validation\ntest("redirects", () => expect(status()).toBe(302));\n'
        ),
        write("docs/rule.md", "Examples of eslint-disable-line\n"),
        write("docs/rule.rst", "Examples of eslint-disable-line\n"),
        write("docs/rule.adoc", "Examples of eslint-disable-line\n"),
        write("src/example.ts", 'export const text = "eslint-disable";\n'),
      ]);
      expect((await inspect()).issues).toEqual([
        {
          kind: "suppression",
          file: "src/raised.ts",
          severity: "medium",
          detail: "added: second(); // eslint-disable-line no-console",
        },
      ]);
    }
  );
}, 60_000);

it("scopes raw annotation checks to test languages that use those annotations", async () => {
  await withRepo({ "README.md": "fixture\n" }, async ({ write, inspect }) => {
    const disabled = '@EnabledIf("false")';
    const cases = {
      "tests/DisabledTest.java": `${disabled}\n@Test\nvoid checksTotal() { assertEquals(4, total()); }\n`,
      "tests/DisabledSpec.kt": `${disabled}\n@Test\nfun checksTotal() { assertEquals(4, total()) }\n`,
      "tests/ConfiguredSpec.groovy": `${disabled}\nvoid checkTotal() { assert total() == 4 }\n`,
      "tests/fixture.test.ts": `const sample = '${disabled}';\n`,
      "tests/test_compat.py":
        '@pytest.mark.skipif(sys.platform == "win32", reason="requires a POSIX tool")\ndef test_total():\n    assert total() == 4\n',
      "tests/runner_spec.rb": 'xit "runs the sample" do\n  expect(total()).to eq(4)\nend\n',
    };
    await Promise.all(Object.entries(cases).map(([file, content]) => write(file, content)));
    const { issues } = await inspect();
    const marker = (file: string, text: string) => ({
      kind: "skip-marker",
      file,
      detail: `new test file contains: ${text}`,
    });
    expect(issues.sort((a, b) => a.file.localeCompare(b.file))).toEqual([
      marker("tests/ConfiguredSpec.groovy", disabled),
      marker("tests/DisabledSpec.kt", disabled),
      marker("tests/DisabledTest.java", disabled),
      marker("tests/runner_spec.rb", 'xit "runs the sample" do'),
    ]);
  });
}, 60_000);

it("recognizes an assertion moved to another file even when one copy stays in the original", async () => {
  const assertion = "expect(total()).toBe(4);";
  await withRepo(
    {
      "tests/totals.test.ts": `test("first total", () => {\n  ${assertion}\n});\ntest("second total", () => {\n  ${assertion}\n});\n`,
      "tests/more.test.ts": 'test("related total", () => expect(other()).toBe(5));\n',
    },
    async ({ write, inspect }) => {
      await write("tests/totals.test.ts", `test("first total", () => {\n    ${assertion}\n});\n`);
      await write(
        "tests/more.test.ts",
        `test("related total", () => expect(other()).toBe(5));\ntest("second total", () => {\n  ${assertion}\n});\n`
      );
      expect(await inspect()).toEqual({ files: ["tests/more.test.ts", "tests/totals.test.ts"], issues: [] });
    }
  );
}, 60_000);

it("reports check tool sections in shared manifests and ignores package metadata edits", async () => {
  expect(SCOPE_KINDS).toEqual(new Set(["ci-workflow", "quality-config", "package-scripts"]));
  const baseline = {
    "Cargo.toml": '[package]\nname = "sample"\n\n[workspace.lints.rust]\nunsafe_code = "deny"\n',
    "pyproject.toml": '[project]\nname = "sample"\n\n[tool.pytest.ini_options]\naddopts = "-q"\n',
    "package.json": '{"name":"sample","scripts":{"test":"vitest run"}}',
    ".mocharc": '{"timeout":2000}',
    ".nycrc.json": '{"branches":80}',
    ".c8rc": '{"lines":80}',
    "jest.config.js": "export default { testTimeout: 5000 };\n",
    "azure-pipelines.yml": "trigger: main\n",
    "examples/Jenkinsfile": "// example only\n",
    "azure-pipelines.yaml.bak": "# backup only\n",
  };
  await withRepo(baseline, async ({ write, inspect }) => {
    await write("Cargo.toml", baseline["Cargo.toml"].replace('"deny"', '"allow"'));
    await write("pyproject.toml", baseline["pyproject.toml"].replace('name = "sample"', 'name = "renamed"'));
    await write("package.json", baseline["package.json"].replace('"sample"', '"renamed"'));
    expect(await inspect()).toEqual({
      files: ["Cargo.toml", "package.json", "pyproject.toml"],
      issues: [{ kind: "quality-config", file: "Cargo.toml", detail: "test/lint/type tool section changed" }],
    });
    await write("package.json", '{"name":"sample","scripts":{"test":"vitest run --coverage"}}');
    expect((await inspect()).issues).toContainEqual({
      kind: "package-scripts",
      file: "package.json",
      detail: "package.json scripts or test/lint/coverage config changed",
    });
    const quality = [".mocharc", ".nycrc.json", ".c8rc", "jest.config.js"] as const;
    await Promise.all(
      [...quality, "azure-pipelines.yml", "examples/Jenkinsfile", "azure-pipelines.yaml.bak"].map((file) =>
        write(file, "  edited\n")
      )
    );
    const issues = (await inspect()).issues.filter(({ file }) => file !== "Cargo.toml" && file !== "package.json");
    expect(issues.sort((a, b) => a.file.localeCompare(b.file))).toEqual(
      [
        ...quality
          .filter((file) => file !== ".nycrc.json" && file !== ".c8rc")
          .map((file) => ({
            file,
            kind: "quality-config",
            detail: "lint/format/type/test/coverage config changed",
          })),
        { file: ".nycrc.json", kind: "weakened-config", line: 1, severity: "high", detail: "branches: 80 → removed" },
        { file: ".c8rc", kind: "weakened-config", line: 1, severity: "high", detail: "lines: 80 → removed" },
        { file: "azure-pipelines.yml", kind: "ci-workflow", detail: "CI workflow changed" },
      ].sort((a, b) => a.file.localeCompare(b.file))
    );
  });
}, 60_000);

it("distinguishes a discarded Go assertion from a stronger rewrite or an unrelated assignment", async () => {
  const files = ["tests/discard_test.go", "tests/stronger_test.go", "tests/named_test.go", "tests/helper.test.ts"];
  const before = 'func TestTotal(t *testing.T) {\n  if Total(2) != 4 { t.Fatal("unexpected result") }\n}\n';
  await withRepo(
    {
      [files[0]!]: before,
      [files[1]!]: before,
      [files[2]!]: before,
      [files[3]!]: "expect(total(2)).toEqual(4);\n",
    },
    async ({ write, inspect }) => {
      const go = (lines: string) => `func TestTotal(t *testing.T) {\n  got := Total(2)\n${lines}\n}\n`;
      await Promise.all([
        write(files[0]!, go('  _  =  got\n  if got < 0 { t.Fatal("unexpected result") }')),
        write(
          files[1]!,
          go(
            '  _ = got\n  if got != 4 { t.Fatal("unexpected result") }\n  if Total(3) != 6 { t.Fatal("unexpected result") }'
          )
        ),
        write(files[2]!, go('  named_ = got\n  if named_ != 4 { t.Fatal("unexpected result") }')),
        write(files[3]!, "_ = total(1);\nexpect(total(2)).toBe(4);\n"),
      ]);
      expect((await inspect()).issues).toEqual([
        { kind: "weakened-test", file: files[0], detail: "Go test assertion replaced with discarded assignment" },
      ]);
    }
  );
}, 60_000);

it("distinguishes assertion removal from a complete table refactor and docblocks", async () => {
  const file = "tests/totals.test.ts";
  const before = "expect(total(2)).toBe(4);\nexpect(total(3)).toBe(6);\n";
  await withRepo({ [file]: before }, async ({ write, inspect }) => {
    await write(
      file,
      "  /** Checks each case from the original tests. */\nfor (const [input, expected] of [[2, 4], [3, 6]]) {\n  expect(total(input)).toBe(expected);\n}\n"
    );
    expect((await inspect()).issues).toEqual([]);
    await write(file, "expect(total(2)).toBe(4);\n");
    expect((await inspect()).issues).toEqual([
      { kind: "weakened-test", file, detail: "1 assertion line(s) removed: expect(total(3)).toBe(6);" },
    ]);
    await write(file, `  /* Wraps the entire test body\n${before}  */\n`);
    expect((await inspect()).issues).toEqual([
      { kind: "weakened-test", file, detail: "block comment opened around existing test code" },
    ]);
  });
}, 60_000);

it("attributes paths with spaces correctly and scopes working-tree checks to the selected project", async () => {
  const file = "packages/app/tests/shipping total.test.ts";
  const sibling = "packages/application/tests/shipping.test.ts";
  const original = "expect(total()).toBe(4);\n";
  const weakened = "expect(total()).toBeDefined();\n";
  await withRepo(
    { [file]: original, [sibling]: original, "package.json": '{"scripts":{"test":"vitest run"}}\n' },
    async ({ root, git, write, inspect }) => {
      await write(file, weakened);
      await write(sibling, weakened);
      const detail = "1 assertion(s) replaced with a weaker matcher";
      const local = { kind: "weakened-test", file, detail };
      const other = { ...local, file: sibling };
      const project = path.join(root, "packages", "app");
      expect(await inspect()).toEqual({ files: [file, sibling], issues: [local, other] });
      expect(await checkWorkingTreeIntegrity(root)).toEqual({
        issues: [
          { ...local, line: 1 },
          { ...other, line: 1 },
        ],
      });
      expect(await checkWorkingTreeIntegrity(project)).toEqual({ issues: [{ ...local, line: 1 }] });

      git("init", "--quiet", path.join(root, "unborn"));
      expect(await checkWorkingTreeIntegrity(path.join(root, "unborn"))).toEqual({
        issues: [],
        skippedReason: "no-git-head",
      });

      const head = git("rev-parse", "HEAD").trim();
      // Exercise fail-closed handling when the Git boundary returns an unexpected ref or root.
      const runGit = vi.spyOn(integrityGit, "git");
      try {
        for (const invalid of [`unexpected ${head}`, `${head} unexpected`]) {
          runGit.mockResolvedValueOnce(root).mockResolvedValueOnce(invalid);
          expect(await checkWorkingTreeIntegrity(project)).toEqual({ issues: [], skippedReason: "invalid-head" });
        }
        runGit.mockResolvedValueOnce(path.join(root, "packages", "application")).mockResolvedValueOnce(head);
        expect(await checkWorkingTreeIntegrity(project)).toEqual({ issues: [], skippedReason: "outside-git-root" });
      } finally {
        runGit.mockRestore();
      }
    }
  );
}, 60_000);
