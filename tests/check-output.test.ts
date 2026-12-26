import { it, expect, vi } from "vitest";
import { buildLastGateRecord } from "../src/core/last-gate.js";
import { checkDisplay, formatCheck } from "../src/commands/check.js";
import type { GateEvaluation } from "../src/core/policy-engine.js";
const whole = { scope: "all" as const, base: null, baseRef: null, files: 3 };
function evaluation(...levels: string[]) {
  return {
    passed: true,
    summary: { critical: 0, high: 0, medium: 0, low: 0 },
    warnings: [],
    securityReport: { findings: [] },
    activeFindings: levels.map((severity, i) => ({
      file: "a.ts",
      id: "rule" + i,
      message: "finding",
      line: i + 1,
      severity,
      source: "security",
      category: "quality",
    })),
  } as unknown as GateEvaluation;
}
it("counts displayed findings including low-confidence items outside policy totals", () => {
  const text = formatCheck(evaluation("low", "low", "low", "low", "low", "medium"), whole, ".");
  expect(text).toContain("low 4");
  expect(text).toContain("medium 1");
  expect(text.match(/\. LOW /g)).toHaveLength(4);
  expect(text).toContain("1 more");
});
it("indexes feedback in display order even when a later integrity finding bypasses the limit", () => {
  const e = evaluation("low", "high", "medium", "medium", "medium", "medium", "low");
  e.activeFindings[6]!.category = "test-integrity";
  const display = checkDisplay(e);
  const rows = buildLastGateRecord({ ...e, activeFindings: display.visible }).findings;
  expect(rows.map((r) => r.index)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(rows.map((r) => r.line)).toEqual([2, 3, 4, 5, 6, 7]);
  const text = formatCheck(e, whole, ".");
  for (const row of rows) expect(text).toMatch(new RegExp("^" + row.index + "[.] .*a[.]ts:" + row.line + "$", "m"));
  expect(text).toContain("feedback 1");
  expect(e.activeFindings[0]!.line).toBe(1);
});
it("reports repository totals separately from change verdicts", () => {
  for (const [levels, phrase] of [
    [[], "0 problems were"],
    [["low"], "1 problem was"],
    [["high", "low"], "2 problems were"],
  ] as const) {
    const text = formatCheck(evaluation(...levels), whole, ".");
    expect(text).toContain(phrase + " found in the repository");
    expect(text).not.toContain("this change");
  }
  expect(formatCheck(evaluation(), { ...whole, scope: "branch", base: "abc", baseRef: "main" }, ".")).toContain(
    "Nothing blocks this change"
  );
});
it("uses the npx package for follow-up commands only when invoked via npm exec", () => {
  try {
    const e = evaluation(...Array(6).fill("low"));
    vi.stubEnv("npm_command", "exec");
    const text = formatCheck(e, whole, ".");
    expect(text).toContain("npx -y anvil-engineering-workbench gate .");
    expect(text).toContain("npx -y anvil-engineering-workbench feedback 1");
    vi.stubEnv("npm_command", undefined);
    expect(formatCheck(e, whole, ".")).toContain("anvil feedback 1");
  } finally {
    vi.unstubAllEnvs();
  }
});
