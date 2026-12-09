import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readWorkspaceFile } from "../src/core/workspace-browser.js";
import { trySymlink } from "./test-helpers.js";

const race = vi.hoisted(() => ({ file: "", target: "" }));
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
      return original.open(...args);
    },
  };
});

let root = "";
let outside = "";
afterEach(async () => {
  race.file = "";
  race.target = "";
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  if (outside) await rm(outside, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  root = "";
  outside = "";
});

describe("final-component symlink race boundaries", () => {
  // On Windows O_NOFOLLOW is undefined, so this replacement is currently followed (workspace-browser.ts:167).
  // Keep it as an expected failure on Windows until production code can reject the final-component race there.
  const raceTest = process.platform === "win32" ? it.fails : it;
  raceTest("does not read a file replaced by an outside symlink between validation and open", async ({ skip }) => {
    root = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-race-"));
    outside = await mkdtemp(path.join(os.tmpdir(), "anvil-boundary-race-outside-"));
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
});
