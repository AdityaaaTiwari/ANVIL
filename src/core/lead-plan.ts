import { existsSync } from "node:fs";
import path from "node:path";
import { evaluateCommand } from "./harness-hooks.js";

/**
 * ANVIL Lead plans: a Markdown file an agent or a person writes before work
 * starts. Every task names the files it may change (so drift can be detected)
 * and the commands that prove it is done (so the receipt has evidence).
 *
 *   # Goal: Add rate limiting to the API
 *
 *   ## limiter: Token bucket limiter
 *   - files: src/limiter.ts, tests/limiter.test.ts
 *   - check: npm test -- limiter
 *   - after: config
 *
 *   Free text: what to build and why.
 */
export interface LeadTask {
  id: string;
  title: string;
  files: string[];
  checks: string[];
  after: string[];
  notes: string;
  line: number;
}

export interface LeadPlan {
  goal: string;
  tasks: LeadTask[];
}

export interface PlanIssue {
  severity: "error" | "warning";
  task?: string;
  code: string;
  message: string;
}

export interface PlanCheckReport {
  goal: string;
  tasks: number;
  ok: boolean;
  errors: number;
  warnings: number;
  issues: PlanIssue[];
  /** Task ids in an order that respects `after`, when the graph has no cycle. */
  order: string[];
}

export const DEFAULT_PLAN_PATH = ".anvil/plan.md";

const TASK_HEADING = /^##\s+([A-Za-z0-9][\w.-]*)\s*:\s*(.+?)\s*$/;
const FIELD = /^\s*[-*]\s*(files?|checks?|after|depends(?:\s+on)?)\s*:\s*(.*)$/i;
const TEST_RUNNER =
  /\b(?:test|tests|pytest|vitest|jest|mocha|ava|tap|go\s+test|cargo\s+(?:test|nextest)|rspec|phpunit|ctest|tox|nox|unittest|playwright|cypress)\b/i;
const TOO_BROAD = /^(?:\*|\*\*|\*\*\/\*|\.|\.\/|\/)$/;

function list(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim().replace(/^`(.*)`$/, "$1"))
    .filter(Boolean);
}

export function parseLeadPlan(text: string): LeadPlan {
  const lines = text.split(/\r?\n/);
  let goal = "";
  const tasks: LeadTask[] = [];
  let current: LeadTask | undefined;
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*(`{3,}|~{3,})/.test(line)) inFence = !inFence;
    if (inFence) {
      if (current) current.notes += `${line}\n`;
      continue;
    }
    const heading = /^#\s+(?:Goal\s*:\s*)?(.+?)\s*$/i.exec(line);
    if (heading && !goal && !current) {
      goal = heading[1] ?? "";
      continue;
    }
    const task = TASK_HEADING.exec(line);
    if (task) {
      current = { id: task[1] ?? "", title: task[2] ?? "", files: [], checks: [], after: [], notes: "", line: i + 1 };
      tasks.push(current);
      continue;
    }
    if (/^##\s/.test(line)) {
      // A level-2 heading without "id: title" is not a task; keep it as text of nothing.
      current = undefined;
      continue;
    }
    if (!current) continue;
    const field = FIELD.exec(line);
    if (field) {
      const key = (field[1] ?? "").toLowerCase();
      const value = (field[2] ?? "").trim();
      if (key.startsWith("file")) current.files.push(...list(value));
      else if (key.startsWith("check")) {
        const command = value.replace(/^`(.*)`$/, "$1").trim();
        if (command) current.checks.push(command);
      } else current.after.push(...list(value));
      continue;
    }
    current.notes += `${line}\n`;
  }
  for (const task of tasks) task.notes = task.notes.trim();
  return { goal: goal.trim(), tasks };
}

function isTestPath(file: string): boolean {
  return /(?:^|\/)(?:tests?|__tests__|spec)\/|\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|\/)test_[^/]*\.py$|_test\.(?:py|go)$/.test(
    file
  );
}

function overlaps(a: string, b: string): boolean {
  const glob = (pattern: string) =>
    new RegExp(
      "^" +
        pattern
          .replace(/[.+^${}()|[\]\\]/g, "\\$&")
          .replace(/\*\*\/?/g, "\u0000")
          .replace(/\*/g, "[^/]*")
          .replace(/\?/g, "[^/]")
          .replace(/\u0000/g, ".*") +
        "$"
    );
  if (a === b) return true;
  if (a.endsWith("/") && b.startsWith(a)) return true;
  if (b.endsWith("/") && a.startsWith(b)) return true;
  return glob(a).test(b) || glob(b).test(a);
}

/**
 * Checks a plan before any work starts. Errors make the plan unusable for Lead
 * (no scope means no drift detection, no check means no proof); warnings are
 * risks a reviewer should look at.
 */
export function checkLeadPlan(
  plan: LeadPlan,
  root = ".",
  options: { suggestedCheck?: string | undefined } = {}
): PlanCheckReport {
  const issues: PlanIssue[] = [];
  const add = (severity: PlanIssue["severity"], code: string, message: string, task?: string) =>
    issues.push({ severity, code, message, ...(task ? { task } : {}) });

  if (!plan.goal) add("error", "no-goal", 'The plan has no goal: start it with "# Goal: …".');
  if (plan.tasks.length === 0) add("error", "no-tasks", 'The plan has no tasks: add "## id: title" sections.');

  const ids = new Map<string, LeadTask>();
  for (const task of plan.tasks) {
    if (ids.has(task.id)) add("error", "duplicate-id", `Task id "${task.id}" is used more than once.`, task.id);
    ids.set(task.id, task);
  }

  for (const task of plan.tasks) {
    if (task.files.length === 0)
      add("error", "no-scope", "No `files:` scope, so drift from the plan cannot be detected.", task.id);
    for (const file of task.files) {
      if (TOO_BROAD.test(file) || file.startsWith("..") || path.isAbsolute(file))
        add(
          "error",
          "broad-scope",
          `Scope "${file}" is the whole repo or outside it; name the files or folders.`,
          task.id
        );
    }
    if (task.checks.length === 0)
      add(
        "error",
        "no-check",
        options.suggestedCheck
          ? `No \`check:\` command, so there is nothing to prove the task is done. Suggested check: \`${options.suggestedCheck}\`.`
          : "No `check:` command, so there is nothing to prove the task is done.",
        task.id
      );
    else if (!task.checks.some((check) => TEST_RUNNER.test(check)))
      add("warning", "no-test-check", "No check runs tests; lint or build alone proves little.", task.id);
    for (const check of task.checks) {
      const verdict = evaluateCommand(check);
      if (verdict.decision === "deny")
        add("error", "check-blocked", `Guard blocks the check \`${check}\`: ${verdict.reason}`, task.id);
      else if (verdict.decision === "ask")
        add("warning", "check-risky", `Guard would ask before \`${check}\`: ${verdict.reason}`, task.id);
    }
    const sources = task.files.filter((file) => !isTestPath(file));
    if (task.files.length > 0 && sources.length === 0)
      add(
        "warning",
        "tests-only",
        "Only test files are in scope: a task that may change tests but no code can make them pass by weakening them.",
        task.id
      );
    for (const file of task.files) {
      if (/[*?]/.test(file) || file.endsWith("/")) continue;
      const parent = path.dirname(path.join(root, file));
      if (!existsSync(path.join(root, file)) && !existsSync(parent))
        add("warning", "unknown-path", `"${file}" does not exist and neither does its folder.`, task.id);
    }
    for (const dependency of task.after) {
      if (dependency === task.id) add("error", "self-dependency", "The task waits for itself.", task.id);
      else if (!ids.has(dependency))
        add("error", "unknown-dependency", `\`after: ${dependency}\` names no task in this plan.`, task.id);
    }
  }

  // Order the tasks (Kahn), reporting a cycle if one exists.
  const order: string[] = [];
  const waiting = new Map(
    plan.tasks.map((task) => [task.id, new Set(task.after.filter((d) => ids.has(d) && d !== task.id))])
  );
  while (waiting.size) {
    const ready = [...waiting].filter(([, deps]) => deps.size === 0).map(([id]) => id);
    if (ready.length === 0) {
      add("error", "cycle", `Tasks wait for each other in a cycle: ${[...waiting.keys()].join(", ")}.`);
      break;
    }
    for (const id of ready) {
      order.push(id);
      waiting.delete(id);
      for (const deps of waiting.values()) deps.delete(id);
    }
  }

  // Tasks that could run at the same time should not change the same files.
  const before = (a: string, b: string, seen = new Set<string>()): boolean => {
    if (seen.has(b)) return false;
    seen.add(b);
    return (ids.get(b)?.after ?? []).some((d) => d === a || before(a, d, seen));
  };
  for (let i = 0; i < plan.tasks.length; i++) {
    for (let j = i + 1; j < plan.tasks.length; j++) {
      const a = plan.tasks[i];
      const b = plan.tasks[j];
      if (!a || !b || before(a.id, b.id) || before(b.id, a.id)) continue;
      const shared = a.files.find((fa) => b.files.some((fb) => overlaps(fa, fb)));
      if (shared)
        add(
          "warning",
          "parallel-overlap",
          `Shares "${shared}" with "${b.id}" but neither waits for the other; order them with \`after:\`.`,
          a.id
        );
    }
  }

  const errors = issues.filter((issue) => issue.severity === "error").length;
  return {
    goal: plan.goal,
    tasks: plan.tasks.length,
    ok: errors === 0,
    errors,
    warnings: issues.length - errors,
    issues,
    order,
  };
}

export function formatPlanCheck(report: PlanCheckReport, file: string): string {
  const lines = [
    `ANVIL Lead · plan check · ${file}`,
    `  Goal   ${report.goal || "(none)"}`,
    `  Tasks  ${report.tasks}${report.order.length ? ` · order: ${report.order.join(" → ")}` : ""}`,
    "",
  ];
  if (report.issues.length === 0) lines.push("  No issues: every task has a scope and a check.");
  for (const issue of report.issues)
    lines.push(`  ${issue.severity === "error" ? "✗" : "!"} ${issue.task ? `[${issue.task}] ` : ""}${issue.message}`);
  lines.push(
    "",
    report.ok
      ? `  Plan OK (${report.warnings} warning${report.warnings === 1 ? "" : "s"}).`
      : `  Plan not ready: ${report.errors} error${report.errors === 1 ? "" : "s"}, ${report.warnings} warning${report.warnings === 1 ? "" : "s"}.`
  );
  return lines.join("\n") + "\n";
}

export function buildPlanTemplate(suggestedCheck = "npm test"): string {
  const firstCheck = suggestedCheck === "npm test" ? "npm test -- example" : suggestedCheck;
  return `# Goal: Describe the outcome in one line

## first-task: Short title of the first step
- files: src/example.ts, tests/example.test.ts
- check: ${firstCheck}

What to build, constraints, and what "done" means.

## second-task: Short title of the next step
- files: docs/example.md
- check: ${suggestedCheck}
- after: first-task

Notes for this step.
`;
}

export const PLAN_TEMPLATE = buildPlanTemplate();
