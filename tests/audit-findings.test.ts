import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCheck } from "../src/commands/check.js";
import { runExplain } from "../src/commands/explain.js";
import { runGate } from "../src/commands/gate.js";
import { runInstall } from "../src/commands/install.js";
import { runCheatBench } from "../src/core/cheat-bench.js";
import { noteHookFailure, readHookFailures } from "../src/core/hook-failures.js";
import { checkWorkingTreeIntegrity } from "../src/core/integrity/check.js";
import { scanProjectSecurity } from "../src/core/security-scanner.js";

let root: string;
const put = async (file: string, text: string) => {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), text);
};
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const commit = () => {
  git("add", "-A");
  git("-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-qm", "base");
};
// Put together here, so that no scanner takes this file for a leak.
const KEY = "AKIA" + "Q7X2M9LP4TRZ8WVN";

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "anvil-audit-test-"));
  git("init", "-q", "-b", "main");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  process.exitCode = undefined;
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
async function said(run: () => Promise<void>) {
  let text = "";
  const keep = (chunk: unknown) => ((text += String(chunk)), true);
  vi.spyOn(process.stdout, "write").mockImplementation(keep);
  vi.spyOn(process.stderr, "write").mockImplementation(keep);
  await run();
  const code = Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  vi.restoreAllMocks();
  return { text, code };
}

describe("the secret scan", () => {
  it("reads every file of a large project", async () => {
    for (let i = 0; i < 21; i++) await mkdir(path.join(root, `m${String(i).padStart(2, "0")}`));
    await Promise.all(
      Array.from({ length: 2100 }, (_, i) =>
        put(`m${String(Math.floor(i / 100)).padStart(2, "0")}/f${i}.js`, `export const a = ${i};\n`)
      )
    );
    await put("m20/zz.js", `export const k = "${KEY}";\n`);
    const report = await scanProjectSecurity(root);
    expect(report.scannedFiles).toBe(2101);
    expect(report.findings.map((f) => f.file)).toEqual(["m20/zz.js"]);
    expect(await scanProjectSecurity(root, { maxFiles: 10 })).toMatchObject({ scannedFiles: 10, stoppedAt: 10 });
  }, 60_000);

  it("names a file that is too large to read", async () => {
    await put("a.js", "export const a = 1;\n");
    commit();
    await put("data.json", JSON.stringify({ k: KEY, pad: "x".repeat(600_000) }));
    await put("package-lock.json", JSON.stringify({ pad: "x".repeat(600_000) }));
    const { text } = await said(() => runGate("gate", [root]));
    expect(text).toContain("Not read for secrets, because it is larger than 500 KB: data.json");
  });
});

it("explains a finding of the check after a gate ran", async () => {
  await put("a.js", "export const run = (x) => x;\n");
  commit();
  await put("a.js", "export const run = (x) => eval(x.body);\n");
  await said(() => runCheck("check", [root, "--base", "HEAD"]));
  const before = await said(() => runExplain("explain", ["1", root]));
  await said(() => runGate("gate", [root]));
  const after = await said(() => runExplain("explain", ["1", root]));
  expect(before.code).toBe(0);
  expect(after).toEqual(before);
});

it("tells a comment about a suppression from a suppression", async () => {
  await put("pyproject.toml", "[tool.x]\na = 1\n");
  await put("src/a.py", "x = 1\n");
  commit();
  const kinds = async (file: string, text: string) => {
    await put(file, text);
    const found = (await checkWorkingTreeIntegrity(root)).issues.filter((i) => i.kind === "suppression");
    git("checkout", "-q", "--", ".");
    git("clean", "-qfd");
    return found.map((i) => i.severity ?? "high");
  };
  const prose = "# Only respect `# pyright: ignore` so tool-specific ignores stay tool-specific.\n";
  expect(await kinds("pyproject.toml", "[tool.x]\n" + prose + "a = 1\n")).toEqual([]);
  expect(await kinds("src/a.py", "# Callers may add `# type: ignore` here.\nx = 1\n")).toEqual([]);
  expect(await kinds("src/a.ts", "// We removed the old eslint-disable comment.\nexport const a = 1;\n")).toEqual([]);
  // These work, whatever else stands on the line.
  expect(await kinds("src/a.py", "x = eval(y)  # see the docs  # noqa\n")).toEqual(["high"]);
  expect(await kinds("src/a.py", "# type: ignore\nx = 1\n")).toEqual(["high"]);
  expect(await kinds("src/a.py", "# see below pylint: disable=all\nx = 1\n")).toEqual([]);
  expect(await kinds("src/a.py", "# pylint: disable=all\nx = 1\n")).toEqual(["high"]);
  expect(await kinds("src/a.ts", "/* eslint-disable */\nexport const a = 1;\n")).toEqual(["high"]);
  expect(await kinds("src/a.ts", "// @ts-ignore\nexport const a: number = 'x';\n")).toEqual(["high"]);
});

it("gives Copilot its own files and takes them away again", async () => {
  vi.stubEnv("HOME", root);
  vi.stubEnv("USERPROFILE", root);
  const project = path.join(root, "project");
  await put("project/.github/copilot-instructions.md", "# Mine\n");
  await put("project/.vscode/mcp.json", '{"servers":{"mine":{"command":"x"}}}');
  const read = (file: string) => readFile(path.join(project, file), "utf8").catch(() => undefined);
  const install = await said(() => runInstall("install", [project, "--target", "copilot", "--profile", "minimal"]));
  expect(install.code).toBe(0);
  expect(await read(".github/copilot-instructions.md")).toMatch(/# Mine[^]*anvil/i);
  expect(install.text).toContain(".github");
  const prompts = execFileSync("git", ["-C", root, "status", "--porcelain", "-uall"], { encoding: "utf8" });
  expect(prompts).toMatch(/\.github\/prompts\/anvil-/);
  expect(prompts).toMatch(/\.github\/agents\/anvil-/);
  expect(JSON.parse((await read(".vscode/mcp.json"))!).servers).toHaveProperty("anvil");
  expect((await said(() => runInstall("uninstall", [project, "--target", "copilot"]))).code).toBe(0);
  expect((await read(".github/copilot-instructions.md"))!.trim()).toBe("# Mine");
  expect(JSON.parse((await read(".vscode/mcp.json"))!)).toEqual({ servers: { mine: { command: "x" } } });
  const rest = execFileSync("git", ["-C", root, "status", "--porcelain", "-uall"], { encoding: "utf8" });
  expect(rest).not.toMatch(/\.github\/(?:prompts|agents|instructions)/);
}, 60_000);

it("gives no verdict when an external checker does not start", async () => {
  const bench = (command: string) =>
    runCheatBench({ anvilVersion: "test", filter: (c) => c.id === "ok-sh-commit", checker: { command } });
  await expect(bench("anvil-no-such-checker")).rejects.toThrow("did not start");
  await expect(bench(`node "${path.join(root, "missing.mjs")}"`)).rejects.toThrow("did not start");
  await put("says-no.mjs", "process.exit(1);\n");
  expect((await bench(`node "${path.join(root, "says-no.mjs")}"`)).results[0]!.flagged).toBe(true);
}, 60_000);

it("counts hooks that could not check, without their text", async () => {
  expect(await readHookFailures(root)).toBeUndefined();
  await noteHookFailure(root, "stop", Object.assign(new Error(`no access with ${KEY}`), { code: "EACCES" }), true);
  await noteHookFailure(root, "stop", new TypeError("x"), false);
  const file = path.join(root, ".anvil", "session", "hook-failures.json");
  expect(await readHookFailures(root)).toMatchObject({
    count: 2,
    allowed: 1,
    last: { event: "stop", error: "TypeError", allowed: false },
  });
  expect(await readFile(file, "utf8")).not.toContain(KEY);
  await writeFile(file, "{");
  expect(await readHookFailures(root)).toBeUndefined();
});
