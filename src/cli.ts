#!/usr/bin/env node

import { readFileSync, writeFileSync } from "node:fs";
import { closest, help, names, usage } from "./cli-help.js";

function resolveVersion(): string {
  try {
    const pkgUrl = new URL("../package.json", import.meta.url);
    const raw = readFileSync(pkgUrl, "utf-8");
    const parsed = JSON.parse(raw);
    if (typeof parsed.version === "string") return parsed.version;
  } catch {}
  return "1.1.1";
}

export const HELP = help();
export function cliCommandsFromHelp() {
  return [...names.keys()];
}

export async function runCli(
  args: string[],
  print = (text: string) => {
    process.stdout.write(text);
  }
): Promise<void> {
  if (Number(process.versions.node.split(".")[0]) < 22) {
    process.stderr.write(
      "ANVIL requires Node.js 22 or newer. Found " +
        process.versions.node +
        ". Install Node.js 22 or newer and retry.\n"
    );
    process.exitCode = 1;
    return;
  }
  const [command = "help", ...rest] = args;
  if (command === "help" || command === "--help" || command === "-h") {
    print((rest.includes("--all") ? help(true) : HELP) + "\n");
    return;
  }
  const entry = names.get(command);
  if (entry && entry.name !== command && !rest.includes("--json")) {
    process.stderr.write(`\`${command}\` is an alias of \`${entry.name}\` and will be removed in 4.0.\n`);
  }
  if (rest.includes("--help") || rest.includes("-h")) {
    const message = usage(command);
    if (message) {
      print(message);
      return;
    }
  }
  if (command === "version" || command === "--version" || command === "-v") {
    print(`anvil ${resolveVersion()}\n`);
    return;
  }
  // `anvil hook ...` runs before every agent tool call, so it skips loading the other ~100 commands.
  const handler =
    command === "hook" || command === "hooks"
      ? (await import("./commands/hook.js")).runHook
      : (await import("./commands/index.js")).COMMANDS.get(command);
  if (!handler) {
    process.stderr.write(`Unknown command "${command}". Did you mean "${closest(command)}"?\n`);
    process.exitCode = 1;
    return;
  }
  try {
    await handler(command, rest);
  } catch (error) {
    // Expected failures (bad flags, missing files) get one clear line, not a Node stack trace.
    if (process.env.ANVIL_DEBUG) throw error;
    const { reportCommandError } = await import("./commands/arg-parse.js");
    reportCommandError(command, error);
  }
}

// These small, one-shot responses don't need a Node writable stream.
if (!process.env.ANVIL_CLI_LIBRARY) void runCli(process.argv.slice(2), (text) => writeFileSync(1, text));
