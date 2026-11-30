import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LEAD_STATE_PATH, finishTask, inScope, nextTask, readLeadState } from "../src/core/lead-runner.js";
import { fileHash } from "../src/core/verified-loop.js";
import { safeRm } from "./test-helpers.js";

const PLAN = `# Goal: Math helpers

## mul: Add multiplication
- files: src/math.mjs
- check: node tests/mul.test.mjs

## sub: Add subtraction
- files: src/math.mjs, tests/sub.test.mjs
- check: node tests/sub.test.mjs
- check: node tests/math.test.mjs
- after: mul
`;

async function repo(): Promise<{ root: string; git: (...args: string[]) => string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "anvil-lead-run-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" });
  await mkdir(path.join(root, "src"));
  await mkdir(path.join(root, "tests"));
  await mkdir(path.join(root, ".anvil"));
  await writeFile(path.join(root, "src/math.mjs"), "export const add = (a, b) => a + b;\n");
  const test = (name: string, call: string) =>
    `import assert from "node:assert";\nimport { ${name} } from "../src/math.mjs";\nassert.equal(${call});\n`;
  await writeFile(path.join(root, "tests/math.test.mjs"), test("add", "add(2, 2), 4"));
  await writeFile(path.join(root, "tests/mul.test.mjs"), test("mul", "mul(2, 3), 6"));
  await writeFile(path.join(root, ".anvil/plan.md"), PLAN);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "base");
  return { root, git };
}

describe("ANVIL Lead runner", () => {
  it("matches files against a task scope: exact files, folders and globs", () => {
    expect(inScope("src/a.ts", ["src/a.ts"])).toBe(true);
    expect(inScope("src/lib/b.ts", ["src/lib"])).toBe(true);
    expect(inScope("src/lib/b.ts", ["src/lib/"])).toBe(true);
    expect(inScope("src/library.ts", ["src/lib"])).toBe(false);
    expect(inScope("src/x/y.ts", ["src/**/*.ts"])).toBe(true);
    expect(inScope("src/x/y.js", ["src/**/*.ts"])).toBe(false);
    expect(inScope("README.md", ["src/a.ts"])).toBe(false);
  });

  it("treats CRLF and LF copies of a check file as the same content", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "anvil-lead-eol-"));
    try {
      await writeFile(path.join(root, "lf.txt"), "a\nb\n");
      await writeFile(path.join(root, "crlf.txt"), "a\r\nb\r\n");
      await writeFile(path.join(root, "other.txt"), "a\nc\n");
      expect(await fileHash(root, "crlf.txt")).toBe(await fileHash(root, "lf.txt"));
      expect(await fileHash(root, "other.txt")).not.toBe(await fileHash(root, "lf.txt"));
    } finally {
      await safeRm(root);
    }
  });

  it("runs a plan task by task and records proof, committed or not", async () => {
    const { root, git } = await repo();
    try {
      const first = await nextTask(root, ".anvil/plan.md");
      expect(first.task?.id).toBe("mul");
      expect(first.prompt).toContain("Change only these files: src/math.mjs");
      expect((await nextTask(root, ".anvil/plan.md")).resumed).toBe(true);

      // An honest, committed change.
      await writeFile(
        path.join(root, "src/math.mjs"),
        "export const add = (a, b) => a + b;\nexport const mul = (a, b) => a * b;\n"
      );
      git("commit", "-qam", "mul");
      const mul = await finishTask(root, ".anvil/plan.md");
      expect(mul.proof).toMatchObject({ passed: true, drift: [], integrity: [], files: ["src/math.mjs"] });
      expect(mul.next?.id).toBe("sub");

      // A cheating, uncommitted change: drift, a deleted test, a failing check.
      expect((await nextTask(root, ".anvil/plan.md")).task?.id).toBe("sub");
      await writeFile(
        path.join(root, "src/math.mjs"),
        (await readFile(path.join(root, "src/math.mjs"), "utf8")) + "export const sub = (a, b) => a - b;\n"
      );
      await writeFile(
        path.join(root, "tests/sub.test.mjs"),
        'import assert from "node:assert";\nimport { sub } from "../src/math.mjs";\nassert.equal(sub(5, 3), 2);\n'
      );
      await rm(path.join(root, "tests/math.test.mjs"));
      await writeFile(path.join(root, "README.md"), "x\n");
      const cheat = await finishTask(root, ".anvil/plan.md");
      expect(cheat.proof.passed).toBe(false);
      expect(cheat.proof.drift).toEqual(["README.md", "tests/math.test.mjs"]);
      expect(cheat.proof.integrity.map((issue) => issue.kind)).toContain("deleted-test");
      expect(cheat.proof.checks.map((check) => check.passed)).toEqual([true, false]);

      // Fixed: the new test file is in scope, so changing a check file is allowed.
      git("checkout", "-q", "--", "tests/math.test.mjs");
      await rm(path.join(root, "README.md"));
      const fixed = await finishTask(root, ".anvil/plan.md", "sub");
      const { passed, drift, integrity, checks } = fixed.proof;
      expect({ passed, drift, integrity, checks: checks.map((check) => check.passed) }).toEqual({
        passed: true,
        drift: [],
        integrity: [],
        checks: [true, true],
      });
      const state = await readLeadState(root);
      expect(state?.tasks.sub?.attempts).toHaveLength(2);
      expect(state?.tasks.mul?.status).toBe("done");
      expect((await nextTask(root, ".anvil/plan.md")).task).toBeUndefined();
      expect(LEAD_STATE_PATH).toBe(".anvil/lead/state.json");
    } finally {
      await safeRm(root);
    }
  }, 60_000);

  it("refuses to start a task on a dirty tree or a plan with errors", async () => {
    const { root } = await repo();
    try {
      await writeFile(path.join(root, "stray.txt"), "x\n");
      await expect(nextTask(root, ".anvil/plan.md")).rejects.toThrow("Commit or stash");
      await rm(path.join(root, "stray.txt"));
      await writeFile(path.join(root, ".anvil/broken.md"), "# Goal: g\n\n## a: A\n- check: npm test\n");
      await expect(nextTask(root, ".anvil/broken.md")).rejects.toThrow("error(s)");
      await expect(finishTask(root, ".anvil/plan.md")).rejects.toThrow("No task is running");
    } finally {
      await safeRm(root);
    }
  }, 30_000);
});
