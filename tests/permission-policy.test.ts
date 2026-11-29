import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { trySymlink } from "./test-helpers.js";
import {
  assertProposalOnlyPolicy,
  assertSupportedAgentPolicy,
  DEFAULT_PERMISSION_POLICY,
  loadPermissionPolicy,
  validatePermissionPolicy,
} from "../src/core/permission-policy.js";

describe("ANVIL permission policy", () => {
  let root = "";
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = "";
  });

  it("defaults to proposal-only with no tools", () => {
    expect(DEFAULT_PERMISSION_POLICY).toEqual({ version: 1, mode: "proposal-only", allowedTools: [] });
    expect(() => assertProposalOnlyPolicy(DEFAULT_PERMISSION_POLICY)).not.toThrow();
  });

  it("loads and validates an explicit policy", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-permissions-"));
    await mkdir(path.join(root, ".anvil"));
    await writeFile(
      path.join(root, ".anvil", "permissions.json"),
      JSON.stringify({ version: 1, mode: "proposal-only", allowedTools: [] })
    );
    await expect(loadPermissionPolicy(root)).resolves.toEqual(DEFAULT_PERMISSION_POLICY);
  });

  it("rejects policies that request tool execution or unknown properties", () => {
    const restricted = validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: ["shell"] });
    expect(() => assertProposalOnlyPolicy(restricted)).toThrow(/no registered tool executor/);
    expect(() =>
      validatePermissionPolicy({ version: 1, mode: "proposal-only", allowedTools: [], execute: true })
    ).toThrow(/unsupported fields/);
  });

  it("rejects a symlinked .anvil directory", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-permissions-"));
    const outside = await mkdtemp(path.join(os.tmpdir(), "anvil-policy-outside-"));
    try {
      await writeFile(
        path.join(outside, "permissions.json"),
        JSON.stringify({ version: 1, mode: "restricted", allowedTools: ["read-file"] })
      );
      if (!(await trySymlink(outside, path.join(root, ".anvil"), "dir"))) return;
      await expect(loadPermissionPolicy(root)).rejects.toThrow(/real directory/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("rejects a symlinked permissions file", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-permissions-"));
    const outside = await mkdtemp(path.join(os.tmpdir(), "anvil-policy-file-"));
    try {
      await mkdir(path.join(root, ".anvil"));
      await writeFile(
        path.join(outside, "permissions.json"),
        JSON.stringify({ version: 1, mode: "restricted", allowedTools: ["read-file"] })
      );
      if (
        !(await trySymlink(
          path.join(outside, "permissions.json"),
          path.join(root, ".anvil", "permissions.json"),
          "file"
        ))
      )
        return;
      await expect(loadPermissionPolicy(root)).rejects.toThrow(/regular file/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("rejects oversized permission policy files before parsing", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-permissions-"));
    await mkdir(path.join(root, ".anvil"));
    await writeFile(path.join(root, ".anvil", "permissions.json"), " ".repeat(16 * 1024 + 1));
    await expect(loadPermissionPolicy(root)).rejects.toThrow(/16 KiB limit/);
  });

  it("fails closed when a policy file is malformed", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-permissions-"));
    await mkdir(path.join(root, ".anvil"));
    await writeFile(path.join(root, ".anvil", "permissions.json"), "{not-json");
    await expect(loadPermissionPolicy(root)).rejects.toThrow();
  });
  it("allows only OpenAI with explicitly allowlisted read-only tools in restricted mode", () => {
    const policy = validatePermissionPolicy({
      version: 1,
      mode: "restricted",
      allowedTools: ["read-file", "search-code"],
    });
    expect(() => assertSupportedAgentPolicy(policy, "openai")).not.toThrow();
    expect(() => assertSupportedAgentPolicy(policy, "anthropic")).toThrow(/only OpenAI/);
    expect(() => assertSupportedAgentPolicy(policy, "openai-compatible")).toThrow(/only OpenAI/);
  });

  it("rejects unsupported or empty restricted tool policies", () => {
    expect(() =>
      assertSupportedAgentPolicy({ version: 1, mode: "restricted", allowedTools: ["shell"] }, "openai")
    ).toThrow(/only OpenAI/);
    expect(() => assertSupportedAgentPolicy({ version: 1, mode: "restricted", allowedTools: [] }, "openai")).toThrow(
      /only OpenAI/
    );
    expect(() => assertSupportedAgentPolicy(DEFAULT_PERMISSION_POLICY, "claude-code")).not.toThrow();
  });
  it("allows only OpenAI with explicitly allowlisted read-only tools in restricted mode", () => {
    const policy = validatePermissionPolicy({
      version: 1,
      mode: "restricted",
      allowedTools: ["read-file", "search-code"],
    });
    expect(() => assertSupportedAgentPolicy(policy, "openai")).not.toThrow();
    expect(() => assertSupportedAgentPolicy(policy, "anthropic")).toThrow(/only OpenAI/);
  });

  it("rejects unsupported or empty restricted tool policies", () => {
    expect(() =>
      assertSupportedAgentPolicy({ version: 1, mode: "restricted", allowedTools: ["shell"] }, "openai")
    ).toThrow(/only OpenAI/);
    expect(() => assertSupportedAgentPolicy({ version: 1, mode: "restricted", allowedTools: [] }, "openai")).toThrow(
      /only OpenAI/
    );
    expect(() => assertSupportedAgentPolicy(DEFAULT_PERMISSION_POLICY, "claude-code")).not.toThrow();
  });

  it("returns proposal-only default when .anvil/permissions.json is absent", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-permissions-"));
    await expect(loadPermissionPolicy(root)).resolves.toEqual(DEFAULT_PERMISSION_POLICY);
    await mkdir(path.join(root, ".anvil"));
    await expect(loadPermissionPolicy(root)).resolves.toEqual(DEFAULT_PERMISSION_POLICY);
  });

  it("rejects non-regular permissions files and invalid schema fields", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-permissions-"));
    await mkdir(path.join(root, ".anvil", "permissions.json"), { recursive: true });
    await expect(loadPermissionPolicy(root)).rejects.toThrow(/must be a regular file/);

    expect(() => validatePermissionPolicy(null)).toThrow(/JSON object/);
    expect(() => validatePermissionPolicy({ version: 2, mode: "proposal-only", allowedTools: [] })).toThrow(
      /version must be 1/
    );
    expect(() => validatePermissionPolicy({ version: 1, mode: "admin", allowedTools: [] })).toThrow(
      /proposal-only or restricted/
    );
    expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: ["Bad_Tool"] })).toThrow(
      /at most 32 valid tool IDs/
    );
    expect(
      validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: ["read-file", "read-file"] })
    ).toEqual({
      version: 1,
      mode: "restricted",
      allowedTools: ["read-file"],
    });
  });
});
