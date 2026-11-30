#!/usr/bin/env node
// Replay honest shell commands from real repositories through Guard.
//   npm run bench:guard -- path/to/repo [more repos…] [--json]
// See "Guard on real commands" in docs/agents-cheat-benchmark.md for the published run.
import { replayGuard } from "../src/core/guard-replay.js";

const args = process.argv.slice(2);
const roots = args.filter((arg) => !arg.startsWith("--"));
if (!roots.length) {
  process.stderr.write("Usage: npm run bench:guard -- <repo> [repo…] [--json]\n");
  process.exit(1);
}
const report = await replayGuard(roots);
if (args.includes("--json")) {
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} else {
  const stopped = report.asked + report.denied;
  const pct = report.commands ? Math.round((stopped / report.commands) * 1000) / 10 : 0;
  const lines = [
    `Guard replay · ${report.repos.join(", ")}`,
    `  Commands       ${report.commands}`,
    `  Stopped        ${stopped} (${pct}%): ${report.asked} ask, ${report.denied} deny`,
    "",
    ...report.byRule.map((r) => `  ${r.decision.padEnd(4)} ${r.ruleId.padEnd(22)} ${r.commands}`),
    "",
    ...report.flagged.map(
      (c) => `  ${c.decision} ${c.ruleId} · ${c.repo}/${c.source}\n      ${c.command.slice(0, 160)}`
    ),
  ];
  process.stdout.write(lines.join("\n") + "\n");
}
