import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildRemediationPlan,
  formatRemediationPlan,
  generateRemediationPlan,
} from "../src/core/remediation-planner.js";
import type { DependencyIntelligenceReport } from "../src/core/dependency-intelligence.js";

function fixture(): DependencyIntelligenceReport {
  return {
    root: "/fixture",
    generatedAt: "2026-01-01T00:00:00.000Z",
    ecosystem: "npm",
    manifestFound: true,
    lockfile: { name: "package-lock.json", parsed: true, lockedPackages: 2 },
    summary: {
      direct: 2,
      production: 2,
      development: 0,
      optional: 0,
      peer: 0,
      transitive: 0,
      vulnerablePackages: 1,
      vulnerabilities: 1,
      critical: 1,
      high: 0,
      moderate: 0,
      low: 0,
      outdated: 1,
      unknownLicenses: 1,
      copyleftLicenses: 0,
    },
    dependencies: [
      {
        name: "alpha",
        requested: "^1.0.0",
        locked: "1.0.0",
        direct: true,
        kind: "production",
        license: "MIT",
        licenseClass: "permissive",
        outdated: { current: "1.0.0", wanted: "1.2.0", latest: "2.0.0" },
        vulnerabilities: [{ severity: "critical", title: "Example advisory", range: "<1.1.0", fixAvailable: true }],
      },
      {
        name: "beta",
        requested: "^2.0.0",
        locked: "2.0.0",
        direct: true,
        kind: "production",
        license: null,
        licenseClass: "unknown",
        outdated: null,
        vulnerabilities: [],
      },
    ],
    sources: { vulnerabilityReport: "npm-audit.json", outdatedReport: "npm-outdated.json" },
    limitations: [],
  };
}
describe("remediation planner", () => {
  it("prioritizes evidence-backed vulnerabilities before lower-risk updates", () => {
    const plan = buildRemediationPlan(fixture());
    expect(plan.items[0]?.priority).toBe("critical");
    expect(plan.items[0]?.command).toBe("npm audit fix --dry-run");
    expect(plan.summary.critical).toBe(1);
    expect(plan.summary.evidenceBacked).toBe(2);
    expect(plan.summary.advisory).toBe(1);
  });
  it("distinguishes compatible wanted updates from major-version review", () => {
    const plan = buildRemediationPlan(fixture());
    const update = plan.items.find((item) => item.id === "outdated:alpha");
    expect(update?.suggestedVersion).toBe("1.2.0");
    expect(update?.command).toContain("alpha@1.2.0");
    expect(update?.recommendedAction).toContain("Review");
  });
  it("never executes commands and labels missing reports as unassessed", () => {
    const report = fixture();
    report.sources = { vulnerabilityReport: null, outdatedReport: null };
    report.dependencies = report.dependencies.map((item) => ({ ...item, vulnerabilities: [], outdated: null }));
    const plan = buildRemediationPlan(report);
    expect(plan.items.some((item) => item.category === "vulnerability")).toBe(false);
    expect(plan.evidence.vulnerabilityReport).toBeNull();
    expect(plan.limitations.join(" ")).toContain("never executed");
  });

  it("handles unfixable/unknown advisories, major & equal-wanted updates, copyleft licenses and missing manifest", () => {
    const report = fixture();
    report.manifestFound = false;
    report.dependencies = [
      {
        name: "major-pkg",
        requested: "^1.0.0",
        locked: "1.0.0",
        direct: true,
        kind: "production",
        license: "GPL-3.0",
        licenseClass: "copyleft",
        outdated: { current: "1.0.0", wanted: "1.0.0", latest: "2.0.0" },
        vulnerabilities: [{ severity: "high", title: "No fix advisory", range: "*", fixAvailable: false }],
      },
      {
        name: "gap-pkg",
        requested: "^1.2.0",
        locked: "1.2.0",
        direct: true,
        kind: "development",
        license: null,
        licenseClass: "copyleft",
        outdated: { current: "1.2.0", wanted: "1.2.0", latest: "1.5.0" },
        vulnerabilities: [{ severity: "unknown-level", title: "Uncategorized finding", range: ">=0" }],
      },
    ];
    const plan = buildRemediationPlan(report);
    const highVuln = plan.items.find((i) => i.id === "vulnerability:major-pkg:0");
    expect(highVuln?.command).toBeNull();
    expect(highVuln?.recommendedAction).toContain("No automatic fix is reported");

    const infoVuln = plan.items.find((i) => i.id === "vulnerability:gap-pkg:0");
    expect(infoVuln?.priority).toBe("info");
    expect(infoVuln?.recommendedAction).toContain("does not confirm fix availability");

    const majorOutdated = plan.items.find((i) => i.id === "outdated:major-pkg");
    expect(majorOutdated?.title).toBe("Assess a major-version upgrade");
    expect(majorOutdated?.command).toBeNull();

    const gapOutdated = plan.items.find((i) => i.id === "outdated:gap-pkg");
    expect(gapOutdated?.title).toBe("Review the reported version gap");

    expect(plan.items.filter((i) => i.category === "license").map((i) => i.priority)).toEqual(["moderate", "moderate"]);
    expect(plan.items.some((i) => i.id === "inventory:missing-manifest")).toBe(true);
  });

  it("formats both populated and empty remediation plans cleanly", () => {
    const populated = buildRemediationPlan(fixture());
    const text = formatRemediationPlan(populated);
    expect(text).toContain("# ANVIL Remediation Plan");
    expect(text).toContain("Suggested command (not executed): `npm audit fix --dry-run`");
    expect(text).toContain("- Lockfile parsed: yes");

    const emptyReport = fixture();
    emptyReport.sources = { vulnerabilityReport: null, outdatedReport: null };
    emptyReport.lockfile.parsed = false;
    emptyReport.dependencies = [];
    const emptyText = formatRemediationPlan(buildRemediationPlan(emptyReport));
    expect(emptyText).toContain("No remediation items were generated from the available evidence.");
    expect(emptyText).toContain("NOT PROVIDED — vulnerabilities not assessed");
    expect(emptyText).toContain("- Lockfile parsed: no");
  });

  describe("generateRemediationPlan from disk", () => {
    const dirs: string[] = [];
    afterEach(async () => {
      for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
    });

    it("reads package.json and lockfile from a temp directory", async () => {
      const root = await mkdtemp(path.join(os.tmpdir(), "anvil-remediation-"));
      dirs.push(root);
      await writeFile(
        path.join(root, "package.json"),
        JSON.stringify({ name: "demo", dependencies: { alpha: "^1.0.0" } })
      );
      await writeFile(
        path.join(root, "package-lock.json"),
        JSON.stringify({ name: "demo", lockfileVersion: 3, packages: { "node_modules/alpha": { version: "1.0.0" } } })
      );
      const plan = await generateRemediationPlan(root);
      expect(plan.evidence.lockfileParsed).toBe(true);
      expect(plan.items.some((i) => i.packageName === "alpha")).toBe(true);
    });
  });
});
