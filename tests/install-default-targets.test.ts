import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runInstall } from "../src/commands/install.js";
import { DEFAULT_TARGETS, HARNESS_TARGETS, parseTargets } from "../src/core/harness-installer.js";
import { safeRm } from "./test-helpers.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => safeRm(dir)));
});

async function project(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "anvil-install-targets-"));
  dirs.push(dir);
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "demo" }));
  return dir;
}

async function dryRunPaths(args: string[]): Promise<string[]> {
  let out = "";
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    await runInstall("install", [...args, "--dry-run", "--json", "--catalog-only"]);
  } finally {
    process.stdout.write = write;
  }
  const result = JSON.parse(out) as { changes: Array<{ path: string }> };
  return result.changes.map((change) => change.path);
}

describe("anvil install default targets", () => {
  it("parses default and all", () => {
    expect(parseTargets(undefined)).toEqual([...DEFAULT_TARGETS]);
    expect(parseTargets("default")).toEqual([...DEFAULT_TARGETS]);
    expect(parseTargets("all")).toEqual(HARNESS_TARGETS.filter((t) => t !== "claude-desktop"));
  });

  it("writes catalog files only for the defaults plus harnesses the project uses", async () => {
    const plain = await project();
    const plainPaths = await dryRunPaths([plain, "--profile", "minimal"]);
    expect(plainPaths.some((p) => p.startsWith(".claude/"))).toBe(true);
    for (const folder of [".qwen/", ".codebuddy/", ".kiro/", ".clinerules/"])
      expect(plainPaths.some((p) => p.startsWith(folder))).toBe(false);

    const withQwen = await project();
    await mkdir(path.join(withQwen, ".qwen"));
    const qwenPaths = await dryRunPaths([withQwen, "--profile", "minimal"]);
    expect(qwenPaths.some((p) => p.startsWith(".qwen/skills/"))).toBe(true);
    expect(qwenPaths.some((p) => p.startsWith(".codebuddy/"))).toBe(false);
  });

  it("prints a .gitignore note after writing .agents/mcp_config.json without editing .gitignore", async () => {
    const dir = await project();
    let out = "";
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => {
      out += String(chunk);
      return true;
    }) as typeof process.stdout.write;
    try {
      await runInstall("install", [dir, "--hooks", "--target", "antigravity"]);
    } finally {
      process.stdout.write = write;
    }
    expect(out).toContain(
      "Note: .agents/mcp_config.json contains a machine-specific path; add it to .gitignore if you don't want it committed."
    );
    expect(existsSync(path.join(dir, ".gitignore"))).toBe(false);
  });
});
