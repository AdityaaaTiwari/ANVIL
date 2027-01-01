import { readFile, access } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { scanProjectSecurity, type SecurityAuditReport } from "./security-scanner.js";
import { reviewProject, type CodeReviewReport, type InlineSuppressionRecord } from "./code-review.js";
import { analyzeGitChanges, changesAgainstCommit, type GitChange } from "./git-intelligence.js";
import { changedLinesSince, isChangedLine, type ChangedLines } from "./changed-lines.js";
import { auditAgentConfiguration } from "./agent-security-audit.js";
import { analyzeBinaryIntelligence } from "./binary-intelligence.js";
import { scanSupplyChain } from "./supply-chain-scanner.js";
import { importExternalSarif } from "./sarif-formatter.js";
import { parseJsonText, stripUtf8Bom } from "./json-reader.js";
import { detectTestCommands, type DetectedTestCommand } from "./test-command.js";
import { checkWorkingTreeIntegrity, SCOPE_KINDS } from "./verified-loop.js";
import { baseText, compareBaselines, reconcilePolicy } from "./policy-comparison.js";
import { git } from "./integrity/git.js";
import type { IntegrityIssue } from "./integrity/types.js";
export { importExternalSarif } from "./sarif-formatter.js";

export const GatePolicySchema = z
  .object({
    version: z.literal(1).default(1),
    integrity: z
      .union([
        z.enum(["block", "warn", "off"]),
        z
          .object({
            mode: z.enum(["block", "warn", "off"]).default("block"),
            proofs: z
              .object({ allowHoles: z.array(z.string()).optional(), trustedPaths: z.array(z.string()).optional() })
              .strict()
              .default({}),
            safeguards: z
              .object({
                mode: z.enum(["block", "warn", "off"]).default("block"),
                allow: z.array(z.string()).optional(),
              })
              .strict()
              .optional(),
          })
          .strict(),
      ])
      .default("block"),
    allowIssueLinkedSkips: z.boolean().optional(),
    security: z
      .object({
        maxCritical: z.number().int().min(0).default(0),
        maxHigh: z.number().int().min(0).default(0),
        maxMedium: z.number().int().min(0).default(10),
        failOnSecrets: z.boolean().default(true),
      })
      .strict()
      .default({
        maxCritical: 0,
        maxHigh: 0,
        maxMedium: 10,
        failOnSecrets: true,
      }),
    quality: z
      .object({
        maxReviewHigh: z.number().int().min(0).optional(),
        requireCleanGit: z.boolean().default(false),
        allowInlineSuppressions: z.boolean().default(false),
        requireSuppressionReason: z.boolean().default(false),
        minConfidence: z.enum(["high", "medium", "low"]).default("medium"),
        diffOnly: z.boolean().default(false),
        changedLinesOnly: z.boolean().default(false),
      })
      .strict()
      .default({
        maxReviewHigh: 0,
        requireCleanGit: false,
        allowInlineSuppressions: false,
        requireSuppressionReason: false,
        minConfidence: "medium",
        diffOnly: false,
        changedLinesOnly: false,
      }),
    sandbox: z
      .object({
        required: z.boolean().default(false),
        disallowedTools: z.array(z.string()).default([]),
        profile: z.enum(["balanced", "hardened", "rootless-required"]).optional(),
        requireRootless: z.boolean().optional(),
        maxMemory: z.string().optional(),
        maxCpus: z.number().optional(),
        maxProcesses: z.number().int().optional(),
      })
      .strict()
      .optional(),
    supplyChain: z
      .object({
        enabled: z.boolean().default(false),
        maxInstallHooks: z.number().int().min(0).optional(),
        failOnBinarySpoofing: z.boolean().default(true),
      })
      .strict()
      .optional(),
  })
  .strict();

export type GatePolicy = z.infer<typeof GatePolicySchema>;

export const DEFAULT_GATE_POLICY: GatePolicy = GatePolicySchema.parse({
  version: 1,
  integrity: "block",
  security: {
    maxCritical: 0,
    maxHigh: 0,
    maxMedium: 10,
    failOnSecrets: true,
  },
  quality: {
    maxReviewHigh: 0,
    requireCleanGit: false,
    allowInlineSuppressions: false,
    requireSuppressionReason: false,
    minConfidence: "medium",
    diffOnly: false,
    changedLinesOnly: false,
  },
});

export interface NormalizedFinding {
  id: string;
  source: "security" | "review";
  category?: string | undefined;
  severity: "critical" | "high" | "medium" | "low";
  confidence?: "high" | "medium" | "low" | "heuristic" | undefined;
  file: string;
  line: number;
  message: string;
  snippet?: string | undefined;
  snippetHash?: string | undefined;
  fingerprint: string;
  legacyFingerprint: string;
}

export interface GateEvaluation {
  passed: boolean;
  target: string;
  policy: GatePolicy;
  policySource: string;
  baselineSource?: string | undefined;
  diffBase?: string | undefined;
  testsStatus?: "not-configured" | "not-executed-by-static-gate";
  /** Whether changes to tests and other safeguards were examined. Without a base there is nothing to compare. */
  testChanges: "checked" | "not-checked" | "off";
  detectedTestCommands?: DetectedTestCommand[] | undefined;
  violations: string[];
  warnings: string[];
  summary: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    suppressedByBaseline: number;
    inlineSuppressions: number;
    suppressedByDiff?: number;
    advisoryLowConfidence?: number;
  };
  activeFindings: NormalizedFinding[];
  suppressedFindings: NormalizedFinding[];
  inlineSuppressions: InlineSuppressionRecord[];
  securityReport: SecurityAuditReport;
  reviewReport: CodeReviewReport;
}

/**
 * Robust detection of containerized execution environments.
 * Checks ANVIL container environment variables,
 * standard container envs, and container filesystem/cgroup markers.
 */
export async function isRunningInContainer(): Promise<boolean> {
  if (
    process.env.ANVIL_CONTAINER ||
    process.env.ANVIL_DOCKER_IMAGE ||
    process.env.CONTAINER ||
    process.env.DOCKER_CONTAINER ||
    process.env.KUBERNETES_SERVICE_HOST
  ) {
    return true;
  }

  try {
    await Promise.any([access("/.dockerenv"), access("/run/.containerenv")]);
    return true;
  } catch {}

  try {
    const cgroup = await readFile("/proc/1/cgroup", "utf-8").catch(() => "");
    if (/(?:docker|containerd|podman|kubepods|sandbox)/i.test(cgroup)) {
      return true;
    }
  } catch {}

  return false;
}

/**
 * Computes a deterministic finding fingerprint.
 * If secretHash or snippet content is provided, uses a SHA-256 content hash so line shifts don't invalidate baselines.
 */
export function computeFindingFingerprint(
  source: string,
  ruleId: string,
  filePath: string,
  line: number,
  snippet?: string,
  secretHash?: string
): string {
  const normFile = filePath.replace(/\\/g, "/");
  if (secretHash) {
    return `${source}:${ruleId}:${normFile}:${secretHash}`;
  }
  if (snippet && snippet.trim().length > 0) {
    const hash = createHash("sha256").update(snippet.trim()).digest("hex").slice(0, 16);
    return `${source}:${ruleId}:${normFile}:${hash}`;
  }
  return `${source}:${ruleId}:${normFile}:L${line}`;
}

/**
 * Validates raw policy objects using the strict Zod schema.
 * Throws a descriptive error on syntax or schema errors (fail-closed, rejecting typos).
 */
export function validateGatePolicy(rawContent: string, sourcePath: string): GatePolicy {
  let parsed: unknown;
  try {
    parsed = parseJsonText(rawContent);
  } catch (err) {
    throw new Error(
      `Failed to parse policy JSON at ${sourcePath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const result = GatePolicySchema.safeParse(parsed);
  if (!result.success) {
    const issueList = result.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`).join("; ");
    throw new Error(`Policy schema validation failed at ${sourcePath}: ${issueList}`);
  }

  return result.data;
}

async function policyAtCommit(targetPath: string, policyRef: string, allowMissing: boolean, resolved?: string) {
  try {
    const ref =
      resolved ??
      (await git(targetPath, ["rev-parse", "--verify", "--end-of-options", policyRef + "^{commit}"])).trim();
    const stdout = await baseText(targetPath, ref, ".anvil/policy.json");
    if (stdout === undefined) {
      if (allowMissing) return { policy: DEFAULT_GATE_POLICY, source: "default" };
      throw new Error("Missing policy file");
    }
    const policy = validateGatePolicy(stdout, `git:${policyRef}:.anvil/policy.json`);
    return { policy, source: `git:${policyRef}:.anvil/policy.json` };
  } catch (err) {
    throw new Error(
      `Failed to load policy from git ref "${policyRef}:.anvil/policy.json": ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export async function loadGatePolicy(
  targetPath: string,
  explicitPolicyPath?: string,
  policyRef?: string,
  allowMissing = false
): Promise<{ policy: GatePolicy; source: string }> {
  if (explicitPolicyPath) {
    const fullPath = path.resolve(explicitPolicyPath);
    try {
      const raw = await readFile(fullPath, "utf-8");
      const policy = validateGatePolicy(raw, fullPath);
      return { policy, source: fullPath };
    } catch (err) {
      throw new Error(
        `Failed to load policy file at ${explicitPolicyPath}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  if (policyRef) return policyAtCommit(targetPath, policyRef, allowMissing);

  const defaultPolicyPath = path.join(targetPath, ".anvil", "policy.json");
  let raw: string | undefined;
  try {
    raw = await readFile(defaultPolicyPath, "utf-8");
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code === "ENOENT") {
      return { policy: DEFAULT_GATE_POLICY, source: "default" };
    }
    throw new Error(`Cannot read policy file at ${defaultPolicyPath}: ${(err as Error).message}`);
  }

  const policy = validateGatePolicy(raw, defaultPolicyPath);
  return { policy, source: defaultPolicyPath };
}

export async function loadBaseline(baselinePath?: string, rawOverride?: string): Promise<Set<string>> {
  const baseline = new Set<string>();
  if (!baselinePath) return baseline;
  const fullPath = path.resolve(baselinePath);
  try {
    const raw = rawOverride ?? (await readFile(fullPath, "utf-8"));
    const data = JSON.parse(stripUtf8Bom(raw));
    const items = Array.isArray(data.findings) ? data.findings : Array.isArray(data) ? data : [];
    for (const item of items) {
      if (typeof item === "string") {
        baseline.add(item);
      } else if (item && typeof item.fingerprint === "string") {
        baseline.add(item.fingerprint);
        if (item.snippetHash && item.file && (item.rule || item.ruleId)) {
          const rule = item.rule ?? item.ruleId;
          const normFile = item.file.replace(/\\/g, "/");
          baseline.add(`${item.source ?? "security"}:${rule}:${normFile}:${item.snippetHash}`);
        }
      } else if (item && item.file && (item.rule || item.ruleId)) {
        const normFile = item.file.replace(/\\/g, "/");
        const rule = item.rule ?? item.ruleId;
        const source = item.source ?? "security";
        baseline.add(computeFindingFingerprint(source, rule, normFile, item.line ?? 0, item.snippet, item.secretHash));
        baseline.add(`${source}:${rule}:${normFile}:${item.line ?? 0}`);
        baseline.add(`${source}:${rule}:${normFile}:L${item.line ?? 0}`);
      }
    }
    return baseline;
  } catch (err) {
    throw new Error(
      `Failed to load baseline file at ${baselinePath}: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export function generateBaselineJson(findings: NormalizedFinding[]): string {
  return JSON.stringify(
    {
      version: 1,
      generatedAt: new Date().toISOString(),
      count: findings.length,
      findings: findings.map((f) => ({
        fingerprint: f.fingerprint,
        source: f.source,
        ruleId: f.id,
        file: f.file,
        line: f.line,
        snippetHash: f.snippetHash,
        severity: f.severity,
        message: f.message,
      })),
    },
    null,
    2
  );
}

export interface EvaluateGateOptions {
  policyPath?: string | undefined;
  policyRef?: string | undefined;
  baselinePath?: string | undefined;
  failOnWarnings?: boolean | undefined;
  since?: string | undefined;
  /** Judge the whole project, and also what changed in the tests, safeguards and policy since this revision. */
  testsSince?: string | undefined;
  diffOnly?: boolean | undefined;
  /** With a diff scope, count only findings on lines the change added or modified. */
  changedLinesOnly?: boolean | undefined;
  minConfidence?: "high" | "medium" | "low" | undefined;
  externalSarifPaths?: string[] | undefined;
  /** Skip the AI-agent configuration scan (AGENTS.md, Claude settings/hooks, MCP configs). */
  skipAgentConfig?: boolean | undefined;
  /** Include deep node_modules supply-chain and disguised binary inspection. */
  includeSupplyChain?: boolean | undefined;
}

async function hasProjectTestCommand(targetPath: string): Promise<boolean> {
  return (await detectTestCommands(targetPath)).length > 0;
}

/** A check uses the same change list for its scope and for policy evaluation.
 * Keep it local to this invocation so later checks always see new edits. */
export async function evaluateCheck(targetPath: string, base: string | null, options: EvaluateGateOptions) {
  const changes = base ? await changesAgainstCommit(path.resolve(targetPath), base) : [];
  const evaluation =
    base && changes.length
      ? await evaluate(targetPath, { ...options, since: base, changedLinesOnly: true }, changes)
      : await evaluateGate(targetPath, options);
  return { evaluation, files: changes.length };
}
export async function evaluateGate(targetPath: string, options: EvaluateGateOptions = {}): Promise<GateEvaluation> {
  return evaluate(targetPath, options);
}
async function evaluate(
  targetPath: string,
  options: EvaluateGateOptions,
  changes?: GitChange[]
): Promise<GateEvaluation> {
  // check always enables changed-line filtering on a nonempty diff.
  // Attach both handlers immediately, even if policy loading fails.
  const ranges =
    changes && options.since
      ? changedLinesSince(targetPath, options.since).then(
          (value) => ({ value }),
          (error: unknown) => ({ error })
        )
      : undefined;
  const current = await loadGatePolicy(targetPath, options.policyPath, options.policyRef);
  const policySource = current.source;
  let policy = current.policy;
  const policyIssues: IntegrityIssue[] = [];
  let baseline = await loadBaseline(options.baselinePath);
  let revision: string | undefined;
  const since = options.since ?? options.testsSince;
  if (since) {
    try {
      revision = changes
        ? since
        : (await git(targetPath, ["rev-parse", "--verify", "--end-of-options", since + "^{commit}"])).trim();
    } catch (err) {
      throw new Error(
        `Git diff failed for --${options.since ? "" : "tests-"}since ${since}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    // A policy named on the command line is the caller's choice, unless the change under review edited that file.
    const named = options.policyPath && path.relative(path.resolve(targetPath), path.resolve(options.policyPath));
    const file = named?.replace(/\\/g, "/");
    const inside = file !== undefined && file !== "" && !file.startsWith("../") && !path.isAbsolute(file);
    const before = inside ? await baseText(targetPath, revision, file) : undefined;
    if (before !== undefined || (!options.policyPath && !options.policyRef)) {
      const base =
        before !== undefined
          ? { policy: validateGatePolicy(before, `git:${since}:${file}`), source: "base" }
          : await policyAtCommit(targetPath, revision, true, revision);
      const compared = reconcilePolicy(
        base.policy,
        policy,
        base.source === "default",
        policySource === "default" ? "" : await readFile(policySource, "utf8")
      );
      policyIssues.push(...compared.issues);
      policy = compared.policy;
    }
  }

  const effectivePolicy: GatePolicy = {
    ...policy,
    security: {
      ...policy.security,
      maxMedium: options.failOnWarnings ? 0 : policy.security.maxMedium,
    },
    quality: {
      ...policy.quality,
      ...(options.minConfidence ? { minConfidence: options.minConfidence } : {}),
      ...(options.diffOnly !== undefined ? { diffOnly: options.diffOnly } : {}),
      ...(options.changedLinesOnly !== undefined ? { changedLinesOnly: options.changedLinesOnly } : {}),
    },
  };

  const violations: string[] = [];
  const warnings: string[] = [];

  // Warn on advisory sandbox configuration during static code review gate
  if (effectivePolicy.sandbox) {
    const s = effectivePolicy.sandbox;
    if (s.profile || s.requireRootless || s.maxMemory || s.maxCpus || s.maxProcesses) {
      warnings.push(
        "Sandbox limits (profile, requireRootless, maxMemory, maxCpus, maxProcesses) are designated for containerized verification runs (anvil verify / staged-verification / container-sandbox). They are advisory and not evaluated during static code review gates."
      );
    }
  }

  // PR-Diff mode resolution
  let changedFilesSet: Set<string> | undefined;
  let changedLines: ChangedLines | undefined;
  let totalDiffChanges = 0;
  const diffBase = (options.since ? revision : undefined) ?? (effectivePolicy.quality?.diffOnly ? "HEAD" : undefined);
  if (effectivePolicy.quality?.changedLinesOnly && !diffBase)
    throw new Error("Changed-lines mode needs a diff scope: add --since <base> or --diff.");
  if (diffBase) {
    try {
      const gitIntel = changes ? { changes } : await analyzeGitChanges(targetPath, diffBase, { impact: false });
      totalDiffChanges = gitIntel.changes.length;
      changedFilesSet = new Set(
        gitIntel.changes.filter((c) => c.status !== "D").map((c) => c.file.replace(/\\/g, "/"))
      );
      if (effectivePolicy.quality?.changedLinesOnly) {
        const read = await ranges;
        if (read && "error" in read) throw read.error;
        changedLines = read ? read.value : await changedLinesSince(targetPath, diffBase);
      }
      if (!totalDiffChanges)
        warnings.push(
          `No changed files relative to ${diffBase}, so the diff-scoped gate checked nothing. ` +
            (diffBase === "HEAD"
              ? "To review committed work on a branch, use --since <base> (for example --since origin/main)."
              : "")
        );
    } catch (err) {
      if (options.since) {
        throw new Error(
          `Git diff failed for --since ${options.since}: ${err instanceof Error ? err.message : String(err)}`
        );
      } else {
        warnings.push(
          `Could not determine git diff relative to ${diffBase}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  const changedFiles =
    changedFilesSet ??
    (revision
      ? new Set(
          (await changesAgainstCommit(path.resolve(targetPath), revision))
            .filter((c) => c.status !== "D")
            .map((c) => c.file.replace(/\\/g, "/"))
        )
      : undefined);
  if (revision && changedFiles) {
    const compared = await compareBaselines(targetPath, revision, changedFiles, options.baselinePath);
    policyIssues.push(...compared.issues);
    if (compared.previous !== undefined) {
      const known = await loadBaseline(options.baselinePath, compared.previous);
      baseline = new Set([...baseline].filter((key) => known.has(key)));
    }
  }

  // Fail-closed scanner execution: if either engine throws, fail the gate
  let securityReport: SecurityAuditReport;
  let reviewReport: CodeReviewReport;

  const config = effectivePolicy.integrity;
  const integrityMode = typeof config === "object" ? config.mode : (config ?? "block");
  const safeguards = typeof config === "object" ? config.safeguards : undefined;

  const needsIntegrity = (effectivePolicy.quality?.diffOnly || since) && integrityMode !== "off";
  const [security, review, integrity] = await Promise.allSettled([
    Promise.resolve().then(() => scanProjectSecurity(targetPath, { only: changes && changedFilesSet })),
    Promise.resolve().then(() => reviewProject(targetPath, { all: true })),
    Promise.resolve().then(() =>
      needsIntegrity
        ? checkWorkingTreeIntegrity(
            targetPath,
            revision ?? "HEAD",
            typeof config === "object" ? config.proofs : {},
            effectivePolicy.allowIssueLinkedSkips ?? false
          )
        : { issues: [] as IntegrityIssue[] }
    ),
  ]);
  try {
    if (security.status === "rejected") throw security.reason;
    securityReport = security.value;
  } catch (err) {
    violations.push(`Security scanner execution failed: ${err instanceof Error ? err.message : String(err)}`);
    securityReport = {
      scannedFiles: 0,
      durationMs: 0,
      passed: false,
      findings: [],
      summary: { critical: 0, high: 0, medium: 0, low: 0, total: 0 },
    };
  }

  try {
    if (review.status === "rejected") throw review.reason;
    reviewReport = review.value;
  } catch (err) {
    violations.push(`Code review engine execution failed: ${err instanceof Error ? err.message : String(err)}`);
    reviewReport = {
      root: targetPath,
      generatedAt: new Date().toISOString(),
      scope: "source-files",
      base: "HEAD",
      filesReviewed: [],
      warnings: [],
      inlineSuppressions: [],
      summary: { high: 0, medium: 0, low: 0 },
      findings: [],
    };
  }

  // Lock files are large and hold no secrets of their own.
  const unread = (securityReport.tooLarge ?? []).filter(
    (file) =>
      !/(?:^|\/)(?:package-lock|npm-shrinkwrap|composer|deno)\.?(?:lock|json)*$|[-.]lock\.(?:json|ya?ml)$/.test(file)
  );
  if (unread.length)
    warnings.push(
      `Not read for secrets, because ${unread.length === 1 ? "it is" : "they are"} larger than 500 KB: ${unread.slice(0, 3).join(", ")}${unread.length > 3 ? ` and ${unread.length - 3} more` : ""}.`
    );

  const allFindings: NormalizedFinding[] = [];
  // --diff checks uncommitted work against HEAD; --since <base> checks everything since that base, commits included.
  if ((effectivePolicy.quality?.diffOnly || since) && (integrityMode !== "off" || policyIssues.length)) {
    try {
      if (integrity.status === "rejected") throw integrity.reason;
      const { issues } = integrity.value;
      for (const issue of [...policyIssues, ...issues]) {
        if (
          issue.kind === "weakened-safeguard" &&
          (safeguards?.mode === "off" || safeguards?.allow?.some((pattern) => path.matchesGlob(issue.file, pattern)))
        )
          continue;
        if (SCOPE_KINDS.has(issue.kind)) {
          warnings.push(`Advisory ANVIL-INTEGRITY (${issue.kind}) in ${issue.file}: ${issue.detail}`);
          continue;
        }
        const normFile = issue.file.replace(/\\/g, "/");
        const message = `${issue.kind}: ${issue.detail}`;
        allFindings.push({
          id: "ANVIL-INTEGRITY",
          source: "security",
          category: "test-integrity",
          severity: issue.severity ?? "high",
          confidence: "high",
          file: issue.file,
          line: issue.line ?? 0,
          message,
          snippet: message,
          fingerprint: computeFindingFingerprint("security", "ANVIL-INTEGRITY", normFile, issue.line ?? 1, message),
          legacyFingerprint: `security:ANVIL-INTEGRITY:${normFile}:${issue.line ?? 1}`,
        });
      }
    } catch (err) {
      violations.push(`Test-integrity check failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  for (const s of securityReport.findings) {
    const line = s.line ?? 1;
    const normFile = s.file.replace(/\\/g, "/");
    const snippet = s.snippet;
    const snippetHash =
      s.secretHash || (snippet ? createHash("sha256").update(snippet.trim()).digest("hex").slice(0, 16) : undefined);
    const fp = computeFindingFingerprint("security", s.rule, normFile, line, snippet, s.secretHash);
    const legacyFp = `security:${s.rule}:${normFile}:${line}`;

    allFindings.push({
      id: s.rule,
      source: "security",
      category: s.category,
      severity: s.severity,
      confidence: "high",
      file: s.file,
      line,
      message: s.description,
      snippet,
      snippetHash,
      fingerprint: fp,
      legacyFingerprint: legacyFp,
    });
  }

  const flowFindings = new Set<NormalizedFinding>();
  const requestSources = new Map<NormalizedFinding, { file: string; line: number }[]>();
  for (const r of reviewReport.findings) {
    const normFile = r.file.replace(/\\/g, "/");
    const snippet = r.evidence;
    const snippetHash = snippet ? createHash("sha256").update(snippet.trim()).digest("hex").slice(0, 16) : undefined;
    const fp = computeFindingFingerprint("review", r.ruleId, normFile, r.line, snippet);
    const legacyFp = `review:${r.ruleId}:${normFile}:${r.line}`;

    const finding: NormalizedFinding = {
      id: r.ruleId,
      source: "review",
      severity: r.severity,
      confidence: r.confidence ?? "medium",
      file: r.file,
      line: r.line,
      message: r.recommendation,
      snippet,
      snippetHash,
      fingerprint: fp,
      legacyFingerprint: legacyFp,
    };
    allFindings.push(finding);
    if (r.builderLine) flowFindings.add(finding);
    if (r.requestSource)
      requestSources.set(finding, r.requestSink ? [r.requestSource, r.requestSink] : [r.requestSource]);
  }

  // AI-agent configuration: instruction files, Claude settings and hooks, MCP server configs.
  if (!options.skipAgentConfig) {
    try {
      const agentReport = await auditAgentConfiguration(targetPath);
      for (const a of agentReport.findings) {
        const fp = computeFindingFingerprint("security", a.id, a.file, a.line);
        allFindings.push({
          id: a.id,
          source: "security",
          category: "agent-config",
          severity: a.severity,
          confidence: "high",
          file: a.file,
          line: a.line,
          message: `${a.title}. ${a.recommendation}`,
          fingerprint: fp,
          legacyFingerprint: `security:${a.id}:${a.file.replace(/\\/g, "/")}:${a.line}`,
        });
      }
    } catch (err) {
      warnings.push(`Agent configuration scan skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Supply-chain & binary provenance scan (explicit --supply-chain flag or policy.supplyChain.enabled)
  if (options.includeSupplyChain || effectivePolicy.supplyChain?.enabled) {
    try {
      const [supplyReport, binaryReport] = await Promise.all([
        scanSupplyChain(targetPath),
        analyzeBinaryIntelligence(targetPath),
      ]);
      const failOnSpoof = effectivePolicy.supplyChain?.failOnBinarySpoofing !== false;
      for (const s of supplyReport.findings) {
        if (s.severity === "info") continue;
        if (!failOnSpoof && s.ruleId === "ANVIL-SUP-008") continue;
        const fp = computeFindingFingerprint("security", s.ruleId, s.file, 1, s.detail);
        allFindings.push({
          id: s.ruleId,
          source: "security",
          category: "supply-chain",
          severity: s.severity,
          confidence: "high",
          file: s.file,
          line: 1,
          message: `${s.title}: ${s.detail}`,
          snippet: s.detail,
          fingerprint: fp,
          legacyFingerprint: `security:${s.ruleId}:${s.file.replace(/\\/g, "/")}:1`,
        });
      }
      for (const b of binaryReport.cleanRoomReport.findings) {
        if (!failOnSpoof && b.ruleId === "ANVIL-BIN-004") continue;
        const fp = computeFindingFingerprint("security", b.ruleId, b.file, 1, b.message);
        allFindings.push({
          id: b.ruleId,
          source: "security",
          category: "binary-provenance",
          severity: b.severity,
          confidence: "high",
          file: b.file,
          line: 1,
          message: b.message,
          fingerprint: fp,
          legacyFingerprint: `security:${b.ruleId}:${b.file.replace(/\\/g, "/")}:1`,
        });
      }
      const maxHooks = effectivePolicy.supplyChain?.maxInstallHooks;
      if (maxHooks !== undefined && supplyReport.summary.lifecycleHooksCount > maxHooks) {
        violations.push(
          `Install lifecycle hooks exceeded limit (supplyChain.maxInstallHooks=${maxHooks}): found ${supplyReport.summary.lifecycleHooksCount}`
        );
      }
    } catch (err) {
      violations.push(`Supply-chain scanner execution failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Phase 3: Ingest external SARIF reports (Semgrep, CodeQL, AgentShield, etc.)
  if (options.externalSarifPaths && options.externalSarifPaths.length > 0) {
    for (const sarifPath of options.externalSarifPaths) {
      try {
        const externalFindings = await importExternalSarif(sarifPath);
        allFindings.push(...externalFindings);
      } catch (err) {
        violations.push(
          `Failed to ingest external SARIF from ${sarifPath}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  const activeFindings: NormalizedFinding[] = [];
  const suppressedFindings: NormalizedFinding[] = [];
  let suppressedByDiffCount = 0;
  let outsideChangedLines = 0;
  let flowLines = changedLines;
  const resolvedTarget = path.resolve(targetPath);

  for (const f of allFindings) {
    const normFile = f.file.replace(/\\/g, "/");

    // PR-diff filtering: if diff scope active, skip findings on untouched files.
    // test-integrity findings already evaluate the working-tree diff (including deleted/moved test files).
    if (changedFilesSet !== undefined && f.category !== "test-integrity") {
      const relFile = path.isAbsolute(normFile)
        ? path.relative(resolvedTarget, normFile).replace(/\\/g, "/")
        : normFile;
      // A request flow also counts when its source, or the helper line it reaches, changed.
      const source = requestSources.get(f);
      let changedSource = false;
      if (source && diffBase) {
        flowLines ??= await changedLinesSince(targetPath, diffBase);
        const lines = flowLines;
        changedSource = source.some((end) => isChangedLine(lines, end.file, end.line));
      }
      if (!changedSource && !changedFilesSet.has(relFile) && !changedFilesSet.has(normFile)) {
        suppressedByDiffCount++;
        continue;
      }
      // Variable flows always require a changed sink, even in a file-scoped diff.
      if (!changedSource && !changedLines && diffBase && (source || flowFindings.has(f))) {
        flowLines ??= await changedLinesSince(targetPath, diffBase);
        if (!isChangedLine(flowLines, relFile, f.line)) {
          suppressedByDiffCount++;
          continue;
        }
      }
      // Line-level scope: a finding the change did not add (an untouched line of a changed file) does not count.
      // Findings about the whole file (supply chain) have no line of their own and always count.
      if (
        !changedSource &&
        changedLines &&
        f.category !== "supply-chain" &&
        f.category !== "binary-provenance" &&
        !isChangedLine(changedLines, relFile, f.line)
      ) {
        suppressedByDiffCount++;
        outsideChangedLines++;
        continue;
      }
    }

    const altLineFp = `${f.source}:${f.id}:${normFile}:L${f.line}`;
    const isSuppressed =
      baseline.has(f.fingerprint) ||
      baseline.has(f.legacyFingerprint) ||
      baseline.has(altLineFp) ||
      (f.snippetHash && baseline.has(`${f.source}:${f.id}:${normFile}:${f.snippetHash}`));

    if (isSuppressed) {
      suppressedFindings.push(f);
    } else {
      activeFindings.push(f);
    }
  }

  if (outsideChangedLines)
    warnings.push(
      `${outsideChangedLines} finding(s) in changed files are on lines this change did not touch and were not counted (changed-lines mode).`
    );

  // Confidence filtering: demote findings below minConfidence to non-blocking advisory notices
  const minConfidence = effectivePolicy.quality?.minConfidence ?? "medium";
  const confidenceRank: Record<string, number> = {
    high: 3,
    medium: 2,
    heuristic: 2,
    low: 1,
  };
  const minRank = confidenceRank[minConfidence] ?? 2;

  const blockingFindings: NormalizedFinding[] = [];
  const advisoryLowConfidenceFindings: NormalizedFinding[] = [];

  for (const f of activeFindings) {
    if (f.category === "test-integrity" && f.severity === "medium") continue;
    if (
      f.category === "test-integrity" &&
      (integrityMode === "warn" || (safeguards?.mode === "warn" && f.message.startsWith("weakened-safeguard:")))
    ) {
      warnings.push(`Warning ANVIL-INTEGRITY in ${f.file} — ${f.message} (integrity="warn")`);
      continue;
    }
    const rank = confidenceRank[f.confidence ?? "medium"] ?? 2;
    if (rank >= minRank) {
      blockingFindings.push(f);
    } else {
      advisoryLowConfidenceFindings.push(f);
    }
  }

  if (advisoryLowConfidenceFindings.length > 0) {
    warnings.push(
      `${advisoryLowConfidenceFindings.length} heuristic finding(s) with confidence below '${minConfidence}' were demoted to non-blocking advisory notices.`
    );
  }

  const criticalFindings = blockingFindings.filter((f) => f.severity === "critical");
  const highFindings = blockingFindings.filter((f) => f.severity === "high");
  const mediumFindings = blockingFindings.filter((f) => f.severity === "medium");
  const lowFindings = blockingFindings.filter((f) => f.severity === "low");

  // Enforce threshold limits
  if (criticalFindings.length > effectivePolicy.security.maxCritical) {
    violations.push(
      `Critical findings exceeded limit: found ${criticalFindings.length}, max allowed ${effectivePolicy.security.maxCritical}`
    );
  }

  if (highFindings.length > effectivePolicy.security.maxHigh) {
    violations.push(
      `High-severity findings exceeded limit: found ${highFindings.length}, max allowed ${effectivePolicy.security.maxHigh}`
    );
  }

  if (mediumFindings.length > effectivePolicy.security.maxMedium) {
    violations.push(
      `Medium-severity findings exceeded limit: found ${mediumFindings.length}, max allowed ${effectivePolicy.security.maxMedium}`
    );
  }

  // Enforce test-integrity even when maxHigh is raised above 0
  if (integrityMode === "block") {
    const blockingIntegrity = blockingFindings.filter((f) => f.category === "test-integrity");
    if (blockingIntegrity.length > 0 && !violations.some((v) => v.includes("High-severity findings"))) {
      violations.push(
        `Policy requires test-integrity verification (integrity="block"): found ${blockingIntegrity.length} unsuppressed integrity finding(s)`
      );
    }
  }

  // Enforce failOnSecrets: strictly check category: "secret"
  if (effectivePolicy.security.failOnSecrets) {
    const secretFindings = activeFindings.filter((f) => f.source === "security" && f.category === "secret");
    if (secretFindings.length > 0 && !violations.some((v) => v.includes("Critical findings"))) {
      violations.push(
        `Policy forbids hardcoded secrets (failOnSecrets=true): found ${secretFindings.length} unsuppressed secret finding(s)`
      );
    }
  }

  // Enforce allowInlineSuppressions
  const inlineSuppressions = reviewReport.inlineSuppressions ?? [];
  if (effectivePolicy.quality?.allowInlineSuppressions === false && inlineSuppressions.length > 0) {
    violations.push(
      `Policy forbids inline suppressions (allowInlineSuppressions=false): detected ${inlineSuppressions.length} inline suppression(s) in code`
    );
  }

  // Enforce requireSuppressionReason: every inline suppression must provide a justification
  if (effectivePolicy.quality?.requireSuppressionReason && inlineSuppressions.length > 0) {
    const missingReason = inlineSuppressions.filter((s) => !s.reason || s.reason.trim().length === 0);
    if (missingReason.length > 0) {
      violations.push(
        `Policy requires suppression reasons (requireSuppressionReason=true): found ${missingReason.length} inline suppression(s) without a justification reason (use '-- reason')`
      );
    }
  }

  // Enforce maxReviewHigh
  if (effectivePolicy.quality?.maxReviewHigh !== undefined) {
    const reviewHigh = highFindings.filter((f) => f.source === "review");
    if (
      reviewHigh.length > effectivePolicy.quality.maxReviewHigh &&
      !violations.some((v) => v.includes("High-severity findings"))
    ) {
      violations.push(
        `High-severity code review findings exceeded limit: found ${reviewHigh.length}, max allowed ${effectivePolicy.quality.maxReviewHigh}`
      );
    }
  }

  // Enforce requireCleanGit
  if (effectivePolicy.quality?.requireCleanGit) {
    try {
      const { execFileSync } = await import("node:child_process");
      const gitStatus = execFileSync("git", ["status", "--porcelain"], {
        cwd: targetPath,
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (gitStatus.length > 0) {
        violations.push(
          "Policy requires clean git state (requireCleanGit=true): uncommitted changes detected in working copy"
        );
      }
    } catch (err) {
      violations.push(`Failed to verify clean git status: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Enforce sandbox requirements if configured
  if (effectivePolicy.sandbox?.required) {
    const isSandboxed = await isRunningInContainer();
    if (!isSandboxed) {
      violations.push(
        "Policy requires containerized sandbox execution (sandbox.required=true), but no active container environment was detected"
      );
    }
  }

  // Enforce disallowedTools: exact command and script matching, never substring on messages
  if (effectivePolicy.sandbox?.disallowedTools && effectivePolicy.sandbox.disallowedTools.length > 0) {
    const disallowedList = effectivePolicy.sandbox.disallowedTools.map((t) => t.trim().toLowerCase()).filter(Boolean);

    // 1. Inspect package.json scripts for disallowed executable invocations
    try {
      const pkgPath = path.join(targetPath, "package.json");
      const pkgRaw = await readFile(pkgPath, "utf-8").catch(() => null);
      if (pkgRaw) {
        const pkgData = parseJsonText<{ scripts?: Record<string, unknown> }>(pkgRaw);
        if (pkgData && typeof pkgData.scripts === "object" && pkgData.scripts !== null) {
          for (const [scriptName, scriptCmd] of Object.entries(pkgData.scripts)) {
            if (typeof scriptCmd !== "string") continue;
            for (const tool of disallowedList) {
              const escapedTool = tool.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
              const cmdRegex = new RegExp(`(?:^|[;&|\\s])${escapedTool}(?:\\s|[;&|]|$)`, "i");
              if (cmdRegex.test(scriptCmd)) {
                violations.push(
                  `Policy forbids execution of disallowed tool '${tool}' (sandbox.disallowedTools): package.json script '${scriptName}' invokes '${tool}'`
                );
              }
            }
          }
        }
      }
    } catch {}

    // 2. Inspect active findings code snippets using exact command boundaries
    for (const f of activeFindings) {
      if (!f.snippet) continue;
      for (const tool of disallowedList) {
        const escapedTool = tool.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const snippetRegex = new RegExp(`(?:["'\`\\s/\\\\]|^)${escapedTool}(?:["'\`\\s]|$)`, "i");
        if (snippetRegex.test(f.snippet)) {
          violations.push(
            `Policy forbids execution of disallowed tool '${tool}' (sandbox.disallowedTools): detected tool execution in ${f.file}:${f.line}`
          );
        }
      }
    }
  }

  const passed = violations.length === 0;
  const detectedTestCommands = await detectTestCommands(targetPath);
  const testsStatus: GateEvaluation["testsStatus"] =
    detectedTestCommands.length > 0 ? "not-executed-by-static-gate" : "not-configured";
  if (detectedTestCommands.length === 0) {
    warnings.push(
      "No test command configured in workspace manifest; anvil gate evaluates static rules only and unit tests were not run (tests: inconclusive)."
    );
  }

  return {
    passed,
    target: targetPath,
    policy: effectivePolicy,
    policySource,
    ...(options.baselinePath ? { baselineSource: options.baselinePath } : {}),
    ...(diffBase ? { diffBase: options.since ?? diffBase } : {}),
    testsStatus,
    testChanges: integrityMode === "off" ? "off" : needsIntegrity ? "checked" : "not-checked",
    ...(detectedTestCommands.length ? { detectedTestCommands } : {}),
    violations,
    warnings,
    summary: {
      critical: criticalFindings.length,
      high: highFindings.length,
      medium: mediumFindings.length,
      low: lowFindings.length,
      suppressedByBaseline: suppressedFindings.length,
      inlineSuppressions: inlineSuppressions.length,
      suppressedByDiff: suppressedByDiffCount,
      advisoryLowConfidence: advisoryLowConfidenceFindings.length,
    },
    activeFindings,
    suppressedFindings,
    inlineSuppressions,
    securityReport,
    reviewReport,
  };
}
