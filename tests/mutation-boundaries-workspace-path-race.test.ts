import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// Simulates a race: a directory that passed the lstat walk resolves (realpath) somewhere else.
const race = vi.hoisted(() => ({ from: "", to: "" }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...original,
    realpath: async (p: Parameters<typeof original.realpath>[0]) =>
      race.from && String(p) === race.from ? race.to : original.realpath(p),
  };
});

const { createWorkspaceResolver } = await import("../src/mcp/workspace-path.js");

let base = "";
afterEach(async () => {
  race.from = "";
  race.to = "";
  if (base) await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  base = "";
});

async function setup(): Promise<{ root: string; target: string; canonicalRoot: string }> {
  base = await mkdtemp(path.join(os.tmpdir(), "anvil-wsp-race-"));
  const root = path.join(base, "ws");
  const target = path.join(root, "app");
  await mkdir(target, { recursive: true });
  const { realpath } = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  return { root, target, canonicalRoot: await realpath(root) };
}

describe("workspace resolver containment check after realpath", () => {
  it.each([
    ["a sibling directory that shares the root's name prefix", (r: string) => r + "2"],
    ["the parent of the workspace", (r: string) => path.dirname(r)],
    ["a directory two levels up", (r: string) => path.join(path.dirname(r), "..", "elsewhere")],
  ])("rejects a path that resolves to %s", async (_label, outside) => {
    const { root, target, canonicalRoot } = await setup();
    const escaped = path.resolve(outside(canonicalRoot));
    await mkdir(escaped, { recursive: true });
    race.from = target;
    race.to = escaped;
    await expect(createWorkspaceResolver(root)("app")).rejects.toThrow(
      "Requested project path is outside the configured ANVIL workspace."
    );
  });

  it("accepts the workspace root itself and a real child directory", async () => {
    const { root, target } = await setup();
    const resolve = createWorkspaceResolver(root);
    await expect(resolve(".")).resolves.toBe(path.resolve(root));
    await expect(resolve("app")).resolves.toBe(target);
  });

  it("accepts a resolved child whose name starts with two dots (not a parent reference)", async () => {
    const { root, target, canonicalRoot } = await setup();
    const dotted = path.join(canonicalRoot, "..cache");
    await mkdir(dotted);
    race.from = target;
    race.to = dotted;
    await expect(createWorkspaceResolver(root)("app")).resolves.toBe(target);
  });

  it.runIf(process.platform === "win32")("treats a case-only difference as inside on Windows", async () => {
    const { root, target, canonicalRoot } = await setup();
    race.from = target;
    race.to = path.join(canonicalRoot.toUpperCase(), "APP");
    await expect(createWorkspaceResolver(root)("app")).resolves.toBe(target);
  });

  it.runIf(process.platform !== "win32")(
    "treats a case-only difference as outside on case-sensitive systems",
    async () => {
      const { root, target, canonicalRoot } = await setup();
      const upper = path.join(path.dirname(canonicalRoot), path.basename(canonicalRoot).toUpperCase(), "app");
      await mkdir(upper, { recursive: true });
      race.from = target;
      race.to = upper;
      await expect(createWorkspaceResolver(root)("app")).rejects.toThrow(/outside the configured ANVIL workspace/);
    }
  );
});
