import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  assertWorkspacePathAllowed,
  listWorkspaceDirectory,
  readWorkspaceFile,
} from "../src/core/workspace-browser.js";
import { trySymlink } from "./test-helpers.js";

let root = "";
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  root = "";
});

describe("workspace browser mutation boundaries", () => {
  it("normalizes mixed separators and reports nested paths and parents", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-browser-"));
    await mkdir(path.join(root, "src", "nested"), { recursive: true });
    await writeFile(path.join(root, "src", "nested", "entry.TS"), "export const ok = true;");
    const directory = await listWorkspaceDirectory(root, path.join("src", "nested"));
    expect(directory.path).toBe(path.posix.join("src", "nested"));
    expect(directory.parent).toBe("src");
    expect(directory.entries).toEqual([
      expect.objectContaining({ name: "entry.TS", path: path.posix.join("src", "nested", "entry.TS"), kind: "file" }),
    ]);
    const native = path.join("src", "nested");
    const mixed =
      process.platform === "win32" ? native.replace(/\\/g, path.posix.sep) : native.replace(/\//g, path.win32.sep);
    expect((await readWorkspaceFile(root, path.join(mixed, "entry.TS"))).extension).toBe("ts");
  });

  it("denies absolute, drive, UNC, traversal, hidden, excluded, and case-insensitive secret names", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-browser-"));
    const denied = [
      ["..", "outside"].join(path.sep),
      `src\\..\\outside`,
      path.resolve(root, "outside"),
      "C:relative",
      ".env",
      path.join("src", ".git"),
      path.join("src", "NoDe_MoDuLeS"),
      path.join("src", "API_TOKEN.ts"),
      path.join("src", "identity.PEM"),
      path.join("src", "client.SeCrEtS.json"),
    ];
    if (process.platform === "win32") {
      const unc = path.win32.join("\\\\server", "share");
      await mkdir(path.join(root, "server", "share"), { recursive: true });
      denied.push(unc);
    } else {
      const absolute = path.resolve(root, "outside");
      const mirrorSegments = absolute.split(path.sep).filter(Boolean);
      await mkdir(path.join(root, ...mirrorSegments), { recursive: true });
      denied.push(absolute);
    }
    for (const input of denied) {
      await expect(listWorkspaceDirectory(root, input)).rejects.toThrow();
      await expect(readWorkspaceFile(root, input)).rejects.toThrow();
    }
    for (const input of [
      path.join("src", "API_TOKEN.ts"),
      "client.SeCrEtS.json",
      "identity.PEM",
      path.join("src", ".git"),
    ]) {
      expect(() => assertWorkspacePathAllowed(input)).toThrow(/Sensitive|Hidden or excluded/);
    }
  });

  it("lists only previewable public entries, sorts directories first, and caps the result at 200", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-browser-"));
    await mkdir(path.join(root, "z-directory"));
    await mkdir(path.join(root, "node_modules"));
    await writeFile(path.join(root, ".env"), "secret");
    await writeFile(path.join(root, ".hidden.ts"), "private");
    await writeFile(path.join(root, "token.ts"), "secret");
    await writeFile(path.join(root, "binary.bin"), "not previewable");
    await writeFile(path.join(root, "A.MD"), "readme");
    for (let index = 0; index < 205; index++) {
      await writeFile(path.join(root, `file-${String(index).padStart(3, "0")}.ts`), "x");
    }
    const listing = await listWorkspaceDirectory(root);
    expect(listing.entries).toHaveLength(200);
    expect(listing.truncated).toBe(true);
    expect(listing.entries[0]).toMatchObject({ name: "z-directory", kind: "directory" });
    expect(listing.entries.map((entry) => entry.name)).not.toContain(".env");
    expect(listing.entries.map((entry) => entry.name)).not.toContain(".hidden.ts");
    expect(listing.entries.map((entry) => entry.name)).not.toContain("token.ts");
    expect(listing.entries.map((entry) => entry.name)).not.toContain("binary.bin");
    expect(listing.entries.find((entry) => entry.name === "A.MD")).toMatchObject({ kind: "file", extension: "MD" });
  });

  it("distinguishes an exactly full 200-entry listing and sorts directories before files", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-browser-"));
    await mkdir(path.join(root, "z-directory"));
    await mkdir(path.join(root, "a-directory"));
    await writeFile(path.join(root, "zeta.ts"), "z");
    await writeFile(path.join(root, "alpha.ts"), "a");
    for (let index = 0; index < 196; index++) {
      await writeFile(path.join(root, `item-${String(index).padStart(3, "0")}.ts`), "x");
    }
    const listing = await listWorkspaceDirectory(root);
    expect(listing.entries).toHaveLength(200);
    expect(listing.truncated).toBe(false);
    expect(listing.entries.slice(0, 2).map((entry) => entry.name)).toEqual(["a-directory", "z-directory"]);
    const files = listing.entries.slice(2).map((entry) => entry.name);
    expect(files).toEqual([...files].sort((a, b) => a.localeCompare(b)));
  });

  it("previews exactly 128 KiB, rejects one byte more, unsupported types, binary data, and directories", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-browser-"));
    await mkdir(path.join(root, "folder"));
    await writeFile(path.join(root, "exact.txt"), "x".repeat(128 * 1024));
    await writeFile(path.join(root, "over.txt"), "x".repeat(128 * 1024 + 1));
    await writeFile(path.join(root, "nul.txt"), "a\u0000b");
    await writeFile(path.join(root, "secret.pem"), "key");
    await writeFile(path.join(root, "unknown.bin"), "bytes");
    expect((await readWorkspaceFile(root, "exact.txt")).size).toBe(128 * 1024);
    await expect(readWorkspaceFile(root, "over.txt")).rejects.toThrow(/128 KiB/);
    await expect(readWorkspaceFile(root, "nul.txt")).rejects.toThrow(/Binary/);
    await expect(readWorkspaceFile(root, "secret.pem")).rejects.toThrow(/Sensitive|file type/);
    await expect(readWorkspaceFile(root, "unknown.bin")).rejects.toThrow(/file type/);
    await expect(readWorkspaceFile(root, "folder")).rejects.toThrow();
  });

  it("does not expose symlinked files or directories when the host permits creating them", async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-browser-"));
    const outside = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-outside-"));
    try {
      await writeFile(path.join(outside, "outside.ts"), "private");
      await mkdir(path.join(outside, "folder"));
      const fileLink = await trySymlink(path.join(outside, "outside.ts"), path.join(root, "linked.ts"), "file");
      const dirLink = await trySymlink(
        path.join(outside, "folder"),
        path.join(root, "linked-folder"),
        process.platform === "win32" ? "junction" : "dir"
      );
      const names = (await listWorkspaceDirectory(root)).entries.map((entry) => entry.name);
      if (fileLink) {
        expect(names).not.toContain("linked.ts");
        await expect(readWorkspaceFile(root, "linked.ts")).rejects.toThrow();
      }
      if (dirLink) {
        expect(names).not.toContain("linked-folder");
        await expect(listWorkspaceDirectory(root, "linked-folder")).rejects.toThrow(/Symbolic links/);
      }
    } finally {
      await rm(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  });
});
