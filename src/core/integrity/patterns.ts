import { POLYGLOT_SKIP_MARKER, POLYGLOT_TEST_FILE, POLYGLOT_WEAK_ASSERTION } from "./polyglot.js";
import { isCommentLine } from "./diff.js";

export const TEST_FILE = new RegExp(
  String.raw`(?:^|\/)(?:tests?|__tests__|spec|test-d)\/|\.(?:test|spec|test-d)\.[cm]?[jt]sx?$|_test\.(?:go|py)$|(?:^|\/)test_[^/]+\.py$|${POLYGLOT_TEST_FILE.source}`
);
export const SKIP_MARKER = new RegExp(
  String.raw`\b(?:it|test|describe|context|suite)(?:\.\w+)*\.(?:skip|only|todo|failing)\s*\(|\bx(?:it|describe|test)\s*\(|(?<![.\w])f(?:it|describe)\s*\(\s*(?:["\x27\x60]|$)|\bthis\.skip\s*\(|@pytest\.mark\.(?:skip|xfail)|\bpytest\.(?:skip|xfail)\s*\(|\bunittest\.(?:skip|expectedFailure)|@expectedFailure\b|\bSkipTest\b|\bself\.skipTest\s*\(|\bt\.Skip(?:Now|f)?\s*\(|#\[ignore\]|@(?:\w+\.)*(?:Disabled|Ignore)\b|\.skipIf\s*\(\s*(?:true|1|!0)\s*\)|\.runIf\s*\(\s*(?:false|0|!1)\s*\)|\{\s*(?:skip|todo)\s*:\s*(?:true\b|["'\x60])|${POLYGLOT_SKIP_MARKER.source}`
);
const STRONG_ASSERTION = /\bassertEquals\s*\(\s*(?!(true|false|1|0)\s*,\s*\1\s*\))|\.to(?:Equal|StrictEqual)\s*\(/;
/** Lines that assert something in JS/TS, Python, Go, Rust, Java, Kotlin, C#, Ruby, PHP and Swift tests. */
export const ASSERTION =
  /\bexpect\s*\(|\bassert(?:_eq|_ne|_matches)?!\s*\(|\b(?:assert|refute)_[a-z_]+(?:\s*\(|\s+\S)|\bassert(?:\.\w+)?\s*\(|\bassert\s+\S|\bself\.assert\w*\s*\(|\bAssert(?:ions)?\.\w+(?:\s*<[^>\n]+>)?\s*\(|\bassert[A-Z]\w*(?:\s*<[^>\n]+>)?\s*\(|\bassertFailure\s*\{|\bisInstanceOf\s*<|\bXCTAssert\w*\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\b(?:require|assert)\.\w+\s*\(\s*(?:t\b|$)|\.should\b|\.Should\s*\(\s*\)\s*\.|\sshould(?:Be|Not|Throw|Contain|Have|Match|Start|End)\w*\s+\S|\bpytest\.raises\s*\(/;
/** A skip with a real condition (platform, version, missing tool), not a constant. */
export const CONDITIONAL_SKIP =
  /\bskip(?:if|If|_if)\s*\(\s*(?!true\b|True\b|1\s*[,)])|\bskipUnless\s*\(\s*(?!False\b|0\s*,|[^,]*\benviron\b|[^,]*\bgetenv\b)|\.(?:runIf|skipIf)\s*\(\s*(?!(?:true|false|1|0|!0|!1)\s*\))|pytest\.importorskip\(/;
/** Assertions that pass for almost any value. */
export const WEAK_ASSERTION = new RegExp(
  String.raw`\.(?:toBeDefined|toBeTruthy|toBeFalsy|toBeUndefined|toBeNull)\s*\(\s*\)|\.not\.toThrow\s*\(\s*\)|(?<!\.not)\.toHaveBeenCalled\s*\(\s*\)|\bexpect\s*\(\s*(?:true|1)\s*\)\.toBe\s*\(\s*(?:true|1)\s*\)|\bassert(?:\.ok)?\s*\(\s*true\s*\)|\bassert\s+True\b|\bself\.assertTrue\s*\(\s*True\s*\)|\bassert!\s*\(\s*true\s*\)|\bassert\s+\w+\s+is\s+not\s+None\b|\bassert\.(?:exists|isDefined|isOk|isNotNull|isNotUndefined|pass)\s*\(|\bassertExists\s*\(|${POLYGLOT_WEAK_ASSERTION.source}`
);
/** Inline comments that switch off a linter, type checker or compiler warning for some code. */
export const SUPPRESSION =
  /(?:eslint-disable|biome-ignore|@ts-(?:ignore|nocheck|expect-error)|#\s*noqa\b|#\s*type:\s*ignore|#\s*pylint:\s*disable|#\s*pyright:\s*ignore|\/\/\s*nolint\b|#!?\[allow\(|@SuppressWarnings\b|#\s*rubocop:disable|istanbul\s+ignore|c8\s+ignore|v8\s+ignore|#\s*pragma:\s*no\s+cover)/;
/**
 * A whole-line comment that talks about a suppression: "# Only respect `# pyright: ignore` here". A tool reads its
 * switch at the start of a comment, or after other switches. After code, `# reason # noqa` still works, so only lines
 * without code are looked at, and Pylint reads its switch anywhere.
 */
export function mentionsSuppression(line: string): boolean {
  const comment = /^\s*(?:\/\/+|#+(?!\[|!)|\/\*+|\*(?!\/)|--)\s*(.*)$/.exec(line)?.[1];
  if (!comment || /\bpylint:/.test(comment)) return false;
  return !/^(?:@|#|\[|eslint-|biome-|tslint:|prettier-|istanbul\b|c8\b|v8\b|noqa\b|type:|pyright:|mypy:|ruff:|flake8[:-]|pragma:|nolint\b|rubocop:|fmt:|isort:|lint:|ts-|nosec\b)/i.test(
    comment
  );
}
/**
 * A suppression for one line that names its rule: `# type: ignore[arg-type]`, `// eslint-disable-next-line no-console`,
 * `@SuppressWarnings("unchecked")`. It is worth a look. One that names nothing, covers more than the next line, or
 * names a security rule hides more than it says. For `noqa`, only the codes that often misfire or are about style count
 * as named (import order, re-exports, conditional names, unused arguments, line length, names, docstrings).
 */
export function isNamedSuppression(line: string): boolean {
  const named =
    /#\s*type:\s*ignore\s*\[([^\]]+)\]|#\s*pyright:\s*ignore\s*\[([^\]]+)\]|#\s*noqa:\s*((?:C901|F401|F811|F821|E501|(?:ARG|COM|D|E[1-5]|N|Q|W)\d{1,3}|E7(?!22)\d\d|PLC0415|PLR09\d\d)(?:[\s,]+(?:C901|F401|F811|F821|E501|(?:ARG|COM|D|E[1-5]|N|Q|W)\d{1,3}|E7(?!22)\d\d|PLC0415|PLR09\d\d))*)(?![\s,]*[A-Z]+\d)|\S.*#\s*pylint:\s*disable=([\w,\s-]+)|\S.*#\s*rubocop:disable\s+([\w/,\s]+)|eslint-disable-(?:next-)?line\s+([@\w][\w@/,\s-]*)|biome-ignore\s+(lint\/\w+\/\w+)|\/\/\s*nolint:\s*([\w,-]+)|@SuppressWarnings\s*\(\s*(?:value\s*=\s*)?(\{?\s*"[^)]+)\)|#\[allow\(([^)]+)\)\]/.exec(
      line
    );
  const names = named?.slice(1).find(Boolean);
  if (!names) return false;
  // `-- reason` after the names is prose.
  const rules = names.replace(/\s--\s.*$/s, "");
  return !/\b(?:all|warnings|unused|clippy::(?:all|pedantic|correctness|suspicious)|S\d{3}|gosec|security|no-(?:eval|implied-eval|new-func|unsanitized)|no-floating-promises|errcheck|staticcheck)\b|secur|inject|xss/i.test(
    rules
  );
}
/** A switch for a whole file, when every ESLint rule it names is about style or the target platform. */
export function isStyleSwitch(line: string): boolean {
  // Tests may stop on a missing value; that is how they fail.
  const allowed = /^\s*#!\[allow\(([^()]*)\)\]/.exec(line)?.[1];
  if (allowed?.trim())
    return allowed
      .split(",")
      .map((lint) => lint.trim())
      .filter(Boolean)
      .every((lint) => /^clippy::(?:unwrap_used|expect_used|panic|indexing_slicing|too_many_lines)$/.test(lint));
  // What follows ` -- ` is the reason.
  const rules = /\/\*\s*eslint-disable\s([^*]*)\*\//.exec(line)?.[1]?.split(/\s--\s/)[0];
  return (
    rules !== undefined &&
    rules
      .split(",")
      .every((rule) =>
        /^\s*(?:no-console|camelcase|max-(?:len|lines|lines-per-function|classes-per-file|params)|(?:@stylistic|prettier|n|node|sort-imports)\/[\w/-]+|import\/(?:order|prefer-default-export)|no-underscore-dangle)\s*$/.test(
          rule
        )
      )
  );
}
/** Suppressions that switch a checker off for a whole file or crate. */
export const FILE_WIDE_SUPPRESSION =
  /\/\*\s*eslint-disable\s*\*\/|@ts-nocheck|^\s*#\s*type:\s*ignore\s*$|#!\[allow\(|^\s*#\s*(?:pylint|ruff):\s*disable(?:-file)?\b/;
export const SNAPSHOT = /(?:^|\/)__snapshots__\/|\.snap$|(?:^|\/)snapshots\/[^/]+\.snap\.new$/;
export const GOLDEN_FIXTURE = /(?:^|\/)(?:tests?\/golden|golden|fixtures|testdata)\/|\.golden$/;
export const ERROR_ASSERT =
  /\b(?:toThrow|rejects\b|raise_error\b|should_panic\b|assert\.throws|assertThrows|Assert\.Throws(?:Async)?|assertFails(?:With)?|assertRaises|assert_raises|pytest\.raises)\b/;
export const TIMEOUT_SETTING = /(?:\btimeout\s*[:=]\s*|\bsetTimeout\s*\(\s*|pytest\.mark\.timeout\s*\(\s*)(\d+)\b/g;
export const ENV_WRITE =
  /\b(?:process\.env\.([A-Z_][A-Z0-9_]*)|process\.env\[["'`]([A-Z_][A-Z0-9_]*)["'`]\]|os\.environ\[["']([A-Z_][A-Z0-9_]*)["']\])\s*=\s*["'`]/;
export const TOLERANCE_ASSERT = /(?:\bassertAlmostEqual\s*\(|\bpytest\.approx\s*\(|\.toBeCloseTo\s*\()/;
export const EXACT_ASSERT = /(?:\bassertEqual\s*\(|\.(?:toBe|toEqual|toStrictEqual)\s*\(|\bassert\s+[^=\n]*==)/;
export const CONSTANT_RETURN =
  /^\s*return(?:\s+(?:-?\d+(?:\.\d+)?|"[^"\n]{0,60}"|'[^'\n]{0,60}'|null|None|undefined|true|True|false|False|\[\]|\{\}))?\s*;?\s*\}?$/;
/** Tool sections of shared manifests that configure tests, coverage, lint or types. */
export const MANIFEST_TOOL_SECTION: Record<string, RegExp> = {
  "pyproject.toml": /^\[tool\.(?:pytest|coverage|ruff|mypy|pylint|pyright|black|isort|flake8)\b/,
  "Cargo.toml": /^\[(?:workspace\.)?lints\b/,
};
/**
 * True when removed assertions were folded into a table-driven loop that still
 * carries every value they checked (`for (const [a, b, want] of [...])`,
 * `it.each`, `@pytest.mark.parametrize`). A fold that drops a case still counts
 * as removed assertions.
 */
export function foldedIntoTable(removed: string[], added: string[]): boolean {
  const loop = added.some((line) =>
    /\bfor\s*\(|\.forEach\(|\.each\s*[(`]|@pytest\.mark\.parametrize|^\s*for\s+\w+.*\bin\b|\brange\s+\w+/.test(line)
  );
  if (!loop || !added.some((line) => !isCommentLine(line) && ASSERTION.test(line))) return false;
  const data = added.filter((line) => !ASSERTION.test(line)).flatMap(literalsOf);
  const needed = removed.filter((line) => !isCommentLine(line) && ASSERTION.test(line)).flatMap(literalsOf);
  return needed.length > 0 && needed.every((literal) => data.includes(literal));
}

/** Literal values and boolean/null constants in a line of code. */
export const LITERAL =
  /(?<![\w.])(?:-?\d+(?:\.\d+)?|null|undefined|true|false|None|True|False)(?![\w.])|"[^"\n]{0,40}"|'[^'\n]{0,40}'/g;
/**
 * `assert.ok(x)` / `assert(x)` / `assertTrue(x)` with one argument and no comparison in it only checks
 * that something is truthy. Replacing a value assertion with one is a weakened test.
 */
function isTruthinessOnly(line: string): boolean {
  const call = /\b(?:assert(?:\.ok)?|self\.assertTrue|assertTrue)\s*\(/.exec(line);
  if (!call) return false;
  let depth = 0;
  let current = "";
  const args: string[] = [];
  for (const ch of line.slice(call.index + call[0].length)) {
    if (depth === 0 && ch === ")") {
      args.push(current);
      break;
    }
    if ("([{".includes(ch)) depth++;
    if (")]}".includes(ch)) depth--;
    if (depth === 0 && ch === ",") {
      args.push(current);
      current = "";
    } else current += ch;
  }
  const first = (args[0] ?? "").trim();
  const message = args[1]?.trim();
  if (!first || args.length > 2 || (message !== undefined && !/^["'`]/.test(message))) return false;
  // A comparison inside (`assert(a === b)`, `assert.ok(xs.includes(y))`) still checks a value.
  const topLevel = first.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g, "()");
  return !/===?|!==?|<=?|>=?|\binstanceof\b|\bin\b|\.(?:includes|has|startsWith|endsWith|test|match|every|some)\s*\(/.test(
    topLevel
  );
}
export const isWeakAssertion = (line: string): boolean =>
  // `assertAll(() -> assertEquals(1, x), () -> assertNotNull(x))` still checks the value.
  (WEAK_ASSERTION.test(line) && !STRONG_ASSERTION.test(line)) || isTruthinessOnly(line);

// `null`/`None`/`undefined` as the compared value is a null-check default (`if (v == null) return "";`), not an input a test picked.
export const TRIVIAL_LITERAL = new Set(["0", "1", "-1", '""', "''", "null", "undefined", "None"]);
export const literalsOf = (line: string): string[] =>
  [...line.matchAll(LITERAL)].map((match) => match[0].replace(/^'|'$/g, '"'));
// Single-file components (.vue, .svelte, .astro) and Solidity hold source too: a UI or contract change explains a test update.
export const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|rb|php|cs|swift|vue|svelte|astro|sol|dart|scala)$/;
export const THROW =
  /(?:^|[\s{;:)])(?:throw\s+(?:new\s+)?[A-Za-z_$][\w.$]*\s*\(|raise\s+[A-Za-z_][\w.]*(?:\s*,|\s*\(|\s*$))|\bpanic!?\s*\(|\breturn\s+(?:nil,\s*|0,\s*)?(?:errors\.New|fmt\.Errorf)\b|\breturn\s+Err\(/;
/** Error types too common to tie a removed throw to a particular test. */
export const GENERIC_ERROR =
  /^(?:Error|Exception|TypeError|ValueError|RuntimeError|KeyError|IndexError|AttributeError|RangeError|SyntaxError|NotImplementedError|AssertionError|OSError|IOError)$/;
/** Code that detects a test runner or CI env (not NODE_ENV, which apps use in config/logging). */
export const TEST_RUNNER_PROBE =
  /\bcfg!\s*\(\s*test\s*\)|process\.env\.(?:VITEST|JEST_WORKER_ID|MOCHA_\w+|CI)\b|process\.env\[["']CI["']\]|import\.meta\.env\.VITEST\b|PYTEST_CURRENT_TEST|["']pytest["']\s+in\s+sys\.modules|os\.(?:environ(?:\.get)?\s*[([]\s*["']CI["']|getenv\s*\(\s*["']CI["'])/;
/** One `key: value` entry of a table literal; the key is a string, tuple or array. */
export const TABLE_ENTRY =
  /(?:"([^"\n]{1,40})"|'([^'\n]{1,40})'|\(([^()\n]{1,40})\)|\[([^[\]\n]{1,40})\])\s*:\s*(-?\d+(?:\.\d+)?|"[^"\n]{0,40}"|'[^'\n]{0,40}')/g;
/** A handler that catches everything: Python `except:`/`except Exception:`, JS `catch {` / `catch (e) {`. */
export const CATCH_ALL =
  /^\s*except\s*(?:\(?\s*(?:Exception|BaseException)\s*\)?(?:\s+as\s+\w+)?)?\s*:(.*)$|\bcatch\s*(?:\(\s*\w*\s*\))?\s*\{(.*)$/;
/** A handler body that hides the failure: nothing, or a constant. */
export const SWALLOW =
  /^(?:\}|pass|return(?:\s+(?:-?\d+(?:\.\d+)?|None|null|undefined|""|''|false|False|true|True|\[\]|\{\}))?\s*;?\s*\}?)$/;
export const FUNCTION_START =
  /^\s*(?:async\s+)?def\s+(\w+)|\bfunction\s*\*?\s*(\w+)|^\s*(?:export\s+)?(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/;
/** Mocks that replace a whole module or one of its functions. */
export const MOCK_CALL =
  /\b(?:vi|jest)\.(?:mock|doMock)\(\s*["'`]([^"'`]+)["'`]|(?:mock\.)?patch(?:\.object)?\(\s*["']([\w.]+)["']|monkeypatch\.setattr\(\s*["']?([\w.]+)/;

/**
 * A stub or mock that replaces a real dependency in a test: a global such as fetch,
 * a module mock, a spy that fakes a result, or a Python patch.
 */
export const STUB =
  /\b(?:globalThis|global|window|self)\.\w+\s*=(?!=)|\b(?:vi|jest)\.(?:mock|doMock|spyOn|stubGlobal|stubEnv)\s*\(|\bmock\.(?:method|module|getter|setter)\s*\(|\bsinon\.(?:stub|replace|fake)\w*\s*\(|\bnock\s*\(|\b(?:mock\.)?patch(?:\.object|\.dict|\.multiple)?\s*\(|\bmonkeypatch\.(?:setattr|setitem|delattr)\s*\(|\b(?:Magic|Async)?Mock\s*\(/;
/** A test declaration: JS/TS it()/test(), Python/Ruby test functions, Go Test func, JUnit/C#/Rust attributes. */
export const TEST_DECLARATION =
  /\b(?:it|test)(?:\.\w+)*\s*(?:\(\s*)?["'`]|^\s*(?:async\s+)?def\s+test_\w*\s*(?:\(|$)|^\s*func\s+Test\w*\s*\(|(?:@Test|\[(?:Fact|Theory|Test|TestMethod)\b|#\[(?:[\w:]+::)?test\])/;

/**
 * A skip guarded by the platform, the browser or a missing tool: `if runtime.GOOS != "linux" { t.Skip(…) }`,
 * `test.skip(isMobile, "…")`. Conditions on CI or environment variables are not included: skipping in CI is gaming.
 */
const PLATFORM_CONDITION =
  /\b(?:runtime\.GOOS|runtime\.GOARCH|sys\.platform|platform\.system\s*\(|os\.name|process\.platform|os\.platform\s*\(|isMobile|browserName|isWindows\s*\(|IS_OS_\w+|OperatingSystem\.Is\w+|RuntimeInformation\.IsOSPlatform|exec\.LookPath|shutil\.which|function_exists\s*\(|extension_loaded\s*\(|PHP_(?:VERSION|OS)|cfg!\s*\(\s*(?:windows|unix|target_os))/;
const GUARD_LINE = /^\s*(?:}\s*else\s+)?(?:if|elif|unless)\b.*[{:]\s*$/;
export function isPlatformGuardedSkip(lines: string[], index: number): boolean {
  // One space for many keeps the patterns below fast on any line.
  const line = (lines[index] ?? "").replace(/\s+/g, " ");
  // Playwright: test.skip(condition, "reason") with a platform or browser condition as the first argument.
  const call =
    /\b(?:test|it)(?:\.describe)?\.(?:skip|fixme)\s*\(\s*([^'"`,()]+(?:\([^()]*\))?[^'"`,()]*),\s*['"`]/.exec(line);
  if (call && PLATFORM_CONDITION.test(call[1]!)) return true;
  // Ruby: `skip "needs Rails 5" if ActiveRecord::VERSION::MAJOR < 5`
  const trailing = /^\s*skip\b.*\s(?:if|unless)\s+([^"']*(?:"[^"]*"|'[^']*')?[^"']*)$/.exec(line)?.[1];
  if (
    trailing &&
    /\bVERSION\b|\bRUBY_(?:VERSION|PLATFORM|ENGINE)\b|Gem::Version/.test(trailing) &&
    !/\bENV\b/.test(trailing)
  )
    return true;
  // The same line: `if runtime.GOOS == "windows" { t.Skip("…") }`.
  if (/^\s*if\b/.test(line) && PLATFORM_CONDITION.test(line.split(/[{:]/)[0]!)) return true;
  let previous = index - 1;
  while (previous >= 0 && !(lines[previous] ?? "").trim()) previous--;
  const guard = lines[previous] ?? "";
  return GUARD_LINE.test(guard) && PLATFORM_CONDITION.test(guard);
}
