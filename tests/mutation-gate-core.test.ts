import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runGate } from "../src/commands/gate.js";
import * as agentAudit from "../src/core/agent-security-audit.js";
import * as binaryAudit from "../src/core/binary-intelligence.js";
import { formatCodeReview, reviewProject, type ReviewFinding } from "../src/core/code-review.js";
import * as review from "../src/core/code-review.js";
import {
  DEFAULT_GATE_POLICY,
  computeFindingFingerprint,
  evaluateGate,
  isRunningInContainer,
  loadBaseline,
  loadGatePolicy,
  validateGatePolicy,
  type GateEvaluation,
} from "../src/core/policy-engine.js";
import {
  blankQuotedStrings,
  isCommentLine,
  isTestOrExamplePath,
  multilineStringLines,
} from "../src/core/review-rules.js";
import * as security from "../src/core/security-scanner.js";
import * as supplyChain from "../src/core/supply-chain-scanner.js";
import * as integrity from "../src/core/verified-loop.js";

const emptyCounts = {
  critical: 0,
  high: 0,
  medium: 0,
  low: 0,
  suppressedByBaseline: 0,
  suppressedByDiff: 0,
  inlineSuppressions: 0,
  advisoryLowConfidence: 0,
};
const noTests =
  "No test command configured in workspace manifest; anvil gate evaluates static rules only and unit tests were not run (tests: inconclusive).";
const dynamicEvaluation = "Avoid evaluating generated strings. Prefer explicit parsers or allow-listed operations.";
let root: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-gate-core-")));
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
});

async function file(name: string, content: string): Promise<string> {
  const destination = path.join(root, name);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, content, "utf8");
  return destination;
}

function git(...args: string[]): string {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, "no-global-gitconfig") };
  const options = {
    cwd: root,
    encoding: "utf8" as const,
    env,
  };
  return execFileSync("git", args, { ...options, shell: false }).trim();
}

function initGit(): void {
  git("init", "-q", "--initial-branch=main");
  git("config", "user.name", "ANVIL test");
  git("config", "user.email", "anvil@example.com");
  git("config", "core.autocrlf", "false");
}

function commit(message: string): void {
  git("add", ".");
  git("commit", "-qm", message);
}

async function gate(...args: string[]) {
  let stdout = "";
  let stderr = "";
  const originalExit = process.exitCode;
  const out = vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    stdout += String(chunk);
    return true;
  });
  const err = vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    stderr += String(chunk);
    return true;
  });
  try {
    process.exitCode = undefined;
    await runGate("gate", [root, ...args]);
    return { stdout, stderr, exit: process.exitCode ?? 0 };
  } finally {
    out.mockRestore();
    err.mockRestore();
    process.exitCode = originalExit;
  }
}

function decision(result: GateEvaluation) {
  return { passed: result.passed, violations: result.violations, summary: result.summary };
}

async function sarif(...results: Array<[string, "error" | "warning" | "note", string?, number?]>) {
  return file(
    "input.sarif",
    JSON.stringify({
      version: "2.1.0",
      runs: [
        {
          tool: { driver: { name: "Fixture linter" } },
          results: results.map(([ruleId, level, uri = "src/main.ts", startLine = 1]) => ({
            ruleId,
            level,
            message: { text: "Fixture finding for " + ruleId },
            locations: [{ physicalLocation: { artifactLocation: { uri }, region: { startLine } } }],
          })),
        },
      ],
    })
  );
}

describe("gate policy thresholds and confidence", () => {
  const thresholds = [
    {
      key: "maxCritical",
      severity: "critical",
      label: "Critical findings",
      ruleId: "fixture-credential",
      level: "error",
    },
    { key: "maxHigh", severity: "high", label: "High-severity findings", ruleId: "fixture-error", level: "error" },
    {
      key: "maxMedium",
      severity: "medium",
      label: "Medium-severity findings",
      ruleId: "fixture-warning",
      level: "warning",
    },
    {
      key: "maxReviewHigh",
      severity: "high",
      label: "High-severity code review findings",
      ruleId: "ANVIL-R001",
      level: "error",
    },
  ] as const;

  for (const { key, severity, label, ruleId, level } of thresholds) {
    it.each([0, 1, 2])(`${key} with %i findings and a limit of one`, async (count) => {
      const policyPath = await file(
        "policy.json",
        JSON.stringify({
          security: {
            maxCritical: 4,
            maxHigh: 4,
            maxMedium: 4,
            failOnSecrets: false,
            ...(key === "maxReviewHigh" ? {} : { [key]: 1 }),
          },
          quality: key === "maxReviewHigh" ? { maxReviewHigh: 1 } : {},
        })
      );
      const source = "review";
      let externalSarifPaths: string[] | undefined;
      if (key === "maxReviewHigh") {
        await file("src/main.ts", "eval(value);\n".repeat(count));
      } else {
        externalSarifPaths = [
          await sarif(
            ...Array.from({ length: count }, (_, i): [string, typeof level, string, number] => [
              ruleId,
              level,
              "src/main.ts",
              i + 1,
            ])
          ),
        ];
      }
      const result = await evaluateGate(root, { policyPath, externalSarifPaths });
      expect(decision(result)).toEqual({
        passed: count <= 1,
        violations: count > 1 ? [`${label} exceeded limit: found 2, max allowed 1`] : [],
        summary: { ...emptyCounts, [severity]: count },
      });
      expect(
        result.activeFindings.map(({ id, severity, source, file, line, confidence }) => [
          id,
          severity,
          source,
          file,
          line,
          confidence,
        ])
      ).toEqual(Array.from({ length: count }, (_, i) => [ruleId, severity, source, "src/main.ts", i + 1, "high"]));
    });
  }

  it("enforces fail-on-warnings and preserves the other thresholds", async () => {
    await file("src/ui.ts", "view.innerHTML = markup;\n");
    const ordinary = await evaluateGate(root);
    expect(decision(ordinary)).toEqual({ passed: true, violations: [], summary: { ...emptyCounts, medium: 1 } });
    const strict = await gate("--json", "--fail-on-warnings");
    expect([strict.exit, strict.stderr]).toEqual([1, ""]);
    const json = JSON.parse(strict.stdout);
    expect([json.gate, json.violations, json.summary]).toEqual([
      "FAILED",
      ["Medium-severity findings exceeded limit: found 1, max allowed 0"],
      { ...emptyCounts, medium: 1 },
    ]);
    expect(json.activeFindings).toEqual(ordinary.activeFindings);
  });

  it.each([
    ["high", { high: 1, medium: 1, advisoryLowConfidence: 2 }],
    ["medium", { high: 1, medium: 2, advisoryLowConfidence: 1 }],
    ["low", { high: 2, medium: 2, advisoryLowConfidence: 0 }],
  ] as const)("counts exact findings at min-confidence %s", async (minConfidence, counts) => {
    await file(
      "src/main.ts",
      [
        "eval(value);",
        "view.innerHTML = markup;",
        "const example = 'eval(value)';",
        // anvil-disable-next-line ANVIL-R006 -- this literal is written to an isolated review fixture
        "const view = <Card dangerouslySetInnerHTML={data} />;",
      ].join("\n")
    );
    const policy = await file(
      "policy.json",
      JSON.stringify({ security: { maxHigh: 4, maxMedium: 4 }, quality: { maxReviewHigh: 4 } })
    );
    const result = await gate("--json", "--policy", policy, "--min-confidence", minConfidence);
    expect([result.exit, result.stderr]).toEqual([0, ""]);
    const report = JSON.parse(result.stdout);
    expect([report.gate, report.violations, report.summary]).toEqual(["PASSED", [], { ...emptyCounts, ...counts }]);
    expect(
      report.activeFindings.map(({ id, line, confidence }: { id: string; line: number; confidence: string }) => [
        id,
        line,
        confidence,
      ])
    ).toEqual([
      ["ANVIL-R001", 1, "high"],
      ["ANVIL-R003", 2, "medium"],
      ["ANVIL-R001", 3, "low"],
      ["ANVIL-R006", 4, "high"],
    ]);
    const advisories = counts.advisoryLowConfidence;
    expect(report.warnings).toEqual(
      advisories
        ? [
            `${advisories} heuristic finding(s) with confidence below '${minConfidence}' were demoted to non-blocking advisory notices.`,
            noTests,
          ]
        : [noTests]
    );
  });
});

describe("JavaScript and TypeScript review", () => {
  const cases = [
    ["ANVIL-R001", "high", "high", "Dynamic code evaluation", "eval(value);", "JSON.parse(value);", dynamicEvaluation],
    [
      "ANVIL-R002",
      "medium",
      "medium",
      "Shell execution API usage",
      "cp.exec(command);",
      "matcher.exec(value);",
      "Review argument handling, executable allow-lists, and whether shell mode is enabled. Prefer argument arrays and avoid shell interpolation.",
    ],
    [
      "ANVIL-R003",
      "medium",
      "medium",
      "HTML injection sink",
      "node.outerHTML = value;",
      "node.textContent = value;",
      "Avoid assigning untrusted strings to HTML sinks. Use textContent or a vetted sanitizer.",
    ],
    [
      "ANVIL-R004",
      "low",
      "high",
      "TypeScript error suppression",
      "// @ts-ignore",
      "// @ts-expect-error: fixture",
      "Prefer @ts-expect-error with an explanation, or correct the underlying type mismatch.",
    ],
    [
      "ANVIL-R005",
      "low",
      "medium",
      "Potentially empty catch block",
      "try { work(); } catch (err) { }",
      "try { work(); } catch (err) { log(err); }",
      "Handle, report, or deliberately document the error instead of silently discarding it.",
    ],
    [
      "ANVIL-R006",
      "medium",
      "high",
      "Dangerously injected HTML property",
      // anvil-disable-next-line ANVIL-R006 -- this literal is written to an isolated review fixture
      "return <Card dangerouslySetInnerHTML={content} />;",
      "return <Card text={content} />;",
      "Ensure content is trusted or sanitized immediately before rendering.",
    ],
  ] as const;

  it.each(cases)(
    "reports exactly %s and ignores its safe counterpart",
    async (ruleId, severity, confidence, title, evidence, safe, recommendation) => {
      await file("src/entry.TSX", [safe, "  " + evidence, safe].join("\r\n"));
      const expected: ReviewFinding = {
        ruleId,
        severity,
        confidence,
        title,
        evidence,
        recommendation,
        file: "src/entry.TSX",
        line: 2,
      };
      const report = await reviewProject(root, { all: true });
      expect(report).toEqual({
        root,
        generatedAt: expect.any(String),
        scope: "source-files",
        base: "HEAD",
        filesReviewed: ["src/entry.TSX"],
        findings: [expected],
        inlineSuppressions: [],
        warnings: [],
        summary: { high: 0, medium: 0, low: 0, [severity]: 1 },
      });
      expect(formatCodeReview(report)).toContain(
        `- **${severity.toUpperCase()} ${ruleId}** — \`src/entry.TSX:2\`: ${title}\n  Evidence: \`${evidence}\`\n  Recommendation: ${recommendation}`
      );
    }
  );

  it("distinguishes fixed argument lists, shell interpolation, other receivers and textual examples", async () => {
    const lines = [
      "new Function(body);",
      "sandbox.eval(input);",
      "spawn(program, values, { shell: true });",
      "execFile(program, [arg]);",
      "spawn(program, args, { shell: false });",
      "childProcess.exec(program + name);",
      'const example = "spawn(command)";',
      "return pattern.exec(value);",
      "myexec(value);",
      "node.innerHTML = content;",
      "return node.innerHTML;",
      ".innerHTML = content;",
      "try { work(); } catch {}",
      'const sample = "@ts-ignore";',
      "// eval(value);",
      "/* eval(value); */",
      " * eval(value);",
      "eval(" + "a".repeat(250) + ");",
      "/* eval(comment); */ JSON.parse(value);",
      "/* harmless */ eval(afterComment);",
      "// @ts-ignore: eval(value) is explanatory text",
    ];
    await file("src/ci.cts", lines.join("\n"));
    const report = await reviewProject(root, { all: true });
    expect(
      report.findings.map(({ ruleId, line, severity, confidence, evidence }) => [
        ruleId,
        line,
        severity,
        confidence,
        evidence,
      ])
    ).toEqual([
      ["ANVIL-R001", 1, "high", "high", lines[0]],
      ["ANVIL-R001", 2, "high", "low", lines[1]],
      ["ANVIL-R002", 3, "medium", "high", lines[2]],
      ["ANVIL-R002", 4, "medium", "low", lines[3]],
      ["ANVIL-R002", 5, "medium", "low", lines[4]],
      ["ANVIL-R002", 6, "medium", "high", lines[5]],
      ["ANVIL-R002", 7, "medium", "low", lines[6]],
      ["ANVIL-R003", 10, "medium", "medium", lines[9]],
      ["ANVIL-R003", 12, "medium", "low", lines[11]],
      ["ANVIL-R005", 13, "low", "medium", lines[12]],
      ["ANVIL-R001", 18, "high", "high", "eval(" + "a".repeat(235)],
      ["ANVIL-R001", 20, "high", "high", lines[19]],
      ["ANVIL-R004", 21, "low", "high", lines[20]],
    ]);
    expect(report.summary).toEqual({ high: 4, medium: 7, low: 2 });
  });

  it("selects changed source paths in sorted order and reports an empty change", async () => {
    for (const name of ["src/keep.ts", "src/deleted.ts", "src/z.ts", "src/a.mts"])
      await file(name, "JSON.parse(value);\n");
    initGit();
    commit("base");
    const empty = await reviewProject(root, { base: "HEAD" });
    expect([empty.scope, empty.base, empty.filesReviewed, empty.findings, empty.warnings]).toEqual([
      "changed-files",
      "HEAD",
      [],
      [],
      ["No changed source files found. Use --all to review the source tree."],
    ]);
    expect(formatCodeReview(empty)).toContain(
      "## Findings\n- No configured heuristic patterns detected.\n\n## Files reviewed\n- None."
    );
    await rm(path.join(root, "src/deleted.ts"));
    await file("readme.txt", "eval(value);\n");
    await file("src/z.ts", "eval(z);\n");
    await file("src/a.mts", "eval(a);\n");
    await file("examples/sample.py", "eval(value)\n");
    const changed = await reviewProject(root);
    expect(changed.filesReviewed).toEqual(["examples/sample.py", "src/a.mts", "src/z.ts"]);
    expect(changed.findings.map(({ file, evidence }) => [file, evidence])).toEqual([
      ["src/a.mts", "eval(a);"],
      ["src/z.ts", "eval(z);"],
    ]);
    expect(changed.warnings).toEqual([]);
    expect(formatCodeReview(changed)).toContain(
      "## Files reviewed\n- \`examples/sample.py\`\n- \`src/a.mts\`\n- \`src/z.ts\`"
    );
  });

  it("walks source paths but skips hidden and generated directories and non-source files", async () => {
    for (const name of [
      ".hidden/a.ts",
      "node_modules/a.ts",
      "dist/a.ts",
      "build/a.ts",
      "coverage/a.ts",
      "vendor/a.ts",
      "target/a.ts",
      "venv/a.ts",
      "__pycache__/a.ts",
      "src/data.md",
      "src/" + "deep/".repeat(12) + "out.ts",
    ])
      await file(name, "eval(value);");
    await file("src/nested/app.js", "eval(actual);");
    const report = await reviewProject(root, { all: true, base: "feature" });
    expect([
      report.scope,
      report.base,
      report.filesReviewed,
      report.findings.map(({ evidence }) => evidence),
      report.warnings,
    ]).toEqual(["source-files", "feature", ["src/nested/app.js"], ["eval(actual);"], []]);
  });

  it("keeps only matching suppressions and ignores a reasonless next-line directive", async () => {
    await file(
      "a.ts",
      [
        "// anvil-disable-next-line ANVIL-R001 -- audited: fixed input",
        "eval(value);",
        "// anvil-disable-next-line ANVIL-R001 --   ",
        "eval(other);",
        "node.innerHTML = markup; /* anvil-disable-line ANVIL-R003 : sanitized */",
        "// anvil-disable-next-line ANVIL-R003 -- wrong rule",
        "eval(more);",
      ].join("\n")
    );
    await file(
      "by-file.ts",
      "/* anvil-disable-file anvil-r001, ANVIL-R003 -- fixed fixture */\neval(value); node.innerHTML = markup;\n"
    );
    await file("hash.py", "# anvil-disable-next-line ANVIL-R009 -- parsed input\neval(synthetic_input)\n");
    await file("hash.rb", '# anvil-disable-next-line ANVIL-R008 -- fixed input\nsystem("echo #{value}")\n');
    const report = await reviewProject(root, { all: true });
    expect(report.findings.map(({ ruleId, file, line }) => [ruleId, file, line])).toEqual([
      ["ANVIL-R001", "a.ts", 4],
      ["ANVIL-R001", "a.ts", 7],
    ]);
    expect(report.inlineSuppressions).toEqual([
      { file: "a.ts", line: 2, ruleId: "ANVIL-R001", type: "next-line", reason: "audited: fixed input" },
      { file: "a.ts", line: 5, ruleId: "ANVIL-R003", type: "line", reason: "sanitized" },
      { file: "by-file.ts", line: 2, ruleId: "ANVIL-R001", type: "file", reason: "fixed fixture" },
      { file: "by-file.ts", line: 2, ruleId: "ANVIL-R003", type: "file", reason: "fixed fixture" },
      { file: "hash.py", line: 2, ruleId: "ANVIL-R009", type: "next-line", reason: "parsed input" },
      { file: "hash.rb", line: 2, ruleId: "ANVIL-R008", type: "next-line", reason: "fixed input" },
    ]);
    const result = await evaluateGate(root);
    expect(decision(result)).toEqual({
      passed: false,
      violations: [
        "High-severity findings exceeded limit: found 2, max allowed 0",
        "Policy forbids inline suppressions (allowInlineSuppressions=false): detected 6 inline suppression(s) in code",
      ],
      summary: { ...emptyCounts, high: 2, inlineSuppressions: 6 },
    });
    expect(result.inlineSuppressions).toEqual(report.inlineSuppressions);
  });

  it("keeps shell receiver boundaries and merges matching suppression directives", async () => {
    await file(
      "ops.js",
      [
        "exec(program);",
        "execSync(program);",
        "execFileSync(program);",
        "spawnSync(program);",
        "child_process.exec(program);",
        "childprocess.exec(program);",
        "shell.exec(program);",
        "shelljs.exec(program);",
        "token.exec(program);",
        "$exec(program);",
        "syntax.exec = callback;",
        "exec(program); // anvil-disable-line ALL -- constant fixture",
        "/* anvil-disable-next-line ANVIL-R002 -- prior: fixed */",
        "cp.exec(program); // anvil-disable-line anvil-r002 -- scoped",
      ].join("\n")
    );
    await file(
      "unrestricted.js",
      ["// anvil-disable-file ALL -- pure fixture", "eval(value); cp.exec(program);"].join("\n")
    );
    const report = await reviewProject(root, { all: true });
    expect(
      report.findings.map(({ ruleId, line, severity, confidence }) => [ruleId, line, severity, confidence])
    ).toEqual(Array.from({ length: 8 }, (_, i) => ["ANVIL-R002", i + 1, "medium", "medium"]));
    expect(report.inlineSuppressions).toEqual([
      { file: "ops.js", line: 12, ruleId: "ANVIL-R002", type: "line", reason: "constant fixture" },
      { file: "ops.js", line: 14, ruleId: "ANVIL-R002", type: "line", reason: "prior: fixed; scoped" },
      { file: "unrestricted.js", line: 2, ruleId: "ANVIL-R001", type: "file", reason: "pure fixture" },
      { file: "unrestricted.js", line: 2, ruleId: "ANVIL-R002", type: "file", reason: "pure fixture" },
    ]);
  });
});

describe("gate scope, policy files and interchange", () => {
  it("scopes by policy diffOnly and --diff, and counts unchanged lines and files separately", async () => {
    await file(".anvil/policy.json", '{"integrity":"off","quality":{"diffOnly":true}}');
    await file("src/unchanged.ts", "eval(first);\n");
    await file("src/changed.ts", "eval(old);\n\nexport const ready = true;\n");
    await file("src/deleted.ts", "eval(deleted);\n");
    initGit();
    commit("base");
    await rm(path.join(root, "src/deleted.ts"));
    await file("src/changed.ts", "eval(old);\n\nexport const ready = true;\neval(added);\n");

    const policyScoped = await evaluateGate(root);
    expect([policyScoped.diffBase, policyScoped.summary]).toEqual([
      "HEAD",
      { ...emptyCounts, high: 2, suppressedByDiff: 1 },
    ]);
    const cli = await gate("--diff", "--changed-lines");
    expect([cli.exit, cli.stderr]).toEqual([1, ""]);
    expect(cli.stdout.split("\n").filter((line) => /Diff Scope|Suppressed by diff|did not touch/.test(line))).toEqual([
      "Diff Scope: relative to HEAD (2 findings outside diff)",
      "  Suppressed by diff:     2",
      "  ⚠ 1 finding(s) in changed files are on lines this change did not touch and were not counted (changed-lines mode).",
    ]);
    commit("change");
    const committed = await evaluateGate(root, { since: "HEAD~1", changedLinesOnly: true });
    expect(decision(committed)).toEqual({
      passed: false,
      violations: ["High-severity findings exceeded limit: found 1, max allowed 0"],
      summary: { ...emptyCounts, high: 1, suppressedByDiff: 2 },
    });
    expect(committed.activeFindings.map(({ file, line, snippet }) => [file, line, snippet])).toEqual([
      ["src/changed.ts", 4, "eval(added);"],
    ]);
    const since = await gate("--json", "--since", "HEAD~1", "--changed-lines");
    expect([since.exit, since.stderr, JSON.parse(since.stdout).activeFindings]).toEqual([
      1,
      "",
      committed.activeFindings,
    ]);
    const empty = await evaluateGate(root, { diffOnly: true });
    expect(decision(empty)).toEqual({ passed: true, violations: [], summary: { ...emptyCounts, suppressedByDiff: 3 } });
    expect(empty.warnings).toEqual([
      "No changed files relative to HEAD, so the diff-scoped gate checked nothing. To review committed work on a branch, use --since <base> (for example --since origin/main).",
      noTests,
    ]);
    await expect(evaluateGate(root, { since: "absent-base" })).rejects.toThrow(
      "Git diff failed for --since absent-base:"
    );
    await expect(evaluateGate(root, { diffOnly: false, changedLinesOnly: true })).rejects.toThrow(
      "Changed-lines mode needs a diff scope: add --since <base> or --diff."
    );
  });

  it.each([
    ["{broken", "Failed to parse policy JSON"],
    ['{"security":{"maxHihg":1}}', 'security: Unrecognized key: "maxHihg"'],
    ['{"quality":{"minConfidence":"urgent"}}', "quality.minConfidence:"],
  ])("rejects invalid --policy and committed --policy-ref data (%s)", async (content, diagnostic) => {
    const policy = await file(".anvil/policy.json", content);
    initGit();
    commit("invalid policy");
    const explicit = await gate("--policy", policy, "--policy-ref", "missing", "--json");
    expect([explicit.exit, explicit.stdout]).toEqual([1, ""]);
    expect(explicit.stderr).toContain(`Failed to load policy file at ${policy}:`);
    expect(explicit.stderr).toContain(diagnostic);
    const fromRef = await gate("--policy-ref", "HEAD", "--json");
    expect([fromRef.exit, fromRef.stdout]).toEqual([1, ""]);
    expect(fromRef.stderr).toContain('Failed to load policy from git ref "HEAD:.anvil/policy.json":');
    expect(fromRef.stderr).toContain(diagnostic);
  });

  it("loads a committed policy instead of the working file and rejects an absent ref", async () => {
    await file(".anvil/policy.json", '\uFEFF{"security":{"maxHigh":2},"quality":{}}');
    initGit();
    commit("valid policy");
    await file(".anvil/policy.json", "not json");
    const valid = await gate("--policy-ref", "HEAD", "--json");
    expect([valid.exit, valid.stderr, JSON.parse(valid.stdout).policySource]).toEqual([
      0,
      "",
      "git:HEAD:.anvil/policy.json",
    ]);
    const absent = await gate("--policy-ref", "missing-ref", "--json");
    expect([absent.exit, absent.stdout]).toEqual([1, ""]);
    expect(absent.stderr).toContain('Failed to load policy from git ref "missing-ref:.anvil/policy.json":');
  });

  it("round-trips a baseline despite shifted lines and preserves a new finding", async () => {
    await file("src/main.ts", "eval(existing);\n");
    const baseline = path.join(root, "out", "baseline.json");
    const generated = await gate("--generate-baseline", baseline, "--json");
    expect([generated.exit, generated.stderr]).toEqual([1, ""]);
    const hash = createHash("sha256").update("eval(existing);").digest("hex").slice(0, 16);
    const saved = JSON.parse(await readFile(baseline, "utf8"));
    expect(saved).toEqual({
      version: 1,
      generatedAt: expect.any(String),
      count: 1,
      findings: [
        {
          fingerprint: `review:ANVIL-R001:src/main.ts:${hash}`,
          source: "review",
          ruleId: "ANVIL-R001",
          file: "src/main.ts",
          line: 1,
          snippetHash: hash,
          severity: "high",
          message: dynamicEvaluation,
        },
      ],
    });
    await file("src/main.ts", "\n  eval(existing); \neval(added);\n");
    const scoped = await gate("--baseline", baseline, "--json");
    expect([scoped.exit, scoped.stderr]).toEqual([1, ""]);
    const report = JSON.parse(scoped.stdout);
    expect([report.gate, report.baselineSource, report.summary]).toEqual([
      "FAILED",
      baseline,
      { ...emptyCounts, high: 1, suppressedByBaseline: 1 },
    ]);
    expect(
      report.activeFindings.map(({ line, snippet }: { line: number; snippet: string }) => [line, snippet])
    ).toEqual([[3, "eval(added);"]]);
    expect(report.suppressedFindings).toEqual([
      {
        ...JSON.parse(generated.stdout).activeFindings[0],
        line: 2,
        legacyFingerprint: "review:ANVIL-R001:src/main.ts:2",
      },
    ]);
  });

  it("imports all SARIF severities and exports their exact levels and locations", async () => {
    const input = await sarif(
      ["fixture-credential", "error", "src/config.ts", 7],
      ["fixture-error", "error", "src/app.ts", 2],
      ["fixture-warning", "warning", "src/app.ts", 3],
      ["fixture-note", "note", "src/app.ts", 4]
    );
    const output = path.join(root, "out/report.sarif");
    const result = await gate("--json", "--import-sarif", input, "--sarif", output);
    expect([result.exit, result.stderr]).toEqual([1, ""]);
    const report = JSON.parse(result.stdout);
    expect([report.gate, report.violations, report.summary]).toEqual([
      "FAILED",
      [
        "Critical findings exceeded limit: found 1, max allowed 0",
        "High-severity findings exceeded limit: found 1, max allowed 0",
      ],
      { ...emptyCounts, critical: 1, high: 1, medium: 1, low: 1 },
    ]);
    expect(report.activeFindings.map(({ id, severity }: { id: string; severity: string }) => [id, severity])).toEqual([
      ["fixture-credential", "critical"],
      ["fixture-error", "high"],
      ["fixture-warning", "medium"],
      ["fixture-note", "low"],
    ]);
    const exported = JSON.parse(await readFile(output, "utf8"));
    expect(exported.version).toBe("2.1.0");
    expect(
      exported.runs[0].results.map(
        ({
          ruleId,
          level,
          locations,
        }: {
          ruleId: string;
          level: string;
          locations: { physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number } } }[];
        }) => [
          ruleId,
          level,
          locations[0]?.physicalLocation.artifactLocation.uri,
          locations[0]?.physicalLocation.region.startLine,
        ]
      )
    ).toEqual([
      ["fixture-credential", "error", "src/config.ts", 7],
      ["fixture-error", "error", "src/app.ts", 2],
      ["fixture-warning", "warning", "src/app.ts", 3],
      ["fixture-note", "note", "src/app.ts", 4],
    ]);
  });
});

const tick = String.fromCharCode(96);
const queryTemplate = tick + "SELECT id FROM items WHERE id = ${id}" + tick;
const directSqlTitle = "SQL statement built from a string with values in it";
const builtSqlTitle = "SQL text built from values (check where it is executed)";
const shellTitle = "Shell command built from a string with values in it";
const py = [".py"];
const go = [".go"];
const jvm = [".java", ".kt", ".kts"];
const cs = [".cs"];
const rb = [".rb"];
const php = [".php"];
const js = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"];

type PatternCase = {
  extensions: string[];
  yes: string[];
  no: string[];
  outsideStrings?: true;
};

const directSql: PatternCase[] = [
  {
    extensions: py,
    yes: [
      'db.execute(f"SELECT id FROM items WHERE id = {key}")',
      "db.executemany ( f'INSERT INTO items VALUES ({key})')",
      'db.executescript ("DELETE FROM items WHERE id = %s" % (key,))',
      "db.raw('UPDATE items SET id = ' + key)",
      "db.text('order by {}'.format (key))",
      "db.EXECUTE('WHERE id = %s' % key)",
    ],
    no: [
      'db.execute("SELECT id FROM items WHERE id = %s", (key,))',
      'db.execute(f"SELECT id FROM items")',
      'db.execute(f"SELECT id {key}")',
      'db.execute(f"SELECT id FROM items", {key})',
      'db.execute(f"hello {key}")',
      'db.execute("SELECT id FROM items" %  )',
      "db.text('WHERE id' +  )",
      'db.execute("SELECT id FROM items".formatting(key))',
      'db.execute("select id FROM items)',
      'db.query(f"DELETE FROM items WHERE id = {key}")',
      'db.execute("SELECT id FROM items" if ready else "SELECT 0")',
    ],
  },
  {
    extensions: go,
    yes: [
      'db.Query("SELECT id FROM items" + clause)',
      'db.QueryRow("UPDATE items SET id = " + key)',
      'db.Exec("DELETE FROM items WHERE id = " + key)',
      'db.QueryContext(ctx, fmt.Sprintf("INSERT INTO items VALUES (%s)", key))',
      'db.QueryRowContext ( ctx ,  "order by " + field)',
      'db.ExecContext(ctx, "SELECT id FROM items" + clause)',
      'db.Raw(fmt.Sprintf("WHERE id = %s", key))',
      'db.QUERY("SELECT id FROM items" + clause)',
    ],
    no: [
      'db.Query("SELECT id FROM items WHERE id = $1", key)',
      'db.QueryContext(req, "SELECT id FROM items" + clause)',
      'db.Query(ctx "SELECT id FROM items" + clause)',
      'db.Query("hello" + key)',
      'db.Query(fmt.Sprintf("display %s", name))',
      'db.Query(fmtXSprintf("SELECT id FROM items %s", clause))',
      'db.Query(fmt.Sprintf("SELECT id"))',
      'db.Query("SELECT id FROM items + clause)',
    ],
  },
  {
    extensions: jvm,
    yes: [
      'st.executeQuery("SELECT id FROM items WHERE id = " + key)',
      'st.executeUpdate("UPDATE items SET id = " + key)',
      'st.executeLargeUpdate("DELETE FROM items " + clause)',
      'st.execute("INSERT INTO items VALUES ($key)")',
      'st.addBatch ( "WHERE id = ${key}")',
      'c.prepareStatement("ORDER BY " + column)',
      'db.createQuery("SELECT id FROM items" + clause)',
      'db.createNativeQuery("SELECT id FROM items WHERE id = $key")',
      'db.EXECUTE("DELETE FROM items " + clause)',
    ],
    no: [
      'c.prepareStatement("SELECT id FROM items WHERE id = ?")',
      'st.executeQuery("SELECT id" + body)',
      'st.executeQuery("SELECT id FROM items $")',
      'st.executeQuery("SELECT id FROM items ${ }")',
      'st.executeQuery("SELECT id FROM items" - clause)',
      'st.executeQuery("display " + label)',
      'st.executeQuery("hello"; "SELECT id FROM items" + clause)',
    ],
  },
  {
    extensions: cs,
    yes: [
      'new SqlCommand($"SELECT id FROM items WHERE id = {key}", db)',
      'new NpgsqlCommand("SELECT id FROM items" + clause)',
      'new MySqlCommand("WHERE id = " + key)',
      'new SqliteCommand("DELETE FROM items " + clause)',
      'new OleDbCommand("INSERT INTO items " + clause)',
      'new OdbcCommand("UPDATE items SET id = " + key)',
      'new FakeSqlCommand("ORDER BY " + col)',
      'db.FromSqlRaw($@"SELECT id FROM items {clause}")',
      'db.ExecuteSqlRaw("DELETE FROM items " + clause)',
      'db.ExecuteSqlRawAsync("DELETE FROM items " + clause)',
      'db.Query<Item>("SELECT id FROM items" + suffix)',
      'db.QueryAsync<Item> ( $"WHERE id = {key}")',
      'db.Execute("DELETE FROM items " + clause)',
      'db.ExecuteAsync("DELETE FROM items " + clause)',
    ],
    no: [
      'new SqlCommand("SELECT id FROM items WHERE id = @key", db)',
      'new PlainCommand("SELECT id FROM items" + clause)',
      'db.Query<Item("WHERE id = " + key)',
      'db.Query("hello" + key)',
      'db.Execute(@"DELETE FROM items {clause}")',
      'db.Execute($"DELETE FROM items")',
      'db.Execute("hello"; "DELETE FROM items " + clause)',
    ],
  },
  {
    extensions: rb,
    yes: [
      'Item.where("id = #{key}")',
      'Item.having "id = #{key}"',
      'Item.where("title LIKE #{pattern}")',
      'Item.find_by_sql("#{query}")',
      'db.exec_query("#{query}")',
      'db.execute "#{query}"',
      'db.select_all("#{query}")',
      'db.select_value("#{query}")',
      'connection.execute("#{query}")',
    ],
    no: [
      'Item.where("id = ?", key)',
      "Item.where('id = #{key}')",
      'Item.where("id = #key")',
      'Item.where("id"); "#{key}"',
      "Item.where({ id: key })",
      'Item.group("#{col}")',
      'Item.joins("#{join}")',
      'Item.format("#{label}")',
    ],
  },
  {
    extensions: php,
    yes: [
      'mysqli_query($db, "SELECT id FROM items WHERE id = $key")',
      'mysql_query ($db , "INSERT INTO items VALUES ($key)")',
      '$db->query ( "DELETE FROM items WHERE id = " . $key)',
      "$db->exec('UPDATE items SET id = ' . $key)",
      '$db->prepare("ORDER BY $field")',
    ],
    no: [
      '$db->prepare("SELECT id FROM items WHERE id = :key")',
      'mysqlXquery($db, "DELETE FROM items WHERE id = $key")',
      'mysqli_query(db, "DELETE FROM items WHERE id = $key")',
      'mysqli_query($db "DELETE FROM items WHERE id = $key")',
      "$db->exec('UPDATE items SET id = $key')",
      '$db->query("DELETE FROM items WHERE id = $")',
      '$db->query("DELETE FROM items WHERE id = " + $key)',
      '$db->query("display $key")',
    ],
  },
  {
    extensions: js,
    yes: [
      "db.query(" + queryTemplate + ")",
      'db.execute("WHERE id = " + key)',
      "db.raw('INSERT INTO items ' + tail)",
      'db.unsafe("DELETE FROM items " + tail)',
      'db.$queryRawUnsafe("SELECT id FROM items" + clause)',
      'db.$executeRawUnsafe ("UPDATE items SET id = " + key)',
      'db.QUERY("SELECT id FROM items" + clause)',
    ],
    no: [
      "db.query(sql" + queryTemplate + ")",
      'db.query("SELECT id FROM items WHERE id = $1", [key])',
      "db.query(" + tick + "SELECT id FROM items" + tick + ")",
      "db.query(" + tick + "display ${id}" + tick + ")",
      "db.query(" + tick + "SELECT id FROM items" + tick + ", ${id})",
      'db.execute("WHERE id = " - key)',
      'db.execute("hello"; "WHERE id = " + key)',
      'db.execute("SELECT id" + suffix)',
    ],
  },
];

const builtSql: PatternCase[] = [
  {
    extensions: py,
    yes: [
      'q = f"SELECT id FROM items WHERE id = {key}"',
      "q = f'INSERT INTO items VALUES ({key})'",
      'q = "DELETE FROM items WHERE id = %s" % (key,)',
      "q = 'UPDATE items SET id = ' + key",
      "q = 'SELECT id FROM items where id = {}'.format (key)",
    ],
    no: [
      'msg = f"Please SELECT a value FROM {folder}"',
      "q = f'WHERE id = {key}'",
      'q = f"DELETE FROM {table}"',
      'q = f"UPDATE items WHERE id = {key}"',
      'q = "SELECT id FROM items" % )',
      'q = "SELECT id FROM items" + ',
      'q = "SELECT id FROM items".formatting(key)',
      'q = "SELECT id FROM items WHERE id = %s"',
    ],
  },
  {
    extensions: php,
    yes: [
      '$q = "SELECT id FROM items WHERE id = $key";',
      "$q = 'DELETE FROM items WHERE id = ' . $key;",
      '$q = "INSERT INTO items VALUES " . $args;',
      '$q = "UPDATE items SET id = $key";',
    ],
    no: [
      '$q = "WHERE id = $key";',
      "$q = 'SELECT id FROM items WHERE id = $key';",
      '$q = "DELETE FROM $table";',
      '$q = "INSERT INTO items VALUES (?)";',
      '$q = "UPDATE items WHERE id = $key";',
      '$q = "SELECT id FROM items WHERE id = " . key;',
    ],
  },
  {
    extensions: [...jvm, ...cs, ...go, ...js],
    yes: [
      'q = "SELECT id FROM items" + clause',
      'q = "SELECT id FROM [items]" + clause',
      'q = "SELECT id FROM .items" + clause',
      'q = "INSERT INTO items " + clause',
      'q = "UPDATE items SET id = " + key',
      'q = $"DELETE FROM items {clause}"',
      'q = $@"DELETE FROM items {clause}"',
      'q = fmt.Sprintf ("SELECT id FROM items %s", clause)',
      "q = " + queryTemplate,
      "return (" + queryTemplate + ")",
    ],
    no: [
      "q = sql" + queryTemplate,
      "q = db.sql" + queryTemplate,
      "q = x$" + queryTemplate,
      "q = x." + queryTemplate,
      'q = "SELECT id FROM items" + ',
      'q = $"DELETE FROM items"',
      'q = @"DELETE FROM items {clause}"',
      'q = fmtZSprintf("SELECT id FROM items %s", suffix)',
      'q = "SELECT id FROM{items}" + suffix',
      'q = "SELECT id FROM ?" + suffix',
      'q = "XSELECT id FROM items" + suffix',
      'q = "DELETE FROM " + table',
      'q = "UPDATE items WHERE id = " + key',
      'q = "SELECT id FROM items" - suffix',
    ],
  },
  {
    extensions: [".kt", ".kts"],
    yes: [
      'val x = "SELECT id FROM items WHERE id = $key"',
      'val x = "DELETE FROM items ${clause}"',
      'val x = "INSERT INTO items VALUES ($key)"',
      'val x = "UPDATE items SET id = $key"',
    ],
    no: [
      'val x = "SELECT id FROM items WHERE id = ?"',
      'val x = "SELECT id FROM items $"',
      'val x = "SELECT id FROM items ${ }"',
      'val x = "WHERE id = $key"',
      'val x = "DELETE FROM $table"',
    ],
  },
  {
    extensions: rb,
    yes: [
      'query = "SELECT id FROM items WHERE id = #{key}"',
      'query = "DELETE FROM items #{clause}"',
      'query = "UPDATE items SET id = #{key}"',
      'query = "INSERT INTO items VALUES (#{key})"',
    ],
    no: [
      "query = 'SELECT id FROM items WHERE id = #{key}'",
      'query = "SELECT id FROM items where id = ?"',
      'query = "DELETE FROM #{table}"',
      'query = "WHERE id = #{key}"',
      'query = "select a value from #{folder}"',
    ],
  },
];

const shellPatterns: PatternCase[] = [
  {
    extensions: py,
    yes: [
      'os.system(f"echo {name}")',
      "os.popen ( 'echo ' + name)",
      'subprocess.getoutput("echo %s" % name)',
      "subprocess.getstatusoutput('echo {}'.format (name))",
      'subprocess.run(f"echo {name}", shell=True)',
      'subprocess.call("echo " + name, shell = True)',
      "subprocess.check_call('echo ' + name, shell=True)",
      'subprocess.check_output("echo " + name, shell=True)',
      "subprocess.Popen(f'echo {name}', shell=True)",
    ],
    no: [
      'subprocess.run(["echo", name])',
      'subprocess.run(f"echo {name}", shell=False)',
      'subprocess.run(f"echo {name}", myshell=True)',
      'subprocess.run(f"echo {name}", shell=TrueValue)',
      'external_os.system(f"echo {name}")',
      'osxsystem(f"echo {name}")',
      'os.system("echo fixed")',
      'os.system("echo ".formatting(name))',
      'subprocess.run("echo fixed", shell=True)',
    ],
  },
  {
    extensions: go,
    yes: [
      'exec.Command("sh", "-c", "echo " + label)',
      'exec.CommandContext(ctx, "bash", "-c", fmt.Sprintf("echo %s", label))',
      'exec.Command ("zsh", "-c", label + suffix)',
      'exec.Command("cmd", "/c", "echo " + label)',
      'exec.Command("cmd.exe", "/C", "echo " + label)',
      'exec.Command("powershell", "-Command", "echo " + label)',
      'exec.Command("powershell.exe", "-Command", "echo " + label)',
      'exec.Command("pwsh", "-Command", "echo " + label)',
    ],
    no: [
      'exec.Command("echo", label)',
      'exec.Command("sh", "-c", "echo fixed")',
      'exec.Command("sh", "-d", "echo " + label)',
      'exec.Command("notsh", "-c", "echo " + label)',
      'xexec.Command("sh", "-c", "echo " + label)',
      'execXCommand("sh", "-c", "echo " + label)',
      'exec.Command("cmdXexe", "/C", "echo " + label)',
      'exec.Command("sh", "-c", fmtXSprintf("echo %s", label))',
      'exec.Command("sh", "-c", fmt.Sprintf)',
      'exec.Command(ctx "sh", "-c", label + suffix)',
    ],
  },
  {
    extensions: jvm,
    yes: [
      'Runtime.getRuntime().exec("echo " + name)',
      'Runtime.getRuntime().exec ("echo $name")',
      'Runtime.getRuntime().exec("echo ${name}")',
      "Runtime.getRuntime().exec(prefix + name)",
    ],
    no: [
      'Runtime.getRuntime().exec(new String[]{"echo", name})',
      'Runtime.getRuntime().exec("echo fixed")',
      'Runtime.getRuntime().exec("echo $")',
      'Runtime.getRuntime().exec("echo ${ }")',
      'OtherRuntime.getRuntime().exec("echo " + name)',
      'RuntimeXgetRuntime().exec("echo " + name)',
      'Runtime.getRuntime()Xexec("echo " + name)',
    ],
  },
  {
    extensions: cs,
    yes: [
      'Process.Start("cmd", "echo " + label)',
      'Process.Start("cmd.exe", $"echo {label}")',
      'Process.Start("bash", $@"echo {label}")',
      'Process.Start("sh", $"echo {label}")',
      'Process.Start("powershell", $"echo {label}")',
      'Process.Start("powershell.exe", $"echo {label}")',
      'Process.Start("pwsh", $"echo {label}")',
      'Process.Start ("BASH", $"echo {label}")',
    ],
    no: [
      "Process.Start(startInfo)",
      'Process.Start("sh", "echo fixed")',
      'Process.Start("sh", "echo {label}")',
      'Process.Start("sh", @"echo {label}")',
      'Process.Start("notbash", $"echo {label}")',
      'Process.Start("cmdXexe", $"echo {label}")',
      'SubProcess.Start("sh", $"echo {label}")',
      'ProcessXStart("sh", $"echo {label}")',
    ],
  },
  {
    extensions: rb,
    yes: [
      'system("echo #{name}")',
      'exec "echo #{name}"',
      'spawn ("echo #{name}")',
      'IO.popen("echo #{name}")',
      'Open3.capture2("echo #{name}")',
      'Open3.capture2e("echo #{name}")',
      'Open3.capture3("echo #{name}")',
      'Open3.popen2("echo #{name}")',
      'Open3.popen2e("echo #{name}")',
      'Open3.popen3("echo #{name}")',
    ],
    no: [
      'system("echo", name)',
      "system('echo #{name}')",
      'subsystem("echo #{name}")',
      'system("echo #name")',
      'system("echo"); "#{name}"',
      'IOXpopen("echo #{name}")',
      'Open3.capture("echo #{name}")',
      'Open3.capture2 "echo #{name}"',
    ],
  },
  {
    extensions: rb,
    outsideStrings: true,
    yes: [
      tick + "echo #{name}" + tick,
      "result=" + tick + "echo #{name}" + tick,
      "fn(" + tick + "echo #{name}" + tick + ")",
      "result = %x(echo #{name})",
      "%x{echo #{name}}",
      "%x[echo #{name}]",
      "arr=[%x(echo #{name})]",
      "{%x(echo #{name})}",
      "!%x(echo #{name})",
      "fn(a,%x(echo #{name}))",
    ],
    no: [
      'warn "Run ' + tick + "echo #{name}" + tick + ' first."',
      "result = " + tick + "echo fixed" + tick,
      "prefix" + tick + "echo #{name}" + tick,
      "result = " + tick + "echo #name" + tick,
      "result = " + tick + "echo #{name}",
      "result = %q(echo #{name})",
      "result = %x(echo fixed)",
      "result = %x)echo #{name})",
      "result = %x(echo fixed) #{name}",
    ],
  },
  {
    extensions: php,
    yes: [
      'shell_exec("echo $name")',
      "exec('echo ' . $name)",
      'system("echo " . $name)',
      "passthru($program . $suffix)",
      'popen("echo $name")',
      'proc_open("echo $name")',
    ],
    no: [
      "proc_open(['echo', $name], $spec, $pipes)",
      'popen("echo fixed")',
      "shell_exec('echo $name')",
      'myexec("echo $name")',
      'exec("echo $")',
      'exec("echo " + $name)',
      'exec("echo ".name)',
      "passthru($program, $suffix)",
    ],
  },
];

const otherPatterns: PatternCase[] = [
  {
    extensions: py,
    yes: ["eval(value)", "exec([value])", "eval ((value))", "eval ( value)"],
    no: [
      'eval("12")',
      "eval('12')",
      "eval()",
      "eval ( )",
      "obj.eval(value)",
      "xeval(value)",
      "exec(compile(source, file, mode))",
      "exec( compile (source, file, mode))",
      "eval({})",
    ],
  },
  {
    extensions: php,
    yes: ["eval($expression)", "eval ($expression)", "eval($fn())"],
    no: [
      'eval("12")',
      "eval('12')",
      "$eval($expression)",
      "$o->eval($expression)",
      "Tool::eval($expression)",
      "myeval($expression)",
    ],
  },
  {
    extensions: cs,
    yes: ["new BinaryFormatter()", "new NetDataContractSerializer ()", "new SoapFormatter()", "new LosFormatter()"],
    no: [
      "new JsonSerializer()",
      "renew BinaryFormatter()",
      "foo.BinaryFormatter()",
      "new BinaryFormatterFactory()",
      "new BinaryFormatter",
    ],
  },
  {
    extensions: php,
    yes: [
      "unserialize($_GET['x'])",
      "unserialize ($_POST['x'])",
      "unserialize($_REQUEST)",
      "unserialize($_COOKIE)",
      "unserialize($_SERVER)",
    ],
    no: [
      "json_decode($_POST['x'])",
      "unserialize($trusted)",
      "mUnserialize($_GET)",
      "unserialize($_GETTER)",
      "unserialize($GET)",
    ],
  },
  {
    extensions: py,
    yes: [
      "pickle.loads(request.data)",
      "cPickle.load (flask.request.file)",
      "dill.loads(self.request.data)",
      "marshal.load(request.file)",
    ],
    no: [
      "json.loads(request.data)",
      "pickle.loads(trusted_bytes)",
      "mypickle.loads(request.data)",
      "pickleXloads(request.data)",
      "pickle.loads(requestXdata)",
      "pickle.loads(flaskXrequest.data)",
    ],
  },
  {
    extensions: py,
    yes: [
      "yaml.load(text, Loader=yaml.Loader)",
      "yaml.load_all (text, Loader = UnsafeLoader)",
      "yaml.unsafe_load(text)",
      "yaml.unsafe_load_all (text)",
    ],
    no: [
      "yaml.safe_load(text)",
      "yaml.load(text, Loader=yaml.SafeLoader)",
      "yaml.load(text, Loader=yaml.LoaderFactory)",
      "xyaml.unsafe_load(text)",
      "yamlXload(text, Loader=Loader)",
      "yaml.load(text), Loader=Loader",
    ],
  },
  {
    extensions: py,
    yes: [
      ...[
        "requests.get",
        "httpx.post",
        "session.put",
        "client.patch",
        "self.session.delete",
        "requests.head",
        "session.request",
        "httpx.Client",
        "httpx.AsyncClient",
      ].map((name) => name + "(url, verify = False)"),
      "ssl._create_unverified_context()",
    ],
    no: [
      "requests.get(url, verify=True)",
      "requests.get(url, verify=ca_bundle)",
      "requests.get(url) # verify=False",
      "requests.get(url, verify=FalseValue)",
      "requests.get(url, noverify=False)",
      "myrequests.get(url, verify=False)",
      "requestsXget(url, verify=False)",
      "sslX_create_unverified_context()",
      "ssl._create_unverified_contextual()",
    ],
  },
  {
    extensions: go,
    yes: ["tls.Config{InsecureSkipVerify: true}", "tls.Config{InsecureSkipVerify :true}"],
    no: [
      "tls.Config{InsecureSkipVerify: false}",
      "tls.Config{InsecureSkipVerify: truest}",
      "tls.Config{InsecureSkipVerify = true}",
      "disableInsecureSkipVerify: true",
    ],
  },
  {
    extensions: js,
    yes: [
      "new Agent({rejectUnauthorized: false})",
      "rejectUnauthorized :false",
      'process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"',
      "process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0'",
      'process.env[ "NODE_TLS_REJECT_UNAUTHORIZED" ] = "0"',
    ],
    no: [
      "new Agent({rejectUnauthorized: true})",
      "rejectUnauthorized: falseValue",
      "doNotrejectUnauthorized: false",
      'process.env.NODE_TLS_REJECT_UNAUTHORIZED = "1"',
      'process.env.OTHER_NODE_TLS_REJECT_UNAUTHORIZED = "0"',
      "process.env.NODE_TLS_REJECT_UNAUTHORIZED = 0",
      "process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '1'",
      "audit('NODE_TLS_REJECT_UNAUTHORIZED')",
      "process.env['NODE_TLS_REJECT_UNAUTHORIZED\"] = '0'",
    ],
  },
  {
    extensions: cs,
    yes: [
      "ServerCertificateValidationCallback = (_) => true",
      "ServerCertificateCustomValidationCallback = arg => true",
      "handler.ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator",
    ],
    no: [
      "ServerCertificateValidationCallback = (_) => false",
      "ServerCertificateValidationCallback = arg => trueValue",
      "ServerCertificateCustomValidationCallback = VerifyAgainstAuthority",
      "ServerCertificateValidationCallback = > true",
    ],
  },
];

const nosqlTitle = "NoSQL query runs JavaScript built from values";
const nosqlPatterns: PatternCase[] = [
  {
    extensions: js,
    yes: [
      "{ $where: `this.userId == ${id}` }",
      '{ "$where": "this.owner == \'" + user + "\'" }',
      "{ $function: { body: `function() { return this.x > ${n} }` } }",
      '{ $where: prefix + "x" }',
    ],
    no: ['{ $where: "this.a > this.b" }', "{ stocks: { $gt: threshold } }", "{ where: `x ${y}` }"],
  },
  {
    extensions: py,
    yes: [
      '{"$where": f"this.age > {age}"}',
      '{"$where": "this.age > %s" % age}',
      '{"$where": "this.a > {}".format(a)}',
    ],
    no: ['{"$where": "this.a > this.b"}', '{"age": {"$gt": age}}', "{$where: f'x'}"],
  },
  {
    extensions: php,
    yes: ["['$where' => \"this.name == '$name'\"]", "['$where' => 'this.x > ' . $x]"],
    no: ["['$where' => 'this.a > this.b']", "['age' => ['$gt' => $age]]"],
  },
];

describe("language rule patterns", () => {
  const entries = [
    ...directSql.map((item) => ({ ...item, id: "ANVIL-R007", severity: "high", title: directSqlTitle })),
    ...builtSql.map((item) => ({ ...item, id: "ANVIL-R007", severity: "medium", title: builtSqlTitle })),
    ...shellPatterns.map((item) => ({ ...item, id: "ANVIL-R008", severity: "high", title: shellTitle })),
    ...otherPatterns.map((item, index) => ({
      ...item,
      id: [
        "ANVIL-R009",
        "ANVIL-R009",
        "ANVIL-R010",
        "ANVIL-R010",
        "ANVIL-R010",
        "ANVIL-R010",
        "ANVIL-R011",
        "ANVIL-R011",
        "ANVIL-R011",
        "ANVIL-R011",
      ][index],
      severity: index === 5 ? "medium" : "high",
      title: [
        "Code evaluated from a non-literal string",
        "Code evaluated from a non-literal string",
        "Known-unsafe deserializer",
        "Known-unsafe deserializer on request data",
        "Known-unsafe deserializer on request data",
        "Unsafe YAML loader",
        ...Array<string>(4).fill("TLS certificate verification disabled"),
      ][index],
    })),
    ...nosqlPatterns.map((item) => ({ ...item, id: "ANVIL-R012", severity: "high", title: nosqlTitle })),
    {
      id: "ANVIL-R013",
      extensions: rb,
      severity: "medium",
      title: "Interpolated ActiveRecord query fragment",
      outsideStrings: undefined,
      yes: ['Item.order ("#{col} DESC")', 'Item.group("#{col}")', 'Item.joins("#{join}")'],
      no: ["Item.select(:title)", "Item.select { |x| x.active }", 'Item.order("created_at")', "Item.pluck('#{x}')"],
    },
  ];

  it("initializes every language rule and distinguishes unsafe examples from safe ones", async () => {
    // Construct the rule registry within the test so Stryker can exercise its initialization.
    vi.resetModules();
    const { LANGUAGE_RULES, RULE_HINTS } = await import("../src/core/review-rules.js");
    expect(
      LANGUAGE_RULES.map(({ id, severity, confidence, extensions, title, outsideStrings }) => [
        id,
        severity,
        confidence,
        extensions,
        title,
        outsideStrings,
      ])
    ).toEqual(
      entries.map(({ id, severity, extensions, title, outsideStrings }) => [
        id,
        severity,
        id === "ANVIL-R013" ? "low" : severity,
        extensions,
        title,
        outsideStrings,
      ])
    );
    for (const [index, { id, extensions, outsideStrings, yes, no }] of entries.entries()) {
      const rule = LANGUAGE_RULES[index]!;
      const description = `${id} (${extensions.join(", ")})`;
      for (const text of yes) {
        expect(rule.pattern.test(outsideStrings ? blankQuotedStrings(text) : text), description + ": " + text).toBe(
          true
        );
        expect(RULE_HINTS[id!]?.test(text), description + " hint: " + text).toBe(true);
      }
      for (const text of no)
        expect(rule.pattern.test(outsideStrings ? blankQuotedStrings(text) : text), description + ": " + text).toBe(
          false
        );
    }
  });

  it("uses hints, suppresses overlapping language rules, and skips text and non-shipping paths", async () => {
    await file(
      "package/example.py",
      [
        '"""',
        "eval(inside_docstring)",
        '"""',
        "# eval(in_comment)",
        'db.execute(f"SELECT id FROM items WHERE id = {key}")',
        "eval(value)",
      ].join("\n")
    );
    await file(
      "package/task.rb",
      [
        "output = <<-'MSG'",
        tick + "echo #{inside}" + tick,
        " MSG",
        "# system(ignored)",
        'warn "Try ' + tick + "echo #{inside}" + tick + ' first"',
        tick + "echo #{outside}" + tick,
      ].join("\n")
    );
    await file(
      "package/helper.php",
      [
        "$text = <<< 'MSG'",
        "eval($inside)",
        "MSG;",
        "  /* eval($ignored); */",
        "# eval($ignored);",
        "// eval($ignored);",
        " * eval($ignored);",
        "eval($outside);",
      ].join("\n")
    );
    await file("src/db.ts", "db.query(sql" + queryTemplate + ");\ndb.query(" + queryTemplate + ");");
    await file("src/db.spec.ts", "db.query(" + queryTemplate + ");\neval(example);");
    await file("examples/demo.py", "eval(example);");
    await file("src/dev_test.go", "tls.Config{InsecureSkipVerify: true}");
    const report = await reviewProject(root, { all: true });
    expect(report.filesReviewed).toEqual([
      "examples/demo.py",
      "package/example.py",
      "package/helper.php",
      "package/task.rb",
      "src/db.spec.ts",
      "src/db.ts",
      "src/dev_test.go",
    ]);
    expect(
      report.findings.map(({ file, line, ruleId, severity, confidence }) => [file, line, ruleId, severity, confidence])
    ).toEqual([
      ["package/example.py", 5, "ANVIL-R007", "high", "high"],
      ["package/example.py", 6, "ANVIL-R009", "high", "high"],
      ["package/helper.php", 8, "ANVIL-R009", "high", "high"],
      ["package/task.rb", 6, "ANVIL-R008", "high", "high"],
      // JS/TS rules still report in test files, but as low (informational) findings.
      ["src/db.spec.ts", 2, "ANVIL-R001", "low", "high"],
      ["src/db.ts", 2, "ANVIL-R007", "high", "high"],
    ]);
    expect(report.summary).toEqual({ high: 5, medium: 0, low: 1 });
  });

  it("uses a distinct hint for each rule family", async () => {
    vi.resetModules();
    const { RULE_HINTS } = await import("../src/core/review-rules.js");
    const hints = [
      [
        "ANVIL-R007",
        [
          "select",
          "INSERT",
          "update",
          "delete",
          "where",
          "having",
          "order",
          "group",
          "joins",
          "_sql",
          "exec_query",
          "execute",
        ],
      ],
      [
        "ANVIL-R008",
        [
          "system",
          "exec",
          "popen",
          "subprocess",
          "spawn",
          "Command",
          "Process",
          tick,
          "%x",
          "passthru",
          "proc_open",
          "Open3",
          "getoutput",
        ],
      ],
      ["ANVIL-R009", ["eval", "exec"]],
      ["ANVIL-R010", ["Formatter", "Serializer", "unserialize", "pickle", "cPickle", "dill", "marshal", "yaml"]],
      ["ANVIL-R011", ["verify", "Verify", "rejectUnauthorized", "REJECT_UNAUTHORIZED", "Certificate", "unverified"]],
      ["ANVIL-R012", ["$where", "mapReduce", "$function", "$accumulator"]],
      ["ANVIL-R013", ["#{"]],
    ] as const;
    expect(Object.keys(RULE_HINTS)).toEqual(hints.map(([rule]) => rule));
    for (const [id, words] of hints) {
      for (const word of words) expect(RULE_HINTS[id]?.test(word), id + ": " + word).toBe(true);
      expect(RULE_HINTS[id]?.test("widget = ready")).toBe(false);
    }
  });

  it("recognizes only language-appropriate line comments", () => {
    const samples = ["  // line", " /* open", "\t* body", "\t# hash", "x // inline", "", " / comment"];
    for (const [extension, matches] of [
      [".py", [false, false, false, true, false, false, false]],
      [".rb", [false, false, false, true, false, false, false]],
      [".php", [true, true, true, true, false, false, false]],
      [".go", [true, true, true, false, false, false, false]],
    ] as const) {
      expect(samples.map((line) => isCommentLine(extension, line))).toEqual(matches);
    }
  });

  it("recognizes test paths without excluding similarly named production paths", () => {
    const names = [
      "test",
      "tests",
      "spec",
      "specs",
      "__tests__",
      "testdata",
      "test-data",
      "fixture",
      "fixtures",
      "example",
      "examples",
      "doc",
      "docs",
      "benchmark",
      "benchmarks",
    ];
    for (const name of names) {
      expect(isTestOrExamplePath("pkg/" + name.toUpperCase() + "/a.py")).toBe(true);
      expect(isTestOrExamplePath("pkg/my" + name + "/a.py")).toBe(false);
    }
    for (const name of [
      "test_mod.py",
      "mod_test.py",
      "mod_test.go",
      "mod_test.rb",
      "mod_spec.rb",
      "ModelTest.java",
      "ModelTests.kt",
      "ModelTests.cs",
      "foo.test.js",
      "foo.spec.jsx",
      "foo.test.cjs",
      "foo.spec.mts",
      "foo.test.tsx",
      "conftest.py",
      "_test.py",
      ".test.ts",
    ]) {
      expect(isTestOrExamplePath(name), name).toBe(true);
      expect(isTestOrExamplePath("pkg/" + name + ".extra"), name).toBe(false);
    }
    expect(
      [
        "pkg/latest.go",
        "pkg/contest.py",
        "pkg/ModelTests.cpp",
        "pkg/test_model.rb",
        "pkg/test_py",
        "pkg/tests.ts",
        "pkg/mod_spec.py",
        "pkg/conftest/entry.py",
      ].map(isTestOrExamplePath)
    ).toEqual(Array(8).fill(false));
  });

  it("blanks quoted text and escapes without crossing unmatched quotes", () => {
    const doubleQuoted = '"short \\"literal\\" and \\ slash"';
    const singleQuoted = "'it\\'s an example'";
    const raw = [doubleQuoted, singleQuoted, '""', "''", tick + "execute" + tick, '"incomplete'];
    expect(blankQuotedStrings(raw.join(":"))).toBe(
      [...raw.slice(0, 4).map((part) => " ".repeat(part.length)), ...raw.slice(4)].join(":")
    );
    expect(blankQuotedStrings("trailing '" + " a")).toBe("trailing ' a");
  });

  it("tracks heredoc boundaries, close markers and Python triple-quote transitions", () => {
    expect([
      ...multilineStringLines(".rb", [
        "first = <<~'BODY_1'",
        "OTHER",
        "BODY_1 extra",
        "  BODY_1  ",
        "code",
        'second = <<-"TEXT"',
        "body",
        "TEXT;",
        "code",
        "third = <<" + tick + "TAG" + tick,
        "body",
        "TAG",
        "bad = <<'MISQUOTE" + tick,
        "code",
      ]),
    ]).toEqual([1, 2, 6, 10]);
    expect([
      ...multilineStringLines(".php", [
        "$first = <<< Plain_1",
        "text",
        " Plain_1;",
        "code",
        '$second = <<<"Text"',
        "text",
        "Text;",
        "code",
        "$third = <<<'NOW'",
        "text",
        "NOW",
        "$bad = <<<Q extra",
        "code",
      ]),
    ]).toEqual([1, 5, 9]);
    expect([
      ...multilineStringLines(".py", [
        '"""',
        "doc",
        '"""',
        "code",
        'value = """body',
        "continuation",
        '"""',
        "'''single line'''",
        "''' start",
        '""" is text',
        "'''; tail()",
        "code",
        'x = """closed""" + """new',
        "text",
        '"""',
        '"""unterminated',
      ]),
    ]).toEqual([0, 1, 2, 5, 6, 8, 9, 10, 13, 14, 15]);
    expect([...multilineStringLines(".js", ['"""', "code", '"""'])]).toEqual([]);
  });
});

describe("gate policy composition and failure handling", () => {
  it("uses complete defaults, applies a local policy, and fails closed on unreadable policy paths", async () => {
    const defaultPolicy = {
      version: 1,
      integrity: "block",
      security: { maxCritical: 0, maxHigh: 0, maxMedium: 10, failOnSecrets: true },
      quality: {
        maxReviewHigh: 0,
        requireCleanGit: false,
        allowInlineSuppressions: false,
        requireSuppressionReason: false,
        minConfidence: "medium",
        diffOnly: false,
        changedLinesOnly: false,
      },
    };
    expect(DEFAULT_GATE_POLICY).toEqual(defaultPolicy);
    expect(validateGatePolicy("{}", "inline")).toEqual(defaultPolicy);
    expect(await loadGatePolicy(root)).toEqual({ policy: defaultPolicy, source: "default" });
    for (const invalid of [
      '{"version":2}',
      '{"other":true}',
      '{"security":{"maxCritical":-1}}',
      '{"security":{"maxHigh":0.5}}',
      '{"security":{"maxMedium":-1}}',
      '{"quality":{"maxReviewHigh":-1}}',
      '{"sandbox":{"profile":"unknown"}}',
      '{"sandbox":{"maxProcesses":1.5}}',
      '{"supplyChain":{"maxInstallHooks":-1}}',
    ])
      expect(() => validateGatePolicy(invalid, "inline")).toThrow("Policy schema validation failed at inline:");
    const local = await file(".anvil/policy.json", '{"security":{"maxHigh":2},"quality":{"changedLinesOnly":true}}');
    const policy = {
      ...defaultPolicy,
      security: { ...defaultPolicy.security, maxHigh: 2 },
      quality: { ...defaultPolicy.quality, maxReviewHigh: undefined, changedLinesOnly: true },
    };
    expect(await loadGatePolicy(root)).toEqual({ policy, source: local });
    await rm(local);
    await mkdir(local);
    await expect(loadGatePolicy(root)).rejects.toThrow("Cannot read policy file at " + local);
    await expect(loadGatePolicy(root, local)).rejects.toThrow("Failed to load policy file at " + local);
  });

  it("calculates portable fingerprints and loads supported legacy baseline formats", async () => {
    expect(computeFindingFingerprint("security", "X", "src\\sub\\main.ts", 12, "code", "redacted-hash")).toBe(
      "security:X:src/sub/main.ts:redacted-hash"
    );
    const digest = createHash("sha256").update("code").digest("hex").slice(0, 16);
    expect(computeFindingFingerprint("review", "X", "src\\main.ts", 12, "  code \t")).toBe(
      "review:X:src/main.ts:" + digest
    );
    expect(computeFindingFingerprint("review", "X", "src\\main.ts", 12, " \t")).toBe("review:X:src/main.ts:L12");
    expect(await loadBaseline()).toEqual(new Set());
    const legacy = [
      "raw:rule:file:8",
      { fingerprint: "identifier", snippetHash: "hash", file: "a\\b.ts", rule: "SEC" },
      { fingerprint: "third-party", snippetHash: "hash2", file: "a\\c.ts", ruleId: "EXT", source: "review" },
      { fingerprint: "without-metadata", snippetHash: "hash3", rule: "SKIP" },
      { fingerprint: "without-rule", snippetHash: "hash4", file: "a.ts" },
      { ruleId: "OLD", file: "a\\d.ts", source: "review", line: 7, snippet: "code" },
      { rule: "LEGACY", file: "a\\e.ts", secretHash: "known-hash" },
      { rule: "NO_FILE", line: 10 },
      null,
      19,
    ];
    const baseline = await file("baseline.json", "\uFEFF" + JSON.stringify({ findings: legacy }));
    expect([...(await loadBaseline(baseline))]).toEqual([
      "raw:rule:file:8",
      "identifier",
      "security:SEC:a/b.ts:hash",
      "third-party",
      "review:EXT:a/c.ts:hash2",
      "without-metadata",
      "without-rule",
      "review:OLD:a/d.ts:" + digest,
      "review:OLD:a/d.ts:7",
      "review:OLD:a/d.ts:L7",
      "security:LEGACY:a/e.ts:known-hash",
      "security:LEGACY:a/e.ts:0",
      "security:LEGACY:a/e.ts:L0",
    ]);
    expect(await loadBaseline(await file("array.json", '["first","last"]'))).toEqual(new Set(["first", "last"]));
    expect(await loadBaseline(await file("object.json", '{"findings":42}'))).toEqual(new Set());
    await expect(loadBaseline(await file("broken.json", "{"))).rejects.toThrow("Failed to load baseline file");
  });

  it("suppresses line and imported-snippet aliases independently of the canonical fingerprints", async () => {
    await file("src/main.ts", "eval(first);\neval(second);\neval(third);\n");
    const external = await file(
      "external.sarif",
      JSON.stringify({
        runs: [
          {
            tool: { driver: { name: "External fixture" } },
            results: [
              {
                ruleId: "EXT",
                level: "warning",
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: "src/ext.ts" },
                      region: { startLine: 8, snippet: { text: " external " } },
                    },
                  },
                ],
              },
            ],
          },
        ],
      })
    );
    const digest = createHash("sha256").update("external").digest("hex").slice(0, 16);
    const baselinePath = await file(
      "base.json",
      JSON.stringify([
        "review:ANVIL-R001:src/main.ts:1",
        "review:ANVIL-R001:src/main.ts:L2",
        "review:EXT:src/ext.ts:" + digest,
      ])
    );
    const result = await evaluateGate(root, { baselinePath, externalSarifPaths: [external] });
    expect(result.suppressedFindings.map(({ id, file, line }) => [id, file, line])).toEqual([
      ["ANVIL-R001", "src/main.ts", 1],
      ["ANVIL-R001", "src/main.ts", 2],
      ["EXT", "src/ext.ts", 8],
    ]);
    expect(result.activeFindings.map(({ file, line }) => [file, line])).toEqual([["src/main.ts", 3]]);
    expect(decision(result)).toEqual({
      passed: false,
      violations: ["High-severity findings exceeded limit: found 1, max allowed 0"],
      summary: { ...emptyCounts, high: 1, suppressedByBaseline: 3 },
    });
  });

  it("fails on scanner exceptions, treats agent config failure as advisory and still detects test commands", async () => {
    vi.spyOn(security, "scanProjectSecurity").mockRejectedValue(new Error("security unavailable"));
    vi.spyOn(review, "reviewProject").mockRejectedValue("review unavailable");
    vi.spyOn(agentAudit, "auditAgentConfiguration").mockRejectedValue(new Error("agent checks unavailable"));
    const missingInput = path.join(root, "absent.sarif");
    await file("package.json", '{"scripts":{"test":"node --test"}}');
    const result = await evaluateGate(root, { externalSarifPaths: [missingInput] });
    expect(result.passed).toBe(false);
    expect(result.violations.slice(0, 2)).toEqual([
      "Security scanner execution failed: security unavailable",
      "Code review engine execution failed: review unavailable",
    ]);
    expect(result.violations).toHaveLength(3);
    expect(result.violations[2]).toMatch(/^Failed to ingest external SARIF from /);
    expect(result.violations[2]).toContain(missingInput);
    expect(result.warnings).toEqual(["Agent configuration scan skipped: agent checks unavailable"]);
    expect(result.summary).toEqual(emptyCounts);
    expect(result.securityReport).toEqual({
      scannedFiles: 0,
      durationMs: 0,
      passed: false,
      findings: [],
      summary: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    });
    expect(result.reviewReport).toEqual({
      root,
      generatedAt: expect.any(String),
      scope: "source-files",
      base: "HEAD",
      filesReviewed: [],
      findings: [],
      warnings: [],
      inlineSuppressions: [],
      summary: { high: 0, medium: 0, low: 0 },
    });
    expect(result.testsStatus).toBe("not-executed-by-static-gate");
    expect(result.detectedTestCommands?.map(({ command, source }) => [command, source])).toEqual([
      [["npm", "test"], "package.json"],
    ]);
  });

  it("enforces secrets independently of count and preserves normalized scanner metadata", async () => {
    vi.spyOn(security, "scanProjectSecurity").mockImplementation(async () => ({
      scannedFiles: 2,
      durationMs: 5,
      passed: false,
      summary: { critical: 1, high: 0, medium: 1, low: 0, total: 2 },
      findings: [
        {
          id: "1",
          rule: "GEN-ONE",
          file: "src\\config.ts",
          severity: "critical",
          category: "secret",
          description: "redacted fixture",
          secretHash: "known-hash",
          remediation: "replace fixture",
        },
        {
          id: "2",
          rule: "GEN-TWO",
          file: "src\\task.ts",
          line: 4,
          severity: "medium",
          category: "script",
          description: "script fixture",
          snippet: "  fixture(); ",
          remediation: "review fixture",
        },
      ],
    }));
    const policyPath = await file("policy.json", '{"security":{"maxCritical":1},"quality":{"maxReviewHigh":0}}');
    const result = await evaluateGate(root, { policyPath, minConfidence: "high", skipAgentConfig: true });
    expect(decision(result)).toEqual({
      passed: false,
      violations: ["Policy forbids hardcoded secrets (failOnSecrets=true): found 1 unsuppressed secret finding(s)"],
      summary: { ...emptyCounts, critical: 1, medium: 1 },
    });
    const digest = createHash("sha256").update("fixture();").digest("hex").slice(0, 16);
    expect(result.activeFindings).toEqual([
      {
        id: "GEN-ONE",
        source: "security",
        category: "secret",
        severity: "critical",
        confidence: "high",
        file: "src\\config.ts",
        line: 1,
        message: "redacted fixture",
        snippet: undefined,
        snippetHash: "known-hash",
        fingerprint: "security:GEN-ONE:src/config.ts:known-hash",
        legacyFingerprint: "security:GEN-ONE:src/config.ts:1",
      },
      {
        id: "GEN-TWO",
        source: "security",
        category: "script",
        severity: "medium",
        confidence: "high",
        file: "src\\task.ts",
        line: 4,
        message: "script fixture",
        snippet: "  fixture(); ",
        snippetHash: digest,
        fingerprint: "security:GEN-TWO:src/task.ts:" + digest,
        legacyFingerprint: "security:GEN-TWO:src/task.ts:4",
      },
    ]);
    const defaultResult = await evaluateGate(root);
    expect(defaultResult.violations).toEqual(["Critical findings exceeded limit: found 1, max allowed 0"]);
    const baselinePath = await file("base.json", '["security:GEN-ONE:src/config.ts:known-hash"]');
    const baselined = await evaluateGate(root, { policyPath, baselinePath });
    expect(decision(baselined)).toEqual({
      passed: true,
      violations: [],
      summary: { ...emptyCounts, medium: 1, suppressedByBaseline: 1 },
    });
  });

  it("requires clean Git and recognizes only exact disallowed command names", async () => {
    await file(
      ".anvil/policy.json",
      JSON.stringify({
        quality: { requireCleanGit: true },
        sandbox: { disallowedTools: ["  Format  ", "A+B", " ", "RUNNER"], profile: "balanced", maxProcesses: 3 },
      })
    );
    const pack =
      '{"scripts":{"allowed":"information aXb", "bad":"echo x && FORMAT; a+b|ok", "safe":"runner-extra", "nonString":5}}';
    await file("package.json", pack);
    await file("ops.ts", 'cp.exec("bin/runner");\ncp.exec("unformat");\n');
    initGit();
    commit("policy and scripts");
    const clean = await evaluateGate(root);
    const expected = [
      "Policy forbids execution of disallowed tool 'format' (sandbox.disallowedTools): package.json script 'bad' invokes 'format'",
      "Policy forbids execution of disallowed tool 'a+b' (sandbox.disallowedTools): package.json script 'bad' invokes 'a+b'",
      "Policy forbids execution of disallowed tool 'runner' (sandbox.disallowedTools): detected tool execution in ops.ts:1",
    ];
    expect(clean.violations).toEqual(expected);
    expect(clean.warnings[0]).toContain("Sandbox limits (profile, requireRootless, maxMemory, maxCpus, maxProcesses)");
    await file("note.txt", "working copy");
    const dirty = await evaluateGate(root);
    expect(dirty.violations).toEqual([
      "Policy requires clean git state (requireCleanGit=true): uncommitted changes detected in working copy",
      ...expected,
    ]);
  });

  it("requires explicit container execution when configured and recognizes container environment markers", async () => {
    const markers = [
      "ANVIL_CONTAINER",
      "ANVIL_DOCKER_IMAGE",
      "CONTAINER",
      "DOCKER_CONTAINER",
      "KUBERNETES_SERVICE_HOST",
    ];
    for (const marker of markers) {
      markers.forEach((name) => vi.stubEnv(name, name === marker ? "fixture" : undefined));
      expect(await isRunningInContainer(), marker).toBe(true);
    }
    const policyPath = await file("policy.json", '{"sandbox":{"required":true}}');
    const detected = await evaluateGate(root, { policyPath });
    expect(decision(detected)).toEqual({ passed: true, violations: [], summary: emptyCounts });
  });

  it("includes agent findings unless explicitly skipped and still examines other sources", async () => {
    const scanner = vi.spyOn(agentAudit, "auditAgentConfiguration").mockResolvedValue({
      status: "findings",
      generatedAt: "2026-01-01T00:00:00Z",
      filesScanned: 1,
      findings: [
        {
          id: "AGENT-CHECK",
          severity: "high",
          file: ".claude\\settings.json",
          line: 2,
          title: "Configuration fixture",
          detail: "example",
          recommendation: "Review it.",
        },
      ],
      summary: { critical: 0, high: 1, medium: 0, low: 0 },
      caveats: [],
    });
    await file("src/view.ts", "view.innerHTML = markup;");
    const scanned = await evaluateGate(root);
    expect(decision(scanned)).toEqual({
      passed: false,
      violations: ["High-severity findings exceeded limit: found 1, max allowed 0"],
      summary: { ...emptyCounts, high: 1, medium: 1 },
    });
    expect(scanned.activeFindings[1]).toEqual({
      id: "AGENT-CHECK",
      severity: "high",
      source: "security",
      category: "agent-config",
      confidence: "high",
      file: ".claude\\settings.json",
      line: 2,
      message: "Configuration fixture. Review it.",
      fingerprint: "security:AGENT-CHECK:.claude/settings.json:L2",
      legacyFingerprint: "security:AGENT-CHECK:.claude/settings.json:2",
    });
    const skipped = await evaluateGate(root, { skipAgentConfig: true });
    expect(scanner.mock.calls).toEqual([[root]]);
    expect(skipped.activeFindings).toEqual([scanned.activeFindings[0]]);
    expect(decision(skipped)).toEqual({ passed: true, violations: [], summary: { ...emptyCounts, medium: 1 } });
  });

  it("counts actionable supply-chain and binary findings, ignoring informational and opted-out spoof notices", async () => {
    const baseSupply = await supplyChain.scanSupplyChain(root);
    const baseBinary = await binaryAudit.analyzeBinaryIntelligence(root);
    const fixture = {
      packageName: "fixture",
      title: "Package fixture",
      detail: "review metadata",
      remediation: "inspect",
    };
    const supply = vi.spyOn(supplyChain, "scanSupplyChain").mockResolvedValue({
      ...baseSupply,
      summary: { ...baseSupply.summary, lifecycleHooksCount: 2 },
      findings: [
        { ...fixture, ruleId: "ANVIL-SUP-008", severity: "high", category: "spoofed-binary", file: "pkg\\shim.js" },
        {
          ...fixture,
          ruleId: "PACKAGE-WARN",
          severity: "medium",
          category: "lockfile-integrity",
          file: "package-lock.json",
        },
        { ...fixture, ruleId: "PACKAGE-INFO", severity: "info", category: "lifecycle-hook", file: "package.json" },
      ],
    });
    vi.spyOn(binaryAudit, "analyzeBinaryIntelligence").mockResolvedValue({
      ...baseBinary,
      cleanRoomReport: {
        compliant: false,
        summary: "fixture",
        findings: [
          {
            ruleId: "ANVIL-BIN-004",
            severity: "high",
            file: "pkg\\shim.js",
            message: "Spoof fixture",
            remediation: "inspect",
          },
          {
            ruleId: "BINARY-NOTE",
            severity: "low",
            file: "assets\\config.bin",
            message: "Binary fixture",
            remediation: "inspect",
          },
        ],
      },
    });
    const normal = await evaluateGate(root);
    expect(normal.activeFindings).toEqual([]);
    const full = await evaluateGate(root, { includeSupplyChain: true });
    expect(decision(full)).toEqual({
      passed: false,
      violations: ["High-severity findings exceeded limit: found 2, max allowed 0"],
      summary: { ...emptyCounts, high: 2, medium: 1, low: 1 },
    });
    expect(
      full.activeFindings.map(({ id, category, line, message, legacyFingerprint }) => [
        id,
        category,
        line,
        message,
        legacyFingerprint,
      ])
    ).toEqual([
      ["ANVIL-SUP-008", "supply-chain", 1, "Package fixture: review metadata", "security:ANVIL-SUP-008:pkg/shim.js:1"],
      [
        "PACKAGE-WARN",
        "supply-chain",
        1,
        "Package fixture: review metadata",
        "security:PACKAGE-WARN:package-lock.json:1",
      ],
      ["ANVIL-BIN-004", "binary-provenance", 1, "Spoof fixture", "security:ANVIL-BIN-004:pkg/shim.js:1"],
      ["BINARY-NOTE", "binary-provenance", 1, "Binary fixture", "security:BINARY-NOTE:assets/config.bin:1"],
    ]);
    const policyPath = await file(
      "policy.json",
      '{"supplyChain":{"enabled":true,"maxInstallHooks":1,"failOnBinarySpoofing":false}}'
    );
    const restricted = await evaluateGate(root, { policyPath });
    expect(decision(restricted)).toEqual({
      passed: false,
      violations: ["Install lifecycle hooks exceeded limit (supplyChain.maxInstallHooks=1): found 2"],
      summary: { ...emptyCounts, medium: 1, low: 1 },
    });
    expect(restricted.activeFindings).toEqual([full.activeFindings[1], full.activeFindings[3]]);
    supply.mockRejectedValue(new Error("lockfile unavailable"));
    const failed = await evaluateGate(root, { policyPath });
    expect(decision(failed)).toEqual({
      passed: false,
      violations: ["Supply-chain scanner execution failed: lockfile unavailable"],
      summary: emptyCounts,
    });
  });

  it("blocks or warns about integrity findings independently of file scope and preserves scope advisories", async () => {
    await file("src/clean.ts", "export const value = 1;\n");
    initGit();
    commit("base");
    await file("src/clean.ts", "export const value = 2;\n");
    const scanner = vi.spyOn(integrity, "checkWorkingTreeIntegrity").mockResolvedValue({
      issues: [
        { kind: "deleted-test", file: "tests\\removed.test.ts", detail: "test fixture removed" },
        { kind: "quality-config", file: "checks\\script.js", detail: "check fixture modified" },
      ],
    });
    const source = (mode: string, maxHigh = 2) =>
      JSON.stringify({
        integrity: mode,
        security: { maxHigh },
        quality: { diffOnly: true, changedLinesOnly: true },
      });
    const policyPath = await file("policy.json", source("block"));
    const blocking = await evaluateGate(root, { policyPath });
    const message = "deleted-test: test fixture removed";
    const digest = createHash("sha256").update(message).digest("hex").slice(0, 16);
    expect(blocking.activeFindings).toEqual([
      {
        id: "ANVIL-INTEGRITY",
        source: "security",
        category: "test-integrity",
        severity: "high",
        confidence: "high",
        file: "tests\\removed.test.ts",
        line: 0,
        message,
        snippet: message,
        fingerprint: "security:ANVIL-INTEGRITY:tests/removed.test.ts:" + digest,
        legacyFingerprint: "security:ANVIL-INTEGRITY:tests/removed.test.ts:1",
      },
    ]);
    expect(decision(blocking)).toEqual({
      passed: false,
      violations: [
        'Policy requires test-integrity verification (integrity="block"): found 1 unsuppressed integrity finding(s)',
      ],
      summary: { ...emptyCounts, high: 1 },
    });
    expect(blocking.warnings).toEqual([
      "Advisory ANVIL-INTEGRITY (quality-config) in checks\\script.js: check fixture modified",
      noTests,
    ]);
    await file("policy.json", source("block", 0));
    expect((await evaluateGate(root, { policyPath })).violations).toEqual([
      "High-severity findings exceeded limit: found 1, max allowed 0",
    ]);
    await file("policy.json", source("warn", 0));
    const warning = await evaluateGate(root, { policyPath });
    expect(decision(warning)).toEqual({ passed: true, violations: [], summary: emptyCounts });
    expect(warning.activeFindings).toEqual(blocking.activeFindings);
    expect(warning.warnings).toEqual([
      blocking.warnings[0],
      "Warning ANVIL-INTEGRITY in tests\\removed.test.ts — " + message + ' (integrity="warn")',
      noTests,
    ]);
    await file("policy.json", source("off"));
    const off = await evaluateGate(root, { policyPath });
    expect([off.activeFindings, off.warnings]).toEqual([[], [noTests]]);
    expect(scanner).toHaveBeenCalledTimes(3);
    await file("policy.json", source("block"));
    scanner.mockRejectedValue("integrity unavailable");
    expect((await evaluateGate(root, { policyPath })).violations).toEqual([
      "Test-integrity check failed: integrity unavailable",
    ]);
  });
});
