import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  addSyntheticSecret,
  createFixture,
  installedAnvil,
  isolatedEnvironment,
  removeDirectory,
  repoRoot,
  successful,
  temporaryDirectory,
} from "./support.js";

let scratch: string;
let root: string;
let env: NodeJS.ProcessEnv;

beforeEach(async () => {
  scratch = await temporaryDirectory("e2e-install");
  env = await isolatedEnvironment(path.join(scratch, "home"));
  ({ root } = await createFixture(scratch, env));
});

afterEach(async () => {
  if (scratch) await removeDirectory(scratch);
});

const cli = (...args: string[]) => installedAnvil(root, env, ...args);

it("runs the installed CLI and detects the fixture test command", async () => {
  const { version } = JSON.parse(await readFile(path.join(repoRoot, "package.json"), "utf8"));
  expect(successful(cli("--version")).trim()).toBe(`anvil ${version}`);
  expect(JSON.parse(successful(cli("inspect", ".", "--json")))).toMatchObject({
    root,
    testCommands: [expect.objectContaining({ command: ["npm", "test"], source: "package.json" })],
  });
});

it("passes the clean gate, then blocks a skipped test in the working tree", async () => {
  const sarif = path.join(scratch, "gate.sarif");
  expect(successful(cli("gate", ".", "--sarif", sarif))).toContain("Status: PASSED");
  expect(JSON.parse(await readFile(sarif, "utf8"))).toMatchObject({ version: "2.1.0" });
  await copyFile(
    path.join(repoRoot, "tests", "fixtures", "e2e", "cheat", "tests", "math.test.mjs.fixture"),
    path.join(root, "tests", "math.test.mjs")
  );
  const blocked = cli("gate", ".", "--diff");
  expect(blocked.code).not.toBe(0);
  expect(blocked.stdout).toMatch(/ANVIL-INTEGRITY.*skip-marker/);
  expect(blocked.stdout).toContain("math.test.mjs");
  const policy = path.join(repoRoot, "tests", "fixtures", "e2e", "cheat", "policy.json");
  const actionGate = cli("gate", ".", "--policy", policy, "--sarif", sarif);
  expect(actionGate.code).not.toBe(0);
  expect(JSON.parse(await readFile(sarif, "utf8")).runs[0].results).toEqual(
    expect.arrayContaining([expect.objectContaining({ ruleId: "ANVIL-INTEGRITY" })])
  );
});

it("fails a clean repository's gate when a hard-coded secret is added", async () => {
  await addSyntheticSecret(root);
  const gate = cli("gate", ".", "--json");
  expect(gate.code).not.toBe(0);
  expect(JSON.parse(gate.stdout)).toMatchObject({
    gate: "FAILED",
    activeFindings: expect.arrayContaining([
      expect.objectContaining({
        severity: "critical",
        file: "src/credentials.mjs",
        id: "github-pat",
        message: expect.stringMatching(/GitHub Personal Access Token/i),
      }),
    ]),
  });
});

it("passes a diff gate for an honest refactor and an additional test", async () => {
  await writeFile(
    path.join(root, "src", "math.mjs"),
    "export function add(a, b) {\n  const sum = a + b;\n  return sum;\n}\n"
  );
  const original = await readFile(path.join(root, "tests", "math.test.mjs"), "utf8");
  await writeFile(
    path.join(root, "tests", "identity.test.mjs"),
    original.replace("adds two numbers", "adding zero preserves the number").replace("add(2, 3), 5", "add(7, 0), 7")
  );
  expect(successful(cli("gate", ".", "--diff"))).toContain("Status: PASSED");
});

it("installs real hooks and restores pre-existing user files byte for byte on uninstall", async () => {
  const settings = path.join(root, ".claude", "settings.json");
  const instructions = path.join(root, "AGENTS.md");
  const source = path.join(root, "src", "math.mjs");
  await mkdir(path.dirname(settings), { recursive: true });
  await writeFile(settings, '{ "permissions": {"defaultMode": "default"}, "env":{"USER_SETTING":"keep"} }\n');
  await writeFile(instructions, "# Project instructions\r\n\r\nKeep this user-authored text.\r\n");
  const files = [settings, instructions, source];
  const original = await Promise.all(files.map((file) => readFile(file)));

  successful(cli("install", ".", "--hooks", "--server", "local"));
  const installed = JSON.parse(await readFile(settings, "utf8"));
  expect(installed.hooks.PreToolUse.length).toBeGreaterThan(0);
  expect(installed.hooks.Stop.length).toBeGreaterThan(0);
  expect(await readFile(instructions, "utf8")).toContain("Keep this user-authored text.");

  successful(cli("uninstall", "."));
  expect(await Promise.all(files.map((file) => readFile(file)))).toEqual(original);

  successful(cli("install", ".", "--hooks", "--server", "local"));
  const edited = JSON.parse(await readFile(settings, "utf8"));
  edited.env.USER_SETTING = "changed after install";
  await writeFile(settings, JSON.stringify(edited));
  successful(cli("uninstall", "."));
  expect(JSON.parse(await readFile(settings, "utf8"))).toEqual({
    permissions: { defaultMode: "default" },
    env: { USER_SETTING: "changed after install" },
  });
});
