import { access, lstat, mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runInstall } from "../src/commands/install.js";
import { detectProjectLanguages } from "../src/core/harness-catalog.js";
import { LEGACY_BLOCK_BEGIN, loadInstallState } from "../src/core/harness-installer.js";
import { safeRm } from "./test-helpers.js";

const dirs: string[] = [];

afterEach(async () => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await Promise.all(dirs.splice(0).map((dir) => safeRm(dir)));
});

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false
  );

async function listFilesRecursive(dir: string): Promise<string[]> {
  const results: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursive(full)));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

async function runCli(command: "install" | "repair" | "uninstall", args: string[]): Promise<string> {
  let out = "";
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out += String(chunk);
    return true;
  }) as typeof process.stdout.write;
  try {
    await runInstall(command, args);
  } finally {
    process.stdout.write = write;
  }
  return out;
}

async function setupProject(): Promise<{
  root: string;
  project: string;
  home: string;
  claudeBefore: string;
  agentsBefore: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), "anvil-roundtrip-"));
  dirs.push(root);
  const home = path.join(root, "home");
  const project = path.join(root, "todo-project");
  await mkdir(home, { recursive: true });
  await mkdir(path.join(project, "src"), { recursive: true });
  await mkdir(path.join(project, ".claude"), { recursive: true });
  // Simulate an initialized git workspace marker plus user-owned Node ESM files.
  await mkdir(path.join(project, ".git"), { recursive: true });
  await writeFile(
    path.join(project, "package.json"),
    JSON.stringify({ name: "todo-app", type: "module", scripts: { test: "node --test" } }, null, 2) + "\n"
  );
  await writeFile(
    path.join(project, "src", "todo.mjs"),
    "export function addTodo(items, text) { return [...items, text]; }\n"
  );

  const claudeBefore =
    JSON.stringify(
      {
        permissions: {
          allow: ["Bash(node --test:*)"],
        },
      },
      null,
      2
    ) + "\n";
  await writeFile(path.join(project, ".claude", "settings.json"), claudeBefore, "utf8");

  const agentsBefore = "# Todo Project\n\nKeep code simple and covered with node:test.\n";
  await writeFile(path.join(project, "AGENTS.md"), agentsBefore, "utf8");

  vi.spyOn(os, "homedir").mockReturnValue(home);
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);

  return { root, project, home, claudeBefore, agentsBefore };
}

async function assertNativeHooksPresent(project: string): Promise<void> {
  const claude = JSON.parse(await readFile(path.join(project, ".claude", "settings.json"), "utf8"));
  expect(claude.permissions.allow).toEqual(["Bash(node --test:*)"]);
  expect(claude.hooks?.PreToolUse?.length).toBeGreaterThan(0);
  expect(claude.hooks?.Stop?.length).toBeGreaterThan(0);

  const cursor = JSON.parse(await readFile(path.join(project, ".cursor", "hooks.json"), "utf8"));
  expect(cursor.hooks?.beforeShellExecution?.length).toBeGreaterThan(0);
  expect(cursor.hooks?.stop?.length).toBeGreaterThan(0);

  const codex = JSON.parse(await readFile(path.join(project, ".codex", "hooks.json"), "utf8"));
  expect(codex.hooks?.PreToolUse?.length).toBeGreaterThan(0);
  expect(codex.hooks?.Stop?.length).toBeGreaterThan(0);

  const gemini = JSON.parse(await readFile(path.join(project, ".gemini", "settings.json"), "utf8"));
  expect(gemini.hooks?.BeforeTool?.length).toBeGreaterThan(0);
  expect(gemini.hooks?.AfterAgent?.length).toBeGreaterThan(0);
  expect(gemini.mcpServers?.anvil).toBeDefined();
}

async function assertCleanUninstall(
  project: string,
  home: string,
  claudeBefore: string,
  agentsBefore: string
): Promise<void> {
  expect(await readFile(path.join(project, ".claude", "settings.json"), "utf8")).toBe(claudeBefore);
  expect(await readFile(path.join(project, "AGENTS.md"), "utf8")).toBe(agentsBefore);

  for (const gone of [
    path.join(project, ".mcp.json"),
    path.join(project, ".cursor"),
    path.join(project, ".codex"),
    path.join(project, ".gemini"),
    path.join(project, ".vscode"),
    path.join(project, ".agents"),
    path.join(project, ".anvil"),
    path.join(project, ".claude", "agents"),
    path.join(project, ".claude", "commands"),
    path.join(project, ".claude", "skills"),
    path.join(project, ".claude", "rules"),
    path.join(project, "opencode.json"),
    path.join(project, "CLAUDE.md"),
    path.join(project, "GEMINI.md"),
    path.join(home, ".codex"),
    path.join(home, ".codeium"),
  ]) {
    expect(await exists(gone), gone).toBe(false);
  }

  const remainingFiles = [...(await listFilesRecursive(project)), ...(await listFilesRecursive(home))];
  for (const file of remainingFiles) {
    const info = await lstat(file);
    if (info.size > 512 * 1024) continue;
    const text = await readFile(file, "utf8");
    expect(text, file).not.toContain("anvil-engineering-workbench");
    expect(text, file).not.toMatch(/<!--\s*anvil:(?:begin|start|end)|>>>\s*anvil/i);
  }
}

describe("anvil install -> profile -> uninstall roundtrip", () => {
  it("detects .mjs/.cjs/.js repos as javascript rather than typescript", async () => {
    const { project } = await setupProject();
    expect(await detectProjectLanguages(project)).toEqual(["javascript"]);
  });

  it("install --hooks -> install --profile minimal -> uninstall restores workspace completely", async () => {
    const { project, home, claudeBefore, agentsBefore } = await setupProject();

    await runCli("install", [project, "--hooks"]);
    expect(process.exitCode).not.toBe(1);
    await assertNativeHooksPresent(project);

    const profileOut = await runCli("install", [project, "--profile", "minimal"]);
    expect(process.exitCode).not.toBe(1);
    expect(profileOut).toContain("languages javascript");
    expect(profileOut).not.toContain("languages typescript");
    expect((await loadInstallState(project))?.languages).toEqual(["javascript"]);
    await assertNativeHooksPresent(project);
    expect(await exists(path.join(project, ".agents", "skills"))).toBe(true);

    await runCli("uninstall", [project]);
    expect(process.exitCode).not.toBe(1);
    await assertCleanUninstall(project, home, claudeBefore, agentsBefore);
  });

  it("install --profile minimal -> install --hooks -> uninstall restores workspace completely", async () => {
    const { project, home, claudeBefore, agentsBefore } = await setupProject();

    const profileOut = await runCli("install", [project, "--profile", "minimal"]);
    expect(process.exitCode).not.toBe(1);
    expect(profileOut).toContain("languages javascript");

    await runCli("install", [project, "--hooks"]);
    expect(process.exitCode).not.toBe(1);
    await assertNativeHooksPresent(project);
    expect(await exists(path.join(project, ".agents", "skills"))).toBe(true);

    await runCli("uninstall", [project]);
    expect(process.exitCode).not.toBe(1);
    await assertCleanUninstall(project, home, claudeBefore, agentsBefore);
  });

  it("accepts legacy anvil:start markers on install --profile, repair, and uninstall", async () => {
    const { project, home, claudeBefore, agentsBefore } = await setupProject();
    await writeFile(
      path.join(project, "AGENTS.md"),
      `${agentsBefore}\n${LEGACY_BLOCK_BEGIN}\n## ANVIL verification\n- legacy line\n<!-- anvil:end -->\n`,
      "utf8"
    );

    await runCli("install", [project, "--profile", "minimal", "--hooks"]);
    expect(process.exitCode).not.toBe(1);
    const updated = await readFile(path.join(project, "AGENTS.md"), "utf8");
    expect(updated).toContain("<!-- anvil:begin");
    expect(updated).not.toContain("<!-- anvil:start");

    await runCli("repair", [project]);
    expect(process.exitCode).not.toBe(1);

    await runCli("uninstall", [project]);
    expect(process.exitCode).not.toBe(1);
    await assertCleanUninstall(project, home, claudeBefore, agentsBefore);
  });
});
