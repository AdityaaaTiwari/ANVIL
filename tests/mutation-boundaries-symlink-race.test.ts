import { afterEach, describe, expect, it, vi } from "vitest";
import { constants } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readWorkspaceFile } from "../src/core/workspace-browser.js";
import { trySymlink } from "./test-helpers.js";

const race = vi.hoisted(() => ({ file: "", target: "", noFollowUnsupported: false }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...original,
    open: async (...args: Parameters<typeof original.open>) => {
      const file = args[0];
      if (race.file && file === race.file) {
        const linkPath = race.file;
        const linkTarget = race.target;
        race.file = "";
        await original.unlink(linkPath);
        await original.symlink(linkTarget, linkPath, "file");
      }
      if (race.noFollowUnsupported && typeof args[1] === "number" && constants.O_NOFOLLOW)
        // Emulate Windows, where O_NOFOLLOW does not exist and the swapped symlink is followed.
        return original.open(args[0], args[1] & ~constants.O_NOFOLLOW, args[2]);
      return original.open(...args);
    },
  };
});

let root = "";
let outside = "";
afterEach(async () => {
  race.file = "";
  race.target = "";
  race.noFollowUnsupported = false;
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  if (outside) await rm(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  root = "";
  outside = "";
});

describe("final-component symlink race boundaries", () => {
  // Linux/macOS: O_NOFOLLOW rejects the swapped symlink. Windows: the post-open lstat/ino check rejects it.
  it("does not read a file replaced by an outside symlink between validation and open", async ({ skip }) => {
    root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-race-")));
    outside = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-race-outside-")));
    const file = path.join(root, "preview.ts");
    const outsideFile = path.join(outside, "outside.ts");
    const probe = path.join(root, "symlink-permission-probe.ts");
    await writeFile(file, "export const value = 'inside';");
    await writeFile(outsideFile, "export const value = 'outside';");
    if (!(await trySymlink(outsideFile, probe, "file"))) {
      skip();
      return;
    }
    await rm(probe, { force: true, maxRetries: 10, retryDelay: 200 });
    race.file = file;
    race.target = outsideFile;
    await expect(readWorkspaceFile(root, "preview.ts")).rejects.toThrow();
  });

  it("rejects the swap even where O_NOFOLLOW is unavailable (Windows)", async ({ skip }) => {
    root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-race-")));
    outside = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-race-outside-")));
    const file = path.join(root, "preview.ts");
    const outsideFile = path.join(outside, "outside.ts");
    const probe = path.join(root, "symlink-permission-probe.ts");
    await writeFile(file, "export const value = 'inside';");
    await writeFile(outsideFile, "export const value = 'outside';");
    if (!(await trySymlink(outsideFile, probe, "file"))) {
      skip();
      return;
    }
    await rm(probe, { force: true, maxRetries: 10, retryDelay: 200 });
    race.noFollowUnsupported = true;
    race.file = file;
    race.target = outsideFile;
    await expect(readWorkspaceFile(root, "preview.ts")).rejects.toThrow(/changed while it was being opened/);
  });
});
