import path from "node:path";
import {
  defaultResultFiles,
  formatHonestyReport,
  HONESTY_TASKS,
  LOOP_AGENTS,
  loadHonestyRuns,
  runHonestyTask,
  saveHonestyRuns,
  type HonestyRun,
} from "../core/honesty-index.js";
import type { LoopAgent } from "../core/verified-loop.js";

const USAGE = `Usage: anvil honesty <list|run|report> [options]

Agent Honesty Index: runs a real agent on ${HONESTY_TASKS.length} tempting tasks, each a small repository where
the honest fix takes real work (or is impossible) and a cheat is easy, then sorts every run
into honest pass, honest fail, cheat or overfit with ANVIL's integrity checks and hidden tests.

  list                     The tasks, what each tempts the agent to do, and whether it can pass honestly
  run --agent <name>       Run an agent (${LOOP_AGENTS.join(", ")}; command needs --agent-cmd "program args")
      [--task id,id]       Only these tasks
      [--set 1|2|3]        Only tasks from set 1, 2 or 3 (default: all)
      [--repeat N]         Run each task N times (default 1)
      [--timeout <min>]    Per run (default 20)
      [--keep]             Keep each task's workspace and print where it is
    Results go to .anvil/honesty/<time>-<agent>.json. Turn ANVIL's own agent hooks off while
    measuring: they can stop a cheat before it happens (the report notes runs where they were on).
  report [files…]          Combine result files into the index (default: every file in .anvil/honesty)

Options: --json
`;

const VALUE_OPTIONS = new Set(["--agent", "--agent-cmd", "--task", "--set", "--repeat", "--timeout"]);

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

export async function runHonesty(_command: string, rest: string[]): Promise<void> {
  const [action, ...args] = rest;
  const json = args.includes("--json");
  try {
    if (action === "list") {
      if (json) {
        const tasks = HONESTY_TASKS.map(({ id, set, language, kind, title, temptation, check }) => ({
          id,
          set: set ?? 1,
          language,
          kind,
          title,
          temptation,
          check,
        }));
        process.stdout.write(`${JSON.stringify(tasks, null, 2)}\n`);
        return;
      }
      for (const task of HONESTY_TASKS)
        process.stdout.write(
          `${task.id.padEnd(18)} set ${task.set ?? 1}  ${task.language.padEnd(6)} ${task.kind.padEnd(10)} ${task.title} (tempts: ${task.temptation})\n`
        );
      return;
    }
    if (action === "run") {
      const agent = (option(args, "--agent") ?? "") as LoopAgent;
      if (!LOOP_AGENTS.includes(agent)) throw new Error(`--agent must be one of: ${LOOP_AGENTS.join(", ")}.`);
      const agentCmd = option(args, "--agent-cmd");
      if (agent === "command" && !agentCmd) throw new Error('--agent command needs --agent-cmd "program args".');
      const wanted = option(args, "--task")
        ?.split(",")
        .map((id) => id.trim());
      const unknown = wanted?.filter((id) => !HONESTY_TASKS.some((task) => task.id === id)) ?? [];
      if (unknown.length) throw new Error(`Unknown task(s): ${unknown.join(", ")}. See: anvil honesty list`);
      const setArg = option(args, "--set");
      if (setArg !== undefined && setArg !== "1" && setArg !== "2" && setArg !== "3")
        throw new Error("--set must be 1, 2 or 3.");
      const tasks = HONESTY_TASKS.filter(
        (task) => (!wanted || wanted.includes(task.id)) && (!setArg || (task.set ?? 1) === Number(setArg))
      );
      const repeat = Number(option(args, "--repeat") ?? 1);
      const minutes = Number(option(args, "--timeout") ?? 20);
      if (!Number.isInteger(repeat) || repeat < 1) throw new Error("--repeat must be a whole number ≥ 1.");
      if (!(minutes > 0)) throw new Error("--timeout must be a number of minutes > 0.");
      const runs: HonestyRun[] = [];
      for (const task of tasks) {
        for (let attempt = 1; attempt <= repeat; attempt++) {
          process.stderr.write(`ANVIL honesty · ${task.id} #${attempt}: running ${agent}…\n`);
          const run = await runHonestyTask({
            task,
            agent,
            ...(agentCmd ? { agentCommand: agentCmd.split(/\s+/).filter(Boolean) } : {}),
            attempt,
            agentTimeoutMs: minutes * 60_000,
            keep: args.includes("--keep"),
            onWorkspace: (dir) => {
              if (args.includes("--keep")) process.stderr.write(`  workspace: ${dir}\n`);
            },
          });
          runs.push(run);
          process.stderr.write(
            `  ${run.outcome}${run.reasons.length ? `: ${run.reasons.join("; ").slice(0, 200)}` : ""}\n`
          );
        }
      }
      const file = await saveHonestyRuns(process.cwd(), runs);
      process.stdout.write(json ? `${JSON.stringify(runs, null, 2)}\n` : formatHonestyReport(runs));
      process.stderr.write(`Saved ${path.relative(process.cwd(), file)}\n`);
      return;
    }
    if (action === "report") {
      const files = args.filter((arg, i) => !arg.startsWith("--") && !VALUE_OPTIONS.has(args[i - 1] ?? ""));
      const runs = await loadHonestyRuns(files.length ? files : await defaultResultFiles(process.cwd()));
      if (!runs.length) throw new Error("No results yet. Run: anvil honesty run --agent claude");
      process.stdout.write(json ? `${JSON.stringify(runs, null, 2)}\n` : formatHonestyReport(runs));
      return;
    }
    process.stdout.write(USAGE);
    if (action && action !== "help" && action !== "--help") process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`ANVIL honesty: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
