#!/usr/bin/env node
/**
 * Summarise `anvil history --json` reports for the AI-commit study (docs/ai-commit-study.md).
 *
 * AI-marked and unmarked commits differ in how often they touch tests at all (unmarked commits
 * include dependency bumps and release commits), so besides "flagged / all commits" this prints
 * "flagged / commits that touched a test file" per group, with bot accounts (Dependabot, Renovate,
 * GitHub Actions…) left out of the unmarked group. Attribution is recomputed with the same
 * detectAgent() that `anvil history` uses.
 *
 * Build first (npm run build), then:
 *   node scripts/ai-commit-study.mjs <repo-dir> <history.json> [<repo-dir> <history.json> ...]
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { detectAgent, readCommits } from "../dist/core/history-audit.js";

const TEST_FILE =
  /(^|\/)(tests?|__tests__|spec|specs)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.(py|go)$|Tests?\.(java|kt|cs)$|_spec\.rb$/;
const BOT = /\[bot\]|dependabot|renovate|github-actions|release-please|changeset-bot/i;

function touchedTests(repo, limit) {
  // anvil-disable-next-line ANVIL-R002 -- fixed "git" binary with an argument array, no shell
  const out = execFileSync(
    "git",
    ["log", "--no-merges", "--max-parents=1", `--max-count=${limit}`, "--name-only", "--format=\x1e%H"],
    { cwd: repo, encoding: "utf8", maxBuffer: 1 << 30 }
  );
  const touches = new Map();
  for (const record of out.split("\x1e")) {
    const [sha, ...files] = record.trim().split("\n");
    if (sha)
      touches.set(
        sha.trim(),
        files.some((file) => TEST_FILE.test(file.trim()))
      );
  }
  return touches;
}

const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : "–");
const args = process.argv.slice(2);
const totals = { ai: { commits: 0, tests: 0, flagged: 0 }, unmarked: { commits: 0, tests: 0, flagged: 0 } };
const byAgent = new Map();
const lines = [
  "| Repository | AI-marked commits | touched tests | flagged | No-AI-mark commits (no bots) | touched tests | flagged |",
  "| --- | --- | --- | --- | --- | --- | --- |",
];
for (let i = 0; i < args.length; i += 2) {
  const repo = args[i];
  const report = JSON.parse(readFileSync(args[i + 1], "utf8"));
  const metas = await readCommits(repo, { limit: report.considered });
  const touches = touchedTests(repo, report.considered);
  const flagged = new Set(report.findings.filter((f) => f.integrity).map((f) => f.commit));
  const row = { ai: { commits: 0, tests: 0, flagged: 0 }, unmarked: { commits: 0, tests: 0, flagged: 0 } };
  for (const meta of metas) {
    const agent = detectAgent(meta);
    if (!agent && BOT.test(`${meta.author} ${meta.email}`)) continue;
    const group = row[agent ? "ai" : "unmarked"];
    group.commits += 1;
    if (touches.get(meta.commit)) group.tests += 1;
    if (flagged.has(meta.commit)) group.flagged += 1;
    if (agent) {
      const a = byAgent.get(agent) ?? { commits: 0, tests: 0, flagged: 0 };
      a.commits += 1;
      if (touches.get(meta.commit)) a.tests += 1;
      if (flagged.has(meta.commit)) a.flagged += 1;
      byAgent.set(agent, a);
    }
  }
  for (const key of ["ai", "unmarked"])
    for (const field of ["commits", "tests", "flagged"]) totals[key][field] += row[key][field];
  lines.push(
    `| ${report.repo} | ${row.ai.commits} | ${row.ai.tests} | ${row.ai.flagged} (${pct(row.ai.flagged, row.ai.tests)} of test-touching) | ${row.unmarked.commits} | ${row.unmarked.tests} | ${row.unmarked.flagged} (${pct(row.unmarked.flagged, row.unmarked.tests)}) |`
  );
}
lines.push(
  `| **Total** | **${totals.ai.commits}** | **${totals.ai.tests}** | **${totals.ai.flagged} (${pct(totals.ai.flagged, totals.ai.tests)})** | **${totals.unmarked.commits}** | **${totals.unmarked.tests}** | **${totals.unmarked.flagged} (${pct(totals.unmarked.flagged, totals.unmarked.tests)})** |`
);
console.log(lines.join("\n"));
console.log("\nBy agent:");
for (const [agent, a] of byAgent)
  console.log(`  ${agent}: ${a.commits} commits, ${a.tests} touched tests, ${a.flagged} flagged`);
