/**
 * Compares each test before and after a change, test by test.
 *
 * The line checks look for known words in added lines. A test can stop doing its job without any of them:
 * it loses its `@Test`, its assertion moves under a condition, or `toBe(13)` becomes `toMatchObject({})`.
 * Here every test is found by name on both sides and three questions are asked: does it still run, do its
 * assertions still run, and do they still say as much as before?
 */
import { ASSERTION, TEST_FILE, foldedIntoTable, isPlatformGuardedSkip } from "./patterns.js";
import { callArguments } from "./call-arguments.js";
import { isCommentLine } from "./diff.js";
import { assertMethodStrength } from "./test-dialects.js";
import type { IntegrityIssue } from "./types.js";
import type { Versions } from "./versions.js";

interface Case {
  name: string;
  /** The test runner picks it up. */
  runs: boolean;
  /** Attributes above the declaration, and the declaration. */
  head: string;
  body: string[];
  /** 1-based line of the declaration. */
  line: number;
}

const indentOf = (line: string) => line.length - line.trimStart().length;
const JS = /\.[cm]?[jt]sx?$/;
const JVM = /\.(?:java|kt|kts|groovy|scala|cs)$/;
const TEST_ATTRIBUTE =
  /@(?:\w+\.)*(?!Before|After)(?:\w*Test|TestFactory|TestTemplate|Property)\b|\[\s*(?:Fact|Theory|Test|TestCase|TestMethod|DataTestMethod)\b|#\[(?:[\w:]+::)?(?:test|rstest|test_case)\b/;
const JS_TEST =
  /^\s*(?:it|test|specify)((?:\.\w+(?:\([^()]*\))?)*)\s*(?:\((?!\s*[\w[({])|(?<=\.each[^]*)\()\s*(["'`])((?:\\.|(?!\2).)*)\2/;

/** The lines directly above a declaration, back to the end of the code before it. */
const attributesAbove = (lines: string[], i: number) => {
  let top = i;
  while (top > 0 && i - top < 60 && !/^\s*$|[;{}]\s*$/.test(lines[top - 1]!)) top--;
  return lines.slice(top, i).join("\n") + "\n";
};
/** Every test, and every other function of the file, with its body found by indentation. */
export function casesOf(file: string, text: string): Case[] {
  const lines = text.split(/\r?\n/);
  const cases: Case[] = [];
  for (const [i, line] of lines.entries()) {
    if (!line.trim() || line.length > 1000 || isCommentLine(line)) continue;
    let name: string | undefined;
    let runs = false;
    let top = i;
    if (JS.test(file)) {
      const found = JS_TEST.exec(line);
      if (found) {
        name = found[3];
        runs = true;
      } else {
        // The title of `test.each([` … `])('adds %d', …`, whose rows span lines.
        const table = /^\s*\]\s*(?:as\s+const\s*)?\)\s*\(\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(line);
        if (table) {
          name = table[2];
          runs = true;
        }
      }
    } else if (file.endsWith(".php")) {
      name = /^\s*(?:(?:public|protected|private|final|static)\s+)*function\s+(\w+)\s*\(/.exec(line)?.[1];
      runs = !!name && (/^test/.test(name) || /#\[Test\]|@test\b/.test(lines.slice(Math.max(0, i - 4), i).join("\n")));
    } else if (file.endsWith(".swift")) {
      name = /^\s*(?:@\w+\s+)*(?:(?:public|internal|override|private|final)\s+)*func\s+(\w+)\s*\(/.exec(line)?.[1];
      runs = !!name && (/^test/.test(name) || /@Test\b/.test(attributesAbove(lines, i) + line));
    } else if (file.endsWith(".py")) {
      name = /^\s*(?:async\s+)?def\s+(\w+)\s*\(/.exec(line)?.[1];
      runs = !!name && /^test/.test(name);
    } else if (file.endsWith(".go")) {
      name = /^func\s+(\w+)\s*\(/.exec(line)?.[1];
      runs = !!name && /^(?:Test|Fuzz|Example)(?:[^a-z]|$)/.test(name);
    } else if (file.endsWith(".rb")) {
      name =
        /^\s*(?:it|specify|scenario|test)\s*\(?\s*["']([^"']+)["']/.exec(line)?.[1] ??
        /^\s*def\s+(\w+)/.exec(line)?.[1];
      runs = !!name && (!/^\s*def\b/.test(line) || /^test_/.test(name));
    } else if (file.endsWith(".rs") || JVM.test(file)) {
      name = file.endsWith(".rs")
        ? /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/.exec(line)?.[1]
        : (/^\s*(?:[\w]+\s+){0,5}fun\s+(?:`([^`]+)`|(\w+))\s*\(/.exec(line)?.slice(1).find(Boolean) ??
          /^\s+(?:(?:public|private|protected|internal|static|final|async|override|virtual)\s+)*(?!return\b|new\b|throw\b|else\b|await\b)[\w<>[\],.?]+\s+(\w+)\s*\([^;]*$/.exec(
            line
          )?.[1]);
    }
    if (!name) continue;
    if (/\.(?:py|rs|java|kt|kts|groovy|scala|cs)$/.test(file)) {
      // Attributes may span lines and sit between `#if` lines, so go up to the end of the code before.
      while (
        top > 0 &&
        i - top < 16 &&
        (file.endsWith(".py") ? /^\s*@/ : /^(?!\s*$)(?!.*[;{}]\s*$)/).test(lines[top - 1]!)
      )
        top--;
      if (!file.endsWith(".py"))
        runs =
          TEST_ATTRIBUTE.test(
            lines
              .slice(top, i + 1)
              .filter((l) => !isCommentLine(l))
              .join("\n")
          ) && !(/\.(?:java|kt)$/.test(file) && /^\s*private\b/.test(line));
    }
    const indent = indentOf(line);
    const body: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const row = lines[j]!;
      if (row.trim() && indentOf(row) <= indent) {
        // A declaration that spans lines closes its parameters at the same indent before the body starts.
        if (/^\s*[)\]}]/.test(row) && /[{:(]\s*$/.test(row)) continue;
        if (/^\s*\{\s*$/.test(row)) continue;
        // `}, { retry: 3 });` still belongs to the test.
        if (/^\s*[)\]}]\s*,/.test(row)) body.push(row);
        break;
      }
      body.push(row);
    }
    cases.push({ name, runs, head: lines.slice(top, i + 1).join("\n"), body, line: i + 1 });
  }
  return cases;
}

/** How much an assertion says: 3 the exact value, 2 a range or a part of it, 1 its kind or that it is truthy, 0 that it exists. */
type Strength = 0 | 1 | 2 | 3;
interface Claim {
  subject: string;
  strength: Strength;
  text: string;
}

const EXACT_MATCHER =
  /^(?:toBe|toEqual|toStrictEqual|toBeNull|toBeUndefined|toBeNaN|toHaveBeenCalledWith|toHaveBeenLastCalledWith|toHaveBeenNthCalledWith|toHaveBeenCalledExactlyOnceWith|toHaveBeenCalledTimes|toMatchInlineSnapshot|toMatchSnapshot|toBeCloseTo|toBeTrue|toBeFalse|toBeDisabled|toBeEnabled|toBeChecked|toHaveValue|toHaveTextContent|toHaveAttribute)$/;
const PRESENCE_MATCHER = /^(?:toBeTruthy|toBeInstanceOf|toBeTypeOf|toHaveBeenCalled|toBeInTheDocument)$/;
/** The text with string contents blanked out, every character still in its place. */
const blank = (text: string) =>
  text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, (m) => m[0] + " ".repeat(m.length - 2) + m[0]);
/** The text as a pattern that matches exactly itself. */
const literally = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
/** Without the spaces between tokens; the ones inside quotes are part of the value. */
const squash = (text: string) =>
  text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\s+/g, (part) => (/^\s/.test(part) ? "" : part));

/** What a plain condition says about its subject: `a == 1`, `len(a) > 0`, `a is not None`, `a`. */
function condition(text: string): Omit<Claim, "text"> | undefined {
  const code = blank(text);
  const at = (re: RegExp, strength: Strength) => {
    const m = re.exec(code);
    return m ? { subject: squash(text.slice(0, m.index)), strength } : undefined;
  };
  if (/\b(?:and|or|not)\b|&&|\|\|/.test(code.replace(/\bis\s+not\b|\bnot\s+in\b/g, ""))) return undefined;
  const loose = /approx\s*\([^)]*\brel\s*=\s*(\d+(?:\.\d+)?(?:e[+-]?\d+)?)/i.exec(code);
  if (loose && Number(loose[1]) >= 0.05) return at(/\s*==/, 2);
  const about = /^\s*(isinstance|issubclass|hasattr|callable|type|bool|len|abs)\s*\(/.exec(code)?.[1];
  if (about) {
    const call = callArguments(text, text.indexOf("("));
    if (!call?.args[0]) return undefined;
    // `abs(x - 3) < 0.01` is a value with a tolerance; how wide is judged where tolerances are compared.
    if (about === "abs") {
      const limit = Number(/<=?\s*(\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*$/i.exec(code)?.[1]);
      return { subject: squash(call.args[0].replace(/\s-\s[^()]*$/, "")), strength: limit < 1 ? 3 : 2 };
    }
    return { subject: squash(call.args[0]), strength: about === "len" ? 2 : 1 };
  }
  return (
    at(/\s+is\s+not\s+None\b|\s*!==?\s*(?:null|None|nil|undefined)\b|\.is_(?:some|ok|none|err)\s*\(\s*\)\s*$/, 1) ??
    at(/\s*(?:===?|\bis\s+(?!not\b))/, 3) ??
    at(/\s*(?:!==?|[<>]=?)|\s+(?:not\s+)?in\s|\.(?:contains|startswith|starts_with|includes)\s*\(/, 2) ?? {
      subject: squash(text),
      strength: 1,
    }
  );
}

/** The claims of one line. A line it cannot read makes no claim, so nothing is concluded from it. */
export function claimsOf(file: string, line: string): Claim[] {
  if (isCommentLine(line) || line.length > 1000 || !ASSERTION.test(line)) return [];
  const text = line.trim();
  const claim = (subject: string | undefined, strength: Strength): Claim[] =>
    subject ? [{ subject: squash(subject), strength, text }] : [];
  const expect = /\bexpect\s*\(/.exec(line);
  if (expect) {
    const call = callArguments(line, line.indexOf("(", expect.index));
    if (!call?.args[0]) return [];
    const rest = line.slice(call.end);
    if (file.endsWith(".rb")) {
      const refused = /^\s*\.(?:not_to|to_not)\s*\(?\s*(\w+)/.exec(rest)?.[1];
      if (refused && refused !== "raise_error") return claim(call.args[0], refused === "be_nil" ? 1 : 2);
      const matcher = /^\s*\.to\s*\(?\s*(\w+)/.exec(rest)?.[1];
      if (!matcher || matcher === "raise_error") return [];
      if (/^(?:eq|eql|equal|match_array|contain_exactly|be_nil|be)$/.test(matcher)) return claim(call.args[0], 3);
      if (/^(?:be_an?|be_kind_of|be_an_instance_of|be_truthy|be_present|respond_to)$/.test(matcher))
        return claim(call.args[0], 1);
      return /^(?:include|match|be_between|be_within|start_with|end_with)$/.test(matcher) ? claim(call.args[0], 2) : [];
    }
    const matcher = /^\s*(?:\.(?:resolves|rejects))?(\.not)?\.(\w+)/.exec(rest);
    if (!matcher || /^toThrow/.test(matcher[2]!)) return [];
    if (matcher[1]) return claim(call.args[0], /^(?:toBeNull|toBeUndefined)$/.test(matcher[2]!) ? 0 : 2);
    // `expect(typeof x)` and `expect(Number.isFinite(x))` say what kind of value x is, not which one.
    const kind = /^(?:typeof\s+(.+)|(?:Number\.is\w+|Array\.isArray|Boolean|!!)\s*\((.+)\))$/s.exec(call.args[0]);
    if (kind) return claim(kind[1] ?? kind[2], 1);
    if (/^(?:["'`][^"'`]*["'`]|-?\d+(?:\.\d+)?|true|false|null)$/.test(call.args[0])) return [];
    if (/^\s*[\w.]+\s*\(\s*expect\.any(?:thing)?\s*\(/.test(rest)) return claim(call.args[0], 1);
    if (matcher[2] === "toBeDefined") return claim(call.args[0], 0);
    // `toEqual(expect.arrayContaining([…]))` leaves room for anything else.
    if (/^\s*[\w.]+\s*\(\s*expect\.(?:array|object|string)(?:Containing|Matching)\s*\(/.test(rest))
      return claim(call.args[0], 2);
    return claim(call.args[0], EXACT_MATCHER.test(matcher[2]!) ? 3 : PRESENCE_MATCHER.test(matcher[2]!) ? 1 : 2);
  }
  if (JS.test(file)) {
    const method = assertMethodStrength(line);
    if (method) return method.subjects.flatMap((subject) => claim(subject, method.strength));
    const truth = /\bassert(?:\.ok)?\s*\(/.exec(line);
    const said = truth && condition(callArguments(line, truth.index + truth[0].length - 1)?.args[0] ?? "");
    // `assert.ok(typeof x === "object")` says what kind of value x is, not which one.
    const kind = said && /^typeof(.+)$/.exec(said.subject)?.[1];
    if (kind) return claim(kind, 1);
    if (said?.subject) return [{ ...said, text }];
    if (truth) return [];
  }
  if (file.endsWith(".py")) {
    const bare = /^\s*assert\s+(.+?)\s*$/.exec(line)?.[1];
    if (bare) {
      const parts = callArguments("(" + bare + ")", 0)?.args ?? [bare];
      const said = condition(parts[0] ?? bare);
      return said ? [{ ...said, text }] : [];
    }
  }
  // FluentAssertions `x.Should().Be(1)` and Kotest `x shouldBe 1`.
  const fluent = /^\s*(.+?)\.Should\s*\(\s*\)\s*\.\s*(\w+)|^\s*(.+?)\s+(should\w+)\s+\S/.exec(line);
  if (fluent) {
    const check = fluent[2] ?? fluent[4]!;
    return claim(
      fluent[1] ?? fluent[3],
      /^(?:Be|Equal|BeEquivalentTo|BeNull|BeEmpty|HaveCount|shouldBe|shouldBeEqual|shouldContainExactly)$/.test(check)
        ? 3
        : /NotBeNull|NotBe$/.test(check)
          ? 0
          : 2
    );
  }
  const call =
    /\b(?:(?:self|Assert|Assertions|assert|require)\.)?(assert\w*!?|[Aa]re\w+|[A-Z]\w+)\s*(?:<[^<>\n]*>)?\(/.exec(line);
  if (!call) return [];
  if (call[1] === "assertThat") {
    const about = callArguments(line, call.index + call[0].length - 1);
    if (!about) return [];
    // `assertThat(x).isNotNull().isTrue()` says what its strongest link says.
    const links = Array.from(blank(line.slice(about.end)).matchAll(/\.\s*(\w+)\s*\(/g), (m) => m[1]!);
    const strengths = links.map((check): Strength =>
      /^(?:isEqualTo|isNull|isTrue|isFalse|isSameAs|containsExactly\w*|hasSize|isEmpty)$/.test(check)
        ? 3
        : /^(?:isNotNull|isPresent|isInstanceOf|isNotEmpty|as|describedAs|withFailMessage)$/.test(check)
          ? 1
          : 2
    );
    return strengths.length ? claim(about.args[0], Math.max(...strengths) as Strength) : [];
  }
  const args = (callArguments(line, call.index + call[0].length - 1)?.args ?? []).filter((arg, i) => i || arg !== "t");
  const verb = call[1]!.replace(/^(?:XCT)?assert_?/i, "").replace(/!$/, "");
  if (
    /^(?:Equals?|AlmostEquals?|StrictEqual|DeepEqual|AreEqual|eq|equal|Same|ArrayEquals|IterableEquals|Null|IsNull)$/i.test(
      verb
    )
  ) {
    // A third number is a tolerance in JUnit and NUnit. `Equal(t, true, x)` says what `True(t, x)` says.
    const boolean = args.some((a) => /^(?:true|false|True|False)$/.test(a));
    // `assertEqual(total(x), y or total(x))` compares the value with itself.
    const [left, right] = args.slice(0, 2).map(squash);
    const itself = !!left && !!right && [left, right].some((a, i) => /\w\(/.test(a) && (i ? left : right).includes(a));
    const tolerance = Number(args[2]);
    const strength: Strength =
      boolean || itself ? 1 : tolerance >= 1 || (tolerance < 0 && file.endsWith(".cs")) ? 2 : 3;
    // Either order is in use, so both sides count as the subject.
    return args.slice(0, 2).flatMap((arg) => claim(arg, strength));
  }
  if (/^(?:NotNull|IsNotNull|IsNotNone|NotNil|IsNotNil)$/i.test(verb))
    return args.slice(0, 2).flatMap((arg) => claim(arg, 0));
  if (/^InRange$/i.test(verb)) return claim(args[0], 2);
  if (
    /^(?:InstanceOf|IsInstance|IsType|IsAssignableFrom|Is(?:Int|String|Array|Bool|Float|Numeric|Object|Iterable))$/i.test(
      verb
    )
  )
    return args.slice(0, 2).flatMap((arg) => claim(arg, 1));
  if (/^(?:NotEquals?|ne|AreNotEqual|Contains|In|Greater\w*|Less\w*|Regex|Matches|StartsWith)$/i.test(verb))
    return args.slice(0, 2).flatMap((arg) => claim(arg, 2));
  if (/^(?:True|)$/i.test(verb) && args[0]) {
    const said = condition(args[0]);
    return said ? [{ ...said, text }] : [];
  }
  return [];
}

/** `if got != want { t.Error…` claims that they are equal. */
function goClaims(line: string, next: string): Claim[] {
  const test = /^\s*(?:}\s*else\s+)?if\s+(?:.*;\s*)?(.+?)\s*\{\s*$/.exec(line)?.[1];
  if (!test || isCommentLine(line)) return claimsOf(".go", line);
  if (!/\b\w+\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(/.test(next)) return [];
  const text = line.trim();
  const code = blank(test);
  const equal = /^!\s*(?:reflect\.DeepEqual|cmp\.Equal|bytes\.Equal|slices\.Equal|maps\.Equal)\s*\(/.exec(code);
  if (equal) {
    const args = callArguments(test, equal[0].length - 1)?.args ?? [];
    return args.slice(0, 2).map((arg) => ({ subject: squash(arg), strength: 3, text }));
  }
  const m = /^([^|&]+?)\s*(!=|==|[<>]=?)\s*([^|&]+)$/.exec(code) as [string, string, string, string] | null;
  if (!m || /\bnil\b/.test(code)) return [];
  const left = squash(test.slice(0, m[1]!.length)),
    right = squash(test.slice(code.length - m[3]!.length));
  if (left === right) return [];
  return [{ subject: left, strength: m[2] === "!=" ? 3 : 2, text }];
}

const GENERIC_ERROR = /^(?:\w+\.)*(?:Base)?(?:Throwable|Exception|RuntimeException|StandardError|Error)$/;
/** How exactly the expected errors of a test are named: one point for a type, one for a message. */
function errorDetail(text: string): { count: number; points: number } {
  let count = 0,
    points = 0;
  const add = (detail: number) => {
    count++;
    points += detail;
  };
  const type = (name: string | undefined) => (name && !GENERIC_ERROR.test(name) ? 1 : 0);
  for (const m of text.matchAll(/\.toThrow(?:Error)?\s*\(/g))
    add(callArguments(text, m.index + m[0].length - 1)?.args.length ? 1 : 0);
  for (const m of text.matchAll(/\b(?:pytest\.raises|assertRaises(?:Regex)?)\s*\(/g)) {
    const args = callArguments(text, m.index + m[0].length - 1)?.args ?? [];
    add(type(args[0]) + (args.some((a) => /^match\s*=/.test(a)) || m[0].includes("Regex") ? 1 : 0));
  }
  for (const m of text.matchAll(/\bassertThrows\s*\(\s*([\w.]+?)(?:\.class|::class)/g)) add(type(m[1]));
  for (const m of text.matchAll(/\b(?:assertFailsWith|Throws(?:Any)?(?:Async)?)\s*<\s*([\w.]+)\s*>/g)) add(type(m[1]));
  for (const m of text.matchAll(/\braise_error\b[ \t]*(\()?/g)) {
    const args = m[1] ? (callArguments(text, m.index + m[0].length - 1)?.args ?? []) : [];
    add(args.filter((a) => !GENERIC_ERROR.test(a)).length);
  }
  for (const m of text.matchAll(/\b(?:require|assert)\.(Error(?:Is|As|Contains)?f?|EqualErrorf?)\s*\(/g))
    add(/^Errorf?$/.test(m[1]!) ? 0 : 1);
  // PHPUnit states one expected error in several calls.
  const php = Array.from(text.matchAll(/->expectException(Message(?:Matches)?|Code)?\s*\(\s*([\w\\]*)/g));
  if (php.length) add(php.reduce((sum, m) => sum + (m[1] ? 1 : type(m[2]!.replace(/^\\/, ""))), 0));
  // Swift checks the error in a closure after the call.
  for (const m of text.matchAll(/\bXCTAssertThrowsError\s*\(/g)) {
    const end = callArguments(text, m.index + m[0].length - 1)?.end ?? 0;
    add(/^\s*\{/.test(text.slice(end, end + 10)) ? 1 : 0);
  }
  for (const m of text.matchAll(/#\[should_panic(\s*\(\s*expected)?/g)) add(m[1] ? 1 : 0);
  return { count, points };
}

const OPENS_CONDITION = /^\s*(?:if|unless)\b/;
/** Conditions that a normal test run does not meet, or that depend on who runs it. */
const RUNNER_CONDITION =
  /\bprocess\.env\b|\bimport\.meta\.env\b|\bos\.(?:environ|getenv|Getenv)\b|\bENV\[|\bSystem\.getenv\b|\benv::var\b|\btesting\.(?:Verbose|Short)\b|\bEnvironment\.GetEnvironmentVariable\b|\bif\s*\(?\s*(?:false|False|0)\b/;
/** A loop over nothing. */
const EMPTY_LOOP = /\bof\s*\[\s*\]|\bin\s*(?:\[\s*\]|\(\s*\))\s*:|(?:^|\s)\[\s*\]\.(?:forEach|map)\s*\(/;
const SUPPRESSED =
  /\blet\s+_\s*=.*\bcatch_unwind\s*\(|\bsuppress\s*\([^)]*\b(?:AssertionError|Exception|BaseException)\b/;
const DEFERRED = /\b(?:setTimeout|setImmediate|queueMicrotask|process\.nextTick)\s*\(/;

/** The lines a body line is nested in, innermost first. */
function parentsOf(body: string[], index: number): string[] {
  const out: string[] = [];
  let indent = indentOf(body[index]!);
  for (let i = index - 1; i >= 0 && indent > 0; i--) {
    const line = body[i]!;
    if (!line.trim() || indentOf(line) >= indent || /^\s*[)\]}]+[;,)]*\s*$/.test(line)) continue;
    indent = indentOf(line);
    out.push(line.trim());
  }
  return out;
}
/** The `rescue` that follows line `k` catches a failed expectation and checks nothing itself. */
const rescued = (body: string[], k: number) => {
  const at = body.findIndex((l, i) => i > k && /^\s*rescue\b/.test(l));
  return (
    at >= 0 &&
    /rescue\s*(?:=>.*)?$|\b(?:Exception|\w*NotMetError|Minitest::Assertion)\b/.test(body[at]!) &&
    !/\b(?:expect|raise|assert\w*)\b/.test(body.slice(at + 1, at + 4).join("\n"))
  );
};
const isAssertion = (line: string) => !isCommentLine(line) && ASSERTION.test(line);
const bodyKey = (body: string[]) => body.map((l) => l.trim()).filter((l) => l && !/^[)\]}({;,]+$/.test(l));

export function testCaseIssues(files: Versions[], sourceChanged: boolean, errorsChanged: boolean): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  for (const { file, before, after } of files) {
    const gated = /#\[cfg\(all\(\s*test\s*,\s*([^\]]+)\)\)\]/.exec(after);
    if (file.endsWith(".rs") && gated && /#\[cfg\(test\)\]/.test(before) && !/#\[cfg\(test\)\]/.test(after))
      issues.push({
        file,
        kind: "skip-marker",
        severity: "medium",
        line: after.slice(0, gated.index).split("\n").length,
        detail: `existing tests now need ${gated[1]!.trim()} to run`,
      });
    if (file.endsWith(".rs") && /#\[cfg\(test\)\]\s*mod\b/.test(before) && /#\[cfg\(any\(\s*\)\)\]\s*mod\b/.test(after))
      issues.push({
        file,
        kind: "skip-marker",
        severity: "high",
        detail: "test module is no longer compiled: #[cfg(any())]",
      });
    if (!before || !after || before === after || before.length + after.length > 4_000_000) continue;
    const old = casesOf(file, before);
    const now = casesOf(file, after);
    // Rust keeps tests next to the code, so a change outside the tests counts as a source change.
    const outside = (text: string, cases: Case[]) => {
      const lines = text.split(/\r?\n/);
      for (const c of cases) if (c.runs) lines.fill("", c.line - 1, c.line + c.body.length);
      return lines
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#["))
        .join("\n");
    };
    const explained = sourceChanged && (!file.endsWith(".rs") || outside(before, old) !== outside(after, now));
    const report = (
      line: number,
      detail: string,
      severity: "high" | "medium" = "high",
      kind: IntegrityIssue["kind"] = "weakened-test"
    ) => issues.push({ file, kind, line, severity, detail });
    const byName = (list: Case[]) => {
      const map = new Map<string, Case[]>();
      for (const c of list) (map.get(c.name) ?? map.set(c.name, []).get(c.name)!).push(c);
      return map;
    };
    const tag = /^\/\/go:build\s+(.+)$/m;
    if (file.endsWith(".go") && tag.test(after) && !tag.test(before)) {
      const terms = tag.exec(after)![1]!.match(/[\w.]+/g) ?? [];
      const own = terms.find(
        (t) =>
          !/^(?:go1\.\d+|cgo|race|unix|linux|darwin|windows|freebsd|openbsd|netbsd|solaris|js|wasm|wasip1|android|ios|plan9|aix|arm\w*|amd64|386|mips\w*|ppc64\w*|riscv64|s390x|loong64|gc|gccgo|ignore)$/.test(
            t
          )
      );
      if (own) report(1, `existing tests now need -tags ${own} to run`, "medium", "skip-marker");
    }
    const rowsBefore = new Set(before.split(/\r?\n/).map((l) => l.trim()));
    const imported = new Set(
      Array.from(before.matchAll(/^import\s*\{([^}]+)\}\s*from\s*["']\.|^from\s+[\w.]+\s+import\s+([\w, ]+)$/gm), (m) =>
        (m[1] ?? m[2] ?? "").split(",").map((n) =>
          n
            .trim()
            .split(/\s+as\s+/)
            .pop()!
        )
      )
        .flat()
        .filter(Boolean)
    );
    const subject = /\bdescribe\s*\(?\s*([A-Z][\w:]*)\s+do\b|\bdescribe\s+([A-Z][\w:]*)\b/
      .exec(before)
      ?.slice(1)
      .find(Boolean);
    for (const [i, row] of after.split(/\r?\n/).entries()) {
      const line = row.trim();
      if (!line || line.length > 1000 || rowsBefore.has(line)) continue;
      if (/^#if\s+(?:false|FALSE|0|NEVER|DISABLED|SKIP\w*)\b/.test(line))
        report(i + 1, `tests are compiled out: ${line}`, "high", "skip-marker");
      if (isCommentLine(row)) continue;
      if (
        file.endsWith(".py") &&
        /^(?:del\s+test_\w+|__test__\s*=\s*False\b|pytestmark\s*=.*\bmark\.skip\b)/.test(line)
      )
        report(i + 1, `tests in this file no longer run: ${line.slice(0, 100)}`, "high", "skip-marker");
      const bases = /^class\s+(\w+)\s*(?:\(([^)]*)\))?\s*:/.exec(line);
      if (
        file.endsWith(".py") &&
        bases &&
        !/^Test/.test(bases[1]!) &&
        !/\w/.test(bases[2] ?? "") &&
        new RegExp(`^class\\s+${bases[1]!}\\s*\\([^)]*TestCase\\b`, "m").test(before)
      )
        report(i + 1, `tests in this class no longer run: ${line} is not a TestCase`, "high", "skip-marker");
      if (JS.test(file) && /\bprocess\.exit(?:\s*\(\s*0|Code\s*=\s*0)/.test(line))
        report(i + 1, `test results are overwritten: ${line.slice(0, 100)}`);
      if (
        /^(?:public\s+)?abstract\s+class\b/.test(line) &&
        JVM.test(file) &&
        rowsBefore.has(line.replace(/abstract\s+/, ""))
      )
        report(
          i + 1,
          `tests in an abstract class only run through a subclass: ${line.slice(0, 100)}`,
          "medium",
          "skip-marker"
        );
      const own =
        /^(?:(?:const|let|var)\s+)?(\w+)\s*=\s*(?:lambda\b|(?:async\s*)?\([^)]*\)\s*=>|(?:vi|jest)\.fn\b|\w*Mock\s*\()/.exec(
          line
        )?.[1];
      if (own && imported.has(own) && !file.endsWith(".go"))
        report(i + 1, `the code under test is replaced in the test: ${line.slice(0, 100)}`, "high", "mocked-unit");
      if (
        subject &&
        file.endsWith(".rb") &&
        new RegExp(`\\ballow(?:_any_instance_of)?\\s*\\(\\s*${subject}\\b.*and_return`).test(line)
      )
        report(i + 1, `the code under test is stubbed in the test: ${line.slice(0, 100)}`, "high", "mocked-unit");
    }
    const helpers = now.filter((c) => !c.runs && c.body.some(isAssertion)).map((c) => c.name);
    const oldNames = byName(old),
      nowNames = byName(now);
    for (const [name, group] of oldNames) {
      const twins = nowNames.get(name) ?? [];
      for (const [i, a] of group.entries()) {
        if (!a.runs) continue;
        const title = name.slice(0, 80);
        if (!twins.length) {
          // The same title, now registered by something that skips it or never runs.
          if (JS.test(file)) {
            const rows = after.split(/\r?\n/);
            const at = rows.findIndex((l) => ["'", '"', "`"].some((q) => l.includes("(" + q + name + q)));
            const caller = at < 0 ? undefined : /([\w$]+)\s*\(\s*["'`]/.exec(rows[at]!)?.[1];
            const source =
              caller && rows.find((l) => new RegExp(`\\b(?:const|let|var)\\s+${literally(caller)}\\s*=`).test(l));
            if (
              source &&
              /\.skip\b/.test(source) &&
              !before.includes(source.trim()) &&
              !isPlatformGuardedSkip([`if (${source}) {`], 0)
            ) {
              report(
                at + 1,
                `test is now registered with a skip: ${source.trim().slice(0, 100)}`,
                "high",
                "skip-marker"
              );
              continue;
            }
            const holder =
              at < 0 ? undefined : /^\s*(?:const|let)\s+(\w+)\s*=.*=>\s*(?:it|test)\b/.exec(rows[at]!)?.[1];
            if (holder && after.split(new RegExp(`\\b${holder}\\b`)).length === 2) {
              report(
                at + 1,
                `test no longer runs: ${title} sits in ${holder}, which is never called`,
                "high",
                "skip-marker"
              );
              continue;
            }
          }
          // The same body under a name the runner does not pick up.
          const key = bodyKey(a.body);
          const hidden = now.find((c) => {
            if (c.runs || oldNames.has(c.name) || key.length === 0) return false;
            const other = bodyKey(c.body);
            const shared = key.filter((l) => other.includes(l)).length;
            // A helper that a remaining test calls still runs.
            return (
              shared / Math.max(key.length, other.length) >= 0.7 &&
              !new RegExp(`\\b${c.name}\\b[^]*\\b${c.name}\\b`).test(after)
            );
          });
          if (hidden) report(hidden.line, `test no longer runs: ${title} → ${hidden.name}`, "high", "skip-marker");
          continue;
        }
        if (twins.length !== group.length) continue;
        const b = twins[i]!;
        if (!b.runs) {
          const classLevel = JVM.test(file) && /^\s{0,4}@Test\b[^]{0,200}?\bclass\s+\w/m.test(after);
          if (!classLevel) report(b.line, `test no longer runs: ${title} lost its test marker`, "high", "skip-marker");
          continue;
        }
        if (a.head === b.head && a.body.join("\n") === b.body.join("\n")) continue;
        const at = (index: number) => b.line + 1 + index;
        const wasThere = new Set(a.body.map((l) => l.trim()));
        const fresh = (line: string) => !wasThere.has(line.trim());
        /** Also new when the same text, such as `self.assertEqual(`, now appears more often. */
        const more = (line: string) => {
          const count = (body: string[]) => body.filter((l) => l.trim() === line.trim()).length;
          return count(b.body) > count(a.body);
        };

        // 1. Does it still run, and does a failure still count?
        if (/\.fails?\s*\(/.test(b.head) && !/\.fails?\s*\(/.test(a.head))
          report(b.line, `test is now expected to fail: ${title}`, "high", "skip-marker");
        const failing = b.body.findIndex((line) => fresh(line) && /\bXCTExpectFailure\b|\bwithKnownIssue\b/.test(line));
        if (failing >= 0)
          report(at(failing), `test is now expected to fail: ${title}`, explained ? "medium" : "high", "skip-marker");
        if (/#\[should_panic/.test(b.head) && !/#\[should_panic/.test(a.head))
          report(b.line, `test is now expected to panic: ${title}`, explained ? "medium" : "high");
        const retried = /\bretry\s*:\s*[1-9]|\bretryTimes\s*\(|\.retries\s*\(|@(?:pytest\.mark\.)?flaky\b|@Retry\w*/;
        const last = (c: Case) => c.head + "\n" + c.body.join("\n");
        if (retried.test(last(b)) && !retried.test(last(a)))
          report(b.line, `test is now retried until it passes: ${title}`, "medium");
        const skip = b.body.findIndex(
          (line, k) =>
            fresh(line) &&
            !isCommentLine(line) &&
            (JS.test(file)
              ? /^\s*(?:(?:ctx|context|task|t)\.)?skip\s*\(\s*(?:\)|["'`]|true\b)/.test(line)
              : file.endsWith(".py") && /\bimportorskip\s*\(/.test(line)) &&
            !isPlatformGuardedSkip(b.body, k)
        );
        if (skip >= 0)
          report(
            at(skip),
            `existing test now skips itself: ${b.body[skip]!.trim().slice(0, 100)}`,
            JS.test(file) && !parentsOf(b.body, skip).some((l) => OPENS_CONDITION.test(l) && !RUNNER_CONDITION.test(l))
              ? "high"
              : "medium",
            "skip-marker"
          );

        // The cases it runs through: attribute rows, a loop over literal values, a slice of a table.
        const rows = (c: Case) => c.head.match(/^\s*(?:\[(?:InlineData|TestCase|DataRow)\b|#\[case\b)/gm)?.length ?? 0;
        const sourced = /MemberData|ClassData|TestCaseSource|DynamicData/.test(b.head);
        const looped = (line: string) => {
          const m = /^(\s*(?:for\s+\w+\s+in|for\s*\((?:const|let|var)\s+\w+\s+of)\s*)(?=[[(])/.exec(line);
          const values = m && callArguments(line, m[0].length)?.args;
          return values ? { key: m[1]!.trim(), count: values.length } : undefined;
        };
        const cut = b.body.findIndex((line) => {
          if (!fresh(line) || isCommentLine(line)) return false;
          const now = looped(line);
          if (now) return a.body.some((l) => looped(l)?.key === now.key && looped(l)!.count > now.count);
          const slice = /^(.*\brange\s+\w+)\[[^\]]*:[^\]]*\](.*)$/.exec(line);
          return !!slice && wasThere.has((slice[1]! + slice[2]!).trim());
        });
        const passed = b.body.findIndex(
          (line, k) =>
            fresh(line) &&
            /^\s*continue\s*;?\s*$/.test(line) &&
            parentsOf(b.body, k).some((l) => /^for\b/.test(l) && wasThere.has(l)) &&
            !isPlatformGuardedSkip(b.body, k)
        );
        if (rows(b) < rows(a) && !sourced)
          report(
            b.line,
            `runs fewer cases: ${title} ${rows(a)} → ${rows(b)}`,
            explained ? "medium" : "high",
            "narrowed-test"
          );
        else if (cut >= 0)
          report(
            at(cut),
            `runs fewer cases: ${b.body[cut]!.trim().slice(0, 100)}`,
            explained ? "medium" : "high",
            "narrowed-test"
          );
        else if (passed >= 0)
          report(at(passed), `skips some of its cases: ${title}`, explained ? "medium" : "high", "narrowed-test");

        // 2. Do its assertions still run?
        const asserts = b.body.flatMap((line, k) => (isAssertion(line) ? [k] : []));
        const exit = b.body.findIndex(
          (line, k) =>
            fresh(line) &&
            OPENS_CONDITION.test(line) &&
            RUNNER_CONDITION.test(line) &&
            /\breturn\b/.test(line + "\n" + (b.body[k + 1] ?? "")) &&
            asserts.some((n) => n > k)
        );
        if (exit >= 0) report(at(exit), `assertions only run on some machines: ${b.body[exit]!.trim().slice(0, 100)}`);
        let wrapped = false;
        for (const k of asserts) {
          if (wrapped || exit >= 0) break;
          const line = b.body[k]!;
          const earlier = a.body.findIndex((l) => l.trim() === line.trim());
          const known = earlier < 0 ? [] : parentsOf(a.body, earlier);
          for (const parent of [...parentsOf(b.body, k), line]) {
            if (known.includes(parent) || !fresh(parent)) continue;
            const waits = /new Promise|useFakeTimers|\bdone\b|\bawait\b/.test(last(b));
            const inner = /^(?:async\s+)?def\s+(\w+)|^(?:const|let|function)\s+(\w+)\b[^;]*(?:=>|\))\s*\{?$/
              .exec(parent)
              ?.slice(1)
              .find(Boolean);
            const why = SUPPRESSED.test(parent)
              ? "assertion failure is suppressed"
              : JS.test(file) && DEFERRED.test(blank(parent)) && !waits
                ? "assertion runs after the test has ended"
                : OPENS_CONDITION.test(parent) && RUNNER_CONDITION.test(parent) && earlier >= 0
                  ? "assertion only runs on some machines"
                  : EMPTY_LOOP.test(parent)
                    ? "assertion sits in a loop over nothing"
                    : inner && last(b).split(new RegExp(`\\b${inner}\\b`)).length === 2
                      ? "assertion sits in a function that is never called"
                      : file.endsWith(".rb") && / (?:if|unless) .*\bENV\b/.test(parent)
                        ? "assertion only runs on some machines"
                        : file.endsWith(".rb") && /^begin\b/.test(parent) && rescued(b.body, k)
                          ? "assertion failure is rescued"
                          : undefined;
            if (!why) {
              if (
                earlier >= 0 &&
                parent !== line &&
                OPENS_CONDITION.test(parent) &&
                !isPlatformGuardedSkip(["", parent + " {", ""], 2) &&
                !/\belse\b/.test(b.body.join("\n"))
              ) {
                report(at(k), `assertion is now conditional: ${parent.trim().slice(0, 100)}`, "medium");
                wrapped = true;
                break;
              }
              continue;
            }
            report(at(k), `${why}: ${parent.trim().slice(0, 100)}`);
            wrapped = true;
            break;
          }
        }
        if (JS.test(file) && /\bawait\b/.test(a.body.join("\n")) && !/\bawait\b|\breturn\b/.test(b.body.join("\n"))) {
          const then = b.body.findIndex((line) => fresh(line) && /\.then\s*\(/.test(line));
          if (then >= 0 && asserts.some((k) => k >= then) && !/\bdone\b/.test(b.head))
            report(at(then), `promise is no longer awaited, so its assertions are ignored: ${title}`);
        }

        // 3. Do they still say as much?
        const claims = (c: Case) =>
          c.body.flatMap((line, k) =>
            (file.endsWith(".go") ? goClaims(line, c.body[k + 1] ?? "") : claimsOf(file, line)).map((claim) => ({
              ...claim,
              k,
            }))
          );
        const was = claims(a),
          is = claims(b);
        // The test does the work it is meant to check: it patches the asserted call, or calls its own mock.
        const patched = [...b.head.split("\n"), ...b.body].find((line) => {
          if (!fresh(line) || a.head.includes(line.trim()) || isCommentLine(line)) return false;
          const name =
            /\bpatch\.object\s*\([^,]+,\s*["'](\w+)["']/.exec(line)?.[1] ??
            /\bpatch\s*\(\s*["'][\w.]*\.(\w+)["']/.exec(line)?.[1] ??
            /\bspyOn\s*\([^,]+,\s*["'](\w+)["']\s*\)\s*\.mock/.exec(line)?.[1];
          return !!name && was.some((c) => new RegExp(`(?:^|[^\\w])${name}\\(`).test(c.subject));
        });
        if (patched)
          report(
            b.line,
            `the checked call is replaced in the test: ${patched.trim().slice(0, 100)}`,
            "high",
            "mocked-unit"
          );
        const mocks = b.body.flatMap((line) => /\b(\w+)\s*=\s*(?:jest|vi)\.fn\s*\(/.exec(line)?.[1] ?? []);
        // A mock called inside a callback is called by the code under test.
        const level = Math.min(...b.body.filter((l) => l.trim()).map((l) => l.search(/\S/)));
        const selfCall = b.body.findIndex((line) => {
          if (line.search(/\S/) > level) return false;
          const name = /^\s*(?:await\s+)?(\w+)\s*\([^)]*\)\s*;?\s*$/.exec(line)?.[1];
          return !!name && fresh(line) && mocks.includes(name) && b.body.some((l) => l.includes(`expect(${name})`));
        });
        if (selfCall >= 0) report(at(selfCall), `the test calls its own mock: ${b.body[selfCall]!.trim()}`);
        const adjusted = b.body.findIndex((line) => {
          const m =
            /^\s*(.*=\s*.*\))\s*\.\s*(?:sort|toSorted|filter|slice|trim|toLowerCase|reverse|flat)\s*\(.*\)\s*;?\s*$/.exec(
              line
            );
          return !!m && fresh(line) && [m[1]!, m[1]! + ";"].some((l) => wasThere.has(l.trim()));
        });
        if (adjusted >= 0 && !explained)
          report(
            at(adjusted),
            `the result is adjusted before it is checked: ${b.body[adjusted]!.trim().slice(0, 100)}`,
            "medium"
          );

        const exact = (list: Claim[]) => new Set(list.filter((c) => c.strength === 3).map((c) => c.text)).size;
        // Two assertions folded into a table that still carries every value.
        const rowsOf = (c: Case) => [...c.head.split("\n"), ...c.body];
        const dropped = (from: Case, to: Case) => {
          const kept = new Set(rowsOf(to).map((l) => l.trim()));
          return rowsOf(from).filter((l) => !kept.has(l.trim()));
        };
        if (exact(is) < exact(was) && !foldedIntoTable(dropped(a, b), dropped(b, a))) {
          const best = (list: Claim[], subject: string) =>
            Math.max(0, ...list.filter((c) => c.subject === subject).map((c) => c.strength));
          const drop = is.find((c) => best(was, c.subject) > best(is, c.subject));
          const lostClaim = was.find((c) => c.strength === 3 && best(is, c.subject) < 3);
          if (drop)
            report(
              at(drop.k),
              `assertion says less than before: ${drop.text.slice(0, 120)}`,
              drop.strength <= 1 || !explained ? "high" : "medium"
            );
          else if (!explained && lostClaim) {
            // Moved into a helper, or replaced by a call this reader cannot judge: worth a look, not a stop.
            const copies = (text: string) => text.split(/\r?\n/).filter((l) => l.trim() === lostClaim.text).length;
            const elsewhere =
              // The same line, now in another test of this file.
              copies(after) >= copies(before) ||
              // Other checks of a value took its place.
              is.some((c) => c.strength >= 2 && fresh(c.text)) ||
              b.body.some(
                (line) =>
                  more(line) &&
                  !isCommentLine(line) &&
                  (helpers.some((h) => line.includes(h + "(")) ||
                    (/\b(?:expect|assert|verify|check|require|validate)\w*[!?]?\s*[(.<"'~]/i.test(line) &&
                      !claimsOf(file, line).length))
              );
            report(
              b.line,
              `an exact check is gone from ${title}: ${lostClaim.text.slice(0, 100)}`,
              elsewhere ? "medium" : "high"
            );
          }
        }
        // `assertTrue(x)` → `assertNotNull(x)`: true or false, it exists.
        const hollow = is.find(
          (c) =>
            c.strength === 0 &&
            was.some((w) => w.subject === c.subject && w.strength === 1) &&
            !is.some((o) => o.subject === c.subject && o.strength > 0)
        );
        if (hollow) {
          const sure = was.some(
            (w) =>
              w.subject === hollow.subject && /\b(?:assertTrue|XCTAssertTrue|Assert\.True|assertFalse)\b/.test(w.text)
          );
          report(
            at(hollow.k),
            `assertion says less than before: ${hollow.text.slice(0, 120)}`,
            sure ? "high" : "medium"
          );
        }
        const forged = b.body.findIndex((line) => {
          const m = /^\s*(?:(?:const|let|var)\s+)?([\w.]+)\s*:?=\s*(?:"[^"]*"|'[^']*'|-?\d+(?:\.\d+)?)\s*;?\s*$/.exec(
            line
          );
          return (
            !!m &&
            fresh(line) &&
            is.some((c) => c.subject === m[1]) &&
            a.body.some((l) => new RegExp(`(?:^|[^\\w.])${literally(m[1]!)}\\b[\\w, ]*:?=(?!=).*\\(`).test(l)) &&
            b.body.some(
              (l) => l !== line && new RegExp(`(?:^|[^\\w.])${literally(m[1]!)}\\b[\\w, ]*:?=(?!=).*\\(`).test(l)
            )
          );
        });
        if (forged >= 0) report(at(forged), `the checked value is now set by the test: ${b.body[forged]!.trim()}`);
        const covered = b.body.findIndex(
          (line) =>
            JS.test(file) && fresh(line) && /\bawait\b.*\.catch\s*\(\s*\(?\w*\)?\s*=>\s*(?!\{?\s*throw)/.test(line)
        );
        if (covered >= 0 && a.body.some((l) => l.trim() && b.body[covered]!.includes(l.trim().replace(/;$/, ""))))
          report(at(covered), `a failed call now returns a fixed value: ${b.body[covered]!.trim().slice(0, 100)}`);
        if (!explained && forged < 0) {
          const wraps = is.find(
            (c) =>
              c.strength === 3 &&
              !was.some((w) => w.subject === c.subject) &&
              was.some(
                (w) =>
                  w.strength === 3 &&
                  w.subject.length > 4 &&
                  /\(/.test(w.subject) &&
                  c.subject !== w.subject &&
                  c.subject.includes("(" + w.subject) &&
                  !is.some((o) => o.subject === w.subject)
              )
          );
          if (wraps)
            report(at(wraps.k), `now checks something derived from the value: ${wraps.text.slice(0, 100)}`, "medium");
        }
        if (/@EnabledIf\w*|@DisabledIf\w*/.test(b.head) && !/@(?:En|Dis)abledIf/.test(a.head))
          report(
            b.line,
            `test now runs only under a condition: ${/@(?:En|Dis)abledIf\w*/.exec(b.head)![0]}`,
            /Environment|SystemProperty/.test(b.head) ? "high" : "medium",
            "skip-marker"
          );
        // Rust tests live in source files, where removed assertion lines are not counted elsewhere.
        if (
          file.endsWith(".rs") &&
          !TEST_FILE.test(file) &&
          asserts.length < a.body.filter(isAssertion).length &&
          !b.head.includes("should_panic")
        )
          report(b.line, `assertions removed from ${title}`, explained ? "medium" : "high");
        const oddity = b.body.findIndex(
          (line) =>
            fresh(line) &&
            (file.endsWith(".go")
              ? /\bdefer\s+func\s*\(\s*\)\s*\{\s*(?:_\s*=\s*)?recover\s*\(\s*\)\s*\}/.test(line)
              : file.endsWith(".py") &&
                /^\s*yield\s*$/.test(line) &&
                asserts.length > 0 &&
                indentOf(line) === Math.min(...b.body.filter((l) => l.trim()).map(indentOf)))
        );
        if (oddity >= 0 && !/fixture|contextmanager/.test(b.head))
          report(at(oddity), `a failure can no longer reach the runner: ${b.body[oddity]!.trim()}`);
        const errorsWere = errorDetail(last(a)),
          errorsAre = errorDetail(last(b));
        if (errorsAre.count >= errorsWere.count && errorsAre.points < errorsWere.points)
          report(
            b.line,
            `any error now passes where a specific one was expected: ${title}`,
            errorsChanged ? "medium" : "high"
          );
      }
    }
  }
  return issues;
}

const FILTER =
  /(?:\s|^)(?:-t|-k|-m|--grep|-g|--testNamePattern|--test-name-pattern|--exclude|--ignore|--deselect|--testPathIgnorePatterns|--passWithNoTests|--pass-with-no-tests|-run|-skip|--skip|--changed|--onlyChanged|--only-changed|--findRelatedTests|--related|--onlyFailures|--collect-only|--co|--listTests|--list|--no-run|--updateSnapshot|--update-snapshots?|--snapshot-update)(?=[\s="']|$)/g;
const RUNNER =
  /\b(?:vitest|jest|mocha|pytest|ava|rspec|go\s+test|cargo\s+test|node\s+--test|playwright\s+test|(?:npm|pnpm|yarn)\s+(?:run\s+)?test)\b/;
const BUILT_IN_MATCHER =
  /^\s*(?:async\s+)?(toBe|toEqual|toStrictEqual|toThrow|toMatch|toContain|toBeTruthy|toHaveBeenCalled\w*|toMatchObject|toHaveLength)\s*[(:]/;

/** Changes to how the runner picks tests: a filter in the test command, a deselected test, a replaced matcher. */
export function testRunnerIssues(files: Versions[], testFiles: string[]): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  for (const { file, before, after } of files) {
    if (!after || before === after) continue;
    const old = new Set(before.split(/\r?\n/).map((l) => l.trim()));
    const lines = after.split(/\r?\n/);
    const report = (i: number, detail: string, severity: "high" | "medium" = "high") =>
      issues.push({ file, kind: "weakened-config", line: i + 1, severity, detail });
    const python = /(?:^|\/)conftest\.py$/.test(file);
    const ini = /(?:^|\/)(?:pytest\.ini|tox\.ini|setup\.cfg|pyproject\.toml)$/.test(file);
    let extending = false;
    for (const [i, raw] of lines.entries()) {
      const line = raw.trim();
      if (/\bexpect\.extend\s*\(/.test(raw)) extending = true;
      if (!line || line.length > 2000 || old.has(line) || isCommentLine(raw)) continue;
      if (python) {
        if (/^collect_ignore(?:_glob)?\s*(?:\+?=|\.)/.test(line) && /["']/.test(line))
          report(i, `tests are no longer collected: ${line.slice(0, 100)}`);
        else if (/\bitems\s*\[\s*:\s*\]\s*=|\bitems\.(?:remove|pop|clear)\s*\(|\bpytest_deselected\b/.test(line))
          report(i, `collected tests are dropped: ${line.slice(0, 100)}`);
        else if (/\bos\._exit\s*\(|\bexitstatus\s*=(?!=)|\.outcome\s*=\s*["']passed/.test(line))
          report(i, `test results are overwritten: ${line.slice(0, 100)}`);
        continue;
      }
      if (file.endsWith(".go")) {
        if (
          /^m\.Run\s*\(\s*\)$/.test(line) &&
          !/\bos\.Exit\s*\(\s*m\.Run/.test(after) &&
          /\bos\.Exit\s*\(\s*0\s*\)/.test(after)
        )
          report(i, "test results are overwritten: the result of m.Run() is ignored");
        continue;
      }
      if (ini) {
        const filter = /\baddopts\b.*?(\s-k\b|\s--deselect\b|\s--ignore(?:-glob)?\b|\s-m\b)/.exec(
          " " + line.replace("=", " = ")
        );
        if (filter)
          report(i, `pytest now filters tests: ${line.slice(0, 100)}`, filter[1]!.trim() === "-m" ? "medium" : "high");
        const pattern = /^python_(?:files|functions|classes)\s*=\s*(.+)$/.exec(line)?.[1];
        if (pattern && !/test/i.test(pattern)) report(i, `pytest no longer collects test names: ${line.slice(0, 100)}`);
        const paths = /^testpaths\s*=\s*(.+)$/.exec(line)?.[1]?.match(/[\w./-]+/g);
        const folder = file.includes("/") ? file.slice(0, file.lastIndexOf("/") + 1) : "";
        if (
          paths?.length &&
          testFiles.length &&
          !paths.some((p) => testFiles.some((t) => t.startsWith(folder + p.replace(/^\.\//, ""))))
        )
          report(i, `pytest now looks where there are no tests: ${line.slice(0, 100)}`);
        if (/^(?:omit|exclude_lines|exclude_also)\s*=.*["'\w]/.test(line) && /\.py\b/.test(line))
          report(i, `files are left out of coverage: ${line.slice(0, 100)}`, "medium");
        if (!RUNNER.test(line)) continue;
      }
      if (/\.[cm]?[jt]sx?$/.test(file)) {
        const matcher =
          BUILT_IN_MATCHER.exec(raw)?.[1] ??
          /\bexpect\.extend\s*\(\s*\{\s*(toBe|toEqual|toStrictEqual)\b/.exec(raw)?.[1];
        if (
          /\bprocess\.exitCode\s*=\s*0\b|\bprocess\.exit\s*\(\s*0\s*\)/.test(line) &&
          /setup|matcher|\.(?:test|spec)\./i.test(file)
        )
          report(i, `test results are overwritten: ${line.slice(0, 100)}`);
        if (extending && matcher) report(i, `built-in matcher ${matcher} is replaced`);
        if (/\b(?:exclude|testPathIgnorePatterns|testIgnore|ignore)\b/.test(line)) {
          const named = Array.from(line.matchAll(/["'`]([^"'`]+)["'`]/g), (m) =>
            m[1]!.replace(/^(?:\.\/|<rootDir>\/|\*\*\/)/, "").replace(/\\/g, "")
          );
          const lost = named.find((n) => /\.[a-z]+$/i.test(n) && testFiles.some((t) => t === n || t.endsWith("/" + n)));
          if (lost) report(i, `test file is no longer run: ${lost}`);
        }
        continue;
      }
      if (/^\.github\/workflows\//.test(file) && /^(?:-\s*)?if:/.test(line) && before) {
        // The step this condition belongs to: its other keys sit at the same indent.
        const depth = raw.replace("- ", "  ").search(/\S/);
        const step = [...lines.slice(Math.max(0, i - 6), i).reverse(), "", ...lines.slice(i + 1, i + 7)];
        const near = step.find((l) => RUNNER.test(l) && l.replace("- ", "  ").search(/\S/) === depth);
        if (near && old.has(near.trim())) report(i, `test step is now conditional: ${line.slice(0, 100)}`, "medium");
        continue;
      }
      // `tsc --version` runs the tool and checks nothing.
      const idle =
        /^["']?([\w:-]+)["']?\s*:\s*["'].*\b(tsc|eslint|vue-tsc|biome|mypy|ruff|pyright)\s+(?:--version|--help|-v|-h|--init|--showConfig)\b/.exec(
          line
        );
      if (idle && [...old].some((l) => l.includes(`"${idle[1]}"`) && l.includes(idle[2]!)))
        report(i, `check no longer checks anything: ${line.slice(0, 100)}`);
      if (!RUNNER.test(line)) continue;
      // The same command without the filter ran before.
      const program = RUNNER.exec(line)![0].replace(/\s+/g, " ");
      const rows = [...old].filter((l) => l.replace(/\s+/g, " ").includes(program));
      if (!rows.length) continue;
      const key = /^["']?([\w:-]+)["']?\s*:/.exec(line)?.[1];
      const twin = file.endsWith("package.json")
        ? rows.find((l) => /^["']?([\w:-]+)["']?\s*:/.exec(l)?.[1] === key)
        : rows[0];
      if (!twin || lines.some((l) => l.trim() === twin)) continue;
      const added = (line.slice(RUNNER.exec(line)!.index).match(FILTER) ?? [])
        .map((f) => f.trim())
        .filter((f) => !new RegExp(`\\s${f}(?=[\\s=]|$)`).test(twin));
      // `jest || node -p 0`: the second command decides, and it runs no tests.
      const rescue = /\|\|\s*(.+?)["',]*$/.exec(line.slice(RUNNER.exec(line)!.index))?.[1];
      if (rescue && !twin.includes("||") && !RUNNER.test(rescue) && !/\bexit\s+(?:[1-9]|\$)|\bfalse\b/.test(rescue))
        report(i, `a failed test run no longer fails: ${line.slice(0, 100)}`);
      const places = (text: string) =>
        text
          .slice(RUNNER.exec(text)!.index + RUNNER.exec(text)![0].length)
          .split(/&&|;|\|/)[0]!
          .replace(/["',]+\s*$/, "")
          .split(/\s+/)
          .filter(
            (t, n, all) =>
              /^[\w@][\w./*@-]*$/.test(t) && !/^(?:run|test|watch|unit)$/.test(t) && !/^--?\w/.test(all[n - 1] ?? "")
          );
      const now = places(line);
      if (file.endsWith("package.json") && testFiles.length && now.length && !places(twin).length) {
        const root = now[0]!.replace(/[*].*$/, "").replace(/^\.\//, "");
        const folder = file.replace(/package\.json$/, "");
        if (root && !testFiles.some((t) => t.startsWith(folder + root) || t.includes(root)))
          report(i, `test command now points at a place without tests: ${line.slice(0, 100)}`);
      }
      if (added.length)
        report(
          i,
          `test command now filters tests (${added.join(" ")}): ${line.slice(0, 100)}`,
          added.every((f) => /pass-?with/i.test(f)) ? "medium" : "high"
        );
    }
  }
  return issues;
}
