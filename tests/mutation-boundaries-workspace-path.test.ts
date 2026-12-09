import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createWorkspaceResolver } from "../src/mcp/workspace-path.js";

let root = "";
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  root = "";
});

describe("workspace resolver mutation boundaries", () => {
  it("accepts the default root, normalized dot segments, and mixed separators", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-path-"));
    await mkdir(path.join(root, "src", "nested"), { recursive: true });
    const resolve = createWorkspaceResolver(root);
    expect(await resolve()).toBe(root);
    expect(await resolve(".")).toBe(root);
    expect(await resolve(["src", "nested"].join(path.sep))).toBe(path.join(root, "src", "nested"));
    const native = path.join("src", "nested");
    const mixed =
      process.platform === "win32" ? native.replace(/\\/g, path.posix.sep) : native.replace(/\//g, path.win32.sep);
    expect(await resolve(mixed)).toBe(path.join(root, "src", "nested"));
    expect(await resolve(["src", ".", "nested", ""].join(path.sep))).toBe(path.join(root, "src", "nested"));
  });

  it("rejects traversal in either separator style and absolute or drive-qualified inputs", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-path-"));
    const resolve = createWorkspaceResolver(root);
    for (const input of [
      ["..", "outside"].join(path.sep),
      `src\\..\\outside`,
      path.posix.join("src", "..", "outside"),
    ]) {
      await expect(resolve(input)).rejects.toThrow(/outside/);
    }
    await expect(resolve(path.resolve(root, "outside"))).rejects.toThrow(/workspace-relative/);
    await expect(resolve("C:relative")).rejects.toThrow(/workspace-relative/);
    if (process.platform === "win32") {
      const unc = path.win32.join("\\\\server", "share");
      await mkdir(path.join(root, "server", "share"), { recursive: true });
      await expect(resolve(unc)).rejects.toThrow(/workspace-relative/);
    } else {
      const absolute = path.resolve(root, "outside");
      const mirrorSegments = absolute.split(path.sep).filter(Boolean);
      await mkdir(path.join(root, ...mirrorSegments), { recursive: true });
      await expect(resolve(absolute)).rejects.toThrow(/workspace-relative/);
    }
  });

  it("enforces the 500 character boundary and rejects null bytes and non-string inputs", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-path-"));
    const resolve = createWorkspaceResolver(root);
    const atLimit = await resolve("x".repeat(500)).then(
      () => "resolved",
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    );
    expect(atLimit).not.toMatch(/workspace-relative/);
    await expect(resolve("x".repeat(501))).rejects.toThrow(/workspace-relative/);
    await expect(resolve("bad\u0000path")).rejects.toThrow();
    await expect(resolve(42 as unknown as string)).rejects.toThrow(/workspace-relative/);
  });

  it("denies hidden, excluded, and secret paths before touching the filesystem", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-path-"));
    const resolve = createWorkspaceResolver(root);
    for (const input of [
      ".env",
      path.join("src", ".claude"),
      path.join("src", "node_modules"),
      "credentials.txt",
      "private-key.pem",
    ]) {
      await expect(resolve(input)).rejects.toThrow(/Hidden or excluded|Sensitive workspace paths/);
    }
  });

  it("rejects files and returns the workspace-native target for a real directory", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-path-"));
    const directory = path.join(root, "project");
    await mkdir(directory);
    await writeFile(path.join(directory, "notes.txt"), "not a directory");
    const resolve = createWorkspaceResolver(root);
    await expect(resolve("project")).resolves.toBe(directory);
    await expect(resolve(path.join("project", "notes.txt"))).rejects.toThrow(/directory/);
  });
});
