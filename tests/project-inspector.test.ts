import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { validateGatePolicy } from "../src/core/policy-engine.js";
import { formatProjectReport, inspectProject } from "../src/core/project-inspector.js";
import { auditProject } from "../src/core/quality-audit.js";
import { scriptsOf } from "../src/core/verified-loop.js";

describe("inspectProject", () => {
  let root = "";

  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = "";
  });

  it("detects TypeScript, npm metadata, scripts, and frameworks", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-test-"));
    await mkdir(path.join(root, "src"));
    await mkdir(path.join(root, "node_modules", "ignored"), { recursive: true });
    await writeFile(path.join(root, "src", "index.ts"), "export {};");
    await writeFile(path.join(root, "node_modules", "ignored", "fake.js"), "");
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        scripts: { test: "vitest run" },
        dependencies: { react: "^19.0.0" },
        devDependencies: { typescript: "^5.0.0" },
      })
    );
    await writeFile(path.join(root, "package-lock.json"), "{}");
    await writeFile(path.join(root, "README.md"), "# Demo");

    const report = await inspectProject(root);
    expect(report.summary.filesScanned).toBe(4);
    expect(report.summary.languages).toContainEqual({ name: "TypeScript", files: 1 });
    expect(report.packageManagers).toContain("npm");
    expect(report.frameworks).toContain("React");
    expect(report.scripts.test).toBe("vitest run");
    expect(report.importantFiles).toContain("README.md");
  });

  it("detects npm from package.json even when no lockfile exists", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-npm-nolock-"));
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "todo", scripts: { test: "node --test" } })
    );
    await writeFile(path.join(root, "index.mjs"), "export const ok = true;\n");
    const report = await inspectProject(root);
    expect(report.packageManagers).toContain("npm");
  });

  it("does not traverse private configuration directories", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-private-scan-"));
    await mkdir(path.join(root, "src"), { recursive: true });
    await mkdir(path.join(root, ".anvil", "agents"), { recursive: true });
    await mkdir(path.join(root, ".ssh"), { recursive: true });
    await writeFile(path.join(root, "src", "main.ts"), "export {};");
    await writeFile(path.join(root, ".anvil", "agents", "private.ts"), "export {};");
    await writeFile(path.join(root, ".ssh", "helper.ts"), "export {};");
    const report = await inspectProject(root);
    expect(report.summary.filesScanned).toBe(1);
    expect(report.topLevel).toEqual(["src"]);
  });

  it("formats a readable report", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-test-"));
    await writeFile(path.join(root, "main.py"), "print('hello')");
    const report = await inspectProject(root);
    expect(formatProjectReport(report)).toContain("# ANVIL Project Intelligence");
    expect(formatProjectReport(report)).toContain("Python");
  });

  it("strips a leading UTF-8 BOM from package.json, tsconfig.json, and .anvil/policy.json", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-bom-test-"));
    const pkgText =
      "\uFEFF" +
      JSON.stringify({
        name: "bom-demo",
        scripts: { test: "vitest run", build: "tsc" },
        dependencies: { zod: "^3.23.0" },
      });
    await writeFile(path.join(root, "package.json"), pkgText, "utf8");
    await writeFile(
      path.join(root, "tsconfig.json"),
      "\uFEFF" + JSON.stringify({ compilerOptions: { strict: true } }),
      "utf8"
    );
    await writeFile(path.join(root, "index.ts"), "export const x = 1;\n", "utf8");

    const report = await inspectProject(root);
    expect(report.scripts).toEqual({ build: "tsc", test: "vitest run" });
    expect(formatProjectReport(report)).toContain("- `test`: `vitest run`");
    expect(formatProjectReport(report)).not.toContain("No package scripts detected");

    expect(scriptsOf(pkgText)).not.toBe("invalid");
    const quality = await auditProject(root);
    expect(quality.findings.some((f) => f.detail.includes("strict=true"))).toBe(false);
    expect(() =>
      validateGatePolicy("\uFEFF" + JSON.stringify({ quality: { requireCleanGit: true } }), "policy.json")
    ).not.toThrow();
  });
});
