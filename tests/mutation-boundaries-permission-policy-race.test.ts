import { constants } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

type Fs = typeof import("node:fs/promises");
const hooks = vi.hoisted(() => ({
  lstat: undefined as undefined | ((p: string) => unknown),
  open: undefined as undefined | ((p: string, original: Fs) => Promise<unknown> | undefined),
  realpath: undefined as undefined | ((p: string) => string | undefined),
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<Fs>();
  return {
    ...original,
    lstat: async (p: string, ...rest: unknown[]) => {
      const hooked = hooks.lstat?.(String(p));
      if (hooked !== undefined) {
        if (hooked instanceof Error || (hooked && typeof hooked === "object" && "throw" in hooked))
          throw (hooked as { throw?: unknown }).throw ?? hooked;
        return hooked;
      }
      return (original.lstat as (...a: unknown[]) => unknown)(p, ...rest);
    },
    open: async (p: string, ...rest: unknown[]) =>
      (await hooks.open?.(String(p), original)) ?? (original.open as (...a: unknown[]) => unknown)(p, ...rest),
    realpath: async (p: string) => hooks.realpath?.(String(p)) ?? original.realpath(p),
  };
});

const { loadPermissionPolicy, DEFAULT_PERMISSION_POLICY } = await import("../src/core/permission-policy.js");

let base = "";
afterEach(async () => {
  hooks.lstat = hooks.open = hooks.realpath = undefined;
  if (base) await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  base = "";
});

async function project(): Promise<{ root: string; file: string }> {
  base = await mkdtemp(path.join(os.tmpdir(), "anvil-perm-race-"));
  const root = path.join(base, "proj");
  await mkdir(path.join(root, ".anvil"), { recursive: true });
  const file = path.join(root, ".anvil", "permissions.json");
  await writeFile(file, JSON.stringify({ version: 1, mode: "restricted", allowedTools: ["read-file"] }));
  return { root, file };
}

const isPolicyFile = (p: string) => p.endsWith(path.join(".anvil", "permissions.json"));

describe("permission policy loader races and errors", () => {
  it("reports ELOOP at open as a symlinked policy file", async () => {
    const { root } = await project();
    hooks.open = (p) =>
      isPolicyFile(p) ? Promise.reject(Object.assign(new Error("loop"), { code: "ELOOP" })) : undefined;
    await expect(loadPermissionPolicy(root)).rejects.toThrow(
      ".anvil/permissions.json policy file must be a regular file, not a symbolic link."
    );
  });

  it("rethrows other open errors unchanged", async () => {
    const { root } = await project();
    hooks.open = (p) =>
      isPolicyFile(p) ? Promise.reject(Object.assign(new Error("denied"), { code: "EACCES" })) : undefined;
    await expect(loadPermissionPolicy(root)).rejects.toThrow("denied");
  });

  it("treats ENOENT at open (file vanished) as no policy", async () => {
    const { root } = await project();
    hooks.open = (p) =>
      isPolicyFile(p) ? Promise.reject(Object.assign(new Error("gone"), { code: "ENOENT" })) : undefined;
    await expect(loadPermissionPolicy(root)).resolves.toEqual(DEFAULT_PERMISSION_POLICY);
  });

  it.each([
    ["a plain object without code", { throw: { message: "x" } }],
    ["an EPERM error", Object.assign(new Error("perm"), { code: "EPERM" })],
    ["a thrown string", { throw: "boom" }],
    ["a thrown null", { throw: null }],
  ])("does not treat %s from lstat as a missing policy", async (_label, failure) => {
    const { root } = await project();
    hooks.lstat = (p) => (p.endsWith(".anvil") ? failure : undefined);
    let rejected = false;
    await loadPermissionPolicy(root).catch(() => {
      rejected = true;
    });
    expect(rejected).toBe(true);
  });

  it.runIf(process.platform !== "win32")("rejects a policy path that turns into a directory at open", async () => {
    const { root, file } = await project();
    hooks.open = async (p, original) => {
      if (!isPolicyFile(p)) return undefined;
      await rm(file);
      await mkdir(file);
      return original.open(file, constants.O_RDONLY);
    };
    await expect(loadPermissionPolicy(root)).rejects.toThrow(/must be a regular file/);
  });

  it("rejects a policy file whose real path leaves the project", async () => {
    const { root } = await project();
    hooks.realpath = (p) => (isPolicyFile(p) ? path.join(base, "outside", "permissions.json") : undefined);
    await expect(loadPermissionPolicy(root)).rejects.toThrow(
      "The permission policy file must stay inside the project."
    );
  });

  it("rejects a policy file swapped for another file between check and open (no O_NOFOLLOW, as on Windows)", async () => {
    const { root, file } = await project();
    const outside = path.join(base, "outside.json");
    await writeFile(outside, JSON.stringify({ version: 1, mode: "restricted", allowedTools: ["run-shell"] }));
    hooks.open = (p, original) => (isPolicyFile(p) ? original.open(outside, constants.O_RDONLY) : undefined);
    await expect(loadPermissionPolicy(root)).rejects.toThrow(/changed while it was being opened/);
    expect(file).toBeTruthy();
  });
});
