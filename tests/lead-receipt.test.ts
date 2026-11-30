import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildLeadReceipt, formatLeadReceipt } from "../src/core/lead-receipt.js";
import { LEAD_STATE_PATH, finishTask, nextTask } from "../src/core/lead-runner.js";
import { safeRm } from "./test-helpers.js";

const PLAN = `# Goal: Math helpers

## mul: Add multiplication
- files: src/math.mjs
- check: node tests/mul.test.mjs

## sub: Add subtraction
- files: src/math.mjs, tests/sub.test.mjs
- check: node tests/sub.test.mjs
- after: mul
`;

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "anvil-lead-receipt-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" });
  await mkdir(path.join(root, "src"));
  await mkdir(path.join(root, "tests"));
  await mkdir(path.join(root, ".anvil"));
  await writeFile(path.join(root, "src/math.mjs"), "export const add = (a, b) => a + b;\n");
  await writeFile(
    path.join(root, "tests/mul.test.mjs"),
    'import assert from "node:assert";\nimport { mul } from "../src/math.mjs";\nassert.equal(mul(2, 3), 6);\n'
  );
  await writeFile(path.join(root, ".anvil/plan.md"), PLAN);
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "base");
  return { root, git };
}

const append = async (root: string, file: string, text: string) =>
  writeFile(path.join(root, file), (await readFile(path.join(root, file), "utf8").catch(() => "")) + text);

describe("ANVIL Lead receipt", () => {
  it("reports each task's proof and re-hashes committed work from git", async () => {
    const { root, git } = await setup();
    try {
      let receipt = await buildLeadReceipt(root, ".anvil/plan.md");
      expect(receipt).toMatchObject({ done: 0, total: 2, complete: false, ok: false });
      expect(receipt.tasks.map((task) => task.status)).toEqual(["pending", "pending"]);

      // mul: committed, so its proof can be re-hashed.
      await nextTask(root, ".anvil/plan.md");
      await append(root, "src/math.mjs", "export const mul = (a, b) => a * b;\n");
      git("commit", "-qam", "mul");
      expect((await finishTask(root, ".anvil/plan.md")).proof.committed).toBe(true);

      // sub: one failed attempt (drift), then passes without being committed.
      await nextTask(root, ".anvil/plan.md");
      await append(root, "src/math.mjs", "export const sub = (a, b) => a - b;\n");
      await writeFile(
        path.join(root, "tests/sub.test.mjs"),
        'import assert from "node:assert";\nimport { sub } from "../src/math.mjs";\nassert.equal(sub(5, 3), 2);\n'
      );
      await writeFile(path.join(root, "README.md"), "x\n");
      expect((await finishTask(root, ".anvil/plan.md")).proof.passed).toBe(false);
      await rm(path.join(root, "README.md"));
      expect((await finishTask(root, ".anvil/plan.md")).proof.committed).toBe(false);

      receipt = await buildLeadReceipt(root, ".anvil/plan.md");
      expect(receipt).toMatchObject({ done: 2, total: 2, complete: true, planUnchanged: true, ok: true });
      expect(receipt.tasks.map((task) => task.verification)).toEqual(["matches", "uncommitted"]);
      expect(receipt.tasks[1]?.failedAttempts[0]?.reasons).toEqual(["drift: README.md"]);
      const md = formatLeadReceipt(receipt);
      expect(md).toContain("**2/2 tasks done**");
      expect(md).toContain("1 re-hashed from git and matching, 1 not committed when checked");
      expect(md).toContain("drift: README.md");

      // A proof edited by hand no longer matches git.
      const statePath = path.join(root, LEAD_STATE_PATH);
      const state = JSON.parse(await readFile(statePath, "utf8"));
      state.tasks.mul.attempts[0].diffHash = "0".repeat(64);
      await writeFile(statePath, JSON.stringify(state));
      receipt = await buildLeadReceipt(root, ".anvil/plan.md");
      expect(receipt.tasks[0]?.verification).toBe("mismatch");
      expect(receipt.ok).toBe(false);

      // So does a plan edited after the work was checked.
      await append(root, ".anvil/plan.md", "\nAn edit after the fact.\n");
      receipt = await buildLeadReceipt(root, ".anvil/plan.md");
      expect(receipt.planUnchanged).toBe(false);
      expect(receipt.ok).toBe(false);
      expect(formatLeadReceipt(receipt)).toContain("changed after tasks were run");
    } finally {
      await safeRm(root);
    }
  }, 60_000);
});
