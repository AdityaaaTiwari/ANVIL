import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { executeWorkspaceAgentTool } from "../src/core/workspace-tool-broker.js";
import type { WorkspaceToolAuditEvent } from "../src/core/workspace-tool-broker.js";

let root = "";
afterEach(async () => {
  vi.restoreAllMocks();
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  root = "";
});

describe("workspace tool broker mutation boundaries", () => {
  it("awaits asynchronous audit sinks and records deterministic allow metadata without file contents", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-broker-"));
    await writeFile(path.join(root, "notes.txt"), "workspace-private-content");
    vi.spyOn(Date, "now").mockReturnValueOnce(100).mockReturnValueOnce(145);
    let completed = false;
    const events: WorkspaceToolAuditEvent[] = [];
    const result = await executeWorkspaceAgentTool(
      root,
      { version: 1, mode: "restricted", allowedTools: ["read-file"] },
      "read-file",
      { relativePath: "notes.txt" },
      {
        onAudit: async (event) => {
          await Promise.resolve();
          events.push(event);
          completed = true;
        },
      }
    );
    expect(completed).toBe(true);
    expect(result).toMatchObject({ name: "notes.txt", content: "workspace-private-content" });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ tool: "read-file", allowed: true, outcome: "success", durationMs: 45 });
    expect(events[0].summary).toBe("Read one file (25 bytes).");
    expect(events[0].summary).not.toContain("workspace-private-content");
  });

  it("records denied and failed operations distinctly while omitting workspace paths", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-broker-"));
    const events: WorkspaceToolAuditEvent[] = [];
    const policy = { version: 1 as const, mode: "proposal-only" as const, allowedTools: [] as string[] };
    vi.spyOn(Date, "now").mockReturnValueOnce(100).mockReturnValueOnce(110);
    await expect(
      executeWorkspaceAgentTool(root, policy, "list-files", {}, { onAudit: (event) => void events.push(event) })
    ).rejects.toThrow(/permission policy/);
    vi.spyOn(Date, "now").mockReturnValueOnce(200).mockReturnValueOnce(230);
    await expect(
      executeWorkspaceAgentTool(
        root,
        { version: 1, mode: "restricted", allowedTools: ["read-file"] },
        "read-file",
        { relativePath: "missing.ts" },
        { onAudit: (event) => void events.push(event) }
      )
    ).rejects.toThrow();
    expect(events.map(({ allowed, outcome }) => ({ allowed, outcome }))).toEqual([
      { allowed: false, outcome: "denied" },
      { allowed: true, outcome: "error" },
    ]);
    expect(events.map((event) => event.durationMs)).toEqual([10, 30]);
    expect(events.every((event) => !event.summary.includes(root))).toBe(true);
  });
});
