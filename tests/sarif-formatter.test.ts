import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateSarif, importExternalSarif } from "../src/core/sarif-formatter.js";
import type { SecurityAuditReport } from "../src/core/security-scanner.js";
import type { CodeReviewReport } from "../src/core/code-review.js";

describe("SARIF v2.1.0 generation", () => {
  it("formats security findings and code review findings into standard SARIF JSON", () => {
    const mockSecurity: SecurityAuditReport = {
      scannedFiles: 5,
      durationMs: 12,
      passed: false,
      summary: { critical: 1, high: 0, medium: 0, low: 0, total: 1 },
      findings: [
        {
          id: "sec-1",
          severity: "critical",
          category: "secret",
          file: "src/config.ts",
          line: 14,
          rule: "AWS_ACCESS_KEY",
          description: "Potential hardcoded AWS Access Key ID found",
          remediation: "Move secrets to environment variables",
        },
      ],
    };

    const mockReview: CodeReviewReport = {
      root: "/mock/root",
      generatedAt: new Date().toISOString(),
      scope: "source-files",
      base: "HEAD",
      filesReviewed: ["src/app.ts"],
      warnings: [],
      summary: { high: 1, medium: 0, low: 0 },
      findings: [
        {
          ruleId: "ANVIL-R001",
          severity: "high",
          file: "src/app.ts",
          line: 42,
          title: "Dynamic code evaluation",
          evidence: "eval(userInput)", // anvil-disable-line ANVIL-R001
          recommendation: "Avoid evaluating generated strings",
          confidence: "heuristic",
        },
      ],
    };

    const sarifJson = generateSarif({
      securityReport: mockSecurity,
      reviewReport: mockReview,
    });

    const parsed = JSON.parse(sarifJson);
    expect(parsed.$schema).toContain("sarif-schema-2.1.0.json");
    expect(parsed.version).toBe("2.1.0");
    expect(parsed.runs.length).toBe(1);
    expect(parsed.runs[0].tool.driver.name).toBe("ANVIL");

    const results = parsed.runs[0].results;
    expect(results.length).toBe(2);

    // Finding 1: Security finding
    const secResult = results.find((r: any) => r.ruleId === "AWS_ACCESS_KEY");
    expect(secResult).toBeDefined();
    expect(secResult.level).toBe("error");
    expect(secResult.locations[0].physicalLocation.artifactLocation.uri).toBe("src/config.ts");
    expect(secResult.locations[0].physicalLocation.region.startLine).toBe(14);

    // Finding 2: Review finding
    const revResult = results.find((r: any) => r.ruleId === "ANVIL-R001");
    expect(revResult).toBeDefined();
    expect(revResult.level).toBe("error");
    expect(revResult.locations[0].physicalLocation.artifactLocation.uri).toBe("src/app.ts");
    expect(revResult.locations[0].physicalLocation.region.startLine).toBe(42);
  });

  it("exports inline suppressions with standard inSource SARIF metadata and justification", () => {
    const sarifJson = generateSarif({
      activeFindings: [],
      inlineSuppressions: [
        {
          file: "src/renderer.ts",
          line: 15,
          ruleId: "ANVIL-R003",
          type: "line",
          reason: "Safe sanitized template rendering",
        },
      ],
    });

    const parsed = JSON.parse(sarifJson);
    const results = parsed.runs[0].results;
    expect(results.length).toBe(1);

    const supResult = results[0];
    expect(supResult.ruleId).toBe("ANVIL-R003");
    expect(supResult.suppressions).toBeDefined();
    expect(supResult.suppressions.length).toBe(1);
    expect(supResult.suppressions[0].kind).toBe("inSource");
    expect(supResult.suppressions[0].status).toBe("accepted");
    expect(supResult.suppressions[0].justification).toBe("Safe sanitized template rendering");
    expect(supResult.locations[0].physicalLocation.artifactLocation.uri).toBe("src/renderer.ts");
    expect(supResult.locations[0].physicalLocation.region.startLine).toBe(15);
  });

  it("formats active findings across severities and optionally retains external suppressions", () => {
    const sarifJson = generateSarif({
      activeFindings: [
        {
          id: "SEC-HIGH",
          source: "security",
          severity: "high",
          confidence: "high",
          file: "src\\win\\secret.ts",
          line: 10,
          message: "Hardcoded token",
          fingerprint: "fp1",
        },
        {
          id: "SEC-MED",
          source: "security",
          severity: "medium",
          confidence: "medium",
          file: "src/med.ts",
          line: 0,
          message: "Weak hash",
          fingerprint: "fp2",
        },
        {
          id: "REV-LOW",
          source: "review",
          severity: "low",
          confidence: "low",
          file: "src/low.ts",
          line: 2,
          message: "Todo comment",
          fingerprint: "fp3",
        },
      ],
      suppressedFindings: [
        {
          id: "SEC-HIGH",
          source: "security",
          severity: "low",
          confidence: "low",
          file: "src/baselined.ts",
          line: 5,
          message: "Baselined low security finding",
          fingerprint: "fp4",
        },
      ],
      inlineSuppressions: [
        { file: "src\\a.ts", line: 3, ruleId: "ANVIL-R001", type: "line" },
        { file: "src/b.ts", line: 4, ruleId: "ANVIL-R004", type: "next-line" },
      ],
      filterSuppressed: false,
      version: "9.9.9",
    });

    const parsed = JSON.parse(sarifJson);
    expect(parsed.runs[0].tool.driver.version).toBe("9.9.9");
    const results = parsed.runs[0].results;
    expect(results).toHaveLength(6);
    expect(results[0].level).toBe("error");
    expect(results[0].locations[0].physicalLocation.artifactLocation.uri).toBe("src/win/secret.ts");
    expect(results[1].level).toBe("warning");
    expect(results[1].locations[0].physicalLocation.region.startLine).toBe(1);
    expect(results[2].level).toBe("note");
    expect(results[3].suppressions[0]).toMatchObject({ kind: "external", status: "accepted" });
    expect(results[4].level).toBe("error");
    expect(results[4].suppressions[0].justification).toContain("anvil-disable-line");
    expect(results[5].level).toBe("note");
  });

  it("filters or marks baseline-suppressed findings and inline suppressions in report mode", () => {
    const securityReport: SecurityAuditReport = {
      scannedFiles: 2,
      durationMs: 5,
      passed: false,
      summary: { critical: 0, high: 0, medium: 1, low: 1, total: 2 },
      findings: [
        {
          id: "s1",
          severity: "medium",
          category: "crypto",
          file: "src/a.ts",
          line: 8,
          rule: "WEAK_HASH",
          description: "MD5 used",
          remediation: "Use SHA-256",
        },
        {
          id: "s2",
          severity: "low",
          category: "",
          file: "src/b.ts",
          line: 1,
          rule: "LOW_NOTE",
          description: "",
          remediation: "",
        },
      ],
    };
    const reviewReport: CodeReviewReport = {
      root: "/r",
      generatedAt: "2026-01-01T00:00:00.000Z",
      scope: "source-files",
      base: "HEAD",
      filesReviewed: ["src/a.ts"],
      warnings: [],
      summary: { high: 0, medium: 1, low: 0 },
      findings: [
        {
          ruleId: "ANVIL-R002",
          severity: "medium",
          file: "src/a.ts",
          line: 9,
          title: "Unchecked exec",
          evidence: "exec()",
          recommendation: "Avoid shell",
          confidence: "high",
        },
      ],
      inlineSuppressions: [{ file: "src/c.ts", line: 12, ruleId: "ANVIL-R005", type: "file" }],
    };

    const suppressedFingerprints = new Set(["security:WEAK_HASH:src/a.ts:8", "review:ANVIL-R002:src/a.ts:9"]);
    const filtered = JSON.parse(
      generateSarif({ securityReport, reviewReport, suppressedFingerprints, filterSuppressed: true })
    );
    expect(filtered.runs[0].results.map((r: any) => r.ruleId)).toEqual(["LOW_NOTE", "ANVIL-R005"]);

    const kept = JSON.parse(
      generateSarif({ securityReport, reviewReport, suppressedFingerprints, filterSuppressed: false })
    );
    expect(kept.runs[0].results).toHaveLength(4);
    expect(kept.runs[0].results[0].suppressions[0].kind).toBe("external");
    expect(kept.runs[0].results[2].suppressions[0].kind).toBe("external");
  });

  it("registers driver rules for baseline-suppressed findings even when activeFindings is empty", () => {
    const parsed = JSON.parse(
      generateSarif({
        activeFindings: [],
        suppressedFindings: [
          {
            id: "BASELINED-ONLY-RULE",
            source: "review",
            severity: "high",
            confidence: "high",
            file: "src/legacy.ts",
            line: 0,
            message: "Suppressed finding from legacy file",
            fingerprint: "fp-baselined-only",
          },
        ],
        filterSuppressed: false,
      })
    );
    expect(parsed.runs[0].results.map((r: any) => r.ruleId)).toEqual(["BASELINED-ONLY-RULE"]);
    expect(parsed.runs[0].tool.driver.rules.map((r: any) => r.id)).toEqual(["BASELINED-ONLY-RULE"]);
    expect(parsed.runs[0].results[0].locations[0].physicalLocation.region.startLine).toBe(1);
  });
});

describe("external SARIF importer", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  it("imports external SARIF runs across error/warning/note levels and normalizes file URIs", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "anvil-sarif-import-"));
    dirs.push(dir);
    const sarifPath = path.join(dir, "external.sarif");
    await writeFile(
      sarifPath,
      JSON.stringify({
        runs: [
          {
            tool: { driver: { name: "Semgrep OSS!" } },
            results: [
              {
                ruleId: "hardcoded-secret-token",
                level: "error",
                message: { text: "Secret literal found" },
                locations: [
                  {
                    physicalLocation: {
                      artifactLocation: { uri: "file:///src\\auth.ts" },
                      region: { startLine: 14, snippet: { text: "  const t = 'x'  " } },
                    },
                  },
                ],
              },
              {
                ruleId: "sql-concat",
                level: "error",
                message: { text: "SQL concatenation" },
                locations: [
                  { physicalLocation: { artifactLocation: { uri: "src/db.ts" }, region: { startLine: 22 } } },
                ],
              },
              { level: "warning", locations: [{}] },
              { ruleId: "info-rule", level: "note" },
            ],
          },
        ],
      })
    );

    const imported = await importExternalSarif(sarifPath);
    expect(imported).toHaveLength(4);
    expect(imported[0]).toMatchObject({
      id: "hardcoded-secret-token",
      severity: "critical",
      category: "secret",
      file: "src/auth.ts",
      line: 14,
      fingerprint: expect.stringMatching(/^semgrep-?oss:hardcoded-secret-token:src\/auth\.ts:[a-f0-9]{16}$/),
    });
    expect(imported[1]).toMatchObject({
      severity: "high",
      category: "external-analysis",
      fingerprint: "semgreposs:sql-concat:src/db.ts:L22",
      legacyFingerprint: "semgreposs:sql-concat:src/db.ts:22",
    });
    expect(imported[2]).toMatchObject({
      id: "SARIF-EXTERNAL",
      severity: "medium",
      file: "unknown",
      line: 1,
    });
    expect(imported[3]?.severity).toBe("low");
  });

  it("throws descriptive errors for unreadable or invalid JSON external SARIF files", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "anvil-sarif-bad-"));
    dirs.push(dir);
    await expect(importExternalSarif(path.join(dir, "missing.sarif"))).rejects.toThrow(
      /Failed to read external SARIF file/
    );
    const badJson = path.join(dir, "bad.sarif");
    await writeFile(badJson, "{bad-json");
    await expect(importExternalSarif(badJson)).rejects.toThrow(/Failed to parse external SARIF JSON/);
  });
});
