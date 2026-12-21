import { constants } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { trySymlink } from "./test-helpers.js";

type Fs = typeof import("node:fs/promises");
const hooks = vi.hoisted(() => ({
  realpath: undefined as undefined | ((p: string) => string | undefined),
  lstatSymlinkOnCall: undefined as undefined | { file: string; call: number; seen: number },
  open: undefined as undefined | ((p: string, original: Fs) => Promise<unknown> | undefined),
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<Fs>();
  return {
    ...original,
    realpath: async (p: string) => hooks.realpath?.(String(p)) ?? original.realpath(p),
    lstat: async (p: string, options?: { bigint?: boolean }) => {
      const s = hooks.lstatSymlinkOnCall;
      const info = await original.lstat(p, options as { bigint: false });
      if (s && String(p) === s.file && ++s.seen === s.call) return Object.assign(info, { isSymbolicLink: () => true });
      return info;
    },
    open: async (p: string, ...rest: unknown[]) =>
      (await hooks.open?.(String(p), original)) ?? (original.open as (...a: unknown[]) => unknown)(p, ...rest),
  };
});

const { listWorkspaceDirectory, readWorkspaceFile, assertWorkspacePathAllowed } =
  await import("../src/core/workspace-browser.js");

let base = "";
afterEach(async () => {
  hooks.realpath = hooks.lstatSymlinkOnCall = hooks.open = undefined;
  if (base) await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  base = "";
});

async function workspace(): Promise<string> {
  base = await mkdtemp(path.join(os.tmpdir(), "anvil-browser-race-"));
  const root = path.join(base, "ws");
  await mkdir(path.join(root, "src"), { recursive: true });
  await writeFile(path.join(root, "src", "a.ts"), "export const a = 1;");
  return root;
}

describe("workspace browser path resolution races", () => {
  it("rejects a target whose real path leaves the workspace after the symlink walk", async () => {
    const root = await workspace();
    await mkdir(path.join(base, "outside"));
    hooks.realpath = (p) => (p.endsWith(path.join("ws", "src")) ? path.join(base, "outside") : undefined);
    await expect(listWorkspaceDirectory(root, "src")).rejects.toThrow("Workspace path must stay inside the project.");
  });

  it("rejects a target that becomes a symbolic link after the segment walk", async () => {
    const root = await workspace();
    const { realpath } = await vi.importActual<Fs>("node:fs/promises");
    hooks.lstatSymlinkOnCall = { file: path.join(await realpath(root), "src"), call: 2, seen: 0 };
    await expect(listWorkspaceDirectory(root, "src")).rejects.toThrow("Symbolic links are not browsable.");
  });

  it("accepts '.' and empty segments in a relative path", async () => {
    const root = await workspace();
    const listing = await listWorkspaceDirectory(root, "./src//.");
    expect(listing.path).toBe("src");
    expect(listing.entries.map((e) => e.path)).toEqual(["src/a.ts"]);
  });

  it("lists root-level entries without a leading slash", async () => {
    const root = await workspace();
    const listing = await listWorkspaceDirectory(root);
    expect(listing.entries).toEqual([{ name: "src", path: "src", kind: "directory" }]);
  });

  it("refuses to list a file as a directory", async () => {
    const root = await workspace();
    await expect(listWorkspaceDirectory(root, "src/a.ts")).rejects.toThrow("Workspace path is not a directory.");
  });

  it("skips symbolic link children when listing", async () => {
    const root = await workspace();
    if (!(await trySymlink(path.join(root, "src", "a.ts"), path.join(root, "src", "link.ts"), "file"))) return;
    const listing = await listWorkspaceDirectory(root, "src");
    expect(listing.entries.map((e) => e.name)).toEqual(["a.ts"]);
  });

  it.runIf(process.platform !== "win32")(
    "treats a drive-letter-like colon later in a path as an ordinary name",
    async () => {
      const root = await workspace();
      await mkdir(path.join(root, "src", "a:b"));
      await expect(listWorkspaceDirectory(root, "src/a:b")).resolves.toMatchObject({ path: "src/a:b" });
    }
  );

  it("only blocks key-file extensions at the end of the name", async () => {
    const root = await workspace();
    await writeFile(path.join(root, "src", "notes.key.md"), "# notes");
    await expect(readWorkspaceFile(root, "src/notes.key.md")).resolves.toMatchObject({ name: "notes.key.md" });
    await writeFile(path.join(root, "src", "server.pem"), "x");
    await expect(readWorkspaceFile(root, "src/server.pem")).rejects.toThrow();
  });

  it("checks Windows-style separators against hidden and sensitive names", () => {
    expect(() => assertWorkspacePathAllowed("src\\.env")).toThrow();
    expect(() => assertWorkspacePathAllowed("src\\.git\\config")).toThrow(/Hidden or excluded/);
  });

  it.runIf(process.platform !== "win32")("rejects a preview target that is a directory", async () => {
    const root = await workspace();
    await mkdir(path.join(root, "src", "folder.ts"));
    await expect(readWorkspaceFile(root, "src/folder.ts")).rejects.toThrow("Workspace item is not a regular file.");
  });

  it("rejects a preview file replaced by a different regular file at open (no O_NOFOLLOW, as on Windows)", async () => {
    const root = await workspace();
    const other = path.join(base, "other.ts");
    await writeFile(other, "export const secret = 1;");
    hooks.open = (p, original) =>
      p.endsWith(path.join("src", "a.ts")) ? original.open(other, constants.O_RDONLY) : undefined;
    await expect(readWorkspaceFile(root, "src/a.ts")).rejects.toThrow(/changed while it was being opened/);
  });
});
