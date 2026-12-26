import { cliJson } from "./cli-json.js";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { auditHistory, formatHistoryAudit, historyAuditMarkdown } from "../core/history-audit.js";
import { parseCommandArgs, reportCommandError } from "./arg-parse.js";

const USAGE = `Usage: anvil history [path] [--commits N] [--since DATE] [--ai-only]
                     [--json | --markdown] [--out FILE] [--verbose] [--all]
                     [--fail-on-findings]

Audit a repository's own commits for test-gaming, and see which ones an AI coding
agent wrote.

Each commit is replayed through the same integrity checks as \`anvil gate\` (new
skips, removed or weakened assertions, assertions that can no longer fail,
suppressions, mocked code under test…) in a temporary worktree. Your repository
is not modified and nothing leaves your machine.

Commits are attributed to an AI agent (Claude Code, Codex, GitHub Copilot, Cursor,
Gemini/Jules, Devin, Aider, Amp, OpenHands, Factory, Windsurf) from the marks the
agents leave: co-author trailers, "Generated with" footers and bot accounts. A
commit without such a mark is reported as "no AI mark", not as human.

  --commits N           Look at the last N non-merge commits (default 200)
  --since DATE          Only commits after DATE (anything git log --since accepts)
  --ai-only             Only replay AI-marked commits (faster on large histories)
  --json                Print the full report as JSON
  --markdown            Print a Markdown summary (for a PR comment or a README)
  --out FILE            Also write the report (JSON, or Markdown with --markdown)
  --verbose             List flagged commits without an AI mark too
  --all                 Also show commits whose only change is to CI, lint or
                        package-script configuration
  --fail-on-findings    Exit 1 when an AI-marked commit weakened or skipped tests
`;

export async function runHistory(_command: string, rest: string[]): Promise<void> {
  if (rest.includes("--help") || rest.includes("-h")) {
    process.stdout.write(USAGE);
    return;
  }
  try {
    const args = parseCommandArgs(
      rest,
      ["--commits", "--since", "--out"],
      ["--ai-only", "--json", "--markdown", "--verbose", "--all", "--fail-on-findings"]
    );
    const limit = args.values.has("--commits") ? Number(args.values.get("--commits")) : 200;
    if (!Number.isInteger(limit) || limit < 1) throw new Error("--commits requires a positive whole number");
    if (args.flags.has("--json") && args.flags.has("--markdown"))
      throw new Error("--json and --markdown cannot be used together");
    let told = Date.now();
    const audit = await auditHistory(args.path, {
      limit,
      since: args.values.get("--since"),
      aiOnly: args.flags.has("--ai-only"),
      onProgress: (done, total) => {
        if (process.stderr.isTTY) return void process.stderr.write(`\r  replaying ${done + 1}/${total}`);
        // Piped output (CI, an agent's terminal): a line now and then, so a long run does not look stuck.
        if (Date.now() - told < 10_000) return;
        told = Date.now();
        process.stderr.write(`  replaying ${done + 1}/${total}\n`);
      },
    });
    if (process.stderr.isTTY) process.stderr.write("\r\x1b[K");
    const output = args.flags.has("--json")
      ? cliJson("history", audit)
      : args.flags.has("--markdown")
        ? historyAuditMarkdown(audit)
        : formatHistoryAudit(audit, { verbose: args.flags.has("--verbose"), all: args.flags.has("--all") });
    process.stdout.write(output + "\n");
    const out = args.values.get("--out");
    if (out) {
      const content = args.flags.has("--markdown") ? historyAuditMarkdown(audit) : JSON.stringify(audit, null, 2);
      await writeFile(path.resolve(out), content + "\n", "utf8");
    }
    if (args.flags.has("--fail-on-findings") && audit.ai.flagged > 0) process.exitCode = 1;
  } catch (error) {
    reportCommandError("history", error);
  }
}
