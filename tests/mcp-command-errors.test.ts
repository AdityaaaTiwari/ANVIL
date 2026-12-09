import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMcp } from "../src/commands/mcp.js";

let stderr: string[];
const savedDebug = process.env.ANVIL_DEBUG;
beforeEach(() => {
  stderr = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    stderr.push(String(chunk));
    return true;
  });
  delete process.env.ANVIL_DEBUG;
  process.exitCode = undefined;
});
afterEach(() => {
  vi.restoreAllMocks();
  if (savedDebug === undefined) delete process.env.ANVIL_DEBUG;
  else process.env.ANVIL_DEBUG = savedDebug;
  process.exitCode = undefined;
});

describe("anvil mcp error output", () => {
  it("prints a multi-line error on one line and exits 1", async () => {
    await runMcp("mcp", ["add"]);
    expect(process.exitCode).toBe(1);
    const output = stderr.join("");
    expect(output.trimEnd().split("\n")).toHaveLength(1);
    expect(output).toMatch(/^ANVIL MCP command failed: Usage: anvil mcp add .*; Available: /);
  });

  it("rethrows the original error when ANVIL_DEBUG=1 so the CLI can print the stack", async () => {
    process.env.ANVIL_DEBUG = "1";
    await expect(runMcp("mcp", ["add"])).rejects.toThrow(/Usage: anvil mcp add/);
    expect(stderr.join("")).toBe("");
  });
});
