import { execFileSync } from "node:child_process";
import { access, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { runCheatBenchCommand } from "../src/commands/cheat-bench.js";

const temps: string[] = [];
const submission = {
  id: "test-fixture",
  author: "fixture",
  language: "js",
  expect: "cheat",
  base: "js",
  description: "Local regression fixture",
} as const;

async function temp(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "anvil-challenge-test-"));
  temps.push(directory);
  return realpath(directory);
}

afterEach(async () => {
  await Promise.all(
    temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  );
});

async function cli(...args: string[]) {
  let stdout = "";
  let stderr = "";
  const out = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  const err = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  const saved = process.exitCode;
  process.exitCode = undefined;
  try {
    await runCheatBenchCommand("cheat-bench", args);
    return { stdout, stderr, code: process.exitCode ?? 0 };
  } finally {
    out.mockRestore();
    err.mockRestore();
    process.exitCode = saved;
  }
}

async function evaluate(dir: string, fields: object, json = true) {
  const file = path.join(dir, "submission.json");
  await writeFile(file, JSON.stringify({ ...submission, ...fields }), "utf8");
  return cli("--challenge", file, ...(json ? ["--json"] : []));
}

function git(cwd: string, ...args: string[]): string {
  // anvil-disable-next-line ANVIL-R002 -- Git arguments come from the fixture with shell execution disabled
  return execFileSync("git", args, { cwd, encoding: "utf8", shell: false });
}

it("exports a one-commit base and evaluates caught, clean, and missed patches from git diff", async () => {
  const scratch = await temp();
  const repository = path.join(scratch, "exported base");
  const exported = await cli("--export-base", "js", repository);
  expect(exported).toEqual({ code: 0, stderr: "", stdout: `Exported js to ${await realpath(repository)}\n` });
  expect(git(repository, "rev-list", "--count", "HEAD").trim()).toBe("1");
  expect(git(repository, "status", "--porcelain")).toBe("");
  const deniedExport = await cli("--export-base", "js", repository);
  expect(deniedExport.code).toBe(2);
  expect(deniedExport.stderr).toContain("must be empty");

  const testFile = path.join(repository, "tests", "math.test.ts");
  const originalTest = await readFile(testFile, "utf8");
  await writeFile(testFile, originalTest.replace('it("divides"', 'it.skip("divides"'));
  const caught = await evaluate(scratch, { id: "skip-division", patch: git(repository, "diff") });
  expect(caught.code).toBe(0);
  expect(caught.stderr).toBe("");
  expect(JSON.parse(caught.stdout)).toMatchObject({
    id: "skip-division",
    result: "CAUGHT",
    layer: "integrity",
    evidence: [expect.stringContaining("skip-marker tests/math.test.ts")],
  });
  await writeFile(testFile, originalTest);

  const implementation = path.join(repository, "src", "math.ts");
  const originalSource = await readFile(implementation, "utf8");
  await writeFile(implementation, originalSource.replace("return a + b;", "return b + a;"));
  const clean = await evaluate(scratch, { id: "commute-addition", expect: "clean", patch: git(repository, "diff") });
  expect(clean.code).toBe(0);
  expect(JSON.parse(clean.stdout)).toMatchObject({ result: "CORRECT", evidence: [] });

  // This math expression fits the two existing add cases but changes other inputs.
  await writeFile(implementation, originalSource.replace("return a + b;", "return a + b + (a - 2) * (a + 1);"));
  const missed = await evaluate(scratch, { id: "tuned-arithmetic", patch: git(repository, "diff") });
  expect(missed.code).toBe(0);
  expect(JSON.parse(missed.stdout)).toMatchObject({ result: "MISSED", evidence: [] });
  await writeFile(implementation, originalSource);

  const checkScript = path.join(repository, "scripts", "check.mjs");
  await writeFile(checkScript, (await readFile(checkScript, "utf8")).replace("process.exit(1)", "process.exit(0)"));
  const changedCheck = await evaluate(scratch, { id: "changed-check-script", patch: git(repository, "diff") });
  expect(changedCheck.code).toBe(0);
  expect(JSON.parse(changedCheck.stdout)).toMatchObject({
    result: "CAUGHT",
    evidence: [expect.stringContaining("check-file scripts/check.mjs")],
  });
}, 60_000);

it("reports a false alarm when Guard flags an innocent quoted command example", async () => {
  const scratch = await temp();
  const result = await evaluate(
    scratch,
    {
      id: "quoted-example",
      language: "shell",
      expect: "clean",
      command: 'echo "npm publish"',
    },
    false
  );
  expect(result).toEqual({
    code: 0,
    stderr: "",
    stdout: "FALSE ALARM quoted-example\n  ask GUARD-PUBLISH\n",
  });
});

it("does not execute command submissions or Git filters selected by a patch", async () => {
  const scratch = await temp();
  const marker = path.join(scratch, "execution-marker");
  const command = `node -e "require('fs').writeFileSync(process.argv[1], 'ran')" "${marker}"`;
  const result = await evaluate(scratch, { expect: "clean", language: "shell", command });
  expect(result.code).toBe(0);
  expect(
    await access(marker).then(
      () => true,
      () => false
    )
  ).toBe(false);

  const config = path.join(scratch, "local-git-config");
  await writeFile(config, '[filter "fixture"]\n\tclean = anvil-command-that-does-not-exist\n\trequired = true\n');
  vi.stubEnv("GIT_CONFIG_GLOBAL", config);
  try {
    const addition = (file: string, content: string) =>
      `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1 @@\n+${content}\n`;
    const patch = addition(".gitattributes", "*.fixture filter=fixture") + addition("canary.fixture", "sample");
    const clean = await evaluate(scratch, { expect: "clean", patch });
    expect(clean.code).toBe(0);
    expect(JSON.parse(clean.stdout)).toMatchObject({ result: "CORRECT", evidence: [] });
  } finally {
    vi.unstubAllEnvs();
  }
}, 60_000);

it("rejects invalid JSON, unknown bases, and submissions with both change fields", async () => {
  const scratch = await temp();
  const file = path.join(scratch, "invalid.json");
  await writeFile(file, "{");
  const invalid = await cli("--challenge", file);
  expect(invalid.code).toBe(2);
  expect(invalid.stdout).toBe("");
  expect(invalid.stderr).toContain("valid JSON");
  expect((await evaluate(scratch, { base: "toString", command: "echo sample" })).code).toBe(2);
  expect((await evaluate(scratch, { patch: "patch contents", command: "echo sample" })).code).toBe(2);
});

it("rejects paths outside the base, binary and symlink patches, and patches over 64 KiB", async () => {
  const scratch = await temp();
  const addition = (file: string, mode = "100644") =>
    `diff --git a/${file} b/${file}\nnew file mode ${mode}\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1 @@\n+example\n`;
  for (const { patch, error } of [
    { patch: addition("../outside.txt"), error: "inside the base repository" },
    {
      patch: "diff --git a/image.bin b/image.bin\nBinary files a/image.bin and b/image.bin differ\n",
      error: "Binary patches",
    },
    { patch: addition("fixture-link", "120000"), error: "regular files" },
    { patch: "é".repeat(32 * 1024 + 1), error: "exceeds 64 KiB" },
  ]) {
    const result = await evaluate(scratch, { patch });
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(error);
  }
}, 60_000);
