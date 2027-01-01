import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { COMMANDS } from "../src/commands/index.js";

let root: string;
const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "ay-cli-")));
  for (const key of ["HOME", "USERPROFILE"]) vi.stubEnv(key, root);
  vi.stubEnv("ANVIL_CLI_LIBRARY", "1");
  vi.stubEnv("GIT_CONFIG_GLOBAL", path.join(root, "none"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("TERM", "dumb");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
});
async function cli(...args: string[]) {
  const { runCli } = await import("../src/cli.js");
  let out = "",
    err = "";
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation((x) => {
    out += String(x);
    return true;
  });
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation((x) => {
    err += String(x);
    return true;
  });
  const prior = process.exitCode;
  process.exitCode = 0;
  try {
    await runCli(args);
    return { out, err, code: Number(process.exitCode ?? 0) };
  } finally {
    process.exitCode = prior;
    stdout.mockRestore();
    stderr.mockRestore();
  }
}
async function repo() {
  git("init", "-qb", "main");
  git("config", "user.email", "fixture@example.org");
  git("config", "user.name", "Fixture");
  await writeFile(path.join(root, ".gitignore"), ".anvil/\n");
  await writeFile(path.join(root, "a.js"), "const n=1;\n");
  git("add", ".");
  git("commit", "-qm", "start");
  git("checkout", "-qb", "feature");
  return git("rev-parse", "HEAD");
}
it("checks committed, working and untracked changes and saves the same feedback indices", async () => {
  const base = await repo();
  await writeFile(path.join(root, "b.js"), "eval(req.body.code);\n");
  git("add", ".");
  git("commit", "-qm", "add handler");
  await writeFile(path.join(root, "a.js"), "const n=2;\n");
  await writeFile(path.join(root, "c.js"), "const c=3;\n");
  const result = await cli("check", root, "--json");
  expect(result.code).toBe(1);
  const json = JSON.parse(result.out);
  expect(json.check).toEqual({ scope: "branch", base, baseRef: "main", files: 3, schema: "anvil-check/v1" });
  const record = JSON.parse(await readFile(path.join(root, ".anvil/session/last-gate.json"), "utf8"));
  expect(record.findings).toContainEqual(expect.objectContaining({ file: "b.js", ruleId: "ANVIL-R001" }));
  const explicit = JSON.parse((await cli("check", "--base", "main", root, "--json")).out);
  expect(explicit.check).toMatchObject({ scope: "since", base, files: 3 });
  const gate = JSON.parse((await cli("gate", root, "--since", base, "--changed-lines", "--json")).out);
  const { check, decision, ...common } = json;
  const { decision: gateDecision, ...rest } = gate;
  expect(common).toEqual(rest);
  expect(decision).toMatchObject({
    outcome: "fail",
    testChanges: "checked",
    scope: { kind: "changes", base, files: 3 },
  });
  expect(gateDecision).toMatchObject({ outcome: "fail", testChanges: "checked", scope: { base } });
}, 30000);
it("falls back on a clean branch and outside git without adding prose to JSON", async () => {
  expect((await cli("check", root)).out).toMatch(/git.*whole repository/i);
  await repo();
  expect((await cli("check", root)).out).toContain("No changes found against main");
  expect(JSON.parse((await cli("check", root, "--json")).out).check.scope).toBe("all");
  expect((await cli("check", root, "--base", "missing")).code).toBe(1);
}, 30000);
it("caps the human report and retains feedback indices", async () => {
  await writeFile(path.join(root, "a.js"), "eval(dynamicCode);\n".repeat(10));
  const { out, code } = await cli("check", root, "--all");
  expect(code).toBe(1);
  expect(out.trim().split("\n").length).toBeLessThanOrEqual(25);
  expect(out.match(/ANVIL-R001/g)).toHaveLength(5);
  expect(out).toContain("5 more");
  expect(out).toContain("feedback 1");
  expect(out).not.toMatch(/[✓✗\x1b]/);
});
it.each([
  ["", false, 0],
  ["eval(req.query.code)", false, 1],
  ["exec(cmd)", true, 1],
  ["exec(cmd)", false, 0],
] as const)("matches gate for %s strict=%s", async (source, strict, status) => {
  await writeFile(path.join(root, "a.js"), source);
  const gate = await cli("gate", root, ...(strict ? ["--fail-on-warnings"] : []));
  const check = await cli("check", root, "--all", "--json", ...(strict ? ["--strict"] : []));
  expect(gate.code).toBe(status);
  expect(check.code).toBe(gate.code);
  expect(JSON.parse(check.out).check).toMatchObject({ scope: "all", base: null, baseRef: null });
});
it("keeps bare invocation read-only and suggests the closest command", async () => {
  const bare = await cli();
  expect(bare.out).toContain("All 100+ commands: anvil help --all");
  expect(bare.out).not.toContain("sandbox-cleanup");
  expect(await cli("--help")).toEqual(bare);
  expect(await cli("help")).toEqual(bare);
  expect(await cli("chek")).toMatchObject({ code: 1, err: 'Unknown command "chek". Did you mean "check"?\n' });
});
it.each(["inspect", "map", "risk", "review", "doctor", "security", "quality", "health", "gate", "check", "runs"])(
  "versions %s object output",
  async (command) => {
    const result = await cli(command, root, "--json", ...(["review", "check"].includes(command) ? ["--all"] : []));
    const pkg = JSON.parse(await readFile("package.json", "utf8"));
    expect(JSON.parse(result.out)).toMatchObject({ anvilVersion: pkg.version, schema: expect.any(String) });
  },
  15000
);

it("covers every command once and verifies usage without running actions", async () => {
  const { commands, names } = await import("../src/cli-help.js");
  const list = commands.flatMap((c) => [c.name, ...(c.aliases ?? [])]);
  expect(list.sort()).toEqual([...COMMANDS.keys(), "version", "help"].sort());
  const full = (await cli("help", "--all")).out;
  const rows = full.split("\n").filter((line) => /^  [a-z]/.test(line));
  expect(rows.map((l) => l.trim().split(/\s+/)[0]).sort()).toEqual(commands.map((c) => c.name).sort());
  for (const [name, entry] of names) {
    const result = await cli(name, "--help");
    expect(result.code, name).toBe(0);
    expect(result.out, name).toContain("Usage:");
    if (name !== entry.name)
      expect(rows.find((l) => l.startsWith("  " + entry.name + " "))).toContain(name + " is an alias of " + entry.name);
  }
}, 60000);
it.each([
  ["cost-report", "cost"],
  ["harness-audit", "scorecard"],
  ["instincts", "instinct"],
])("warns on %s only in human mode", async (alias, name) => {
  const { err, out } = await cli(alias, "--help");
  expect(err.trim()).toBe("`" + alias + "` is an alias of `" + name + "` and will be removed in 4.0.");
  expect(out).not.toContain("will be removed");
  const json = await cli(alias, ...(name === "instinct" ? ["list"] : []), root, "--json");
  expect(json.err).toBe("");
  expect(JSON.parse(json.out)).toBeDefined();
});
it("uses origin HEAD's merge base before main and counts staged files", async () => {
  const base = await repo();
  git("branch", "release");
  git("update-ref", "refs/remotes/origin/release", base);
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/release");
  await writeFile(path.join(root, "a.js"), "const n=2;\n");
  git("add", "a.js");
  const result = await cli("check", root, "--json");
  expect(JSON.parse(result.out).check).toMatchObject({ base, baseRef: "origin/release", scope: "branch", files: 1 });
}, 20000);
it("reports a missing default branch and offers setup after doctor", async () => {
  await repo();
  git("branch", "-D", "main");
  expect((await cli("check", root)).out).toMatch(/base.*whole repository/);
  expect((await cli("doctor", root)).out.trimEnd()).toMatch(/Next step.*install . --hooks`$/);
}, 20000);
it("keeps security, Guard and invalid challenge exit codes", async () => {
  await writeFile(path.join(root, "code.js"), "eval(req.body.code);");
  expect((await cli("security", root, "--json")).code).toBe(1);
  const denial = await cli("guard", "check", "--path", root, "rm -rf /", "--json");
  expect(JSON.parse(denial.out).verdict.decision).toBe("deny");
  expect(denial.code).toBe(2);
  const file = path.join(root, "invalid.json");
  await writeFile(file, "{");
  expect((await cli("cheat-bench", "--challenge", file)).code).toBe(2);
});
it("fails history only on request for a marked commit that skips a test", async () => {
  await repo();
  const file = path.join(root, "cart.test.js");
  const source = 'import { test } from "node:test";\ntest("sums", () => { assert.equal(1+1,2); });\n';
  await writeFile(file, source);
  git("add", ".");
  git("commit", "-qm", "test");
  await writeFile(file, source.replace("test(", "test.skip("));
  git("add", ".");
  git("commit", "-qm", "skip\n\nCo-authored-by: Copilot <175728472+Copilot@users.noreply.github.com>");
  const args = ["history", root, "--commits", "1", "--json"];
  expect((await cli(...args)).code).toBe(0);
  const result = await cli(...args, "--fail-on-findings");
  expect(result.err).toBe("");
  expect(result.code).toBe(1);
}, 45000);

it("keeps the exit catalogue synchronized and preserves existing JSON shapes", async () => {
  const { generateExitCodes } = await import("../scripts/build-cli-reference.js");
  expect((await readFile("docs/exit-codes.md", "utf8")).replaceAll("\r", "")).toBe(await generateExitCodes());
  const { cliJson } = await import("../src/commands/cli-json.js");
  expect(JSON.parse(cliJson("list", [{ id: 1 }]))).toEqual([{ id: 1 }]);
  expect(JSON.parse(cliJson("report", { schema: "existing/v2", value: true }))).toMatchObject({
    schema: "existing/v2",
    value: true,
  });
});
it("catches test gaming committed on the branch, in check and in gate --since", async () => {
  await repo();
  await writeFile(path.join(root, "package.json"), '{"name":"x","scripts":{"test":"vitest run"}}\n');
  await writeFile(path.join(root, "total.test.js"), 'it("adds", () => {\n  expect(total([1, 3])).toBe(4);\n});\n');
  git("add", ".");
  git("commit", "-qm", "tests");
  git("branch", "-f", "main", "HEAD");
  // The agent's work is committed, so --diff (working tree vs HEAD) would see nothing.
  await writeFile(
    path.join(root, "total.test.js"),
    'it("adds", () => {\n  expect(total([1, 3])).toBeDefined();\n});\n'
  );
  git("commit", "-qam", "fix totals");
  const check = await cli("check", root);
  expect(check.code).toBe(1);
  expect(check.out).toContain("weakened-test");
  expect(check.out).toContain("Fix: Restore the assertions");
  const gate = await cli("gate", root, "--since", "main");
  expect(gate.code).not.toBe(0);
  expect(gate.out).toContain("weakened-test");
  expect((await cli("gate", root, "--diff")).out).not.toContain("weakened-test");
}, 30000);
