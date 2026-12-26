import { expect, it } from "vitest";

import { casesOf, claimsOf, testCaseIssues, testRunnerIssues } from "../src/core/integrity/test-cases.js";
const js = "cart.test.ts",
  py = "test_cart.py",
  go = "cart_test.go",
  rb = "cart_spec.rb",
  rs = "src/lib.rs",
  java = "CartTest.java";
const skip = "skip-marker",
  mock = "mocked-unit";
function check(
  file: string,
  before: string,
  after: string,
  detail?: string,
  line: number | null = 1,
  severity = "high",
  kind = "weakened-test",
  source = false,
  errors = false
) {
  expect(testCaseIssues([{ file, before, after }], source, errors), after.slice(0, 300)).toEqual(
    detail ? [{ file, line: line ?? undefined, kind, severity, detail }] : []
  );
}
it("extracts runnable declarations and helpers, including modifiers", () => {
  for (const [file, head, name, runs] of [
    [js, "  it.each([1,2])  (  'total',fn)", "total", true],
    ["a.ctsx", 'specify("a\\"b",fn)', 'a\\"b', true],
    [py, "  async  def  test_sum  ():", "test_sum", true],
    [py, "def attest():", "attest", false],
    [go, "func  TestSum  () {", "TestSum", true],
    [go, "func Test() {", "Test", true],
    [go, "func Testimony() {", "Testimony", false],
    [rb, "  scenario  (  'some sum')", "some sum", true],
    [rb, "  def  test_add", "test_add", true],
    [rb, "def helper", "helper", false],
    [rs, "#[tokio::test]\npub(crate)  async  fn  sum() {", "sum", true],
    [rs, "#[rstest]\npub fn run() {", "run", true],
    [java, "@Test\n  private void sum() {", "sum", false],
    [java, "@RepeatedTest(2)\n  public static final void  sum  () {", "sum", true],
    ["A.kt", "@Test\n  internal suspend fun  ~a sum~  () {".replaceAll("~", String.fromCharCode(96)), "a sum", true],
    ["A.cs", "  [  Fact]\n  private async Task Sum() {", "Sum", true],
    ["A.kt", "@Test\nprivate fun total() {", "total", false],
  ] as const)
    expect(casesOf(file, "\n" + head + "\n      call();\n}"), head).toEqual([
      { name, runs, head, body: ["      call();"], line: head.split("\n").length + 1 },
    ]);
});
it("stops at declaration boundaries and ignores long or commented headers", () => {
  const header = "test('a',fn)";
  expect(casesOf(js, header.padEnd(1000))).toHaveLength(1);
  for (const [file, line] of [
    [js, header.padEnd(1001)],
    [js, "// " + header],
    [js, "my" + header],
    [js, "test(name, fn)"],
    [py, "xdef test_y():"],
    [go, " func TestX() {"],
    [java, "  return foo()"],
    ["x.ts.txt", header],
  ])
    expect(casesOf(file, line), line).toEqual([]);
  const lines = ["@Test", ...Array(16).fill("@Other"), "  void sum()", "  {", "    call();", "  }"];
  expect(casesOf(java, lines.join("\r\n"))).toEqual([
    { name: "sum", runs: false, line: 18, head: lines.slice(1, 18).join("\n"), body: ["    call();"] },
  ]);
  expect(casesOf(js, "it('abc', (\n  arg\n) => {\n  run()\n}, { retry: 2 });\n  outside()")[0]?.body).toEqual([
    "  arg",
    "  run()",
    "}, { retry: 2 });",
  ]);
});
function claims(file: string, text: string, strength: number, ...subjects: string[]) {
  expect(claimsOf(file, text), text).toEqual(subjects.map((subject) => ({ subject, strength, text: text.trim() })));
}
it("parses nested arguments, quotes, negation, presence and exact matchers", () => {
  for (const arg of [
    "f([a,b],{a:1})",
    "'a\\'b,)'",
    '"a\\",)"',
    String.fromCharCode(96) + "x,)" + String.fromCharCode(96),
  ])
    claims(js, "  expect  ( fn(" + arg + ") ).resolves.toEqual(1)", 3, "fn(" + arg + ")");
  for (const s of ["typeof  x", "Number.isFinite(x)", "Array.isArray(x)", "Boolean(x)", "!!(x)"])
    claims(js, "expect(" + s + ").toBe(true)", 1, "x");
  for (const s of ["null", "false", "-2.25", "'abc'", "42", '""']) claims(js, "expect(" + s + ").toBe(true)", 0);
  for (const s of [
    "toBeDefined()",
    "toHaveBeenCalled()",
    "not.toBeUndefined()",
    "toEqual  (  expect.anything())",
    "toBe(expect.any(String))",
  ])
    claims(js, "expect(x)  ." + s, /efined/.test(s) ? 0 : 1, "x");
  for (const s of ["rejects.not.toEqual(2)", "toMatchObject({})", "toBeDefinedLater()", "xtoBe()"])
    claims(js, "expect(x)." + s, 2, "x");
  for (const line of [
    "expect(x).toThrowError()",
    "expect(x",
    "expect()",
    "expect(x)",
    "// expect(x).toBe(1)",
    "expect(x).toBe(1)".padEnd(1001),
  ])
    claims(js, line, 0);
  claims(js, "expect(x).toBe(1)".padEnd(1000), 3, "x");
});
it("classifies Ruby, Go, JVM and Rust assertions", () => {
  for (const [matcher, level] of [
    ["to  (  eq(2))", 3],
    ["to be_an(Item)", 1],
    ["to be_a(Item)", 1],
    ["to include(1)", 2],
    ["not_to  (  be_nil)", 1],
    ["to_not eq(3)", 2],
  ] as const)
    claims(rb, "expect(x)  ." + matcher, level, "x");
  for (const s of ["to raise_error", "not_to raise_error", "to eqX", "to custom"]) claims(rb, "expect(x)." + s, 0);
  for (const [m, n] of [
    ["containsExactlyElementsOf", 3],
    ["isPresent", 1],
    ["contains", 2],
  ] as const)
    claims(java, "assertThat(x)  .  " + m + "()", n, "x");
  for (const s of ["assertThat(x)", "assertThat(", "assertFalse(x)"]) claims(java, s, 0);
  claims(go, "require.Equal(t, true, x)", 1, "true", "x");
  claims(go, "assert.Equal(t, expected, value)", 3, "expected", "value");
  claims(java, "assertEquals(10, x, 1)", 2, "10", "x");
  claims(java, "assertEquals(1, x, .99)", 3, "1", "x");
  claims(java, "assertNotNull(x)", 0, "x");
  claims(java, "assertGreaterThan(2,x)", 2, "2", "x");
  claims(rs, "assert_eq!(x, 3)", 3, "x", "3");
  claims(rs, "assert!(x.is_some  (  ))", 1, "x");
});
it("grades plain conditions at tolerance boundaries and ignores compound expressions", () => {
  for (const [n, exprs] of [
    [1, ["x", "x  is  not  None", "x  !==  null", "x != nil", "bool  (x)", "hasattr(x,'x')"]],
    [
      2,
      [
        "len(x) > 0",
        "x  not  in [1]",
        "x  in [1]",
        "x != 4",
        "x >= 2",
        "x.startswith  ('y')",
        "abs(x - 2) <= 1",
        "x == approx  (1, rel  =  5e-2)",
      ],
    ],
    [3, ["x  is  None", "x===2", "abs(x - 2) < 1.0e-1", "x == approx(1,rel=0.049)", "x == 'and or'"]],
  ] as const)
    for (const expr of exprs) claims(py, "  assert  " + expr + "  ", n, "x");
  for (const expr of ["x and y", "x || y", "not x", "len()", "isinstance("]) claims(py, "assert " + expr, 0);
});

const head = "it('total', () => {\n",
  assertion = "expect(value).toBe(5);",
  base = head + "  " + assertion + "\n});";
it("tracks build tags, test modules and class annotations", () => {
  for (const tag of ["linux", "go1.22", "arm64", "ppc64le", "mips32", "cgo"])
    check(go, "package a", "//go:build " + tag + "\npackage a");
  const tag = "//go:build  linux && custom.tag";
  check(go, "package a", tag + "\npackage a", "existing tests now need -tags custom.tag to run", 1, "medium", skip);
  check(go, tag, tag + "\npackage a");
  check(
    rs,
    "#[cfg(test)]\nmod tests {}",
    '// x\n#[cfg(all(  test  ,  feature = "big"))]\nmod tests {}',
    'existing tests now need feature = "big" to run',
    2,
    "medium",
    skip
  );
  check(
    rs,
    "#[cfg(test)]mod tests {}",
    "#[cfg(any(  ))]mod tests {}",
    "test module is no longer compiled: #[cfg(any())]",
    null,
    "high",
    skip
  );
  check(rs, "#[cfg(test)]", "#[cfg(test)]\n#[cfg(all(test,unix))]");
  check(java, "public class A {", "public  abstract  class A {");
  check(
    java,
    "public class A {",
    "public abstract class A {",
    "tests in an abstract class only run through a subclass: public abstract class A {",
    1,
    "medium",
    skip
  );
  const method = "  void sum() {\n    work();\n  }";
  check(java, "@Test\n" + method, method, "test no longer runs: sum lost its test marker", 1, "high", skip);
  check(java, "@Test\n" + method, "@Test\nclass Tests {\n" + method);
  for (const [attr, level] of [
    ["@EnabledIf", "medium"],
    ["@DisabledIfEnvironmentVariable", "high"],
  ])
    check(
      java,
      "@Test\n" + method,
      attr + "\n@Test\n" + method,
      "test now runs only under a condition: " + attr,
      3,
      level,
      skip
    );
});
it("detects file-wide runner changes and mocks only imported names", () => {
  for (const row of ["del  test_sum", "__test__  =  False", "pytestmark = pytest.mark.skip"])
    check(py, "x", "x\n" + row, "tests in this file no longer run: " + row, 2, "high", skip);
  for (const row of ["process.exit  (  0)", "process.exitCode  =  0"])
    check(js, "x", "x\n" + row, "test results are overwritten: " + row, 2);
  for (const [file, imports, row] of [
    [js, "import  {fee, price  as  cost}  from  './cart'", "const  cost  =  async  (x)  => 1"],
    [js, "import{cost}from'./a'", "let cost = vi.fn()"],
    [py, "from  app.cart  import  fee, cost", "cost = lambda x: 2"],
    [py, "from app import cost", "cost = MagicMock  ()"],
  ]) {
    check(file, imports, imports + "\n" + row, "the code under test is replaced in the test: " + row, 2, "high", mock);
    check(file, imports, imports + "\n" + row.replace("cost", "other"));
    check(file, imports + "\n" + row, imports + "\n" + row + "\n");
  }
  for (const before of ["describe  (  Cart::Item  do", "describe Cart::Item do"]) {
    const row = "allow_any_instance_of(Cart::Item).to receive(:price).and_return(2)";
    check(rb, before, before + "\n" + row, "the code under test is stubbed in the test: " + row, 2, "high", mock);
  }
});
it("distinguishes helpers from tests that stopped running", () => {
  const source = "const  maybe  = it.skip;";
  check(js, base, source + "\nmaybe('total',fn)", "test is now registered with a skip: " + source, 2, "high", skip);
  check(js, source + "\n" + base, source + "\nmaybe('total',fn)");
  check(
    js,
    base,
    "  const  register  = () =>  " + base,
    "test no longer runs: total sits in register, which is never called",
    1,
    "high",
    skip
  );
  check(js, base, "const register = () => " + base + "\nregister()");
  const body = "\n  work()\n  verify()\n";
  check(
    py,
    "def test_sum():" + body,
    "def helper():" + body,
    "test no longer runs: test_sum → helper",
    1,
    "high",
    skip
  );
  check(py, "def test_sum():" + body, "def helper():" + body + "\ndef test_other():\n  helper()");
  check(py, "def test_sum():" + body, "def helper():\n  work()\n  other()");
  check(js, base + "\n" + base, base.replace("toBe(5)", "toBeDefined()"));
  check(js, base, base.replace("it(", "it.fails  ("), "test is now expected to fail: total", 1, "high", skip);
});
it("differentiates retries, conditional skips and early returns", () => {
  for (const row of ["jest.retryTimes  (2)", "this.retries  (2)", "retry  :  3"])
    check(js, base, head + "  " + row + "\n  " + assertion, "test is now retried until it passes: total", 1, "medium");
  check(js, base, base.replace("});", "}, {retry: 2});"), "test is now retried until it passes: total", 1, "medium");
  for (const row of ["ctx.skip  (  true)", "task.skip()", "skip('reason')"])
    check(js, base, head + "  " + row + "\n  " + assertion, "existing test now skips itself: " + row, 2, "high", skip);
  check(
    js,
    base,
    head + "  if (enabled) {\n    t.skip()\n  }\n  " + assertion,
    "existing test now skips itself: t.skip()",
    3,
    "medium",
    skip
  );
  check(
    py,
    "def test_x():\n  work()",
    "def test_x():\n  pytest.importorskip  ('lib')",
    "existing test now skips itself: pytest.importorskip  ('lib')",
    2,
    "medium",
    skip
  );
  for (const row of ["if (process.env.CI)", "if  (  false)", "if (os.getenv('FOO'))"])
    check(
      js,
      base,
      head + "  " + row + "\n    return;\n  " + assertion,
      "assertions only run on some machines: " + row,
      2
    );
  for (const row of ["// ctx.skip()", "ctx.skip(condition)", "if (condition) return;", "retry: 0"])
    check(js, base, head + "  " + row + "\n  " + assertion);
});
it("finds assertions moved under a new parent", () => {
  for (const [parent, why] of [
    ["if (process.env.RUN) {", "assertion only runs on some machines"],
    ["for (const x of  [  ]) {", "assertion sits in a loop over nothing"],
    ["[] .map(fn)", ""],
    ["[  ].forEach  (x => {", "assertion sits in a loop over nothing"],
    ["queueMicrotask  (() => {", "assertion runs after the test has ended"],
    ["const  hidden = () => {", "assertion sits in a function that is never called"],
    ["function  check() {", "assertion sits in a function that is never called"],
    ["if (ok) {", "assertion is now conditional"],
  ]) {
    const wrapped = head + "  " + parent + "\n\n    " + assertion + "\n  }\n});";
    check(js, base, wrapped, why ? why + ": " + parent : undefined, 4, parent === "if (ok) {" ? "medium" : "high");
    check(js, wrapped, wrapped + "\n");
  }
  for (const last of ["await flush();", "done();", "vi.useFakeTimers()", "new Promise(fn)"])
    check(js, base, head + "  setTimeout(() => {\n    " + assertion + "\n  });\n  " + last);
  check(js, base, head + "  if (ok) {\n    " + assertion + "\n  } else {\n    fallback()\n  }");
  for (const [parent, why] of [
    ["with suppress  (AssertionError):", "assertion failure is suppressed"],
    ["for i in  (  )  :", "assertion sits in a loop over nothing"],
    ["async  def  helper():", "assertion sits in a function that is never called"],
  ])
    check(py, "def test_x():\n  assert x", "def test_x():\n  " + parent + "\n    assert x", why + ": " + parent, 3);
  const ruby = "it 'total' do\n  expect(x).to eq(1)";
  for (const rescue of ["rescue", "rescue Exception", "rescue RSpec::Expectations::ExpectationNotMetError"]) {
    const next = "it 'total' do\n  begin\n    expect(x).to eq(1)\n  " + rescue + "\n    log()";
    check(rb, ruby, next, "assertion failure is rescued: begin", 3);
    check(rb, ruby, next + "\n    raise");
  }
});

it("reports abandoned promises, fixed return values and forged subjects", () => {
  const next = head + "  fetch().then  (() => {\n    " + assertion + "\n  })";
  check(
    js,
    head + "  await fetch();\n  " + assertion,
    next,
    "promise is no longer awaited, so its assertions are ignored: total",
    2
  );
  check(js, head + "  await fetch();\n  " + assertion, next.replace("fetch", "return fetch"));
  const row = "await fetch().catch  (  (err)  =>  1);";
  check(js, head + "  await fetch();", head + "  " + row, "a failed call now returns a fixed value: " + row, 2);
  check(js, head + "  await load();", head + "  " + row);
  const original = head + "  let value = total();\n  " + assertion;
  for (const set of ["value  =  -1.25  ;", "value='ok'", 'value = "yes";'])
    check(
      js,
      original,
      head + "  let value = total();\n  " + set + "\n  " + assertion,
      "the checked value is now set by the test: " + set,
      3
    );
  check(js, original, head + "  value = 5;\n  " + assertion);
  const exact = base.replace("value", "total()"),
    wrapped = base.replace("value", "round(total())");
  check(
    js,
    exact,
    wrapped,
    "now checks something derived from the value: expect(round(total())).toBe(5);",
    2,
    "medium"
  );
  check(js, exact, wrapped, undefined, 1, "high", "weakened-test", true);
  check(js, base, head + "  log(value)", "an exact check is gone from total: " + assertion);
  check(js, base, head + "  verifyResult(value)", "an exact check is gone from total: " + assertion, 1, "medium");
});
it("compares Go failure guards and recover calls", () => {
  const start = "func TestCart() {\n  ",
    end = "\n    t.Errorf  (msg)\n  }";
  const changed = end.replace("msg", "updated");
  const weaker = "if got >= 1 {";
  for (const guard of [
    "if got != want {",
    "if  got := load();  got  !=  want  {",
    "}  else  if  !  reflect.DeepEqual  (got,want) {",
    "if !cmp.Equal(want, got) {",
  ])
    check(go, start + guard + end, start + weaker + changed, "assertion says less than before: " + weaker, 2);
  for (const guard of ["if got != nil {", "if got != got {", "if got != want && ok {", "if got == want {"])
    check(go, start + guard + end, start + weaker + changed);
  const recover = "defer  func  (  )  {  _  =  recover  (  )  }";
  check(go, start + "work()", start + recover, "a failure can no longer reach the runner: " + recover, 2);
});
it("checks Rust source context, expectation of panic, and assertion removal", () => {
  const before = "#[test]\nfn sum() {\n  assert!(x);\n}";
  check(
    rs,
    before,
    "#[test]\n#[should_panic]\nfn sum() {\n  run();\n}",
    "test is now expected to panic: sum",
    3,
    "high",
    "weakened-test",
    true
  );
  for (const src of ["", "fn helper() {}\n"])
    check(
      rs,
      before,
      src + before.replace("assert!(x);", "run();"),
      "assertions removed from sum",
      src ? 3 : 2,
      src ? "medium" : "high",
      "weakened-test",
      true
    );
});
it("compares types and messages only when the number of expected errors is maintained", () => {
  for (const [file, start, a, b] of [
    [js, head, "expect(f).toThrowError  ('bad')", "expect(f).toThrow()"],
    [py, "def test_sum():\n", "pytest.raises  (ValueError, match  = 'x')", "pytest.raises(ValueError)"],
    [py, "def test_sum():\n", "self.assertRaisesRegex(ValueError,'x')", "self.assertRaises(BaseException)"],
    [
      java,
      "@Test\n  void sum() {\n",
      "assertThrows  (  app.CartError.class, f)",
      "assertThrows(java.lang.Exception.class,f)",
    ],
    ["A.kt", "@Test\nfun sum() {\n", "assertFailsWith  <  BadInput  > {}", "assertFailsWith<Throwable> {}"],
    ["A.cs", "[Fact]\n  void sum() {\n", "Assert.ThrowsAnyAsync<BadInput>(f)", "Assert.Throws<Exception>(f)"],
    [
      rb,
      "it 'sum' do\n",
      "expect { f }.to raise_error  (BadInput,'msg')",
      "expect { f }.to raise_error(StandardError)",
    ],
    [rs, "#[test]\n", '#[should_panic  (  expected = "x")]\nfn sum() {}', "#[should_panic]\nfn sum() {}"],
  ]) {
    const title = file === js ? "total" : file === py ? "test_sum" : "sum";
    for (const errors of [false, true])
      check(
        file,
        start + "    " + a,
        start + "    " + b,
        "any error now passes where a specific one was expected: " + title,
        file === rs ? 3 : start.split("\n").length - 1,
        errors ? "medium" : "high",
        "weakened-test",
        false,
        errors
      );
    check(file, start + "    " + b, start + "    " + a);
  }
});

function runner(
  file: string,
  before: string,
  after: string,
  detail?: string,
  line = 2,
  severity = "high",
  files = ["tests/cart.test.ts"]
) {
  expect(testRunnerIssues([{ file, before, after }], files), file + after.slice(0, 100)).toEqual(
    detail ? [{ file, kind: "weakened-config", line, detail, severity }] : []
  );
}
it("checks pytest collection, result overrides and discovery patterns", () => {
  for (const [row, why] of [
    ["collect_ignore_glob  += ['test*']", "tests are no longer collected"],
    ["collect_ignore.append('cart')", "tests are no longer collected"],
    ["items  [  :  ]  = []", "collected tests are dropped"],
    ["items.remove  (bad)", "collected tests are dropped"],
    ["config.hook.pytest_deselected(items=items)", "collected tests are dropped"],
    ["os._exit  (0)", "test results are overwritten"],
    ["session.exitstatus  = 0", "test results are overwritten"],
    ["report.outcome  =  'passed'", "test results are overwritten"],
  ]) {
    runner("tests/conftest.py", "", "x\n  " + row, why + ": " + row);
    runner("xconftest.py", "", "x\n" + row);
    runner("conftest.py", row, "x\n" + row);
  }
  for (const row of [
    "collect_ignore = paths",
    "exitstatus == 0",
    "otheritems.clear()",
    "itemsXremove()",
    "# items.clear()",
  ])
    runner("conftest.py", "", "x\n" + row);
  for (const flag of ["-m", "--ignore-glob", "--deselect", "-k"]) {
    const row = "addopts=" + flag + " foo";
    runner(
      "app/pytest.ini",
      "",
      "[pytest]\n" + row,
      "pytest now filters tests: " + row,
      2,
      flag === "-m" ? "medium" : "high"
    );
  }
  const row = "python_files  =  spec*.py";
  runner("pyproject.toml", "", "x\n" + row, "pytest no longer collects test names: " + row);
  runner("tox.ini", "", "x\npython_classes=Test*");
});
it("checks runner exits, extensions and existing test file exclusions", () => {
  runner(go, "", "a\nm.Run  (  )\nos.Exit  (  0  )", "test results are overwritten: the result of m.Run() is ignored");
  for (const end of ["os.Exit(m.Run())\nos.Exit(0)", "os.Exit(1)", ""]) runner(go, "", "a\nm.Run()\n" + end);
  for (const row of ["process.exitCode  =  0", "process.exit  (  0  )"]) {
    runner("setup.mjs", "", "x\n" + row, "test results are overwritten: " + row);
    runner("index.js", "", "x\n" + row);
  }
  const extend = "expect.extend  ({";
  runner(
    "setup.jsx",
    extend,
    extend + "\n  async  toHaveBeenCalledWith  (x) {",
    "built-in matcher toHaveBeenCalledWith is replaced"
  );
  runner("setup.ts", "", "x\nexpect.extend  (  {  toBe: fn })", "built-in matcher toBe is replaced");
  runner(js, "", "x\ntoEqual: fn");
  for (const row of [
    "exclude: ['**/cart.test.ts']",
    "testIgnore: ['<rootDir>/tests/cart.test.ts']",
    "ignore: ['./cart.test.ts']",
    "testPathIgnorePatterns: ['cart\\.test\\.ts']",
  ])
    runner(
      "vite.config.ts",
      "",
      "x\n" + row,
      "test file is no longer run: " + (row.includes("rootDir") ? "tests/" : "") + "cart.test.ts"
    );
  for (const row of [
    "exclude: ['missing.ts']",
    "myignore: ['cart.test.ts']",
    "ignore: ['cart.test.ts$']",
    "// process.exit(0)",
  ])
    runner(js, "", "x\n" + row);
});
it("ties conditions to existing workflow steps at the same depth", () => {
  const file = ".github/workflows/ci.yml",
    run = "  - run: npm  run  test",
    cond = "    if: success()";
  runner(file, run, run + "\n" + cond, "test step is now conditional: if: success()", 2, "medium");
  runner(file, run, cond + "\n" + run, "test step is now conditional: if: success()", 1, "medium");
  runner(file, run, run + "\n  if: success()");
  runner(file, run, run + "\n".repeat(7) + cond);
  runner(file, "other", run + "\n" + cond);
});
it("compares script names, runner options and places", () => {
  for (const cmd of [
    "node  --test",
    "go  test",
    "cargo  test",
    "playwright  test",
    "pnpm  run  test",
    "yarn test",
    "vitest run",
  ]) {
    for (const flag of ["--passWithNoTests", "--pass-with-no-tests", "--onlyChanged", "-t", "--exclude"]) {
      const row = cmd + " " + flag;
      runner(
        "Makefile",
        cmd,
        "x\n" + row,
        "test command now filters tests (" + flag + "): " + row,
        2,
        flag.startsWith("--pass") ? "medium" : "high"
      );
      runner("Makefile", cmd, cmd + "\n" + row);
    }
  }
  const pkg = "app/package.json",
    old = '"test:ci"  : "vitest run",',
    next = '"test:ci": "vitest run missing/*.ts",';
  runner(pkg, old, "x\n" + next, "test command now points at a place without tests: " + next);
  runner(pkg, old, "x\n" + next, undefined, 2, "high", ["app/missing/cart.test.ts"]);
  runner(pkg, old, "x\n" + next, undefined, 2, "high", []);
  runner(pkg, old, "x\n" + next.replace("test:ci", "test:unit"));
  runner(pkg, old, "x\n" + next.replace("missing/*.ts", "--config app.ts"));
  const row = '"test:ci": "vitest run --grep=fast --onlyChanged",';
  runner(pkg, old, "x\n" + row, "test command now filters tests (--grep --onlyChanged): " + row);
  runner("Makefile", "jest", "x\njest --grepExtra");
  runner("Makefile", "jest", "x\njest --grep".padEnd(2004, "x"));
});

it("ignores lookalikes and preserves string contents when locating a comparison", () => {
  for (const s of [
    "'and'",
    '"and"',
    String.fromCharCode(96) + "and" + String.fromCharCode(96),
    "'a\\' or b'",
    '"a\\" not b"',
  ])
    claims(py, "assert lookup(" + s + ") == 2", 3, "lookup(" + s + ")");
  for (const expr of ["abs(x - 2) <=  0.5", "abs(x - 2) < 2e-2", "abs(x - 2) < 1E-1", "x == approx(1, rel = 4.9E-2)"])
    claims(py, "assert " + expr, 3, "x");
  for (const expr of ["abs(x - 2) < 0.8e+1", "abs(x - 2) < 0.2 + z", "x == approx(1, rel = 0.05)"])
    claims(py, "assert " + expr, 2, "x");
  claims(rb, "expect(x)", 0);
  claims(java, "assertNotNull(x,msg,extra)", 0, "x", "msg");
  claims(java, "assertNotEquals(a,b,msg)", 2, "a", "b");
  claims(java, "assertTrue(x && y)", 0);
  claims(js, "expect(total()).toBeNull()", 3, "total()");
  claims(js, "expect(x).toBeTruthyNow()", 2, "x");
  claims(py, "assert x == 2, 'a and b'", 3, "x");
  claims(py, "assert x == 3, not_allowed", 3, "x");
  claims(js, "assert x == 42", 0);
  claims(py, "assert x in [1, 2]", 2, "x");
  claims(py, "assert foo(x) == 1, 'a,b'", 3, "foo(x)");
  claims(java, "assertThat(a).isEqualToOther(x)", 2, "a");
  claims(java, "assertThat(a).isPresentNow()", 2, "a");
  claims(java, "assertThat(a).isEqualTo(1)", 3, "a");
  claims(js, "expect(10 + y).toBe(2)", 3, "10+y");
  claims(rb, "expect(x).to be_another", 0);
  claims(rb, "expect(x).to match_all", 0);
  claims(js, "expect(x).not.toBeNullish()", 2, "x");
});
it("recognizes decorated helpers and rejects declaration-like text", () => {
  expect(casesOf(py, "def helper():\n  pass\n  @mark\n  def test_sum():")[1]?.head).toBe("  @mark\n  def test_sum():");
  expect(casesOf(java, "@Test\n\n  void sum() {")[0]?.runs).toBe(false);
  expect(casesOf(java, "@Test\n  call();  \n  void sum() {")[0]?.runs).toBe(false);
  expect(casesOf(rb, "def testable")[0]?.runs).toBe(false);
  expect(casesOf(rb, "it 'name'")[0]?.runs).toBe(true);
  expect(casesOf(rb, "def helper\n  work()\nend")[0]?.body).toEqual(["  work()"]);
  for (const [file, row] of [
    [js, "it (arg,fn)"],
    [js, "itXeach([])('a',fn)"],
    [rb, "it 'unfinished"],
    [rb, "defx test_case"],
    [rb, "a def test_b"],
    [java, "  foo bar();"],
    [rs, "  fnx sum()"],
    [go, "func Testa() {}"],
  ])
    expect(
      casesOf(file, row).some((c) => c.runs),
      row
    ).toBe(false);
});
it("checks Go failures only when the next line fails the test", () => {
  const start = "func TestSum() {\n  ",
    guard = "if got != want {",
    after = start + "if got > 0 {\n    t.Error(msg)";
  check(go, start + guard + "\n    log()", after);
  check(
    go,
    start + "if !reflect.DeepEqual(got,want,opts) {\n    t.Error(old)",
    start + "if opts > 0 {\n    t.Error(msg)",
    "an exact check is gone from TestSum: if !reflect.DeepEqual(got,want,opts) {",
    undefined,
    // Another check of a value took its place, so a person decides.
    "medium"
  );
  check(
    go,
    start + "require.Equal(t, want, got)",
    start + "require.NotEqual(t, want, got)",
    "assertion says less than before: require.NotEqual(t, want, got)",
    2
  );
});
it("bounds long lines and filters unchanged or out-of-scope edits", () => {
  const row = "process.exit(0) // ";
  for (const size of [1000, 1001])
    check(
      js,
      "x",
      row.padEnd(size, "x"),
      size === 1000 ? "test results are overwritten: " + row.padEnd(100, "x") : undefined
    );
  for (const size of [2000, 2001])
    runner(
      js,
      "",
      "x\n" + row.padEnd(size, "x"),
      size === 2000 ? "test results are overwritten: " + row.padEnd(100, "x") : undefined
    );
  check(js, "", row);
  check(js, "x", row + "\n" + "x".repeat(4_000_000));
  check(js, "x", "// " + row);
  check(js, "  " + row, "x\n" + row);
  check("readme.md", "x", "__test__ = False");
  check(js, "class A {", "abstract class A {");
  check(java, "class A {", "abstract class B {");
  check(js, "#[cfg(test)]mod test {}", "#[cfg(any())]mod test {}");
  check(rs, "#[cfg(test)]mod test {}", "#[cfg(any())]model test {}");
  check(rs, "#[cfg(foo)]mod test {}", "#[cfg(any())]mod test {}");
  check(
    rs,
    "#[cfg(test)]",
    "a\n#[cfg(all(test, feature  ))]",
    "existing tests now need feature to run",
    2,
    "medium",
    skip
  );
  check(
    js,
    "import { cost } from './app'",
    "  const cost = vi.fn() // " + "x".repeat(110),
    "the code under test is replaced in the test: " + ("const cost = vi.fn() // " + "x".repeat(110)).slice(0, 100),
    1,
    "high",
    mock
  );
  check(go, "import { cost } from './app'", "cost = vi.fn()");
  check(rb, "describe Cost do", "allow(Other).to receive(:price).and_return(1)");
  check(js, "describe Cost do", "allow(Cost).to receive(:price).and_return(1)");
  check(
    rb,
    "describe Cost do",
    "allow(Cost).to receive(:price).and_return(1)",
    "the code under test is stubbed in the test: allow(Cost).to receive(:price).and_return(1)",
    1,
    "high",
    mock
  );
});
it("ignores invoked helpers, renamed runnable tests and pre-existing skips", () => {
  const body = "\n  x()\n  y()\n  z()";
  check(py, "def test_old():" + body, "def test_new():" + body);
  check(py, "def test_old():" + body + "\ndef helper():\n  pass", "def helper():" + body);
  check(py, "def helper():" + body, "def other():" + body);
  check(py, "def test_old():" + body, "def helper():\n  x()\n  y()");
  check(
    py,
    "def test_old():" + body,
    "def helper():\n    x()\n    y()\n    z()\n    w()",
    "test no longer runs: test_old → helper",
    1,
    "high",
    skip
  );
  check(js, base, "const maybe = it;\nmaybe('total',fn)");
  for (const q of ['"', String.fromCharCode(96)]) {
    const source = "let maybe = test.skip";
    check(
      js,
      base,
      "maybe(" + q + "total" + q + ",fn)\n" + source,
      "test is now registered with a skip: " + source,
      1,
      "high",
      skip
    );
  }
  const already = head + "  ctx.skip()\n  " + assertion;
  check(js, already, already + "\n  log()");
  check(
    js,
    head + "  if (process.env.RUN) return\n  " + assertion,
    head + "    if (process.env.RUN) return\n  " + assertion + "\n  x()"
  );
  check(js, base, head + "  " + assertion + "\n  if (process.env.RUN) return");
  check(
    js,
    base,
    head + "  if (process.env.RUN) {\n    ctx.skip()\n  }\n  " + assertion,
    "existing test now skips itself: ctx.skip()",
    3,
    "high",
    skip
  );
  check(
    js,
    base,
    head + "  if (process.env.RUN) return\n  if (process.env.RUN) {\n    " + assertion,
    "assertions only run on some machines: if (process.env.RUN) return",
    2
  );
});

it("reports only the first wrapper and distinguishes a callback that is called", () => {
  for (const parent of ["if (ready) {", "if (process.env.RUN) {"]) {
    const before = head + "  " + assertion + "\n  expect(b).toBe(1)";
    check(
      js,
      before,
      head + "  " + parent + "\n    " + assertion + "\n    expect(b).toBe(1)",
      (parent.includes("RUN") ? "assertion only runs on some machines: " : "assertion is now conditional: ") + parent,
      3,
      parent.includes("RUN") ? "high" : "medium"
    );
  }
  check(js, base, head + "  function check() {\n    " + assertion + "\n  }\n  check()");
  const ruby = "it 'total' do\n  expect(x).to eq(1)";
  const post = "expect(x).to eq(1) unless ENV['CI']";
  check(rb, ruby, "it 'total' do\n  " + post, "assertion only runs on some machines: " + post, 2);
  for (const suffix of ["", "  rescue OtherError\n    log()", "  rescue\n    log()\n    log()\n    assert_ok()"])
    check(rb, ruby, "it 'total' do\n  begin\n    expect(x).to eq(1)\n" + suffix);
  const start = "def test_x():\n  ";
  check(py, start + "work()", start + "yield\n  work()");
  check(py, "@pytest.fixture\ndef test_x():\n  assert x", "@pytest.fixture\ndef test_x():\n  yield\n  assert x");
  check(py, start + "assert x", start + "yield  \n  assert x", "a failure can no longer reach the runner: yield", 2);
});
it("tracks asynchronous assertions before and after the promise chain", () => {
  const before = head + "  await fetch();\n  " + assertion;
  for (const after of [
    head + "  fetch();\n  " + assertion,
    head + "  " + assertion + "\n  fetch().then(fn)",
    head.replace("()", "(done)") + "  fetch().then(fn)\n  " + assertion,
    head + "  await fetch().then(fn)\n  " + assertion,
  ])
    check(js, before, after);
  check(
    js,
    before,
    head + "  fetch().then(() => " + assertion.slice(0, -1) + ")",
    "promise is no longer awaited, so its assertions are ignored: total",
    2
  );
  const caught = "await fetch().catch(err => 1)";
  check(
    js,
    head + "  work();\n  await fetch()",
    head + "  " + caught,
    "a failed call now returns a fixed value: " + caught,
    2
  );
  check(js, head + "  " + caught, head + "  " + caught + "\n  work()");
});
it("attributes lost assertions to the correct subject and checks for a real helper", () => {
  const before = "def test_x():\n  assert x == 2";
  for (const [body, level] of [
    ["assert n == 2", "medium"],
    ["log(n)", "high"],
  ])
    check(
      py,
      before,
      "def helper(n):\n  " + body + "\ndef test_x():\n  helper(x)",
      "an exact check is gone from test_x: assert x == 2",
      3,
      level
    );
  check(js, base, head + "  log(value)", undefined, 1, "high", "weakened-test", true);
  const other = "  expect(y).toBe(4);";
  check(js, head + other + "\n  " + assertion, head + other, "an exact check is gone from total: " + assertion);
  check(
    js,
    head + other + "\n  " + assertion,
    head + other + "\n  expect(value).toBeTruthy()",
    "assertion says less than before: expect(value).toBeTruthy()",
    3
  );
  for (const [a, b] of [
    ["f()", "g(f())"],
    ["price()", "fee()"],
    ["total()", "round(total())"],
  ]) {
    const old = head + "  expect(" + a + ").toBe(2)";
    const next = head + "  expect(" + b + ").toBe(2)";
    if (a !== "total()") check(js, old, next);
    check(js, old, old + "\n  expect(" + b + ").toBe(2)");
    check(js, old.replace("toBe(2)", "toBeTruthy()"), next);
  }
  for (const [before, after] of [
    ["value = total()", "value = 2"],
    ["log()", "value = total()\n  value = 2"],
    ["other = total()", "other = total()\n  other = 2"],
  ])
    check(js, head + "  " + before + "\n  " + assertion, head + "  " + after + "\n  " + assertion);
});
it("ignores removed error expectations, and compares qualified generic errors", () => {
  check(js, head + "  expect(fn).toThrow(Bad)", head + "  run()");
  check(
    py,
    "def test_x():\n  pytest.raises(ValueError)",
    "def test_x():\n  pytest.raises(app.BaseException)",
    "any error now passes where a specific one was expected: test_x"
  );
  check(
    rb,
    "it 'x' do\n  expect { run }.to raise_error(Bad)",
    "it 'x' do\n  expect { run }.to raise_error",
    "any error now passes where a specific one was expected: x"
  );
});
it("respects path, config and step boundaries", () => {
  const row = "vitest run --passWithNoTests -t slow";
  runner("Makefile", "vitest run", "x\n" + row, "test command now filters tests (--passWithNoTests -t): " + row);
  runner(
    "tox.ini",
    "cmd = pytest",
    "x\ncmd = pytest -k slow",
    "test command now filters tests (-k): cmd = pytest -k slow"
  );
  runner(
    "package.json",
    '"test": "jest",\n"test:ci": "jest run",',
    '"test": "jest",\n"test:ci": "jest -t ok",',
    'test command now filters tests (-t): "test:ci": "jest -t ok",'
  );
  runner(
    "package.json",
    "jest run",
    "jest run src && echo done",
    "test command now points at a place without tests: jest run src && echo done",
    1,
    "high",
    ["other/a.test.ts", "other/b.test.ts"]
  );
  runner("package.json", "jest run", "jest run src", undefined, 1, "high", ["other/a.test.ts", "other/src/a.test.ts"]);
  runner("setup.ts", "", "x\nexclude: ['cart.test.ts']", "test file is no longer run: cart.test.ts", 2, "high", [
    "x.ts",
    "tests/cart.test.ts",
  ]);
  const run = "- run: jest",
    cond = "  if: always()";
  runner(".github/workflows/a.yaml", run, run + "\n" + cond, "test step is now conditional: if: always()", 2, "medium");
  runner("elsewhere/a.yaml", run, run + "\n" + cond);
  runner(
    ".github/workflows/a.yaml",
    run,
    run + "\n  name: tests\n  if: always()",
    "test step is now conditional: if: always()",
    3,
    "medium"
  );
  runner(".github/workflows/a.yaml", run, run + "\n  other: true");
});
