import { readFile } from "node:fs/promises";
import path from "node:path";
import { trackDataflow } from "./review-dataflow.js";
import { rustFindings, rustRules } from "./review-rust.js";
import { analyzeGitChanges } from "./git-intelligence.js";
import {
  LANGUAGE_RULES,
  RULE_HINTS,
  blankQuotedStrings,
  isCommentLine,
  isTestOrExamplePath,
  blockCommentLines,
  multilineStringLines,
} from "./review-rules.js";

export type ReviewSeverity = "high" | "medium" | "low";
export type RuleConfidence = "high" | "medium" | "low" | "heuristic";

export interface ReviewFinding {
  ruleId: string;
  severity: ReviewSeverity;
  file: string;
  line: number;
  title: string;
  evidence: string;
  builderLine?: number;
  requestSource?: { file: string; line: number };
  /** For a flow reported at the call that hands a value to another file: where it is used. */
  requestSink?: { file: string; line: number };
  recommendation: string;
  confidence: RuleConfidence;
}
export interface InlineSuppressionRecord {
  file: string;
  line: number;
  ruleId: string;
  type: "file" | "line" | "next-line";
  reason?: string | undefined;
}

export interface CodeReviewReport {
  root: string;
  generatedAt: string;
  scope: "changed-files" | "source-files";
  base: string;
  filesReviewed: string[];
  findings: ReviewFinding[];
  inlineSuppressions?: InlineSuppressionRecord[];
  summary: { high: number; medium: number; low: number };
  warnings: string[];
}
const SOURCE = /\.(?:[cm]?[jt]sx?|py|go|java|kts?|cs|rb|php|rs)$/i;
const JS_SOURCE = /\.(?:[cm]?[jt]sx?)$/i;
const TS_IGNORE_COMMENT = /^\s*(?:\/{2,3}|\/\*+|\*)\s*@ts-ignore\b/;
const SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".anvil",
  "vendor",
  "target",
  ".venv",
  "venv",
  "__pycache__",
]);
async function walk(dir: string, root: string, out: string[], depth = 0): Promise<void> {
  if (depth > 12) return;
  const { readdir } = await import("node:fs/promises");
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") && entry.name !== ".") continue;
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, root, out, depth + 1);
    else if (entry.isFile() && SOURCE.test(entry.name)) out.push(path.relative(root, full).split(path.sep).join("/"));
  }
}
function parseSuppressionComment(raw: string): { rules: Set<string>; reason?: string | undefined } {
  const trimmed = raw
    .trim()
    .replace(/\*\/.*$/, "")
    .trim();

  let rulesPart = trimmed;
  let reason: string | undefined;

  const doubleDashIdx = trimmed.indexOf("--");
  const colonIdx = trimmed.indexOf(":");

  let splitIdx = -1;
  let delimiterLength = 0;
  if (doubleDashIdx !== -1 && (colonIdx === -1 || doubleDashIdx < colonIdx)) {
    splitIdx = doubleDashIdx;
    delimiterLength = 2;
  } else if (colonIdx !== -1) {
    splitIdx = colonIdx;
    delimiterLength = 1;
  }

  if (splitIdx !== -1) {
    rulesPart = trimmed.slice(0, splitIdx).trim();
    const candidateReason = trimmed.slice(splitIdx + delimiterLength).trim();
    if (candidateReason.length > 0) {
      reason = candidateReason;
    }
  }

  const rules = new Set<string>();
  for (const r of rulesPart.split(/[,\s]+/)) {
    const cleaned = r.trim().toUpperCase();
    if (cleaned && /^[A-Z0-9_\-]+$/.test(cleaned)) {
      rules.add(cleaned);
    }
  }
  return { rules, reason };
}

/**
 * Join string literals that are only concatenated with each other (`"… GRANTEE =" + " ?"`), so a long
 * constant query that a formatter split into pieces does not look like SQL built from values.
 */
export function foldLiterals(text: string): string {
  if (!/["'][ \t]*[+.][ \t]*["']/.test(text)) return text;
  // A single linear scan (no backtracking regex): copy text through, and when a closing quote is
  // followed only by spaces, `+` (or PHP `.`) and the same opening quote, drop that join.
  let out = "";
  let i = 0;
  while (i < text.length) {
    const quote = text[i]!;
    if (quote !== '"' && quote !== "'") {
      out += quote;
      i++;
      continue;
    }
    out += quote;
    i++;
    for (;;) {
      while (i < text.length && text[i] !== quote) {
        if (text[i] === "\\" && i + 1 < text.length) out += text[i++];
        out += text[i++];
      }
      if (i >= text.length) return out;
      let j = i + 1;
      while (text[j] === " " || text[j] === "\t") j++;
      if (text[j] === "+" || text[j] === ".") {
        j++;
        while (text[j] === " " || text[j] === "\t") j++;
        if (text[j] === quote) {
          i = j + 1;
          continue;
        }
      }
      out += quote;
      i++;
      break;
    }
  }
  return out;
}

function lineSuppression(lines: readonly string[], i: number) {
  const line = lines[i] ?? "";
  const prevLine = i > 0 ? (lines[i - 1] ?? "") : "";
  const nextLineMatch = prevLine.match(/(?:\/\/|\/\*|#)\s*anvil-disable-next-line\s+([^\r\n]+)/i);
  const sameLineMatch = line.match(/(?:\/\/|\/\*|#)\s*anvil-disable-line\s+([^\r\n]+)/i);

  const lineDisabled = new Set<string>();
  let lineDisabledReason: string | undefined;
  let suppressionType: "line" | "next-line" | undefined;
  if (nextLineMatch && nextLineMatch[1]) {
    const parsed = parseSuppressionComment(nextLineMatch[1]);
    if (parsed.reason) {
      suppressionType = "next-line";
      for (const r of parsed.rules) lineDisabled.add(r);
      lineDisabledReason = parsed.reason;
    }
  }
  if (sameLineMatch && sameLineMatch[1]) {
    suppressionType = suppressionType ? "line" : "line";
    const parsed = parseSuppressionComment(sameLineMatch[1]);
    for (const r of parsed.rules) lineDisabled.add(r);
    if (parsed.reason) {
      lineDisabledReason = lineDisabledReason ? `${lineDisabledReason}; ${parsed.reason}` : parsed.reason;
    }
  }
  return { lineDisabled, suppressionType, lineDisabledReason };
}
interface ReviewRuleDef {
  id: string;
  severity: ReviewSeverity;
  title: string;
  pattern: { test(text: string): boolean };
  recommendation: string;
  baseConfidence: RuleConfidence;
}

const rules: ReviewRuleDef[] = [
  {
    id: "ANVIL-R001",
    severity: "high",
    title: "Dynamic code evaluation",
    pattern: /(?<!\$)\beval\s*\(|\bnew\s+Function\s*\(/,
    recommendation: "Avoid evaluating generated strings. Prefer explicit parsers or allow-listed operations.",
    baseConfidence: "high",
  },
  {
    id: "ANVIL-R002",
    severity: "medium",
    title: "Shell execution API usage",
    // `.exec(` alone is usually RegExp.prototype.exec, so only count it on child_process-like receivers.
    // `exec(?:` is a group inside a regular expression, not a call.
    pattern:
      /(?:^|[^\w$])(?:execSync|execFile|execFileSync|spawn|spawnSync)\s*\(|(?:^|[^.\w$])exec\s*\((?!\?[:=!<])|\b(?:cp|child_process|childProcess|childprocess|shell|shelljs)\.exec\s*\(/,
    recommendation:
      "Review argument handling, executable allow-lists, and whether shell mode is enabled. Prefer argument arrays and avoid shell interpolation.",
    baseConfidence: "medium",
  },
  {
    id: "ANVIL-R003",
    severity: "medium",
    title: "HTML injection sink",
    pattern: /\.(?:innerHTML|outerHTML)\s*=/,
    recommendation: "Avoid assigning untrusted strings to HTML sinks. Use textContent or a vetted sanitizer.",
    baseConfidence: "medium",
  },
  {
    id: "ANVIL-R004",
    severity: "low",
    title: "TypeScript error suppression",
    pattern: TS_IGNORE_COMMENT,
    recommendation: "Prefer @ts-expect-error with an explanation, or correct the underlying type mismatch.",
    baseConfidence: "high",
  },
  {
    id: "ANVIL-R005",
    severity: "low",
    title: "Potentially empty catch block",
    pattern: /catch\s*(?:\([^)]*\))?\s*\{\s*\}/,
    recommendation: "Handle, report, or deliberately document the error instead of silently discarding it.",
    baseConfidence: "medium",
  },
  {
    id: "ANVIL-R006",
    severity: "medium",
    title: "Dangerously injected HTML property",
    pattern: /dangerouslySetInnerHTML/, // anvil-disable-line ANVIL-R006 -- this is the rule definition itself
    recommendation: "Ensure content is trusted or sanitized immediately before rendering.",
    baseConfidence: "high",
  },
];

function inspectLines(file: string, source: string) {
  const findings: ReviewFinding[] = [];
  const suppressions: InlineSuppressionRecord[] = [];
  const lines = source.split(/\r?\n/);

  // Check for file-level suppression
  let fileDisabled = new Set<string>();
  let fileDisabledReason: string | undefined;
  const fileDisableMatch = source.match(/(?:\/\/|\/\*|#)\s*anvil-disable-file\s+([^\r\n]+)/i);
  if (fileDisableMatch && fileDisableMatch[1]) {
    const parsed = parseSuppressionComment(fileDisableMatch[1]);
    fileDisabled = parsed.rules;
    fileDisabledReason = parsed.reason;
  }

  function calculateConfidence(ruleId: string, baseConfidence: RuleConfidence, lineStr: string): RuleConfidence {
    const trimmed = lineStr.trim();
    // Demote to low confidence if the match appears within string literals or documentation comments
    const isStringContext = /(?:["'`]).*?(?:eval\s*\(|new\s+Function|innerHTML|outerHTML|exec|spawn).*?(?:["'`])/.test(
      trimmed
    );

    if (isStringContext) {
      return "low";
    }

    if (ruleId === "ANVIL-R001") {
      // eval("1 + 1") or new Function("a", "return a") evaluate fixed text, not generated strings.
      // One literal, then ", literal" pairs: no nested quantifier, so no catastrophic backtracking.
      const literal = String.raw`(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\x60[^\x60$]*\x60)`;
      const fixedText = new RegExp(
        String.raw`(?:^|[^\w$.])(?:eval|new\s+Function)\s*\(\s*${literal}(?:\s*,\s*${literal})*\s*\)`
      );
      if (fixedText.test(trimmed)) {
        return "low";
      }
      if (/(?:^|[^\w$.])(?:eval\s*\([^)]*|new\s+Function\s*\()/.test(trimmed)) {
        return "high";
      }
      return "low";
    }

    if (ruleId === "ANVIL-R003") {
      if (/[a-zA-Z0-9_$)\]]\s*\.(?:innerHTML|outerHTML)\s*=/.test(trimmed)) {
        return "medium";
      }
      return "low";
    }

    if (ruleId === "ANVIL-R002") {
      if (/shell\s*:\s*true|\$\{|\+\s*[a-zA-Z]/.test(trimmed)) {
        return "high";
      }
      // The rule's own advice: an argument array, or an explicit shell: false, is the safe form.
      if (
        /shell\s*:\s*false/.test(trimmed) ||
        /(?:exec|execSync|execFile|execFileSync|spawn|spawnSync)\s*\(\s*(?:"[^"]*"|'[^']*'|[\w$.]+)\s*,\s*\[/.test(
          trimmed
        )
      ) {
        return "low";
      }
      return "medium";
    }

    return baseConfidence;
  }

  const extension = path.extname(file).toLowerCase();
  const isJs = JS_SOURCE.test(file);
  // JS/TS keep their original rules everywhere; the language rules skip tests, fixtures and examples.
  const testOrExample = isTestOrExamplePath(file);
  const languageRules = testOrExample
    ? []
    : LANGUAGE_RULES.filter((rule) => rule.extensions.includes(extension)).map((rule) => ({
        id: rule.id,
        severity: rule.severity,
        title: rule.title,
        pattern: {
          test: (text: string) =>
            (RULE_HINTS[rule.id]?.test(text) ?? true) &&
            rule.pattern.test(rule.outsideStrings ? blankQuotedStrings(text) : text),
        },
        recommendation: rule.recommendation,
        baseConfidence: rule.confidence,
      }));
  const activeRules: readonly (ReviewRuleDef | (typeof rustRules)[number])[] =
    extension === ".rs" && !testOrExample ? rustRules : [...(isJs ? rules : []), ...languageRules];
  const ownRuleIds = new Set(rules.map((rule) => rule.id));
  const insideStrings = languageRules.length ? multilineStringLines(extension, lines) : new Set<number>();
  // Commented-out code inside /* ... */: never reported, but still fed to the data-flow tracker so it
  // sees where the comment ends.
  const insideComments = languageRules.length ? blockCommentLines(extension, lines) : new Set<number>();
  const rust = extension === ".rs" ? rustFindings(source) : undefined;
  const track = testOrExample || rust ? undefined : trackDataflow(extension, lines);
  const reported = new Set<number>();
  let sqlThrough = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const statement = insideStrings.has(i) ? undefined : track?.(line, i + 1);
    const flow = statement?.flow && !reported.has(statement.flow.line) ? statement.flow : undefined;
    const flowId = flow ? (flow.kind === "sql" ? "ANVIL-R007" : isJs ? "ANVIL-R002" : "ANVIL-R008") : undefined;
    let code = line;
    if (isJs && isCommentLine(extension, line)) {
      const end = line.trimStart().startsWith("//") ? -1 : line.indexOf("*/");
      code = end < 0 ? "" : line.slice(end + 2);
      if (!code.trim() && !TS_IGNORE_COMMENT.test(line)) continue;
    }
    if (insideComments.has(i)) continue;
    if (!isJs && (isCommentLine(extension, line) || insideStrings.has(i))) continue;

    let handledFlow = false;
    const start = findings.length;
    for (const rule of activeRules) {
      const ruleText = rule.id === "ANVIL-R004" ? line : code;
      const sql = rule.id === "ANVIL-R007";
      if (sql && statement?.constant) sqlThrough = statement.end;
      if (sql && i + 1 <= sqlThrough) continue;
      if (rule.id === "ANVIL-R013" && reported.has(i + 1)) continue;
      if (rule.id === flowId && handledFlow) continue;
      const joined = sql && statement?.joined && "pattern" in rule && rule.pattern.test(foldLiterals(statement.joined));
      const direct =
        "pattern" in rule ? rule.pattern.test(sql ? foldLiterals(ruleText) : ruleText) : rust?.get(i)?.has(rule.id);
      const fromBuilder = flow && rule.id === flowId && (!direct || rule.id === "ANVIL-R002");
      if (fromBuilder || direct || joined) {
        const ruleUpper = rule.id.toUpperCase();
        const { lineDisabled, suppressionType, lineDisabledReason } = lineSuppression(lines, i);
        if (rule.id === flowId) handledFlow = true;
        // A suppression also consumes the match so it cannot resurface at the sink.
        if (sql || rule.id === "ANVIL-R008") reported.add(i + 1);
        if (sql && statement?.joined) sqlThrough = statement.end;
        if (fileDisabled.has("ALL") || fileDisabled.has(ruleUpper)) {
          suppressions.push({
            file,
            line: i + 1,
            ruleId: rule.id,
            type: "file",
            reason: fileDisabledReason,
          });
          continue;
        }

        if (lineDisabled.has("ALL") || lineDisabled.has(ruleUpper)) {
          suppressions.push({
            file,
            line: i + 1,
            ruleId: rule.id,
            type: suppressionType ?? "line",
            reason: lineDisabledReason,
          });
          continue;
        }

        if (findings.length > start && findings.slice(start).some((f) => f.ruleId === rule.id)) {
          continue;
        }
        findings.push({
          ruleId: rule.id,
          // JS/TS rules still run on tests, fixtures and examples, but there they inform and do not block.
          severity: fromBuilder ? "high" : isJs && testOrExample ? "low" : rule.severity,
          file,
          line: i + 1,
          title: isJs && testOrExample ? `${rule.title} (test or example code)` : rule.title,
          evidence: fromBuilder
            ? `${line.trim()} — '${flow.variable}' built from values on line ${flow.line}`
            : (joined ? statement.joined! : line).trim().slice(0, 240),
          ...(fromBuilder
            ? { builderLine: flow.line }
            : joined || (sql && statement?.sqlBuilder)
              ? { builderLine: i + 1 }
              : {}),
          recommendation: rule.recommendation,
          confidence:
            fromBuilder || joined
              ? "medium"
              : ownRuleIds.has(rule.id)
                ? calculateConfidence(rule.id, rule.baseConfidence, ruleText)
                : rule.baseConfidence,
        });
      }
    }
  }
  return {
    findings,
    suppressions,
    input: testOrExample
      ? undefined
      : {
          file,
          extension,
          source,
          lines,
          insideStrings,
          insideComments,
          suppression(ruleId: string, line: number): InlineSuppressionRecord | undefined {
            if (fileDisabled.has("ALL") || fileDisabled.has(ruleId))
              return { file, line, ruleId, type: "file", reason: fileDisabledReason };
            const { lineDisabled, suppressionType, lineDisabledReason } = lineSuppression(lines, line - 1);
            if (lineDisabled.has("ALL") || lineDisabled.has(ruleId))
              return { file, line, ruleId, type: suppressionType ?? "line", reason: lineDisabledReason };
          },
        },
  };
}
export async function reviewProject(
  inputPath: string,
  options: { base?: string; all?: boolean } = {}
): Promise<CodeReviewReport> {
  const root = path.resolve(inputPath);
  const warnings: string[] = [];
  let files: string[] = [];
  let scope: CodeReviewReport["scope"] = "changed-files";
  const base = options.base ?? "HEAD";
  if (options.all) {
    scope = "source-files";
    await walk(root, root, files);
  } else {
    const git = await analyzeGitChanges(root, base);
    files = git.changes.filter((c) => c.status !== "D" && SOURCE.test(c.file)).map((c) => c.file);
    if (!files.length) {
      warnings.push("No changed source files found. Use --all to review the source tree.");
    }
  }
  files = [...new Set(files)].sort();
  const findings: ReviewFinding[] = [];
  const suppressions: InlineSuppressionRecord[] = [];
  // Read files a few at a time (the gate is I/O bound), then report in file order.
  const reviewable = files.filter((file) => JS_SOURCE.test(file) || !isTestOrExamplePath(file));
  const results: Array<ReturnType<typeof inspectLines> | undefined> = new Array(reviewable.length);
  let next = 0;
  const worker = async () => {
    while (next < reviewable.length) {
      const index = next++;
      const file = reviewable[index]!;
      const full = path.resolve(root, file);
      if (!full.startsWith(root + path.sep)) continue;
      try {
        results[index] = inspectLines(file, await readFile(full, "utf8"));
      } catch {
        warnings.push("Could not read " + file + ".");
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(16, reviewable.length) }, worker));
  for (const result of results) {
    if (!result) continue;
    findings.push(...result.findings);
    suppressions.push(...result.suppressions);
  }
  const inputs = results.flatMap((result) => (result?.input ? [result.input] : []));
  if (inputs.length) {
    const { reviewTaint } = await import("./review-taint.js");
    reviewTaint(inputs, findings, suppressions, [...rules, ...LANGUAGE_RULES]);
  }
  const summary = {
    high: findings.filter((f) => f.severity === "high").length,
    medium: findings.filter((f) => f.severity === "medium").length,
    low: findings.filter((f) => f.severity === "low").length,
  };
  return {
    root,
    generatedAt: new Date().toISOString(),
    scope,
    base,
    filesReviewed: files,
    findings,
    inlineSuppressions: suppressions,
    summary,
    warnings,
  };
}
export function formatCodeReview(report: CodeReviewReport): string {
  return [
    "# ANVIL Code Review",
    "",
    "- Scope: " + report.scope,
    "- Files reviewed: " + report.filesReviewed.length,
    "- Findings: " +
      report.findings.length +
      " (high " +
      report.summary.high +
      ", medium " +
      report.summary.medium +
      ", low " +
      report.summary.low +
      ")",
    "",
    "## Findings",
    ...(report.findings.length
      ? report.findings.map(
          (f) =>
            "- **" +
            f.severity.toUpperCase() +
            " " +
            f.ruleId +
            "** — `" +
            f.file +
            ":" +
            f.line +
            "`: " +
            f.title +
            "\n  Evidence: `" +
            f.evidence +
            "`\n  Recommendation: " +
            f.recommendation
        )
      : ["- No configured heuristic patterns detected."]),
    "",
    "## Files reviewed",
    ...(report.filesReviewed.length ? report.filesReviewed.map((f) => "- `" + f + "`") : ["- None."]),
    "",
    "## Method and limitations",
    "- This is deterministic pattern-based triage, not an AI review, compiler analysis, or security audit.",
    "- Findings are heuristic candidates and may be false positives; absence of findings does not prove correctness or safety.",
    "- Review scope defaults to changed, non-deleted source files relative to the selected Git base. Use --all to scan the source tree.",
    ...report.warnings.map((w) => "- " + w),
  ].join("\n");
}
