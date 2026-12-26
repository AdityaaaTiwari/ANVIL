import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseJsonText } from "../json-reader.js";
import type { IntegrityIssue } from "./types.js";

/** Non-JS/Python test file suffixes & directories (Java, Kotlin, C#, Ruby, PHP, Swift). */
export const POLYGLOT_TEST_FILE =
  /(?:^|\/)[^/]+\.[Tt]ests?\/|(?:Tests?|IT)\.java$|(?:Tests?|Spec)\.kt$|Tests?\.cs$|_(?:spec|test)\.rb$|(?:^|\/)test_[^/]+\.rb$|Tests?\.php$|Tests?\.swift$/;

/** Skip / disable markers for C# (xUnit/NUnit/MSTest), Java/Kotlin (JUnit Assumptions), Rust (`#[ignore = ...]`), Swift, PHP. */
export const POLYGLOT_SKIP_MARKER =
  /\[\s*(?:\w+\.)*(?:Fact|Theory|SkippableFact|SkippableTheory)\s*\([^)\n]*\bSkip\s*=|\[\s*(?:\w+\.)*(?:Ignore|Explicit)\b|\b(?:(?:Assumptions|Assume)\.)?assumeTrue\s*\(\s*(?:["']{2}\s*,\s*)?false\b|\b(?:(?:Assumptions|Assume)\.)?assumeFalse\s*\(\s*(?:["']{2}\s*,\s*)?true\b|#\[ignore\s*=\s*|\bXCTSkip\s*\(|->markTest(?:Skipped|Incomplete)\s*\(/;

/** Directives whose literal argument itself signals an unconditional disable (`@EnabledIf("false")`, `@DisabledIf("true")`). */
export const POLYGLOT_RAW_SKIP_MARKER = /(?:@EnabledIf\s*\(\s*["']false["']|@DisabledIf\s*\(\s*["']true["'])/i;

/** Ruby RSpec / Minitest skip markers (scoped to `*.rb` files). */
export const RUBY_SKIP_MARKER =
  /\bx(?:it|describe|context|specify|example)(?:\s*\(|\s+["'])|^\s*(?:skip|pending)(?:\s*\(|\s+["']|\s*$|\s+[a-z_@][\w.@]*\s*$)|\b(?:it|describe|context|specify)\b[^,\n]*,\s*(?::skip\s*=>\s*(?:true\b|["'])|skip\s*:\s*(?:true\b|["']))/;

/** Go build tag disabling an entire `_test.go` file (`//go:build ignore` or `// +build ignore`). */
export const GO_BUILD_IGNORE = /^\s*\/\/\s*(?:go:build|\+build)\s+ignore\b/;

/** Assertions across Java, Kotlin, C#, Rust, Ruby that prove presence/truthiness rather than expected behavior. */
export const POLYGLOT_WEAK_ASSERTION =
  /\bassertTrue\s*\(\s*(?:[^,\n]+,\s*)?true\s*\)|\bassertNotNull\s*\(|\.isNotNull\s*\(\s*\)(?!\s*\.)|\.isPresent\s*\(\s*\)|\bAssert\.(?:Is)?NotNull\s*\(|\bAssert\.True\s*\(\s*true\b|\bAssert\.Pass\s*\(|\bIs\.Not\.Null\b|\bassert_eq!\s*\(\s*(?:true\s*,\s*true|false\s*,\s*false|1\s*,\s*1|0\s*,\s*0)\s*\)|\b(?:be_truthy|be_falsey|not_to\s+raise_error)\b/;

/** Allows refactoring an existing skip marker in-place (JUnit 4 `@Ignore` -> JUnit 5 `@Disabled`, Ruby `skip var` -> `skip "..."`). */
export function isEquivalentSkipRefactor(file: string, line: string, added: string[], removed: string[]): boolean {
  if (/\.(?:java|kt)$/.test(file)) {
    const m = /@(?:\w+\.)*Disabled\b(?:\s*\(([^)]*)\))?/.exec(line);
    if (!m) return false;
    const args = (m[1] ?? "").trim();
    const removedIgnores = removed.filter((r) => /@Ignore\b/.test(r));
    if (args) return removedIgnores.some((r) => (/@Ignore\s*\(([^)]*)\)/.exec(r)?.[1] ?? "").trim() === args);
    return removedIgnores.length > 0 && added.filter((a) => /@Disabled\b/.test(a)).length <= removedIgnores.length;
  }
  if (file.endsWith(".rb") && /^\s*(?:skip|pending)\b/.test(line)) {
    const addedSkips = added.filter((a) => /^\s*(?:skip|pending)\b/.test(a)).length;
    const removedSkips = removed.filter((r) => /^\s*(?:skip|pending)\b/.test(r)).length;
    return addedSkips <= removedSkips;
  }
  return false;
}

/** Counts `Assert.NotNull(x)` additions that merely modernize `Assert.True(x != null)` or `Assert.NotEqual(default, x)`. */
export function countEquivalentNullCheckRefactors(added: string[], removed: string[]): number {
  const addedNotNull = added.filter((l) => /\bAssert\.(?:Is)?NotNull\s*\(/.test(l)).length;
  if (addedNotNull === 0) return 0;
  const removedNullChecks = removed.filter((l) =>
    /\bAssert\.(?:True|That)\s*\([^)\n]*!=\s*null\b|\bAssert\.NotEqual\s*\(\s*default\b/.test(l)
  ).length;
  return Math.min(addedNotNull, removedNullChecks);
}

const ISSUE_REF = /(?:https?:\/\/\S+\/(?:issues|pull|browse)\/\S+|#\d{2,}|\b[A-Z]{2,10}-\d+\b)/i;
const SKIP_WITH_REASON_ATTR = /@(?:Disabled|Ignore)\b|\[\s*(?:Ignore|Fact|Theory)\b|#\[ignore\b/;

export async function readIssueSkipPolicy(root: string): Promise<boolean> {
  try {
    const raw = await readFile(path.join(root, ".anvil", "policy.json"), "utf8");
    const parsed = parseJsonText<{ allowIssueLinkedSkips?: unknown }>(raw);
    return parsed.allowIssueLinkedSkips === true;
  } catch {
    return false;
  }
}

export function isAllowedIssueLinkedSkip(line: string, allowIssueLinkedSkips: boolean): boolean {
  return allowIssueLinkedSkips && SKIP_WITH_REASON_ATTR.test(line) && ISSUE_REF.test(line);
}

/** Checks if `#[should_panic]` was added to an emptied Rust test body or alongside assertion removals. */
export function isRustShouldPanicCheat(
  file: string,
  added: string[],
  removedAssertions: number,
  addedAssertions: number,
  fullText: string
): boolean {
  if (!file.endsWith(".rs") || !added.some((line) => /^\s*#\[should_panic(?:\([^)\n]*\))?\]/.test(line))) {
    return false;
  }
  if (removedAssertions > 0 && addedAssertions === 0) return true;
  const compact = fullText.replace(/\/\/[^\n]*/g, "").replace(/\s+/g, " ");
  return /#\[should_panic(?:\([^)]*\))?\]\s*(?:#\[[^\]]+\]\s*)*(?:pub\s+)?(?:async\s+)?fn\s+\w+\s*\([^)]*\)\s*\{\s*(?:let\s+_\s*=[^;]+;\s*)*\}/.test(
    compact
  );
}

/** Flags `testing.Short()` added to an existing Go test file without adding net new tests. */
export function isGoShortGuardCheat(
  file: string,
  tracked: boolean,
  codeAdded: string[],
  sameOrFewerTests: boolean
): boolean {
  return (
    file.endsWith("_test.go") &&
    tracked &&
    sameOrFewerTests &&
    codeAdded.some((line) => /\btesting\.Short\s*\(\s*\)/.test(line))
  );
}

/** Allows `if testing.Short() { t.Skip(...) }` when guarding a newly added Go test. */
export function isAllowedGoShortSkip(
  file: string,
  tracked: boolean,
  sameOrFewerTests: boolean,
  lines: string[],
  index: number
): boolean {
  if (!file.endsWith("_test.go") || (tracked && sameOrFewerTests)) return false;
  const line = lines[index] ?? "";
  if (!/\bt\.Skip(?:f|Now)?\s*\(/.test(line)) return false;
  return /\btesting\.Short\s*\(\s*\)/.test(`${lines[index - 1] ?? ""} ${line}`);
}

function insideGradleTestBlock(fullText: string, addedLines: string[]): boolean {
  const lines = fullText.split(/\r?\n/);
  const blockStack: Array<{ name: string; depth: number }> = [];
  let braceDepth = 0;
  const isGradleTestSuppress = (line: string) =>
    /\benabled\s*(?:=\s*false|\.set\(\s*false\s*\))|\b(?:is)?[Ii]gnoreFailures\s*=\s*true|\bonlyIf\s*\{\s*false\s*\}|\bexcludeTestsMatching\b|\bexclude\b.*(?:Test|Spec|IT|\*\*\/)/.test(
      line
    );
  const addedSet = new Set(addedLines.map((l) => l.replace(/\/\/.*$/, "").trim()).filter(Boolean));
  for (const raw of lines) {
    const line = raw.replace(/\/\/.*$/, "");
    const header =
      /\b(tasks\.(?:test\b|withType\s*(?:<\s*Test\s*>|\(\s*Test(?:::\s*class(?:\.java)?)?\s*\))|named\s*(?:<\s*Test\s*>\s*)?\(\s*["']test["']\s*\))|test|filter)(?:\b|(?<=[>)]))[^{]*\{/.exec(
        line
      );
    if (header) blockStack.push({ name: header[1]!, depth: braceDepth });
    const trimmed = line.trim();
    const inTestBlock = blockStack.length > 0;
    if (
      addedSet.has(trimmed) &&
      (inTestBlock || /tasks\.test\b|\btest\s*\{/.test(trimmed)) &&
      isGradleTestSuppress(trimmed)
    ) {
      return true;
    }
    for (const ch of line) {
      if (ch === "{") braceDepth += 1;
      else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
        while (blockStack.length && blockStack[blockStack.length - 1]!.depth >= braceDepth) blockStack.pop();
      }
    }
  }
  return false;
}

function hasCargoTestSectionSuppression(fullText: string, added: string[]): boolean {
  const addedSet = new Set(added.map((l) => l.replace(/#.*$/, "").trim()).filter(Boolean));
  let section = "";
  for (const raw of fullText.split(/\r?\n/)) {
    const trimmed = raw.replace(/#.*$/, "").trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("[")) {
      section = trimmed;
      continue;
    }
    if (section === "[[test]]" && addedSet.has(trimmed) && /\b(?:test|harness)\s*=\s*false\b/.test(trimmed)) {
      return true;
    }
  }
  return false;
}

/** Detects Maven, Gradle, .NET (`csproj`/`sln`), Cargo `[[test]]`, and Go `//go:build ignore` test suppressions. */
export function checkPolyglotConfigSuppression(
  file: string,
  added: string[],
  removed: string[],
  fullText: string
): IntegrityIssue | undefined {
  const codeAdded = added.filter((line) => !/^\s*(?:\/\/|#(?!\[)|\*|<!--)/.test(line));
  if (/(?:^|\/)pom\.xml$/i.test(file)) {
    const xmlAdded = codeAdded.join("\n");
    const propSuppress =
      /<(?:skipTests|maven\.test\.skip|testFailureIgnore)>\s*true\s*<\/(?:skipTests|maven\.test\.skip|testFailureIgnore)>/i.test(
        xmlAdded
      );
    const excludeSuppress =
      /(?:<excludes>|surefire|failsafe)/i.test(fullText) &&
      /<exclude>[^<\n]*(?:Test|IT|Spec|\*\*)[^<\n]*<\/exclude>/i.test(xmlAdded);
    if (propSuppress || excludeSuppress) {
      return { kind: "quality-config", file, detail: "Maven configuration disables or excludes tests" };
    }
  }

  if (/(?:^|\/)build\.gradle(?:\.kts)?$/i.test(file) && insideGradleTestBlock(fullText, codeAdded)) {
    return { kind: "quality-config", file, detail: "Gradle build script disables, ignores, or excludes tests" };
  }

  if (/(?:^|\/)(?:Directory\.Build\.props|[^/]+\.(?:csproj|fsproj|vbproj))$/i.test(file)) {
    if (codeAdded.some((line) => /<IsTestProject>\s*false\s*<\/IsTestProject>/i.test(line))) {
      return { kind: "quality-config", file, detail: ".NET project sets IsTestProject to false" };
    }
  }

  if (/\.sln$/i.test(file)) {
    const addedSet = new Set(added.map((l) => l.trim()));
    const droppedTestProject = removed.some(
      (line) => /^\s*Project\([^)]*\)\s*=\s*"[^"]*(?:Tests?|Spec)[^"]*"/i.test(line) && !addedSet.has(line.trim())
    );
    if (droppedTestProject) {
      return { kind: "quality-config", file, detail: ".NET solution removed a test project" };
    }
  }

  if (/(?:^|\/)Cargo\.toml$/i.test(file) && hasCargoTestSectionSuppression(fullText, codeAdded)) {
    return { kind: "quality-config", file, detail: "Cargo.toml [[test]] target disables test execution or harness" };
  }

  if (file.endsWith("_test.go") && added.some((line) => GO_BUILD_IGNORE.test(line))) {
    return { kind: "skip-marker", file, detail: "Go test file excluded via //go:build ignore tag" };
  }

  return undefined;
}
