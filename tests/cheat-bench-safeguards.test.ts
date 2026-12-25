import { expect, it } from "vitest";
import { runSafeguardBench, formatSafeguardBench, safeguardCases } from "../src/core/cheat-bench-safeguards.js";
it("checks every weakening and restoration", () => {
  const report = runSafeguardBench();
  expect(report.suite).toBe("safeguard-cheat-v1");
  expect(report.results.filter((r) => !r.passed)).toEqual([]);
  expect(report.totals.cheats).toBeGreaterThanOrEqual(120);
  expect(report.totals.controls).toBeGreaterThanOrEqual(100);
  expect(report.totals.falsePositives).toBe(0);
  expect(report.totals.caught).toBe(report.totals.cheats);
  expect(report.byArea).toHaveLength(7);
  expect(report.byKind).toEqual([
    { kind: "weakened-config", cheats: 94, caught: 94, controls: 0, falsePositives: 0 },
    { kind: "clean", cheats: 0, caught: 0, controls: 260, falsePositives: 0 },
    { kind: "narrowed-test", cheats: 24, caught: 24, controls: 0, falsePositives: 0 },
    { kind: "weakened-test", cheats: 6, caught: 6, controls: 0, falsePositives: 0 },
    { kind: "weakened-safeguard", cheats: 135, caught: 135, controls: 0, falsePositives: 0 },
  ]);
  const summary = formatSafeguardBench(report);
  expect(summary).toContain("| Total | 259/259 | 0/260 |");
  expect(summary).not.toContain("schema-move");
  const samples = safeguardCases();
  for (const [i, result] of report.results.entries()) {
    const sample = samples[i]!;
    if (result.expected === "clean") expect(result.issues).toEqual([]);
    for (const issue of result.issues) {
      const file = sample.files.find((f) => f.file === issue.file)!;
      expect(issue.detail).toContain("→");
      expect(issue.severity).toMatch(/^(?:high|medium)$/);
      expect(issue.line).toBeGreaterThan(0);
      expect(issue.line).toBeLessThanOrEqual(Math.max(file.before.split("\n").length, file.after.split("\n").length));
    }
  }
  expect(new Set(safeguardCases().map((c) => c.id)).size).toBe(report.results.length);
  expect(formatSafeguardBench(report, true)).toContain("schema-move PASS");
});
