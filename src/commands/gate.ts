import { reportCommandError, requireFolder } from "./arg-parse.js";
import { cliJson } from "./cli-json.js";
import path from "node:path";
import { evaluateGate, generateBaselineJson } from "../core/policy-engine.js";
import { mkdir, writeFile } from "node:fs/promises";
import { generateSarif } from "../core/sarif-formatter.js";
import { decide, type Decision } from "../core/decision.js";
import { saveLastGateRecord } from "../core/last-gate.js";

export function gateDecision(
  command: string,
  evaluation: Awaited<ReturnType<typeof evaluateGate>>,
  scope: Decision["scope"],
  reason?: string
): Decision {
  return decide({
    command,
    outcome: reason ? "nothing" : evaluation.passed ? "pass" : "fail",
    reason:
      reason ??
      (evaluation.passed ? "No rule of the policy was broken." : (evaluation.violations[0] ?? "A rule was broken.")),
    scope,
    testChanges: evaluation.testChanges,
    testsRan: false,
    policy: evaluation.policySource,
  });
}

export function gatePayload(target: string, evaluation: Awaited<ReturnType<typeof evaluateGate>>) {
  const located = (f: (typeof evaluation.activeFindings)[number]) =>
    f.category === "test-integrity" && !f.line ? { ...f, line: undefined } : f;
  return {
    ...([...evaluation.activeFindings, ...evaluation.suppressedFindings].some((f) => f.category === "test-integrity")
      ? { integritySchema: "anvil-integrity/v1.2" }
      : {}),
    gate: evaluation.passed ? "PASSED" : "FAILED",
    target,
    policySource: evaluation.policySource,
    baselineSource: evaluation.baselineSource,
    testsStatus: evaluation.testsStatus,
    testChanges: evaluation.testChanges,
    violations: evaluation.violations,
    warnings: evaluation.warnings,
    summary: evaluation.summary,
    activeFindings: evaluation.activeFindings.map(located),
    suppressedFindings: evaluation.suppressedFindings.map(located),
    inlineSuppressions: evaluation.inlineSuppressions,
  };
}

const VALUE_OPTIONS = [
  "--sarif",
  "--badge",
  "--policy",
  "--policy-ref",
  "--baseline",
  "--generate-baseline",
  "--since",
  "--tests-since",
  "--min-confidence",
  "--import-sarif",
];
const FLAG_OPTIONS = [
  "--diff",
  "--changed-lines",
  "--supply-chain",
  "--skip-agent-config",
  "--fail-on-warnings",
  "--json",
];

export async function runGate(_command: string, rest: string[]): Promise<void> {
  if (rest.includes("--help") || rest.includes("-h") || rest[0] === "help") {
    process.stdout.write(`Usage: anvil gate [path] [options]

Deterministic CI quality & security gate. Evaluates repository health, security secrets,
and code quality rules against policies. Emits human-readable reports, machine-readable JSON,
or OASIS SARIF v2.1.0 for PR comments and GitHub Security tab integration.

Options:
  --sarif PATH              Export findings to an OASIS SARIF v2.1.0 report file
  --badge PATH              Export a shields.io endpoint JSON file with the gate result
  --policy PATH             Custom JSON policy file (defaults to .anvil/policy.json if present)
  --policy-ref REF          Read baseline policy file from git ref (e.g. origin/main, HEAD~1)
  --baseline PATH           Baseline JSON file to suppress known existing findings
  --generate-baseline PATH  Export current findings as a baseline JSON file
  --since REF               Evaluate only files modified since git revision (e.g. origin/main, HEAD~1)
  --tests-since REF         Evaluate the whole project, and also check what changed in the tests, CI files and
                            policy since git revision. Without this, --since or --diff, a weakened test passes
  --diff                    Evaluate only modified files in current working tree relative to HEAD
  --changed-lines           With --since or --diff, count only findings on lines the change added or
                            modified (old findings elsewhere in a changed file no longer block)
  --min-confidence LEVEL    Minimum rule confidence to block gate (high, medium, low; default: medium)
  --import-sarif PATH       Import external SARIF v2.1.0 report (e.g. Semgrep, CodeQL, Snyk)
  --supply-chain            Include deep node_modules supply-chain & binary spoofing checks
  --skip-agent-config       Don't scan AI-agent configs (AGENTS.md, Claude hooks, MCP configs)
  --fail-on-warnings        Fail gate (exit 1) on medium-severity warnings as well as critical/high errors
  --json                    Output full gate evaluation in machine-readable JSON format
  --help                    Show this help message

Exit codes:
  0  Gate passed: all policy thresholds and security checks satisfied.
  1  Gate failed: critical/high vulnerabilities or policy violations detected.
`);
    return;
  }
  // An empty or mistyped option must stop the gate: without --since, for example, the test checks do not run.
  const wrong = rest.find(
    (arg, index) =>
      (VALUE_OPTIONS.includes(arg) && (!rest[index + 1] || rest[index + 1]!.startsWith("--"))) ||
      (arg.startsWith("--") && !VALUE_OPTIONS.includes(arg) && !FLAG_OPTIONS.includes(arg))
  );
  if (wrong) {
    reportCommandError(
      "gate",
      new Error(VALUE_OPTIONS.includes(wrong) ? `${wrong} requires a value` : `Unknown option ${wrong}`)
    );
    return;
  }
  const option = (name: string) => {
    const index = rest.indexOf(name);
    return index < 0 ? undefined : rest[index + 1];
  };
  const isJson = rest.includes("--json");
  const failOnWarnings = rest.includes("--fail-on-warnings");
  const diffOnly = rest.includes("--diff");
  const includeSupplyChain = rest.includes("--supply-chain");
  const sarifPath = option("--sarif");
  const badgePath = option("--badge");
  const policyPath = option("--policy");
  const policyRef = option("--policy-ref");
  const baselinePath = option("--baseline");
  const generateBaselinePath = option("--generate-baseline");
  const since = option("--since");
  const testsSince = option("--tests-since");
  const minConfidence = option("--min-confidence") as "high" | "medium" | "low" | undefined;
  const externalSarifPaths: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--import-sarif" && rest[i + 1] && !rest[i + 1]!.startsWith("--")) {
      externalSarifPaths.push(rest[i + 1]!);
    }
  }
  const positional = rest.filter(
    (arg, index) =>
      !arg.startsWith("--") &&
      arg !== sarifPath &&
      arg !== badgePath &&
      arg !== policyPath &&
      arg !== policyRef &&
      arg !== baselinePath &&
      arg !== generateBaselinePath &&
      arg !== since &&
      arg !== testsSince &&
      arg !== minConfidence &&
      rest[index - 1] !== "--import-sarif"
  );
  const target = path.resolve(positional[0] ?? ".");
  try {
    const evaluation = await evaluateGate(requireFolder(target), {
      policyPath,
      policyRef,
      baselinePath,
      failOnWarnings,
      since,
      testsSince,
      ...(diffOnly ? { diffOnly } : {}),
      ...(rest.includes("--changed-lines") ? { changedLinesOnly: true } : {}),
      minConfidence,
      externalSarifPaths: externalSarifPaths.length > 0 ? externalSarifPaths : undefined,
      skipAgentConfig: rest.includes("--skip-agent-config"),
      includeSupplyChain,
    });

    if (generateBaselinePath) {
      const outResolved = path.resolve(generateBaselinePath);
      await mkdir(path.dirname(outResolved), { recursive: true });
      await writeFile(outResolved, generateBaselineJson(evaluation.activeFindings), "utf8");
      if (!isJson) {
        process.stdout.write(
          `Generated baseline with ${evaluation.activeFindings.length} findings to ${path.relative(process.cwd(), outResolved)}\n`
        );
      }
    }

    if (sarifPath) {
      const sarifOutput = generateSarif({
        activeFindings: evaluation.activeFindings,
        suppressedFindings: evaluation.suppressedFindings,
        inlineSuppressions: evaluation.inlineSuppressions,
        filterSuppressed: true,
        targetRoot: target,
      });
      const outResolved = path.resolve(sarifPath);
      await mkdir(path.dirname(outResolved), { recursive: true });
      await writeFile(outResolved, sarifOutput, "utf8");
      if (!isJson) {
        process.stdout.write(`Exported SARIF report to ${path.relative(process.cwd(), outResolved)}\n`);
      }
    }

    if (badgePath) {
      const counts = [
        evaluation.summary.critical > 0 ? `${evaluation.summary.critical} critical` : "",
        evaluation.summary.high > 0 ? `${evaluation.summary.high} high` : "",
        evaluation.summary.medium > 0 && evaluation.summary.critical === 0 && evaluation.summary.high === 0
          ? `${evaluation.summary.medium} medium`
          : "",
      ].filter(Boolean);
      const badge = {
        schemaVersion: 1,
        label: "ANVIL gate",
        message: evaluation.passed ? "passed" : counts.length > 0 ? `failed · ${counts.join(", ")}` : "failed",
        color: evaluation.passed ? "brightgreen" : "red",
        cacheSeconds: 3600,
      };
      const outResolved = path.resolve(badgePath);
      await mkdir(path.dirname(outResolved), { recursive: true });
      await writeFile(outResolved, JSON.stringify(badge, null, 2) + "\n", "utf8");
      if (!isJson) {
        process.stdout.write(`Exported badge JSON to ${path.relative(process.cwd(), outResolved)}\n`);
      }
    }

    if (isJson) {
      const decision = gateDecision("gate", evaluation, {
        kind: evaluation.diffBase ? "changes" : "project",
        base: evaluation.diffBase ?? null,
        files: evaluation.reviewReport.filesReviewed.length,
      });
      process.stdout.write(cliJson("gate", { ...gatePayload(target, evaluation), decision }) + "\n");
    } else {
      const lines = [
        `# ANVIL CI Quality & Security Gate`,
        `Target: ${target}`,
        `Status: ${evaluation.passed ? "PASSED" : "FAILED"}`,
        `Policy: ${evaluation.policySource}`,
        `Tests: ${evaluation.testsStatus === "not-configured" ? "missing test command (static gate only — unit tests not run)" : "not run by static gate"}`,
      ];
      const primaryTest = evaluation.detectedTestCommands?.[0];
      if (evaluation.testsStatus !== "not-configured" && primaryTest) {
        lines.push(`Test command detected: ${primaryTest.command.join(" ")} (${primaryTest.source})`);
      }
      if (evaluation.testChanges === "not-checked")
        lines.push(
          "Test changes: NOT CHECKED. A weakened or deleted test passes this gate. Use --tests-since <base>, or run anvil check"
        );
      if (evaluation.baselineSource) {
        lines.push(
          `Baseline: ${evaluation.baselineSource} (${evaluation.summary.suppressedByBaseline} findings suppressed)`
        );
      }
      if (evaluation.diffBase) {
        lines.push(
          `Diff Scope: relative to ${evaluation.diffBase} (${evaluation.summary.suppressedByDiff ?? 0} findings outside diff)`
        );
      }
      lines.push(
        ``,
        `Findings Summary:`,
        `  Critical: ${evaluation.summary.critical}`,
        `  High:     ${evaluation.summary.high}`,
        `  Medium:   ${evaluation.summary.medium}`,
        `  Low:      ${evaluation.summary.low}`
      );
      if (evaluation.summary.suppressedByBaseline > 0) {
        lines.push(`  Suppressed by baseline: ${evaluation.summary.suppressedByBaseline}`);
      }
      if (evaluation.summary.suppressedByDiff && evaluation.summary.suppressedByDiff > 0) {
        lines.push(`  Suppressed by diff:     ${evaluation.summary.suppressedByDiff}`);
      }
      if (evaluation.summary.inlineSuppressions > 0) {
        lines.push(`  Inline suppressions:   ${evaluation.summary.inlineSuppressions}`);
      }
      if (evaluation.summary.advisoryLowConfidence && evaluation.summary.advisoryLowConfidence > 0) {
        lines.push(`  Advisory (low confidence): ${evaluation.summary.advisoryLowConfidence}`);
      }
      lines.push(``);
      if (evaluation.warnings && evaluation.warnings.length > 0) {
        lines.push(`Advisory Notices:`);
        for (const w of evaluation.warnings) {
          lines.push(`  ⚠ ${w}`);
        }
        lines.push(``);
      }
      const integrityFindings = evaluation.activeFindings.filter((f) => f.category === "test-integrity");
      if (!evaluation.passed && integrityFindings.length > 0) {
        lines.push(`Test-Integrity Findings (${integrityFindings.length}):`);
        for (const f of integrityFindings) {
          lines.push(`  ✗ ${f.id} ${f.file}: ${f.message}`);
        }
        lines.push(``);
      }
      if (evaluation.violations.length > 0) {
        lines.push(`Policy Violations:`);
        for (const v of evaluation.violations) {
          lines.push(`  ✗ ${v}`);
        }
        lines.push(``);
      }
      lines.push(
        evaluation.passed
          ? `✓ Gate passed: all policy thresholds satisfied.`
          : `✗ Gate failed: ${evaluation.violations.length} policy violations detected.`
      );
      if (evaluation.activeFindings.length > 0) {
        lines.push(
          "False positive? Run: npx anvil-engineering-workbench feedback <number>   (lists numbers: feedback --list)"
        );
      }
      process.stdout.write(lines.join("\n") + "\n");
    }

    await saveLastGateRecord(target, evaluation);

    if (!evaluation.passed) {
      process.exitCode = 1;
    }
  } catch (error) {
    process.stderr.write("ANVIL gate check failed: " + (error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  }
  return;
}
