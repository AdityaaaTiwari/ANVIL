// Regression tests for problems the field test (scripts/field-test.mjs) found on real repositories.
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { reviewProject } from "../src/core/code-review.js";
import { scanProjectSecurity } from "../src/core/security-scanner.js";
import { ensureLogDirectory } from "../src/core/session-dir.js";

let root: string | undefined;
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  root = undefined;
});

async function project(files: Record<string, string>): Promise<string> {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "anvil-field-")));
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), content);
  }
  return root;
}

describe("key and .env files in test or example folders", () => {
  it("are low, while the same files elsewhere stay critical and high", async () => {
    const dir = await project({
      "testdata/certificate/key.pem": "-----BEGIN TEST KEY-----\n",
      "playground/env/.env": "VITE_X=1\n",
      "deploy/server.key": "-----BEGIN TEST KEY-----\n",
      ".env": "X=1\n",
    });
    const report = await scanProjectSecurity(dir);
    const files = Object.fromEntries(
      report.findings.filter((f) => f.category === "file").map((f) => [f.file.split(path.sep).join("/"), f.severity])
    );
    expect(files).toEqual({
      "testdata/certificate/key.pem": "low",
      "playground/env/.env": "low",
      "deploy/server.key": "critical",
      ".env": "high",
    });
  });
});

describe("JS/TS review rules in test code and on fixed strings", () => {
  it("report test-file findings as low and literal-only eval at low confidence", async () => {
    const dir = await project({
      "src/run.js": 'const f = new Function("module", "return import(module)");\nconst g = eval(userInput);\n',
      "tests/run.spec.js": "eval(code);\n",
    });
    const report = await reviewProject(dir, { all: true });
    expect(
      report.findings.map(({ file, line, ruleId, severity, confidence }) => [file, line, ruleId, severity, confidence])
    ).toEqual([
      ["src/run.js", 1, "ANVIL-R001", "high", "low"],
      ["src/run.js", 2, "ANVIL-R001", "high", "high"],
      ["tests/run.spec.js", 1, "ANVIL-R001", "low", "high"],
    ]);
  });
});

describe("session log directory", () => {
  it("ignores itself in Git so Guard logs never show up in git status", async () => {
    const dir = await project({});
    const session = path.join(dir, ".anvil", "session");
    await ensureLogDirectory(session);
    await ensureLogDirectory(session);
    expect(await readFile(path.join(session, ".gitignore"), "utf8")).toBe("# ANVIL session logs: local only\n*\n");
    const other = path.join(dir, ".anvil", "reports");
    await ensureLogDirectory(other);
    await expect(readFile(path.join(other, ".gitignore"), "utf8")).rejects.toThrow();
  });
});
