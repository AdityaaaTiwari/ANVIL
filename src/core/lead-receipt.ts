import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseLeadPlan } from "./lead-plan.js";
import { readLeadState, type TaskProof } from "./lead-runner.js";

/**
 * ANVIL Lead receipt: the plan, and for every task the proof recorded by
 * `anvil lead done`, in one report a reviewer can read or a CI job can check.
 * For work that was committed when it was checked, the receipt re-hashes the
 * git diff between the recorded commits, so a proof cannot be edited by hand
 * without the receipt saying so.
 */
export type ProofVerification =
  | "matches" // the diff between the recorded commits hashes to the recorded diff hash
  | "uncommitted" // the work was not fully committed when checked; nothing to re-hash
  | "mismatch" // the commits exist but their diff does not match the recorded proof
  | "missing-commit"; // a recorded commit is not in this repository

export interface ReceiptTask {
  id: string;
  title: string;
  status: "done" | "failing" | "running" | "pending";
  attempts: number;
  failedAttempts: Array<{ checkedAt: string; reasons: string[] }>;
  proof?: TaskProof;
  verification?: ProofVerification;
}

export interface LeadReceipt {
  schema: "anvil-lead-receipt/v1";
  goal: string;
  plan: string;
  planHash: string;
  /** False when the plan file changed after tasks were run against it. */
  planUnchanged: boolean;
  head: string;
  generatedAt: string;
  done: number;
  total: number;
  complete: boolean;
  /** Complete, plan unchanged, and no proof that fails verification. */
  ok: boolean;
  tasks: ReceiptTask[];
}

function git(root: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd: root, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout)
    );
  });
}

const sha256 = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

/** Why an attempt did not pass, in a line each. */
export function failureReasons(proof: TaskProof): string[] {
  return [
    ...(proof.drift.length ? [`drift: ${proof.drift.join(", ")}`] : []),
    ...proof.integrity.map((issue) => `integrity: ${issue.kind} ${issue.file}`),
    ...proof.checks
      .filter((check) => !check.passed)
      .map((check) => `check failed: ${check.command} (${check.timedOut ? "timed out" : `exit ${check.exitCode}`})`),
  ];
}

export async function verifyProof(root: string, proof: TaskProof): Promise<ProofVerification> {
  try {
    await git(root, ["cat-file", "-e", `${proof.fromHead}^{commit}`]);
    await git(root, ["cat-file", "-e", `${proof.toHead}^{commit}`]);
  } catch {
    return "missing-commit";
  }
  const diff = await git(root, [
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--binary",
    proof.fromHead,
    proof.toHead,
    "--",
    ".",
    ":(exclude).anvil",
  ]);
  if (sha256(diff) === proof.diffHash) return "matches";
  if (proof.committed !== undefined) return proof.committed ? "mismatch" : "uncommitted";
  // The recorded hash also covered uncommitted and new files; if the commits do not
  // hold every changed file, the work was not committed when it was checked.
  const committed = new Set(
    (await git(root, ["diff", "--name-only", "--no-renames", proof.fromHead, proof.toHead])).split("\n").filter(Boolean)
  );
  return proof.files.every((file) => committed.has(file)) ? "mismatch" : "uncommitted";
}

export async function buildLeadReceipt(root: string, planPath: string): Promise<LeadReceipt> {
  const text = await readFile(path.resolve(root, planPath), "utf8");
  const plan = parseLeadPlan(text);
  const state = await readLeadState(root);
  const tasks: ReceiptTask[] = [];
  for (const task of plan.tasks) {
    const s = state?.tasks[task.id];
    const attempts = s?.attempts ?? [];
    const last = attempts.at(-1);
    const proof = s?.status === "done" ? last : undefined;
    tasks.push({
      id: task.id,
      title: task.title,
      status: s?.status === "done" ? "done" : s ? (last ? "failing" : "running") : "pending",
      attempts: attempts.length,
      failedAttempts: attempts
        .filter((attempt) => !attempt.passed)
        .map((attempt) => ({ checkedAt: attempt.checkedAt, reasons: failureReasons(attempt) })),
      ...(proof ? { proof, verification: await verifyProof(root, proof) } : {}),
    });
  }
  const done = tasks.filter((task) => task.status === "done").length;
  const planHash = sha256(text);
  const planUnchanged = !state || state.planHash === planHash;
  const complete = tasks.length > 0 && done === tasks.length;
  return {
    schema: "anvil-lead-receipt/v1",
    goal: plan.goal,
    plan: planPath,
    planHash,
    planUnchanged,
    head: (await git(root, ["rev-parse", "HEAD"]).catch(() => "")).trim(),
    generatedAt: new Date().toISOString(),
    done,
    total: tasks.length,
    complete,
    ok:
      complete &&
      planUnchanged &&
      tasks.every((task) => task.verification !== "mismatch" && task.verification !== "missing-commit"),
    tasks,
  };
}

const VERIFICATION_TEXT: Record<ProofVerification, string> = {
  matches: "✓ re-hashed from git: matches",
  uncommitted: "not committed when checked, so it cannot be re-hashed from git",
  mismatch: "✗ git diff does not match the recorded proof",
  "missing-commit": "✗ a recorded commit is missing from this repository",
};

const STATUS_TEXT: Record<ReceiptTask["status"], string> = {
  done: "✓ done",
  failing: "✗ failing",
  running: "… running",
  pending: "pending",
};

export function verificationSummary(receipt: LeadReceipt): string {
  const count = (kind: ProofVerification) => receipt.tasks.filter((task) => task.verification === kind).length;
  const parts = [
    count("matches") && `${count("matches")} re-hashed from git and matching`,
    count("uncommitted") && `${count("uncommitted")} not committed when checked`,
    count("mismatch") && `**${count("mismatch")} not matching git**`,
    count("missing-commit") && `**${count("missing-commit")} with missing commits**`,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "no proof yet";
}

/** Markdown table cell: escape backslashes first, then pipes, and keep it on one line. */
const cell = (text: string) => text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export function formatLeadReceipt(receipt: LeadReceipt): string {
  const short = (sha: string) => sha.slice(0, 7);
  const lines = [
    `# ANVIL Lead receipt`,
    "",
    `**Goal:** ${receipt.goal}`,
    "",
    `- Result: **${receipt.done}/${receipt.total} tasks done** · ${verificationSummary(receipt)}`,
    `- Plan: \`${receipt.plan}\` · sha256 \`${receipt.planHash.slice(0, 16)}\`${
      receipt.planUnchanged ? "" : " · **changed after tasks were run**"
    }`,
    `- Repository at \`${short(receipt.head)}\` · generated ${receipt.generatedAt}`,
    "",
    "| Task | Status | Attempts | Commits | Changed files | Checks |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const task of receipt.tasks) {
    const p = task.proof;
    lines.push(
      `| \`${task.id}\` ${cell(task.title)} | ${STATUS_TEXT[task.status]} | ${task.attempts} | ${
        p ? `\`${short(p.fromHead)}\` → \`${short(p.toHead)}\`` : "–"
      } | ${p ? p.files.length : "–"} | ${p ? `${p.checks.filter((c) => c.passed).length}/${p.checks.length} passed` : "–"} |`
    );
  }
  for (const task of receipt.tasks) {
    lines.push("", `## ${task.id}: ${task.title}`, "");
    const p = task.proof;
    if (p) {
      lines.push(
        `- Proof checked ${p.checkedAt}: no drift, no integrity issues, every check passed.`,
        `- Diff sha256 \`${p.diffHash}\` · ${task.verification ? VERIFICATION_TEXT[task.verification] : ""}`,
        `- Files: ${p.files.map((file) => `\`${file}\``).join(", ") || "(none)"}`,
        ...p.checks.map(
          (check) => `- \`${check.command}\` → exit ${check.exitCode} in ${(check.durationMs / 1000).toFixed(1)} s`
        )
      );
    } else lines.push(`- ${STATUS_TEXT[task.status]}: no passing proof yet.`);
    if (task.failedAttempts.length) {
      lines.push(`- Earlier attempts that did not pass (${task.failedAttempts.length}):`);
      for (const attempt of task.failedAttempts)
        lines.push(`  - ${attempt.checkedAt}: ${attempt.reasons.join("; ") || "failed"}`);
    }
  }
  lines.push(
    "",
    "Each proof was recorded by `anvil lead done`: every changed file inside the task's `files:` scope, no deleted, skipped or weakened tests, no special-cased answers, and every `check:` command passing. Re-run `anvil lead receipt --check` to verify it again."
  );
  return lines.join("\n") + "\n";
}
