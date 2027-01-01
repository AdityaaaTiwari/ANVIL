import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkProject, runCheck } from "../src/commands/check.js";
import { runGate } from "../src/commands/gate.js";
import { installPrecommitHook } from "../src/core/project-cleaner.js";

let root: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const put = (file: string, text: string) => writeFile(path.join(root, file), text);
const EXACT =
  'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { price } from "./price.js";\ntest("fee", () => { assert.equal(price(5), 7); });\n';
const WEAK = EXACT.replace("assert.equal(price(5), 7)", "assert.ok(price(5))");

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "anvil-staged-test-"));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "T");
  git("config", "core.autocrlf", "false");
  await put("price.js", "export const price = (n) => n + 2;\n");
  await put("price.test.js", EXACT);
  git("add", "-A");
  git("commit", "-qm", "base");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  process.exitCode = undefined;
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function output(run: () => Promise<void>) {
  let text = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((text += String(chunk)), true));
  await run();
  const code = process.exitCode ?? 0;
  process.exitCode = undefined;
  vi.restoreAllMocks();
  return { text, code };
}

describe("anvil check --staged", () => {
  it("judges what is staged, not what is in the folder", async () => {
    await put("price.test.js", WEAK);
    git("add", "-A");
    await put("price.test.js", EXACT);
    const weak = await checkProject([root, "--staged"]);
    expect(weak.evaluation.passed).toBe(false);
    expect(weak.evaluation.activeFindings[0]).toMatchObject({ file: "price.test.js", category: "test-integrity" });
    expect(weak.scope).toMatchObject({ scope: "staged", files: 1 });

    await put("price.test.js", EXACT + "// tax\n");
    git("add", "-A");
    await put("price.test.js", WEAK);
    expect((await checkProject([root, "--staged"])).evaluation.passed).toBe(true);
    expect(await readFile(path.join(root, "price.test.js"), "utf8")).toBe(WEAK);
    expect(git("worktree", "list").trim().split("\n")).toHaveLength(1);
  });

  it("reads the index that Git names for `git commit <file>`", async () => {
    const index = path.join(root, ".git", "next-index");
    await put("price.test.js", WEAK);
    execFileSync("git", ["read-tree", "HEAD"], { cwd: root, env: { ...process.env, GIT_INDEX_FILE: index } });
    execFileSync("git", ["add", "price.test.js"], { cwd: root, env: { ...process.env, GIT_INDEX_FILE: index } });
    vi.stubEnv("GIT_INDEX_FILE", index);
    expect((await checkProject([root, "--staged"])).evaluation.passed).toBe(false);
  });

  it("says that nothing was checked, instead of passing", async () => {
    const nothing = await output(() => runCheck("check", [root, "--staged"]));
    expect(nothing).toMatchObject({ code: 0, text: expect.stringContaining("nothing was checked") });
    expect(nothing.text).not.toContain("✓");
    const json = await output(() => runCheck("check", [root, "--staged", "--json"]));
    expect(json.text).toContain('"outcome": "nothing"');

    const empty = await mkdtemp(path.join(root, "empty-"));
    const folder = await output(() => runCheck("check", [empty, "--all"]));
    expect(folder.text).toContain("There are no files here that ANVIL reads");
  });

  it("leaves a merge to the check of the branch", async () => {
    git("switch", "-qc", "side");
    await put("side.js", "export const a = 1;\n");
    git("add", "-A");
    git("commit", "-qm", "side");
    git("switch", "-q", "main");
    await put("main.js", "export const b = 1;\n");
    git("add", "-A");
    git("commit", "-qm", "main");
    git("merge", "--no-commit", "--no-ff", "side");
    const merge = await output(() => runCheck("check", [root, "--staged"]));
    expect(merge).toMatchObject({ code: 0, text: expect.stringContaining("This commit finishes a merge") });
  });

  it("refuses a second scope", async () => {
    await expect(checkProject([root, "--staged", "--all"])).rejects.toThrow("--staged cannot be combined");
    await expect(checkProject([root, "--staged", "--base", "main"])).rejects.toThrow("--staged cannot be combined");
  });
});

describe("the whole-project gate", () => {
  it("says that test changes were not checked, and checks them with --tests-since", async () => {
    await put("price.test.js", WEAK);
    const plain = await output(() => runGate("gate", [root]));
    expect(plain).toMatchObject({ code: 0, text: expect.stringContaining("Test changes: NOT CHECKED") });
    const json = JSON.parse((await output(() => runGate("gate", [root, "--json"]))).text);
    expect(JSON.stringify(json)).toContain('"testChanges":"not-checked"');

    const compared = await output(() => runGate("gate", [root, "--tests-since", "HEAD"]));
    expect(compared.code).toBe(1);
    expect(compared.text).toContain("weakened-test");
    // The rest of the project is still judged as a whole.
    expect(compared.text).not.toContain("Diff Scope");
  });

  it("still sees a policy that the change itself made weaker", async () => {
    const policy = { security: { maxHigh: 0 } };
    execFileSync("git", ["-C", root, "rm", "-q", "--cached", "price.js"]);
    git("reset", "-q", "--hard");
    await rm(path.join(root, ".anvil"), { recursive: true, force: true });
    await import("node:fs/promises").then(({ mkdir }) => mkdir(path.join(root, ".anvil")));
    await put(".anvil/policy.json", JSON.stringify(policy));
    git("add", "-f", "-A");
    git("commit", "-qm", "policy");
    await put(".anvil/policy.json", JSON.stringify({ security: { maxHigh: 50 } }));
    expect((await output(() => runGate("gate", [root, "--tests-since", "HEAD"]))).code).toBe(1);
  });
});

it("does not install a hook that Git would ignore", async () => {
  git("config", "core.hooksPath", ".husky/_");
  const result = await installPrecommitHook(root);
  expect(result.success).toBe(false);
  expect(result.detail).toContain("anvil check . --staged");
});
