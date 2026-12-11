import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, inject, it } from "vitest";
import { createFixture, isolatedEnvironment, removeDirectory, temporaryDirectory } from "./support.js";

it("negotiates MCP over stdio and executes installed workspace tools", async () => {
  const scratch = await temporaryDirectory("e2e-mcp");
  const client = new Client({ name: "ANVIL E2E", version: "1.0.0" });
  try {
    const env = await isolatedEnvironment(path.join(scratch, "home"));
    const { root } = await createFixture(scratch, env);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [inject("installedAnvil"), "mcp", "start"],
      cwd: root,
      env: { ...env, ANVIL_WORKSPACE: root },
      stderr: "pipe",
    });
    await client.connect(transport);

    const { tools } = await client.listTools();
    const names = tools.map(({ name }) => name);
    expect(names).toEqual(
      expect.arrayContaining([
        "anvil_inspect_project",
        "anvil_map_architecture",
        "anvil_change_risk",
        "anvil_security_audit",
        "anvil_search_code",
        "anvil_list_files",
        "anvil_read_file",
        "anvil_quality_audit",
        "anvil_guard_check",
      ])
    );
    expect(new Set(names).size).toBe(names.length);

    async function call(name: string, projectPath: string) {
      const result = await client.callTool({ name, arguments: { projectPath } });
      const blocks = result.content as Array<{ type: string; text: string }>;
      expect(blocks).toEqual([expect.objectContaining({ type: "text", text: expect.any(String) })]);
      return { isError: result.isError, text: blocks[0]!.text };
    }

    const inspected = await call("anvil_inspect_project", ".");
    expect(inspected.isError).not.toBe(true);
    expect(JSON.parse(inspected.text)).toMatchObject({
      root,
      _meta: { compact: true },
      testCommands: [expect.objectContaining({ command: ["npm", "test"] })],
    });
    const risk = await call("anvil_change_risk", ".");
    expect(risk.isError).not.toBe(true);
    expect(JSON.parse(risk.text)).toMatchObject({
      root,
      branch: "main",
      overallRisk: expect.any(Object),
      topHighRiskChanges: [],
    });
    const audit = await call("anvil_security_audit", ".");
    expect(audit.isError).not.toBe(true);
    expect(JSON.parse(audit.text)).toMatchObject({
      scannedFiles: expect.any(Number),
      passed: true,
      summary: { critical: 0, high: 0 },
      topFindings: [],
    });
    expect(await call("anvil_inspect_project", "..")).toEqual({
      isError: true,
      text: expect.stringMatching(/outside the configured ANVIL workspace/i),
    });
  } finally {
    try {
      await client.close();
    } finally {
      await removeDirectory(scratch);
    }
  }
});
