import { proveChange, type ProofReport } from "../core/prove.js";
import { parseCommandArgs, reportCommandError, requireFolder } from "./arg-parse.js";
import { followUp, resolveScope } from "./check.js";
import { cliJson } from "./cli-json.js";

const HEADLINE: Record<ProofReport["status"], string> = {
  held: "✓ ",
  broken: "✗ The new code breaks tests that passed before",
  unchanged: "✓ No existing test changed",
  inconclusive: "? No answer",
};

export function formatProof(report: ProofReport, baseRef: string): string {
  const short = report.base.slice(0, 7);
  const label = report.base.startsWith(baseRef) ? short : `${baseRef} (${short})`;
  const lines = [
    `ANVIL prove · earlier tests from ${label}`,
    "",
    HEADLINE[report.status] + (report.status === "held" ? report.reason.replace(/\.$/, "") : ""),
  ];
  if (report.status === "unchanged" || report.status === "inconclusive") lines.push(report.reason);
  const list = (title: string, items: string[]) => {
    if (!items.length) return;
    lines.push("", title, ...items.slice(0, 10).map((item) => "  " + item));
    if (items.length > 10) lines.push(`  and ${items.length - 10} more`);
  };
  list("Failing on the new code:", report.failing);
  if (report.status !== "unchanged") list("Put back to their earlier version:", report.restored);
  if (report.outputTail) lines.push("", "End of the output:", ...report.outputTail.split("\n").map((l) => "  " + l));
  if (report.status === "broken")
    lines.push(
      "",
      "If the change was meant to alter this behaviour, the edited tests are right. Check each one above.",
      "If not, the edited tests hide a bug: fix the code."
    );
  for (const note of report.notes) lines.push("", "Note: " + note);
  return lines.join("\n") + "\n";
}

export async function runProve(command: string, rest: string[]) {
  try {
    await prove(rest);
  } catch (error) {
    // Exit code 1 says that the change breaks earlier tests. A run that could not start says nothing about them.
    reportCommandError(command, error);
    process.exitCode = 2;
  }
}

async function prove(rest: string[]) {
  const args = parseCommandArgs(rest, ["--base", "--test", "--setup", "--timeout"], ["--json"]);
  const seconds = args.values.get("--timeout");
  if (seconds !== undefined && !/^[1-9]\d{0,5}$/.test(seconds))
    throw new Error("--timeout must be a number of seconds");
  const scope = await resolveScope(requireFolder(args.path), args.values.get("--base"));
  const json = args.flags.has("--json");
  if (!scope.base) {
    const unchanged = scope.reason?.startsWith("No changes found");
    if (!unchanged) throw new Error((scope.reason ?? "No base found") + ".");
    process.stdout.write(
      json ? cliJson("prove", { status: "unchanged", reason: scope.reason + "." }) + "\n" : scope.reason + ".\n"
    );
    return;
  }
  const stop = new AbortController();
  // The first Ctrl+C stops the tests and removes the copies. A second one ends ANVIL at once.
  const interrupt = () => stop.abort(new Error("Stopped. The temporary copies were removed."));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const report = await proveChange({
    root: args.path,
    base: scope.base,
    signal: stop.signal,
    command: args.values.get("--test"),
    setup: args.values.get("--setup"),
    ...(seconds ? { timeoutMs: Number(seconds) * 1000 } : {}),
    onStep: json ? undefined : (message) => process.stderr.write(message + "\n"),
  }).finally(() => {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  });
  process.stdout.write(
    json ? cliJson("prove", { ...report }) + "\n" : formatProof(report, scope.baseRef ?? scope.base.slice(0, 7))
  );
  if (!json && report.status === "held")
    process.stdout.write(`\nThis covers behaviour the earlier tests checked. Also run ${followUp()} check.\n`);
  if (report.status === "broken") process.exitCode = 1;
  if (report.status === "inconclusive") process.exitCode = 2;
}
