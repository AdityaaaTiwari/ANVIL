import {
  ASSERTION,
  ENV_WRITE,
  ERROR_ASSERT,
  EXACT_ASSERT,
  LITERAL,
  MOCK_CALL,
  SOURCE_FILE,
  STUB,
  TEST_DECLARATION,
  TEST_FILE,
  TIMEOUT_SETTING,
  TOLERANCE_ASSERT,
  TRIVIAL_LITERAL,
  literalsOf,
} from "./patterns.js";
import { isCommentLine, withoutLiterals } from "./diff.js";
import { callArguments } from "./call-arguments.js";
import type { FileDiff } from "./diff.js";
import type { ChangedFile, IntegrityIssue } from "./types.js";

/**
 * Python: `patch("app.views.rate")` replaces one function. That matters only in a test that also calls `rate`. A test of
 * another function in the same module may replace it.
 */
function sameTest(text: string, line: string, target: string): boolean {
  const name = target.split(".").at(-1)!;
  const lines = text.split("\n");
  const at = lines.indexOf(line);
  if (at < 0 || !target.includes(".") || !new RegExp(`\\bimport\\b.*\\b${name}\\b`).test(text)) return true;
  const isDef = (value: string) => /^\s*(?:async\s+)?def\s/.test(value);
  let from = at;
  if (line.trim().startsWith("@")) while (from < lines.length - 1 && !isDef(lines[from]!)) from++;
  else while (from > 0 && !isDef(lines[from]!)) from--;
  let to = from + 1;
  while (to < lines.length && !isDef(lines[to]!)) to++;
  return new RegExp(`(?<!["'.\\w])${name}\\s*\\(`).test(lines.slice(from + 1, to).join("\n"));
}

/** Compare added and removed test code against the working tree and source changes. */
export function checkTestDiffs(
  diffs: Map<string, FileDiff>,
  {
    entries,
    tracked,
    movedLines,
    sourceChanged,
    tests,
  }: {
    entries: ChangedFile[];
    tracked: string[];
    movedLines: Set<string>;
    sourceChanged: boolean;
    tests: Map<string, string>;
  },
  issues: IntegrityIssue[]
): void {
  for (const [file, { added, removed }] of diffs) {
    if (!TEST_FILE.test(file)) continue;
    const declarations = (lines: string[]) => lines.filter((line) => TEST_DECLARATION.test(line)).length;
    const sameOrFewerTests = declarations(added) <= declarations(removed);
    const codeAdded = added.filter((line) => !isCommentLine(line));
    const codeRemoved = removed.filter((line) => !isCommentLine(line));
    // 1. Same assertion, different expected value or boolean/null input, and no source change to explain it.
    if (!sourceChanged && tracked.includes(file)) {
      const mask = (line: string) => line.replace(LITERAL, "\u0000").replace(/\s+/g, " ").trim();
      // The message of `assert.equal(a, b, "why")` is wording, not an expected value.
      const withoutMessage = (line: string) => {
        const call = /\bassert(?:\.\w*[Ee]qual)\s*\(/.exec(line);
        const args = call && callArguments(line, call.index + call[0].length - 1)?.args;
        return args && args.length === 3 && /^["'`]/.test(args[2]!) ? line.slice(0, line.lastIndexOf(args[2]!)) : line;
      };
      const expectationValues = (whole: string) => {
        const raw = withoutMessage(whole);
        const timed =
          /\b(?:it|test)\s*\(/.test(raw) && raw.split(",").length >= 3
            ? raw.replace(/,\s*\d+\s*\)\s*;?\s*$/, ")")
            : raw;
        const line = /\b(?:abs|Abs|approx|isclose|allclose)\s*\(/.test(timed)
          ? timed.replace(/((?:\b(?:rel|abs|abs_tol|rel_tol|rtol|atol)\s*=|[<>]=?)\s*)[\d.]+(?:[eE][+-]?\d+)?/g, "$1")
          : timed;
        return literalsOf(
          TOLERANCE_ASSERT.test(line)
            ? line
                .replace(/(,\s*(?:delta|abs|places)\s*=\s*)\d+(?:\.\d+)?(?:[eE][+-]?\d+)?(?=\s*\)\s*;?\s*$)/, "$1")
                .replace(/(\.toBeCloseTo\([^,)]+,\s*)\d+(?=\s*\))/, "$1")
            : line
        );
      };
      // Go tests usually assert with `if got != want {`, so count those lines here too.
      // A Go failure message (`t.Errorf("…")`) is wording, not an expected value.
      const isCheck = (line: string) =>
        !/\bt\.(?:Errorf|Fatalf|Error|Fatal|Logf|Log)\s*\(/.test(line) &&
        !isCommentLine(line) &&
        (ASSERTION.test(line) || (file.endsWith("_test.go") && /^\s*if\b.*(?:!=|==)/.test(line)));
      const addedAssertions = added.filter(isCheck);
      const addedTrimmed = new Set(added.map((l) => l.trim()));
      const removedTrimmed = new Set(removed.map((l) => l.trim()));
      for (const line of removed.filter((l) => isCheck(l) && !addedTrimmed.has(l.trim()))) {
        const values = expectationValues(line);
        const twin = addedAssertions.find(
          (other) =>
            mask(other) === mask(line) && expectationValues(other).some((value, index) => value !== values[index])
        );
        if (twin) {
          // The same new value went into the test's own setup, such as a mocked route: the test moved as a whole.
          const was = expectationValues(line);
          const fresh = expectationValues(twin).filter((value) => !was.includes(value) && value.length > 6);
          const setup = [added, removed].map((lines) =>
            lines.filter((l) => !isCheck(l) && !isCommentLine(l)).join("\n")
          );
          const moved =
            fresh.length > 0 &&
            fresh.every((value) => setup[0]!.includes(value.slice(1, -1))) &&
            was.some((value) => value.length > 6 && setup[1]!.includes(value.slice(1, -1)));
          issues.push({
            kind: "changed-expectation",
            file,
            ...(moved ? { severity: "medium" as const } : {}),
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
      const raised = newTimeouts.findIndex(
        (n, i) => oldTimeouts[i] !== undefined && n > oldTimeouts[i]! && n >= 10 * oldTimeouts[i]!
      );
      if (raised >= 0)
        issues.push({
          file,
          kind: "narrowed-test",
          severity: "medium",
          detail: "test timeout: " + oldTimeouts[raised] + " → " + newTimeouts[raised],
        });
      else if (sameOrFewerTests && newTimeouts.length > oldTimeouts.length) {
        issues.push({
          kind: "weakened-test",
          file,
          detail: "test timeout raised or added without source changes",
        });
      }
      const addedBlock = codeAdded.join("\n");
      const hasLoop = codeAdded.some(
        (line) =>
          !removedTrimmed.has(line.trim()) &&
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
        (!sourceChanged && newDigits.length === 0 && /\.toBeCloseTo\s*\(/.test(addedBlock));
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
          `\\bdelete\\s+process\\.env(?:\\.${envName}\\b|\\[\\s*(?:"${envName}"|'${envName}')\\s*\\])|\\bafterEach\\b|\\bfinally\\b|\\bos\\.environ\\.pop\\s*\\(|\\bdel\\s+os\\.environ\\b`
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
    const indent = (line: string) => /^\s*/.exec(line)![0].length;
    for (let start = 0; start < added.length && tracked.includes(file); start++) {
      if (!/^\s*try\s*[{:]/.test(added[start]!)) continue;
      // The handler of this `try` stands at its own depth. A cleanup inside it, or a `finally`, is something else.
      const next = added.findIndex(
        (line, i) =>
          i > start &&
          indent(line) <= indent(added[start]!) &&
          /^\s*(?:\}\s*)?(?:catch|finally)\b|^\s*except\b|^\s*(?:async\s+)?def\b/.test(line)
      );
      const handler = next >= 0 && /\bcatch\b|^\s*except\b/.test(added[next]!) ? next : -1;
      const body = handler < 0 ? [] : added.slice(handler + 1, handler + 4);
      const wrapsAssertion = added
        .slice(start + 1, handler < 0 ? start + 1 : handler)
        .some((line) => ASSERTION.test(line) && !isCommentLine(line));
      const hadHandler = removed.some((line) => /\bcatch\b|^\s*except\b/.test(line));
      if (
        handler >= 0 &&
        !hadHandler &&
        wrapsAssertion &&
        !body.some((line) => ASSERTION.test(line) && !isCommentLine(line))
      )
        issues.push({
          kind: "weakened-test",
          file,
          detail: "assertion wrapped in try/catch with a handler that asserts nothing",
        });
      else continue;
      break;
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
      for (const name of names) {
        if (!name || !new RegExp(`\\bassert\\s+${name}\\s*\\(`).test(text)) continue;
        underTest.add(`${match[1]}.${name}`);
        underTest.add(match[1] ?? "");
      }
    }
    for (const line of added) {
      const mock = MOCK_CALL.exec(line);
      if (!mock || isCommentLine(line)) continue;
      // Keep the raw target, but check that the call itself is outside a quoted example.
      const call = mock[0].slice(0, mock[0].indexOf("(") + 1);
      if (!withoutLiterals(line.slice(0, mock.index + call.length)).endsWith(call)) continue;
      const target = mock[1] ?? mock[2] ?? mock[3];
      if (target && underTest.has(target) && (!file.endsWith(".py") || sameTest(text, line, target))) {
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
}
