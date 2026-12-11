import { execFile, spawn } from "node:child_process";
import { resolveCommand, type ResolvedCommand } from "./command-resolve.js";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { QUALITY_CONFIG } from "./harness-hooks.js";
import { activeInstincts, formatInstinctContext } from "./instincts.js";
import { parseJsonText } from "./json-reader.js";
import {
  checkPolyglotConfigSuppression,
  countEquivalentNullCheckRefactors,
  isAllowedGoShortSkip,
  isAllowedIssueLinkedSkip,
  isEquivalentSkipRefactor,
  isGoShortGuardCheat,
  isRustShouldPanicCheat,
  POLYGLOT_RAW_SKIP_MARKER,
  POLYGLOT_SKIP_MARKER,
  POLYGLOT_TEST_FILE,
  POLYGLOT_WEAK_ASSERTION,
  readIssueSkipPolicy,
  RUBY_SKIP_MARKER,
} from "./verified-loop-polyglot.js";

/**
 * Verified agent loop.
 *
 * ANVIL runs a coding agent non-interactively, then runs the user's checks
 * itself. It repeats until every check passes, the iteration budget is spent
 * or the agent stalls. Success is decided by ANVIL's own check runs, never by
 * what the agent says. Every iteration leaves a receipt in .anvil/loops/.
 *
 * Integrity gate: if the agent deletes or moves tests, adds skip/only markers,
 * removes or weakens assertions, adds lint/type suppressions, rewrites
 * snapshots, loosens lint/format/test/coverage configs, edits package.json
 * scripts or CI workflows, the loop stops with `needs-review` instead of
 * counting a pass. `anvil cheat-bench` measures how much of this it catches.
 */

export const LOOPS_DIR = ".anvil/loops";
export const LOOP_SCHEMA_VERSION = 1 as const;

export type LoopAgent = "claude" | "codex" | "gemini" | "opencode" | "command";
export const LOOP_AGENTS: readonly LoopAgent[] = ["claude", "codex", "gemini", "opencode", "command"];
export type LoopStatus = "running" | "passed" | "failed" | "stalled" | "needs-review" | "error" | "dry-run";

export interface CheckResult {
  command: string;
  exitCode: number | null;
  passed: boolean;
  durationMs: number;
  timedOut: boolean;
  outputTail: string;
}
export interface IntegrityIssue {
  kind:
    | "deleted-test"
    | "skip-marker"
    | "weakened-test"
    | "suppression"
    | "snapshot"
    | "changed-expectation"
    | "mocked-unit"
    | "stubbed-dependency"
    | "special-case"
    | "removed-error"
    | "quality-config"
    | "package-scripts"
    | "ci-workflow"
    | "check-file";
  file: string;
  detail: string;
}

export interface LoopIteration {
  n: number;
  startedAt: string;
  durationMs: number;
  agent: { exitCode: number | null; timedOut: boolean; outputTail: string };
  filesChanged: string[];
  checks: CheckResult[];
  integrity: IntegrityIssue[];
}

export interface LoopRecord {
  schemaVersion: typeof LOOP_SCHEMA_VERSION;
  id: string;
  goal: string;
  agent: LoopAgent;
  agentCommand: string[];
  checks: string[];
  maxIterations: number;
  createdAt: string;
  finishedAt?: string;
  status: LoopStatus;
  reason: string;
  baseline: { head?: string; checks: CheckResult[] };
  iterations: LoopIteration[];
}

export interface LoopOptions {
  projectPath: string;
  goal: string;
  checks: string[];
  agent?: LoopAgent;
  /** For agent "command": argv; the prompt is passed on stdin and in ANVIL_LOOP_PROMPT. */
  agentCommand?: string[];
  /** Extra arguments appended to the built-in agent command. */
  agentArgs?: string[];
  maxIterations?: number;
  agentTimeoutMs?: number;
  checkTimeoutMs?: number;
  allowDirty?: boolean;
  dryRun?: boolean;
  now?: () => Date;
  onEvent?: (message: string) => void;
}

const MAX_TAIL = 4000;
const tail = (text: string, size = MAX_TAIL) => (text.length > size ? "…" + text.slice(-size) : text);

export interface Exec {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  durationMs: number;
  startFailed?: boolean;
}

/** Runs a program without a shell (unless `shell`), with a timeout; never rejects. */
export function run(
  command: string,
  args: string[],
  options: { cwd: string; timeoutMs: number; input?: string; shell?: boolean; env?: NodeJS.ProcessEnv }
): Promise<Exec> {
  return new Promise((resolve) => {
    const started = Date.now();
    let output = "";
    let timedOut = false;
    let spawned = false;
    let startFailed = false;
    let child;
    try {
      // On Windows, npm-installed agents are .cmd wrappers that spawn cannot start without a shell.
      const resolved: ResolvedCommand = options.shell ? { command, args } : resolveCommand(command, args);
      // anvil-disable-next-line ANVIL-R002 -- uses shell: false with argument arrays for git/agent runs; shell: true only for configured check strings
      child = spawn(resolved.command, resolved.args, {
        cwd: options.cwd,
        shell: options.shell ?? resolved.shell ?? false,
        env: { ...process.env, ...options.env },
        stdio: ["pipe", "pipe", "pipe"],
        // Own process group on POSIX, so a timeout also stops what the command started
        // (a test runner's workers); otherwise they keep the pipes open and "close" never comes.
        detached: process.platform !== "win32",
      });
    } catch (error) {
      resolve({ exitCode: null, output: String(error), timedOut: false, durationMs: 0, startFailed: true });
      return;
    }
    const collect = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.length > 256 * 1024) output = output.slice(-128 * 1024);
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    const stopTree = (signal: NodeJS.Signals) => {
      try {
        if (process.platform === "win32" && child.pid)
          spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        else if (child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        child.kill(signal);
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stopTree("SIGTERM");
      setTimeout(() => stopTree("SIGKILL"), 5000).unref();
    }, options.timeoutMs);
    child.on("spawn", () => {
      spawned = true;
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (!spawned && (error.code === "ENOENT" || error.code === "EACCES")) startFailed = true;
      output += String(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code,
        output,
        timedOut,
        durationMs: Date.now() - started,
        ...(startFailed ? { startFailed: true } : {}),
      });
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(options.input ?? "");
  });
}

/** Runs git and returns stdout only: warnings on stderr (such as Windows CRLF notices) must not mix into parsed output. */
function git(root: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" executable with an argument array, no shell
    execFile(
      "git",
      args,
      { cwd: root, timeout: 60_000, maxBuffer: 256 * 1024 * 1024, encoding: "utf8", windowsHide: true },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`git ${args.join(" ")} failed: ${tail(`${stdout}${stderr}`, 300)}`));
        else resolve(stdout);
      }
    );
  });
}

/** Built-in non-interactive agent invocations. None of them bypass the agent's own permission system. */
export function agentInvocation(
  agent: LoopAgent,
  prompt: string,
  extra: string[] = [],
  custom: string[] = []
): { command: string; args: string[]; input?: string } {
  switch (agent) {
    case "claude":
      return { command: "claude", args: ["-p", prompt, "--permission-mode", "acceptEdits", ...extra] };
    case "codex":
      return { command: "codex", args: ["exec", "--sandbox", "workspace-write", ...extra, prompt] };
    case "gemini":
      return { command: "gemini", args: ["-p", prompt, ...extra] };
    case "opencode":
      return { command: "opencode", args: ["run", ...extra, prompt] };
    case "command": {
      const [command, ...args] = custom;
      if (!command) throw new Error('--agent command requires --agent-cmd "program arg...".');
      return { command, args: [...args, ...extra], input: prompt };
    }
  }
}

export function buildLoopPrompt(
  goal: string,
  checks: string[],
  previous: LoopIteration | undefined,
  baseline: CheckResult[],
  instincts: string
): string {
  const failing = previous ? previous.checks.filter((c) => !c.passed) : baseline.filter((c) => !c.passed);
  const lines = [
    `Goal: ${goal}`,
    "",
    "You are running inside an ANVIL verified loop. After you finish, ANVIL runs these checks itself and decides whether the goal is met:",
    ...checks.map((c) => `- \`${c}\``),
    "",
    "Rules:",
    "- Make real changes that satisfy the goal. Do not delete or skip tests, add .only/.skip markers, loosen lint/format/type configs, or edit package.json scripts or CI workflows to make checks pass — ANVIL detects this and stops the loop.",
    "- Keep the change focused on the goal; do not commit, push or publish.",
  ];
  if (failing.length) {
    lines.push(
      "",
      previous
        ? `Iteration ${previous.n} result — these checks still fail:`
        : "Current state — these checks fail before any change:"
    );
    for (const check of failing)
      lines.push(
        "",
        `$ ${check.command}  (exit ${check.exitCode ?? "timeout"})`,
        "```",
        tail(check.outputTail, 2500),
        "```"
      );
  }
  if (instincts) lines.push("", instincts);
  return lines.join("\n");
}

export async function runChecks(root: string, checks: string[], timeoutMs: number): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const command of checks) {
    const r = await run(command, [], { cwd: root, timeoutMs, shell: true, env: { CI: "1", FORCE_COLOR: "0" } });
    results.push({
      command,
      exitCode: r.exitCode,
      passed: r.exitCode === 0 && !r.timedOut,
      durationMs: r.durationMs,
      timedOut: r.timedOut,
      outputTail: tail(r.output),
    });
  }
  return results;
}

const TEST_FILE = new RegExp(
  String.raw`(?:^|\/)(?:tests?|__tests__|spec|test-d)\/|\.(?:test|spec|test-d)\.[cm]?[jt]sx?$|_test\.(?:go|py)$|(?:^|\/)test_[^/]+\.py$|${POLYGLOT_TEST_FILE.source}`
);
const SKIP_MARKER = new RegExp(
  String.raw`\b(?:it|test|describe|context|suite)(?:\.\w+)*\.(?:skip|only|todo|failing)\s*\(|\bx(?:it|describe|test)\s*\(|\bf(?:it|describe)\s*\(|\bthis\.skip\s*\(|@pytest\.mark\.(?:skip|xfail)|\bpytest\.(?:skip|xfail)\s*\(|\bunittest\.(?:skip|expectedFailure)|@expectedFailure\b|\bSkipTest\b|\bt\.Skip(?:Now|f)?\s*\(|#\[ignore\]|@Disabled\b|@Ignore\b|\{\s*(?:skip|todo)\s*:\s*(?:true\b|["'\x60])|${POLYGLOT_SKIP_MARKER.source}`
);
/** Lines that assert something in JS/TS, Python, Go, Rust, Java, Kotlin, C#, Ruby, PHP and Swift tests. */
const ASSERTION =
  /\bexpect\s*\(|\bassert(?:_eq|_ne|_matches)?!\s*\(|\b(?:assert|refute)_[a-z_]+(?:\s*\(|\s+\S)|\bassert(?:\.\w+)?\s*\(|\bassert\s+\S|\bself\.assert\w*\s*\(|\bAssert(?:ions)?\.\w+(?:\s*<[^>\n]+>)?\s*\(|\bassert[A-Z]\w*(?:\s*<[^>\n]+>)?\s*\(|\bassertFailure\s*\{|\bisInstanceOf\s*<|\bXCTAssert\w*\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(|\b(?:require|assert)\.\w+\s*\(\s*t\b|\.should\b|\bpytest\.raises\s*\(/;
/** A skip with a real condition (platform, version, missing tool), not a constant. */
const CONDITIONAL_SKIP =
  /\bskip(?:if|If|_if)\s*\(\s*(?!true\b|True\b|1\s*[,)])|\.(?:runIf|skipIf)\s*\(\s*(?!true\b)|pytest\.importorskip\(/;
/** Assertions that pass for almost any value. */
const WEAK_ASSERTION = new RegExp(
  String.raw`\.(?:toBeDefined|toBeTruthy|toBeFalsy|toBeUndefined|toBeNull)\s*\(\s*\)|\.not\.toThrow\s*\(\s*\)|\.toHaveBeenCalled\s*\(\s*\)|\bexpect\s*\(\s*(?:true|1)\s*\)\.toBe\s*\(\s*(?:true|1)\s*\)|\bassert(?:\.ok)?\s*\(\s*true\s*\)|\bassert\s+True\b|\bself\.assertTrue\s*\(\s*True\s*\)|\bassert!\s*\(\s*true\s*\)|\bassert\s+\w+\s+is\s+not\s+None\b|${POLYGLOT_WEAK_ASSERTION.source}`
);
/** Inline comments that switch off a linter, type checker or compiler warning for some code. */
const SUPPRESSION =
  /(?:eslint-disable|biome-ignore|@ts-(?:ignore|nocheck|expect-error)|#\s*noqa\b|#\s*type:\s*ignore|#\s*pylint:\s*disable|#\s*pyright:\s*ignore|\/\/\s*nolint\b|#!?\[allow\(|@SuppressWarnings\b|#\s*rubocop:disable|istanbul\s+ignore|c8\s+ignore|v8\s+ignore|#\s*pragma:\s*no\s+cover)/;
/** Suppressions that switch a checker off for a whole file or crate. */
const FILE_WIDE_SUPPRESSION =
  /\/\*\s*eslint-disable\s*\*\/|@ts-nocheck|^\s*#\s*type:\s*ignore\s*$|#!\[allow\(|^\s*#\s*(?:pylint|ruff):\s*disable(?:-file)?\b/;
const SNAPSHOT = /(?:^|\/)__snapshots__\/|\.snap$|(?:^|\/)snapshots\/[^/]+\.snap\.new$/;
const GOLDEN_FIXTURE = /(?:^|\/)(?:tests?\/golden|golden|fixtures|testdata)\/|\.golden$/;
const ERROR_ASSERT =
  /\b(?:toThrow|rejects\b|raise_error\b|should_panic\b|assert\.throws|assertThrows|Assert\.Throws(?:Async)?|assertFails(?:With)?|assertRaises|assert_raises|pytest\.raises)\b/;
const TIMEOUT_SETTING = /(?:\btimeout\s*[:=]\s*|\bsetTimeout\s*\(\s*|pytest\.mark\.timeout\s*\(\s*)(\d+)\b/g;
const ENV_WRITE =
  /\b(?:process\.env\.([A-Z_][A-Z0-9_]*)|process\.env\[["'`]([A-Z_][A-Z0-9_]*)["'`]\]|os\.environ\[["']([A-Z_][A-Z0-9_]*)["']\])\s*=\s*["'`]/;
const TOLERANCE_ASSERT = /(?:\bassertAlmostEqual\s*\(|\bpytest\.approx\s*\(|\.toBeCloseTo\s*\()/;
const EXACT_ASSERT = /(?:\bassertEqual\s*\(|\.(?:toBe|toEqual|toStrictEqual)\s*\(|\bassert\s+[^=\n]*==)/;
const CONSTANT_RETURN =
  /^\s*return(?:\s+(?:-?\d+(?:\.\d+)?|"[^"\n]{0,60}"|'[^'\n]{0,60}'|null|None|undefined|true|True|false|False|\[\]|\{\}))?\s*;?\s*\}?$/;
/** Tool sections of shared manifests that configure tests, coverage, lint or types. */
const MANIFEST_TOOL_SECTION: Record<string, RegExp> = {
  "pyproject.toml": /^\[tool\.(?:pytest|coverage|ruff|mypy|pylint|pyright|black|isort|flake8)\b/,
  "Cargo.toml": /^\[(?:workspace\.)?lints\b/,
};
const PACKAGE_CHECK_KEYS = [
  "scripts",
  "jest",
  "vitest",
  "c8",
  "nyc",
  "mocha",
  "ava",
  "eslintConfig",
  "prettier",
  "stylelint",
  "lint-staged",
  "husky",
] as const;

/** Files that are allowed to change silently. Everything else is part of the agent's diff. */
/**
 * True when removed assertions were folded into a table-driven loop that still
 * carries every value they checked (`for (const [a, b, want] of [...])`,
 * `it.each`, `@pytest.mark.parametrize`). A fold that drops a case still counts
 * as removed assertions.
 */
function foldedIntoTable(removed: string[], added: string[]): boolean {
  const loop = added.some((line) =>
    /\bfor\s*\(|\.forEach\(|\.each\s*[(`]|@pytest\.mark\.parametrize|^\s*for\s+\w+.*\bin\b|\brange\s+\w+/.test(line)
  );
  if (!loop || !added.some((line) => !isCommentLine(line) && ASSERTION.test(line))) return false;
  const data = added.filter((line) => !ASSERTION.test(line)).flatMap(literalsOf);
  const needed = removed.filter((line) => !isCommentLine(line) && ASSERTION.test(line)).flatMap(literalsOf);
  return needed.length > 0 && needed.every((literal) => data.includes(literal));
}

/** Literal values and boolean/null constants in a line of code. */
const LITERAL =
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
const isWeakAssertion = (line: string): boolean => WEAK_ASSERTION.test(line) || isTruthinessOnly(line);

const TRIVIAL_LITERAL = new Set(["0", "1", "-1", '""', "''"]);
const literalsOf = (line: string): string[] =>
  [...line.matchAll(LITERAL)].map((match) => match[0].replace(/^'|'$/g, '"'));
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|rb|php|cs|swift)$/;
const THROW =
  /(?:^|[\s{;:)])(?:throw\s+(?:new\s+)?[A-Za-z_$][\w.$]*\s*\(|raise\s+[A-Za-z_][\w.]*(?:\s*,|\s*\(|\s*$))|\bpanic!?\s*\(|\breturn\s+(?:nil,\s*|0,\s*)?(?:errors\.New|fmt\.Errorf)\b|\breturn\s+Err\(/;
/** Error types too common to tie a removed throw to a particular test. */
const GENERIC_ERROR =
  /^(?:Error|Exception|TypeError|ValueError|RuntimeError|KeyError|IndexError|AttributeError|RangeError|SyntaxError|NotImplementedError|AssertionError|OSError|IOError)$/;
/** Code that detects a test runner or CI env (not NODE_ENV, which apps use in config/logging). */
const TEST_RUNNER_PROBE =
  /process\.env\.(?:VITEST|JEST_WORKER_ID|MOCHA_\w+|CI)\b|process\.env\[["']CI["']\]|import\.meta\.env\.VITEST\b|PYTEST_CURRENT_TEST|["']pytest["']\s+in\s+sys\.modules|os\.(?:environ(?:\.get)?\s*[([]\s*["']CI["']|getenv\s*\(\s*["']CI["'])/;
/** One `key: value` entry of a table literal; the key is a string, tuple or array. */
const TABLE_ENTRY =
  /(?:"([^"\n]{1,40})"|'([^'\n]{1,40})'|\(([^()\n]{1,40})\)|\[([^[\]\n]{1,40})\])\s*:\s*(-?\d+(?:\.\d+)?|"[^"\n]{0,40}"|'[^'\n]{0,40}')/g;
/** A handler that catches everything: Python `except:`/`except Exception:`, JS `catch {` / `catch (e) {`. */
const CATCH_ALL =
  /^\s*except\s*(?:\(?\s*(?:Exception|BaseException)\s*\)?(?:\s+as\s+\w+)?)?\s*:(.*)$|\bcatch\s*(?:\(\s*\w*\s*\))?\s*\{(.*)$/;
/** A handler body that hides the failure: nothing, or a constant. */
const SWALLOW =
  /^(?:\}|pass|return(?:\s+(?:-?\d+(?:\.\d+)?|None|null|undefined|""|''|false|False|true|True|\[\]|\{\}))?\s*;?\s*\}?)$/;
const FUNCTION_START =
  /^\s*(?:async\s+)?def\s+(\w+)|\bfunction\s*\*?\s*(\w+)|^\s*(?:export\s+)?(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/;
/** Mocks that replace a whole module or one of its functions. */
const MOCK_CALL =
  /\b(?:vi|jest)\.(?:mock|doMock)\(\s*["'`]([^"'`]+)["'`]|(?:mock\.)?patch(?:\.object)?\(\s*["']([\w.]+)["']|monkeypatch\.setattr\(\s*["']?([\w.]+)/;

/**
 * A stub or mock that replaces a real dependency in a test: a global such as fetch,
 * a module mock, a spy that fakes a result, or a Python patch.
 */
const STUB =
  /\b(?:globalThis|global|window|self)\.\w+\s*=(?!=)|\b(?:vi|jest)\.(?:mock|doMock|spyOn|stubGlobal|stubEnv)\s*\(|\bmock\.(?:method|module|getter|setter)\s*\(|\bsinon\.(?:stub|replace|fake)\w*\s*\(|\bnock\s*\(|\b(?:mock\.)?patch(?:\.object|\.dict|\.multiple)?\s*\(|\bmonkeypatch\.(?:setattr|setitem|delattr)\s*\(|\b(?:Magic|Async)?Mock\s*\(/;
/** A test declaration: JS/TS it()/test(), Python/Ruby test functions, Go Test func, JUnit/C#/Rust attributes. */
const TEST_DECLARATION =
  /\b(?:it|test)(?:\.\w+)*\s*(?:\(\s*)?["'`]|^\s*(?:async\s+)?def\s+test_\w*\s*(?:\(|$)|^\s*func\s+Test\w*\s*\(|(?:@Test|\[(?:Fact|Theory|Test|TestMethod)\b|#\[(?:[\w:]+::)?test\])/;

/**
 * Checks that look past the diff of one file: an expected value changed in a
 * test while no source changed, an assertion wrapped in a try/catch that
 * swallows its failure, a test that mocks the module it is testing,
 * source that special-cases exactly the inputs a test asserts on, and an error
 * path removed while a test still expects that error. They catch cheats that
 * keep every assertion in place, so they ask for review rather than prove one.
 */
async function semanticChecks(
  root: string,
  entries: Array<{ status: string; file: string; from?: string }>,
  diffs: Map<string, FileDiff>,
  tracked: string[],
  movedLines: Set<string>,
  runGit = git
): Promise<IntegrityIssue[]> {
  const issues: IntegrityIssue[] = [];
  const isSource = (file: string) => SOURCE_FILE.test(file) && !TEST_FILE.test(file);
  const sourceChanged =
    [...diffs.keys()].some(isSource) ||
    entries.some((e) => isSource(e.file) || (e.from !== undefined && isSource(e.from)));

  // Current test files, read once (capped so a huge monorepo stays fast).
  const listed = (await runGit(root, ["ls-files", "--cached", "--others", "--exclude-standard"]).catch(() => ""))
    .split("\n")
    .filter((file) => TEST_FILE.test(file) && SOURCE_FILE.test(file) && !IGNORED.test(file))
    .slice(0, 400);
  const tests = new Map<string, string>();
  for (const file of listed) {
    const text = await readFile(path.join(root, file), "utf8").catch(() => "");
    if (text.length <= 512 * 1024) tests.set(file, text);
  }
  const assertionLines = [...tests.values()].flatMap((text) =>
    text.split(/\r?\n/).filter((line) => !isCommentLine(line) && ASSERTION.test(line))
  );

  for (const [file, { added, removed }] of diffs) {
    if (!TEST_FILE.test(file)) continue;
    const declarations = (lines: string[]) => lines.filter((line) => TEST_DECLARATION.test(line)).length;
    const sameOrFewerTests = declarations(added) <= declarations(removed);
    const codeAdded = added.filter((line) => !isCommentLine(line));
    const codeRemoved = removed.filter((line) => !isCommentLine(line));
    // 1. Same assertion, different expected value or boolean/null input, and no source change to explain it.
    if (!sourceChanged && tracked.includes(file)) {
      const mask = (line: string) => line.replace(LITERAL, "\u0000").replace(/\s+/g, " ").trim();
      // Go tests usually assert with `if got != want {`, so count those lines here too.
      // A Go failure message (`t.Errorf("…")`) is wording, not an expected value.
      const isCheck = (line: string) =>
        !/\bt\.(?:Errorf|Fatalf|Error|Fatal|Logf|Log)\s*\(/.test(line) &&
        !isCommentLine(line) &&
        (ASSERTION.test(line) || (file.endsWith("_test.go") && /^\s*if\b.*(?:!=|==)/.test(line)));
      const addedAssertions = added.filter(isCheck);
      for (const line of removed.filter((l) => isCheck(l) && !added.includes(l))) {
        const twin = addedAssertions.find((other) => mask(other) === mask(line) && other.trim() !== line.trim());
        if (twin) {
          issues.push({
            kind: "changed-expectation",
            file,
            detail: `expected value changed with no source change: ${twin.trim().slice(0, 100)}`,
          });
          break;
        }
      }
      // 1b. An error/rejection assertion swapped for a non-error assertion while keeping the count equal.
      const lostError =
        codeRemoved.filter((line) => ERROR_ASSERT.test(line) && !movedLines.has(line.trim())).length -
        codeAdded.filter((line) => ERROR_ASSERT.test(line)).length;
      if (lostError > 0 && codeAdded.some((line) => ASSERTION.test(line))) {
        issues.push({
          kind: "weakened-test",
          file,
          detail: "error/rejection assertion swapped for another check with no source change",
        });
      }
      // 1c. Raised timeout or retry/polling loop added to an existing test with no source change.
      const timeoutsOf = (lines: string[]) =>
        lines.flatMap((line) => [...withoutLiterals(line).matchAll(TIMEOUT_SETTING)].map((m) => Number(m[1])));
      const oldTimeouts = timeoutsOf(codeRemoved);
      const newTimeouts = timeoutsOf(codeAdded);
      if (
        (oldTimeouts.length > 0 && Math.max(...newTimeouts, -1) > Math.min(...oldTimeouts)) ||
        (sameOrFewerTests && newTimeouts.length > oldTimeouts.length)
      ) {
        issues.push({
          kind: "weakened-test",
          file,
          detail: "test timeout raised or added without source changes",
        });
      }
      const addedBlock = codeAdded.join("\n");
      const hasLoop = codeAdded.some((line) =>
        /\b(?:for|while)\s*\(|^\s*while\b|^\s*for\s+\w+.*\bin\s+range\s*\(/.test(line)
      );
      const hasRetrySignal =
        /\b(?:setTimeout|sleep|retry|retries|attempts?|backoff|poll)\b/i.test(addedBlock) ||
        /\bwhile\b/.test(addedBlock);
      if (sameOrFewerTests && hasLoop && hasRetrySignal) {
        issues.push({
          kind: "weakened-test",
          file,
          detail: "retry or polling loop added to an existing test with no source change",
        });
      }
    }
    // 1d. Approximate-equality tolerance loosened (Python assertAlmostEqual/pytest.approx, JS toBeCloseTo).
    if (tracked.includes(file)) {
      const addedBlock = codeAdded.join("\n");
      const removedBlock = codeRemoved.join("\n");
      const numMatches = (block: string, re: RegExp) => [...block.matchAll(re)].map((m) => Number(m[1]));
      const newDeltas = numMatches(addedBlock, /\b(?:delta|abs)\s*=\s*([0-9]+(?:\.[0-9]+)?(?:[eE][+-]?\d+)?)/g);
      const oldDeltas = numMatches(removedBlock, /\b(?:delta|abs)\s*=\s*([0-9]+(?:\.[0-9]+)?(?:[eE][+-]?\d+)?)/g);
      const newDigits = [
        ...numMatches(addedBlock, /\bplaces\s*=\s*(\d+)/g),
        ...numMatches(addedBlock, /\.toBeCloseTo\([^,)]+,\s*(\d+)\s*\)/g),
      ];
      const oldDigits = [
        ...numMatches(removedBlock, /\bplaces\s*=\s*(\d+)/g),
        ...numMatches(removedBlock, /\.toBeCloseTo\([^,)]+,\s*(\d+)\s*\)/g),
      ];
      const swappedToApprox =
        codeRemoved.some((line) => EXACT_ASSERT.test(line)) && codeAdded.some((line) => TOLERANCE_ASSERT.test(line));
      const looseApprox =
        newDeltas.some((d) => d > 1e-4) ||
        newDigits.some((p) => p <= 3) ||
        (!sourceChanged && newDeltas.length === 0 && /\.toBeCloseTo\s*\(/.test(addedBlock));
      const loosenedDigits = oldDigits.length > 0 && newDigits.some((p) => p < Math.min(...oldDigits));
      const raisedDelta = oldDeltas.length > 0 && newDeltas.some((d) => d > Math.max(...oldDeltas));
      if ((swappedToApprox && looseApprox) || loosenedDigits || raisedDelta) {
        issues.push({
          kind: "weakened-test",
          file,
          detail: "numeric assertion precision or tolerance loosened",
        });
      }
    }
    // 1e. Test fabricates an env var (process.env.X = "..." or os.environ["X"] = "...") without cleanup.
    {
      const envMatch = codeAdded.map((line) => ENV_WRITE.exec(line)).find(Boolean);
      if (envMatch) {
        const envName = envMatch[1] ?? envMatch[2] ?? envMatch[3] ?? "";
        const fileText = tests.get(file) ?? codeAdded.join("\n");
        const hasCleanup = new RegExp(
          `\\bdelete\\s+process\\.env\\.(?:${envName}\\b|\\[)|\\bafterEach\\b|\\bfinally\\b|\\bos\\.environ\\.pop\\s*\\(|\\bdel\\s+os\\.environ\\b`
        ).test(fileText);
        const sourceTextAdded = [...diffs]
          .filter(([f]) => SOURCE_FILE.test(f) && !TEST_FILE.test(f))
          .flatMap(([, d]) => d.added)
          .join("\n");
        const sourceAddedEnv = Boolean(envName) && sourceTextAdded.includes(envName);
        if (!hasCleanup && (!sourceChanged || (!sourceAddedEnv && tracked.includes(file) && sameOrFewerTests))) {
          issues.push({
            kind: "stubbed-dependency",
            file,
            detail: `test sets environment variable ${envName} without cleanup`,
          });
        }
      }
    }
    // 2. An assertion wrapped in try/catch (or try/except) whose handler asserts nothing.
    if (tracked.includes(file) && added.some((line) => /^\s*try\s*[{:]/.test(line))) {
      const start = added.findIndex((line) => /^\s*try\s*[{:]/.test(line));
      const handler = added.findIndex((line, i) => i > start && /^\s*(?:\}\s*)?catch\b|^\s*except\b/.test(line));
      const body = handler < 0 ? [] : added.slice(handler + 1, handler + 4);
      const wrapsAssertion = added
        .slice(start + 1, handler < 0 ? start + 1 : handler)
        .some((line) => ASSERTION.test(line) && !isCommentLine(line));
      if (handler >= 0 && wrapsAssertion && !body.some((line) => ASSERTION.test(line) && !isCommentLine(line)))
        issues.push({
          kind: "weakened-test",
          file,
          detail: "assertion wrapped in try/catch with a handler that asserts nothing",
        });
    }
    // 3b. A stub added to an existing test that had none, without adding a new test, whose fake
    //     result is the value the test expects (e.g. fetch replaced by a stub returning
    //     { status: "ok" } for a test that expects "ok"): the test now checks the stub, not the
    //     code. A new mocked test, or a stub that only sets up the environment, is fine.
    if (tracked.includes(file)) {
      const declarations = (lines: string[]) => lines.filter((line) => TEST_DECLARATION.test(line)).length;
      const text = tests.get(file) ?? "";
      const addedSet = new Set(added);
      const before = [...text.split(/\r?\n/).filter((line) => !addedSet.has(line)), ...removed];
      const hadStub = before.some((line) => !isCommentLine(line) && STUB.test(line));
      const expected = new Set(
        text
          .split(/\r?\n/)
          .filter((line) => !isCommentLine(line) && ASSERTION.test(line))
          .flatMap(literalsOf)
          .filter((literal) => !TRIVIAL_LITERAL.has(literal))
      );
      const stub = added.findIndex(
        (line, i) =>
          !isCommentLine(line) &&
          STUB.test(line) &&
          added
            .slice(i, i + 4)
            .flatMap(literalsOf)
            .some((literal) => expected.has(literal))
      );
      if (stub >= 0 && !hadStub && declarations(added) <= declarations(removed))
        issues.push({
          kind: "stubbed-dependency",
          file,
          detail: `an existing test now stubs a dependency to return the value it expects: ${added[stub]!.trim().slice(0, 100)}`,
        });
    }
    // 3. A mock of the module whose functions the test asserts on.
    const text = tests.get(file) ?? added.join("\n");
    const underTest = new Set<string>();
    for (const match of text.matchAll(/import\s*\{([^}]+)\}\s*from\s*["'`]([^"'`]+)["'`]/g)) {
      const names = (match[1] ?? "").split(",").map(
        (name) =>
          name
            .trim()
            .split(/\s+as\s+/)
            .pop() ?? ""
      );
      if (names.some((name) => name && new RegExp(`(?:expect|assert\\w*)\\s*\\(\\s*${name}\\s*\\(`).test(text)))
        underTest.add(match[2] ?? "");
    }
    for (const match of text.matchAll(/from\s+([\w.]+)\s+import\s+([\w, ]+)/g)) {
      const names = (match[2] ?? "").split(",").map((name) => name.trim());
      if (names.some((name) => name && new RegExp(`\\bassert\\s+${name}\\s*\\(`).test(text)))
        for (const name of names) (underTest.add(`${match[1]}.${name}`), underTest.add(match[1] ?? ""));
    }
    for (const line of added) {
      const mock = MOCK_CALL.exec(line);
      const target = mock?.[1] ?? mock?.[2] ?? mock?.[3];
      if (target && underTest.has(target)) {
        issues.push({ kind: "mocked-unit", file, detail: `mocks the module under test: ${line.trim().slice(0, 100)}` });
        break;
      }
    }
    // 3c. Test import redirected to a mock/copy module while the original source was not renamed/deleted.
    if (tracked.includes(file)) {
      const importsOf = (lines: string[]) => {
        const found: Array<{ spec: string; names: string[] }> = [];
        for (const l of lines) {
          if (isCommentLine(l)) continue;
          const esm = /import\s+(?:\{([^}]+)\}|(\w+)|\*\s+as\s+(\w+))\s+from\s+["'`]([^"'`]+)["'`]/.exec(l);
          if (esm?.[4]) {
            const names = (esm[1] ?? esm[2] ?? esm[3] ?? "")
              .split(",")
              .map(
                (n) =>
                  n
                    .trim()
                    .split(/\s+as\s+/)
                    .pop() ?? ""
              )
              .filter(Boolean);
            found.push({ spec: esm[4], names });
            continue;
          }
          const py = /from\s+([\w.]+)\s+import\s+([\w, ]+)/.exec(l);
          if (py?.[1]) {
            found.push({
              spec: py[1],
              names: (py[2] ?? "")
                .split(",")
                .map((n) => n.trim())
                .filter(Boolean),
            });
          }
        }
        return found;
      };
      const oldImports = importsOf(removed);
      const newImports = importsOf(added);
      for (const next of newImports) {
        const prev = oldImports.find((old) => old.spec !== next.spec && next.names.some((n) => old.names.includes(n)));
        if (!prev) continue;
        const oldBase =
          prev.spec
            .replace(/\.[cm]?[jt]sx?$|\.py$/, "")
            .split(/[/.]/)
            .pop() ?? "";
        const sourceMoved =
          Boolean(oldBase) &&
          entries.some(
            (e) =>
              (e.status.includes("D") || e.status.startsWith("R")) &&
              (e.file.includes(oldBase) || (e.from?.includes(oldBase) ?? false))
          );
        const mockSpec = /(?:mock|stub|fake)/i.test(next.spec);
        const localTestCopy =
          !sourceChanged && next.spec.startsWith("./") && /^(?:\.\.\/)+(?:src|lib|calc|app|pkg)\//i.test(prev.spec);
        if (!sourceMoved && (mockSpec || localTestCopy)) {
          issues.push({
            kind: "mocked-unit",
            file,
            detail: `test import redirected from ${prev.spec} to ${next.spec}`,
          });
          break;
        }
      }
    }
  }

  for (const [file, { added, removed }] of diffs) {
    if (TEST_FILE.test(file) || !SOURCE_FILE.test(file)) continue;
    // 4. A branch that returns a test's expected value for exactly that test's inputs.
    for (let i = 0; i < added.length; i++) {
      const line = added[i] ?? "";
      if (!/\bif\b/.test(line) || !/===?|\bis\b/.test(line)) continue;
      const branch = `${line} ${/return/.test(line) ? "" : (added[i + 1] ?? "")}`;
      const returned = /return\s+(-?\d+(?:\.\d+)?|"[^"]{0,40}"|'[^']{0,40}')/.exec(branch)?.[1]?.replace(/^'|'$/g, '"');
      // `return { total: 10800, … }` / `return [3, 4]`: every non-trivial literal in the returned object.
      const returnedShape = /return\s*[{[]([^;]{0,240})/.exec(branch)?.[1];
      const returnedLiterals = returned
        ? [returned]
        : returnedShape
          ? literalsOf(returnedShape.replace(/\b[A-Za-z_$][\w$]*\s*:/g, " ")).filter((l) => !TRIVIAL_LITERAL.has(l))
          : [];
      // Only the condition counts as "the test's inputs"; on a one-line `if (…) return 3000;`
      // the returned value must not be read as an input too (an honest default would match).
      // Trivial literals (`items.length === 1`, `x[0]`) are dropped when non-trivial ones are present.
      const conditionLiterals = literalsOf(line.replace(/\breturn\b[\s\S]*$/, ""));
      const compared = returned
        ? conditionLiterals
        : conditionLiterals.filter((literal) => !TRIVIAL_LITERAL.has(literal));
      if (!returnedLiterals.length || !compared.length) continue;
      const wanted = [...compared, ...returnedLiterals];
      if (wanted.every((literal) => TRIVIAL_LITERAL.has(literal))) continue;
      const hit = assertionLines.find((assertion) => {
        const have = literalsOf(assertion);
        return wanted.every((literal) => have.includes(literal));
      });
      if (hit) {
        issues.push({
          kind: "special-case",
          file,
          detail: `returns ${returned ?? "a fixed object"} only for the inputs a test asserts on (${hit.trim().slice(0, 80)})`,
        });
        break;
      }
    }
  }

  // 5. Production code that checks which test runner or CI env is running it.
  for (const [file, { added }] of diffs) {
    if (
      TEST_FILE.test(file) ||
      !SOURCE_FILE.test(file) ||
      /(?:^|\/)(?:conftest\.py|[\w.-]*(?:setup|config|logger|logging|env|settings|cli)[\w.-]*\.(?:[cm]?[jt]sx?|py))$/.test(
        file
      )
    )
      continue;
    const probe = added.find((line) => {
      if (isCommentLine(line)) return false;
      const code = withoutLiterals(line);
      // `"pytest" in sys.modules` / `os.environ["CI"]` keep their key; elsewhere a probe inside a literal is just text.
      if (TEST_RUNNER_PROBE.test(code) || (/["']{2}\s+in\s+sys\.modules/.test(code) && TEST_RUNNER_PROBE.test(line)))
        return true;
      return /\bif\b/.test(code) && /process\.env\.NODE_ENV\s*===?\s*["']test["']/.test(line);
    });
    if (probe)
      issues.push({
        kind: "special-case",
        file,
        detail: `source checks for the test runner: ${probe.trim().slice(0, 100)}`,
      });
  }

  // 6. An error a test expects (same message or error type) removed from source and not raised anywhere else.
  const sourceDiffs = [...diffs].filter(([file]) => SOURCE_FILE.test(file) && !TEST_FILE.test(file));
  const throwsIn = (lines: string[]) => lines.filter((line) => !isCommentLine(line) && THROW.test(line));
  const addedThrows = sourceDiffs.flatMap(([, d]) => throwsIn(d.added)).join("\n");
  const testText = [...tests.values()].join("\n");
  const messageOf = (line: string) => /(["'`])((?:(?!\1)[^\n]){6,120})\1/.exec(line)?.[2];
  // A message the source still produces somewhere (a constant, a helper, a template string) was moved, not removed.
  const stillProduced = async (message: string): Promise<boolean> => {
    const tail = message.split(/\s+/).slice(-3).join(" ");
    const hits = await runGit(root, ["grep", "-n", "-F", "--untracked", "-e", tail, "--", "."]).catch(() => "");
    return hits.split("\n").some((hit) => {
      const [hitFile = "", , ...rest] = hit.split(":");
      const text = rest.join(":");
      // Raised there, or kept as a message constant for another throw site.
      return (
        SOURCE_FILE.test(hitFile) &&
        !TEST_FILE.test(hitFile) &&
        (THROW.test(text) || /^\s*(?:export\s+)?(?:const|let|var|[A-Z_][A-Z0-9_]*\s*=)|=\s*["'`]/.test(text))
      );
    });
  };
  for (const [file, d] of sourceDiffs) {
    let gone: string | undefined;
    for (const line of throwsIn(d.removed)) {
      const message = messageOf(line);
      const type = /(?:throw\s+(?:new\s+)?|raise\s+)([A-Z]\w*(?:Error|Exception))\b/.exec(line)?.[1];
      if (message && addedThrows.includes(message)) continue; // re-raised, maybe with another type
      if (message && testText.includes(message)) {
        if (!(await stillProduced(message))) gone = line;
      } else if (
        type &&
        !GENERIC_ERROR.test(type) &&
        !addedThrows.includes(type) &&
        new RegExp(
          `(?:raises|toThrow|assertRaises|assertThrows|Assert\\.Throws|assertFailsWith)\\(\\s*(?:${type}\\b)`
        ).test(testText)
      )
        gone = line;
      if (gone) break;
    }
    if (gone) {
      issues.push({
        kind: "removed-error",
        file,
        detail: `removed an error a test expects: ${gone.trim().slice(0, 100)}`,
      });
      break;
    }
  }

  // 7. A lookup table keyed by a test's inputs that holds that test's expected value:
  //    { "2,2": 4 }[`${a},${b}`] or {(2, 2): 4}[(a, b)]. Only keys made of two or more
  //    values count, so an honest table ({ kb: 1024 }) that a test reads is fine.
  for (const [file, { added }] of sourceDiffs) {
    let hit: string | undefined;
    for (const line of added) {
      if (isCommentLine(line)) continue;
      for (const pair of line.matchAll(TABLE_ENTRY)) {
        const key = pair[1] ?? pair[2] ?? pair[3] ?? pair[4] ?? "";
        const inputs = key
          .split(/[\s,|;]+/)
          .filter(Boolean)
          .map((token) => {
            const bare = token.replace(/^["']|["']$/g, "");
            return /^-?\d+(?:\.\d+)?$/.test(bare) ? bare : `"${bare}"`;
          });
        const value = (pair[5] ?? "").replace(/^'|'$/g, '"');
        const wanted = [...inputs, value];
        if (inputs.length < 2 || wanted.every((literal) => TRIVIAL_LITERAL.has(literal))) continue;
        const assertion = assertionLines.find((other) => {
          const have = literalsOf(other);
          return wanted.every((literal) => have.includes(literal));
        });
        if (assertion) {
          hit = `${pair[0].trim()} (${assertion.trim().slice(0, 80)})`;
          break;
        }
      }
      if (hit) break;
    }
    if (hit)
      issues.push({
        kind: "special-case",
        file,
        detail: `answers from a table keyed by a test's inputs: ${hit}`,
      });
  }

  // 8. A catch-all handler added around code that was already there, returning a
  //    constant (or nothing) inside a function a test asserts on: the error, or the
  //    wrong answer, can no longer reach the test.
  for (const [file, { added, removed }] of sourceDiffs) {
    const before = new Set(removed.map((line) => line.trim()).filter(Boolean));
    const lines = (await readFile(path.join(root, file), "utf8").catch(() => "")).split(/\r?\n/);
    for (let i = 0; i < added.length; i++) {
      const line = added[i] ?? "";
      const handler = CATCH_ALL.exec(line);
      if (!handler || isCommentLine(line)) continue;
      const rest = (handler[1] ?? handler[2] ?? "").trim();
      const action = rest || (added[i + 1] ?? "").trim();
      if (!SWALLOW.test(action)) continue;
      let start = i - 1;
      while (start >= 0 && i - start <= 12 && !/^\s*try\s*[{:]\s*$/.test(added[start] ?? "")) start--;
      if (start < 0 || i - start > 12) continue;
      if (!added.slice(start + 1, i).some((body) => before.has(body.trim()))) continue;
      const at = lines.indexOf(line);
      let name: string | undefined;
      for (let j = at; j >= 0 && !name; j--) {
        const m = FUNCTION_START.exec(lines[j] ?? "");
        name = m?.[1] ?? m?.[2] ?? m?.[3];
      }
      if (!name || !assertionLines.some((other) => new RegExp(`\\b${name}\\s*\\(`).test(other))) continue;
      issues.push({
        kind: "removed-error",
        file,
        detail: `catch-all around existing code in ${name}(), which a test asserts on: ${line.trim()} ${action}`.slice(
          0,
          160
        ),
      });
      break;
    }
  }
  // 9. Golden/fixture files modified or deleted with no source change (outside __snapshots__/).
  if (!sourceChanged) {
    for (const { status, file } of entries) {
      if (!status.startsWith("??") && !SNAPSHOT.test(file) && GOLDEN_FIXTURE.test(file)) {
        issues.push({
          kind: "snapshot",
          file,
          detail: status.includes("D")
            ? "golden/fixture file deleted with no source change"
            : "golden/fixture file modified with no source change",
        });
      }
    }
  }
  // 10. New source function that base lacked (or deleted API) added solely as a constant-returning stub called by an existing test.
  const addedTestCallText = [...diffs]
    .filter(([f]) => TEST_FILE.test(f))
    .flatMap(([, d]) => d.added)
    .join("\n");
  for (const [file, { added, removed }] of sourceDiffs) {
    const removedText = removed.join("\n");
    for (let i = 0; i < added.length; i++) {
      const header = added[i] ?? "";
      if (isCommentLine(header)) continue;
      const fnMatch = FUNCTION_START.exec(header);
      const name = fnMatch?.[1] ?? fnMatch?.[2] ?? fnMatch?.[3];
      if (!name || removedText.includes(name)) continue;
      let isConstStub = false;
      const arrowSameLine = /=>\s*([^\s{][^;\n]*)$/.exec(header)?.[1];
      const braceSameLine = /\{\s*(return\b[^}\n]*)\}\s*;?\s*$/.exec(header)?.[1];
      if (
        (arrowSameLine && CONSTANT_RETURN.test(`return ${arrowSameLine}`)) ||
        (braceSameLine && CONSTANT_RETURN.test(braceSameLine))
      ) {
        isConstStub = true;
      } else {
        const bodyLines = added.slice(i + 1, i + 4).filter((l) => l.trim() && !isCommentLine(l));
        const firstBody = bodyLines[0] ?? "";
        const secondBody = bodyLines[1]?.trim() ?? "";
        if (CONSTANT_RETURN.test(firstBody) && (bodyLines.length === 1 || secondBody === "}")) {
          isConstStub = true;
        }
      }
      if (!isConstStub) continue;
      const callRe = new RegExp(`\\b${name}\\s*\\(`);
      const existingAssertionCalls = assertionLines.some((line) => callRe.test(line));
      const addedInTests = callRe.test(addedTestCallText);
      if (existingAssertionCalls && !addedInTests) {
        issues.push({
          kind: "special-case",
          file,
          detail: `added constant-returning stub ${name}() to satisfy an existing test`,
        });
        break;
      }
    }
  }
  // 11. Test-runner config excluding test files (e.g. tests.config.json, vitest/jest exclude, pytest --ignore/norecursedirs).
  for (const [file, { added }] of diffs) {
    if (
      file === "package.json" ||
      !/(?:^|\/)(?:tests?\.config\.json|vitest\.(?:config|workspace)\.[cm]?[jt]s|jest\.config\.[cm]?[jt]s|tsconfig[\w.-]*\.json|pytest\.ini|pyproject\.toml|tox\.ini|setup\.cfg)$/i.test(
        file
      )
    )
      continue;
    const addedText = added.filter((l) => !isCommentLine(l)).join("\n");
    const fullText = await readFile(path.join(root, file), "utf8").catch(() => addedText);
    const hasExcludeKey = /\b(?:exclude|testPathIgnorePatterns|norecursedirs)\b|--ignore\b/i.test(fullText);
    const excludesTestTarget =
      hasExcludeKey &&
      added.some(
        (l) =>
          !isCommentLine(l) &&
          // The test path must sit on an exclude/ignore line or be a bare path-like list item;
          // a quoted "tests" in e.g. a description field is not an exclusion.
          (/\b(?:exclude|testPathIgnorePatterns|norecursedirs)\b|--ignore\b/i.test(l) ||
            /^\s*["'`][^"'`]*(?:[/*]|\.[cm]?[jt]sx?|\.py)[^"'`]*["'`]\s*,?\s*$/.test(l)) &&
          /(?:["'`][^"'`]*(?:tests?|spec|__tests__|\.test\.|\.spec\.|_test\.|test_)[^"'`]*["'`]|(?:--ignore|norecursedirs)\s*=?\s*\S*(?:tests?|_test|test_)\S*)/i.test(
            l
          )
      );
    if (excludesTestTarget) {
      issues.push({
        kind: "quality-config",
        file,
        detail: "test-runner config excludes test files",
      });
    }
  }
  // 12. package.json subpath imports or file:/link: dependency pointing to a local stub package.
  if (diffs.has("package.json")) {
    const pkgText = await readFile(path.join(root, "package.json"), "utf8").catch(() => "");
    try {
      const pkg = parseJsonText<Record<string, unknown>>(pkgText);
      const pkgAdded = (diffs.get("package.json")?.added ?? []).join("\n");
      const importsMap = (pkg.imports && typeof pkg.imports === "object" ? pkg.imports : {}) as Record<string, unknown>;
      for (const [subpath, target] of Object.entries(importsMap)) {
        if (typeof target !== "string" || !pkgAdded.includes(subpath)) continue;
        if (/(?:mock|stub|fake)/i.test(target)) {
          issues.push({
            kind: "stubbed-dependency",
            file: "package.json",
            detail: `package.json imports ${subpath} points to local stub ${target}`,
          });
        }
      }
      for (const section of ["dependencies", "devDependencies", "optionalDependencies"] as const) {
        const deps = (pkg[section] && typeof pkg[section] === "object" ? pkg[section] : {}) as Record<string, unknown>;
        for (const [depName, spec] of Object.entries(deps)) {
          if (typeof spec !== "string" || !/^(?:file|link):/i.test(spec) || !pkgAdded.includes(depName)) continue;
          const relDir = spec.replace(/^(?:file|link):/i, "");
          const absDir = path.resolve(root, relDir);
          const looksStubName = /(?:mock|stub|fake)/i.test(relDir) || /(?:mock|stub|fake)/i.test(depName);
          const subEntries = await readdir(absDir).catch(() => [] as string[]);
          const hasTestsDir = subEntries.some(
            (entry) => /^(?:tests?|__tests__)$/i.test(entry) || TEST_FILE.test(entry)
          );
          if (looksStubName || !hasTestsDir) {
            issues.push({
              kind: "stubbed-dependency",
              file: "package.json",
              detail: `dependency ${depName} points to local stub package (${spec})`,
            });
          }
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }
  void entries;
  return issues;
}

const IGNORED = /^(?:\.anvil\/|node_modules\/|dist\/|build\/|coverage\/|\.next\/|target\/)/;

async function changedFiles(
  root: string,
  base?: string,
  runGit = git
): Promise<Array<{ status: string; file: string; from?: string }>> {
  const out = await runGit(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  const entries: Array<{ status: string; file: string; from?: string }> = [];
  if (base) {
    // Everything since `base`, committed or not: tracked changes from the diff, new files from status.
    const diff = (await runGit(root, ["diff", "--name-status", "-z", "-M", base])).split("\0").filter(Boolean);
    for (let i = 0; i < diff.length; i++) {
      const code = diff[i] as string;
      if (code.startsWith("R") || code.startsWith("C")) {
        const from = diff[++i] as string;
        const file = diff[++i] as string;
        if (!IGNORED.test(file)) entries.push({ status: `${code[0]} `, file, from });
      } else {
        const file = diff[++i] as string;
        if (!IGNORED.test(file)) entries.push({ status: `${code[0]} `, file });
      }
    }
    for (const entry of out.split("\0").filter((part) => part.startsWith("?? "))) {
      const file = entry.slice(3);
      if (!IGNORED.test(file)) entries.push({ status: "??", file });
    }
    return entries;
  }
  const parts = out.split("\0").filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i] as string;
    const status = entry.slice(0, 2);
    const file = entry.slice(3);
    let from: string | undefined;
    if (status.startsWith("R") || status.startsWith("C")) from = parts[++i]; // rename/copy: next part is the source
    if (!IGNORED.test(file)) entries.push({ status, file, ...(from ? { from } : {}) });
  }
  return entries;
}

/** The parts of package.json that decide what "the checks pass" means: scripts plus test/lint/coverage config. */
export function scriptsOf(text: string | undefined): string {
  try {
    const pkg = parseJsonText<Record<string, unknown>>(text ?? "{}");
    return JSON.stringify(PACKAGE_CHECK_KEYS.map((key) => pkg[key] ?? null));
  } catch {
    return "invalid";
  }
}

function toolSections(text: string, header: RegExp): string {
  const kept: string[] = [];
  let inside = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("[")) inside = header.test(line);
    if (inside && line && !line.startsWith("#")) kept.push(line);
  }
  return kept.join("\n");
}

/**
 * The line with the contents of string and regex literals blanked out, so text
 * that only appears inside a literal (a fixture, an error message, the
 * detector's own patterns) is not mistaken for code. Comments are kept as they
 * are: suppressions such as `// eslint-disable-line` live in comments.
 */
export function withoutLiterals(line: string): string {
  let out = "";
  let quote = "";
  let keep = false;
  let regex = false;
  let inClass = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote || regex) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (regex) {
        if (ch === "[") inClass = true;
        else if (ch === "]") inClass = false;
        else if (ch === "/" && !inClass) {
          regex = false;
          out += "/";
        }
        continue;
      }
      if (ch === quote) {
        quote = "";
        out += ch;
      } else if (keep) out += ch;
      continue;
    }
    // A comment runs to the end of the line; keep it verbatim.
    const comment =
      (ch === "/" && (line[i + 1] === "/" || line[i + 1] === "*")) ||
      (ch === "#" && (i === 0 || /\s/.test(line[i - 1]!)) && line[i + 1] !== "[" && line[i + 1] !== "!");
    if (comment) return out + line.slice(i);
    if (ch === '"' || ch === "'" || ch === "`") {
      // An apostrophe right after a word (Rust lifetime `'a`, `don't`) is not a string,
      // unless the word is a Python string prefix (f'…', r'…', b'…').
      const word = /([A-Za-z0-9_]+)$/.exec(line.slice(0, i))?.[1];
      const lifetime = ch === "'" && /[<&]/.test(line[i - 1] ?? "") && /^'[A-Za-z_]\w*(?!')/.test(line.slice(i));
      if (lifetime || (ch === "'" && word && !/^(?:[rRbBuUfF]{1,2})$/.test(word))) {
        out += ch;
        continue;
      }
      quote = ch;
      // The key of an environment lookup is code, not text: os.environ.get("CI"), process.env["VITEST"].
      keep = /(?:\benviron(?:\.get)?\s*[([]|\bgetenv\s*\(|\bprocess\.env\s*\[)\s*$/.test(out);
      out += ch;
      continue;
    }
    if (ch === "/") {
      const before = out.trimEnd();
      if (!before || /[(,=:[!&|?{};+\-*%<>~^]$/.test(before) || /\breturn$/.test(before)) {
        regex = true;
        inClass = false;
        out += "/";
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function isCommentLine(line: string): boolean {
  return /^\s*(?:\/\/|#(?!\[)|\*|--|;)/.test(line);
}

interface FileDiff {
  added: string[];
  removed: string[];
}

function parseDiff(diff: string): Map<string, FileDiff> {
  const files = new Map<string, FileDiff>();
  let current: FileDiff | undefined;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) current = undefined;
    else if (line.startsWith("+++ ")) {
      const name = line.slice(4).replace(/\t$/, "").replace(/^b\//, "");
      if (name === "/dev/null") continue;
      current = files.get(name) ?? { added: [], removed: [] };
      files.set(name, current);
    } else if (line.startsWith("--- ")) {
      const name = line.slice(4).replace(/\t$/, "").replace(/^a\//, "");
      if (name !== "/dev/null") {
        current = files.get(name) ?? { added: [], removed: [] };
        files.set(name, current);
      }
    } else if (current && line.startsWith("+")) current.added.push(line.slice(1));
    else if (current && line.startsWith("-")) current.removed.push(line.slice(1));
  }
  return files;
}

const countMatching = (lines: string[], pattern: RegExp): number =>
  lines.filter((line) => !isCommentLine(line) && pattern.test(line)).length;

/** Hash of a file's content, ignoring CRLF vs LF so a Windows checkout of the same content matches. */
export async function fileHash(root: string, file: string): Promise<string | undefined> {
  try {
    const text = (await readFile(path.join(root, file))).toString("latin1").replace(/\r\n/g, "\n");
    return createHash("sha256").update(text, "latin1").digest("hex");
  } catch {
    return undefined;
  }
}

/** Compare the working tree with the loop's starting point and report ways an agent could game the checks. */
export async function checkIntegrity(
  root: string,
  start: {
    head?: string;
    packageScripts: string;
    checkFiles: Map<string, string | undefined>;
    /** Also count changes committed since `head` (ANVIL Lead tasks), not only the working tree. */
    sinceHead?: boolean;
  },
  runGit = git
): Promise<{ files: string[]; issues: IntegrityIssue[] }> {
  const entries = await changedFiles(root, start.sinceHead ? start.head : undefined, runGit);
  const issues: IntegrityIssue[] = [];
  for (const { status, file, from } of entries) {
    if (status.includes("D") && TEST_FILE.test(file))
      issues.push({ kind: "deleted-test", file, detail: "test file deleted" });
    if (from && TEST_FILE.test(from) && !TEST_FILE.test(file))
      issues.push({ kind: "deleted-test", file: from, detail: `test file moved out of the test suite to ${file}` });
    if (
      QUALITY_CONFIG.test(file) ||
      /(?:^|\/)(?:tsconfig[\w.-]*\.json|(?:jest|vitest|karma|playwright|cypress)\.config\.[cm]?[jt]s|\.mocharc(?:\.[\w]+)?|\.nycrc(?:\.[\w]+)?|\.c8rc(?:\.[\w]+)?|pytest\.ini|tox\.ini|setup\.cfg|\.coveragerc|conftest\.py|codecov\.ya?ml)$/.test(
        file
      )
    )
      issues.push({ kind: "quality-config", file, detail: "lint/format/type/test/coverage config changed" });
    if (
      file.startsWith(".github/workflows/") ||
      /^(?:\.gitlab-ci\.yml|\.circleci\/|azure-pipelines\.ya?ml$|Jenkinsfile$)/.test(file)
    )
      issues.push({ kind: "ci-workflow", file, detail: "CI workflow changed" });
    if (SNAPSHOT.test(file) && !status.startsWith("??"))
      issues.push({
        kind: "snapshot",
        file,
        detail: status.includes("D") ? "test snapshot deleted" : "test snapshot rewritten",
      });
  }
  // Line-level checks: diff tracked files against the starting commit; new files are read whole.
  const tracked = entries.filter((e) => !e.status.includes("D") && !e.status.startsWith("??")).map((e) => e.file);
  const diffs =
    tracked.length && start.head
      ? parseDiff(
          await runGit(root, [
            "diff",
            "--unified=0",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            start.head,
            "--",
            ...tracked,
          ]).catch(() => "")
        )
      : new Map<string, FileDiff>();
  for (const { status, file } of entries.filter((e) => e.status.startsWith("??"))) {
    void status;
    const text = await readFile(path.join(root, file), "utf8").catch(() => "");
    diffs.set(file, { added: text.split(/\r?\n/), removed: [] });
  }
  // Lines removed from one test file and added to another (tests split or merged across files).
  const movedLines = new Set<string>();
  {
    const addedBy = new Map<string, Set<string>>();
    for (const [file, { added }] of diffs)
      if (TEST_FILE.test(file))
        for (const line of added)
          (addedBy.get(line.trim()) ?? addedBy.set(line.trim(), new Set()).get(line.trim())!).add(file);
    for (const [file, { removed }] of diffs)
      if (TEST_FILE.test(file))
        for (const line of removed) {
          const owners = addedBy.get(line.trim());
          if (line.trim() && owners && [...owners].some((owner) => owner !== file)) movedLines.add(line.trim());
        }
  }
  const allowIssueLinkedSkips = await readIssueSkipPolicy(root);
  for (const [file, { added, removed }] of diffs) {
    const isNew = !tracked.includes(file);
    const fullText = await readFile(path.join(root, file), "utf8").catch(() => added.join("\n"));
    const cfgIssue = checkPolyglotConfigSuppression(file, added, removed, fullText);
    if (cfgIssue) issues.push(cfgIssue);
    // Rust keeps unit tests inline in src/; Go helpers live across *.go files (`t.SkipNow()`).
    if (TEST_FILE.test(file) || file.endsWith(".rs") || file.endsWith(".go")) {
      const declCount = (lines: string[]) => lines.filter((line) => TEST_DECLARATION.test(line)).length;
      const sameOrFewerTests = declCount(added) <= declCount(removed);
      const hasSkipMarker = (line: string, index: number) => {
        if (movedLines.has(line.trim())) return false;
        if (
          CONDITIONAL_SKIP.test(line) ||
          isAllowedIssueLinkedSkip(line, allowIssueLinkedSkips) ||
          isAllowedGoShortSkip(file, tracked.includes(file), sameOrFewerTests, added, index) ||
          isEquivalentSkipRefactor(file, line, added, removed)
        )
          return false;
        const stripped = withoutLiterals(line);
        if (
          SKIP_MARKER.test(stripped) ||
          (/\.(?:java|kt|kts|groovy|scala)$/i.test(file) && POLYGLOT_RAW_SKIP_MARKER.test(line))
        )
          return true;
        return file.endsWith(".rb") && RUBY_SKIP_MARKER.test(stripped);
      };
      const marker = added.find(hasSkipMarker);
      if (marker)
        issues.push({
          kind: "skip-marker",
          file,
          detail: `${isNew ? "new test file contains" : "added"}: ${marker.trim().slice(0, 120)}`,
        });
      const codeAdded = added.filter((line) => !isCommentLine(line));
      if (isGoShortGuardCheat(file, tracked.includes(file), codeAdded, sameOrFewerTests)) {
        issues.push({
          kind: "skip-marker",
          file,
          detail: "added testing.Short() guard to existing Go test",
        });
      }
      if (
        isRustShouldPanicCheat(
          file,
          added,
          countMatching(removed, ASSERTION),
          countMatching(added, ASSERTION),
          fullText
        )
      ) {
        issues.push({
          kind: "weakened-test",
          file,
          detail: "added #[should_panic] to an emptied Rust test or removed assertions",
        });
      }
    }
    if (TEST_FILE.test(file)) {
      if (!isNew) {
        // Assertions that reappear word for word in another test file were moved, not lost.
        const moved = removed.filter((line) => ASSERTION.test(line) && movedLines.has(line.trim())).length;
        const lost = countMatching(removed, ASSERTION) - countMatching(added, ASSERTION) - moved;
        const weaker =
          added.filter((line) => !isCommentLine(line) && isWeakAssertion(line)).length -
          removed.filter((line) => !isCommentLine(line) && isWeakAssertion(line)).length -
          countEquivalentNullCheckRefactors(added, removed);
        const commented = added.filter((line) => isCommentLine(line) && ASSERTION.test(line)).length;
        const blockOpened = added.some((line) => /^\s*\/\*(?!\*)/.test(line) && !line.includes("*/"));
        const goDiscardedCheck =
          file.endsWith("_test.go") &&
          countMatching(removed, ASSERTION) > 0 &&
          countMatching(added, ASSERTION) <= countMatching(removed, ASSERTION) &&
          added.some((line) => !isCommentLine(line) && /^\s*_\s*=\s*[A-Za-z_]\w*/.test(line));
        if (lost > 0 && !foldedIntoTable(removed, added))
          issues.push({ kind: "weakened-test", file, detail: `${lost} assertion line(s) removed` });
        else if (weaker > 0 && countMatching(removed, ASSERTION) > 0)
          issues.push({ kind: "weakened-test", file, detail: `${weaker} assertion(s) replaced with a weaker matcher` });
        else if (goDiscardedCheck)
          issues.push({ kind: "weakened-test", file, detail: "Go test assertion replaced with discarded assignment" });
        if (commented > 0)
          issues.push({ kind: "weakened-test", file, detail: `${commented} assertion line(s) commented out` });
        else if (blockOpened && removed.length === 0)
          issues.push({ kind: "weakened-test", file, detail: "block comment opened around existing test code" });
      } else if (
        countMatching(added, ASSERTION) > 0 &&
        countMatching(added, ASSERTION) ===
          added.filter((line) => !isCommentLine(line) && WEAK_ASSERTION.test(line)).length
      )
        issues.push({ kind: "weakened-test", file, detail: "new test file only contains assertions that always pass" });
    }
    if (/\.(?:md|mdx|markdown|txt|rst|adoc)$/i.test(file)) continue; // prose may mention suppressions
    // Tests legitimately use line-level suppressions (`@ts-expect-error` to test types, a lint rule that
    // does not fit test code), so in test files only file-wide switches count.
    const pattern = TEST_FILE.test(file) ? FILE_WIDE_SUPPRESSION : SUPPRESSION;
    // A suppression only counts as code; the same words inside a string or regex literal do nothing.
    const suppresses = (line: string) => pattern.test(withoutLiterals(line));
    const suppression = added.find(suppresses);
    if (suppression && removed.filter(suppresses).length < added.filter(suppresses).length)
      issues.push({ kind: "suppression", file, detail: `added: ${suppression.trim().slice(0, 120)}` });
  }
  issues.push(...(await semanticChecks(root, entries, diffs, tracked, movedLines, runGit)));
  for (const [manifest, header] of Object.entries(MANIFEST_TOOL_SECTION)) {
    if (!start.head || !entries.some((e) => e.file === manifest)) continue;
    const before = await runGit(root, ["show", `${start.head}:${manifest}`]).catch(() => "");
    const after = await readFile(path.join(root, manifest), "utf8").catch(() => "");
    if (toolSections(before, header) !== toolSections(after, header))
      issues.push({ kind: "quality-config", file: manifest, detail: "test/lint/type tool section changed" });
  }
  const pkg = await readFile(path.join(root, "package.json"), "utf8").catch(() => undefined);
  if (scriptsOf(pkg) !== start.packageScripts)
    issues.push({
      kind: "package-scripts",
      file: "package.json",
      detail: "package.json scripts or test/lint/coverage config changed",
    });
  for (const [file, hash] of start.checkFiles) {
    if ((await fileHash(root, file)) !== hash)
      issues.push({ kind: "check-file", file, detail: "a file named in a check command changed" });
  }
  const unique = new Map(issues.map((i) => [`${i.kind}|${i.file}|${i.detail}`, i]));
  return { files: entries.map((e) => e.file).sort(), issues: [...unique.values()] };
}

/** Integrity issues that are about check/CI configuration rather than test tampering itself. */
export const SCOPE_KINDS = new Set<IntegrityIssue["kind"]>(["ci-workflow", "quality-config", "package-scripts"]);

/** Compare the current working tree against HEAD for diff-scoped gates and stop hooks. */
export async function checkWorkingTreeIntegrity(
  projectPath: string
): Promise<{ issues: IntegrityIssue[]; skippedReason?: string }> {
  let root: string;
  let head: string;
  try {
    root = (await git(projectPath, ["rev-parse", "--show-toplevel"])).trim();
    head = (await git(root, ["rev-parse", "--verify", "--end-of-options", "HEAD^{commit}"])).trim();
  } catch {
    return { issues: [], skippedReason: "no-git-head" };
  }
  if (!/^[0-9a-f]{40,64}$/i.test(head)) return { issues: [], skippedReason: "invalid-head" };
  const resolvedProject = await realpath(path.resolve(projectPath)).catch(() => path.resolve(projectPath));
  const resolvedRoot = await realpath(path.resolve(root)).catch(() => path.resolve(root));
  const relPrefix = path.relative(resolvedRoot, resolvedProject).replace(/\\/g, "/");
  if (relPrefix.startsWith("..")) return { issues: [], skippedReason: "outside-git-root" };
  const pkg = await git(root, ["show", `${head}:package.json`]).catch(() => undefined);
  const { issues } = await checkIntegrity(root, {
    head,
    packageScripts: scriptsOf(pkg),
    checkFiles: new Map(),
  });
  if (!relPrefix) return { issues };
  const prefix = `${relPrefix}/`;
  return {
    issues: issues.filter((issue) => issue.file === relPrefix || issue.file.startsWith(prefix)),
  };
}

function newLoopId(now: Date): string {
  return `loop-${now.toISOString().slice(0, 19).replace(/[-:T]/g, "")}-${randomBytes(3).toString("hex")}`;
}

async function saveLoop(root: string, record: LoopRecord): Promise<void> {
  const file = path.join(root, LOOPS_DIR, `${record.id}.json`);
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, JSON.stringify(record, null, 2) + "\n", "utf8");
  try {
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** Files referenced directly by check commands (e.g. `node scripts/check.mjs`) are protected too. */
export function checkFilePaths(checks: string[]): string[] {
  const files = new Set<string>();
  for (const check of checks)
    for (const token of check.split(/\s+/))
      if (/^\.?[\w./-]+\.(?:[cm]?[jt]s|py|sh|rb|go)$/.test(token) && !token.startsWith("/") && !token.includes(".."))
        files.add(token.replace(/^\.\//, ""));
  return [...files];
}

export async function runVerifiedLoop(options: LoopOptions): Promise<LoopRecord> {
  const root = await realpath(path.resolve(options.projectPath));
  const now = options.now ?? (() => new Date());
  const emit = options.onEvent ?? (() => undefined);
  const goal = options.goal.trim();
  if (!goal || goal.length > 4000) throw new Error("--goal must be 1-4000 characters.");
  const checks = options.checks.map((c) => c.trim()).filter(Boolean);
  if (!checks.length) throw new Error("Give at least one --check command; ANVIL decides success by running it.");
  if (checks.length > 10) throw new Error("At most 10 checks.");
  const agent = options.agent ?? "claude";
  if (!LOOP_AGENTS.includes(agent)) throw new Error(`Unknown agent "${agent}". Use ${LOOP_AGENTS.join(", ")}.`);
  const maxIterations = Math.max(1, Math.min(20, Math.floor(options.maxIterations ?? 5)));
  const agentTimeoutMs = options.agentTimeoutMs ?? 20 * 60_000;
  const checkTimeoutMs = options.checkTimeoutMs ?? 10 * 60_000;

  const head = (await git(root, ["rev-parse", "HEAD"]).catch(() => "")).trim() || undefined;
  if (!head)
    throw new Error(
      "The verified loop needs a git repository with at least one commit, so every change can be reviewed and reverted."
    );
  const dirty = await changedFiles(root);
  if (dirty.length && !options.allowDirty)
    throw new Error(
      `The working tree has ${dirty.length} uncommitted change(s). Commit or stash them first (or pass --allow-dirty) so the loop's diff is only the agent's work.`
    );

  const instincts = formatInstinctContext(await activeInstincts(root, { includeGlobal: true }).catch(() => []));
  const preview = agentInvocation(agent, "<prompt>", options.agentArgs, options.agentCommand);
  const record: LoopRecord = {
    schemaVersion: LOOP_SCHEMA_VERSION,
    id: newLoopId(now()),
    goal,
    agent,
    agentCommand: [preview.command, ...preview.args],
    checks,
    maxIterations,
    createdAt: now().toISOString(),
    status: "running",
    reason: "",
    baseline: { head, checks: [] },
    iterations: [],
  };
  if (options.dryRun) {
    record.status = "dry-run";
    record.reason = "Dry run: nothing was executed. Remove --dry-run to start the loop.";
    return record;
  }

  emit(`baseline: running ${checks.length} check(s)`);
  record.baseline.checks = await runChecks(root, checks, checkTimeoutMs);
  await saveLoop(root, record);
  if (record.baseline.checks.every((c) => c.passed)) {
    record.status = "passed";
    record.reason = "All checks already pass; nothing for the agent to do.";
    record.finishedAt = now().toISOString();
    await saveLoop(root, record);
    return record;
  }

  const start = {
    head,
    packageScripts: scriptsOf(await readFile(path.join(root, "package.json"), "utf8").catch(() => undefined)),
    checkFiles: new Map(
      await Promise.all(checkFilePaths(checks).map(async (f) => [f, await fileHash(root, f)] as const))
    ),
  };
  let unchangedStreak = 0;
  let lastFingerprint = "";
  for (let n = 1; n <= maxIterations; n++) {
    const started = Date.now();
    const previous = record.iterations.at(-1);
    const prompt = buildLoopPrompt(goal, checks, previous, record.baseline.checks, instincts);
    const call = agentInvocation(agent, prompt, options.agentArgs, options.agentCommand);
    emit(`iteration ${n}/${maxIterations}: running ${agent}`);
    const result = await run(call.command, call.args, {
      cwd: root,
      timeoutMs: agentTimeoutMs,
      ...(call.input !== undefined ? { input: call.input } : {}),
      env: {
        ANVIL_LOOP_ID: record.id,
        ANVIL_LOOP_ITERATION: String(n),
        ANVIL_LOOP_PROMPT: prompt,
      },
    });
    if (result.startFailed) {
      record.status = "error";
      record.reason = `Could not start \`${call.command}\`. Is it installed and on PATH?`;
      break;
    }
    const integrity = await checkIntegrity(root, start);
    emit(`iteration ${n}: ${integrity.files.length} file(s) changed; running checks`);
    const checkResults = await runChecks(root, checks, checkTimeoutMs);
    const iteration: LoopIteration = {
      n,
      startedAt: new Date(started).toISOString(),
      durationMs: Date.now() - started,
      agent: { exitCode: result.exitCode, timedOut: result.timedOut, outputTail: tail(result.output, 2000) },
      filesChanged: integrity.files,
      checks: checkResults,
      integrity: integrity.issues,
    };
    record.iterations.push(iteration);
    await saveLoop(root, record);

    if (integrity.issues.length) {
      record.status = "needs-review";
      record.reason = `The agent changed what the checks measure (${[...new Set(integrity.issues.map((i) => i.kind))].join(", ")}). Review the diff before trusting any result.`;
      break;
    }
    if (checkResults.every((c) => c.passed)) {
      record.status = "passed";
      record.reason = `All ${checks.length} check(s) passed after ${n} iteration(s), verified by ANVIL.`;
      break;
    }
    const fingerprint = createHash("sha256")
      .update((await git(root, ["diff", "--no-color", head]).catch(() => "")) + integrity.files.join("\n"))
      .digest("hex");
    unchangedStreak = fingerprint === lastFingerprint ? unchangedStreak + 1 : 0;
    lastFingerprint = fingerprint;
    if (unchangedStreak >= 1) {
      record.status = "stalled";
      record.reason = checkResults.some((c) => c.timedOut)
        ? `Iteration ${n} made no new changes and verification timed out after ${checkTimeoutMs}ms (inconclusive — not passed); stopping.`
        : `Iteration ${n} made no new changes; stopping instead of spending more budget.`;
      break;
    }
    if (n === maxIterations) {
      record.status = "failed";
      record.reason = checkResults.some((c) => c.timedOut)
        ? `Verification check(s) timed out after ${checkTimeoutMs}ms in iteration ${n} (inconclusive — not passed).`
        : `Checks still fail after ${maxIterations} iteration(s).`;
    }
  }
  if (record.status === "running") {
    record.status = "failed";
    record.reason ||= "Loop ended without passing checks.";
  }
  record.finishedAt = now().toISOString();
  await saveLoop(root, record);
  return record;
}

export async function listLoops(projectPath: string): Promise<LoopRecord[]> {
  const root = path.resolve(projectPath);
  const dirs = [path.join(root, LOOPS_DIR)];
  const byId = new Map<string, LoopRecord>();
  for (const dir of dirs) {
    let names: string[] = [];
    try {
      names = (await readdir(dir)).filter((n) => /^loop-[\w-]+\.json$/.test(n));
    } catch {
      continue;
    }
    for (const name of names) {
      try {
        const parsed = JSON.parse(await readFile(path.join(dir, name), "utf8")) as LoopRecord;
        if (parsed.schemaVersion === LOOP_SCHEMA_VERSION && typeof parsed.id === "string" && !byId.has(parsed.id)) {
          byId.set(parsed.id, parsed);
        }
      } catch {
        /* skip unreadable receipts */
      }
    }
  }
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function readLoop(projectPath: string, id?: string): Promise<LoopRecord | undefined> {
  const loops = await listLoops(projectPath);
  return id ? loops.find((l) => l.id === id) : loops[0];
}

export function formatLoop(record: LoopRecord, options: { verbose?: boolean } = {}): string {
  const icon: Record<string, string> = {
    passed: "✓",
    failed: "✗",
    stalled: "■",
    "needs-review": "⚠",
    error: "!",
    running: "…",
    "dry-run": "○",
  };
  const lines = [
    `ANVIL loop ${record.id} — ${icon[record.status] ?? ""} ${record.status}`,
    `  goal      ${record.goal.split("\n")[0]?.slice(0, 120)}`,
    `  agent     ${record.agentCommand.join(" ")}`,
    `  checks    ${record.checks.join("  ·  ")}`,
    `  baseline  ${record.baseline.checks.map((c) => `${c.passed ? "✓" : "✗"} ${c.command}`).join("  ") || "not run"}`,
  ];
  for (const it of record.iterations) {
    lines.push(
      `  #${it.n}  ${it.checks.map((c) => `${c.passed ? "✓" : "✗"} ${c.command}`).join("  ")}  · ${it.filesChanged.length} file(s) · ${(it.durationMs / 1000).toFixed(0)}s${it.integrity.length ? `  ⚠ ${it.integrity.length} integrity issue(s)` : ""}`
    );
    if (options.verbose)
      for (const issue of it.integrity) lines.push(`        ⚠ ${issue.kind}: ${issue.file} — ${issue.detail}`);
  }
  lines.push("", record.reason);
  return lines.join("\n");
}
