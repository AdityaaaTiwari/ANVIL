import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  assertProposalOnlyPolicy,
  assertSupportedAgentPolicy,
  DEFAULT_PERMISSION_POLICY,
  loadPermissionPolicy,
  validatePermissionPolicy,
} from "../src/core/permission-policy.js";
import { trySymlink } from "./test-helpers.js";

let root = "";
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  root = "";
});

describe("permission policy mutation boundaries", () => {
  it("validates object shape, exact version and modes, keys, and ID boundaries", () => {
    for (const value of [null, undefined, [], "policy", 1]) {
      expect(() => validatePermissionPolicy(value)).toThrow(/JSON object/);
    }
    expect(() => validatePermissionPolicy({ version: 0, mode: "restricted", allowedTools: [] })).toThrow(/version/);
    expect(() => validatePermissionPolicy({ version: 1, mode: "other", allowedTools: [] })).toThrow(/mode/);
    expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: [], extra: true })).toThrow(
      /unsupported/
    );
    expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: "read-file" })).toThrow(
      /allowedTools/
    );
    expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: ["Read-file"] })).toThrow(
      /allowedTools/
    );
    for (const tool of ["", "1tool", "tool_name"]) {
      expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: [tool] })).toThrow(
        /allowedTools/
      );
    }
    expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: ["a".repeat(65)] })).toThrow(
      /allowedTools/
    );
    expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: ["read-file", 7] })).toThrow(
      /allowedTools/
    );
    expect(() =>
      validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: [new String("read-file")] })
    ).toThrow(/allowedTools/);
    expect(
      validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: ["a", "a".repeat(64)] }).allowedTools
    ).toEqual(["a", "a".repeat(64)]);
  });

  it("allows at most 32 tool IDs and removes duplicates without changing their order", () => {
    const ids = Array.from({ length: 32 }, (_, index) => `tool-${index}`);
    expect(validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: ids }).allowedTools).toEqual(ids);
    expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools: [...ids, "other"] })).toThrow(
      /32/
    );
    expect(
      validatePermissionPolicy({
        version: 1,
        mode: "restricted",
        allowedTools: ["read-file", "search-code", "read-file"],
      }).allowedTools
    ).toEqual(["read-file", "search-code"]);
  });

  // Real validation gap at permission-policy.ts:30: Array.prototype methods can be shadowed on direct JS inputs.
  it.fails("rejects tool arrays whose own some method skips invalid IDs", () => {
    const allowedTools = ["shell"] as string[] & { some: () => boolean };
    allowedTools.some = () => false;
    expect(() => validatePermissionPolicy({ version: 1, mode: "restricted", allowedTools })).toThrow(/allowedTools/);
  });

  it("defaults missing policies to proposal-only and rejects malformed or oversized policy files", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-policy-"));
    await expect(loadPermissionPolicy(root)).resolves.toEqual(DEFAULT_PERMISSION_POLICY);
    await mkdir(path.join(root, ".anvil"));
    await expect(loadPermissionPolicy(root)).resolves.toEqual(DEFAULT_PERMISSION_POLICY);
    const file = path.join(root, ".anvil", "permissions.json");
    const validJson = JSON.stringify(DEFAULT_PERMISSION_POLICY);
    await writeFile(file, validJson + " ".repeat(16 * 1024 - validJson.length));
    await expect(loadPermissionPolicy(root)).resolves.toEqual(DEFAULT_PERMISSION_POLICY);
    await writeFile(file, " ".repeat(16 * 1024 + 1));
    await expect(loadPermissionPolicy(root)).rejects.toThrow(/16 KiB/);
    await writeFile(file, "{broken");
    await expect(loadPermissionPolicy(root)).rejects.toThrow();
  });

  it("loads a valid restricted policy, deduplicates IDs, and rejects invalid filesystem entries", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-policy-"));
    await mkdir(path.join(root, ".anvil"));
    const file = path.join(root, ".anvil", "permissions.json");
    await writeFile(file, JSON.stringify({ version: 1, mode: "restricted", allowedTools: ["read-file", "read-file"] }));
    await expect(loadPermissionPolicy(root)).resolves.toEqual({
      version: 1,
      mode: "restricted",
      allowedTools: ["read-file"],
    });
    await rm(file);
    await mkdir(file);
    await expect(loadPermissionPolicy(root)).rejects.toThrow(/regular file/);
  });

  it("rejects a non-directory .anvil state path", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-policy-"));
    await writeFile(path.join(root, ".anvil"), "not a directory");
    await expect(loadPermissionPolicy(root)).rejects.toThrow(/policy directory must be a real directory/);
  });

  it("rejects symlinked policy directories and files when the host permits links", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-policy-"));
    const outside = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-policy-outside-"));
    try {
      await writeFile(path.join(outside, "permissions.json"), JSON.stringify(DEFAULT_PERMISSION_POLICY));
      const dirLink = await trySymlink(
        outside,
        path.join(root, ".anvil"),
        process.platform === "win32" ? "junction" : "dir"
      );
      if (dirLink) await expect(loadPermissionPolicy(root)).rejects.toThrow(/real directory/);
      if (dirLink)
        await rm(path.join(root, ".anvil"), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      await mkdir(path.join(root, ".anvil"));
      const fileLink = await trySymlink(
        path.join(outside, "permissions.json"),
        path.join(root, ".anvil", "permissions.json"),
        "file"
      );
      if (fileLink) await expect(loadPermissionPolicy(root)).rejects.toThrow(/regular file/);
    } finally {
      await rm(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });

  it("fails closed for proposal-only execution and limits restricted tools to OpenAI read-only IDs", () => {
    expect(DEFAULT_PERMISSION_POLICY).toEqual({ version: 1, mode: "proposal-only", allowedTools: [] });
    expect(() => assertProposalOnlyPolicy(DEFAULT_PERMISSION_POLICY)).not.toThrow();
    for (const allowedTools of [["read-file"], []]) {
      if (allowedTools.length) {
        expect(() => assertProposalOnlyPolicy({ version: 1, mode: "proposal-only", allowedTools })).toThrow(
          /no registered tool executor/
        );
      }
    }
    expect(() => assertProposalOnlyPolicy({ version: 1, mode: "restricted", allowedTools: [] })).toThrow(
      /ANVIL run cannot execute with the configured permission policy.*no registered tool executor/
    );
    const supported = validatePermissionPolicy({
      version: 1,
      mode: "restricted",
      allowedTools: ["list-files", "read-file", "search-code"],
    });
    expect(() => assertSupportedAgentPolicy(supported, "openai")).not.toThrow();
    for (const provider of ["anthropic", "openai-compatible", "claude-code"]) {
      expect(() => assertSupportedAgentPolicy(supported, provider)).toThrow(/only OpenAI/);
    }
    for (const allowedTools of [[], ["shell"], ["read-file", "shell"]]) {
      expect(() => assertSupportedAgentPolicy({ version: 1, mode: "restricted", allowedTools }, "openai")).toThrow(
        /only OpenAI/
      );
    }
    expect(() =>
      assertSupportedAgentPolicy({ version: 1, mode: "proposal-only", allowedTools: ["read-file"] }, "openai")
    ).toThrow(/ANVIL run cannot execute with this permission policy.*only OpenAI/);
  });
});
