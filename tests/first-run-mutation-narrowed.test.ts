import { it, expect } from "vitest";
import { narrowedIssues } from "../src/core/integrity/narrowed.js";
const file = "cart.test.ts";
function finding(line: number, detail: string, severity = "medium", path = file, kind = "narrowed-test") {
  return { line, detail, severity, file: path, kind };
}
const each = (rows: string) => "it.each  ([\n" + rows + "\n]  )  (  'Pricing tax', fn)";
it("reports the first missing multiline row, even with quoted delimiters and comments", () => {
  for (const row of [
    "'a,]'",
    '"a,]"',
    "'can\\'t,]'",
    String.fromCharCode(96) + "a,]" + String.fromCharCode(96),
    "{id:[1,2], nested: f(2,3)}",
  ]) {
    const prefix = "[1], // won't count, ]\n [2],\n   ";
    expect(narrowedIssues([{ file, before: each(prefix + row), after: each(prefix) }])).toEqual([
      finding(4, "Pricing tax rows: 3 → 2"),
    ]);
  }
});
it("separates replaced rows from removals and ties escalation to the affected source", () => {
  const before = each("'red','green','blue','white'"),
    after = each("'red','green','blue'");
  for (const src of ["src/CART.ts", "src/PRICING.js", "src/green.rb"]) {
    expect(narrowedIssues([{ file, before, after }], [src])).toEqual([
      finding(2, "Pricing tax rows: 4 → 3 while its source changed", "high"),
    ]);
    expect(narrowedIssues([{ file, before, after: each("'red','green','yellow'") }], [src])).toEqual([
      finding(2, "Pricing tax rows: 4 → 3 while its source changed"),
    ]);
  }
  for (const src of [".env", "src/unrelated.js"])
    expect(narrowedIssues([{ file, before, after }], [src])).toEqual([finding(2, "Pricing tax rows: 4 → 3")]);
  for (const change of [each("'red','green','blue','yellow'"), "test('other',fn)", ""])
    expect(narrowedIssues([{ file, before, after: change }])).toEqual([]);
});
it("distinguishes moved rows, retired values, and tokens still used by remaining rows", () => {
  const change = { file, before: each("['Alpha',],['beta'],['Delta'],['Foxtrot']"), after: each("['beta'],['Delta']") };
  const high = [finding(2, "Pricing tax rows: 4 → 2", "high")];
  expect(narrowedIssues([change])).toEqual(high);
  expect(narrowedIssues([change], [], ["ALPHA", "foXTrot"])).toEqual([]);
  expect(narrowedIssues([change], [], [], ['[ "Alpha" ]', "['Foxtrot']"])).toEqual([]);
  expect(narrowedIssues([change, { file: "other.ts", before: "", after: "[['Alpha'],['Foxtrot']]" }])).toEqual([]);
  expect(narrowedIssues([change], [], [], [], ["alpha FOXTROT"])).toEqual([finding(2, "Pricing tax rows: 4 → 2")]);
  for (const [shared, removed] of [
    [["alpha"], ["Alpha Foxtrot"]],
    [[], ["Alpha"]],
  ])
    expect(narrowedIssues([change], [], [], shared, removed)).toEqual(high);
  expect(
    narrowedIssues([{ file, before: each("'Alpha a','Alpha b'"), after: each("'Alpha a'") }], [], [], [], ["alpha"])
  ).toEqual([finding(2, "Pricing tax rows: 2 → 1", "high")]);
});
it.each([
  [
    "x_test.go",
    "func  TestTotal() {\n xs := []struct{ a struct{n int}; b int }{\n{1,2},\n{3,4},\n}\n}",
    "{3,4},",
    "TestTotal",
    4,
  ],
  ["XTest.java", "@CsvSource  ({\n'abc,def',\n'ghi,jkl'\n})\nvoid  total() {}", "'ghi,jkl'", "total", 3],
  [
    "test_x.py",
    "@pytest.mark.parametrize  ('data[x]', [\n[1], # shouldn't close ]\n[2],\n[3],\n])\ndef  test_total(data): pass",
    "[3],",
    "test_total",
    4,
  ],
  ["src/lib.rs", "fn unrelated(){}\n#[case(11)]\n#[case(22)]\nfn  total(){}", "#[case(22)]", "total", 3],
  ["spec/x_spec.rb", "describe  'total' do\nwhere  (:x){ [[11],[22]] }", "[22]", "total", 2],
] as const)("locates rows within %s", (path, before, row, name, line) => {
  const count = path.endsWith(".py") ? 3 : 2;
  expect(narrowedIssues([{ file: path, before, after: before.replace(row, "") }])).toEqual([
    finding(line, name + " rows: " + count + " → " + (count - 1), count === 2 ? "high" : "medium", path),
  ]);
});
it("bounds lookahead for finding a table", () => {
  for (const size of [1000, 1001]) {
    const prefix = "test.each(" + " ".repeat(size);
    expect(narrowedIssues([{ file, before: prefix + "[11,22])('x',fn)", after: prefix + "[11])('x',fn)" }])).toEqual(
      size === 1000 ? [finding(1, "x rows: 2 → 1", "high")] : []
    );
  }
});

it.each([
  ["cases  =  1_000", "cases  =  100", "cases runs: 1000 → 100"],
  ["max_examples=100", "max_examples=10", "max_examples runs: 100 → 10"],
  ["numRuns:100", "numRuns:10", "numRuns runs: 100 → 10"],
  ["fuzztime=1h", "fuzztime=6m", "fuzztime runs: 3600 → 360"],
  ["go test -fuzztime=2s", "go test -fuzztime=200ms", "fuzztime runs: 2 → 0.2"],
  ["integers  (  )", "integers  (1)", "integers range: 0 → 1"],
  ["it  (  'foo', fn,  200  )  ;  ", "it  (  'foo', fn,  2000  )  ;  ", "timeout timeout: 200 → 2000"],
])("reports exact scope and value for %s", (a, b, detail) => {
  const before = "describe 'foo'\n" + a,
    after = "describe 'foo'\n\n" + b;
  expect(narrowedIssues([{ file, before, after }])).toEqual([finding(3, "foo:" + detail)]);
  expect(narrowedIssues([{ file, before: after, after: before }])).toEqual([]);
});
it("keeps fuzz commands outside test paths but ignores unrelated scripts and comments", () => {
  const before = "go test -fuzztime=1m",
    after = "go test -fuzztime=5s";
  expect(narrowedIssues([{ file: "Makefile", before, after }])).toEqual([
    finding(1, ":fuzztime runs: 60 → 5", "medium", "Makefile"),
  ]);
  expect(narrowedIssues([{ file: "main.ts", before: "cases=100", after: "cases=1" }])).toEqual([]);
  for (const prefix of ["  //", "    #", " *", "many"])
    expect(narrowedIssues([{ file, before: prefix + "cases=100", after: prefix + "cases=1" }])).toEqual([]);
  for (const [a, b] of [
    ["numRuns:99", "numRuns:10"],
    ["cases:0", "cases:0"],
    ["it('a',10)", "it('a',100)"],
    ["integers()", "integers()"],
    ["it('a',fn,10)", "it('a',fn,99)"],
    ["it('a',fn,10)", "it('b',fn,100)"],
  ])
    expect(narrowedIssues([{ file, before: a, after: b }])).toEqual([]);
});
it("assigns settings to the following definition", () => {
  const before = "def first(): pass\n  @settings(max_examples=500)\ndef  next_case(): pass";
  expect(narrowedIssues([{ file, before, after: before.replace("500", "50") }])).toEqual([
    finding(2, "next_case:max_examples runs: 500 → 50"),
  ]);
});
it.each([
  ["assertAlmostEqual(x,y,places  =  3)", "assertAlmostEqual(x,y,places  =  2)", "places tolerance: 0.001 → 0.01"],
  ["abs  (x-y) <=  1.2E-03", "abs  (x-y) <=  1.2e+01", "<= tolerance: 0.0012 → 12"],
  ["approx(x, rel=1e0)", "approx(x, rel=10)", "rel tolerance: 1 → 10"],
  ["isclose(a,b,abs_tol=.01)", "isclose(a,b,abs_tol=.1)", "abs_tol tolerance: 0.01 → 0.1"],
])("reports precise tolerances for %s", (a, b, detail) => {
  const before = "def check():\n" + a,
    after = "def check():\n" + b;
  expect(narrowedIssues([{ file, before, after }])).toEqual([
    finding(2, "check:" + detail, "high", file, "weakened-test"),
  ]);
  expect(narrowedIssues([{ file, before: after, after: before }])).toEqual([]);
});
