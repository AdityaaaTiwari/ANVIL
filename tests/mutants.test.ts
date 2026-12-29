import { describe, expect, it } from "vitest";
import { familyOf, maskSource, mutantsFor, pickMutants, type Mutant } from "../src/core/mutants.js";

const all = (file: string, text: string) =>
  mutantsFor(file, text, new Set(text.split("\n").map((_, i) => i + 1))).map((m) => [m.kind, m.after.trim()]);
const first = (file: string, line: string, next = "") => all(file, line + "\n" + next)[0];

describe("bugs", () => {
  it.each([
    ["a.js", "  if (a > 1) {", "condition", "if (!(a > 1)) {"],
    ["a.js", "  } else if (a) {", "condition", "} else if (!(a)) {"],
    ["a.js", "if (!ready) return;", "condition", "if (!(!ready)) return;"],
    ["a.js", "const x = a && b;", "logic", "const x = a || b;"],
    ["a.js", "const x = a === b;", "comparison", "const x = a !== b;"],
    ["a.js", "const x = a <= b;", "comparison", "const x = a > b;"],
    ["a.js", "const x = a + b;", "math", "const x = a - b;"],
    ["a.js", "total += price;", "math", "total -= price;"],
    ["a.js", "return total;", "return", "return undefined;"],
    ["a.js", "const x = { strict: true };", "boolean", "const x = { strict: false };"],
    ["a.js", "cache.delete(key);", "call", ";"],
    ["a.js", "await save(user);", "call", ";"],
    ["a.js", "this.size = 0;", "assignment", ";"],
    ["a.js", 'throw new Error("no");', "error", ";"],
    ["a.py", "    if not ready:", "condition", "if ready:"],
    ["a.py", "    elif a and b:", "condition", "elif not (a and b):"],
    ["a.py", "    x = a is None", "comparison", "x = a is not None"],
    ["a.py", "    return x", "return", "return None"],
    ["a.py", '    raise ValueError("no")', "error", "pass"],
    ["a.py", "    self.items.clear()", "call", "pass"],
    ["a.go", "	if err != nil {", "condition", "if !(err != nil) {"],
    ["a.go", "	x := a + b", "math", "x := a - b"],
    ["a.rs", "    if a.is_empty() {", "condition", "if !(a.is_empty()) {"],
    ["a.rb", "  if user.admin?", "condition", "if !(user.admin?)"],
    ["a.php", "  return $total;", "return", "return null;"],
    ["A.java", "    if (a > b) {", "condition", "if (!(a > b)) {"],
    ["A.java", "    list.add(x);", "call", ";"],
  ])("%s: %s", (file, line, kind, after) => expect(first(file, line)).toEqual([kind, after]));

  it.each([
    ["a.js", 'import a from "a";'],
    ["a.js", 'export * from "./b.js";'],
    ["a.js", "// if (a > b) return true;"],
    ["a.js", 'const text = "a > b && c";'],
    ["a.js", "console.log(a > b);"],
    ["a.js", "const f = (a) => {"],
    ["a.js", "return undefined;"],
    ["a.ts", "type A = B<string>;"],
    ["a.ts", "interface A {"],
    ["a.d.ts", "if (a) {"],
    ["a.py", "from a import b"],
    ["a.py", '    "TESTING": False,'],
    ["a.py", "    logger.info(a)"],
    ["a.py", 'if __name__ == "__main__":'],
    ["a.py", "if TYPE_CHECKING:"],
    ["a.go", "	if v, ok := m[k]; ok {"],
    ["a.rs", "use a::b;"],
    ["A.java", "    return total;"],
    ["a.css", "a { color: red }"],
  ])("leaves %s: %s", (file, line) => expect(all(file, line)).toEqual([]));

  it("does not cut a statement that goes on below", () => {
    expect(first("a.js", "return items", "  .filter(ok);")).toBeUndefined();
    expect(first("a.js", "return a +", "  b;")).toBeUndefined();
    expect(first("a.js", "start()", "  .then(go);")).toBeUndefined();
  });
  it("turns a fixed answer around, once", () =>
    expect(all("a.js", "return true;")).toEqual([["boolean", "return false;"]]));
  it("makes at most two for a line, and none after Rust's own tests", () => {
    expect(all("a.js", "if (a > 1 && b < 2 && c === 3) {")).toHaveLength(2);
    expect(all("a.rs", "#[cfg(test)]\nmod tests {\nif a > b {")).toEqual([]);
  });
  it("keeps Windows line ends out of the way", () =>
    expect(mutantsFor("a.js", "return x;\r\n", new Set([1]))).toMatchObject([
      { before: "return x;", after: "return undefined;" },
    ]));
  it("only touches the given lines", () =>
    expect(mutantsFor("a.js", "if (a) {\nif (b) {\n", new Set([2]))).toHaveLength(1));
});

describe("blank strings and comments", () => {
  it.each([
    ["js", "a('b') // c", "a(' ')     "],
    ["js", "x = `a${b}`;\ny", "x = `     `;\ny"],
    ["js", 'x = /"/.test(y) && z', "x = / /.test(y) && z"],
    ["js", "a / b / c", "a / b / c"],
    ["js", "/* a\nb */ c", "    \n     c"],
    ["python", "a = '''x\ny''' # z", "a = ' \n  '''    "],
    ["rust", "fn a<'a>(x: &'a str) { 'b' }", "fn a<'a>(x: &'a str) { ' ' }"],
    ["go", "x := `a\\`; y", "x := `  `; y"],
    ["js", "'it\\'s' + a", "'     ' + a"],
  ] as const)("%s: %j", (family, text, mask) => {
    const got = maskSource(text, family);
    expect(got).toHaveLength(text.length);
    if (family !== "python") expect(got).toBe(mask);
    else expect(got).not.toMatch(/[xyz]/);
  });
  it("ends on an open string or comment", () => {
    for (const family of ["js", "python", "rust", "go", "ruby", "php"] as const)
      for (const text of ['"', "'", "`", "/*", "//", "#", '"""', "/", "\\", "'\\"])
        expect(maskSource(text, family)).toHaveLength(text.length);
  });
  it("knows the languages", () => {
    expect(familyOf("a.tsx")).toBe("js");
    expect(familyOf("a.kt")).toBe("jvm");
    expect(familyOf("a.md")).toBeUndefined();
  });
});

describe("choosing", () => {
  const make = (file: string, line: number, kind: Mutant["kind"] = "condition"): Mutant => ({
    file,
    line,
    kind,
    before: "",
    after: "",
  });
  it("takes every line once before any line twice, and spreads over the files", () => {
    const list = [
      ...Array.from({ length: 30 }, (_, i) => make("a.js", i + 1)),
      make("a.js", 1, "logic"),
      make("b.js", 5),
    ];
    const picked = pickMutants(list, 6);
    expect(picked).toHaveLength(6);
    expect(picked.some((m) => m.file === "b.js")).toBe(true);
    expect(picked.some((m) => m.kind === "logic")).toBe(false);
    const lines = picked.filter((m) => m.file === "a.js").map((m) => m.line);
    expect(Math.max(...lines) - Math.min(...lines)).toBeGreaterThan(15);
    expect(pickMutants(list, 100)).toHaveLength(32);
    expect(new Set(pickMutants(list, 100)).size).toBe(32);
    expect(pickMutants([], 5)).toEqual([]);
  });
});
