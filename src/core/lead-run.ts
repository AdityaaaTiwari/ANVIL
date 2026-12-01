import { buildLeadReceipt, failureReasons, type LeadReceipt } from "./lead-receipt.js";
import {
  finishTask,
  loadPlan,
  nextTask,
  readLeadState,
  recordCommit,
  taskPrompt,
  type TaskProof,
} from "./lead-runner.js";
import { agentInvocation, LOOP_AGENTS, run, type LoopAgent } from "./verified-loop.js";

/**
 * `anvil lead run`: drives a whole plan with an agent. For each ready task it
 * starts the task, gives the agent the task prompt, checks the work with
 * `anvil lead done`, and on failure gives the agent the reasons and tries
 * again. A task that passes is committed, so the next one starts from a clean
 * tree. It stops at the first task that cannot pass and ends with the receipt.
 *
 * The agent runs with its own permission system (`agentInvocation`), the same
 * way `anvil loop` runs it.
 */
export interface LeadRunOptions {
  root: string;
  planPath: string;
  agent: LoopAgent;
  agentCommand?: string[];
  agentArgs?: string[];
  maxAttempts?: number;
  agentTimeoutMs?: number;
  checkTimeoutMs?: number;
  /** Commit each passing task (default true). Without it the run stops after one task. */
  commit?: boolean;
  onEvent?: (message: string) => void;
}

export interface LeadRunTaskResult {
  id: string;
  attempts: number;
  passed: boolean;
  commit?: string;
  lastProof?: TaskProof;
}

export interface LeadRunResult {
  status: "complete" | "stopped" | "error";
  reason?: string;
  tasks: LeadRunTaskResult[];
  receipt: LeadReceipt;
}

export function retryPrompt(base: string, proof: TaskProof, attempt: number, maxAttempts: number): string {
  return [
    base,
    "",
    `Attempt ${attempt} of ${maxAttempts}. Your previous attempt did not pass ANVIL Lead's check:`,
    ...failureReasons(proof).map((reason) => `- ${reason}`),
    ...proof.checks
      .filter((check) => !check.passed)
      .map(
        (check) => `\nOutput of \`${check.command}\`:\n${check.outputTail.trim().split("\n").slice(-25).join("\n")}`
      ),
    "",
    "Fix the cause. Do not delete, skip or weaken tests to make a check pass, and undo changes outside the files you may change.",
  ].join("\n");
}

async function commitTask(root: string, id: string, title: string): Promise<string | undefined> {
  const status = await run(
    "git",
    ["status", "--porcelain=v1", "--untracked-files=all", "--", ".", ":(exclude).anvil"],
    {
      cwd: root,
      timeoutMs: 60_000,
    }
  );
  if (status.output.trim()) {
    await run("git", ["add", "-A", "--", ".", ":(exclude).anvil"], { cwd: root, timeoutMs: 60_000 });
    const committed = await run("git", ["commit", "-q", "-m", `lead(${id}): ${title}`], {
      cwd: root,
      timeoutMs: 60_000,
    });
    if (committed.exitCode !== 0) throw new Error(`git commit failed: ${committed.output.trim().slice(-300)}`);
  }
  return (await run("git", ["rev-parse", "HEAD"], { cwd: root, timeoutMs: 60_000 })).output.trim();
}

export async function runLeadPlan(options: LeadRunOptions): Promise<LeadRunResult> {
  const { root, planPath, agent } = options;
  if (!LOOP_AGENTS.includes(agent)) throw new Error(`Unknown agent "${agent}". Use ${LOOP_AGENTS.join(", ")}.`);
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const emit = options.onEvent ?? (() => undefined);
  const results: LeadRunTaskResult[] = [];
  let status: LeadRunResult["status"] = "complete";
  let reason: string | undefined;

  for (;;) {
    const next = await nextTask(root, planPath);
    if (!next.task) break;
    const task = next.task;
    const { plan } = await loadPlan(root, planPath);
    const base = taskPrompt(plan, task, planPath, { runner: true });
    const result: LeadRunTaskResult = { id: task.id, attempts: 0, passed: false };
    results.push(result);
    for (let attempt = 1; attempt <= maxAttempts && !result.passed; attempt++) {
      result.attempts = attempt;
      const prompt = result.lastProof ? retryPrompt(base, result.lastProof, attempt, maxAttempts) : base;
      const call = agentInvocation(agent, prompt, options.agentArgs, options.agentCommand);
      emit(`${task.id}: attempt ${attempt}/${maxAttempts}, running ${call.command}`);
      const ran = await run(call.command, call.args, {
        cwd: root,
        timeoutMs: options.agentTimeoutMs ?? 30 * 60_000,
        ...(call.input !== undefined ? { input: call.input } : {}),
        env: { ANVIL_LEAD_TASK: task.id, ANVIL_LEAD_ATTEMPT: String(attempt), ANVIL_LEAD_PROMPT: prompt },
      });
      if (!ran.timedOut && /\bspawn \S+ ENOENT\b/.test(ran.output)) {
        status = "error";
        reason = `Could not start \`${call.command}\`. Is it installed and on PATH?`;
        break;
      }
      // The agent may have run `anvil lead done` itself; use that proof if it passed.
      const state = await readLeadState(root);
      const finished =
        state?.tasks[task.id]?.status === "done"
          ? state.tasks[task.id]?.attempts.at(-1)
          : (await finishTask(root, planPath, task.id, options)).proof;
      result.lastProof = finished;
      result.passed = Boolean(finished?.passed);
      emit(
        `${task.id}: ${result.passed ? "passed" : `did not pass (${finished ? failureReasons(finished).join("; ") : "no proof"})`}`
      );
    }
    if (status === "error") break;
    if (!result.passed) {
      status = "stopped";
      reason = `Task "${task.id}" did not pass after ${result.attempts} attempt(s).`;
      break;
    }
    if (options.commit === false) {
      const { plan: current } = await loadPlan(root, planPath);
      const state = await readLeadState(root);
      const remaining = current.tasks.some((t) => state?.tasks[t.id]?.status !== "done");
      if (remaining) {
        status = "stopped";
        reason = "Stopped after one task because --no-commit leaves its changes in the working tree.";
      }
      break;
    }
    const commit = await commitTask(root, task.id, task.title);
    if (commit) {
      result.commit = commit;
      await recordCommit(root, task.id, commit);
    }
    emit(`${task.id}: committed ${commit?.slice(0, 7) ?? ""}`);
  }
  return { status, ...(reason ? { reason } : {}), tasks: results, receipt: await buildLeadReceipt(root, planPath) };
}
