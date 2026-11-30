import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { analyzeChangeIntelligence } from "../src/core/change-intelligence.js";
import { safeRm } from "./test-helpers.js";
const exec = promisify(execFile);
let root = "";
afterEach(async () => {
  if (root) await safeRm(root);
  root = "";
});
describe("change risk intelligence", () => {
  it("combines changed files, downstream impact, structural hotspots and existing test candidates", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-change-risk-"));
    await mkdir(path.join(root, "src"), { recursive: true });
    await mkdir(path.join(root, "tests"), { recursive: true });
    await writeFile(path.join(root, "package.json"), JSON.stringify({ scripts: { test: "vitest run" } }));
    await writeFile(path.join(root, "src", "shared.ts"), "export const shared = 1;\n");
    await writeFile(
      path.join(root, "src", "consumer.ts"),
      "import { shared } from './shared';\nexport const value = shared;\n"
    );
    await writeFile(path.join(root, "tests", "shared.test.ts"), "import { shared } from '../src/shared';\n");
    await exec("git", ["init", "-q"], { cwd: root });
    await exec("git", ["config", "user.email", "anvil@example.test"], { cwd: root });
    await exec("git", ["config", "user.name", "ANVIL Test"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-qm", "baseline"], { cwd: root });
    await writeFile(path.join(root, "src", "shared.ts"), "export const shared = 2;\n");
    const report = await analyzeChangeIntelligence(root);
    expect(report.summary.changedFiles).toBe(1);
    expect(report.changes[0]?.file).toBe("src/shared.ts");
    expect(report.changes[0]?.affectedModules).toContain("src/consumer.ts");
    expect(
      report.changes[0]?.recommendedTests.some((item) => item.file === "tests/shared.test.ts" && item.exists)
    ).toBe(true);
    expect(report.overallRisk.score).toBeGreaterThanOrEqual(0);
    expect(report.warnings.some((item) => item.includes("not predictions of defects"))).toBe(true);
  });

  it("keeps each file's reasons and score to its own signals", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-change-risk-"));
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(root, "src", "a.ts"), "export const a = 1;\n");
    await writeFile(path.join(root, "src", "old.ts"), "export const old = 1;\n");
    await exec("git", ["init", "-q"], { cwd: root });
    await exec("git", ["config", "user.email", "anvil@example.test"], { cwd: root });
    await exec("git", ["config", "user.name", "ANVIL Test"], { cwd: root });
    await exec("git", ["add", "."], { cwd: root });
    await exec("git", ["commit", "-qm", "baseline"], { cwd: root });
    await writeFile(path.join(root, "src", "a.ts"), "export const a = 2;\n");
    await exec("git", ["rm", "-q", "src/old.ts"], { cwd: root });
    const report = await analyzeChangeIntelligence(root);
    const a = report.changes.find((item) => item.file === "src/a.ts");
    const old = report.changes.find((item) => item.file === "src/old.ts");
    expect(a?.reasons.some((reason) => reason.includes("old.ts"))).toBe(false);
    expect(old?.reasons).toContain("Tracked file deleted: src/old.ts");
    expect(report.overallRisk.reasons).toContain("Tracked file deleted: src/old.ts");
  });
});
