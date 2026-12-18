import { cliJson } from "./cli-json.js";
import { formatProjectReport, inspectProject } from "../core/project-inspector.js";
import path from "node:path";
import {
  formatArchitectureMap,
  formatArchitectureSummary,
  mapArchitecture,
  summarizeArchitectureMap,
} from "../core/architecture-map.js";

export async function runInspect(command: string, rest: string[]): Promise<void> {
  if (rest.includes("--help")) {
    process.stdout.write(
      command === "map"
        ? "Usage: anvil map [path] [--full] [--json]\n  Default: a compact summary. --full lists every module and import; --json prints the full graph.\n"
        : `Usage: anvil ${command} [path] [--json]\n`
    );
    return;
  }
  const json = rest.includes("--json");
  const target = rest.find((arg) => !arg.startsWith("--")) ?? ".";
  try {
    if (command === "inspect") {
      const report = await inspectProject(path.resolve(target));
      process.stdout.write(json ? `${cliJson(command, report)}\n` : `${formatProjectReport(report)}\n`);
    } else {
      const report = await mapArchitecture(path.resolve(target));
      const text = rest.includes("--full")
        ? formatArchitectureMap(report)
        : formatArchitectureSummary(summarizeArchitectureMap(report));
      process.stdout.write(json ? `${cliJson(command, report)}\n` : `${text}\n`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`ANVIL could not ${command} this project: ${message}\n`);
    process.exitCode = 1;
  }
  return;
}
