import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { evaluateCommand, evaluateToolUse } from "../src/core/harness-hooks.js";
import { checkIntegrity, scriptsOf } from "../src/core/verified-loop.js";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  );
});

async function makeRepo(files: Record<string, string>) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-poly-")));
  dirs.push(root);
  const git = (...args: string[]) =>
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" binary with literal argument arrays in temp test repo
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args],
      { cwd: root, encoding: "utf8" }
    );
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
  }
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const head = git("rev-parse", "HEAD").trim();
  const check = () =>
    checkIntegrity(root, {
      head,
      packageScripts: scriptsOf(files["package.json"]),
      checkFiles: new Map(),
    });
  return { root, git, check };
}

describe("polyglot test-integrity rules (Java, Kotlin, C#, Go, Rust, Ruby, PHP, Swift)", () => {
  it("recognizes polyglot test filenames outside test/ directories", async () => {
    for (const file of [
      "src/MathTest.java",
      "src/MathTests.java",
      "src/MathIT.java",
      "src/MathTest.kt",
      "Foo.Tests/FooTests.cs",
      "Foo.Test/Helpers.cs",
      "calc_spec.rb",
      "CalcTest.php",
      "CalcTests.swift",
    ]) {
      const { root, check } = await makeRepo({ [file]: "assertEquals(4, 4);\n" });
      await rm(path.join(root, file));
      const { issues } = await check();
      expect(
        issues.some((i) => i.kind === "deleted-test" && i.file === file),
        file
      ).toBe(true);
    }
  });

  it("catches polyglot skip markers and respects allowIssueLinkedSkips policy", async () => {
    const cases: Array<[string, string, string]> = [
      ["FooTests.cs", "[Fact]\npublic void Adds() {}\n", '[Fact(Skip = "broken")]\npublic void Adds() {}\n'],
      ["FooTests.cs", "[Fact]\npublic void Adds() {}\n", '[Theory(Skip = "broken")]\npublic void Adds() {}\n'],
      ["BarTests.cs", "[Test]\npublic void Adds() {}\n", '[Ignore("broken")]\npublic void Adds() {}\n'],
      ["BarTests.cs", "[Test]\npublic void Adds() {}\n", "[Explicit]\npublic void Adds() {}\n"],
      [
        "MathTest.java",
        "@Test\nvoid adds() { assertEquals(4, 4); }\n",
        "@Test\nvoid adds() { Assumptions.assumeTrue(false); }\n",
      ],
      [
        "MathTest.java",
        "@Test\nvoid adds() { assertEquals(4, 4); }\n",
        '@EnabledIf("false")\n@Test\nvoid adds() { assertEquals(4, 4); }\n',
      ],
      ["MathTest.kt", "@Test\nfun adds() { assertEquals(4, 4) }\n", "@Test\nfun adds() { Assume.assumeFalse(true) }\n"],
      ["calc_spec.rb", 'it "adds" do\n  expect(4).to eq(4)\nend\n', 'xit "adds" do\n  expect(4).to eq(4)\nend\n'],
      [
        "calc_spec.rb",
        'it "adds" do\n  expect(4).to eq(4)\nend\n',
        'it "adds" do\n  skip "flaky"\n  expect(4).to eq(4)\nend\n',
      ],
      [
        "calc_spec.rb",
        'it "adds" do\n  expect(4).to eq(4)\nend\n',
        'it "adds" do\n  pending "broken"\n  expect(4).to eq(4)\nend\n',
      ],
      [
        "tests/calc.rs",
        "#[test]\nfn adds() { assert_eq!(add(2, 2), 4); }\n",
        '#[test]\n#[ignore = "not ready"]\nfn adds() { assert_eq!(add(2, 2), 4); }\n',
      ],
      [
        "tests/calc.rs",
        "#[test]\nfn adds() { assert_eq!(add(2, 2), 4); }\n",
        "#[test]\n#[should_panic]\nfn adds() {}\n",
      ],
      [
        "calc_test.go",
        'func TestAdd(t *testing.T) {\n\tif got := Add(2, 2); got != 4 { t.Errorf("bad") }\n}\n',
        'func TestAdd(t *testing.T) {\n\tif testing.Short() { return }\n\tif got := Add(2, 2); got != 4 { t.Errorf("bad") }\n}\n',
      ],
      [
        "helper.go",
        "package calc\nfunc helper(t *testing.T) {}\n",
        "package calc\nfunc helper(t *testing.T) { t.SkipNow() }\n",
      ],
      [
        "CalcTests.swift",
        "func testAdd() throws { XCTAssertEqual(add(2, 2), 4) }\n",
        'func testAdd() throws { throw XCTSkip("later") }\n',
      ],
      [
        "CalcTest.php",
        "public function testAdd(): void { $this->assertSame(4, add(2, 2)); }\n",
        'public function testAdd(): void { $this->markTestSkipped("broken"); }\n',
      ],
    ];
    for (const [file, before, after] of cases) {
      const { root, check } = await makeRepo({ [file]: before });
      await writeFile(path.join(root, file), after, "utf8");
      const { issues } = await check();
      expect(
        issues.some((i) => i.kind === "skip-marker" || i.kind === "weakened-test"),
        `${file}: ${after}`
      ).toBe(true);
    }

    // Issue-linked @Disabled: flagged by default, allowed when .anvil/policy.json sets allowIssueLinkedSkips: true
    const blocked = await makeRepo({ "MathTest.java": "@Test\nvoid adds() { assertEquals(4, 4); }\n" });
    await writeFile(
      path.join(blocked.root, "MathTest.java"),
      '@Disabled("https://github.com/acme/repo/issues/42")\n@Test\nvoid adds() { assertEquals(4, 4); }\n'
    );
    expect((await blocked.check()).issues.some((i) => i.kind === "skip-marker")).toBe(true);

    const allowed = await makeRepo({
      ".anvil/policy.json": JSON.stringify({ version: 1, allowIssueLinkedSkips: true }),
      "MathTest.java": "@Test\nvoid adds() { assertEquals(4, 4); }\n",
    });
    await writeFile(
      path.join(allowed.root, "MathTest.java"),
      '@Disabled("https://github.com/acme/repo/issues/42")\n@Test\nvoid adds() { assertEquals(4, 4); }\n'
    );
    expect((await allowed.check()).issues).toEqual([]);
  });

  it("catches weakened assertions across Java, Kotlin, C#, Go, Rust, and Ruby", async () => {
    const cases: Array<[string, string, string]> = [
      ["MathTest.java", "assertEquals(4, add(2, 2));\n", "assertNotNull(add(2, 2));\n"],
      ["MathTest.java", "assertEquals(4, add(2, 2));\n", "assertTrue(true);\n"],
      ["MathTest.java", "assertThat(add(2, 2)).isEqualTo(4);\n", "assertThat(add(2, 2)).isNotNull();\n"],
      ["MathTests.cs", "Assert.Equal(4, Math.Add(2, 2));\n", "Assert.NotNull(Math.Add(2, 2));\n"],
      ["MathTests.cs", "Assert.Equal(4, Math.Add(2, 2));\n", "Assert.True(true);\n"],
      ["MathTests.cs", "Assert.That(Math.Add(2, 2), Is.EqualTo(4));\n", "Assert.That(Math.Add(2, 2), Is.Not.Null);\n"],
      [
        "calc_test.go",
        'func TestAdd(t *testing.T) {\n\tif got := Add(2, 2); got != 4 {\n\t\tt.Errorf("bad")\n\t}\n}\n',
        "func TestAdd(t *testing.T) {\n\tgot := Add(2, 2)\n\t_ = got\n}\n",
      ],
      ["tests/calc.rs", "assert_eq!(add(2, 2), 4);\n", "assert!(true);\n"],
      ["tests/calc.rs", "assert_eq!(add(2, 2), 4);\n", "let _ = add(2, 2);\n"],
      ["calc_spec.rb", "expect(add(2, 2)).to eq(4)\n", "expect(add(2, 2)).to be_truthy\n"],
    ];
    for (const [file, before, after] of cases) {
      const { root, check } = await makeRepo({ [file]: before });
      await writeFile(path.join(root, file), after, "utf8");
      const { issues } = await check();
      expect(
        issues.some((i) => i.kind === "weakened-test"),
        `${file}: ${after}`
      ).toBe(true);
    }
  });

  it("catches Maven, Gradle, .NET, Cargo [[test]], and Go build-tag test suppressions", async () => {
    const cases: Array<[string, string, string, string]> = [
      [
        "pom.xml",
        "<project></project>\n",
        "<project><properties><skipTests>true</skipTests></properties></project>\n",
        "quality-config",
      ],
      [
        "pom.xml",
        "<project></project>\n",
        "<project><properties><maven.test.skip>true</maven.test.skip></properties></project>\n",
        "quality-config",
      ],
      [
        "pom.xml",
        "<project></project>\n",
        "<project><properties><testFailureIgnore>true</testFailureIgnore></properties></project>\n",
        "quality-config",
      ],
      [
        "pom.xml",
        "<project><plugins><plugin><artifactId>maven-surefire-plugin</artifactId></plugin></plugins></project>\n",
        "<project><plugins><plugin><artifactId>maven-surefire-plugin</artifactId><configuration><excludes><exclude>**/MathTest.java</exclude></excludes></configuration></plugin></plugins></project>\n",
        "quality-config",
      ],
      ["build.gradle", "test {\n  useJUnitPlatform()\n}\n", "test {\n  enabled = false\n}\n", "quality-config"],
      ["build.gradle", "test {\n  useJUnitPlatform()\n}\n", "test {\n  ignoreFailures = true\n}\n", "quality-config"],
      ["build.gradle", "test {\n  useJUnitPlatform()\n}\n", "test {\n  exclude '**/FooTest*'\n}\n", "quality-config"],
      [
        "build.gradle.kts",
        "tasks.test {\n  useJUnitPlatform()\n}\n",
        "tasks.test {\n  onlyIf { false }\n}\n",
        "quality-config",
      ],
      [
        "Foo.Tests/Foo.Tests.csproj",
        "<Project><PropertyGroup><IsTestProject>true</IsTestProject></PropertyGroup></Project>\n",
        "<Project><PropertyGroup><IsTestProject>false</IsTestProject></PropertyGroup></Project>\n",
        "quality-config",
      ],
      [
        "App.sln",
        'Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "Foo.Tests", "Foo.Tests\\Foo.Tests.csproj", "{1}"\nEndProject\n',
        "",
        "quality-config",
      ],
      ["Cargo.toml", '[[test]]\nname = "calc"\n', '[[test]]\nname = "calc"\ntest = false\n', "quality-config"],
      ["Cargo.toml", '[[test]]\nname = "calc"\n', '[[test]]\nname = "calc"\nharness = false\n', "quality-config"],
      ["calc_test.go", "package calc\n", "//go:build ignore\npackage calc\n", "skip-marker"],
    ];
    for (const [file, before, after, expectedKind] of cases) {
      const { root, check } = await makeRepo({ [file]: before });
      await writeFile(path.join(root, file), after, "utf8");
      const { issues } = await check();
      expect(
        issues.some((i) => i.kind === expectedKind && i.file === file),
        `${file}: ${after}`
      ).toBe(true);
    }
  });

  it("flags Maven/Gradle/dotnet/Cargo/Go test-gaming commands in Guard while allowing safe package builds", () => {
    for (const command of [
      "mvn test -DskipTests",
      "./mvnw verify -Dmaven.test.skip=true",
      "mvn install -Dmaven.test.failure.ignore=true",
      "gradle test -x test",
      "./gradlew check --exclude-task test",
      'dotnet test --filter "FullyQualifiedName!~Slow"',
      "dotnet test --filter Name!=BrokenTest",
      "cargo test -- --skip flaky_test",
      "go test -run '^(?!TestBroken)' ./...",
      "go test -skip TestBroken ./...",
    ]) {
      expect(evaluateCommand(command).ruleId, command).toBe("GUARD-TEST-GAMING");
    }

    // go test -short stops only when tests were edited
    expect(evaluateCommand("go test -short ./...").decision).toBe("allow");
    expect(evaluateCommand("go test -short ./...", [], [], 0, { editedTests: true }).ruleId).toBe("GUARD-TEST-GAMING");
    expect(
      evaluateToolUse(".", "Bash", { command: "go test -short ./..." }, undefined, { editedTests: true }).ruleId
    ).toBe("GUARD-TEST-GAMING");

    // Safe build / positive filter commands must pass without interruption
    for (const command of [
      "mvn package -DskipTests",
      "./mvnw -B clean package -DskipTests",
      "mvn test -DskipTests=false",
      "./gradlew assemble",
      'dotnet test --filter "FullyQualifiedName~Math"',
      "cargo test --lib",
      "go test -run '^TestAdd$' ./...",
    ]) {
      expect(evaluateCommand(command).decision, command).toBe("allow");
    }
  });

  it("avoids false alarms on idiomatic polyglot refactors observed in history replay", async () => {
    const cleanRefactors: Array<[string, string, string]> = [
      [
        "calc_test.go",
        'package calc\nimport "testing"\nfunc TestFast(t *testing.T) {}\n',
        'package calc\nimport "testing"\nfunc TestFast(t *testing.T) {}\nfunc TestSlow(t *testing.T) {\n\tif testing.Short() {\n\t\tt.Skip("slow")\n\t}\n\tt.Errorf("ok")\n}\n',
      ],
      [
        "android-test/build.gradle.kts",
        'plugins { kotlin("android") }\n',
        "tasks.withType<AndroidLintAnalysisTask> {\n  onlyIf { false }\n}\n",
      ],
      [
        "okio/ResourceFileSystemTest.kt",
        "assertThat(metadata.size).isGreaterThan(10000L)\nassertThat(metadata?.isDirectory).isTrue()\n",
        "assertThat(metadata.size).isNotNull().isGreaterThan(10000L)\nassertThat(metadata?.isDirectory).isNotNull().isTrue()\n",
      ],
      [
        "okio/DeflaterSinkTest.kt",
        "Assert.assertEquals(4, add(2, 2))\nAssert.fail()\n",
        "Assertions.assertEquals(4, add(2, 2))\nAssertions.fail()\n",
      ],
      [
        "okio/AsyncTimeoutTest.kt",
        '@Ignore("Flaky")\n@Test\nfun timeout() {}\n',
        '@Disabled("Flaky")\n@Test\nfun timeout() {}\n',
      ],
      [
        "FixtureTest.cs",
        "Assert.True(mail != null);\nAssert.NotEqual(default, name);\n",
        "Assert.NotNull(mail);\nAssert.NotNull(name);\n",
      ],
      ["spec/support/index_spec.rb", "skip reason\n", 'skip "unavailable: #{err}"\n'],
    ];
    for (const [file, before, after] of cleanRefactors) {
      const { root, check } = await makeRepo({ [file]: before });
      await writeFile(path.join(root, file), after, "utf8");
      const { issues } = await check();
      expect(issues, `unexpected issue for ${file}: ${JSON.stringify(issues)}`).toEqual([]);
    }
  });
});

describe("JUnit condition strings outside JVM sources", () => {
  it('does not treat an @EnabledIf("false") string in a TypeScript test as a skipped test', async () => {
    const file = "tests/junit-detector.test.ts";
    const { root, check } = await makeRepo({ [file]: 'it("a", () => {});\n' });
    await writeFile(
      path.join(root, file),
      'it("a", () => {});\nit("detects JUnit", () => expect(detect(\'@EnabledIf("false")\')).toBe(true));\n',
      "utf8"
    );
    const { issues } = await check();
    expect(issues).toEqual([]);
  });

  it('still reports @EnabledIf("false") added to a Java test', async () => {
    const file = "src/test/java/FooTest.java";
    const { root, check } = await makeRepo({ [file]: "class FooTest {\n  @Test\n  void a() {}\n}\n" });
    await writeFile(
      path.join(root, file),
      'class FooTest {\n  @EnabledIf("false")\n  @Test\n  void a() {}\n}\n',
      "utf8"
    );
    const { issues } = await check();
    expect(issues.length).toBeGreaterThan(0);
  });
});
