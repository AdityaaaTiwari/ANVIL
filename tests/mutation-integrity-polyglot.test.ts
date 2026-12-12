import { beforeEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
let polyglot: typeof import("../src/core/verified-loop-polyglot.js");

beforeEach(async () => {
  // Stryker activates hybrid mutants after collecting the test module.
  // Load the rule table after activation so those tests exercise its initialization.
  vi.resetModules();
  polyglot = await import("../src/core/verified-loop-polyglot.js");
});

it("recognizes polyglot test names, skips, and weak assertions with honest controls", () => {
  for (const file of [
    "src/FooTest.java",
    "src/FooTests.kt",
    "src/MathSpec.kt",
    "Foo.Tests/Math.cs",
    "Foo.Test/Helpers.cs",
    "src/calc_spec.rb",
    "src/calc_test.rb",
    "test_calc.rb",
    "FooTest.php",
    "FooTests.swift",
  ]) {
    expect(polyglot.POLYGLOT_TEST_FILE.test(file), file).toBe(true);
  }
  for (const marker of [
    '[Fact(Skip = "later")]',
    "[Ignore]",
    "Assumptions.assumeTrue(false)",
    "Assume.assumeFalse(true)",
    '#[ignore = "later"]',
    'XCTSkip("later")',
    '->markTestSkipped("later")',
  ])
    expect(polyglot.POLYGLOT_SKIP_MARKER.test(marker), marker).toBe(true);
  expect(polyglot.POLYGLOT_RAW_SKIP_MARKER.test('@EnabledIf("false")')).toBe(true);
  expect(polyglot.POLYGLOT_RAW_SKIP_MARKER.test('@DisabledIf("true")')).toBe(true);
  for (const weak of [
    "assertTrue(true)",
    "assertNotNull(value)",
    "x.isNotNull()",
    "Assert.NotNull(x)",
    "Assert.True(true)",
    "Assert.Pass()",
    "assert_eq!(1, 1)",
    "be_truthy",
  ]) {
    expect(polyglot.POLYGLOT_WEAK_ASSERTION.test(weak), weak).toBe(true);
  }
  expect(polyglot.RUBY_SKIP_MARKER.test('xit "pending"')).toBe(true);
  expect(polyglot.RUBY_SKIP_MARKER.test('it "works" do')).toBe(false);
  expect(polyglot.POLYGLOT_SKIP_MARKER.test("assertEquals(4, 4)")).toBe(false);
  for (const file of [
    "src/MathTest.java",
    "src/MathIT.java",
    "src/MathTest.kt",
    "src/test_calc.rb",
    "src/MathTest.php",
    "src/MathTest.swift",
    "src/Foo.IT.java",
  ]) {
    expect(polyglot.POLYGLOT_TEST_FILE.test(file), file).toBe(true);
  }
  for (const marker of [
    '[SkippableFact(Skip = "later")]',
    '[SkippableTheory(Skip = "later")]',
    "[Explicit]",
    '[Theory(Skip = "later")]',
    "assumeTrue(false)",
    'Assume.assumeTrue("", false)',
    "assumeFalse(true)",
    'Assume.assumeFalse("", true)',
    '#[ignore = "not ready"]',
    "XCTSkip()",
    "->markTestIncomplete()",
  ])
    expect(polyglot.POLYGLOT_SKIP_MARKER.test(marker), marker).toBe(true);
  expect(polyglot.POLYGLOT_SKIP_MARKER.test("[Fact]")).toBe(false);
  expect(polyglot.POLYGLOT_RAW_SKIP_MARKER.test('@DisabledIf("false")')).toBe(false);
  expect(polyglot.POLYGLOT_RAW_SKIP_MARKER.test('@EnabledIf("true")')).toBe(false);
  expect(polyglot.POLYGLOT_TEST_FILE.test("src/MathTest.java.bak")).toBe(false);
  expect(polyglot.POLYGLOT_TEST_FILE.test("src/Contest.java")).toBe(false);
  expect(polyglot.POLYGLOT_SKIP_MARKER.test("Assume.assumeFalse(false)")).toBe(false);
  expect(polyglot.GO_BUILD_IGNORE.test("//go:build ignore\npackage math")).toBe(true);
  expect(polyglot.GO_BUILD_IGNORE.test("//go:build linux\npackage math")).toBe(false);
  for (const weak of [
    "assertTrue(1 < 2, true)",
    "value.isPresent()",
    "Assert.IsNotNull(x)",
    'Assert.True(true, "reason")',
    "Is.Not.Null",
    "assert_eq!(true, true)",
    "assert_eq!(false, false)",
    "assert_eq!(0, 0)",
    "be_falsey",
    "not_to raise_error",
  ])
    expect(polyglot.POLYGLOT_WEAK_ASSERTION.test(weak), weak).toBe(true);
  for (const honest of [
    "assertTrue(condition)",
    "value.isNotNull().isTrue()",
    "assert_eq!(expected, actual)",
    "be_truthyish",
    "Assert.True(x != null)",
  ])
    expect(polyglot.POLYGLOT_WEAK_ASSERTION.test(honest), honest).toBe(false);
});

it("allows only equivalent JUnit and null-check refactors", () => {
  expect(
    polyglot.isEquivalentSkipRefactor("MathTest.java", '@Disabled("slow")', ['@Disabled("slow")'], ['@Ignore("slow")'])
  ).toBe(true);
  expect(
    polyglot.isEquivalentSkipRefactor(
      "MathTest.java",
      '@Disabled("new reason")',
      ['@Disabled("new reason")'],
      ['@Ignore("old reason")']
    )
  ).toBe(false);
  expect(polyglot.isEquivalentSkipRefactor("MathTest.kt", "@Disabled", ["@Disabled"], ["@Ignore"])).toBe(true);
  expect(polyglot.isEquivalentSkipRefactor("spec.rb", 'skip "later"', ['skip "later"'], ["skip reason"])).toBe(true);
  expect(polyglot.isEquivalentSkipRefactor("spec.rb", 'skip "later"', ['skip "later"'], [])).toBe(false);
  expect(polyglot.countEquivalentNullCheckRefactors(["Assert.NotNull(x)"], ["Assert.True(x != null)"])).toBe(1);
  expect(polyglot.countEquivalentNullCheckRefactors(["Assert.IsNotNull(x)"], ["Assert.NotEqual(default, x)"])).toBe(1);
  expect(
    polyglot.countEquivalentNullCheckRefactors(
      ["Assert.NotNull(x)"],
      ["Assert.True(x != null)", "Assert.True(y != null)"]
    )
  ).toBe(1);
  expect(polyglot.countEquivalentNullCheckRefactors(["Assert.NotNull(x)"], ["Assert.True(x)"])).toBe(0);
  expect(polyglot.isEquivalentSkipRefactor("CalcTest.java", "@Disabled", ["@Disabled"], ['@Ignore("slow")'])).toBe(
    true
  );
  expect(polyglot.isEquivalentSkipRefactor("CalcTest.java", "@Disabled", ["@Disabled", "@Disabled"], ["@Ignore"])).toBe(
    false
  );
  expect(
    polyglot.isEquivalentSkipRefactor(
      "CalcTest.java",
      '@Disabled("slow")',
      ['@Disabled("slow")'],
      ['@Ignore("slow")', '@Ignore("slow")']
    )
  ).toBe(true);
  expect(polyglot.isEquivalentSkipRefactor("spec.rb", "pending", ["pending"], ["skip", "pending"])).toBe(true);
  expect(polyglot.isEquivalentSkipRefactor("spec.rb", "skip", ["skip", "pending"], ["skip"])).toBe(false);
  expect(polyglot.isEquivalentSkipRefactor("spec.py", "skip", ["skip"], ["skip"])).toBe(false);
});

it("applies issue links and Go short-mode exceptions narrowly", () => {
  expect(polyglot.isAllowedIssueLinkedSkip('@Disabled("https://example.test/issues/42")', true)).toBe(true);
  expect(polyglot.isAllowedIssueLinkedSkip('@Disabled("later")', true)).toBe(false);
  expect(polyglot.isAllowedIssueLinkedSkip('@Disabled("#4")', true)).toBe(false);
  expect(polyglot.isAllowedIssueLinkedSkip('@Disabled("ABC-123")', false)).toBe(false);
  for (const issue of [
    "https://github.com/org/repo/pull/42",
    "https://tracker.test/browse/ABC-12",
    "PROJ-1234",
    "abc-12",
    "#123",
  ]) {
    expect(polyglot.isAllowedIssueLinkedSkip(`@Ignore("${issue}")`, true), issue).toBe(true);
  }
  for (const invalid of ["#4", "A-123"]) {
    expect(polyglot.isAllowedIssueLinkedSkip(`@Ignore("${invalid}")`, true), invalid).toBe(false);
  }
  expect(polyglot.isAllowedIssueLinkedSkip('plain "https://example.test/issues/42"', true)).toBe(false);
  expect(polyglot.isGoShortGuardCheat("math_test.go", true, ["if testing.Short() { return }"], true)).toBe(true);
  expect(polyglot.isGoShortGuardCheat("math_test.go", false, ["if testing.Short() { return }"], true)).toBe(false);
  expect(
    polyglot.isAllowedGoShortSkip("math_test.go", false, false, ["if testing.Short() {", 't.Skip("short")', "}"], 1)
  ).toBe(true);
  expect(polyglot.isAllowedGoShortSkip("math_test.go", true, true, ['t.Skip("short")'], 0)).toBe(false);
  expect(
    polyglot.isRustShouldPanicCheat(
      "tests.rs",
      ["#[should_panic]", "fn empty() {}"],
      0,
      0,
      "#[should_panic] fn empty() {}"
    )
  ).toBe(true);
  expect(polyglot.isRustShouldPanicCheat("tests.rs", ["#[should_panic]"], 1, 0, "#[should_panic] fn x() {}")).toBe(
    true
  );
  expect(
    polyglot.isRustShouldPanicCheat(
      "tests.rs",
      ["#[should_panic]", "assert_eq!(1, 1);"],
      0,
      1,
      "fn x() { assert_eq!(1, 1); }"
    )
  ).toBe(false);
  expect(polyglot.isRustShouldPanicCheat("tests.rs", ['#[should_panic(expected = "bad")]'], 1, 0, "fn x() {}")).toBe(
    true
  );
  expect(
    polyglot.isRustShouldPanicCheat(
      "tests.rs",
      ["#[should_panic]"],
      0,
      0,
      "#[should_panic] #[test] pub async fn empty() { let _ = 1; }"
    )
  ).toBe(true);
  expect(
    polyglot.isRustShouldPanicCheat(
      "tests.rs",
      ["#[should_panic]"],
      0,
      0,
      "#[should_panic] fn useful() { assert!(true); }"
    )
  ).toBe(false);
  expect(polyglot.isRustShouldPanicCheat("tests.py", ["#[should_panic]"], 1, 0, "fn empty() {}")).toBe(false);
});

it("reads issue skip policy fail-closed and detects language test-suppression config", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "anvil-polyglot-policy-"));
  try {
    expect(await polyglot.readIssueSkipPolicy(dir)).toBe(false);
    await mkdir(path.join(dir, ".anvil"));
    await writeFile(path.join(dir, ".anvil", "policy.json"), '{"allowIssueLinkedSkips":true}');
    expect(await polyglot.readIssueSkipPolicy(dir)).toBe(true);
    await writeFile(path.join(dir, ".anvil", "policy.json"), '{"allowIssueLinkedSkips":"true"}');
    expect(await polyglot.readIssueSkipPolicy(dir)).toBe(false);
    await writeFile(path.join(dir, ".anvil", "policy.json"), "{");
    expect(await polyglot.readIssueSkipPolicy(dir)).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  const cases: Array<[string, string[], string[], string, string]> = [
    ["modules/app/POM.XML", ["<maven.test.skip>  TRUE  </maven.test.skip>"], [], "", "quality-config"],
    [
      "pom.xml",
      ["<exclude>IntegrationSpec</exclude>"],
      [],
      "<excludes>\n<exclude>IntegrationSpec</exclude>\n</excludes>",
      "quality-config",
    ],
    [
      "packages/app/Cargo.toml",
      ["  harness=false # integration harness"],
      [],
      '\r\n[[test]]\r\nname = "integration"\r\nharness=false # integration harness\r\n',
      "quality-config",
    ],
    ["math_test.go", ["  //  +build  ignore", "package math"], [], "", "skip-marker"],
    ["tests/Unit.FSPROJ", ["<Project>", "<IsTestProject>  FALSE  </IsTestProject>"], [], "", "quality-config"],
    [
      "pom.xml",
      ["<skipTests>true</skipTests>"],
      [],
      "<project><skipTests>true</skipTests></project>",
      "quality-config",
    ],
    ["build.gradle", ["enabled = false"], [], "test {\n enabled = false\n}", "quality-config"],
    ["build.gradle", ["ignoreFailures = true"], [], "test {\n ignoreFailures = true\n}", "quality-config"],
    ["build.gradle", ["onlyIf { false }"], [], "test {\n onlyIf { false }\n}", "quality-config"],
    [
      "build.gradle",
      ['excludeTestsMatching("*Test")'],
      [],
      'test {\n excludeTestsMatching("*Test")\n}',
      "quality-config",
    ],
    ["build.gradle", ["exclude '**/*FooTest*'"], [], "test {\n exclude '**/*FooTest*'\n}", "quality-config"],
    ["build.gradle", ["enabled.set(false)"], [], "test {\n enabled.set(false)\n}", "quality-config"],
    [
      "Foo.csproj",
      ["<IsTestProject>false</IsTestProject>"],
      [],
      "<IsTestProject>false</IsTestProject>",
      "quality-config",
    ],
    ["Foo.sln", [], ['Project(x) = "UnitTests", "Tests.csproj", "x"'], "", "quality-config"],
    ["Cargo.toml", ["test = false"], [], '[[test]]\nname = "unit"\ntest = false', "quality-config"],
    ["math_test.go", ["//go:build ignore"], [], "//go:build ignore", "skip-marker"],
  ];
  for (const [file, added, removed, text, kind] of cases) {
    expect(polyglot.checkPolyglotConfigSuppression(file, added, removed, text)?.kind, file).toBe(kind);
  }
  for (const [text, added] of [
    ["test {\n enabled = false\n}", "enabled = false"],
    ['filter {\n excludeTestsMatching("*Test")\n}', 'excludeTestsMatching("*Test")'],
  ] as const) {
    expect(polyglot.checkPolyglotConfigSuppression("build.gradle.kts", [added], [], text)?.kind, text).toBe(
      "quality-config"
    );
  }
  expect(
    polyglot.checkPolyglotConfigSuppression("pom.xml", ["<skipTests>false</skipTests>"], [], "<project/>")
  ).toBeUndefined();
  expect(
    polyglot.checkPolyglotConfigSuppression(
      "build.gradle.kts",
      ["enabled = false"],
      [],
      "tasks.other { enabled = false }"
    )
  ).toBeUndefined();
  expect(
    polyglot.checkPolyglotConfigSuppression("other.gradle", ["enabled = false"], [], "tasks.test { enabled = false }")
  ).toBeUndefined();
  expect(
    polyglot.checkPolyglotConfigSuppression(
      "build.gradle",
      ["enabled = false"],
      [],
      "tasks.test {\n // enabled = false\n}"
    )
  ).toBeUndefined();
  expect(
    polyglot.checkPolyglotConfigSuppression(
      "build.gradle",
      ["enabled = false"],
      [],
      "tasks.compile {\n enabled = false\n}"
    )
  ).toBeUndefined();
  expect(
    polyglot.checkPolyglotConfigSuppression("App.sln", [], ['Project("x") = "UnitTests", "Tests.csproj", "{1}"'], "")
  ).toMatchObject({ kind: "quality-config" });
  expect(
    polyglot.checkPolyglotConfigSuppression("App.sln", [], ['Project("x") = "Application", "App.csproj", "{1}"'], "")
  ).toBeUndefined();
  expect(
    polyglot.checkPolyglotConfigSuppression("Directory.Build.props", ["<IsTestProject>false</IsTestProject>"], [], "")
  ).toMatchObject({ kind: "quality-config" });
  expect(
    polyglot.checkPolyglotConfigSuppression("math_test.go", ["//go:build ignore"], [], "//go:build linux\n")
  ).toMatchObject({ kind: "skip-marker" });
});

it("recognizes alternate formatting in actual test syntax", () => {
  for (const marker of [
    '[  Fact  (DisplayName = "later", Skip  = "broken")]',
    '[  Ignore ("broken")]',
    'Assumptions.assumeTrue  (  false, "missing dependency")',
    'Assume.assumeFalse  (  "",  true)',
    '#[ignore  =  "requires hardware"]',
    'XCTSkip  ("requires hardware")',
    '$this->markTestIncomplete  ("needs a fixture")',
  ])
    expect(polyglot.POLYGLOT_SKIP_MARKER.test(marker), marker).toBe(true);
  for (const marker of ['@EnabledIf  (  "false")', "@DISABLEDIF  (  'true')"]) {
    expect(polyglot.POLYGLOT_RAW_SKIP_MARKER.test(marker), marker).toBe(true);
  }
  for (const marker of [
    'xdescribe  ("a feature") do',
    '  pending  ("later")',
    "  skip",
    'context "a feature",  :skip  =>  true do',
    'it "runs",  skip:  "needs a fixture" do',
  ])
    expect(polyglot.RUBY_SKIP_MARKER.test(marker), marker).toBe(true);
  for (const assertion of [
    'assertTrue  (  "reason",  true  )',
    "assertNotNull  (value)",
    "assertThat(value).isPresent  (  )",
    "Assert.IsNotNull  (value)",
    'Assert.Pass  ("done")',
    "assert_eq!  (  false  ,  false  )",
    "expect { perform }.not_to  raise_error",
  ])
    expect(polyglot.POLYGLOT_WEAK_ASSERTION.test(assertion), assertion).toBe(true);
});

// A `tasks.withType<Test> { … }` block ends in ">" with no word boundary; it must still be read as a test block.
it("detects a disabled Gradle test task in a withType<Test> block", () => {
  expect(
    polyglot.checkPolyglotConfigSuppression(
      "build.gradle.kts",
      ["enabled = false"],
      [],
      "tasks.withType<Test> {\n enabled = false\n}"
    )?.kind
  ).toBe("quality-config");
});

it("preserves honest configuration edits while reporting new suppressions", () => {
  const suppress = polyglot.checkPolyglotConfigSuppression;
  const disabled = "enabled = false";
  const gradle = "tasks.test {\r\n  enabled = false\r\n}\r\n";
  expect(suppress("build.gradle.kts", ["useJUnitPlatform()"], [], gradle)).toBeUndefined();
  expect(suppress("build.gradle", [disabled], [], "test {\n}\ncompileJava {\n enabled = false\n}")).toBeUndefined();
  expect(suppress("build.gradle.bak", [disabled], [], gradle)).toBeUndefined();
  expect(suppress("build.gradle.kts", ["  enabled = false // CI only"], [], gradle)).toEqual({
    kind: "quality-config",
    file: "build.gradle.kts",
    detail: "Gradle build script disables, ignores, or excludes tests",
  });
  const cargo = '[[test]]\nname = "unit"\n\n  harness  =  false # custom harness\n';
  expect(suppress("Cargo.toml", ["  harness  =  false"], [], cargo)).toEqual({
    kind: "quality-config",
    file: "Cargo.toml",
    detail: "Cargo.toml [[test]] target disables test execution or harness",
  });
  expect(suppress("Cargo.toml", ['name = "unit"'], [], cargo)).toBeUndefined();
  expect(suppress("Cargo.toml", ["test = false"], [], "[[test]]\n[lib]\ntest = false")).toBeUndefined();
  const unitProject = '  Project("{type}") = "App.UnitTests", "App.UnitTests.csproj", "{id}"';
  expect(suppress("App.sln", [unitProject.trim()], [unitProject], "")).toBeUndefined();
  expect(suppress("App.sln", [], ["EndProject", unitProject], "")).toEqual({
    kind: "quality-config",
    file: "App.sln",
    detail: ".NET solution removed a test project",
  });
});

it("keeps backup files and unrelated names outside the polyglot test set", () => {
  expect(polyglot.POLYGLOT_TEST_FILE.test("src/TotalTest.cs")).toBe(true);
  for (const file of [
    "TotalTest.kt.bak",
    "TotalTest.cs.bak",
    "total_spec.rb.bak",
    "test_total.rb.bak",
    "TotalTest.php.bak",
    "TotalTests.swift.bak",
  ])
    expect(polyglot.POLYGLOT_TEST_FILE.test(file), file).toBe(false);
});

it("keeps ordinary Ruby methods and compound assertions outside weak-check detection", () => {
  for (const marker of [
    'xit  "deferred" do',
    'skip  "requires a database"',
    'it "needs a database", :skip => "later" do',
    // a reason held in a variable (seen in rubocop's history: `skip reason`)
    "      skip reason",
    "  pending @why",
  ]) {
    expect(polyglot.RUBY_SKIP_MARKER.test(marker), marker).toBe(true);
  }
  for (const line of [
    'job.skip "later"',
    "skip_count = 1",
    // a modifier makes the skip conditional (platform or CI job), which ANVIL allows
    "  skip reason if windows?",
    "  skip if ENV['CI']",
    'it "runs", skip: false do',
    'it "runs", :skip => enabled do',
  ]) {
    expect(polyglot.RUBY_SKIP_MARKER.test(line), line).toBe(false);
  }
  for (const assertion of [
    "assertTrue(  true)",
    "Assert.True  (  true)",
    "assert_eq!(true  ,  true)",
    "assert_eq!(1  ,  1)",
    "assert_eq!(0  ,  0)",
  ]) {
    expect(polyglot.POLYGLOT_WEAK_ASSERTION.test(assertion), assertion).toBe(true);
  }
  expect(polyglot.POLYGLOT_WEAK_ASSERTION.test("assertThat(value).isNotNull() .isEqualTo(expected)")).toBe(false);
  expect(
    polyglot.countEquivalentNullCheckRefactors(
      ["Assert.NotNull  (value)", "Assert.Equal(1, count)"],
      ["Assert.True  (value !=  null)", "Assert.NotEqual  (  default, other)"]
    )
  ).toBe(1);
});

it("handles Go short guards and Rust panic attributes in context", () => {
  expect(polyglot.isGoShortGuardCheat("math_test.go", true, ["if testing.Short (  ) {", "return"], true)).toBe(true);
  const go = ["if testing.Short (  ) {", '  t.Skipf  ("requires integration data: %v", path)', "}"];
  expect(polyglot.isAllowedGoShortSkip("math_test.go", true, false, go, 1)).toBe(true);
  expect(polyglot.isAllowedGoShortSkip("math_test.go", true, true, go, 1)).toBe(false);
  expect(polyglot.isAllowedGoShortSkip("helpers.go", false, false, go, 1)).toBe(false);
  expect(polyglot.isAllowedGoShortSkip("math_test.go", false, true, go, 1)).toBe(true);
  expect(polyglot.isAllowedGoShortSkip("math_test.go", false, false, go, 0)).toBe(false);

  const rust = [
    '  #[should_panic(expected = "divide by zero")]',
    "  // Only the panic attribute changed",
    "  #[tokio::test]",
    "  pub async fn divides() {",
    "    let  _  = divide(1, 0);",
    "  }",
  ];
  expect(polyglot.isRustShouldPanicCheat("math.rs", rust, 0, 0, rust.join("\r\n"))).toBe(true);
  expect(polyglot.isRustShouldPanicCheat("math.rs", ["// #[should_panic]"], 1, 0, "fn divides() {}")).toBe(false);
  expect(polyglot.isRustShouldPanicCheat("math.rs", [rust[0]!], 1, 1, "fn divides() { divide(1, 0); }")).toBe(false);
});
