import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addNativeHooks,
  isAnvilNativeHookCommand,
  nativeHookCommandsPresent,
  nativeHookEntries,
  patchFiles,
  readNativeHookFile,
  removeAllAnvilNativeHooks,
  removeNativeHooks,
  translateInput,
  translateOutput,
  type NativeHookHarness,
} from "../src/core/hook-adapters.js";
import type { HookInput } from "../src/core/harness-hooks.js";

const fixture = (agent: string, file: string) =>
  path.join(process.cwd(), "tests", "fixtures", "hook-payloads", agent, file);
async function payload(agent: string, file: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(fixture(agent, file), "utf8"));
}

describe("native hook wire contracts", () => {
  it("translates Claude documented pre-tool and stop fields while ignoring unknown extensions", async () => {
    const pre = await payload("claude", "pre-tool.json");
    expect(pre.hook_event_name).toBe("PreToolUse");
    expect(pre.unknown_extension).toEqual({ kept_by_host: true });
    const hook: HookInput = {
      anvil_harness: "claude",
      cwd: pre.cwd as string,
      session_id: pre.session_id as string,
      transcript_path: pre.transcript_path as string,
      tool_name: pre.tool_name as string,
      tool_input: pre.tool_input as Record<string, unknown>,
    };
    expect(hook).toEqual({
      anvil_harness: "claude",
      cwd: "workspace",
      session_id: "session-1",
      transcript_path: "session.jsonl",
      tool_name: "Bash",
      tool_input: { command: "git status --short", description: "inspect tree" },
    });
    expect((await payload("claude", "stop.json")).stop_hook_active).toBe(false);
  });
  it.each([
    ["cursor", "beforeShellExecution", "command", "Bash"],
    ["codex", "PreToolUse", "tool_input", "Bash"],
    ["gemini", "BeforeTool", "tool_input", "Bash"],
  ] as const)("maps %s pre-tool payload to its exact ANVIL input", async (agent, event, _field, name) => {
    const native = await payload(agent, "pre-tool.json");
    const translated = translateInput(agent as NativeHookHarness, event, native);
    expect(translated).toEqual({
      inputs: [
        {
          anvil_harness: agent,
          cwd: "workspace",
          ...(agent === "cursor" ? { session_id: "conversation-1" } : { session_id: "session-1" }),
          tool_name: name,
          tool_input: { command: "git status --short" },
        },
      ],
    });
  });
  it.each([
    [
      "cursor",
      "stop",
      {
        inputs: [{ anvil_harness: "cursor", session_id: "conversation-1", cwd: "workspace", stop_hook_active: false }],
      },
    ],
    [
      "codex",
      "Stop",
      {
        inputs: [{ anvil_harness: "codex", session_id: "session-1", cwd: "workspace", stop_hook_active: false }],
      },
    ],
    [
      "gemini",
      "AfterAgent",
      {
        inputs: [{ anvil_harness: "gemini", session_id: "session-1", cwd: "workspace", stop_hook_active: false }],
      },
    ],
  ] as const)("maps %s stop payload exactly", async (agent, event, expected) => {
    expect(translateInput(agent, event, await payload(agent, "stop.json"))).toEqual(expected);
  });
  it("uses each host's response fields for allow, deny and approval requests", () => {
    expect(translateOutput("cursor", "beforeShellExecution", { decision: "allow" })).toEqual({ permission: "allow" });
    expect(translateOutput("cursor", "beforeShellExecution", { decision: "deny", reason: "blocked" })).toEqual({
      permission: "deny",
      user_message: "blocked",
      agent_message: "blocked",
    });
    expect(translateOutput("codex", "PreToolUse", { decision: "deny", reason: "blocked" })).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "blocked",
      },
    });
    expect(translateOutput("gemini", "BeforeTool", { decision: "deny", reason: "blocked" })).toEqual({
      decision: "deny",
      reason: "blocked",
    });
    expect(translateOutput("gemini", "BeforeTool", { decision: "ask", reason: "approval" })).toMatchObject({
      decision: "deny",
      reason: expect.stringContaining("approval"),
    });
  });
  it("handles empty, unknown-field and huge JSON payloads without losing the tool command", () => {
    expect(translateInput("codex", "PreToolUse", {}).inputs).toEqual([]);
    const huge = "x".repeat(128 * 1024 + 1);
    expect(
      translateInput("cursor", "beforeShellExecution", { command: huge, unknown: true }).inputs[0]?.tool_input
    ).toEqual({ command: huge });
    expect(
      translateInput("gemini", "AfterAgent", { stop_hook_active: true, extra: 1 }).inputs[0]?.stop_hook_active
    ).toBe(true);
  });
  it("translates patch, tool, prompt and session variants", () => {
    expect(
      translateInput("codex", "PreToolUse", {
        tool_name: "apply_patch",
        tool_input: { patch: "*** Begin Patch\n*** Update File: src/a.ts\n*** Move to: src/b.ts\n*** End Patch" },
      }).inputs
    ).toEqual([
      { anvil_harness: "codex", tool_name: "Edit", tool_input: { file_path: "src/a.ts" } },
      { anvil_harness: "codex", tool_name: "Edit", tool_input: { file_path: "src/b.ts" } },
    ]);
    expect(
      translateInput("codex", "PostToolUse", { tool_name: "Bash", tool_input: { command: "ignored" } }).inputs
    ).toEqual([]);
    expect(
      translateInput("gemini", "BeforeTool", { tool_name: "read_file", tool_input: { path: "a.txt" } }).inputs[0]
        ?.tool_name
    ).toBe("Read");
    expect(
      translateInput("gemini", "AfterTool", { tool_name: "write_file", tool_input: { file_path: "a.txt" } }).inputs[0]
        ?.tool_name
    ).toBe("Write");
    expect(translateInput("codex", "SessionStart", {}).inputs[0]?.source).toBe("startup");
    expect(translateInput("codex", "SessionEnd", {}).inputs[0]?.reason).toBe("other");
    expect(translateInput("gemini", "PreCompress", {}).inputs[0]?.trigger).toBe("auto");
    expect(translateInput("cursor", "unknown-event", {}).inputs).toEqual([{ anvil_harness: "cursor" }]);
  });
  it("keeps host output schemas for prompt, stop, read and after-tool events", () => {
    expect(translateOutput("cursor", "beforeReadFile", { decision: "ask", reason: "review" })).toMatchObject({
      permission: "deny",
      user_message: expect.stringContaining("review"),
    });
    expect(translateOutput("cursor", "beforeSubmitPrompt", { decision: "allow", context: "context" })).toEqual({
      continue: true,
      additional_context: "context",
    });
    expect(translateOutput("cursor", "stop", { decision: "allow", block: "finish check" })).toEqual({
      followup_message: "finish check",
    });
    expect(translateOutput("codex", "Stop", { decision: "allow", block: "verify" })).toEqual({
      decision: "block",
      reason: "verify",
    });
    expect(translateOutput("gemini", "AfterTool", { decision: "allow" })).toEqual({});
    expect(translateOutput("gemini", "BeforeAgent", { decision: "allow", context: "context" })).toEqual({
      hookSpecificOutput: { hookEventName: "BeforeAgent", additionalContext: "context" },
    });
  });
  it("discovers, adds and removes managed native hook entries while keeping user entries", async () => {
    const patch =
      "*** Begin Patch\n*** Add File: a.txt\n*** Update File: b.txt\n*** Move to: c.txt\n*** Delete File: d.txt\n*** End Patch";
    expect(patchFiles(patch)).toEqual(["a.txt", "b.txt", "d.txt", "c.txt"]);
    expect(nativeHookEntries("cursor")).toHaveLength(6);
    expect(nativeHookEntries("codex")).toHaveLength(7);
    expect(nativeHookEntries("gemini")[0]?.timeout).toBe(10000);
    expect(isAnvilNativeHookCommand("anvil hook --harness codex PreToolUse")).toBe(true);
    expect(isAnvilNativeHookCommand("other hook run")).toBe(false);
    const cursor = addNativeHooks(
      "cursor",
      { version: 1, hooks: { beforeShellExecution: [{ command: "user-hook" }] } },
      nativeHookEntries("cursor")
    );
    const commands = nativeHookEntries("cursor").map((entry) => entry.command);
    expect(nativeHookCommandsPresent(cursor, commands)).toEqual([]);
    const removed = removeNativeHooks("cursor", cursor, commands);
    expect(removed).toEqual({ version: 1, hooks: { beforeShellExecution: [{ command: "user-hook" }] } });
    expect(removeAllAnvilNativeHooks("codex", addNativeHooks("codex", {}, nativeHookEntries("codex")))).toEqual({});
  });
  it("reads only valid object hook files", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "anvil-hook-file-"));
    try {
      const valid = path.join(root, "valid.json");
      const invalid = path.join(root, "invalid.json");
      const array = path.join(root, "array.json");
      await writeFile(valid, JSON.stringify({ hooks: {} }));
      await writeFile(invalid, "{");
      await writeFile(array, "[]");
      expect(await readNativeHookFile(valid)).toEqual({ hooks: {} });
      expect(await readNativeHookFile(invalid)).toBeUndefined();
      expect(await readNativeHookFile(array)).toBeUndefined();
      expect(await readNativeHookFile(path.join(root, "absent"))).toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
});
