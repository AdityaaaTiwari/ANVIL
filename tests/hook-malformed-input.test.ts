import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runNativeHook } from "../src/core/hook-adapters.js";
import { runHarnessHook } from "../src/core/harness-hooks.js";

const MALFORMED = '{"tool_name": "Bash", "tool_input": {"command": "rm -rf /"';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "anvil-malformed-"));
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

async function setOnError(onError: "allow" | "block"): Promise<void> {
  await mkdir(path.join(root, ".anvil"), { recursive: true });
  await writeFile(path.join(root, ".anvil", "harness-hooks.json"), JSON.stringify({ stopHook: { onError } }));
}

describe("malformed hook input", () => {
  it("pre-tool fails closed (deny) instead of allowing", async () => {
    const out = await runHarnessHook("pre-tool", MALFORMED, { cwd: root });
    const specific = (out.json as { hookSpecificOutput?: Record<string, string> }).hookSpecificOutput;
    expect(specific?.permissionDecision).toBe("deny");
    expect(specific?.permissionDecisionReason).toMatch(/not valid JSON/);
  });

  it("stop allows with a visible warning when stopHook.onError is allow (default)", async () => {
    const out = await runHarnessHook("stop", MALFORMED, { cwd: root });
    expect(out.json).toMatchObject({ systemMessage: expect.stringMatching(/not valid JSON/) });
    expect((out.json as { decision?: string }).decision).toBeUndefined();
  });

  it('stop blocks when stopHook.onError is "block"', async () => {
    await setOnError("block");
    const out = await runHarnessHook("stop", MALFORMED, { cwd: root });
    expect(out.json).toMatchObject({ decision: "block", reason: expect.stringMatching(/not valid JSON/) });
  });

  it("other events stay open", async () => {
    const out = await runHarnessHook("post-edit", MALFORMED, { cwd: root });
    expect(out.exitCode).toBe(0);
    expect(out.json).toBeUndefined();
  });

  it("empty stdin is still treated as an empty event, not as malformed", async () => {
    const out = await runHarnessHook("pre-tool", "", { cwd: root });
    const specific = (out.json as { hookSpecificOutput?: Record<string, string> } | undefined)?.hookSpecificOutput;
    expect(specific?.permissionDecisionReason ?? "").not.toMatch(/not valid JSON/);
  });

  it.each([
    ["codex", "PreToolUse"],
    ["gemini", "BeforeTool"],
    ["cursor", "beforeShellExecution"],
  ] as const)("%s %s denies malformed input", async (harness, event) => {
    const prev = process.cwd();
    process.chdir(root);
    try {
      const out = await runNativeHook(harness, event, MALFORMED, { cwd: root });
      const text = JSON.stringify(out.json ?? {});
      expect(text).toMatch(/deny/);
      expect(text).toMatch(/not valid JSON/);
    } finally {
      process.chdir(prev);
    }
  });

  it.each([
    ["codex", "Stop"],
    ["gemini", "AfterAgent"],
    ["cursor", "stop"],
  ] as const)('%s %s blocks malformed stop input when onError is "block"', async (harness, event) => {
    await setOnError("block");
    const out = await runNativeHook(harness, event, MALFORMED, { cwd: root });
    expect(JSON.stringify(out.json ?? {})).toMatch(/not valid JSON/);
  });
});

describe("hook input with a UTF-8 BOM", () => {
  it("is parsed, not treated as malformed", async () => {
    const out = await runHarnessHook(
      "pre-tool",
      "﻿" + JSON.stringify({ cwd: root, tool_name: "Bash", tool_input: { command: "ls" } }),
      { cwd: root }
    );
    expect(JSON.stringify(out.json ?? {})).not.toMatch(/not valid JSON/);
  });
});
