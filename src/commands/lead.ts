import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_PLAN_PATH, PLAN_TEMPLATE, checkLeadPlan, formatPlanCheck, parseLeadPlan } from "../core/lead-plan.js";

const USAGE = `Usage: anvil lead <init|check> [plan.md] [--json]

  init [plan.md]    Write a plan template (default ${DEFAULT_PLAN_PATH})
  check [plan.md]   Check a plan before work starts: every task needs a files: scope
                    (for drift detection) and a check: command (for proof). Exit 1 on errors.
`;

export async function runLead(_command: string, rest: string[]): Promise<void> {
  const [action, ...args] = rest;
  const json = args.includes("--json");
  const file = path.resolve(args.find((arg) => !arg.startsWith("--")) ?? DEFAULT_PLAN_PATH);
  const shown = path.relative(process.cwd(), file) || file;
  try {
    if (action === "init") {
      if (existsSync(file)) throw new Error(`${shown} already exists; not overwriting it.`);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, PLAN_TEMPLATE, "utf8");
      process.stdout.write(`Wrote ${shown}. Edit it, then run: anvil lead check ${shown}\n`);
      return;
    }
    if (action === "check") {
      const text = await readFile(file, "utf8").catch(() => {
        throw new Error(`No plan at ${shown}. Create one with: anvil lead init`);
      });
      const report = checkLeadPlan(parseLeadPlan(text), process.cwd());
      process.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : formatPlanCheck(report, shown));
      if (!report.ok) process.exitCode = 1;
      return;
    }
    process.stdout.write(USAGE);
    if (action && action !== "help" && action !== "--help") process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`ANVIL Lead: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
