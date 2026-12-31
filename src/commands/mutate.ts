import { mutateChange, type MutateReport } from "../core/mutate.js";
import type { Mutant } from "../core/mutants.js";
import { parseCommandArgs, reportCommandError, requireFolder } from "./arg-parse.js";
import { resolveScope } from "./check.js";
import { cliJson } from "./cli-json.js";

const HEADLINE: Record<MutateReport["status"], string> = {
  caught: "✓ ",
  missed: "✗ ",
  nothing: "✓ Nothing to break. ",
  inconclusive: "? No answer. ",
};

function listed(mutants: Mutant[]): string[] {
  const lines: string[] = [];
  let file = "";
  for (const mutant of mutants) {
    if (mutant.file !== file) lines.push("", mutant.file);
    file = mutant.file;
    lines.push(`  ${mutant.line} - ${mutant.before.trim().slice(0, 160)}`);
    lines.push(
      `  ${" ".repeat(String(mutant.line).length)} + ${mutant.after
        .trim()
        .slice(0, 160)
        .replace(/^(?:;|pass|)$/, "(line removed)")}`
    );
  }
  return lines;
}

export function formatMutation(report: MutateReport, baseRef: string): string {
  const short = report.base.slice(0, 7);
  const label = report.base.startsWith(baseRef) ? short : `${baseRef} (${short})`;
  const lines = [
    `ANVIL mutate · lines changed since ${label}`,
    "",
    (report.status === "inconclusive" && report.tried ? "? " : HEADLINE[report.status]) + report.reason,
  ];
  if (report.unloaded.length)
    lines.push(
      "",
      "No test loads these changed files:",
      ...report.unloaded.map((file) => "  " + file),
      "If your tests run on a build, add --setup with the build command."
    );
  if (report.missed.length) lines.push("", "Your tests stay green with each of these bugs:", ...listed(report.missed));
  if (report.unsettled.length)
    lines.push(
      "",
      "The tests next to the change stay green with these. The other tests were not asked in time:",
      ...listed(report.unsettled)
    );
  if (report.passesOnOldCode)
    lines.push(
      "",
      "The tests in this change also pass on the code from before it.",
      "That is right for a refactoring. For a fix or a new feature, they do not test what changed."
    );
  if (report.outputTail) lines.push("", "End of the output:", ...report.outputTail.split("\n").map((l) => "  " + l));
  if (report.missed.length)
    lines.push(
      "",
      "Add a test that fails with the bug, or skip it if the line does not matter. Some bugs change nothing you can see."
    );
  for (const note of report.notes) lines.push("", "Note: " + note);
  return lines.join("\n") + "\n";
}

export async function runMutate(command: string, rest: string[]) {
  try {
    await mutate(rest);
  } catch (error) {
    reportCommandError(command, error);
    process.exitCode = 2;
  }
}

async function mutate(rest: string[]) {
  const args = parseCommandArgs(
    rest,
    ["--base", "--test", "--setup", "--max", "--budget", "--timeout", "--min", "--jobs"],
    ["--json"]
  );
  const number = (name: string, most: number) => {
    const value = args.values.get(name);
    if (value === undefined) return undefined;
    if (!/^\d{1,6}$/.test(value) || Number(value) < 1 || Number(value) > most)
      throw new Error(`${name} must be a whole number from 1 to ${most}`);
    return Number(value);
  };
  const max = number("--max", 1000);
  const budget = number("--budget", 86_400);
  const timeout = number("--timeout", 86_400);
  const min = number("--min", 100);
  const jobs = number("--jobs", 32);
  const scope = await resolveScope(requireFolder(args.path), args.values.get("--base"));
  const json = args.flags.has("--json");
  if (!scope.base) throw new Error((scope.reason ?? "No base found") + ".");
  const stop = new AbortController();
  const interrupt = () => stop.abort(new Error("Stopped. The temporary copy was removed."));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const report = await mutateChange({
    root: args.path,
    base: scope.base,
    signal: stop.signal,
    command: args.values.get("--test"),
    setup: args.values.get("--setup"),
    max,
    jobs,
    budgetMs: budget && budget * 1000,
    timeoutMs: timeout && timeout * 1000,
    onStep: json ? undefined : (message) => process.stderr.write(message + "\n"),
  }).finally(() => {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  });
  process.stdout.write(
    json ? cliJson("mutate", { ...report }) + "\n" : formatMutation(report, scope.baseRef ?? scope.base.slice(0, 7))
  );
  const answered = report.tried + report.unsettled.length;
  if (report.status === "inconclusive" && !(min && report.tried)) process.exitCode = 2;
  else if (min && (report.unloaded.length || (answered && (report.caught / answered) * 100 < min)))
    process.exitCode = 1;
}
