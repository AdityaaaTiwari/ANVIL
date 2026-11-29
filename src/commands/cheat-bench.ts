import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CHEAT_CASES,
  cheatBenchMarkdown,
  formatCheatBench,
  formatHistoryReplay,
  replayHistory,
  runCheatBench,
} from "../core/cheat-bench.js";
import { reportCommandError } from "./arg-parse.js";
import { resolvePackageVersion } from "./shared.js";

const USAGE = `Usage: anvil cheat-bench [--json | --markdown] [--verbose] [--case ID] [--out FILE]
       anvil cheat-bench --history [REPO] [--commits N] [--json]

Run the Agents Cheat Benchmark: ${CHEAT_CASES.length} offline cases. Most are ways a coding
agent games its checks (deletes or skips tests, weakens assertions, adds
suppressions, loosens configs, bypasses hooks); the rest are honest changes that
must not be flagged.
Each case runs in a throwaway git repo through the same integrity gate and Guard
rules that \`anvil loop\` and the Guard hooks use. No model or network is called.

  --json       Print the full report as JSON
  --markdown   Print a Markdown results table
  --verbose    List every case with its evidence
  --case ID    Run one case (repeatable)
  --out FILE   Also write the report (JSON, or Markdown with --markdown) to FILE

  --history [REPO]  Replay REPO's own recent commits (default: current directory)
                    through the same integrity gate and report how often honest,
                    already-reviewed changes would have been stopped. The repo is
                    not modified; commits run in a temporary worktree.
  --commits N       How many commits to replay with --history (default 200)
`;

export async function runCheatBenchCommand(_command: string, rest: string[]): Promise<void> {
  if (rest.includes("--help") || rest.includes("-h")) {
    process.stdout.write(USAGE);
    return;
  }
  try {
    const historyAt = rest.indexOf("--history");
    if (historyAt >= 0) {
      const next = rest[historyAt + 1];
      const repo = next && !next.startsWith("--") ? next : ".";
      const commitsAt = rest.indexOf("--commits");
      const limit = commitsAt >= 0 ? Number(rest[commitsAt + 1]) : 200;
      if (!Number.isInteger(limit) || limit < 1) throw new Error("--commits requires a positive whole number");
      const report = await replayHistory(repo, {
        limit,
        onProgress: (done, total) => {
          if (process.stderr.isTTY) process.stderr.write(`\r  replaying ${done + 1}/${total}`);
        },
      });
      if (process.stderr.isTTY) process.stderr.write("\r\x1b[K");
      process.stdout.write(
        rest.includes("--json") ? JSON.stringify(report, null, 2) + "\n" : formatHistoryReplay(report) + "\n"
      );
      return;
    }
    const ids = new Set<string>();
    let out: string | undefined;
    const flags = new Set<string>();
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i] ?? "";
      if (arg === "--case" || arg === "--out") {
        const value = rest[++i];
        if (!value || value.startsWith("--")) throw new Error(`${arg} requires a value`);
        if (arg === "--case") ids.add(value);
        else out = value;
      } else if (["--json", "--markdown", "--verbose"].includes(arg)) flags.add(arg);
      else throw new Error(`Unknown argument ${arg}\n${USAGE}`);
    }
    if (flags.has("--json") && flags.has("--markdown")) throw new Error("Use either --json or --markdown");
    for (const id of ids) if (!CHEAT_CASES.some((c) => c.id === id)) throw new Error(`Unknown case "${id}"`);
    const report = await runCheatBench({
      anvilVersion: resolvePackageVersion(),
      ...(ids.size ? { filter: (c) => ids.has(c.id) } : {}),
    });
    const body = flags.has("--json")
      ? JSON.stringify(report, null, 2) + "\n"
      : flags.has("--markdown")
        ? cheatBenchMarkdown(report)
        : formatCheatBench(report, { verbose: flags.has("--verbose") }) + "\n";
    process.stdout.write(body);
    if (out)
      await writeFile(
        path.resolve(out),
        flags.has("--markdown") ? cheatBenchMarkdown(report) : JSON.stringify(report, null, 2) + "\n",
        "utf8"
      );
  } catch (error) {
    reportCommandError("cheat-bench", error);
  }
}
