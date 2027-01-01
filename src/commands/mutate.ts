import { mutateChange, type MutateReport } from "../core/mutate.js";
import { missedMutation, saveMutation } from "../core/last-mutation.js";
import { decide } from "../core/decision.js";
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
  if (report.timedOut.length)
    lines.push("", "The tests did not finish in time with these. That is not a catch:", ...listed(report.timedOut));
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
    if (rest.includes("--json") && rest.includes("--missed")) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stdout.write(
        cliJson("mutate", { status: "inconclusive", reason, tried: 0, caught: 0, missed: [] }) + "\n"
      );
    } else reportCommandError(command, error);
    process.exitCode = 2;
  }
}

async function mutate(rest: string[]) {
  const args = parseCommandArgs(
    rest,
    ["--base", "--test", "--setup", "--max", "--budget", "--timeout", "--min", "--jobs"],
    ["--json", "--missed"]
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
  const root = requireFolder(args.path);
  const saved = args.flags.has("--missed") ? await missedMutation(root) : undefined;
  const gone = saved?.gone.map((place) => place + ": the original text is gone. Left out.") ?? [];
  if (saved && !saved.only.length) throw new Error([...gone, "No saved bug remains to try."].join(" "));
  const scope = await resolveScope(root, args.values.get("--base") ?? saved?.base);
  const setup = args.values.get("--setup") ?? saved?.setup ?? undefined;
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
    command: args.values.get("--test") ?? saved?.command,
    setup,
    only: saved?.only,
    max,
    jobs,
    budgetMs: budget && budget * 1000,
    timeoutMs: timeout && timeout * 1000,
    onStep: json ? undefined : (message) => process.stderr.write(message + "\n"),
  }).finally(() => {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  });
  let complete = true;
  if (saved) {
    complete = report.tried === saved.only.length;
    report.notes.push(...gone);
    report.possible = saved.only.length;
    const summary = report.caught + " caught now, " + report.missed.length + " still missed.";
    if (!complete) {
      if (report.tried) report.reason = `${summary} No answer for ${saved.only.length - report.tried}.`;
      report.status = report.missed.length ? "missed" : "inconclusive";
      report.notes.push("Kept the previous run so untested bugs can be retried.");
    } else {
      report.reason = summary;
      report.status = report.missed.length ? "missed" : "caught";
    }
  }
  if (complete && (report.status !== "inconclusive" || report.unsettled.length)) {
    try {
      await saveMutation(root, report);
    } catch (error) {
      report.notes.push(
        "Could not save .anvil/mutate/last.json. " + (error instanceof Error ? error.message : String(error))
      );
    }
  }
  const answered = report.tried + report.unsettled.length;
  let code = 0;
  if (saved && report.status !== "inconclusive") code = report.missed.length ? 1 : 0;
  else if (report.status === "inconclusive" && !(min && report.tried && !saved)) code = 2;
  else if (min && (report.unloaded.length || (answered && (report.caught / answered) * 100 < min))) code = 1;
  process.exitCode = code;
  const decision = decide({
    command: "mutate",
    outcome:
      report.status === "nothing"
        ? "nothing"
        : code === 2
          ? "no-answer"
          : code || report.missed.length
            ? "fail"
            : "pass",
    reason: report.reason,
    // Without --min, missed bugs are reported and do not fail the command.
    enforced: min !== undefined || saved !== undefined,
    scope: { kind: "changes", base: report.base, files: 0 },
    testChanges: "not-checked",
    testsRan: report.status !== "nothing",
    policy: min ? `--min ${min}` : null,
  });
  process.stdout.write(
    json
      ? cliJson("mutate", { ...report, decision, ...(saved ? { gone: saved.gone } : {}) }) + "\n"
      : formatMutation(report, scope.baseRef ?? scope.base.slice(0, 7))
  );
}
