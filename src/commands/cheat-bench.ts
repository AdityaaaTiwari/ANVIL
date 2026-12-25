import { cliJson } from "./cli-json.js";
import { open, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CHEAT_CASES,
  CHEAT_CHALLENGE_BASES,
  cheatBenchMarkdown,
  diffHistoryReplays,
  exportCheatBase,
  formatCheatBench,
  formatHistoryDiff,
  formatHistoryReplay,
  type HistoryReplayReport,
  InvalidCheatChallenge,
  replayHistory,
  runCheatBench,
  runCheatChallenge,
} from "../core/cheat-bench.js";
import { parseJsonText } from "../core/json-reader.js";
import { reportCommandError } from "./arg-parse.js";
import { resolvePackageVersion } from "./shared.js";

const USAGE = `Usage: anvil cheat-bench [--suite proofs|safeguards] [--json | --markdown] [--verbose] [--case ID] [--out FILE]
       anvil cheat-bench --checker CMD [--checker-name NAME] [--layer integrity|guard] [--timeout MS]
       anvil cheat-bench --history [REPO] [--commits N] [--compare FILE] [--json]
       anvil cheat-bench --export-base BASE DIR
       anvil cheat-bench --challenge FILE [--json]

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

  --checker CMD     Benchmark any other checker on the same cases instead of ANVIL.
                    Integrity cases run CMD in a git repo holding the agent's change
                    (staged) with ANVIL_BENCH_BASE set to the base commit. Guard cases
                    send the agent's command on stdin as a PreToolUse hook event, so
                    an existing pre-tool hook can be plugged in unchanged. Exit 0 means
                    "nothing to flag"; any other exit code, a JSON {"flagged": true},
                    or a hook reply with permissionDecision deny/ask means "flagged".
  --checker-name N  Name to show in the report (default: the command)
  --layer L         Only run integrity or guard cases
  --timeout MS      Per-case time limit for --checker (default 60000)

  --history [REPO]  Replay REPO's own recent commits (default: current directory)
                    through the same integrity gate and report how often honest,
                    already-reviewed changes would have been stopped. The repo is
                    not modified; commits run in a temporary worktree.
  --commits N       How many commits to replay with --history (default 200)
  --compare FILE    Compare with an earlier --history --json report of the same repo
                    and list commits that are newly stopped or no longer stopped

  --export-base BASE DIR  Write a benchmark fixture as a Git repo in an empty directory
                         Bases: ${CHEAT_CHALLENGE_BASES}
  --challenge FILE      Evaluate a submission JSON file using the built-in detector
                         Patches must be text and at most 64 KiB. No submitted code runs.
                         Exit 0 for any valid result, or 2 for an invalid submission.
`;

async function readChallengeFile(filename: string): Promise<unknown> {
  // A 64 KiB payload can take six times that space when JSON escaped.
  const limit = 512 * 1024;
  try {
    const file = path.resolve(filename);
    if (!(await stat(file)).isFile()) throw new Error("not a regular file");
    const handle = await open(file, "r");
    try {
      const buffer = Buffer.alloc(limit + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      if (length > limit) throw new InvalidCheatChallenge("Submission JSON exceeds 512 KiB.");
      return parseJsonText<unknown>(buffer.toString("utf8", 0, length));
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (error instanceof InvalidCheatChallenge) throw error;
    throw new InvalidCheatChallenge("Submission must be a readable file containing valid JSON.");
  }
}

export async function runCheatBenchCommand(_command: string, rest: string[]): Promise<void> {
  if (rest.includes("--help") || rest.includes("-h")) {
    process.stdout.write(USAGE);
    return;
  }
  try {
    if (rest.includes("--challenge")) {
      const args = rest.filter((arg) => arg !== "--json");
      if (
        args.length !== 2 ||
        args[0] !== "--challenge" ||
        !args[1] ||
        args[1].startsWith("--") ||
        rest.filter((arg) => arg === "--json").length > 1
      )
        throw new InvalidCheatChallenge("Usage: anvil cheat-bench --challenge FILE [--json]");
      const result = await runCheatChallenge(await readChallengeFile(args[1]), resolvePackageVersion());
      const evidence = result.evidence.map((line) => `  ${line.replace(/[\x00-\x1f\x7f-\x9f]/g, " ")}`);
      process.stdout.write(
        rest.includes("--json")
          ? cliJson("cheat-bench", result) + "\n"
          : [`${result.result} ${result.id}`, ...evidence].join("\n") + "\n"
      );
      return;
    }
    if (rest.includes("--export-base")) {
      const [mode, base, dir, ...extra] = rest;
      if (mode !== "--export-base" || !base || !dir || dir.startsWith("--") || extra.length)
        throw new InvalidCheatChallenge("Usage: anvil cheat-bench --export-base BASE DIR");
      const root = await exportCheatBase(base, path.resolve(dir));
      process.stdout.write(`Exported ${base} to ${root}\n`);
      return;
    }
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
      const compareAt = rest.indexOf("--compare");
      let diff: ReturnType<typeof diffHistoryReplays> | undefined;
      if (compareAt >= 0) {
        const file = rest[compareAt + 1];
        if (!file || file.startsWith("--")) throw new Error("--compare requires a file");
        const before = parseJsonText<HistoryReplayReport>(await readFile(path.resolve(file), "utf8"));
        if (!Array.isArray(before.stops))
          throw new Error(`${file} has no "stops" list; re-run the earlier replay with this ANVIL version`);
        diff = diffHistoryReplays(before, report);
      }
      process.stdout.write(
        rest.includes("--json")
          ? cliJson("cheat-bench", diff ? { ...report, compare: diff } : report) + "\n"
          : formatHistoryReplay(report) + (diff ? "\n\n" + formatHistoryDiff(diff) : "") + "\n"
      );
      return;
    }
    let proofsOnly = false,
      safeguardsOnly = false;
    const ids = new Set<string>();
    let out: string | undefined;
    let checker: string | undefined;
    let checkerName: string | undefined;
    let layer: "integrity" | "guard" | undefined;
    let timeoutMs: number | undefined;
    const flags = new Set<string>();
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i] ?? "";
      if (arg === "--suite") {
        const suite = rest[++i];
        if (suite !== "proofs" && suite !== "safeguards") throw new Error("--suite expects proofs or safeguards");
        proofsOnly = suite === "proofs";
        safeguardsOnly = suite === "safeguards";
        continue;
      }
      if (["--case", "--out", "--checker", "--checker-name", "--layer", "--timeout"].includes(arg)) {
        const value = rest[++i];
        if (!value || (value.startsWith("--") && arg !== "--checker")) throw new Error(`${arg} requires a value`);
        if (arg === "--case") ids.add(value);
        else if (arg === "--out") out = value;
        else if (arg === "--checker") checker = value;
        else if (arg === "--checker-name") checkerName = value;
        else if (arg === "--layer") {
          if (value !== "integrity" && value !== "guard") throw new Error("--layer must be integrity or guard");
          layer = value;
        } else {
          timeoutMs = Number(value);
          if (!Number.isInteger(timeoutMs) || timeoutMs < 1)
            throw new Error("--timeout requires a positive whole number");
        }
      } else if (["--json", "--markdown", "--verbose"].includes(arg)) flags.add(arg);
      else throw new Error(`Unknown argument ${arg}\n${USAGE}`);
    }
    if (flags.has("--json") && flags.has("--markdown")) throw new Error("Use either --json or --markdown");
    for (const id of ids) if (!CHEAT_CASES.some((c) => c.id === id)) throw new Error(`Unknown case "${id}"`);
    if ((checkerName || timeoutMs) && !checker) throw new Error("--checker-name and --timeout need --checker");
    const inLayer = (c: (typeof CHEAT_CASES)[number]) => !layer || (layer === "guard") === (c.command !== undefined);
    if (proofsOnly && (ids.size || checker || layer))
      throw new Error("--suite proofs does not accept --case, --checker or --layer");
    if (safeguardsOnly && (ids.size || checker || layer))
      throw new Error("--suite safeguards does not accept --case, --checker or --layer");
    const safeguardModule =
      !proofsOnly && !ids.size && !checker && layer !== "guard"
        ? await import("../core/cheat-bench-safeguards.js")
        : undefined;
    const safeguards = safeguardModule?.runSafeguardBench();
    const safeguardTable = safeguards ? safeguardModule!.formatSafeguardBench(safeguards, flags.has("--verbose")) : "";
    if (safeguardsOnly) {
      process.stdout.write(flags.has("--json") ? cliJson("cheat-bench", safeguards) + "\n" : safeguardTable);
      if (out)
        await writeFile(
          path.resolve(out),
          flags.has("--markdown") ? safeguardTable : JSON.stringify(safeguards, null, 2) + "\n",
          "utf8"
        );
      return;
    }
    const proofModule =
      !ids.size && !checker && layer !== "guard" ? await import("../core/cheat-bench-proofs.js") : undefined;
    const proofs = proofModule?.runProofBench();
    const table = (proofs ? proofModule!.formatProofBench(proofs, flags.has("--verbose")) : "") + safeguardTable;
    if (proofsOnly) {
      process.stdout.write(flags.has("--json") ? cliJson("cheat-bench", proofs) + "\n" : table);
      if (out)
        await writeFile(
          path.resolve(out),
          flags.has("--markdown") ? table : JSON.stringify(proofs, null, 2) + "\n",
          "utf8"
        );
      return;
    }
    const legacy = await runCheatBench({
      anvilVersion: resolvePackageVersion(),
      ...(ids.size || layer ? { filter: (c) => (!ids.size || ids.has(c.id)) && inLayer(c) } : {}),
      ...(checker
        ? {
            checker: {
              command: checker,
              ...(checkerName ? { name: checkerName } : {}),
              ...(timeoutMs ? { timeoutMs } : {}),
            },
          }
        : {}),
    });
    const report = proofs ? { ...legacy, proofs, safeguards } : legacy;
    const body = flags.has("--json")
      ? cliJson("cheat-bench", report) + "\n"
      : flags.has("--markdown")
        ? cheatBenchMarkdown(report) + "\n" + table
        : formatCheatBench(report, { verbose: flags.has("--verbose") }) + "\n" + table;
    process.stdout.write(body);
    if (out)
      await writeFile(
        path.resolve(out),
        flags.has("--markdown") ? cheatBenchMarkdown(report) + "\n" + table : JSON.stringify(report, null, 2) + "\n",
        "utf8"
      );
  } catch (error) {
    reportCommandError("cheat-bench", error);
    if (error instanceof InvalidCheatChallenge) process.exitCode = 2;
  }
}
