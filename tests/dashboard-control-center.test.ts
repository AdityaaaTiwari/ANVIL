import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SHIELD_RULES } from "../src/core/anvil-shield.js";
import { HARNESS_CAPABILITIES } from "../src/core/harness-capabilities.js";
import { buildControlCenter } from "../src/core/dashboard/control-center.js";
import { renderDashboardPage } from "../src/core/dashboard/page.js";
import { safeRm } from "./test-helpers.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => safeRm(directory)));
});

async function workspace(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "anvil-control-center-"));
  directories.push(directory);
  return directory;
}

describe("dashboard control center data", () => {
  it("reports real values and null where there is no data yet", async () => {
    const root = await workspace();
    const data = await buildControlCenter(root, "v1.2.3");
    expect(data.benchmarks).toEqual({ suites: 0, trials: 0, passed: 0, passRate: null });
    expect(data.loops).toEqual({ total: 0, passed: 0, failed: 0, latest: null });
    expect(data.shieldRules).toBe(Object.keys(SHIELD_RULES).length);
    expect(data.harnessTargets).toBe(HARNESS_CAPABILITIES.length);
    expect(data.stopGateSeconds).toBe(180);
    expect(data.scorecard?.max).toBeGreaterThan(0);
    expect(data.scorecard?.categories.length).toBeGreaterThan(0);
  });

  it("reads the stop-gate timeout from the project's hook config", async () => {
    const root = await workspace();
    await mkdir(path.join(root, ".anvil"), { recursive: true });
    await writeFile(
      path.join(root, ".anvil", "harness-hooks.json"),
      JSON.stringify({ verifyOnStop: { scripts: ["test"], timeoutMs: 90_000 } })
    );
    expect((await buildControlCenter(root, "1.0.0")).stopGateSeconds).toBe(90);
  });

  it("no longer ships made-up metrics in the page", () => {
    const html = renderDashboardPage("1.0.0");
    for (const fake of ["95/100", "98.4%", "142 PRs", "12 Blocked", "320ms", "9 AI Tools", "180s Gate", "16 Rules"]) {
      expect(html).not.toContain(fake);
    }
    expect(html).toContain('id="controlBenchmarkRate"');
    expect(html).toContain("illustration, not live data");
  });
});
