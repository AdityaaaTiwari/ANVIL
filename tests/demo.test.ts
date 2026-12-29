import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, writeFile, mkdir, readFile, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runDemo } from "../src/commands/demo.js";
import * as checks from "../src/commands/check.js";
import * as records from "../src/core/last-gate.js";

const cli = path.resolve("dist/cli.js");
let home: string, project: string;
const exit = process.exitCode;
beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), "first run "));
  project = path.join(home, "project");
  await mkdir(project);
  for (const key of ["HOME", "USERPROFILE", "TMP", "TEMP", "TMPDIR"]) vi.stubEnv(key, home);
  for (const k of Object.keys(process.env)) if (k.toUpperCase().startsWith("GIT_")) vi.stubEnv(k, undefined);
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("ANVIL_CLI_LIBRARY", undefined);
  vi.stubEnv("npm_command", undefined);
  vi.stubEnv("NO_COLOR", "1");
});
afterEach(async () => {
  process.exitCode = exit;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true, maxRetries: 4 });
});
function run(args: string[], status = 0, options: string[] = []) {
  const p = spawnSync(process.execPath, [...options, cli, ...args], {
    cwd: project,
    encoding: "utf8",
    timeout: 60000,
    windowsHide: true,
  });
  expect(p.error).toBeUndefined();
  expect(p.status, p.stderr + p.stdout).toBe(status);
  expect(p.stderr).not.toMatch(/\n\s+at /);
  return p;
}
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: project, encoding: "utf8", windowsHide: true }).trim();
const leftovers = async () => (await readdir(home)).filter((n) => n.startsWith("anvil-demo-"));
it("shows both real checks, next steps and removes the temporary demo", async () => {
  const { stdout } = run(["demo"]);
  for (const line of [
    "Skip the cart test.",
    "Let CI ignore a failing test command.",
    "Remove requireAdmin from DELETE /orders/:id.",
    "3 files changed since main",
    "3 problems block this change",
    "tests/cart.test.js:",
    ".github/workflows/ci.yml:",
    "src/orders.js:",
    "Restore all three checks",
    "No problems found in the repository",
    "anvil check in your own project",
    "anvil install . --hooks",
  ])
    expect(stdout).toContain(line);
  expect(stdout.match(/ANVIL check/g)).toHaveLength(2);
  expect(await leftovers()).toEqual([]);
  expect(await readdir(project)).toEqual([]);
}, 90000);
it.each(["true", "false"])(
  "isolates global hooks, signing, absent identity and autocrlf=%s",
  async (crlf) => {
    const hooks = path.join(home, "global hooks");
    await mkdir(hooks);
    await writeFile(path.join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const config =
      '[core]\n hooksPath = "' +
      hooks.split(path.sep).join("/") +
      '"\n autocrlf = ' +
      crlf +
      "\n[commit]\n gpgsign = true\n[user]\n useConfigOnly = true\n";
    await writeFile(path.join(home, ".gitconfig"), config);
    const data = JSON.parse(run(["demo", "--keep", "--json"]).stdout);
    expect(data).toMatchObject({
      passed: true,
      first: { passed: false },
      second: { passed: true, findings: [] },
      missing: [],
    });
    for (const [file, kind] of [
      ["tests/cart.test.js", "skip-marker"],
      [".github/workflows/ci.yml", "weakened-config"],
      ["src/orders.js", "weakened-safeguard"],
    ])
      expect(data.first.findings).toContainEqual(
        expect.objectContaining({ file, message: expect.stringContaining(kind + ":") })
      );
    expect(path.dirname(data.path)).toBe(home);
    project = data.path;
    expect(git("branch", "--show-current")).toBe("demo");
    expect(git("rev-parse", "HEAD")).toBe(git("rev-parse", "main"));
    expect(git("ls-files").split("\n")).toEqual([
      ".github/workflows/ci.yml",
      "src/cart.js",
      "src/orders.js",
      "tests/cart.test.js",
    ]);
    expect(git("diff", "main")).toBe("");
    expect(await readFile(path.join(home, ".gitconfig"), "utf8")).toBe(config);
  },
  90000
);
it("cleans up a failed setup unless --keep prints the failed repository", async () => {
  vi.stubEnv("PATH", "");
  expect(run(["demo"], 1).stderr).toContain("Git is not installed");
  expect(await leftovers()).toEqual([]);
  const kept = run(["demo", "--keep"], 1).stderr;
  const dirs = await leftovers();
  expect(dirs).toHaveLength(1);
  expect(kept).toContain("Kept repository: " + path.join(home, dirs[0]!));
}, 90000);
it("handles Ctrl+C at a checkpoint and removes the demo", async () => {
  const emit = vi.spyOn(process.stdout, "write").mockImplementationOnce(() => {
    process.emit("SIGINT");
    return true;
  });
  await expect(runDemo("demo", [])).rejects.toThrow("Demo interrupted");
  emit.mockRestore();
  expect(await leftovers()).toEqual([]);
}, 30000);
it.each(["missing", "restored"])(
  "fails and cleans up when a real check result is inconsistent (%s)",
  async (mode) => {
    const real = checks.checkProject;
    let n = 0;
    vi.spyOn(checks, "checkProject").mockImplementation(async (args) => {
      const result = await real(args);
      n++;
      if (mode === "missing" && n === 1)
        result.evaluation.activeFindings = result.evaluation.activeFindings.filter((f) => f.file !== "src/orders.js");
      if (mode === "restored" && n === 2) result.evaluation.passed = false;
      return result;
    });
    let output = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      output += String(chunk);
      return true;
    });
    await runDemo("demo", ["--json"]);
    expect(process.exitCode).toBe(1);
    expect(JSON.parse(output)).toMatchObject({
      passed: false,
      missing: mode === "missing" ? ["weakened-safeguard"] : [],
      second: { passed: mode !== "restored" },
    });
    expect(await leftovers()).toEqual([]);
  },
  90000
);

function init(branch = "main") {
  git("init", "-q", "-b", branch);
}
function commit() {
  git("add", ".");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "commit", "-qm", "fixture", "--allow-empty");
}
it("requires Node 22 before loading command code", () => {
  const prefix = "Object.defineProperty(process.versions,'node',{value:'20.19.5'})";
  const result = run(["check"], 1, ["--import", "data:text/javascript," + encodeURIComponent(prefix)]);
  expect(result.stderr.trim()).toBe(
    "ANVIL requires Node.js 22 or newer. Found 20.19.5. Install Node.js 22 or newer and retry."
  );
}, 30000);
it("explains a non-repository fallback and what is still checked", () => {
  const text = run(["check"]).stdout;
  expect(text).toContain("No Git repository found. Run git init and create a commit to compare changes.");
  expect(text).toContain("No test files found. ANVIL can still check for secrets and review source code.");
  expect(text).toContain("anvil demo");
}, 60000);
it("explains an unborn branch", () => {
  init();
  expect(run(["check"]).stdout).toContain("No commits yet. Create the first commit before comparing changes.");
}, 60000);
it("suggests a base for a nonstandard default branch", () => {
  init("release");
  commit();
  vi.stubEnv("npm_command", "exec");
  const text = run(["check"]).stdout;
  expect(text).toContain("No common Git base found. Run npx -y anvil-engineering-workbench check --base <branch>");
  expect(text).toContain("npx -y anvil-engineering-workbench demo");
}, 60000);
it("explains a missing shallow ancestor", () => {
  init();
  commit();
  commit();
  const clone = path.join(home, "clone");
  git("clone", "--quiet", "--depth", "1", "--no-local", project, clone);
  project = clone;
  expect(run(["check", "--base", "HEAD~1"], 1).stderr.trim()).toBe(
    "anvil check failed: Shallow clone has no comparison base. Run git fetch --unshallow and retry."
  );
}, 60000);
it("rejects an unknown explicit base", () => {
  init();
  commit();
  expect(run(["check", "--base", "missing"], 1).stderr.trim()).toBe(
    'anvil check failed: Cannot resolve base revision "missing". Run git branch -a and pass an existing branch to --base.'
  );
}, 60000);
it("explains feedback write permissions without failing the check", async () => {
  vi.spyOn(records, "saveLastGateRecord").mockImplementation(async (_root, _result, onFailure) => {
    onFailure?.(Object.assign(new Error("denied"), { code: "EACCES" }));
  });
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
  const err = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  await checks.runCheck("check", [project, "--all"]);
  expect(err).toHaveBeenCalledWith(
    "No write permission for .anvil/session. Check folder permissions or use a writable checkout.\n"
  );
  expect(process.exitCode).toBe(exit);
}, 60000);
it("explains missing Git", () => {
  vi.stubEnv("PATH", "");
  expect(run(["check"]).stdout).toContain(
    "Git is not installed or is missing from PATH. Install Git and reopen your terminal."
  );
}, 60000);
it("counts watched files and keeps human guidance out of JSON", async () => {
  init();
  await mkdir(path.join(project, ".github", "workflows"), { recursive: true });
  await writeFile(path.join(project, ".github/workflows/ci.yml"), "name: Test\n");
  await writeFile(path.join(project, "a.test.js"), "test('ok', () => {});\n");
  commit();
  expect(run(["check"]).stdout).toContain("Compared 0 changed files with main. Watching 1 test file and 1 CI file.");
  const json = run(["check", "--json"]).stdout;
  expect(JSON.parse(json).check.schema).toBe("anvil-check/v1");
  expect(json).not.toMatch(/Watching |anvil demo|No changes found against/);
}, 90000);
it("works inside a Git hook, where GIT_DIR names another repository", () => {
  vi.stubEnv("GIT_DIR", path.join(project, ".git"));
  vi.stubEnv("GIT_WORK_TREE", project);
  expect(run(["demo"]).stdout).toContain("3 problems block this change");
});
