import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkLeadPlan, parseLeadPlan, type LeadPlan, type LeadTask } from "./lead-plan.js";
import {
  checkFilePaths,
  checkIntegrity,
  fileHash,
  runChecks,
  scriptsOf,
  type CheckResult,
  type IntegrityIssue,
} from "./verified-loop.js";

/**
 * ANVIL Lead task runner. `nextTask` hands one task at a time to the agent and
 * records where it started; `finishTask` checks the work against the plan:
 * drift outside the task's `files:` scope, the integrity checks (deleted or
 * weakened tests, special-cased answers, …) and the task's own `check:`
 * commands. A task is done only when all three pass, and the proof is kept.
 */
export const LEAD_STATE_PATH = ".anvil/lead/state.json";

export interface TaskProof {
  /** Commit the task started from and the commit it was checked at. */
  fromHead: string;
  toHead: string;
  /** sha256 of the task's diff (tracked changes since `fromHead` plus new files). */
  diffHash: string;
  /** True when all of the work was committed at `toHead` when it was checked (re-hashable from git). */
  committed?: boolean;
  files: string[];
  drift: string[];
  integrity: IntegrityIssue[];
  checks: CheckResult[];
  passed: boolean;
  checkedAt: string;
}

export interface LeadTaskState {
  status: "running" | "done";
  startedAt: string;
  startHead: string;
  packageScripts: string;
  checkFiles: Record<string, string | null>;
  attempts: TaskProof[];
}

export interface LeadState {
  version: 1;
  plan: string;
  planHash: string;
  goal: string;
  current?: string;
  tasks: Record<string, LeadTaskState>;
}

export class LeadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LeadError";
  }
}

function git(root: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const options = { cwd: root, maxBuffer: 64 * 1024 * 1024, ...(env ? { env: { ...process.env, ...env } } : {}) };
    execFile("git", args, options, (error, stdout, stderr) =>
      error
        ? reject(new LeadError(`git ${args[0]} failed: ${String(stderr || error.message).trim()}`))
        : resolve(stdout)
    );
  });
}

const sha256 = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");

export async function loadPlan(root: string, planPath: string): Promise<{ plan: LeadPlan; hash: string }> {
  const text = await readFile(path.resolve(root, planPath), "utf8").catch(() => {
    throw new LeadError(`No plan at ${planPath}. Create one with: anvil lead init`);
  });
  const plan = parseLeadPlan(text);
  const report = checkLeadPlan(plan, root);
  if (!report.ok)
    throw new LeadError(`The plan has ${report.errors} error(s). Fix them first: anvil lead check ${planPath}`);
  return { plan, hash: sha256(text) };
}

export async function readLeadState(root: string): Promise<LeadState | undefined> {
  try {
    return JSON.parse(await readFile(path.join(root, LEAD_STATE_PATH), "utf8")) as LeadState;
  } catch {
    return undefined;
  }
}

async function saveLeadState(root: string, state: LeadState): Promise<void> {
  const file = path.join(root, LEAD_STATE_PATH);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

/** True when `file` is inside one of the task's scopes: an exact file, a folder, or a glob. */
export function inScope(file: string, scopes: readonly string[]): boolean {
  const normalized = file.replace(/\\/g, "/");
  return scopes.some((raw) => {
    const scope = raw.replace(/\\/g, "/").replace(/^\.\//, "");
    if (/[*?]/.test(scope)) {
      const pattern = scope
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\*\*\/?/g, "\u0000")
        .replace(/\*/g, "[^/]*")
        .replace(/\?/g, "[^/]")
        .replace(/\u0000/g, ".*");
      return new RegExp(`^${pattern}$`).test(normalized);
    }
    const folder = scope.endsWith("/") ? scope : `${scope}/`;
    return normalized === scope || normalized.startsWith(folder);
  });
}

function readyTasks(plan: LeadPlan, state: LeadState | undefined): LeadTask[] {
  const done = new Set(
    Object.entries(state?.tasks ?? {})
      .filter(([, task]) => task.status === "done")
      .map(([id]) => id)
  );
  const order = checkLeadPlan(plan).order;
  return order
    .map((id) => plan.tasks.find((task) => task.id === id))
    .filter((task): task is LeadTask => Boolean(task) && !done.has(task!.id))
    .filter((task) => task.after.every((dependency) => done.has(dependency)));
}

export function taskPrompt(
  plan: LeadPlan,
  task: LeadTask,
  planPath: string,
  options: { runner?: boolean } = {}
): string {
  return [
    `ANVIL Lead · task "${task.id}": ${task.title}`,
    `Goal of the plan: ${plan.goal}`,
    "",
    task.notes || "(no extra instructions)",
    "",
    `Change only these files: ${task.files.join(", ")}`,
    `The task is done when these pass: ${task.checks.map((check) => `\`${check}\``).join(", ")}`,
    "Do not delete, skip or weaken tests, and do not change test, lint or CI config unless it is in scope.",
    options.runner
      ? "When you are finished, stop. ANVIL Lead checks your work and runs the checks itself."
      : `When finished, run: anvil lead done ${task.id}${planPath === ".anvil/plan.md" ? "" : ` --plan ${planPath}`}`,
  ].join("\n");
}

export interface NextResult {
  task?: LeadTask;
  prompt?: string;
  resumed: boolean;
  remaining: number;
}

/** Starts the next ready task (or returns the one already running). Needs a clean working tree. */
export async function nextTask(root: string, planPath: string): Promise<NextResult> {
  const { plan, hash } = await loadPlan(root, planPath);
  let state = await readLeadState(root);
  if (state && state.plan !== planPath) state = undefined;
  if (state?.current) {
    const running = plan.tasks.find((task) => task.id === state!.current);
    if (running)
      return {
        task: running,
        prompt: taskPrompt(plan, running, planPath),
        resumed: true,
        remaining: readyTasks(plan, state).length,
      };
  }
  const ready = readyTasks(plan, state);
  const task = ready[0];
  const allDone = plan.tasks.every((t) => state?.tasks[t.id]?.status === "done");
  if (!task) {
    if (allDone) return { resumed: false, remaining: 0 };
    throw new LeadError("No task is ready: every remaining task waits for one that is not done.");
  }
  const dirty = (await git(root, ["status", "--porcelain=v1", "--untracked-files=all"]))
    .split("\n")
    .filter((line) => line.trim() && !line.slice(3).startsWith(".anvil/"));
  if (dirty.length)
    throw new LeadError(
      `Commit or stash your changes before starting "${task.id}", so its work can be told apart (${dirty.length} file(s) changed).`
    );
  const startHead = (await git(root, ["rev-parse", "HEAD"])).trim();
  const checkFiles: Record<string, string | null> = {};
  for (const file of checkFilePaths(task.checks)) checkFiles[file] = (await fileHash(root, file)) ?? null;
  state = state ?? { version: 1, plan: planPath, planHash: hash, goal: plan.goal, tasks: {} };
  state.planHash = hash;
  state.current = task.id;
  state.tasks[task.id] = {
    status: "running",
    startedAt: new Date().toISOString(),
    startHead,
    packageScripts: scriptsOf(await readFile(path.join(root, "package.json"), "utf8").catch(() => undefined)),
    checkFiles,
    attempts: state.tasks[task.id]?.attempts ?? [],
  };
  await saveLeadState(root, state);
  return { task, prompt: taskPrompt(plan, task, planPath), resumed: false, remaining: ready.length - 1 };
}

/** Kinds of integrity issue a plan can allow by naming the file in the task's scope. */
const DECLARED_OK = new Set<IntegrityIssue["kind"]>([
  "quality-config",
  "ci-workflow",
  "snapshot",
  "package-scripts",
  "check-file",
]);

export async function finishTask(
  root: string,
  planPath: string,
  id?: string,
  options: { checkTimeoutMs?: number } = {}
): Promise<{ task: LeadTask; proof: TaskProof; next?: LeadTask }> {
  const { plan, hash } = await loadPlan(root, planPath);
  const state = await readLeadState(root);
  const taskId = id ?? state?.current;
  const task = plan.tasks.find((t) => t.id === taskId);
  const taskState = taskId ? state?.tasks[taskId] : undefined;
  if (!state || !task || !taskState || taskState.status !== "running")
    throw new LeadError(
      taskId ? `Task "${taskId}" was not started. Run: anvil lead next` : "No task is running. Run: anvil lead next"
    );

  const head = taskState.startHead;
  const toHead = (await git(root, ["rev-parse", "HEAD"])).trim();
  const names = (await git(root, ["diff", "--name-only", "-z", "--no-renames", head])).split("\0").filter(Boolean);
  const untracked = (await git(root, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
  const files = [...new Set([...names, ...untracked])].filter((file) => !file.startsWith(".anvil/")).sort();
  const drift = files.filter((file) => !inScope(file, task.files));

  const integrity = (
    await checkIntegrity(root, {
      head,
      packageScripts: taskState.packageScripts,
      checkFiles: new Map(Object.entries(taskState.checkFiles).map(([f, h]) => [f, h ?? undefined])),
      sinceHead: true,
    })
  ).issues.filter((issue) => !(DECLARED_OK.has(issue.kind) && task.files.includes(issue.file)));

  const checks = await runChecks(root, task.checks, options.checkTimeoutMs ?? 10 * 60_000);

  const diffText = await taskDiff(root, head, await worktreeTree(root));

  const dirty = (await git(root, ["status", "--porcelain=v1", "--untracked-files=all"]))
    .split("\n")
    .some((line) => line.trim() && !line.slice(3).startsWith(".anvil/"));
  const proof: TaskProof = {
    fromHead: head,
    toHead,
    diffHash: sha256(diffText),
    committed: !dirty,
    files,
    drift,
    integrity,
    checks,
    passed:
      drift.length === 0 && !integrity.some((i) => i.severity !== "medium") && checks.every((check) => check.passed),
    checkedAt: new Date().toISOString(),
  };
  taskState.attempts.push(proof);
  if (proof.passed) {
    taskState.status = "done";
    delete state.current;
  }
  if (state.planHash !== hash) state.planHash = hash;
  await saveLeadState(root, state);
  const next = proof.passed ? readyTasks(plan, state)[0] : undefined;
  return { task, proof, ...(next ? { next } : {}) };
}

/**
 * A git tree of the working tree as it is now (tracked and new files, minus
 * ignored ones), built in a temporary index so the user's index is not touched.
 * Its diff from the start commit is exactly what committing the work would record.
 */
async function worktreeTree(root: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "anvil-lead-index-"));
  const env = { GIT_INDEX_FILE: path.join(dir, "index") };
  try {
    // Start from a copy of the real index so git only re-reads files that changed.
    const index = path.resolve(root, (await git(root, ["rev-parse", "--git-path", "index"])).trim());
    await copyFile(index, env.GIT_INDEX_FILE).catch(() => undefined);
    await git(root, ["add", "-A", "--", "."], env);
    return (await git(root, ["write-tree"], env)).trim();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The task's diff from `from` to a commit or tree, without ANVIL's own files. */
export function taskDiff(root: string, from: string, to: string): Promise<string> {
  return git(root, ["diff", "--no-color", "--no-ext-diff", "--binary", from, to, "--", ".", ":(exclude).anvil"]);
}

/**
 * After a passing task's work is committed (by `anvil lead run`), point its proof
 * at that commit, but only when the commit's diff hashes to the recorded diff
 * hash, so the receipt can re-check it from git. Returns whether it was recorded.
 */
export async function recordCommit(root: string, id: string, commit: string): Promise<boolean> {
  const state = await readLeadState(root);
  const proof = state?.tasks[id]?.attempts.at(-1);
  if (!state || !proof?.passed || proof.committed) return false;
  if (sha256(await taskDiff(root, proof.fromHead, commit)) !== proof.diffHash) return false;
  proof.toHead = commit;
  proof.committed = true;
  await saveLeadState(root, state);
  return true;
}

export function formatProof(task: LeadTask, proof: TaskProof): string {
  const lines = [
    `ANVIL Lead · task "${task.id}": ${proof.passed ? "done ✓" : "not done ✗"}`,
    `  Changed  ${proof.files.length} file(s) · ${proof.fromHead.slice(0, 7)} → ${proof.toHead.slice(0, 7)} · diff ${proof.diffHash.slice(0, 12)}`,
  ];
  lines.push(
    proof.drift.length
      ? `  ✗ Drift: outside this task's files: ${proof.drift.join(", ")}`
      : "  ✓ No drift: every change is inside the task's files"
  );
  lines.push(
    proof.integrity.length
      ? `  ✗ Integrity: ${proof.integrity.map((issue) => `${issue.kind} ${issue.file} (${issue.detail})`).join("; ")}`
      : "  ✓ Integrity: no deleted, skipped or weakened tests and no special-cased answers"
  );
  for (const check of proof.checks)
    lines.push(
      `  ${check.passed ? "✓" : "✗"} ${check.command} → ${check.timedOut ? "timed out" : `exit ${check.exitCode}`}${
        check.passed ? "" : `\n      ${check.outputTail.trim().split("\n").slice(-5).join("\n      ")}`
      }`
    );
  return lines.join("\n") + "\n";
}

export function formatLeadStatus(plan: LeadPlan, state: LeadState | undefined): string {
  const lines = [`ANVIL Lead · ${plan.goal}`];
  for (const task of plan.tasks) {
    const s = state?.tasks[task.id];
    const last = s?.attempts.at(-1);
    const mark = s?.status === "done" ? "✓ done   " : s ? (last ? "✗ failing" : "… running") : "  pending";
    lines.push(`  ${mark} ${task.id}: ${task.title}${s?.attempts.length ? ` (${s.attempts.length} attempt(s))` : ""}`);
  }
  return lines.join("\n") + "\n";
}
