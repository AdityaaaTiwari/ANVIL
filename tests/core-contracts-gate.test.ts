import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const { evaluateGate, generateBaselineJson, generateSarif } = vi.hoisted(() => ({
  evaluateGate: vi.fn(),
  generateBaselineJson: vi.fn(() => '{"baseline":true}\n'),
  generateSarif: vi.fn(() => '{"version":"2.1.0"}\n'),
}));
vi.mock("../src/core/policy-engine.js", () => ({ evaluateGate, generateBaselineJson }));
vi.mock("../src/core/sarif-formatter.js", () => ({ generateSarif }));
import { runGate } from "../src/commands/gate.js";

const passing = () => ({
  passed: true,
  policySource: "default",
  baselineSource: "none",
  testsStatus: "not-configured",
  violations: [],
  warnings: [],
  summary: {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    suppressedByBaseline: 0,
    suppressedByDiff: 0,
    inlineSuppressions: 0,
  },
  activeFindings: [],
  suppressedFindings: [],
  inlineSuppressions: [],
  diffBase: undefined,
  testChanges: "not-checked",
  reviewReport: { filesReviewed: ["a.js"] },
});
let stdout: string[];
let stderr: string[];
let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "anvil-gate-contract-"));
  stdout = [];
  stderr = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    stdout.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    stderr.push(String(chunk));
    return true;
  });
  evaluateGate.mockReset().mockResolvedValue(passing());
  generateBaselineJson.mockClear();
  generateSarif.mockClear();
  process.exitCode = undefined;
});
afterEach(async () => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("runGate command contract", () => {
  it("prints help without evaluating", async () => {
    await runGate("gate", ["--help"]);
    expect(stdout.join("")).toContain("Usage: anvil gate");
    expect(evaluateGate).not.toHaveBeenCalled();
  });
  it("passes flags through, keeps stable JSON keys, and reports not-configured tests", async () => {
    await runGate("gate", [
      ".",
      "--json",
      "--fail-on-warnings",
      "--diff",
      "--changed-lines",
      "--supply-chain",
      "--skip-agent-config",
      "--policy",
      "policy.json",
      "--policy-ref",
      "HEAD",
      "--baseline",
      "base.json",
      "--since",
      "HEAD~1",
      "--min-confidence",
      "low",
      "--import-sarif",
      "one.sarif",
      "--import-sarif",
      "two.sarif",
    ]);
    expect(evaluateGate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        policyPath: "policy.json",
        policyRef: "HEAD",
        baselinePath: "base.json",
        failOnWarnings: true,
        diffOnly: true,
        changedLinesOnly: true,
        includeSupplyChain: true,
        skipAgentConfig: true,
        since: "HEAD~1",
        minConfidence: "low",
        externalSarifPaths: ["one.sarif", "two.sarif"],
      })
    );
    expect(Object.keys(JSON.parse(stdout.join("")))).toEqual([
      "schema",
      "anvilVersion",
      "gate",
      "target",
      "policySource",
      "baselineSource",
      "testsStatus",
      "testChanges",
      "violations",
      "warnings",
      "summary",
      "activeFindings",
      "suppressedFindings",
      "inlineSuppressions",
      "decision",
    ]);
    expect(JSON.parse(stdout.join("")).testsStatus).toBe("not-configured");
  });
  it("renders human output, writes baseline, SARIF and badge, and fails thresholds", async () => {
    const report = {
      ...passing(),
      passed: false,
      violations: ["too many findings"],
      warnings: ["advisory"],
      diffBase: "HEAD",
      summary: {
        ...passing().summary,
        critical: 1,
        medium: 2,
        suppressedByBaseline: 1,
        suppressedByDiff: 1,
        inlineSuppressions: 1,
        advisoryLowConfidence: 1,
      },
      activeFindings: [{ category: "test-integrity", id: "TI-1", file: "x", message: "bad" }],
    };
    evaluateGate.mockResolvedValue(report);
    await runGate("gate", [
      "--fail-on-warnings",
      "--generate-baseline",
      path.join(root, "out", "base.json"),
      "--sarif",
      path.join(root, "out", "report.sarif"),
      "--badge",
      path.join(root, "out", "badge.json"),
    ]);
    expect(process.exitCode).toBe(1);
    expect(stdout.join("")).toContain("missing test command");
    expect(stdout.join("")).toContain("Policy Violations:");
    expect(generateBaselineJson).toHaveBeenCalledWith(report.activeFindings);
    expect(generateSarif).toHaveBeenCalled();
  });
  it("writes JSON exports without mixing progress output and reports a passed badge", async () => {
    await runGate("gate", [
      "--json",
      "--generate-baseline",
      path.join(root, "base.json"),
      "--sarif",
      path.join(root, "a.sarif"),
      "--badge",
      path.join(root, "badge.json"),
    ]);
    expect(JSON.parse(stdout.join("")).gate).toBe("PASSED");
    expect(stdout.join("")).not.toContain("Exported");
  });
  it("reports policy errors as exit code 1", async () => {
    evaluateGate.mockRejectedValue(new Error("bad policy file"));
    await runGate("gate", ["--policy", "broken.json"]);
    expect(stderr.join("")).toContain("ANVIL gate check failed: bad policy file");
    expect(process.exitCode).toBe(1);
  });
});
