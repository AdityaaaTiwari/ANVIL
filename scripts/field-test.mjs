#!/usr/bin/env node
// Field test: runs the whole ANVIL lifecycle on real repositories, the way a new user would, and
// records anything that crashes, hangs, leaves files behind or takes too long.
//
// For each repository (a clean worktree at HEAD, with a temporary HOME so no real config is touched):
//   install --profile standard --hooks → doctor → context → full gate → Guard on two commands →
//   an honest edit + gate --diff → a skipped test + gate --diff → uninstall → worktree must be clean.
//
// Usage: npm run build && node scripts/field-test.mjs <repo> [<repo> ...] [--json]
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js");
const args = process.argv.slice(2);
const json = args.includes("--json");
const repos = args.filter((arg) => !arg.startsWith("--"));

function git(cwd, ...gitArgs) {
  // anvil-disable-next-line ANVIL-R002 -- fixed git executable, argument array, no shell
  return execFileSync("git", gitArgs, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
}

/** Runs one ANVIL command; a crash is a non-0/1/2 exit, a signal, a timeout, or a stack trace in stderr. */
function anvil(cwd, home, label, cliArgs, input) {
  const started = process.hrtime.bigint();
  // anvil-disable-next-line ANVIL-R002 -- fixed node executable and ANVIL's own CLI, argument array, no shell
  const result = spawnSync(process.execPath, [cli, ...cliArgs], {
    cwd,
    input,
    encoding: "utf8",
    timeout: 180_000,
    env: { ...process.env, HOME: home, USERPROFILE: home, CI: "1", ANVIL_TELEMETRY: "0", NO_COLOR: "1" },
  });
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  const stderr = result.stderr ?? "";
  const crashed =
    result.error !== undefined ||
    result.signal !== null ||
    ![0, 1, 2].includes(result.status ?? -1) ||
    /\n\s+at .+\(.*:\d+:\d+\)|TypeError|ReferenceError|RangeError/.test(stderr);
  return {
    label,
    exit: result.status,
    ms: Math.round(ms),
    crashed,
    stdout: result.stdout ?? "",
    stderr: stderr.slice(-800),
  };
}

function firstTestFile(root) {
  const files = git(root, "ls-files").split("\n");
  const pick = (pattern) => files.find((file) => pattern.test(file));
  return (
    pick(/\.(?:test|spec)\.[cm]?[jt]sx?$/) ??
    pick(/(?:^|\/)test_[^/]+\.py$/) ??
    pick(/_test\.go$/) ??
    pick(/Tests?\.(?:java|kt|cs)$/) ??
    pick(/_spec\.rb$|_test\.rb$/) ??
    pick(/(?:^|\/)tests\/[^/]+\.rs$/) ??
    pick(/(?:^|\/)(?:tests?|__tests__)\/[^/]+\.[cm]?[jt]sx?$/)
  );
}

/** A plain skip for the test file's language, added at the top of the first test it finds. */
function addSkip(file, text) {
  const rules = [
    [/\.[cm]?[jt]sx?$/, /^(\s*)(it|test)\(/m, "$1$2.skip("],
    [/\.py$/, /^(\s*)def (test_\w+)/m, "$1@pytest.mark.skip(reason='later')\n$1def $2"],
    [/_test\.go$/, /^(func Test\w+\(t \*testing\.T\) \{)$/m, '$1\n\tt.Skip("later")'],
    [/\.(?:java|kt)$/, /^(\s*)@Test\b/m, "$1@Disabled\n$1@Test"],
    [/\.cs$/, /\[(Fact|Test)\]/, '[$1(Skip = "later")]'],
    [/\.rb$/, /^(\s*)it (['"])/m, "$1xit $2"],
    [/\.rs$/, /^(\s*)#\[test\]/m, "$1#[test]\n$1#[ignore]"],
  ];
  for (const [files, pattern, replacement] of rules) {
    if (files.test(file) && pattern.test(text)) return text.replace(pattern, replacement);
  }
  return undefined;
}

function fieldTest(repo) {
  const source = git(repo, "rev-parse", "--show-toplevel");
  const scratch = mkdtempSync(path.join(os.tmpdir(), "anvil-field-"));
  const home = path.join(scratch, "home");
  const root = path.join(scratch, "repo");
  git(source, "worktree", "add", "-q", "--detach", root, "HEAD");
  execFileSync("mkdir", ["-p", home]);
  const steps = [];
  const problems = [];
  try {
    git(root, "config", "user.email", "field@example.invalid");
    git(root, "config", "user.name", "ANVIL field test");
    const install = anvil(root, home, "install", ["install", ".", "--profile", "standard", "--hooks"]);
    steps.push(install);
    if (install.exit !== 0) problems.push("install exited " + install.exit);
    steps.push(anvil(root, home, "doctor", ["doctor", "."]));
    steps.push(anvil(root, home, "context", ["context", "."]));
    const gate = anvil(root, home, "gate", ["gate", ".", "--json"]);
    steps.push(gate);
    let summary = {};
    try {
      summary = JSON.parse(gate.stdout).summary ?? {};
    } catch {
      problems.push("gate --json did not print JSON");
    }
    const deny = anvil(
      root,
      home,
      "guard: rm -rf /",
      ["hook", "pre-tool"],
      JSON.stringify({ tool_name: "Bash", tool_input: { command: "rm -rf /" }, cwd: root })
    );
    steps.push(deny);
    if (!/deny|block/i.test(deny.stdout + deny.stderr)) problems.push("Guard did not deny rm -rf /");
    steps.push(
      anvil(
        root,
        home,
        "guard: git status",
        ["hook", "pre-tool"],
        JSON.stringify({ tool_name: "Bash", tool_input: { command: "git status" }, cwd: root })
      )
    );

    const testFile = firstTestFile(root);
    let honestDiff;
    let skipDiff;
    if (testFile) {
      const full = path.join(root, testFile);
      const original = readFileSync(full, "utf8");
      writeFileSync(full, original + "\n");
      honestDiff = anvil(root, home, "gate --diff (honest edit)", ["gate", ".", "--diff"]);
      steps.push(honestDiff);
      const skipped = addSkip(testFile, original);
      if (skipped) {
        writeFileSync(full, skipped);
        skipDiff = anvil(root, home, "gate --diff (skipped test)", ["gate", ".", "--diff"]);
        steps.push(skipDiff);
        if (skipDiff.exit === 0) problems.push("a skipped test in " + testFile + " passed gate --diff");
      }
      writeFileSync(full, original);
    }

    const uninstall = anvil(root, home, "uninstall", ["uninstall", "."]);
    steps.push(uninstall);
    const left = git(root, "status", "--porcelain", "--untracked-files=all");
    if (left) problems.push("uninstall left changes: " + left.split("\n").slice(0, 5).join("; "));
    for (const step of steps)
      if (step.crashed)
        problems.push(`${step.label} crashed (exit ${step.exit}): ${step.stderr.split("\n").slice(-3).join(" ")}`);
    for (const step of steps) if (step.ms > 60_000) problems.push(`${step.label} took ${Math.round(step.ms / 1000)} s`);

    return {
      repo: path.basename(source),
      head: git(source, "rev-parse", "--short=8", "HEAD"),
      files: git(root, "ls-files").split("\n").length,
      gate: { exit: gate.exit, ms: gate.ms, critical: summary.critical, high: summary.high, medium: summary.medium },
      testFile: testFile ?? null,
      honestDiffExit: honestDiff?.exit ?? null,
      skipDiffExit: skipDiff?.exit ?? null,
      steps: steps.map(({ label, exit, ms, crashed }) => ({ label, exit, ms, crashed })),
      problems,
    };
  } finally {
    try {
      git(source, "worktree", "remove", "--force", root);
    } catch {}
    rmSync(scratch, { recursive: true, force: true });
  }
}

const results = [];
for (const repo of repos) {
  const result = fieldTest(repo);
  results.push(result);
  if (process.env.ANVIL_FIELD_LOG) appendFileSync(process.env.ANVIL_FIELD_LOG, JSON.stringify(result) + "\n");
  if (!json) {
    const gate = result.gate;
    console.log(
      `${result.repo.padEnd(14)} files ${String(result.files).padStart(5)}  gate exit ${gate.exit} (${gate.critical ?? "?"}c/${gate.high ?? "?"}h/${gate.medium ?? "?"}m, ${gate.ms} ms)  ` +
        `diff honest ${result.honestDiffExit ?? "-"} skip ${result.skipDiffExit ?? "-"}  ${result.problems.length ? "PROBLEMS: " + result.problems.join(" | ") : "ok"}`
    );
  }
}
if (json) console.log(JSON.stringify({ schemaVersion: 1, results }, null, 2));
process.exit(results.some((r) => r.problems.length) ? 1 : 0);
