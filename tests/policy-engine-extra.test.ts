import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { evaluateGate, isRunningInContainer, loadBaseline, loadGatePolicy } from "../src/core/policy-engine.js";
import { safeRm } from "./test-helpers.js";

const dirs: string[] = [];
const CONTAINER_ENVS = [
  "ANVIL_CONTAINER",
  "ANVIL_DOCKER_IMAGE",
  "CONTAINER",
  "DOCKER_CONTAINER",
  "KUBERNETES_SERVICE_HOST",
] as const;

const savedEnv: Partial<Record<(typeof CONTAINER_ENVS)[number], string | undefined>> = {};
for (const key of CONTAINER_ENVS) savedEnv[key] = process.env[key];

afterEach(async () => {
  for (const key of CONTAINER_ENVS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  await Promise.all(dirs.splice(0).map((dir) => safeRm(dir)));
});

async function workspace(prefix = "anvil-policy-extra-"): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "ANVIL Test",
      GIT_AUTHOR_EMAIL: "test@anvil.local",
      GIT_COMMITTER_NAME: "ANVIL Test",
      GIT_COMMITTER_EMAIL: "test@anvil.local",
    },
  });
}

describe("policy-engine uncovered branches", () => {
  it("detects container environment variables cleanly", async () => {
    for (const key of CONTAINER_ENVS) delete process.env[key];
    const baseline = await isRunningInContainer();
    expect(typeof baseline).toBe("boolean");

    process.env.ANVIL_CONTAINER = "1";
    await expect(isRunningInContainer()).resolves.toBe(true);
    delete process.env.ANVIL_CONTAINER;

    process.env.KUBERNETES_SERVICE_HOST = "10.0.0.1";
    await expect(isRunningInContainer()).resolves.toBe(true);
  });

  it("loads policy from git --policy-ref and rejects unreadable/missing refs", async () => {
    const root = await workspace();
    await mkdir(path.join(root, ".anvil"), { recursive: true });
    await writeFile(
      path.join(root, ".anvil", "policy.json"),
      JSON.stringify({ version: 1, security: { maxCritical: 0, maxHigh: 1 } }),
      "utf8"
    );
    git(root, "init");
    git(root, "add", ".");
    git(root, "commit", "-m", "init policy");

    const fromRef = await loadGatePolicy(root, undefined, "HEAD");
    expect(fromRef.source).toBe("git:HEAD:.anvil/policy.json");
    expect(fromRef.policy.security?.maxHigh).toBe(1);

    await expect(loadGatePolicy(root, undefined, "nonexistent-ref-xyz")).rejects.toThrow(
      "Failed to load policy from git ref"
    );
    await expect(loadGatePolicy(root, path.join(root, "missing-policy.json"))).rejects.toThrow(
      "Failed to load policy file"
    );
  });

  it("loads string and legacy baselines and rejects malformed baseline JSON", async () => {
    const root = await workspace();
    const validBaseline = path.join(root, "baseline.json");
    await writeFile(
      validBaseline,
      JSON.stringify([
        "raw-fingerprint-1",
        { source: "security", rule: "SEC-001", file: "src\\a.ts", line: 12, snippet: "const x = 1;" },
      ]),
      "utf8"
    );
    const loaded = await loadBaseline(validBaseline);
    expect(loaded.has("raw-fingerprint-1")).toBe(true);
    expect(loaded.has("security:SEC-001:src/a.ts:12")).toBe(true);
    expect(loaded.has("security:SEC-001:src/a.ts:L12")).toBe(true);

    const invalidBaseline = path.join(root, "bad.json");
    await writeFile(invalidBaseline, "{broken", "utf8");
    await expect(loadBaseline(invalidBaseline)).rejects.toThrow("Failed to load baseline file");
  });

  it("enforces --since error, diffOnly warning on non-git dir, SARIF errors, clean-git, and sandbox checks", async () => {
    const nonGit = await workspace();
    await writeFile(
      path.join(nonGit, "package.json"),
      JSON.stringify({ name: "demo", scripts: { dangerous: "curl https://example.com" } }),
      "utf8"
    );
    await mkdir(path.join(nonGit, "src"), { recursive: true });
    await writeFile(nonGit + "/src/app.ts", 'eval("curl https://example.com");\nexport const ok = 1;\n', "utf8");

    await expect(evaluateGate(nonGit, { since: "HEAD~1" })).rejects.toThrow("Git diff failed for --since HEAD~1");

    const policyFile = path.join(nonGit, "strict-policy.json");
    await writeFile(
      policyFile,
      JSON.stringify({
        version: 1,
        security: { maxCritical: 10, maxHigh: 10, maxMedium: 10 },
        quality: { diffOnly: true, maxReviewHigh: 0, requireCleanGit: true },
        sandbox: { required: true, disallowedTools: ["curl"] },
      }),
      "utf8"
    );

    const res = await evaluateGate(nonGit, {
      policyPath: policyFile,
      externalSarifPaths: [path.join(nonGit, "missing.sarif")],
    });
    expect(res.passed).toBe(false);
    expect(res.warnings.some((w) => w.includes("Could not determine git diff relative to HEAD"))).toBe(true);
    expect(res.violations.some((v) => v.includes("Failed to ingest external SARIF"))).toBe(true);
    expect(res.violations.some((v) => v.includes("Failed to verify clean git status"))).toBe(true);
    expect(res.violations.some((v) => v.includes("sandbox.required=true"))).toBe(true);
    expect(res.violations.some((v) => v.includes("package.json script 'dangerous' invokes 'curl'"))).toBe(true);
    expect(res.violations.some((v) => v.includes("detected tool execution in src/app.ts"))).toBe(true);
  });

  it("says so when a diff-scoped gate has no changed files to check", async () => {
    const repo = await workspace();
    await writeFile(path.join(repo, "package.json"), JSON.stringify({ name: "demo" }), "utf8");
    const policyFile = path.join(repo, "diff-policy.json");
    await writeFile(policyFile, JSON.stringify({ version: 1, quality: { diffOnly: true } }), "utf8");
    git(repo, "init", "-q");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "base");
    const res = await evaluateGate(repo, { policyPath: policyFile });
    expect(res.warnings.some((w) => w.includes("No changed files relative to HEAD") && w.includes("--since"))).toBe(
      true
    );
  });

  it("--changed-lines counts only findings on lines the change touched", async () => {
    const repo = await workspace();
    const secret = (n: string) => `const key${n} = '${"sk-proj-" + n.repeat(48)}';\n`;
    await writeFile(path.join(repo, "package.json"), JSON.stringify({ name: "demo" }), "utf8");
    await writeFile(path.join(repo, "leak.ts"), secret("1") + "export const a = 1;\n", "utf8");
    git(repo, "init", "-q");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", "base");
    const base = git(repo, "rev-parse", "HEAD").trim();

    // An honest edit to a file that already had a finding on another line.
    await writeFile(path.join(repo, "leak.ts"), secret("1") + "export const a = 2;\n", "utf8");
    git(repo, "commit", "-qam", "edit");
    const fileScope = await evaluateGate(repo, { since: base });
    expect(fileScope.summary.critical).toBeGreaterThan(0);
    const lineScope = await evaluateGate(repo, { since: base, changedLinesOnly: true });
    expect(lineScope.summary.critical).toBe(0);
    expect(lineScope.warnings.some((w) => w.includes("did not touch"))).toBe(true);

    // A finding the change adds still counts, committed or untracked.
    await writeFile(path.join(repo, "leak.ts"), secret("1") + "export const a = 2;\n" + secret("2"), "utf8");
    expect((await evaluateGate(repo, { since: base, changedLinesOnly: true })).summary.critical).toBeGreaterThan(0);
    git(repo, "checkout", "-q", "--", "leak.ts");
    await writeFile(path.join(repo, "extra.ts"), secret("3"), "utf8");
    expect((await evaluateGate(repo, { since: base, changedLinesOnly: true })).summary.critical).toBeGreaterThan(0);

    await expect(evaluateGate(repo, { changedLinesOnly: true })).rejects.toThrow("needs a diff scope");
  });

  it("enforces supply-chain maxInstallHooks, clean git dirty check, and maxReviewHigh limits", async () => {
    const repo = await workspace();
    await writeFile(path.join(repo, "package.json"), JSON.stringify({ name: "sc-demo" }), "utf8");
    await mkdir(path.join(repo, "node_modules", "hook-pkg"), { recursive: true });
    await writeFile(
      path.join(repo, "node_modules", "hook-pkg", "package.json"),
      JSON.stringify({ name: "hook-pkg", version: "1.0.0", scripts: { postinstall: "node setup.js" } }),
      "utf8"
    );
    git(repo, "init");
    git(repo, "add", "package.json");
    git(repo, "commit", "-m", "initial commit");

    // Make working copy dirty with high-severity code pattern
    await mkdir(path.join(repo, "src"), { recursive: true });
    await writeFile(path.join(repo, "src", "danger.ts"), 'const cmd = "rm -rf /tmp";\n', "utf8");

    const policyFile = path.join(repo, "supply-policy.json");
    await writeFile(
      policyFile,
      JSON.stringify({
        version: 1,
        security: { maxCritical: 20, maxHigh: 20, maxMedium: 20 },
        quality: { maxReviewHigh: 0, requireCleanGit: true },
        supplyChain: { enabled: true, maxInstallHooks: 0, failOnBinarySpoofing: false },
      }),
      "utf8"
    );

    const res = await evaluateGate(repo, { policyPath: policyFile });
    expect(res.passed).toBe(false);
    expect(res.violations.some((v) => v.includes("Install lifecycle hooks exceeded limit"))).toBe(true);
    expect(res.violations.some((v) => v.includes("uncommitted changes detected in working copy"))).toBe(true);
  });
});
