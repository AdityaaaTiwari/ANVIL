import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_PLAN_PATH, PLAN_TEMPLATE, checkLeadPlan, formatPlanCheck, parseLeadPlan } from "../core/lead-plan.js";
import { buildLeadReceipt, formatLeadReceipt, verificationSummary } from "../core/lead-receipt.js";
import { finishTask, formatLeadStatus, formatProof, loadPlan, nextTask, readLeadState } from "../core/lead-runner.js";

const USAGE = `Usage: anvil lead <init|check|next|done|status|receipt> [options]

  init [plan.md]         Write a plan template (default ${DEFAULT_PLAN_PATH})
  check [plan.md]        Check a plan before work starts: every task needs a files: scope
                         (for drift detection) and a check: command (for proof). Exit 1 on errors.
  next                   Start the next ready task and print it as a prompt for your agent
                         (needs a clean working tree, so the task's work can be told apart)
  done [task]            Check the running task: no drift outside its files:, no deleted or
                         weakened tests, and every check: passes. Records the proof. Exit 1 if not done.
  status                 Show every task and its state
  receipt                Report the plan with each task's proof (Markdown; --json for JSON,
                         --out <file> to write it). --check exits 1 unless every task is done,
                         the plan is unchanged and every committed proof re-hashes from git.

Options: --plan <file> (default ${DEFAULT_PLAN_PATH}), --json, --out <file>, --check
`;

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

export async function runLead(_command: string, rest: string[]): Promise<void> {
  const [action, ...args] = rest;
  const json = args.includes("--json");
  const planOption = option(args, "--plan");
  const positional = args.filter(
    (arg, i) => !arg.startsWith("--") && args[i - 1] !== "--plan" && args[i - 1] !== "--out"
  );
  const root = process.cwd();
  try {
    if (action === "init" || action === "check") {
      const file = path.resolve(positional[0] ?? planOption ?? DEFAULT_PLAN_PATH);
      const shown = path.relative(root, file) || file;
      if (action === "init") {
        if (existsSync(file)) throw new Error(`${shown} already exists; not overwriting it.`);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, PLAN_TEMPLATE, "utf8");
        process.stdout.write(`Wrote ${shown}. Edit it, then run: anvil lead check ${shown}\n`);
        return;
      }
      const text = await readFile(file, "utf8").catch(() => {
        throw new Error(`No plan at ${shown}. Create one with: anvil lead init`);
      });
      const report = checkLeadPlan(parseLeadPlan(text), root);
      process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : formatPlanCheck(report, shown));
      if (!report.ok) process.exitCode = 1;
      return;
    }
    const planPath = planOption ?? DEFAULT_PLAN_PATH;
    if (action === "next") {
      const result = await nextTask(root, planPath);
      if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      else if (!result.task) process.stdout.write("ANVIL Lead: every task in the plan is done.\n");
      else process.stdout.write(`${result.resumed ? "(already running)\n" : ""}${result.prompt}\n`);
      return;
    }
    if (action === "done") {
      const result = await finishTask(root, planPath, positional[0]);
      if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      else {
        process.stdout.write(formatProof(result.task, result.proof));
        process.stdout.write(
          result.proof.passed
            ? result.next
              ? `\nNext: anvil lead next  (${result.next.id}: ${result.next.title})\n`
              : "\n"
            : "\nFix the items marked ✗, then run anvil lead done again.\n"
        );
      }
      if (!result.proof.passed) process.exitCode = 1;
      return;
    }
    if (action === "status") {
      const { plan } = await loadPlan(root, planPath);
      const state = await readLeadState(root);
      process.stdout.write(json ? `${JSON.stringify(state ?? {}, null, 2)}\n` : formatLeadStatus(plan, state));
      return;
    }
    if (action === "receipt") {
      const receipt = await buildLeadReceipt(root, planPath);
      const body = json ? `${JSON.stringify(receipt, null, 2)}\n` : formatLeadReceipt(receipt);
      const out = option(args, "--out");
      if (out) {
        await mkdir(path.dirname(path.resolve(out)), { recursive: true });
        await writeFile(path.resolve(out), body, "utf8");
        process.stdout.write(
          `Wrote ${out}: ${receipt.done}/${receipt.total} tasks done, ${verificationSummary(receipt).replace(/\*\*/g, "")}.\n`
        );
      } else process.stdout.write(body);
      if (args.includes("--check") && !receipt.ok) process.exitCode = 1;
      return;
    }
    process.stdout.write(USAGE);
    if (action && action !== "help" && action !== "--help") process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`ANVIL Lead: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
