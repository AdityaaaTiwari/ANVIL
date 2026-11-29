import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { detectHarnessTargets, installHarness } from "../src/core/harness-installer.js";
import { safeRm } from "./test-helpers.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => safeRm(dir)));
});

async function project(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "anvil-wave2-"));
  dirs.push(dir);
  await writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "demo", scripts: { test: "vitest" } }));
  return dir;
}

const list = async (dir: string): Promise<string[]> => readdir(dir).catch(() => []);

describe("harness targets: Qwen Code, Kimi, Vibe, Hermes, OpenClaw, CodeBuddy", () => {
  it("detects projects that already use them", async () => {
    const root = await project();
    for (const marker of [".qwen", ".kimi-code", ".vibe", ".codebuddy"]) await mkdir(path.join(root, marker));
    await writeFile(path.join(root, "SOUL.md"), "# soul\n");
    await writeFile(path.join(root, ".hermes.md"), "# hermes\n");
    const found = await detectHarnessTargets(root);
    expect(found).toEqual(expect.arrayContaining(["qwen", "kimi", "vibe", "openclaw", "codebuddy"]));
    // Hermes skips AGENTS.md when .hermes.md exists, so it is never added automatically.
    expect(found).not.toContain("hermes");
  });

  it("installs Qwen skills in .qwen/skills and CodeBuddy files in native .codebuddy folders", async () => {
    const root = await project();
    await installHarness({
      projectPath: root,
      anvilVersion: "test",
      targets: ["qwen", "codebuddy"],
      profile: "minimal",
    });
    const qwenSkills = await list(path.join(root, ".qwen/skills"));
    const sharedSkills = await list(path.join(root, ".agents/skills"));
    expect(qwenSkills.length).toBeGreaterThan(0);
    expect(qwenSkills.sort()).toEqual(sharedSkills.sort());
    const skill = await readFile(path.join(root, ".qwen/skills", qwenSkills[0]!, "SKILL.md"), "utf8");
    expect(skill).toMatch(/^---\nname: anvil-/);
    expect((await list(path.join(root, ".codebuddy/agents"))).every((f) => /^anvil-.+\.md$/.test(f))).toBe(true);
    expect((await list(path.join(root, ".codebuddy/agents"))).length).toBeGreaterThan(0);
    expect((await list(path.join(root, ".codebuddy/skills"))).length).toBe(sharedSkills.length);
    expect(await list(path.join(root, ".claude"))).toEqual([]);
    expect(await readFile(path.join(root, "AGENTS.md"), "utf8")).toContain("ANVIL engineering harness");
  });

  it("gives Kimi, Vibe, Hermes and OpenClaw the shared AGENTS.md block and .agents/skills", async () => {
    const root = await project();
    await installHarness({
      projectPath: root,
      anvilVersion: "test",
      targets: ["kimi", "vibe", "hermes", "openclaw"],
      profile: "minimal",
    });
    const agents = await readFile(path.join(root, "AGENTS.md"), "utf8");
    expect(agents.match(/## ANVIL engineering harness/g)).toHaveLength(1);
    expect((await list(path.join(root, ".agents/skills"))).length).toBeGreaterThan(0);
    for (const folder of [".kimi-code", ".vibe", ".hermes", ".openclaw"])
      expect(await list(path.join(root, folder))).toEqual([]);
  });
});
