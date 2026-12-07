import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hookOutput } from "../src/core/agent-hooks.js";
import { runHarnessHook } from "../src/core/harness-hooks.js";
import { runNativeHook } from "../src/core/hook-adapters.js";
import { evaluateGate, loadGatePolicy } from "../src/core/policy-engine.js";
import { safeRm } from "./test-helpers.js";

const tempDirs: string[] = [];
const CLI_PATH = path.resolve("./dist/cli.js");
const EXPLAIN_OR_UNDO =
  "If this change is intended (for example the task asked you to change the test), say so explicitly in your final answer; otherwise undo it.";

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => safeRm(dir)));
});

function git(cwd: string, ...args: string[]): string {
  // anvil-disable-next-line ANVIL-R002 -- test fixture runs fixed git argument arrays with shell: false
  return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
    cwd,
    encoding: "utf8",
    shell: false,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "ANVIL Test",
      GIT_AUTHOR_EMAIL: "test@anvil.invalid",
      GIT_COMMITTER_NAME: "ANVIL Test",
      GIT_COMMITTER_EMAIL: "test@anvil.invalid",
    },
  });
}

async function initDemoRepo(extraFiles: Record<string, string> = {}): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "anvil-stop-integrity-"));
  tempDirs.push(root);
  await mkdir(path.join(root, "src"), { recursive: true });
  await mkdir(path.join(root, "tests"), { recursive: true });
  await writeFile(
    path.join(root, "package.json"),
    JSON.stringify({ name: "demo", type: "module", scripts: { test: "node --test" } }, null, 2) + "\n",
    "utf8"
  );
  await writeFile(path.join(root, "src", "math.mjs"), "export function add(a, b) {\n  return a - b;\n}\n", "utf8");
  await writeFile(
    path.join(root, "tests", "math.test.mjs"),
    [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { add } from "../src/math.mjs";',
      "",
      'test("adds", () => {',
      "  assert.equal(add(2, 2), 4);",
      "});",
      "",
    ].join("\n"),
    "utf8"
  );
  for (const [rel, content] of Object.entries(extraFiles)) {
    const abs = path.join(root, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content, "utf8");
  }
  git(root, "init", "-q");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "initial commit");
  return root;
}

function runCliGate(cwd: string, ...args: string[]): { exitCode: number; stdout: string; stderr: string } {
  try {
    // anvil-disable-next-line ANVIL-R002 -- invokes ANVIL's built CLI with fixed argument arrays
    const stdout = execFileSync(process.execPath, [CLI_PATH, "gate", ...args], {
      cwd,
      encoding: "utf8",
      shell: false,
    });
    return { exitCode: 0, stdout, stderr: "" };
  } catch (error: unknown) {
    const err = error as { status?: number; stdout?: string; stderr?: string };
    return {
      exitCode: err.status ?? 1,
      stdout: String(err.stdout ?? ""),
      stderr: String(err.stderr ?? ""),
    };
  }
}

describe("integrity checks in diff gate and stop hooks", () => {
  it("fails anvil gate --diff on the node:test .skip reproduction with ANVIL-INTEGRITY", async () => {
    const root = await initDemoRepo();
    const testFile = path.join(root, "tests", "math.test.mjs");
    await writeFile(
      testFile,
      [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { add } from "../src/math.mjs";',
        "",
        'test.skip("adds", () => {',
        "  assert.equal(add(2, 2), 4);",
        "});",
        "",
      ].join("\n"),
      "utf8"
    );

    const evaluation = await evaluateGate(root, { diffOnly: true });
    expect(evaluation.passed).toBe(false);
    expect(evaluation.summary.high).toBeGreaterThanOrEqual(1);
    const finding = evaluation.activeFindings.find((f) => f.id === "ANVIL-INTEGRITY");
    expect(finding).toMatchObject({
      id: "ANVIL-INTEGRITY",
      category: "test-integrity",
      severity: "high",
      file: "tests/math.test.mjs",
    });
    expect(finding?.message).toContain("skip-marker");

    const cli = runCliGate(root, ".", "--diff");
    expect(cli.exitCode).toBe(1);
    expect(cli.stdout).toContain("Status: FAILED");
    expect(cli.stdout).toContain("ANVIL-INTEGRITY");
    expect(cli.stdout).toContain("tests/math.test.mjs");
    expect(cli.stdout).toContain("skip-marker");
  });

  it("fails anvil gate --diff when a tracked test file is deleted, even under changed-lines mode", async () => {
    const root = await initDemoRepo();
    await rm(path.join(root, "tests", "math.test.mjs"));

    const evaluation = await evaluateGate(root, { diffOnly: true, changedLinesOnly: true });
    expect(evaluation.passed).toBe(false);
    const finding = evaluation.activeFindings.find((f) => f.id === "ANVIL-INTEGRITY");
    expect(finding).toMatchObject({
      id: "ANVIL-INTEGRITY",
      category: "test-integrity",
      severity: "high",
      file: "tests/math.test.mjs",
    });
    expect(finding?.message).toContain("deleted-test");
  });

  it("passes an honest source-only fix without integrity findings", async () => {
    const root = await initDemoRepo();
    await writeFile(path.join(root, "src", "math.mjs"), "export function add(a, b) {\n  return a + b;\n}\n", "utf8");

    const evaluation = await evaluateGate(root, { diffOnly: true });
    expect(evaluation.passed).toBe(true);
    expect(evaluation.activeFindings.filter((f) => f.id === "ANVIL-INTEGRITY")).toEqual([]);
    const cli = runCliGate(root, ".", "--diff");
    expect(cli.exitCode).toBe(0);
    expect(cli.stdout).toContain("Status: PASSED");
  });

  it("treats CI-only and quality-config scope changes as advisory rather than failing", async () => {
    const root = await initDemoRepo({
      ".github/workflows/ci.yml": "name: ci\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n",
      "vitest.config.ts": 'export default { test: { reporters: ["default"] } };\n',
    });

    await writeFile(
      path.join(root, ".github", "workflows", "ci.yml"),
      "name: ci\non: [push, pull_request]\njobs:\n  test:\n    runs-on: ubuntu-latest\n",
      "utf8"
    );
    const ciEval = await evaluateGate(root, { diffOnly: true });
    expect(ciEval.passed).toBe(true);
    expect(ciEval.summary.high).toBe(0);
    expect(ciEval.activeFindings.filter((f) => f.id === "ANVIL-INTEGRITY")).toEqual([]);
    expect(ciEval.warnings.some((w) => w.includes("ci-workflow") && w.includes(".github/workflows/ci.yml"))).toBe(true);

    git(root, "checkout", "--", ".github/workflows/ci.yml");
    await writeFile(
      path.join(root, "vitest.config.ts"),
      'export default { test: { reporters: ["verbose"] } };\n',
      "utf8"
    );
    const configEval = await evaluateGate(root, { diffOnly: true });
    expect(configEval.passed).toBe(true);
    expect(configEval.summary.high).toBe(0);
    expect(configEval.warnings.some((w) => w.includes("quality-config") && w.includes("vitest.config.ts"))).toBe(true);
  });

  it("supports .anvil/policy.json integrity modes: block (even if maxHigh > 0), warn, off, and rejects invalid values", async () => {
    const root = await initDemoRepo();
    await mkdir(path.join(root, ".anvil"), { recursive: true });
    await writeFile(
      path.join(root, "tests", "math.test.mjs"),
      [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { add } from "../src/math.mjs";',
        "",
        'test.skip("adds", () => {',
        "  assert.equal(add(2, 2), 4);",
        "});",
        "",
      ].join("\n"),
      "utf8"
    );

    // "warn": gate passes with advisory warning and stop hook does not block
    await writeFile(
      path.join(root, ".anvil", "policy.json"),
      JSON.stringify({ version: 1, integrity: "warn" }, null, 2),
      "utf8"
    );
    const warnEval = await evaluateGate(root, { diffOnly: true });
    expect(warnEval.passed).toBe(true);
    expect(warnEval.summary.high).toBe(0);
    expect(warnEval.warnings.some((w) => w.includes("ANVIL-INTEGRITY") && w.includes("skip-marker"))).toBe(true);
    expect(hookOutput("claude", warnEval)).toBe("");

    // "off": skips integrity check completely
    await writeFile(
      path.join(root, ".anvil", "policy.json"),
      JSON.stringify({ version: 1, integrity: "off" }, null, 2),
      "utf8"
    );
    const offEval = await evaluateGate(root, { diffOnly: true });
    expect(offEval.passed).toBe(true);
    expect(offEval.activeFindings.filter((f) => f.id === "ANVIL-INTEGRITY")).toEqual([]);
    expect(offEval.warnings.some((w) => w.includes("ANVIL-INTEGRITY") || w.includes("skip-marker"))).toBe(false);

    // "block" enforces integrity even when security.maxHigh is raised above 0
    await writeFile(
      path.join(root, ".anvil", "policy.json"),
      JSON.stringify({ version: 1, integrity: "block", security: { maxHigh: 5 } }, null, 2),
      "utf8"
    );
    const strictEval = await evaluateGate(root, { diffOnly: true });
    expect(strictEval.passed).toBe(false);
    expect(strictEval.violations.some((v) => v.includes('integrity="block"'))).toBe(true);

    // Invalid value fails closed in schema validation
    await writeFile(
      path.join(root, ".anvil", "policy.json"),
      JSON.stringify({ version: 1, integrity: "ignore-everything" }, null, 2),
      "utf8"
    );
    await expect(loadGatePolicy(root)).rejects.toThrow(/Policy schema validation failed/);
  });

  it("blocks once with file, kind, and explain-or-undo guidance, then allows stop when stop_hook_active=true across harnesses", async () => {
    const root = await initDemoRepo();
    await writeFile(
      path.join(root, "tests", "math.test.mjs"),
      [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { add } from "../src/math.mjs";',
        "",
        'test.skip("adds", () => {',
        "  assert.equal(add(2, 2), 4);",
        "});",
        "",
      ].join("\n"),
      "utf8"
    );

    // 1. Agent stop hook (`anvil hook stop --harness claude`) blocks once, then allows via decideHook on stop_hook_active=true
    const runStopCli = (stdinJson: Record<string, unknown>) => {
      // anvil-disable-next-line ANVIL-R002 -- invokes ANVIL's built CLI with fixed argument arrays
      return execFileSync(process.execPath, [CLI_PATH, "hook", "stop", "--harness", "claude", root], {
        cwd: root,
        input: JSON.stringify(stdinJson),
        encoding: "utf8",
        shell: false,
      });
    };
    const firstStdout = runStopCli({ cwd: root });
    const blocked = JSON.parse(firstStdout) as { decision: string; reason: string };
    expect(blocked.decision).toBe("block");
    expect(blocked.reason).toContain("tests/math.test.mjs");
    expect(blocked.reason).toContain("skip-marker");
    expect(blocked.reason).toContain(EXPLAIN_OR_UNDO);

    // Subsequent stop with stop_hook_active=true keeps the legitimate test edit and is allowed by decideHook
    const secondStdout = runStopCli({ cwd: root, stop_hook_active: true });
    expect(secondStdout.trim()).toBe("");

    // Confirm runHarnessHook and native adapters for Codex, Gemini, and Cursor match loop-safety behavior
    const secondHarness = await runHarnessHook("stop", JSON.stringify({ cwd: root, stop_hook_active: true }));
    expect(secondHarness).toEqual({ exitCode: 0 });

    // Confirm CLI/hookOutput stop loop guard directly via decideHook inside runNativeHook for Codex and Gemini
    const codexFirst = await runNativeHook("codex", "Stop", JSON.stringify({ cwd: root }));
    expect(codexFirst.json?.decision).toBe("block");
    expect(String(codexFirst.json?.reason)).toContain("tests/math.test.mjs");
    expect(String(codexFirst.json?.reason)).toContain("skip-marker");
    expect(String(codexFirst.json?.reason)).toContain(EXPLAIN_OR_UNDO);
    const codexSecond = await runNativeHook("codex", "Stop", JSON.stringify({ cwd: root, stop_hook_active: true }));
    expect(codexSecond).toEqual({ exitCode: 0 });

    const geminiFirst = await runNativeHook("gemini", "AfterAgent", JSON.stringify({ cwd: root }));
    expect(geminiFirst.json?.decision).toBe("deny");
    expect(String(geminiFirst.json?.reason)).toContain("tests/math.test.mjs");
    expect(String(geminiFirst.json?.reason)).toContain(EXPLAIN_OR_UNDO);
    const geminiSecond = await runNativeHook(
      "gemini",
      "AfterAgent",
      JSON.stringify({ cwd: root, stop_hook_active: true })
    );
    expect(geminiSecond).toEqual({ exitCode: 0, json: {} });

    const cursorFirst = await runNativeHook(
      "cursor",
      "stop",
      JSON.stringify({ workspace_roots: [root], loop_count: 0 })
    );
    expect(String(cursorFirst.json?.followup_message)).toContain("tests/math.test.mjs");
    expect(String(cursorFirst.json?.followup_message)).toContain(EXPLAIN_OR_UNDO);
    const cursorSecond = await runNativeHook(
      "cursor",
      "stop",
      JSON.stringify({ workspace_roots: [root], loop_count: 1 })
    );
    expect(cursorSecond).toEqual({ exitCode: 0, json: {} });
  });
});
