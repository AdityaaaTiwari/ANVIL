import { expect, it } from "vitest";
import { narrowedIssues } from "../src/core/integrity/narrowed.js";
it.each([
  ["math.test.ts", "test.each([[1,2],[2,3],[3,4]])('adds', run)", "[3,4]"],
  ["test_math.py", "@pytest.mark.parametrize('pair', [(1,2),(2,3),(3,4)])\ndef test_math(pair): pass", "(3,4)"],
  ["math_test.go", "func TestMath(t *testing.T) {\ncases := []struct{x,y int}{{1,2},{2,3},{3,4}}\n}", "{3,4}"],
  ["MathTest.java", '@CsvSource({"1,2","2,3","3,4"})\nvoid adds() {}', '"3,4"'],
  ["MathTest.java", "@ValueSource(ints = {11,22,33})\nvoid adds() {}", "33"],
  ["tests/math.rs", "#[rstest]\n#[case(1,2)]\n#[case(2,3)]\n#[case(3,4)]\nfn adds() {}", "#[case(3,4)]"],
  ["spec/math_spec.rb", "describe 'add' do\n where(:x,:y) { [[1,2],[2,3],[3,4]] }\nend", "[3,4]"],
])("matches %s by name", (file, before, row) => {
  const after = before
    .split("," + row)
    .join("")
    .split(row)
    .join("");
  const files = [{ file, before, after }];
  expect(narrowedIssues(files)).toMatchObject([{ kind: "narrowed-test", severity: "medium" }]);
  expect(narrowedIssues(files, ["math.ts"])).toMatchObject([{ severity: "high" }]);
  expect(narrowedIssues([{ file, before: after, after: before }])).toEqual([]);
});
it.each([
  ["@settings(max_examples=1000)", "@settings(max_examples=10)"],
  ["fc.assert(p,{numRuns:100})", "fc.assert(p,{numRuns:10})"],
  ["go test -fuzztime=1m", "go test -fuzztime=5s"],
  ["@given(st.integers())", "@given(st.integers(min_value=1,max_value=2))"],
  ["test('x', fn, 1000)", "test('x', fn, 600000)"],
])("checks %s", (before, after) => {
  expect(narrowedIssues([{ file: "tests/math.test.ts", before, after }])).toMatchObject([
    { kind: "narrowed-test", severity: "medium" },
  ]);
});
it.each([
  "assert abs(a-b) < ",
  "if math.Abs(a-b) > ",
  "pytest.approx(a, rel=",
  "math.isclose(a,b,abs_tol=",
  "np.allclose(a,b,rtol=",
])("measures %s", (prefix) => {
  expect(narrowedIssues([{ file: "test_math.py", before: prefix + "1e-9)", after: prefix + "5)" }])).toMatchObject([
    { severity: "high", kind: "weakened-test" },
  ]);
});
it("ignores moves and small timeout adjustments", () => {
  const before = "it.each([[1,2],[3,4]])('sum',fn)\ntest('x', fn, 1000)";
  const after = "const moved=[3,4];\nit.each([[1,2]])('sum',fn)\ntest('x', fn, 2000)";
  expect(narrowedIssues([{ file: "math.test.ts", before, after }])).toEqual([]);
});
