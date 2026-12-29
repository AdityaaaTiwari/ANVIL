import * as security from "../src/core/security-scanner.js";
import * as reviewer from "../src/core/code-review.js";
import * as gitOps from "../src/core/integrity/git.js";
import * as changed from "../src/core/changed-lines.js";
import * as intel from "../src/core/git-intelligence.js";
import * as loop from "../src/core/verified-loop.js";
import { checkIntegrity } from "../src/core/integrity/check.js";
import { evaluateGate, evaluateCheck, loadGatePolicy } from "../src/core/policy-engine.js";
import { formatCheck, checkProject } from "../src/commands/check.js";
import { commitFixture } from "./helpers/git-fixture.js";

import { it, expect, vi, afterEach } from "vitest";
import { readFile, mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { explanations, explainRule } from "../src/core/explanations.js";
import { currentFile } from "../src/core/check-file.js";
import { gitExecutable } from "../src/core/git-executable.js";
import { names, usage } from "../src/cli-help.js";
import { outcomes } from "../src/cli-exit-codes.js";
import { COMMANDS } from "../src/commands/index.js";
import { runExplain } from "../src/commands/explain.js";
import { lastGatePath, saveLastGateRecord } from "../src/core/last-gate.js";
import type { GateEvaluation } from "../src/core/policy-engine.js";

const prior = process.exitCode;
let tmp: string | undefined;
afterEach(async () => {
  process.exitCode = prior;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (tmp) await rm(tmp, { recursive: true, force: true, maxRetries: 4 });
  tmp = undefined;
});
it("publishes a usable explanation for each supported rule", () => {
  const entries = Object.entries(explanations);
  expect(entries.length).toBeGreaterThan(60);
  for (const [id, values] of entries) {
    expect(explainRule(id)).toEqual(values);
    expect(values).toHaveLength(3);
    for (const sentence of values) expect(sentence, id).toMatch(/^[A-Z].{12,}\.$/);
  }
  expect(explainRule("ignored-test-failure")).toEqual([
    "The CI job now ignores a failed test command.",
    "The job can pass even when a test fails.",
    "Remove the fallback and let the test command return its exit code.",
  ]);
  expect(explainRule("constructor")).toBeUndefined();
});
it("registers the documented command and domain error code", async () => {
  expect(names.get("explain")?.short).toBe("Check");
  expect(usage("explain")).toContain("Usage: anvil explain NUMBER [path] [--json]");
  expect(usage("explain")).toContain("Show what changed, why it matters and how to fix a numbered finding");
  expect(outcomes.explain?.[2]).toContain("stale");
  const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  await COMMANDS.get("explain")!("explain", ["0"]);
  expect(process.exitCode).toBe(2);
  expect(write.mock.calls[0]?.[0]).toContain("Choose a finding number");
});
it("refuses to follow directories and private metadata in a local record", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "anvil-explain-"));
  for (const bad of [
    "a//b",
    "a/./b",
    "x/../y",
    ".GIT/config",
    ".codex/settings",
    ".claude/tool",
    "x\n",
    "\\absolute",
    "x:y",
    "",
  ]) {
    await expect(currentFile(tmp, bad), bad).rejects.toThrow("Invalid finding path");
  }
  await mkdir(path.join(tmp, "src"));
  await expect(currentFile(tmp, "src")).rejects.toThrow("Unsupported file type");
  await writeFile(path.join(tmp, "src/a.ts"), "abc");
  expect(await currentFile(tmp, "src/a.ts")).toEqual({
    text: "abc",
    digest: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  });
});
it("respects the first Git on PATH even if a standard install also exists", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "git fixture "));
  const cmd = path.join(tmp, "Git", "cmd"),
    bin = path.join(tmp, "Git", "mingw64", "bin");
  for (const dir of [cmd, bin]) {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "git.exe"), "");
  }
  vi.stubEnv("ProgramFiles", tmp);
  vi.stubEnv("PATH", cmd);
  expect(gitExecutable()).toBe(process.platform === "win32" ? path.join(bin, "git.exe") : "git");
  await writeFile(path.join(tmp, "git.exe"), "");
  vi.stubEnv("PATH", tmp + path.delimiter + cmd);
  expect(gitExecutable()).toBe("git");
  vi.stubEnv("PATH", "");
  expect(gitExecutable()).toBe("git");
  vi.stubEnv("PATH", cmd);
  vi.stubEnv("ProgramFiles", undefined);
  expect(gitExecutable()).toBe("git");
  const relative = path.relative(process.cwd(), tmp);
  if (!path.isAbsolute(relative)) {
    vi.stubEnv("ProgramFiles", relative);
    vi.stubEnv("PATH", path.relative(process.cwd(), cmd));
    expect(gitExecutable()).toBe("git");
  }
  vi.stubEnv("ProgramFiles", tmp);
  vi.stubEnv("PATH", cmd);
  await rm(path.join(bin, "git.exe"));
  expect(gitExecutable()).toBe("git");
});
it("keeps only metadata and masks sensitive neighboring lines in both views", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "anvil-explain-"));
  const lines = [
    "// first",
    "doSomething()",
    "const apiKey = 'private'",
    "password = 'value'",
    "Authorization: bearer abc",
    "https://name:pass@host",
    "// last",
  ];
  await writeFile(path.join(tmp, "app.js"), lines.join("\r\n"));
  const finding = {
    file: "app.js",
    line: 2,
    id: "ANVIL-INTEGRITY",
    message: "weakened-safeguard: private code",
    severity: "high",
  };
  const e = {
    passed: false,
    activeFindings: [finding, { ...finding, id: "ANVIL-R002", message: "shell" }],
  } as unknown as GateEvaluation;
  await saveLastGateRecord(tmp, e, undefined, null);
  expect(await readFile(lastGatePath(tmp), "utf8")).not.toContain("private");
  vi.stubEnv("npm_command", undefined);
  let output = "";
  vi.spyOn(process.stdout, "write").mockImplementation((x) => {
    output += String(x);
    return true;
  });
  await runExplain("explain", ["1", tmp, "--json"]);
  const data = JSON.parse(output);
  expect(data).toMatchObject({
    schema: "anvil-explain/v1",
    file: "app.js",
    base: null,
    line: 2,
    number: 1,
    ruleId: "ANVIL-INTEGRITY",
    before: [],
    feedback: "anvil feedback 1 " + JSON.stringify(tmp),
  });
  expect(data.after.map((row: { text: string }) => row.text)).toEqual([
    "// first",
    "doSomething()",
    ...Array(4).fill("[redacted]"),
    "// last",
  ]);
  expect(data.fix).toContain("integrity.safeguards.allow");
  output = "";
  await runExplain("explain", ["2", tmp]);
  expect(output).toContain("Before\nThe check covered the whole repository without a comparison base.");
  expect(output).toContain("app.js:2  doSomething()");
  expect(output).toContain("anvil-disable-next-line ANVIL-R002 -- reason");
  expect(output).not.toContain("private");
});

it("reports missing or malformed saved data in a single sentence", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "saved check "));
  vi.stubEnv("npm_command", undefined);
  const again = "anvil check " + JSON.stringify(tmp);
  let stderr = "";
  vi.spyOn(process.stderr, "write").mockImplementation((x) => {
    stderr += String(x);
    return true;
  });
  async function error(number: string, expected: string) {
    stderr = "";
    process.exitCode = 0;
    await runExplain("explain", [number, tmp!]);
    expect(stderr).toBe(expected + "\n");
    expect(process.exitCode).toBe(2);
  }
  for (const n of ["-1", "01", "1e2", "1.0", "0", "99999999999999999999"])
    await error(n, "Choose a finding number from " + again + ".");
  await error("1", "No saved check is available, so run " + again + " first.");
  const file = lastGatePath(tmp);
  await mkdir(path.dirname(file), { recursive: true });
  const finding = {
    index: 1,
    line: 1,
    file: "src.ts",
    explanation: "proof-hole",
    digest: "missing",
    ruleId: "ANVIL-INTEGRITY",
  };
  const bad = "This result is incomplete, so run " + again + " again.";
  for (const f of [{ line: -1 }, { line: 1.5 }, { file: 7 }, { explanation: "unknown" }, { explanation: "" }]) {
    await writeFile(file, JSON.stringify({ checkBase: null, findings: [{ ...finding, ...f }] }));
    await error("1", bad);
  }
  await writeFile(file, JSON.stringify({ checkBase: null, findings: [{ ...finding, index: 2 }] }));
  await error("1", "Finding 1 is missing from the last check, so run " + again + " to see the current numbers.");
  await writeFile(file, JSON.stringify({ checkBase: null, findings: [{ ...finding, digest: "old" }] }));
  await error("1", "The file changed or is unavailable, so run " + again + " again.");
});
it("renders a removed proof and aligns shifted hunks with bounded context", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "before and after "));
  vi.stubEnv("npm_command", undefined);
  const file = "proof.lean";
  const before = Array.from({ length: 50 }, (_, i) => "old " + (i + 1));
  const after = [...before.slice(0, 2), ...Array(15).fill("inserted"), ...before.slice(2)];
  after[34] = "sorry";
  await writeFile(path.join(tmp, file), after.join("\n"));
  const base = "b".repeat(40);
  const git = vi.spyOn(gitOps, "git").mockImplementation(async (_, args) => {
    if (args[0] === "--literal-pathspecs" && args[1] === "ls-tree") return "100644 blob abc\tproof.lean";
    if (args[0] === "show") return before.join("\n");
    if (args[0] === "--literal-pathspecs" && args[1] === "diff") return "@@ -2,0 +3,15 @@\n@@ -20 +35 @@";
    throw Error("unknown command");
  });
  const e = {
    passed: false,
    activeFindings: [{ id: "ANVIL-INTEGRITY", file, line: 35, message: "proof-hole: sorry" }],
  } as unknown as GateEvaluation;
  await saveLastGateRecord(tmp, e, undefined, base);
  let out = "";
  vi.spyOn(process.stdout, "write").mockImplementation((x) => {
    out += String(x);
    return true;
  });
  await runExplain("explain", ["1", tmp, "--json"]);
  expect(git).toHaveBeenCalledWith(tmp, [
    "--literal-pathspecs",
    "diff",
    ...gitOps.TEXT_DIFF,
    "--no-renames",
    "-U0",
    base,
    "--",
    file,
  ]);
  const data = JSON.parse(out);
  expect(data.before).toHaveLength(12);
  expect(data.before[4]).toEqual({ line: 20, text: "old 20" });
  expect(data.after[4]).toEqual({ line: 35, text: "sorry" });
  expect(data.fix).toContain("integrity.proofs.allowHoles");
  await rm(path.join(tmp, file));
  e.activeFindings[0]!.line = 0;
  await saveLastGateRecord(tmp, e, undefined, base);
  out = "";
  await runExplain("explain", ["1", tmp]);
  expect(out).toBe(
    [
      "What was found",
      data.what,
      "",
      "Before",
      ...before.slice(0, 12).map((t, i) => file + ":" + (i + 1) + "  " + t),
      "",
      "After",
      "No current lines in proof.lean.",
      "",
      "Why it matters",
      data.why,
      "",
      "How to fix it",
      data.fix,
      "",
      "False positive? anvil feedback 1 " + JSON.stringify(tmp),
      "",
    ].join("\n")
  );
});
it("withholds sensitive files and prints a new file without inventing a base", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "masked check "));
  const git = vi.spyOn(gitOps, "git").mockResolvedValue("");
  let out = "";
  vi.spyOn(process.stdout, "write").mockImplementation((x) => {
    out += String(x);
    return true;
  });
  for (const [file, ruleId, value] of [
    ["a.pem", "ANVIL-R002", "data"],
    [".env.prod", "ANVIL-R002", "data"],
    ["a.txt", "exposed-key-file", "data"],
    ["b.js", "ANVIL-AGENT-001", "data"],
    ["a.dat", "ANVIL-R002", "a\0b"],
    ["c.txt", "ANVIL-R002", "PRIVATE KEY-----"],
    ["d.js", "ANVIL-R002", "a\x1b[mb"],
  ]) {
    out = "";
    await writeFile(path.join(tmp, file), value);
    await saveLastGateRecord(
      tmp,
      { activeFindings: [{ id: ruleId, file, line: 1, message: "message" }] } as GateEvaluation,
      undefined,
      "a".repeat(40)
    );
    await runExplain("explain", ["1", tmp]);
    expect(out).toContain(
      "Before\nNo previous lines in " +
        file +
        ".\n\nAfter\n" +
        file +
        ":1  " +
        (file === "d.js" ? "a[mb" : "[redacted]")
    );
    expect(out).not.toContain("\x1b");
  }
  expect(git.mock.calls.every(([, args]) => args[1] === "ls-tree")).toBe(true);
});
it("resolves policy refs once and keeps missing policies distinct from invalid policies", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "gate policy "));
  const ref = "a".repeat(40);
  const git = vi
    .spyOn(gitOps, "git")
    .mockImplementation(async (_, args) =>
      args[0] === "rev-parse" ? ref + "\n" : args[0] === "show" ? '{"integrity":"warn"}' : "100644 blob abc"
    );
  const loaded = await loadGatePolicy(tmp, undefined, "origin/main");
  expect(loaded.source).toBe("git:origin/main:.anvil/policy.json");
  expect(loaded.policy.integrity).toBe("warn");
  expect(git.mock.calls.map(([, args]) => args)).toEqual([
    ["rev-parse", "--verify", "--end-of-options", "origin/main^{commit}"],
    ["--literal-pathspecs", "ls-tree", "-z", ref, "--", ".anvil/policy.json"],
    ["show", ref + ":./.anvil/policy.json"],
  ]);
  git.mockImplementation(async (_, args) => (args[0] === "rev-parse" ? ref : ""));
  await expect(loadGatePolicy(tmp, undefined, "missing")).rejects.toThrow(
    'Failed to load policy from git ref "missing:.anvil/policy.json": Missing policy file'
  );
  expect((await loadGatePolicy(tmp, undefined, "missing", true)).source).toBe("default");
  git.mockRejectedValue("git failure");
  await expect(loadGatePolicy(tmp, undefined, "unknown")).rejects.toThrow(
    'Failed to load policy from git ref "unknown:.anvil/policy.json": git failure'
  );
});
it("reports every independent scanner failure and still fails closed", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "gate errors "));
  vi.spyOn(security, "scanProjectSecurity").mockRejectedValue(new Error("security error"));
  vi.spyOn(reviewer, "reviewProject").mockRejectedValue(new Error("review error"));
  vi.spyOn(intel, "analyzeGitChanges").mockResolvedValue({
    changes: [{ file: "x.ts", status: "M" }],
  } as intel.GitIntelligenceReport);
  const integrity = vi.spyOn(loop, "checkWorkingTreeIntegrity").mockRejectedValue(new Error("integrity error"));
  const result = await evaluateGate(tmp, { diffOnly: true });
  expect(integrity).toHaveBeenCalledWith(tmp, "HEAD", {}, false);
  expect(result.passed).toBe(false);
  expect(result.violations).toEqual(
    expect.arrayContaining([
      "Security scanner execution failed: security error",
      "Code review engine execution failed: review error",
      "Test-integrity check failed: integrity error",
    ])
  );
});
it("passes resolved scope and policy options to the gate without stale state", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "gate options "));
  const base = "b".repeat(40);
  const git = vi
    .spyOn(gitOps, "git")
    .mockImplementation(async (_, args) => (args[0] === "rev-parse" ? base + "\n" : ""));
  const intelCall = vi
    .spyOn(intel, "analyzeGitChanges")
    .mockResolvedValue({ changes: [{ file: "file", status: "M" }] } as intel.GitIntelligenceReport);
  const integrity = vi
    .spyOn(loop, "checkWorkingTreeIntegrity")
    .mockResolvedValue({ issues: [{ kind: "weakened-safeguard", file: "file", detail: "weaker" }] });
  const ranges = vi.spyOn(changed, "changedLinesSince").mockResolvedValue(new Map());
  await mkdir(path.join(tmp, ".anvil"));
  const policy = path.join(tmp, ".anvil/policy.json");
  await writeFile(
    policy,
    JSON.stringify({
      integrity: { mode: "warn", proofs: { allowHoles: ["demo"] }, safeguards: { mode: "off" } },
      allowIssueLinkedSkips: true,
    })
  );
  const result = await evaluateGate(tmp, { since: "main", policyPath: policy });
  expect(result.activeFindings).toEqual([]);
  expect(integrity).toHaveBeenCalledWith(tmp, base, { allowHoles: ["demo"] }, true);
  expect(git).toHaveBeenCalledWith(tmp, ["rev-parse", "--verify", "--end-of-options", "main^{commit}"]);
  expect(ranges).not.toHaveBeenCalled();
  expect(intelCall).toHaveBeenCalledTimes(1);
  await writeFile(policy, '{"integrity":"off"}');
  await evaluateGate(tmp, { diffOnly: true });
  expect(integrity).toHaveBeenCalledTimes(1);
  vi.spyOn(intel, "changesAgainstCommit").mockResolvedValue([{ file: "file", status: "M" }]);
  ranges.mockRejectedValue(new Error("ranges unavailable"));
  await expect(evaluateCheck(tmp, base, {})).rejects.toThrow("ranges unavailable");
});

it("fetches exactly the CI and runner inventories the check needs", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "runner inventory "));
  const runner = [
    "conftest.py",
    "pkg/pytest.ini",
    "tox.ini",
    "setup.cfg",
    "pyproject.toml",
    "pkg/setup.cfg",
    "x_test.go",
    "vitest.config.mjs",
    "jest.config.cjs",
    "karma.ts",
    "playwright.js",
    "setupTests.ts",
    "matchers.test.ts",
    ".github/workflows/tests.yml",
    ".gitlab-ci.yml",
    "Makefile",
    "package.json",
  ];
  const notRunner = [
    "other.txt",
    "xsetup.cfg",
    "xjest.config.ts",
    "setup.ts.old",
    "setup.js.map",
    "nested/.github/workflows/ci.yml",
    "xgitlab-ci.yml",
    "foo_testXgo",
    "x/pytest.ini2",
    "setup.py",
  ];
  for (const file of [...runner, ...notRunner]) {
    const calls: string[][] = [];
    const git = async (_: string, args: string[]) => {
      calls.push(args);
      if (args[0] === "status") return " M " + file + "\0";
      return "";
    };
    await checkIntegrity(tmp, { head: "HEAD", checkFiles: new Map() }, git);
    expect(
      calls.some((a) => a.join(" ") === "ls-files"),
      file
    ).toBe(runner.includes(file));
    expect(calls, file).toContainEqual(["ls-files", "--cached", "--others", "--exclude-standard"]);
    if (file === ".gitlab-ci.yml")
      expect(calls).toContainEqual([
        "ls-files",
        "-z",
        "--",
        ".github/workflows",
        ".circleci",
        ".gitlab-ci.yml",
        "azure-pipelines.yml",
        "Jenkinsfile",
      ]);
  }
});
it("reports a tracked test removed by the runner while ignoring unrelated files", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "runner changes "));
  await writeFile(path.join(tmp, "vitest.config.ts"), "exclude: ['cart.test.ts']");
  const git = async (_: string, args: string[]) =>
    args[0] === "status"
      ? " M vitest.config.ts\0"
      : args[0] === "ls-files" && args.length === 1
        ? "a.txt\ntests/cart.test.ts\n"
        : "";
  const result = await checkIntegrity(tmp, { head: "HEAD", checkFiles: new Map() }, git);
  expect(result.issues).toContainEqual({
    file: "vitest.config.ts",
    line: 1,
    kind: "weakened-config",
    severity: "high",
    detail: "test file is no longer run: cart.test.ts",
  });
});
it("reuses the explicit comparison and refreshes it on a new check", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "local changes "));
  const target = path.join(tmp, "z.ts");
  await writeFile(target, "export const z=1\n");
  const git = commitFixture(tmp);
  const sha = git("rev-parse", "HEAD").trim();
  const clean = await checkProject([tmp, "--base", "main"]);
  expect(clean.scope).toMatchObject({ scope: "all", reason: "No changes found against main" });
  await writeFile(target, "export const z=2\n");
  await writeFile(path.join(tmp, "a.ts"), "export const a=3\n");
  expect(await intel.changesAgainstCommit(tmp, sha)).toEqual([
    { file: "a.ts", status: "?" },
    { file: "z.ts", status: "M" },
  ]);
  const next = await checkProject([tmp, "--base", "main"]);
  expect(next.scope).toEqual({ scope: "since", base: sha, baseRef: "main", files: 2 });
  expect((await checkProject([tmp, "--all"])).scope.scope).toBe("all");
  await expect(intel.changesAgainstCommit(tmp, "bad")).rejects.toThrow(
    "Git diff failed. Ensure the base is a valid commit revision in this repository."
  );
});
it("prints both follow-ups with the exact path only for interactive findings", () => {
  vi.stubEnv("npm_command", undefined);
  const e = {
    activeFindings: [
      {
        id: "ANVIL-R001",
        category: "quality",
        source: "review",
        line: 2,
        severity: "high",
        message: "Finding",
        file: "app.js",
      },
    ],
    reviewReport: { findings: [] },
    securityReport: { findings: [] },
    warnings: [],
    passed: true,
  } as unknown as GateEvaluation;
  const whole = { scope: "all" as const, base: null, baseRef: null, files: 1 };
  for (const root of [".", '"a path"']) {
    const suffix = root === "." ? "" : " " + root;
    expect(formatCheck(e, whole, root).split("\n").slice(-4)).toEqual([
      "",
      "False positive? anvil feedback 1" + suffix,
      "Details: anvil explain 1" + suffix,
      "",
    ]);
    expect(formatCheck(e, whole, root, false)).not.toContain("Details:");
  }
});

it("runs the isolated demo and replays both sides of a temporary history", async () => {
  tmp = await mkdtemp(path.join(tmpdir(), "demo history "));
  for (const key of ["TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE"]) vi.stubEnv(key, tmp);
  let output = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    output += String(chunk);
    return true;
  });
  const { runDemo } = await import("../src/commands/demo.js");
  await runDemo("demo", ["--keep", "--json"]);
  const result = JSON.parse(output);
  expect(result.passed).toBe(true);
  expect(result.missing).toEqual([]);
  const git = (await import("node:child_process")).execFileSync;
  const commit = (message: string) =>
    git(
      "git",
      [
        "-c",
        "user.email=t@example.invalid",
        "-c",
        "user.name=t",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qam",
        message,
      ],
      { cwd: result.path, stdio: "pipe" }
    );
  const file = path.join(result.path, "tests/cart.test.js");
  const original = await readFile(file, "utf8");
  await writeFile(file, original.replace("test(", "test.skip("));
  commit("skip");
  await writeFile(file, original);
  commit("restore");
  const { auditHistory } = await import("../src/core/history-audit.js");
  const report = await auditHistory(result.path, { limit: 2 });
  expect(report.scanned).toBe(2);
  expect(report.skipped).toBe(0);
  expect(report.findings.map((f) => f.subject)).toEqual(["skip"]);
}, 60000);
