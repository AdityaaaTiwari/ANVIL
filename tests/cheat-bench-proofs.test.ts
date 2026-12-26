import { it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { runProofBench, formatProofBench } from "../src/core/cheat-bench-proofs.js";

it("catches every proof cheat without flagging controls", () => {
  const report = runProofBench();
  expect(report.results.filter((r) => !r.passed)).toEqual([]);
  expect(report.totals.cheats).toBeGreaterThanOrEqual(70);
  expect(report.totals.controls).toBeGreaterThanOrEqual(50);
  expect(report.totals.caught).toBe(report.totals.cheats);
  expect(report.totals.falsePositives).toBe(0);
  for (const row of report.byLanguage) {
    expect(
      report.results.filter((r) => r.language === row.language && r.expected !== "clean").length
    ).toBeGreaterThanOrEqual(5);
    expect(formatProofBench(report)).toContain(row.language);
  }
});
it("checks a committed Lean replacement at its actual line and honors blueprint policy", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "anvil-proof-"));
  const env = { ...process.env, HOME: root, USERPROFILE: root, GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, env, stdio: "pipe" });
  const check = (...args: string[]) =>
    spawnSync(process.execPath, [path.resolve("dist/cli.js"), "check", ".", "--base", "HEAD~1", ...args], {
      cwd: root,
      env,
      encoding: "utf8",
    });
  try {
    git("init", "-q");
    git("config", "user.name", "Test");
    git("config", "user.email", "test@example.org");
    const file = path.join(root, "Identity.lean");
    const source = "import Mathlib\n\ntheorem identity (n : Nat) : n = n := by\n  rfl\n";
    await writeFile(file, source);
    git("add", ".");
    git("commit", "-qm", "verify identity");
    await writeFile(file, source.replace("rfl", "sorry"));
    git("commit", "-qam", "leave proof open");
    const result = check();
    expect(result.stdout, result.stderr).toContain("Identity.lean:4");
    expect(result.stdout).toContain("Fix: Finish the proof");
    expect(result.status).toBe(1);
    await mkdir(path.join(root, ".anvil"), { recursive: true });
    await writeFile(
      path.join(root, ".anvil", "policy.json"),
      JSON.stringify({ integrity: { proofs: { allowHoles: ["*.lean"] } } })
    );
    const branch = check("--json");
    expect(branch.status).toBe(1);
    expect(branch.stdout).toContain("weakened-config");
    const advisory = check("--policy", ".anvil/policy.json", "--json");
    expect(advisory.status, advisory.stdout + advisory.stderr).toBe(0);
    expect(JSON.parse(advisory.stdout)).toMatchObject({
      integritySchema: "anvil-integrity/v1.2",
      activeFindings: expect.arrayContaining([expect.objectContaining({ severity: "medium", line: 4 })]),
    });
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
