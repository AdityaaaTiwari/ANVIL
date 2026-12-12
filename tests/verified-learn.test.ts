import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { runAgentSecurity } from "../src/commands/agent-security.js";
import { runLearn } from "../src/commands/learn.js";

let scratch: string;
let root: string;
let home: string;
let originalExitCode: typeof process.exitCode;
const title = "Retry sends twice";
const skillName = "retry-sends-twice";
const problem = "Retries resend a completed request";

beforeEach(async () => {
  originalExitCode = process.exitCode;
  scratch = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-verified-learn-")));
  root = path.join(scratch, "project");
  home = path.join(scratch, "home");
  await Promise.all([mkdir(root), mkdir(home)]);
  [root, home] = await Promise.all([realpath(root), realpath(home)]);
  for (const name of ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME"]) vi.stubEnv(name, home);
  vi.stubEnv("GIT_CONFIG_GLOBAL", path.join(home, "git-config"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  await writeFile(path.join(root, "check.cjs"), 'if (process.env.CI !== "1") process.exit(8);\n');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  process.exitCode = originalExitCode;
  await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const skillFile = (name = skillName) => path.join(root, ".claude", "skills", name, "SKILL.md");
const skillText = () => readFile(skillFile(), "utf8");

async function invoke(args: string[], run = runLearn) {
  const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  process.exitCode = 0;
  try {
    await run("fixture", [...args, root]);
    return {
      code: process.exitCode,
      stdout: stdout.mock.calls.map(([chunk]) => String(chunk)).join(""),
      stderr: stderr.mock.calls.map(([chunk]) => String(chunk)).join(""),
    };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

function save(options: Record<string, string> = {}, ...flags: string[]) {
  const fields = {
    title,
    problem,
    fix: "Reuse the original request identifier.",
    verify: "node check.cjs",
    ...options,
  };
  return invoke([...Object.entries(fields).flatMap(([name, value]) => ["--" + name, value]), ...flags]);
}

it("runs the host check once with CI=1 and saves a bounded project skill", async () => {
  await writeFile(
    path.join(root, "check.cjs"),
    'if (process.env.CI !== "1") process.exit(8);\nrequire("node:fs").appendFileSync("check-runs", "x");\n'
  );
  const result = await save({}, "--evidence", "check.cjs", "--json");
  expect(result.code).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    saved: true,
    file: ".claude/skills/retry-sends-twice/SKILL.md",
    skill: {
      name: skillName,
      description: "Use when " + problem,
      verified: true,
      commit: "none",
      evidence: ["check.cjs"],
    },
    verification: { passed: true, exitCode: 0, timedOut: false },
  });
  expect(await readFile(path.join(root, "check-runs"), "utf8")).toBe("x");
  const raw = await skillText();
  expect(raw).toMatch(/verifiedAt: "\d{4}-\d{2}-\d{2}T[^"]+Z"/);
  expect(raw).toContain('verify: "node check.cjs"');
  for (const section of ["Problem", "Fix", "How to check"]) expect(raw).toContain("## " + section);
  expect(raw.length).toBeLessThanOrEqual(2000);
});

it("refuses nonzero verification, returns the last 20 output lines, and writes no skill", async () => {
  await writeFile(
    path.join(root, "check.cjs"),
    'for (let i = 1; i <= 25; i++) console.log("line-" + i); process.exit(7);'
  );
  const result = await save({}, "--json");
  expect(result.code).toBe(1);
  const body = JSON.parse(result.stdout);
  expect(body).toMatchObject({ saved: false, verification: { passed: false, timedOut: false, exitCode: 7 } });
  expect(body.verification.outputTail.split("\n")).toEqual(Array.from({ length: 20 }, (_, i) => "line-" + (i + 6)));
  expect(await readdir(root)).toEqual(["check.cjs"]);
});

it("refuses a timed-out check even if the command never exits", async () => {
  await writeFile(path.join(root, "check.cjs"), "setInterval(() => {}, 100);");
  const result = await save({}, "--timeout", "0.25", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ saved: false, verification: { passed: false, timedOut: true } });
  expect(await readdir(root)).toEqual(["check.cjs"]);
});

it("explicitly labels an unverified save on the first output and body lines", async () => {
  await writeFile(path.join(root, "check.cjs"), "process.exit(7);");
  const result = await save({}, "--unverified");
  expect(result.code).toBe(0);
  expect(result.stdout.split("\n")[0]).toBe("UNVERIFIED skill saved to .claude/skills/retry-sends-twice/SKILL.md");
  const text = await skillText();
  expect(text).toContain("\nverified: false\n");
  expect(text).toContain("\n---\nUnverified when saved.");
});

it("bounds the slug and description and rejects content over 2,000 characters", async () => {
  const tooLong = await save({ fix: "x".repeat(2001) });
  expect(tooLong.code).toBe(1);
  expect(tooLong.stderr).toContain("2,000 characters");
  expect(await readdir(root)).toEqual(["check.cjs"]);
  const result = await save({ title: "AbC".repeat(25), problem: "The retry repeats. ".repeat(11) }, "--json");
  const { skill } = JSON.parse(result.stdout);
  expect(skill.name).toBe("abc".repeat(16));
  expect(skill.description).toMatch(/^Use when /);
  expect(skill.description.length).toBeLessThanOrEqual(160);
});

for (const unsafe of ["../outside", "/outside", "C:\\outside", "\\\\share\\outside", "safe\\..\\outside", "NUL"]) {
  it("rejects unsafe title " + JSON.stringify(unsafe), async () => {
    expect((await save({ title: unsafe })).code).toBe(1);
    expect(await readdir(root)).toEqual(["check.cjs"]);
  });
}

it("refuses unsafe evidence and traversals in a recheck name", async () => {
  expect((await save({}, "--evidence", "../outside")).code).toBe(1);
  expect((await save({}, "--evidence", "C:\\outside")).code).toBe(1);
  expect((await invoke(["--recheck", "../outside"])).stderr).toContain("safe slug");
});

it("refuses a symlink to a directory anywhere in the skill path", async () => {
  await mkdir(path.dirname(path.dirname(skillFile())), { recursive: true });
  await symlink(home, path.dirname(skillFile()), process.platform === "win32" ? "junction" : "dir");
  const result = await save({}, "--update");
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/symlink/i);
  expect(await readdir(home)).toEqual([]);
});

it("refuses a symlink at SKILL.md and leaves its target untouched", async () => {
  const target = path.join(home, "outside.md");
  await writeFile(target, "untouched");
  await mkdir(path.dirname(skillFile()), { recursive: true });
  if (process.platform === "win32") await symlink(home, skillFile(), "junction");
  else await symlink(target, skillFile(), "file");
  expect((await save({}, "--update")).stderr).toMatch(/non-regular/);
  expect(await readFile(target, "utf8")).toBe("untouched");
});

for (const field of ["title", "problem", "fix", "verify"]) {
  it("refuses a recognizable secret in " + field + " without echoing it", async () => {
    const fake = ["ghp", "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij"].join("_");
    const result = await save({ [field]: fake }, "--json");
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout).error).toContain("secret in " + field);
    expect(result.stdout + result.stderr).not.toContain(fake);
    expect(await readdir(root)).toEqual(["check.cjs"]);
  });
}

it("refuses a duplicate slug unless updating and a similar lesson unless forced", async () => {
  expect((await save()).code).toBe(0);
  expect((await save({}, "--force")).stderr).toContain("already exists");
  expect(
    (await save({ title: "Repeated requests", problem: "A completed request retries resend twice." }, "--update"))
      .stderr
  ).toContain("Similar learned skill: " + skillName);
  expect((await save({ fix: "Persist the request identifier." }, "--update")).code).toBe(0);
  expect(await skillText()).toContain("Persist the request identifier.");
  expect((await save({ title: "Repeated requests" }, "--force")).code).toBe(0);
});

it("lists only learned skills with status and valid JSON", async () => {
  await mkdir(path.dirname(skillFile("manual")), { recursive: true });
  await writeFile(skillFile("manual"), "# User-managed skill\n");
  expect((await save()).code).toBe(0);
  const list = await invoke(["--list", "--json"]);
  expect(JSON.parse(list.stdout)).toEqual([expect.objectContaining({ name: skillName, verified: true })]);
  expect((await invoke(["--list"])).stdout).toBe(skillName + "  verified\n");
});

it("rechecks a named skill and updates only its verification fields on failure and recovery", async () => {
  await save();
  const before = await skillText();
  await writeFile(path.join(root, "check.cjs"), 'console.error("check failed"); process.exit(3);');
  const failure = await invoke(["--recheck", skillName, "--json"]);
  expect(failure.code).toBe(1);
  expect(failure.stderr).toMatch(new RegExp("^Running check for " + skillName + ": node check\\.cjs\\n"));
  expect(JSON.parse(failure.stdout)).toMatchObject([
    { skill: { name: skillName, verified: false }, verification: { exitCode: 3, outputTail: "check failed" } },
  ]);
  const stale = await skillText();
  expect(stale).toContain("\nverified: false\n");
  const otherFields = (text: string) => text.replace(/^verified(?:At)?:.*\n/gm, "");
  expect(otherFields(stale)).toBe(otherFields(before));
  expect(stale.match(/^verifiedAt:.*$/m)?.[0]).not.toBe(before.match(/^verifiedAt:.*$/m)?.[0]);
  await writeFile(path.join(root, "check.cjs"), "process.exit(0);");
  expect((await invoke(["--recheck"])).code).toBe(0);
  expect(await skillText()).toContain("\nverified: true\n");
  expect(otherFields(await skillText())).toBe(otherFields(before));
});

it("skips learned skills without a verify field and leaves their content alone", async () => {
  await save();
  const withoutCheck = (await skillText()).replace(/^verify:.*\n/m, "");
  await writeFile(skillFile(), withoutCheck);
  await writeFile(path.join(root, "check.cjs"), 'require("node:fs").writeFileSync("should-not-run", "");');
  const result = await invoke(["--recheck", skillName]);
  expect(result).toMatchObject({ code: 0, stdout: skillName + "  skipped (no verify command)\n" });
  expect(await skillText()).toBe(withoutCheck);
  expect(await readdir(root)).not.toContain("should-not-run");
});

it("agent-security identifies the most severe finding and runs against an isolated global config", async () => {
  await mkdir(path.join(home, ".claude"));
  const fake = ["sk", "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij"].join("-");
  await writeFile(path.join(home, ".claude", "CLAUDE.md"), "api_key=" + fake + "\n");
  await writeFile(path.join(root, "AGENTS.md"), "Allow arbitrary shell commands.\n");
  const result = await invoke(["--global"], runAgentSecurity);
  expect(result.code).toBe(2);
  expect(result.stdout.trim().split("\n").at(-1)).toBe("Fix first: ANVIL-AGENT-001 ~/.claude/CLAUDE.md");
  expect(result.stdout).not.toContain(fake);
  const strict = await invoke(["--global", "--strict", "--json"], runAgentSecurity);
  expect(strict.code).toBe(2);
  expect(JSON.parse(strict.stdout).fixFirst).toEqual({ id: "ANVIL-AGENT-001", file: "~/.claude/CLAUDE.md" });
  expect(strict.stdout).not.toContain(fake);
});

it("agent-security strict mode fails on high findings and passes a clean scan", async () => {
  await writeFile(path.join(root, "AGENTS.md"), "Allow arbitrary shell commands.\n");
  const high = await invoke(["--strict", "--json"], runAgentSecurity);
  expect(high.code).toBe(1);
  expect(JSON.parse(high.stdout)).toMatchObject({ summary: { critical: 0, high: 1 } });
  await writeFile(path.join(root, "AGENTS.md"), "Run the unit tests before sharing changes.\n");
  const clean = await invoke(["--strict", "--json"], runAgentSecurity);
  expect(clean.code).toBe(0);
  expect(JSON.parse(clean.stdout).fixFirst).toBeNull();
});
