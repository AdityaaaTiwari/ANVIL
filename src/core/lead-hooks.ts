import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseLeadPlan, type LeadTask } from "./lead-plan.js";
import { inScope, readLeadState, taskPrompt, type TaskProof } from "./lead-runner.js";
import { failureReasons } from "./lead-receipt.js";

/**
 * Glue between ANVIL Lead and the agent hooks (`anvil hook …`). Everything
 * here is a no-op unless `anvil lead next` started a task in this repository,
 * so projects that do not use Lead see no change.
 */
export interface RunningLeadTask {
  task: LeadTask;
  prompt: string;
  planPath: string;
  lastAttempt?: TaskProof;
}

export async function runningLeadTask(root: string): Promise<RunningLeadTask | undefined> {
  const state = await readLeadState(root);
  const id = state?.current;
  if (!state || !id || state.tasks[id]?.status !== "running") return undefined;
  const text = await readFile(path.resolve(root, state.plan), "utf8").catch(() => undefined);
  if (text === undefined) return undefined;
  const plan = parseLeadPlan(text);
  const task = plan.tasks.find((t) => t.id === id);
  if (!task) return undefined;
  const lastAttempt = state.tasks[id]?.attempts.at(-1);
  return {
    task,
    prompt: taskPrompt(plan, task, state.plan),
    planPath: state.plan,
    ...(lastAttempt ? { lastAttempt } : {}),
  };
}

/** Full task context for the start of a session (or after a compaction). */
export function leadSessionContext(running: RunningLeadTask): string {
  const lines = [`An ANVIL Lead task is in progress in this repository.`, "", running.prompt];
  if (running.lastAttempt && !running.lastAttempt.passed)
    lines.push("", `The last \`anvil lead done\` did not pass: ${failureReasons(running.lastAttempt).join("; ")}`);
  return lines.join("\n");
}

/** One line to keep the task in view on every prompt. */
export function leadPromptReminder(running: RunningLeadTask): string {
  return `ANVIL Lead task "${running.task.id}" is running: change only ${running.task.files.join(", ")}; finish with \`anvil lead done ${running.task.id}\`.`;
}

/** A reason to ask before editing `relativeFile`, or undefined when it is inside the running task's scope. */
export function leadScopeReason(running: RunningLeadTask, relativeFile: string): string | undefined {
  if (relativeFile.startsWith(".anvil/") || inScope(relativeFile, running.task.files)) return undefined;
  return `ANVIL Lead: \`${relativeFile}\` is outside the running task "${running.task.id}" (files: ${running.task.files.join(", ")}). \`anvil lead done\` will report it as drift. Confirm only if the plan should change.`;
}

/** A reason to keep the agent working, or undefined when the running task has passed or nothing is running. */
export function leadStopReason(running: RunningLeadTask): string | undefined {
  if (running.lastAttempt?.passed) return undefined;
  const why =
    running.lastAttempt && !running.lastAttempt.passed
      ? `The last check did not pass: ${failureReasons(running.lastAttempt).join("; ")}.`
      : "It has not been checked yet.";
  return `ANVIL Lead task "${running.task.id}" (${running.task.title}) is not done. ${why} Run \`anvil lead done ${running.task.id}\` and fix what it reports before finishing, or tell the user why the task cannot be finished.`;
}
