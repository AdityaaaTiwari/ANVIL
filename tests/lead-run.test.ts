import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runLeadPlan } from "../src/core/lead-run.js";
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

// A stand-in agent: reads the prompt on stdin and edits files per task and attempt.
const AGENT = `import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const prompt = readFileSync(0, "utf8");
const task = process.env.ANVIL_LEAD_TASK;
const attempt = Number(process.env.ANVIL_LEAD_ATTEMPT);
const mode = process.env.FAKE_AGENT_MODE;
if (task === "mul") appendFileSync("src/math.mjs", "export const mul = (a, b) => a * b;\\n");
if (task === "sub" && mode === "never") appendFileSync("src/math.mjs", "export const sub = (a, b) => a + b;\\n");
if (task === "sub" && mode !== "never" && attempt === 1) {
  appendFileSync("src/math.mjs", "export const sub = (a, b) => a - b;\\n");
  writeFileSync("tests/sub.test.mjs", 'import assert from "node:assert";\\nimport { sub } from "../src/math.mjs";\\nassert.equal(sub(5, 3), 2);\\n');
  writeFileSync("README.md", "notes\\n");
}
if (task === "sub" && mode !== "never" && attempt === 2) {
  if (!prompt.includes("drift: README.md")) process.exit(3);
  rmSync("README.md");
}
`;

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), "anvil-lead-run-"));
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
  await writeFile(path.join(root, ".gitignore"), "agent.mjs\n");
  await writeFile(path.join(root, "agent.mjs"), AGENT);
  git("init", "-q");
  git("config", "user.name", "t");
  git("config", "user.email", "t@t");
  git("add", "-A");
  git("commit", "-qm", "base");
  return { root, git };
}

describe("anvil lead run", () => {
  it("drives every task with the agent, retries with the reasons, commits and verifies", async () => {
    const { root, git } = await setup();
    const events: string[] = [];
    try {
      const result = await runLeadPlan({
        root,
        planPath: ".anvil/plan.md",
        agent: "command",
        agentCommand: [process.execPath, "agent.mjs"],
        onEvent: (message) => events.push(message),
      });
      expect(result.status).toBe("complete");
      expect(result.tasks.map((task) => [task.id, task.attempts, task.passed])).toEqual([
        ["mul", 1, true],
        ["sub", 2, true],
      ]);
      expect(events).toContain("sub: did not pass (drift: README.md)");
      expect(git("log", "--format=%s").trim().split("\n")).toEqual([
        "lead(sub): Add subtraction",
        "lead(mul): Add multiplication",
        "base",
      ]);
      expect(result.receipt).toMatchObject({ done: 2, total: 2, ok: true });
      expect(result.receipt.tasks.map((task) => task.verification)).toEqual(["matches", "matches"]);
    } finally {
      await safeRm(root);
    }
  }, 120_000);

  it("stops at a task that cannot pass and leaves it open", async () => {
    const { root } = await setup();
    const previous = process.env.FAKE_AGENT_MODE;
    process.env.FAKE_AGENT_MODE = "never";
    try {
      const result = await runLeadPlan({
        root,
        planPath: ".anvil/plan.md",
        agent: "command",
        agentCommand: [process.execPath, "agent.mjs"],
        maxAttempts: 2,
      });
      expect(result.status).toBe("stopped");
      expect(result.reason).toContain('"sub" did not pass after 2 attempt(s)');
      expect(result.receipt.tasks.map((task) => task.status)).toEqual(["done", "failing"]);
      expect(result.receipt.complete).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.FAKE_AGENT_MODE;
      else process.env.FAKE_AGENT_MODE = previous;
      await safeRm(root);
    }
  }, 120_000);

  it("reports an agent that is not installed", async () => {
    const { root } = await setup();
    try {
      const result = await runLeadPlan({
        root,
        planPath: ".anvil/plan.md",
        agent: "command",
        agentCommand: ["anvil-no-such-agent-xyz"],
      });
      expect(result.status).toBe("error");
      expect(result.reason).toContain("anvil-no-such-agent-xyz");
    } finally {
      await safeRm(root);
    }
  }, 60_000);

  it("does not treat a running agent printing spawn ENOENT as a start failure", async () => {
    const { root } = await setup();
    try {
      const result = await runLeadPlan({
        root,
        planPath: ".anvil/plan.md",
        agent: "command",
        agentCommand: [process.execPath, "-e", "console.log('spawn foo ENOENT')"],
        maxAttempts: 1,
      });
      expect(result.status).not.toBe("error");
      expect(result.reason ?? "").not.toContain("Could not start");
    } finally {
      await safeRm(root);
    }
  }, 60_000);
});
