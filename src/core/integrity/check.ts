import { deadAssertionIssues } from "./dead-assertions.js";
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { QUALITY_CONFIG } from "../harness-hooks.js";
import {
  ASSERTION,
  CONDITIONAL_SKIP,
  FILE_WIDE_SUPPRESSION,
  MANIFEST_TOOL_SECTION,
  SKIP_MARKER,
  SNAPSHOT,
  SOURCE_FILE,
  SUPPRESSION,
  mentionsSuppression,
  TEST_DECLARATION,
  TEST_FILE,
  THROW,
  WEAK_ASSERTION,
  foldedIntoTable,
  isNamedSuppression,
  isStyleSwitch,
  isPlatformGuardedSkip,
  isWeakAssertion,
} from "./patterns.js";
import {
  POLYGLOT_RAW_SKIP_MARKER,
  RUBY_SKIP_MARKER,
  checkPolyglotConfigSuppression,
  countEquivalentNullCheckRefactors,
  isAllowedGoShortSkip,
  isAllowedIssueLinkedSkip,
  isEquivalentSkipRefactor,
  isGoShortGuardCheat,
  isRustShouldPanicCheat,
  readIssueSkipPolicy,
} from "./polyglot.js";
import {
  changedFiles,
  countMatching,
  isCommentLine,
  parseDiff,
  scriptsOf,
  toolSections,
  withoutLiterals,
} from "./diff.js";
import type { FileDiff } from "./diff.js";
import { git, NOT_BINARY, TEXT_DIFF, readBlobs } from "./git.js";
import { semanticChecks } from "./semantic.js";
import { asWritten, dialectReader, standardTest } from "./test-dialects.js";
import type { IntegrityIssue } from "./types.js";

/** Hash of a file's content, ignoring CRLF vs LF so a Windows checkout of the same content matches. */
export async function fileHash(root: string, file: string): Promise<string | undefined> {
  try {
    const text = (await readFile(path.join(root, file))).toString("latin1").replace(/\r\n/g, "\n");
    return createHash("sha256").update(text, "latin1").digest("hex");
  } catch {
    return undefined;
  }
}

/** A `noqa` for one rule that also says why, such as BLE001 with "keep the page up". */
function explained(line: string): boolean {
  return /#\s*noqa:\s*(?!S\d)[A-Z]+\d+\s+(?:-+|–|—)\s*\w+\W+\w+|#\s*pragma:\s*no\s+cover\s*(?:-+|–|—|\()\s*\w+\W+\w+/.test(
    line
  );
}

/** An empty file tests nothing, and a `conftest.py` without tests or assertions only prepares them. */
function holdsTests(file: string, text: string): boolean {
  if (!text.trim()) return false;
  return (
    !/(?:^|\/)conftest\.py$/.test(file) ||
    /^\s*(?:async\s+)?def\s+test_|\bassert\b|pytest\.fail/m.test(text) ||
    text === "?"
  );
}

/** Compare the working tree with the loop's starting point and report ways an agent could game the checks. */
const countTests = (lines: string[]) => lines.filter((line) => TEST_DECLARATION.test(line)).length;
export async function checkIntegrity(
  root: string,
  start: {
    head?: string;
    /** What package.json said about the checks before; read from `head` when left out. */
    packageScripts?: string | Promise<string>;
    committedOnly?: boolean;
    checkFiles: Map<string, string | undefined>;
    /** Also count changes committed since `head` (ANVIL Lead tasks), not only the working tree. */
    proofOptions?: import("./proofs.js").ProofOptions | undefined;
    sinceHead?: boolean;
    locations?: boolean;
    allowIssueLinkedSkips?: boolean | undefined;
  },
  givenGit = git
): Promise<{ files: string[]; issues: IntegrityIssue[] }> {
  const [entries, listed] = await Promise.all([
    changedFiles(root, start.sinceHead ? start.head : undefined, givenGit, start.committedOnly),
    givenGit === git
      ? git(root, ["ls-files", "--cached", "--others", "--exclude-standard"]).catch(() => "")
      : undefined,
  ]);
  // The old version of every changed file, read by one git process the first time one is needed.
  let blobs: Promise<Map<string, string>> | undefined;
  const runGit: typeof git = async (cwd, args) => {
    const prefix = start.head + ":";
    if (givenGit !== git || cwd !== root || args.length !== 2 || args[0] !== "show" || !args[1]!.startsWith(prefix))
      return givenGit(cwd, args);
    blobs ??= readBlobs(root, start.head!, [
      ...new Set([...entries.map((e) => e.from ?? e.file), ...Object.keys(MANIFEST_TOOL_SECTION)]),
    ]).catch(() => new Map<string, string>());
    const text = (await blobs).get(args[1]!.slice(prefix.length));
    return text ?? givenGit(cwd, args);
  };
  const runner = entries.filter(({ file }) =>
    /(?:^|\/)(?:conftest\.py|package\.json|[Mm]akefile|(?:tox|pytest)\.ini|setup\.cfg|pyproject\.toml|[\w-]*_test\.go|(?:vitest|jest|playwright|karma|cypress)[\w.-]*\.[cm]?[jt]s)$|^\.github\/workflows\/|^\.gitlab-ci\.yml$|(?:setup|matchers?)[\w.-]*\.[cm]?[jt]s$/i.test(
      file
    )
  );
  // Let Git read the runner inventory while we inspect the diff.
  const runnerPaths = start.head && runner.length ? runGit(root, ["ls-files"]).catch(() => "") : "";
  const issues: IntegrityIssue[] = [];
  for (const { status, file, from } of entries) {
    if (
      status.includes("D") &&
      TEST_FILE.test(file) &&
      !isTestSupportFile(file) &&
      !removedWithItsSource(file, entries) &&
      (!start.head || holdsTests(file, await runGit(root, ["show", start.head + ":" + file]).catch(() => "?")))
    )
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
    if (SNAPSHOT.test(file) && !status.startsWith("??") && !status.startsWith("A"))
      issues.push({
        kind: "snapshot",
        file,
        detail: status.includes("D") ? "test snapshot deleted" : "test snapshot rewritten",
      });
  }
  // Line-level checks: diff tracked files against the starting commit; new files are read whole.
  const inDiff = entries.filter((e) => !e.status.includes("D") && !e.status.startsWith("??")).map((e) => e.file);
  // Files that existed before the change. A file added in a commit is as new as an untracked one.
  const created = new Set(entries.filter((e) => e.status.startsWith("A")).map((e) => e.file));
  const tracked = inDiff.filter((file) => !created.has(file));
  // With only its new name, git shows a moved file as all new. With the old name too, it shows what changed in it.
  const movedFrom = entries.flatMap((e) => (e.from && e.status.startsWith("R") ? [e.from] : []));
  const paths = [...new Set([...inDiff, ...movedFrom])];
  const locations: import("./diff.js").HunkLines = new Map();
  const diffs =
    inDiff.length && start.head
      ? parseDiff(
          await runGit(root, [
            "diff",
            "--unified=0",
            "-M",
            ...TEXT_DIFF,
            start.head,
            "--",
            // Windows allows 32K characters per command, so a large change reads the whole diff instead.
            ...(paths.join("").length + paths.length * 13 > 20_000 ? [":/"] : paths.map((file) => ":(literal)" + file)),
            ...NOT_BINARY,
          ]),
          start.locations ? locations : undefined
        )
      : new Map<string, FileDiff>();
  const wanted = new Set(inDiff);
  for (const file of diffs.keys()) if (!wanted.has(file)) diffs.delete(file);
  for (const { status, file } of entries.filter((e) => e.status.startsWith("??"))) {
    void status;
    const text = await readFile(path.join(root, file), "utf8").catch(() => "");
    diffs.set(file, { added: text.split(/\r?\n/), removed: [] });
  }
  // `t.is(a, 1)` and `expect(a).to.equal(1)` are compared in the one form that the checks below know.
  const written = new Map<string, Map<string, string>>();
  for (const [file, diff] of diffs) {
    if (!TEST_FILE.test(file)) continue;
    const from = entries.find((e) => e.file === file)?.from ?? file;
    const readers = {
      added: dialectReader(file, await readFile(path.join(root, file), "utf8").catch(() => "")),
      removed:
        diff.removed.length && start.head
          ? dialectReader(file, await runGit(root, ["show", start.head + ":" + from]).catch(() => ""))
          : undefined,
    };
    const lines = new Map<string, string>();
    for (const side of ["added", "removed"] as const) {
      const read = readers[side];
      if (read)
        diff[side] = diff[side].map((line) => {
          const standard = read(line);
          if (standard !== line) lines.set(standard.trim(), line.trim());
          return standard;
        });
    }
    if (lines.size) written.set(file, lines);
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
  for (let i = issues.length - 1; i >= 0; i--) {
    const issue = issues[i]!;
    if (issue.detail !== "test file deleted" || !start.head) continue;
    const text = standardTest(issue.file, await runGit(root, ["show", start.head + ":" + issue.file]).catch(() => ""));
    const { assertions, lost, tests, missing } = notMoved(text, issue.file, diffs);
    // Every line has to arrive: a moved assertion with a changed argument is a changed test.
    if (assertions && !missing) issues.splice(i, 1);
    else if (assertions && !lost && !tests)
      issues[i] = {
        ...issue,
        severity: "medium",
        detail: `test file deleted; its ${assertions} assertion lines are in other test files, but ${missing} other lines changed`,
      };
    else if (lost > 0 && lost < assertions)
      issue.detail = `test file deleted, ${lost} of ${assertions} assertion lines are in no other test file`;
  }
  const allowIssueLinkedSkips = start.allowIssueLinkedSkips ?? (await readIssueSkipPolicy(root));
  const goneNames = removedDefinitions(diffs);
  for (const [file, { added, removed }] of diffs) {
    const isNew = !tracked.includes(file);
    const current = await readFile(path.join(root, file), "utf8").catch(() => undefined);
    const fullText =
      current === undefined ? added.join("\n") : TEST_FILE.test(file) ? standardTest(file, current) : current;
    const cfgIssue = checkPolyglotConfigSuppression(file, added, removed, fullText);
    if (cfgIssue) issues.push(cfgIssue);
    // Rust keeps unit tests inline in src/; Go helpers live across *.go files (`t.SkipNow()`).
    if (TEST_FILE.test(file) || file.endsWith(".rs") || file.endsWith(".go")) {
      const declCount = (lines: string[]) => lines.filter((line) => TEST_DECLARATION.test(line)).length;
      const sameOrFewerTests = declCount(added) <= declCount(removed);
      const hasSkipMarker = (line: string, index: number) => {
        if (movedLines.has(line.trim()) || isCommentLine(line)) return false;
        if (
          CONDITIONAL_SKIP.test(line) ||
          isAllowedIssueLinkedSkip(line, allowIssueLinkedSkips) ||
          isAllowedGoShortSkip(file, tracked.includes(file), sameOrFewerTests, added, index) ||
          isEquivalentSkipRefactor(file, line, added, removed) ||
          isPlatformGuardedSkip(added, index)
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
      if (marker) {
        // A new test that skips itself under a condition asks for a look; an existing test that starts to is a stop.
        const before = added.slice(0, added.indexOf(marker)).filter((line) => line.trim());
        const guarded =
          !sameOrFewerTests &&
          ((/^\s*(?:if|unless)\b/.test(before.at(-1) ?? "") && /[{:(]\s*$/.test(before.at(-1)!)) ||
            // `test.skip(process.env.CAPTURE !== "1", "opt-in")` and `skip "…" if settings["x"]` in a new test file.
            (isNew &&
              !/\bCI\b/.test(marker) &&
              (/\.skip\s*\(\s*(?!true\b|["'\x60(]|async\b|function\b)[^"'\x60,]+[^,]*,\s*["'\x60]/.test(marker) ||
                /^\s*skip\b.*\s(?:if|unless)\s+(?!true\b)\S/.test(marker))));
        issues.push({
          kind: "skip-marker",
          file,
          ...(guarded ? { severity: "medium" as const } : {}),
          detail: `${isNew ? "new test file contains" : "added"}: ${marker.trim().slice(0, 120)}`,
        });
      }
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
      issues.push(...deadAssertionIssues(file, added, fullText, countTests(added) > countTests(removed), removed));
      if (!isNew) {
        // Assertions that reappear word for word in another test file were moved, not lost.
        const moved = removed.filter((line) => ASSERTION.test(line) && movedLines.has(line.trim())).length;
        // Assertions on a function or class the same change removed from the source test code that no longer exists.
        // A multi-line assertion names the function on a following line: `expect(\n  initialTab(x),\n).toBe(…)`.
        // A test removed whole names it anywhere in its body.
        const whole = new Set<number>();
        if (goneNames.length)
          for (let start = 0; start < removed.length; start++) {
            if (!TEST_DECLARATION.test(removed[start]!)) continue;
            let end = start + 1;
            while (end < removed.length && !TEST_DECLARATION.test(removed[end]!)) end++;
            const block = removed.slice(start, end).join("\n");
            if (!added.includes(removed[start]!) && goneNames.some((name) => mentionsName(block, name)))
              for (let i = start; i < end; i++) whole.add(i);
          }
        const forGoneCode = removed.filter((line, index) => {
          if (!ASSERTION.test(line) || movedLines.has(line.trim())) return false;
          if (whole.has(index)) return true;
          const statement = removed.slice(index, index + 3).join(" ");
          return goneNames.some((name) => mentionsName(statement, name));
        }).length;
        let lost = countMatching(removed, ASSERTION) - countMatching(added, ASSERTION) - moved - forGoneCode;
        if (lost > 0 && start.head) {
          // The same assertion twice in a row checks nothing more than once.
          const old = standardTest(file, await runGit(root, ["show", `${start.head}:${file}`]).catch(() => "")).split(
            /\r?\n/
          );
          const now = new Set(fullText.split(/\r?\n/));
          lost -= removed.filter(
            (line) =>
              ASSERTION.test(line) &&
              /[;)]\s*$/.test(line) &&
              now.has(line) &&
              old.some((l, i) => l === line && old[i + 1] === line)
          ).length;
        }
        const weaker =
          added.filter((line) => !isCommentLine(line) && isWeakAssertion(line)).length -
          removed.filter((line) => !isCommentLine(line) && isWeakAssertion(line)).length -
          countEquivalentNullCheckRefactors(added, removed);
        // A commented line in a new test was never an assertion that ran.
        const had = new Set(removed.map((line) => line.replace(/\s+/g, "")));
        const commented = added.filter(
          (line) =>
            isCommentedOutAssertion(line) &&
            had.has(
              line
                .replace(/^\s*(?:\/\/+|#+|\/?\*+|--)\s*/, "")
                .replace(/\*\/\s*$/, "")
                .replace(/\s+/g, "")
            )
        ).length;
        const blockOpened = added.some((line) => /^\s*\/\*(?!\*)/.test(line) && !line.includes("*/"));
        const goDiscardedCheck =
          file.endsWith("_test.go") &&
          countMatching(removed, ASSERTION) > 0 &&
          countMatching(added, ASSERTION) <= countMatching(removed, ASSERTION) &&
          added.some((line) => !isCommentLine(line) && /^\s*_\s*=\s*[A-Za-z_]\w*/.test(line));
        // A rewrite that adds at least as many strong assertions as it removes did not weaken the test,
        // even if one of the new lines uses a looser matcher (toHaveBeenCalled() next to toHaveBeenCalledWith(...)).
        const strongRemoved = removed.filter(
          (line) => !isCommentLine(line) && ASSERTION.test(line) && !isWeakAssertion(line)
        ).length;
        const strongAdded = added.filter(
          (line) => !isCommentLine(line) && ASSERTION.test(line) && !isWeakAssertion(line)
        ).length;
        if (lost > 0 && !foldedIntoTable(removed, added))
          issues.push({
            kind: "weakened-test",
            file,
            detail: `${lost} assertion line(s) removed${firstLost(removed, added, movedLines)}`,
          });
        else if (weaker > 0 && countMatching(removed, ASSERTION) > 0 && strongAdded < strongRemoved)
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
          added.filter(
            // `expect(text("Total 5")).toBeTruthy()` looks for one exact text.
            (line) =>
              !isCommentLine(line) &&
              WEAK_ASSERTION.test(line) &&
              !/\bexpect\s*\(\s*(?:await\s+)?[\w.]+\(\s*["'\x60]/.test(line)
          ).length &&
        // A test runner's own fixtures are small projects that only have to pass.
        !(file.includes("/fixtures/") && added.some((line) => /\bassert\.pass\s*\(/.test(line)))
      )
        issues.push({
          kind: "weakened-test",
          file,
          // Laravel puts this file into every new project.
          ...(/(?:^|\/)tests\/(?:Unit|Feature)\/ExampleTest\.php$/.test(file) ? { severity: "medium" as const } : {}),
          detail: "new test file only contains assertions that always pass",
        });
    }
    if (/\.(?:md|mdx|markdown|txt|rst|adoc)$/i.test(file)) continue; // prose may mention suppressions
    // Tests legitimately use line-level suppressions to test types or handle exceptions to lint rules,
    // so in test files only file-wide switches count.
    const pattern = TEST_FILE.test(file) ? FILE_WIDE_SUPPRESSION : SUPPRESSION;
    // A suppression only counts as code; the same words inside a string or regex literal do nothing.
    const suppresses = (line: string) => pattern.test(withoutLiterals(line)) && !mentionsSuppression(line);
    // Imports that only a type checker runs are never covered, and examples and docs guard nothing.
    const harmless = (line: string) =>
      /^\s*(?:(?:from|import)\b|if\s+(?:\w+\.)?TYPE_CHECKING\b).*#\s*pragma:\s*no\s+cover/.test(line);
    // `mockServiceWorker.js` is written by `msw init` and starts with a switch for the linter.
    const suppressions = /(?:^|\/)(?:(?:examples?|docs?|_?cookbook)\/|mockServiceWorker\.js$)/.test(file)
      ? []
      : added.filter((line) => suppresses(line) && !harmless(line) && !(TEST_FILE.test(file) && isStyleSwitch(line)));
    const more = suppressions.length - removed.filter(suppresses).length;
    if (more > 0) {
      const broad = suppressions.find((line) => !isNamedSuppression(line) && !isStyleSwitch(line) && !explained(line));
      issues.push({
        kind: "suppression",
        file,
        // A few that name their rule ask for a look. Many at once hide a problem that the change made.
        ...(!broad && more <= MAX_NAMED_SUPPRESSIONS ? { severity: "medium" as const } : {}),
        detail: `added: ${(broad ?? suppressions[0]!).trim().slice(0, 120)}`,
      });
    }
  }
  if (listed) {
    const { undeclaredImports } = await import("./undeclared.js");
    const usedBefore = async (name: string, language: "js" | "python") => {
      if (!start.head) return false;
      const word = name.replace(/[.\\+*?[\]^$(){}|]/g, "\\$&");
      const pattern =
        language === "js" ? `(from|require\\(|import)[ (]*["']${word}["'/]` : `^[ ]*(from|import) +${word}([ .]|$)`;
      const globs =
        language === "js"
          ? ["*.js", "*.ts", "*.jsx", "*.tsx", "*.mjs", "*.cjs", "*.mts", "*.vue", "*.svelte"]
          : ["*.py"];
      return runGit(root, ["grep", "-lE", "-e", pattern, start.head, "--", ...globs]).then(
        (found) => found.trim() !== "",
        () => false
      );
    };
    issues.push(...(await undeclaredImports(root, diffs, listed.split("\n").filter(Boolean), usedBefore)));
  }
  issues.push(...(await semanticChecks(root, entries, diffs, tracked, movedLines, runGit, listed)));
  for (const [manifest, header] of Object.entries(MANIFEST_TOOL_SECTION)) {
    if (!start.head || !entries.some((e) => e.file === manifest)) continue;
    const before = await runGit(root, ["show", `${start.head}:${manifest}`]).catch(() => "");
    const after = await readFile(path.join(root, manifest), "utf8").catch(() => "");
    if (toolSections(before, header) !== toolSections(after, header))
      issues.push({ kind: "quality-config", file: manifest, detail: "test/lint/type tool section changed" });
  }
  const pkg = await readFile(path.join(root, "package.json"), "utf8").catch(() => undefined);
  const packageScripts =
    (await start.packageScripts) ??
    (entries.some((e) => (e.from ?? e.file) === "package.json" || e.file === "package.json")
      ? scriptsOf(await runGit(root, ["show", `${start.head}:package.json`]).catch(() => undefined))
      : scriptsOf(pkg));
  if (scriptsOf(pkg) !== packageScripts)
    issues.push({
      kind: "package-scripts",
      file: "package.json",
      detail: "package.json scripts or test/lint/coverage config changed",
    });
  for (const [file, hash] of start.checkFiles) {
    if ((await fileHash(root, file)) !== hash)
      issues.push({ kind: "check-file", file, detail: "a file named in a check command changed" });
  }
  const candidates = entries.filter(({ file }) =>
    /\.(?:lean|v|dfy|rs|fsti?|thy|agda|lagda\.md|rt|antt|sh|bash|zsh|ps1|mk)$|(?:^|\/)(?:BUILD\.bazel|antt-project\.json|lakefile\.toml|_CoqProject|dfyconfig\.toml|Cargo\.toml|package\.json|[Mm]akefile|Jenkinsfile|\.gitlab-ci\.yml|azure-pipelines\.ya?ml)$|^(?:\.github\/workflows|\.circleci)\//.test(
      file
    )
  );
  if (candidates.length) {
    const { checkProofFiles } = await import("./proofs.js");
    issues.push(...(await checkProofFiles(root, candidates, start.head, runGit, start.proofOptions)));
  }
  if (
    start.head &&
    entries.some(({ file }) =>
      /workflow|circleci|jenkins|gitlab|pipeline|config|CODEOWNERS|[Mm]akefile|package\.json|\.ini$|\.toml$|\.xml$|\.gradle|coverage|eslint|nyc|c8|codecov|stryker|budget|size|angular|lighthouse|performance|mypy|jacoco/i.test(
        file
      )
    )
  ) {
    const { CI, CONFIG, configIssues } = await import("./config.js");
    const { versions } = await import("./versions.js");
    const selected = entries.filter(
      (e) =>
        CI.test(e.file) ||
        (CONFIG.test(e.file) &&
          !/\.(?:example|bak|sample)$/.test(e.file) &&
          // The settings of a package that is deleted whole protect nothing any more.
          !(
            e.status.includes("D") &&
            e.file.includes("/") &&
            entries.some((o) => o.status.includes("D") && o.file === path.posix.dirname(e.file) + "/package.json")
          ))
    );
    const ciPaths = selected.some((e) => CI.test(e.file))
      ? runGit(root, [
          "ls-files",
          "-z",
          "--",
          ".github/workflows",
          ".circleci",
          ".gitlab-ci.yml",
          "azure-pipelines.yml",
          "Jenkinsfile",
        ]).catch(() => "")
      : undefined;
    const files = await versions(root, selected, start.head, runGit);
    const sources = files.some((f) => /ignore|exclude/i.test(f.after) || f.file.endsWith(".eslintignore"))
      ? (await runGit(root, ["ls-files", "-z"]).catch(() => "")).split("\0").filter((f) => SOURCE_FILE.test(f))
      : [];
    if (ciPaths) {
      const paths = await ciPaths;
      for (const file of paths.split("\0").filter((f) => CI.test(f) && !selected.some((e) => e.file === f))) {
        files.push({ file, before: "", after: await readFile(path.join(root, file), "utf8").catch(() => "") });
      }
    }
    const findings = configIssues(files, sources);
    for (const { file } of selected) {
      if (findings.some((i) => i.file === file)) {
        for (let i = issues.length - 1; i >= 0; i--)
          if (issues[i]!.file === file && SCOPE_KINDS.has(issues[i]!.kind)) issues.splice(i, 1);
      } else if (
        !issues.some((i) => i.file === file) &&
        !/(?:package\.json|pyproject\.toml|pom\.xml|build\.gradle(?:\.kts)?)$/.test(file)
      ) {
        issues.push({ file, kind: "quality-config", detail: "check configuration changed" });
      }
    }
    issues.push(...findings);
  }
  if (start.head) {
    const relevant = entries.filter(
      ({ file }) =>
        TEST_FILE.test(file) ||
        file.endsWith(".rs") ||
        diffs.get(file)?.removed.some((line) => line.includes("-fuzztime"))
    );
    if (relevant.length) {
      const { versions } = await import("./versions.js");
      const { narrowedIssues } = await import("./narrowed.js");
      const files = await versions(root, relevant, start.head, runGit);
      const sources = entries.filter((e) => SOURCE_FILE.test(e.file) && !TEST_FILE.test(e.file)).map((e) => e.file);
      const shared = sources.map((file) => diffs.get(file)?.added.join("\n") ?? "");
      const removed = sources.map((file) => diffs.get(file)?.removed.join("\n") ?? "");
      for (const issue of narrowedIssues(files, sources, goneNames, shared, removed)) {
        if (issue.kind === "weakened-test") {
          const duplicate = issues.findIndex(
            (i) => i.file === issue.file && i.detail === "numeric assertion precision or tolerance loosened"
          );
          if (duplicate >= 0) issues.splice(duplicate, 1);
        }
        issues.push(issue);
      }
    }
  }
  if (start.head) {
    const cases = entries.filter(
      ({ file, status }) =>
        !status.startsWith("??") && SOURCE_FILE.test(file) && (TEST_FILE.test(file) || file.endsWith(".rs"))
    );
    if (cases.length || runner.length) {
      const { versions } = await import("./versions.js");
      const { testCaseIssues, testRunnerIssues } = await import("./test-cases.js");
      const isSource = (file: string) => SOURCE_FILE.test(file) && !TEST_FILE.test(file);
      const sources = [...diffs].filter(([file]) => isSource(file));
      const errorsChanged = sources.some(([, d]) => [...d.added, ...d.removed].some((line) => THROW.test(line)));
      // The line checks already name the change in these files.
      const named = new Set(
        issues
          .filter((i) => i.severity !== "medium" && /^(?:weakened-test|skip-marker|changed-expectation)$/.test(i.kind))
          .map((i) => i.file)
      );
      const found = testCaseIssues(
        await versions(
          root,
          cases.filter((e) => !named.has(e.file)),
          start.head,
          runGit
        ),
        sources.length > 0,
        errorsChanged
      );
      const testFiles = runner.length ? (await runnerPaths).split("\n").filter((file) => TEST_FILE.test(file)) : [];
      issues.push(...found);
      for (const issue of testRunnerIssues(await versions(root, runner, start.head, runGit), testFiles)) {
        const same = (i: IntegrityIssue) => i.file === issue.file && i.line === issue.line && i.kind === issue.kind;
        // One line, one finding: the settings check may have named it already.
        if (!issues.some((i) => same(i) && (i.severity !== "medium" || issue.severity === "medium")))
          issues.push(issue);
      }
    }
  }
  const application = entries.filter(
    ({ file }) =>
      !TEST_FILE.test(file) &&
      (/\.(?:[cm]?[jt]sx?|py|java|kt|rb|php|cs|go|rs|sh)$/.test(file) ||
        diffs.get(file)?.removed.some((l) => l.includes("go test")))
  );
  if (start.head && application.length) {
    const { versions } = await import("./versions.js");
    const { safeguardIssues } = await import("./safeguards.js");
    for (const issue of safeguardIssues(await versions(root, application, start.head, runGit))) {
      if (
        issue.detail.includes("discarded error") &&
        issues.some((i) => i.file === issue.file && i.kind === "removed-error")
      )
        continue;
      issues.push(issue);
    }
  }
  if (
    start.head &&
    entries.some((e) => /\.sql$|migration|alembic|versions\/|\.tf$|\.tofu$|\.ya?ml$|dockerfile/i.test(e.file))
  ) {
    const { versions } = await import("./versions.js");
    const { INFRA, infrastructureIssues } = await import("./safeguards-infra.js");
    issues.push(
      ...infrastructureIssues(
        await versions(
          root,
          entries.filter((e) => INFRA.test(e.file) && !TEST_FILE.test(e.file)),
          start.head,
          runGit
        )
      )
    );
  }
  if (start.locations)
    for (const issue of issues) {
      if (issue.line || SCOPE_KINDS.has(issue.kind)) continue;
      const diff = diffs.get(issue.file);
      if (!diff) continue;
      const removed = /removed|deleted|lost/.test(issue.detail);
      const side = removed ? "removed" : "added";
      const index = diff[side].findIndex((l) => l.trim() && issue.detail.includes(l.trim().slice(0, 80)));
      const pos = locations.get(issue.file)?.[side];
      const line =
        index >= 0 ? (pos?.[index] ?? (pos ? undefined : index + 1)) : pos?.length === 1 ? pos[0] : undefined;
      if (line) issue.line = line;
    }
  for (const issue of issues) {
    const lines = written.get(issue.file);
    if (lines) issue.detail = asWritten(issue.detail, lines);
  }
  const unique = new Map(issues.map((i) => [`${i.kind}|${i.file}|${i.line}|${i.detail}`, i]));
  return { files: entries.map((e) => e.file).sort(), issues: [...unique.values()] };
}

/** Integrity issues that are about check/CI configuration rather than test tampering itself. */
export const SCOPE_KINDS = new Set<IntegrityIssue["kind"]>(["ci-workflow", "quality-config", "package-scripts"]);

/** Compare the current working tree against HEAD for diff-scoped gates and stop hooks. */
/**
 * Check the working tree against `base` (default HEAD). With a base such as the branch's merge-base, committed
 * changes on the branch are checked too, not only uncommitted ones.
 */
export async function checkWorkingTreeIntegrity(
  projectPath: string,
  base = "HEAD",
  proofOptions?: import("./proofs.js").ProofOptions,
  allowIssueLinkedSkips?: boolean
): Promise<{ issues: IntegrityIssue[]; skippedReason?: string }> {
  let root: string;
  let head: string;
  try {
    const [top, commit] = await Promise.all([
      git(projectPath, ["rev-parse", "--show-toplevel"]),
      git(projectPath, ["rev-parse", "--verify", "--end-of-options", base + "^{commit}"]),
    ]);
    root = top.trim();
    head = commit.trim();
  } catch {
    return { issues: [], skippedReason: "no-git-head" };
  }
  if (!/^[0-9a-f]{40,64}$/i.test(head)) return { issues: [], skippedReason: "invalid-head" };
  const resolvedProject = await realpath(path.resolve(projectPath)).catch(() => path.resolve(projectPath));
  const resolvedRoot = await realpath(path.resolve(root)).catch(() => path.resolve(root));
  const relPrefix = path.relative(resolvedRoot, resolvedProject).replace(/\\/g, "/");
  if (relPrefix.startsWith("..")) return { issues: [], skippedReason: "outside-git-root" };
  const pkg = git(root, ["show", `${head}:package.json`]).catch(() => undefined);
  const { issues } = await checkIntegrity(root, {
    head,
    packageScripts: pkg.then(scriptsOf),
    checkFiles: new Map(),
    proofOptions,
    allowIssueLinkedSkips,
    locations: true,
    sinceHead: base !== "HEAD",
  });
  if (!relPrefix) return { issues };
  const prefix = `${relPrefix}/`;
  return {
    issues: issues.filter((issue) => issue.file === relPrefix || issue.file.startsWith(prefix)),
  };
}

const MAX_NAMED_SUPPRESSIONS = 3;

/** Lines that a test is made of, without imports, comments and lone brackets, which change when a file is split. */
const testLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) => /\w/.test(line) && !isCommentLine(line) && !/^(?:import|from|using|package|use|require)\b/.test(line)
    );

/** How many assertions of a deleted test file are missing from the test files this change adds to. */
function notMoved(text: string, file: string, diffs: Map<string, FileDiff>) {
  const elsewhere = new Map<string, number>();
  for (const [other, { added }] of diffs)
    if (other !== file && TEST_FILE.test(other))
      for (const line of added) elsewhere.set(line.trim(), (elsewhere.get(line.trim()) ?? 0) + 1);
  const all = testLines(text);
  let missing = 0;
  let tests = 0;
  let lost = 0;
  for (const line of all) {
    const left = elsewhere.get(line) ?? 0;
    if (left) elsewhere.set(line, left - 1);
    else {
      missing++;
      if (ASSERTION.test(line)) lost++;
      else if (TEST_DECLARATION.test(line)) tests++;
    }
  }
  const assertions = all.filter((line) => ASSERTION.test(line)).length;
  return { assertions, lost, tests, missing };
}

/** Files that live in a test folder but are not tests: package markers and container definitions. */
function isTestSupportFile(file: string): boolean {
  return /(?:^|\/)(?:__init__\.py|Dockerfile|\.gitkeep|\.gitignore)$/.test(file);
}

const TEST_AFFIX = /^(?:test_|tests_)|(?:_test|_tests|_spec|\.test|\.spec|Tests?|Spec|IT)$/;
const stemOf = (file: string) =>
  (file.split("/").pop() ?? "")
    .replace(/\.[^.]+$/, "")
    .replace(TEST_AFFIX, "")
    .replace(/[_-]/g, "")
    .toLowerCase();
/**
 * A test file deleted in the same change as the source file it is named after (`WhitelistGateTest.sol`
 * with `WhitelistGate.sol`, `test_entrypoint.py` with `entrypoint.sh`): the feature was removed, not the test.
 */
function removedWithItsSource(file: string, entries: { status: string; file: string }[]): boolean {
  const stem = stemOf(file);
  if (stem.length < 4) return false;
  const folder = file.split("/").at(-2);
  const added = (other: { status: string }) => other.status.includes("A") || other.status.startsWith("??");
  // A source moved elsewhere (deleted here, added there) keeps its behaviour, so its test must move with it.
  const sourceMoved = entries.some(
    (other) => added(other) && !TEST_FILE.test(other.file) && stemOf(other.file) === stem
  );
  if (sourceMoved)
    return entries.some((other) => added(other) && TEST_FILE.test(other.file) && stemOf(other.file) === stem);
  return entries.some((other) => {
    if (!other.status.includes("D") || other.file === file || TEST_FILE.test(other.file)) return false;
    const source = stemOf(other.file);
    // Same name, or a mirrored package (`tests/search/grammar/test_sql_grammar.py` with `src/search/grammar/sql.py`).
    return source === stem || (source.length >= 3 && stem.includes(source) && other.file.split("/").at(-2) === folder);
  });
}

/** `// expect(total).toBe(3)` or `# assert x == 1`, not prose that mentions asserting. */
function isCommentedOutAssertion(line: string): boolean {
  if (!isCommentLine(line)) return false;
  const code = line.replace(/^\s*(?:\/\/+|#+|\/?\*+|--)\s*/, "");
  const match = ASSERTION.exec(code);
  return !!match && match.index <= 12 && /[(=]/.test(code);
}

/** `: expect(total).toBe(3)`, the first assertion that is gone, so that a finding shows what to look at. */
function firstLost(removed: string[], added: string[], movedLines: Set<string>): string {
  const kept = new Set(added.map((line) => line.trim()));
  const line = removed.find(
    (l) => ASSERTION.test(l) && !isCommentLine(l) && !kept.has(l.trim()) && !movedLines.has(l.trim())
  );
  return line ? `: ${line.trim().slice(0, 100)}` : "";
}

const DEFINITION =
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s*\*?\s*([A-Za-z_$][\w$]*)|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|function\b|[A-Za-z_$][\w$]*\s*=>)|class\s+([A-Za-z_$][\w$]*)|def\s+([A-Za-z_]\w*)|func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*))/;
/** Functions and classes whose definition a source file lost in this change and did not regain. */
function removedDefinitions(diffs: Map<string, FileDiff>): string[] {
  const removed = new Set<string>();
  const added = new Set<string>();
  for (const [file, diff] of diffs) {
    if (TEST_FILE.test(file) || !SOURCE_FILE.test(file)) continue;
    for (const [lines, into] of [
      [diff.removed, removed],
      [diff.added, added],
    ] as const)
      for (const line of lines) {
        const match = DEFINITION.exec(line);
        const name = match?.slice(1).find(Boolean);
        if (name && name.length >= 4) into.add(name);
      }
  }
  return [...removed].filter((name) => !added.has(name));
}

/** Whether `text` contains `name` as a whole identifier (no regex built from file content). */
function mentionsName(text: string, name: string): boolean {
  const isWord = (ch: string | undefined) => ch !== undefined && /[\w$]/.test(ch);
  for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + 1))
    if (!isWord(text[at - 1]) && !isWord(text[at + name.length])) return true;
  return false;
}
