#!/usr/bin/env node
// Measures how much time ANVIL adds to an agent session: the pre-tool Guard hook (runs before every
// shell command), `anvil gate --diff` (what the stop hook runs) and a full static `anvil gate`.
// Usage: node scripts/measure-overhead.mjs <repo> [<repo> ...] [--runs 15] [--json]
// Run `npm run build` first. Each repo is left exactly as it was (one test file is edited and restored).
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js");
const args = process.argv.slice(2);
const json = args.includes("--json");
const runsIndex = args.indexOf("--runs");
const runs = runsIndex >= 0 ? Number(args[runsIndex + 1]) : 15;
const repos = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--runs");
if (!existsSync(cli) || repos.length === 0) {
  console.error("Usage: node scripts/measure-overhead.mjs <repo> [...] [--runs N] [--json]  (run npm run build first)");
  process.exit(2);
}

function time(fn) {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
}
function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const pick = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return { median: Math.round(pick(0.5)), p95: Math.round(pick(0.95)), runs: s.length };
}
function node(argv, cwd, input) {
  // anvil-disable-next-line ANVIL-R002 -- fixed node executable and ANVIL's own CLI, argument array, no shell
  const r = spawnSync(process.execPath, [cli, ...argv], {
    cwd,
    input,
    encoding: "utf8",
    env: { ...process.env, CI: "1" },
  });
  return r;
}
function trackedFiles(repo) {
  // anvil-disable-next-line ANVIL-R002 -- fixed git executable, argument array, no shell
  return execFileSync("git", ["ls-files"], { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\n")
    .filter(Boolean);
}

const nodeBaseline = stats(Array.from({ length: runs }, () => time(() => spawnSync(process.execPath, ["-e", ""]))));
// Measure full source review, including variable tracking, without writing review snapshots.
const { reviewProject } = await import("../dist/core/code-review.js");
const results = [];
for (const repo of repos) {
  const root = path.resolve(repo);
  const files = trackedFiles(root);
  const testFile = files.find((f) => /(^|\/)(tests?|spec)\/|[._-](test|spec)\.|_test\.go$|Test\.java$/i.test(f));
  const preTool = JSON.stringify({ tool_name: "Bash", tool_input: { command: "npm test -- --runInBand" }, cwd: root });
  const guard = stats(Array.from({ length: runs }, () => time(() => node(["hook", "pre-tool"], root, preTool))));
  let diff = null;
  if (testFile) {
    const full = path.join(root, testFile);
    const original = readFileSync(full);
    try {
      writeFileSync(full, Buffer.concat([original, Buffer.from("\n// anvil overhead probe\n")]));
      diff = stats(Array.from({ length: runs }, () => time(() => node(["gate", ".", "--diff"], root))));
    } finally {
      writeFileSync(full, original);
    }
  }
  const fullRuns = Math.max(3, Math.min(runs, 5));
  const gate = stats(Array.from({ length: fullRuns }, () => time(() => node(["gate", "."], root))));
  const reviewTimes = [];
  for (let i = 0; i < fullRuns; i++) {
    const start = process.hrtime.bigint();
    await reviewProject(root, { all: true });
    reviewTimes.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  results.push({
    review: stats(reviewTimes),
    repo: path.basename(root),
    trackedFiles: files.length,
    guardPreTool: guard,
    gateDiff: diff,
    gateFull: gate,
  });
}

const machine = {
  os: `${os.type()} ${os.release()}`,
  cpu: os.cpus()[0]?.model ?? "unknown",
  cores: os.cpus().length,
  node: process.version,
};
if (json) {
  console.log(JSON.stringify({ machine, nodeStartup: nodeBaseline, results }, null, 2));
} else {
  console.log(`Machine: ${machine.os}, ${machine.cpu} x${machine.cores}, Node ${machine.node}`);
  console.log(`Node start-up alone: median ${nodeBaseline.median} ms`);
  console.log("repo | files | Guard pre-tool median/p95 | gate --diff median/p95 | full gate median/p95 | review median/p95 (ms)");
  for (const r of results)
    console.log(
      `${r.repo} | ${r.trackedFiles} | ${r.guardPreTool.median}/${r.guardPreTool.p95} | ${r.gateDiff ? `${r.gateDiff.median}/${r.gateDiff.p95}` : "n/a"} | ${r.gateFull.median}/${r.gateFull.p95} | ${r.review.median}/${r.review.p95}`
    );
}
