import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const mocks = vi.hoisted(() => ({
  setupHarnessMcp: vi.fn(),
  resolveMcpServerScript: vi.fn(() => ""),
  spawnSync: vi.fn(),
  mcpMatrix: vi.fn(),
  formatMatrix: vi.fn(() => "matrix text"),
  detectMcpTargets: vi.fn(),
  addMcpServers: vi.fn(),
  removeMcpServers: vi.fn(),
  readSyncSource: vi.fn(),
  formatChanges: vi.fn(() => "changes text"),
}));
vi.mock("../src/core/mcp-setup.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/mcp-setup.js")>()),
  setupHarnessMcp: mocks.setupHarnessMcp,
  resolveMcpServerScript: mocks.resolveMcpServerScript,
}));
vi.mock("../src/core/mcp-sync.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/mcp-sync.js")>()),
  ...mocks,
}));
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawnSync: mocks.spawnSync,
}));
import { runMcp } from "../src/commands/mcp.js";
import { MCP_CATALOG } from "../src/core/mcp-sync.js";

let out: string[];
let err: string[];
beforeEach(() => {
  out = [];
  err = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    err.push(String(chunk));
    return true;
  });
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.formatMatrix.mockReturnValue("matrix text");
  mocks.formatChanges.mockReturnValue("changes text");
  mocks.setupHarnessMcp.mockResolvedValue({
    projectPath: "project",
    serverScriptPath: "server",
    results: [{ client: "cursor", details: "ready" }],
  });
  mocks.resolveMcpServerScript.mockReturnValue("");
  mocks.spawnSync.mockReturnValue({ status: 0, stdout: "fake transport ready\n", stderr: "" });
  mocks.mcpMatrix.mockResolvedValue([{ client: "cursor" }]);
  mocks.detectMcpTargets.mockResolvedValue(["cursor"]);
  mocks.addMcpServers.mockResolvedValue([{ name: "added" }]);
  mocks.removeMcpServers.mockResolvedValue([{ name: "removed" }]);
  mocks.readSyncSource.mockResolvedValue({ servers: [MCP_CATALOG[0]], problems: [] });
  delete process.env.ANVIL_DEBUG;
  process.exitCode = undefined;
});
afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.ANVIL_DEBUG;
  process.exitCode = undefined;
});

describe("runMcp command contract", () => {
  it("supports catalog and matrix text/JSON contracts", async () => {
    await runMcp("mcp", ["catalog", "--json"]);
    expect(JSON.parse(out.join(""))).toEqual(MCP_CATALOG);
    out = [];
    await runMcp("mcp", ["catalog"]);
    expect(out.join("")).toContain("ANVIL pinned MCP catalog:");
    out = [];
    await runMcp("mcp", ["list", "."]);
    expect(out.join("")).toBe("matrix text\n");
    out = [];
    await runMcp("mcp", ["status", "--json"]);
    expect(JSON.parse(out.join(""))).toEqual([{ client: "cursor" }]);
  });
  it("runs setup and catalog add/remove/sync with flags", async () => {
    await runMcp("mcp", ["setup", "--client", "cursor", "--path", "workspace"]);
    expect(mocks.setupHarnessMcp).toHaveBeenCalledWith(expect.stringContaining("workspace"), "cursor");
    out = [];
    await runMcp("mcp", ["add", MCP_CATALOG[0]!.name, "--targets", "cursor", "--dry-run", "--json"]);
    expect(JSON.parse(out.join("")).targets).toEqual(["cursor"]);
    expect(mocks.addMcpServers).toHaveBeenCalledWith(
      [MCP_CATALOG[0]],
      expect.objectContaining({ dryRun: true, source: "catalog" })
    );
    out = [];
    await runMcp("mcp", ["remove", "example", "--target", "cursor", "--force"]);
    expect(mocks.removeMcpServers).toHaveBeenCalledWith(
      ["example"],
      expect.objectContaining({ targets: ["cursor"], force: true })
    );
    out = [];
    await runMcp("mcp", ["sync", "--from", "claude", "--targets", "cursor", "--json"]);
    expect(JSON.parse(out.join("")).from).toBe("claude");
    expect(mocks.readSyncSource).toHaveBeenCalled();
  });
  it("covers target aliases, auto-detection, text output and skipped sync entries", async () => {
    mocks.detectMcpTargets.mockResolvedValue([]);
    mocks.readSyncSource.mockResolvedValue({
      servers: [MCP_CATALOG[0]],
      problems: [{ name: "custom", problem: "not pinned" }],
    });
    await runMcp("mcp", ["add", MCP_CATALOG[0]!.name]);
    expect(mocks.detectMcpTargets).toHaveBeenCalled();
    expect(out.join("")).toContain("ANVIL MCP add");
    out = [];
    await runMcp("mcp", ["add", MCP_CATALOG[0]!.name, "--targets", "all", "--json"]);
    expect(JSON.parse(out.join("")).targets.length).toBeGreaterThan(1);
    out = [];
    await runMcp("mcp", ["remove", "server", "--targets", "all", "--dry-run"]);
    expect(out.join("")).toContain("ANVIL MCP remove (dry run)");
    out = [];
    await runMcp("mcp", ["sync", "--from", "claude"]);
    expect(out.join("")).toContain("Skipped source entries:");
    expect(out.join("")).toContain("custom: not pinned");
  });
  it("reports invalid target and source selectors as one-line command errors", async () => {
    await runMcp("mcp", ["add", MCP_CATALOG[0]!.name, "--targets", "elsewhere"]);
    expect(process.exitCode).toBe(1);
    expect(err.join("")).toContain("Unknown MCP target");
    err = [];
    process.exitCode = undefined;
    await runMcp("mcp", ["sync", "--from", "elsewhere"]);
    expect(process.exitCode).toBe(1);
    expect(err.join("")).toContain("Unknown source target");
    err = [];
    process.exitCode = undefined;
    await runMcp("mcp", ["remove"]);
    expect(process.exitCode).toBe(1);
    expect(err.join("")).toContain("Usage: anvil mcp remove");
  });
  it("starts the server module and checks health through a fake subprocess transport", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "anvil-mcp-fake-server-"));
    try {
      const script = path.join(root, "server.mjs");
      await writeFile(script, "export {};\n");
      mocks.resolveMcpServerScript.mockReturnValue(script);
      await runMcp("mcp", ["server"]);
      expect(mocks.resolveMcpServerScript).toHaveBeenCalled();
      out = [];
      await runMcp("mcp", ["check"]);
      expect(out.join("")).toContain("fake transport ready");
      expect(mocks.spawnSync).toHaveBeenCalledWith(process.execPath, [script, "--check"], { encoding: "utf8" });
      mocks.spawnSync.mockReturnValue({ status: 1, stdout: "", stderr: "transport\nfailed" });
      err = [];
      process.exitCode = undefined;
      await runMcp("mcp", ["verify"]);
      expect(process.exitCode).toBe(1);
      expect(err.join("").trimEnd().split("\n")).toHaveLength(1);
      expect(err.join("")).toContain("transport; failed");
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
  it("prints help for unknown command and handles configuration errors", async () => {
    await runMcp("mcp", ["unknown"]);
    expect(out.join("")).toContain("anvil mcp catalog");
    await runMcp("mcp", ["add", "not-in-catalog"]);
    expect(process.exitCode).toBe(1);
    expect(err.join("")).toContain("Unknown catalog MCP server");
  });
  it("rethrows the original failure in debug mode", async () => {
    const failure = new Error("sync failed\nsecond line");
    mocks.readSyncSource.mockRejectedValue(failure);
    process.env.ANVIL_DEBUG = "1";
    await expect(runMcp("mcp", ["sync"])).rejects.toBe(failure);
  });
});
