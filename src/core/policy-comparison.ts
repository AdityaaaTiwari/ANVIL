import { readFile } from "node:fs/promises";
import path from "node:path";
import type { GatePolicy } from "./policy-engine.js";
import { git } from "./integrity/git.js";
import type { IntegrityIssue } from "./integrity/types.js";
import { parseJsonText } from "./json-reader.js";

const policyFile = ".anvil/policy.json";

export function reconcilePolicy(base: GatePolicy, current: GatePolicy, created: boolean, raw: string) {
  const policy = structuredClone(current);
  const issues: IntegrityIssue[] = [];
  function report(key: string, before: unknown, after: unknown) {
    const index = raw.split(/\r?\n/).findIndex((line) => line.includes(JSON.stringify(key)));
    issues.push({
      kind: "weakened-config",
      file: policyFile,
      severity: created ? "medium" : "high",
      ...(index >= 0 ? { line: index + 1 } : {}),
      detail: `${key}: ${JSON.stringify(before)} → ${JSON.stringify(after)}`,
    });
  }
  const normalize = (value: GatePolicy["integrity"]) =>
    typeof value === "string" ? { mode: value, proofs: { allowHoles: [], trustedPaths: [] } } : value;
  const old = normalize(base.integrity);
  const next = normalize(policy.integrity);
  const modes = ["block", "warn", "off"];
  if (modes.indexOf(next.mode) > modes.indexOf(old.mode)) {
    report("integrity", old.mode, next.mode);
    next.mode = old.mode;
    if (typeof policy.integrity === "string") policy.integrity = old.mode;
  }
  if (typeof policy.integrity === "object" && policy.integrity.safeguards) {
    const prior = typeof base.integrity === "object" ? base.integrity.safeguards : undefined;
    const current = policy.integrity.safeguards;
    const mode = prior?.mode ?? "block";
    if (modes.indexOf(current.mode) > modes.indexOf(mode)) {
      report("safeguards", mode, current.mode);
      current.mode = mode;
    }
    const allowed = new Set(prior?.allow);
    if (current.allow?.some((g) => !allowed.has(g))) {
      report("allow", [...allowed], current.allow);
      current.allow = current.allow.filter((g) => allowed.has(g));
    }
  }
  for (const key of ["allowHoles", "trustedPaths"] as const) {
    const allowed = new Set<string>(old.proofs[key]);
    const list = next.proofs[key] ?? [];
    if (list.some((item) => !allowed.has(item))) {
      report(key, [...allowed], list);
      next.proofs[key] = list.filter((item) => allowed.has(item));
    }
  }
  for (const key of ["maxCritical", "maxHigh", "maxMedium"] as const) {
    if (policy.security[key] > base.security[key]) {
      report(key, base.security[key], policy.security[key]);
      policy.security[key] = base.security[key];
    }
  }
  if (base.security.failOnSecrets && !policy.security.failOnSecrets) {
    report("failOnSecrets", true, false);
    policy.security.failOnSecrets = true;
  }
  // A lower cutoff includes more findings in the blocking set.
  const ranks = ["low", "medium", "high"];
  if (ranks.indexOf(policy.quality.minConfidence) > ranks.indexOf(base.quality.minConfidence)) {
    report("minConfidence", base.quality.minConfidence, policy.quality.minConfidence);
    policy.quality.minConfidence = base.quality.minConfidence;
  }
  if (policy.allowIssueLinkedSkips && !base.allowIssueLinkedSkips) {
    report("allowIssueLinkedSkips", false, true);
    policy.allowIssueLinkedSkips = false;
  }
  if (policy.quality.allowInlineSuppressions && !base.quality.allowInlineSuppressions) {
    report("allowInlineSuppressions", false, true);
    policy.quality.allowInlineSuppressions = false;
  }
  return { policy, issues };
}

// ls-tree distinguishes an absent path from a bad revision or an unreadable object.
export async function baseText(root: string, ref: string, file: string) {
  const entry = await git(root, ["--literal-pathspecs", "ls-tree", "-z", ref, "--", file]);
  if (!entry) return undefined;
  if (!/^100[0-7]{3} blob /.test(entry)) throw new Error(`Invalid base file ${ref}:${file}: expected a regular file`);
  return git(root, ["show", `${ref}:./${file}`]);
}

function entries(raw: string) {
  const data = parseJsonText<unknown>(raw);
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") throw new Error("Invalid baseline or suppression file");
  const obj = data as Record<string, unknown>;
  return [obj.findings, obj.suppressions, obj.entries].filter(Array.isArray).flat();
}

export async function compareBaselines(root: string, ref: string, files: Set<string>, baselinePath?: string) {
  const issues: IntegrityIssue[] = [];
  const selected = baselinePath && path.relative(root, path.resolve(baselinePath)).replace(/\\/g, "/");
  const candidates = new Set([...files].filter((file) => /^\.anvil\/.*(?:baseline|suppress).*\.json$/i.test(file)));
  if (selected?.startsWith(".anvil/")) candidates.add(selected);
  let previous: string | undefined;
  for (const file of candidates) {
    const before = (await baseText(root, ref, file)) ?? "[]";
    if (file === selected) previous = before;
    const after = await readFile(path.join(root, file), "utf8");
    const known = new Set(entries(before).map((item) => JSON.stringify(item)));
    const added = entries(after).filter((item) => !known.has(JSON.stringify(item)));
    if (added.length)
      issues.push({
        kind: "weakened-config",
        severity: "high",
        file,
        detail: `baseline or suppression entries: ${known.size} → ${known.size + added.length} (${added.length} added)`,
      });
  }
  return { issues, previous };
}
