import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  addProjectMemory,
  buildProjectMemoryContext,
  globalMemoryRoot,
  latestHandoff,
  listProjectMemory,
  searchMemory,
} from "../src/core/project-memory.js";
import { safeRm } from "./test-helpers.js";

const dirs: string[] = [];
const origAnvilHome = process.env.ANVIL_HOME;

afterEach(async () => {
  if (origAnvilHome === undefined) delete process.env.ANVIL_HOME;
  else process.env.ANVIL_HOME = origAnvilHome;
  await Promise.all(dirs.splice(0).map((dir) => safeRm(dir)));
});

async function workspace(prefix = "anvil-mem-extra-"): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

describe("project-memory edge cases, search, global layer, and handoffs", () => {
  it("validates memory kinds, empty content, oversized content, and entry caps on write", async () => {
    const root = await workspace();
    await expect(addProjectMemory(root, { kind: "invalid" as unknown as "fact", content: "hi" })).rejects.toThrow(
      "Memory kind is not supported."
    );
    await expect(addProjectMemory(root, { kind: "fact", content: "   " })).rejects.toThrow(
      "Memory content cannot be empty."
    );
    await expect(addProjectMemory(root, { kind: "fact", content: "x".repeat(4001) })).rejects.toThrow(
      "Memory content must be at most 4000 characters."
    );

    // Pre-populate 500 valid entries to test write cap
    await mkdir(path.join(root, ".anvil"), { recursive: true });
    const now = new Date().toISOString();
    const entries = Array.from({ length: 500 }, (_, i) => ({
      id: `mem-entry-${i}`,
      kind: "fact",
      content: `Fact ${i}`,
      tags: [],
      createdAt: now,
      updatedAt: now,
    }));
    await writeFile(path.join(root, ".anvil", "memory.json"), JSON.stringify({ version: 1, entries }));

    await expect(addProjectMemory(root, { kind: "fact", content: "overflow" })).rejects.toThrow(
      "limited to 500 entries"
    );
  });

  it("rejects oversized files, unsupported document versions, and >500 entries on read", async () => {
    const root = await workspace();
    await mkdir(path.join(root, ".anvil"), { recursive: true });
    const file = path.join(root, ".anvil", "memory.json");

    await writeFile(file, JSON.stringify({ version: 99, entries: [] }));
    await expect(listProjectMemory(root)).rejects.toThrow("unsupported format");

    const now = new Date().toISOString();
    const overLimit = Array.from({ length: 501 }, (_, i) => ({
      id: `mem-${i}`,
      kind: "fact",
      content: "item",
      tags: [],
      createdAt: now,
      updatedAt: now,
    }));
    await writeFile(file, JSON.stringify({ version: 1, entries: overLimit }));
    await expect(listProjectMemory(root)).rejects.toThrow("exceeds the entry limit");

    await writeFile(file, " ".repeat(2 * 1024 * 1024 + 16));
    await expect(listProjectMemory(root)).rejects.toThrow("2 MiB safety limit");
  });

  it("skips oversized entries during budget packing, searches local + global memory, and returns latest handoff", async () => {
    const project = await workspace("anvil-mem-proj-");
    const globalHome = await workspace("anvil-mem-home-");
    process.env.ANVIL_HOME = globalHome;
    expect(globalMemoryRoot()).toBe(path.resolve(globalHome));

    // With min safeBudget = 100 tokens -> 400 chars: large 500-char entry is skipped while short entry fits
    await addProjectMemory(project, { kind: "decision", content: "A".repeat(500), tags: ["big"] });
    await addProjectMemory(project, { kind: "fact", content: "Short postgres pool note", tags: ["postgres"] });
    const ctx = await buildProjectMemoryContext(project, "big postgres", 50);
    expect(ctx.text).toContain("Short postgres pool note");
    expect(ctx.text).not.toContain("A".repeat(50));

    // Global entry + project handoff
    await addProjectMemory(globalHome, {
      kind: "preference",
      content: "Global preference: postgres strict SQL",
      tags: ["postgres"],
    });

    await expect(latestHandoff(project)).resolves.toBeUndefined();
    const handoff = await addProjectMemory(project, {
      kind: "handoff",
      content: "Finish coverage tests next",
      tags: ["handoff"],
    });
    await expect(latestHandoff(project)).resolves.toMatchObject({ id: handoff.id });

    const hits = await searchMemory(project, "postgres", { includeGlobal: true, limit: 5 });
    expect(hits.some((h) => h.layer === "project" && h.entry.content.includes("Short postgres"))).toBe(true);
    expect(hits.some((h) => h.layer === "global" && h.entry.content.includes("Global preference"))).toBe(true);

    const kindFiltered = await searchMemory(project, "", { kinds: ["handoff"], includeGlobal: true });
    expect(kindFiltered).toHaveLength(1);
    expect(kindFiltered[0]?.entry.id).toBe(handoff.id);
  });
});
