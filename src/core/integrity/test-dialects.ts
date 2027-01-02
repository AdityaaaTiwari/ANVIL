/**
 * Reads the assertion styles of JavaScript test libraries as one.
 *
 * `t.is(total, 40)` in AVA, `expect(total).to.equal(40)` in Chai and `equal(total, 40)` from `node:assert` say the
 * same as `assert.equal(total, 40)` or `expect(total).toBe(40)`. The checks know the last two. This module rewrites
 * the others to them before anything is compared, line by line, so that a weaker check is noticed in each style.
 * Findings show the line as it stands in the file (`asWritten`).
 */
import { callArguments } from "./call-arguments.js";

const SCRIPT = /\.[cm]?[jt]sx?$/;
const ASSERT_MODULE =
  /^(?:(?:node:)?assert(?:\/strict)?|chai|power-assert|uvu\/assert|vitest|@jest\/globals|bun:test|expect|@playwright\/test)$/;
const CONTEXT_MODULE = /^(?:ava|tape|tap|tapzero|brittle|@tapjs\/\w+|tape-promise\/?\w*|blue-tape)$/;
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

interface Dialect {
  /** Local names of the assert object, such as `a` in `import a from "node:assert"`. */
  objects: Set<string>;
  /** Local names of single assertions: `same` → `strictEqual`. */
  functions: Map<string, string>;
  /** Local names of `expect`. */
  expects: Set<string>;
  /** Names of the test context: `t` in `test("…", (t) => t.is(…))`. */
  contexts: Set<string>;
}

/** Names of a Node or Chai assertion, so that `a.sort()` on a local `a` stays as it is. */
const ASSERT_METHOD =
  "ok|is[A-Z]\\w*|not[A-Z]\\w*|equal|strictEqual|deepEqual|deepStrictEqual|partialDeepStrictEqual|throws|rejects|doesNot[A-Z]\\w*|match|fail|ifError|exists|typeOf|instanceOf|include\\w*|lengthOf|property\\w*|closeTo|approximately|is|type|snapshot";

/** What the methods of a test context mean. A method that is not here stays as it is. */
const CONTEXT_METHOD: Record<string, string> = {
  ...named("equal", "equal equals is isEqual strictEqual strictEquals"),
  ...named("deepEqual", "same deepEqual deepEquals isEquivalent strictSame strictDeepEqual looseEqual deepLooseEqual"),
  ...named("notEqual", "not notEqual notEquals notStrictEqual isNotEqual isNot doesNotEqual"),
  ...named("notDeepEqual", "notSame notDeepEqual notDeepEquals notStrictSame"),
  ...named("ok", "ok truthy assert"),
  ...named("isNotOk", "falsy notOk notok"),
  ...named("isTrue", "true"),
  ...named("isFalse", "false"),
  ...named("throws", "throws throwsAsync rejects"),
  ...named("doesNotThrow", "notThrows notThrowsAsync doesNotThrow resolves"),
  ...named("match", "match regex like has hasStrict"),
  ...named("snapshot", "snapshot matchSnapshot"),
  ...named("pass", "pass"),
};
function named(method: string, names: string): Record<string, string> {
  return Object.fromEntries(names.split(" ").map((name) => [name, method]));
}

/** Words of a Chai or should.js chain that only make it read like a sentence. */
const FILLER = new Set(
  "to be been is that which and has have with at of same but does still also eventually a an strictly the it".split(" ")
);
/** Chain ends that are called with a value, and the matcher they stand for. */
const CALLED: Record<string, string> = {
  ...named("toBe", "equal equals eq exactly"),
  ...named("toEqual", "eql eqls deepEqual members ordered keys"),
  ...named("toContain", "include includes contain contains oneOf containEql"),
  ...named("toMatch", "match matches"),
  ...named("toHaveLength", "lengthOf length"),
  ...named("toHaveProperty", "property"),
  ...named("toBeInstanceOf", "instanceof instanceOf"),
  ...named("toBeTypeOf", "a an"),
  ...named("toBeGreaterThan", "above gt greaterThan"),
  ...named("toBeGreaterThanOrEqual", "least gte aboveOrEqual"),
  ...named("toBeLessThan", "below lt lessThan"),
  ...named("toBeLessThanOrEqual", "most lte within belowOrEqual"),
  ...named("toBeCloseTo", "closeTo approximately"),
  ...named("toThrow", "throw throws Throw rejectedWith"),
  ...named("toHaveBeenCalledWith", "calledWith calledOnceWith calledWithExactly calledOnceWithExactly"),
  ...named("toHaveBeenCalledTimes", "callCount"),
};
/** Chain ends without a call: `expect(x).to.be.true`. */
const PLAIN: Record<string, string> = {
  exist: "toBeDefined()",
  exists: "toBeDefined()",
  ok: "toBeTruthy()",
  true: "toBe(true)",
  false: "toBe(false)",
  null: "toBeNull()",
  undefined: "toBeUndefined()",
  NaN: "toBeNaN()",
  empty: "toHaveLength(0)",
  throw: "toThrow()",
  rejected: "toThrow()",
  called: "toHaveBeenCalled()",
  calledOnce: "toHaveBeenCalledTimes(1)",
  calledTwice: "toHaveBeenCalledTimes(2)",
};

/** The names that an import or `require` of `module` brings in, as [exported name, local name]. */
function importedNames(text: string, from: number): [string, string][] {
  const head = text.slice(Math.max(0, from - 1000), from);
  const start = Math.max(...["import", "const ", "let ", "var "].map((word) => head.lastIndexOf(word)));
  if (start < 0) return [];
  // One space for many keeps the steps below simple.
  let clause = head.slice(start).replace(/\s+/g, " ").trim();
  clause = clause.slice(clause.search(/\W/)).trim();
  if (clause.startsWith("type ")) clause = clause.slice(5);
  if (clause.endsWith("=")) clause = clause.slice(0, -1);
  const open = clause.indexOf("{");
  const close = clause.indexOf("}", open);
  const inside = open < 0 ? "" : clause.slice(open + 1, close < 0 ? undefined : close);
  const outside = (open < 0 ? clause : clause.slice(0, open)).replace(",", "").trim();
  const names = inside.split(",").map((part): [string, string] => {
    const [name = "", local = name] = part.split(/ as |:/).map((word) => word.trim());
    return [name, local];
  });
  if (outside) names.push(["default", outside.startsWith("* as ") ? outside.slice(5).trim() : outside]);
  return names.filter(([, local]) => IDENTIFIER.test(local));
}

/** The assertion style of a file, or undefined when its assertions are already written in a form the checks know. */
function dialectOf(text: string): Dialect | undefined {
  const dialect: Dialect = { objects: new Set(), functions: new Map(), expects: new Set(), contexts: new Set() };
  for (const m of text.matchAll(/(?:\bfrom\s?|\brequire\()["']([\w:@/.-]{1,60})["']/g)) {
    const module = m[1]!;
    if (CONTEXT_MODULE.test(module)) {
      for (const name of ["t", "st", "tt"]) dialect.contexts.add(name);
      for (const end of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]{0,30})\.(?:end|plan)\(/g))
        if (end[1] !== "assert") dialect.contexts.add(end[1]!);
      continue;
    }
    if (!ASSERT_MODULE.test(module)) continue;
    const node = !/^(?:vitest|@jest\/globals|bun:test|expect|@playwright\/test)$/.test(module);
    for (const [name, local] of importedNames(text, m.index)) {
      if (name === "expect" || (name === "default" && module === "expect")) {
        if (local !== "expect") dialect.expects.add(local);
      } else if (!node && name !== "assert") continue;
      else if (/^(?:default|strict|assert)$/.test(name)) {
        // `import chai from "chai"` is the library, not its assert object.
        if (local !== "assert" && !(module === "chai" && name === "default")) dialect.objects.add(local);
      } else if (module !== "chai" && !/^[A-Z]/.test(name)) dialect.functions.set(local, name);
    }
  }
  const chained = /\.(?:to|should|be|not)\s*\.\s*\w/.test(text);
  return chained || dialect.objects.size + dialect.functions.size + dialect.expects.size + dialect.contexts.size > 0
    ? dialect
    : undefined;
}

/** The line with the contents of strings and a comment at its end blanked out, every character in its place. */
function codeOf(line: string): string {
  const out = [...line.split("")];
  let quote = "";
  for (let i = 0; i < out.length; i++) {
    const ch = out[i]!;
    if (quote) {
      if (ch === "\\") out[i++] = " ";
      else if (ch === quote) {
        quote = "";
        continue;
      }
      if (i < out.length) out[i] = " ";
    } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "/" && out[i + 1] === "/") return out.slice(0, i).join("") + " ".repeat(out.length - i);
  }
  return out.join("");
}

const alternatives = (names: Iterable<string>) =>
  [...names].map((name) => name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")).join("|");

type Edit = [from: number, to: number, text: string];

/** `.to.not.deep.equal(` → `.not.toEqual(`. A chain with a word that is not known here stays as it is. */
function chainEdit(words: string[], called: boolean): string | undefined {
  const last = words.at(-1)!;
  const before = words.slice(0, -1);
  if (before.some((word) => !FILLER.has(word) && !/^(?:not|deep|nested|own|all|any|ordered)$/.test(word))) return;
  const not = before.includes("not") ? ".not" : "";
  if (!called) return PLAIN[last] && `${not}.${PLAIN[last]}`;
  const matcher = CALLED[last];
  if (!matcher) return;
  return `${not}.${matcher === "toBe" && before.includes("deep") ? "toEqual" : matcher}`;
}

function standardLine(line: string, dialect: Dialect, patterns: [RegExp, (m: RegExpMatchArray) => string][]): string {
  if (line.length > 2000 || !/[.(]/.test(line) || /^\s*(?:import\b|\*|\/\/)/.test(line)) return line;
  const code = codeOf(line);
  const edits: Edit[] = [];
  for (const [pattern, replacement] of patterns)
    for (const m of code.matchAll(pattern)) edits.push([m.index, m.index + m[0].length, replacement(m)]);
  // `total.should.equal(40)` → `expect(total).toBe(40)`
  const start = /^\s*(?:(?:return|await) )?/.exec(code)![0].length;
  const shouldAt = /[\w$]/.test(code[start] ?? "") ? code.indexOf(".should.", start) : -1;
  const chains = /(\)(?!\.should\.)|\.should)((?:\.[A-Za-z]{1,30}){1,8})(\s*\()?/g;
  for (const m of code.matchAll(chains)) {
    const words = m[2]!.slice(1).split(".");
    const isShould = m[1] === ".should";
    if (isShould ? shouldAt !== m.index : !/^(?:to|not|be|is|have|has)$/.test(words[0]!)) continue;
    // `expect(x).not.toBe(1)` is known already.
    if (!isShould && !words.some((word) => word === "to" || word === "be")) continue;
    const text = chainEdit(words, m[3] !== undefined);
    if (!text) continue;
    const chainStart = m.index + m[1]!.length;
    if (isShould) {
      edits.push([start, start, "expect("], [m.index, chainStart, ")"]);
    }
    edits.push([chainStart, chainStart + m[2]!.length, text]);
  }
  if (!edits.length) return line;
  edits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let out = "";
  let at = 0;
  for (const [from, to, text] of edits) {
    if (from < at) continue;
    out += line.slice(at, from) + text;
    at = to;
  }
  return out + line.slice(at);
}

/** A reader for the lines of one version of a file. It gives every line in the standard form. */
export function dialectReader(file: string, text: string): ((line: string) => string) | undefined {
  if (!SCRIPT.test(file) || text.length > 2_000_000) return undefined;
  const dialect = dialectOf(text);
  if (!dialect) return undefined;
  const patterns: [RegExp, (m: RegExpMatchArray) => string][] = [];
  const own = "(?<![\\w$.])";
  if (dialect.objects.size) {
    const names = alternatives(dialect.objects);
    patterns.push([new RegExp(`${own}(?:${names})(?=\\.(?:${ASSERT_METHOD})\\s*\\()`, "g"), () => "assert"]);
    patterns.push([new RegExp(`${own}(?<!function )(?:${names})(?=\\()`, "g"), () => "assert"]);
  }
  if (dialect.functions.size)
    patterns.push([
      new RegExp(`${own}(?<!function )(${alternatives(dialect.functions.keys())})(?=\\()`, "g"),
      (m) => "assert." + dialect.functions.get(m[1]!)!,
    ]);
  if (dialect.expects.size)
    patterns.push([new RegExp(`${own}(?:${alternatives(dialect.expects)})(?=\\()`, "g"), () => "expect"]);
  if (dialect.contexts.size)
    patterns.push([
      new RegExp(
        `${own}(?:${alternatives(dialect.contexts)})\\.(${Object.keys(CONTEXT_METHOD).join("|")})(?=\\s*\\()`,
        "g"
      ),
      (m) => "assert." + CONTEXT_METHOD[m[1]!]!,
    ]);
  return (line) => standardLine(line, dialect, patterns);
}

/** The text of a test file with its assertions in the standard form. The number of lines stays the same. */
export function standardTest(file: string, text: string): string {
  const read = dialectReader(file, text);
  return read ? text.split("\n").map(read).join("\n") : text;
}

/** How much `assert.method(…)` of Node and Chai says about its value, see `claimsOf`. */
export function assertMethodStrength(line: string): { subjects: string[]; strength: 0 | 1 | 2 | 3 } | undefined {
  const m = /\bassert\.([a-z]\w*)\s*\(/.exec(line);
  if (!m) return undefined;
  const args = callArguments(line, m.index + m[0].length - 1)?.args ?? [];
  if (!args[0]) return undefined;
  const method = m[1]!;
  const kind = /^(?:typeof\s+(.+)|(?:Array\.isArray|Number\.is\w+|Boolean)\s*\((.+)\))$/s.exec(args[0]);
  if (/^(?:equal|strictEqual|deepEqual|deepStrictEqual|is)$/.test(method)) {
    if (kind) return { subjects: [kind[1] ?? kind[2]!], strength: 1 };
    const boolean = args.slice(0, 2).some((arg) => /^(?:true|false)$/.test(arg));
    // Node and Chai name the actual value first. Some write a fixed expected value there.
    const literal = /^(?:["'`].*["'`]|-?[\d.]+|true|false|null|undefined)$/s.test(args[0]);
    return { subjects: [literal && args[1] ? args[1] : args[0]], strength: boolean ? 1 : 3 };
  }
  if (/^(?:isNull|isUndefined|isEmpty|lengthOf|closeTo|approximately)$/.test(method))
    return { subjects: [args[0]], strength: 3 };
  if (/^(?:exists|isDefined|isNotNull|isNotUndefined)$/.test(method)) return { subjects: [args[0]], strength: 0 };
  if (/^not(?:Equal|StrictEqual|DeepEqual|DeepStrictEqual)$/.test(method))
    return { subjects: args.slice(0, 1), strength: /^(?:null|undefined)$/.test(args[1] ?? "") ? 0 : 2 };
  if (
    /^(?:true|false|isTrue|isFalse|isOk|isNotOk|typeOf|instanceOf|isA\w*|isString|isNumber|isObject|isFunction|type)$/.test(
      method
    )
  )
    return { subjects: [args[0]], strength: 1 };
  if (/^(?:match|include\w*|property\w*|isAbove|isBelow|isAtLeast|isAtMost|partialDeepStrictEqual)$/.test(method))
    return { subjects: [args[0]], strength: 2 };
  return undefined;
}

/** The text of a finding with every line as the file has it. */
export function asWritten(detail: string, lines: Map<string, string>): string {
  for (const [standard, original] of lines)
    for (const length of [standard.length, 120, 100, 80]) {
      if (length > standard.length || length < 8) continue;
      const shown = standard.slice(0, length);
      if (detail.includes(shown)) return detail.replace(shown, () => original.slice(0, length));
    }
  return detail;
}
