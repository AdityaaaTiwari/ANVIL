import { cliJson } from "./cli-json.js";
import path from "node:path";
import { detectTestCommands } from "../core/test-command.js";
import { formatLoop, listLoops, readLoop, runVerifiedLoop, type LoopAgent } from "../core/verified-loop.js";
import { findPositionalArgs } from "./shared.js";

const VALUE_FLAGS = new Set(["--goal", "--checks", "--check", "--agent", "--agent-cmd", "--max-iterations", "--path"]);

/** Splits `--agent-cmd "node fix.mjs --fast"` into argv; single or double quotes group words. */
export function splitCommandLine(text: string): string[] {
  const parts: string[] = [];
  for (const match of text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) parts.push(match[1] ?? match[2] ?? match[3] ?? "");
  return parts;
}

export async function runLoopCommand(_command: string, args: string[]): Promise<void> {
  const first = args[0];
  const hasSubcommand = first !== undefined && ["list", "show", "run", "start", "help"].includes(first);
  const action = hasSubcommand ? first : "run";
  const rest = hasSubcommand ? args.slice(1) : args;

  if (action === "help" || args.includes("--help") || args.includes("-h")) {
    process.stdout.write(
      'Usage: anvil loop [run|start|list|show] [path] [--goal TEXT] [--checks CMD[,CMD...]] [--check CMD] [--agent claude|codex|gemini|opencode|command] [--agent-cmd "PROGRAM ARGS"] [--max-iterations N] [--allow-dirty] [--dry-run] [--json]\n'
    );
    return;
  }

  const isJson = rest.includes("--json");
  const positional = findPositionalArgs(rest, VALUE_FLAGS);
  const pathIdx = rest.indexOf("--path");
  const projectPath = path.resolve(
    pathIdx !== -1 && rest[pathIdx + 1]
      ? rest[pathIdx + 1]!
      : ((action === "show" ? positional[1] : positional[0]) ?? ".")
  );

  if (action === "list") {
    const loops = await listLoops(projectPath);
    if (isJson) {
      process.stdout.write(JSON.stringify(loops, null, 2) + "\n");
    } else {
      process.stdout.write(`Found ${loops.length} loop(s).\n`);
      for (const l of loops) process.stdout.write(`  ${l.id}  status: ${l.status}\n`);
    }
    return;
  }

  if (action === "show") {
    const id = positional[0];
    if (!id) throw new Error("Usage: anvil loop show <LOOP_ID> [--path PROJECT]");
    const loop = await readLoop(projectPath, id);
    if (!loop) throw new Error(`Loop ${id} not found.`);
    if (isJson) {
      process.stdout.write(cliJson("loop", loop) + "\n");
    } else {
      process.stdout.write(formatLoop(loop) + "\n");
    }
    return;
  }

  const goalIdx = rest.indexOf("--goal");
  const goal = goalIdx !== -1 ? rest[goalIdx + 1] : "Verify and repair code";
  const checkFlags: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if ((rest[i] === "--checks" || rest[i] === "--check") && typeof rest[i + 1] === "string") {
      checkFlags.push(
        ...rest[i + 1]!.split(",")
          .map((c) => c.trim())
          .filter(Boolean)
      );
    }
  }
  let checks = checkFlags;
  if (checks.length === 0) {
    const detected = await detectTestCommands(projectPath);
    const first = detected[0];
    if (first && first.ecosystem === "node" && first.command.join(" ") === "npm test") {
      // Backward compatible: `anvil loop` without --check has always run `npm test`; say so instead of doing it silently.
      process.stderr.write(
        `Using detected test command: npm test (from ${first.source}). Pass --check to choose another.\n`
      );
      checks = ["npm test"];
    } else if (first) {
      const suggested = first.command.join(" ");
      throw new Error(
        `No --check command given. Detected "${suggested}" (from ${first.source}); pass --check "${suggested}" to confirm (ANVIL does not run inferred commands implicitly).`
      );
    } else {
      throw new Error(
        'No --check command given and no test command detected; pass --check "<command>" to run a verified loop.'
      );
    }
  }
  const agentIdx = rest.indexOf("--agent");
  const agent = agentIdx !== -1 ? (rest[agentIdx + 1] as LoopAgent) : "claude";
  const maxItersIdx = rest.indexOf("--max-iterations");
  const maxIterations = maxItersIdx !== -1 ? Number(rest[maxItersIdx + 1]) : 5;
  const agentCmdIdx = rest.indexOf("--agent-cmd");
  const agentCommand = agentCmdIdx !== -1 ? splitCommandLine(rest[agentCmdIdx + 1] ?? "") : undefined;

  const result = await runVerifiedLoop({
    projectPath,
    agent,
    goal: goal ?? "Verify and repair code",
    checks,
    maxIterations,
    ...(agentCommand ? { agentCommand } : {}),
    allowDirty: rest.includes("--allow-dirty"),
    dryRun: rest.includes("--dry-run"),
  });

  if (isJson) {
    process.stdout.write(cliJson("loop", result) + "\n");
  } else {
    process.stdout.write(formatLoop(result) + "\n");
  }
}
