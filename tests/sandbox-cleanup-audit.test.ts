import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  appendSandboxCleanupAudit,
  formatSandboxCleanupHistory,
  readSandboxCleanupAudit,
  type SandboxCleanupAuditEntry,
} from "../src/core/sandbox-cleanup-audit.js";
import { safeRm } from "./test-helpers.js";

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => safeRm(dir)));
});

async function workspace(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "anvil-cleanup-audit-"));
  dirs.push(dir);
  return dir;
}

describe("sandbox-cleanup-audit", () => {
  it("appends multiple cleanup runs, caps history at 200 entries, and formats reports", async () => {
    const root = await workspace();
    expect(await readSandboxCleanupAudit(root)).toEqual([]);
    expect(formatSandboxCleanupHistory([])).toContain("No cleanup runs recorded yet.");

    const first: SandboxCleanupAuditEntry = {
      id: "cleanup-1",
      timestamp: "2026-11-29T01:00:00.000Z",
      mode: "dry-run",
      candidates: [{ id: "c1", name: "anvil-box-1", status: "Exited (0)" }],
      removed: [],
    };
    const second: SandboxCleanupAuditEntry = {
      id: "cleanup-2",
      timestamp: "2026-11-29T01:05:00.000Z",
      mode: "apply",
      candidates: [{ id: "c1", name: "anvil-box-1", status: "Exited (0)" }],
      removed: ["c1"],
    };

    await appendSandboxCleanupAudit(root, first);
    await appendSandboxCleanupAudit(root, second);

    const history = await readSandboxCleanupAudit(root);
    expect(history).toHaveLength(2);
    expect(history[1]?.removed).toEqual(["c1"]);

    const formatted = formatSandboxCleanupHistory(history);
    expect(formatted).toContain("DRY-RUN");
    expect(formatted).toContain("APPLY");
    expect(formatted).toContain("Removed IDs: c1");
  });

  it("rejects malformed non-array audit history files cleanly", async () => {
    const root = await workspace();
    const auditPath = path.join(root, ".anvil", "sandbox-cleanup-history.json");
    await mkdir(path.dirname(auditPath), { recursive: true });
    await writeFile(auditPath, JSON.stringify({ notAnArray: true }), "utf8");

    await expect(readSandboxCleanupAudit(root)).rejects.toThrow("Invalid sandbox cleanup audit history.");
    await expect(
      appendSandboxCleanupAudit(root, {
        id: "cleanup-3",
        timestamp: "2026-11-29T01:10:00.000Z",
        mode: "dry-run",
        candidates: [],
        removed: [],
      })
    ).rejects.toThrow("Invalid sandbox cleanup audit history.");
  });
});
