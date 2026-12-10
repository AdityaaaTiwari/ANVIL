import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  DEFAULT_PLAN_PATH,
  buildPlanTemplate,
  checkLeadPlan,
  formatPlanCheck,
  parseLeadPlan,
} from "../core/lead-plan.js";
import { detectTestCommands } from "../core/test-command.js";
import { runLeadPlan } from "../core/lead-run.js";
import type { LoopAgent } from "../core/verified-loop.js";
import { buildLeadReceipt, formatLeadReceipt, verificationSummary } from "../core/lead-receipt.js";
import { finishTask, formatLeadStatus, formatProof, loadPlan, nextTask, readLeadState } from "../core/lead-runner.js";

const USAGE = `Usage: anvil lead <init|check|next|done|status|receipt|run> [options]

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

  run --agent <name>     Drive the whole plan with an agent (claude, codex, gemini, opencode, or
                         command with --agent-cmd "program args"): each task is started, given to
                         the agent, checked like \`done\`, retried with the reasons it failed
                         (--max-attempts, default 3) and committed when it passes. Stops at the
                         first task that cannot pass and prints the receipt. Exit 1 unless complete.
                         --agent-timeout <minutes> (default 30), --no-commit (stop after one task)

Options: --plan <file> (default ${DEFAULT_PLAN_PATH}), --json, --out <file>, --check
`;

const VALUE_OPTIONS = new Set(["--plan", "--out", "--agent", "--agent-cmd", "--max-attempts", "--agent-timeout"]);

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

export async function runLead(_command: string, rest: string[]): Promise<void> {
  const [action, ...args] = rest;
  const json = args.includes("--json");
  const planOption = option(args, "--plan");
  const positional = args.filter((arg, i) => !arg.startsWith("--") && !VALUE_OPTIONS.has(args[i - 1] ?? ""));
  const root = process.cwd();
  try {
    if (action === "init" || action === "check") {
      const file = path.resolve(positional[0] ?? planOption ?? DEFAULT_PLAN_PATH);
      const shown = path.relative(root, file) || file;
      if (action === "init") {
        if (existsSync(file)) throw new Error(`${shown} already exists; not overwriting it.`);
        const detected = await detectTestCommands(root);
        const suggested = detected[0]?.command.join(" ");
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, buildPlanTemplate(suggested), "utf8");
        process.stdout.write(`Wrote ${shown}. Edit it, then run: anvil lead check ${shown}\n`);
        return;
      }
      const text = await readFile(file, "utf8").catch(() => {
        throw new Error(`No plan at ${shown}. Create one with: anvil lead init`);
      });
      const detected = await detectTestCommands(root);
      const suggestedCheck = detected[0] ? `${detected[0].command.join(" ")} (from ${detected[0].source})` : undefined;
      const report = checkLeadPlan(parseLeadPlan(text), root, { suggestedCheck });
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
    if (action === "run") {
      const agent = (option(args, "--agent") ?? "claude") as LoopAgent;
      const agentCmd = option(args, "--agent-cmd");
      const maxAttempts = Number(option(args, "--max-attempts") ?? 3);
      const timeoutMinutes = Number(option(args, "--agent-timeout") ?? 30);
      if (!Number.isInteger(maxAttempts) || maxAttempts < 1)
        throw new Error("--max-attempts must be a whole number ≥ 1.");
      if (!(timeoutMinutes > 0)) throw new Error("--agent-timeout must be a number of minutes > 0.");
      const result = await runLeadPlan({
        root,
        planPath,
        agent,
        ...(agentCmd ? { agentCommand: agentCmd.split(/\s+/).filter(Boolean) } : {}),
        maxAttempts,
        agentTimeoutMs: timeoutMinutes * 60_000,
        commit: !args.includes("--no-commit"),
        ...(json ? {} : { onEvent: (message: string) => process.stderr.write(`ANVIL Lead · ${message}\n`) }),
      });
      if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      else {
        process.stdout.write(formatLeadReceipt(result.receipt));
        if (result.reason)
          process.stdout.write(`\n${result.status === "error" ? "Error" : "Stopped"}: ${result.reason}\n`);
      }
      if (result.status !== "complete") process.exitCode = 1;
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
