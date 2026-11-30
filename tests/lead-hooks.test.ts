import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runHarnessHook } from "../src/core/harness-hooks.js";
import { finishTask, nextTask } from "../src/core/lead-runner.js";
import { safeRm } from "./test-helpers.js";

const PLAN = `# Goal: Math helpers

## mul: Add multiplication
- files: src/math.mjs
- check: node tests/mul.test.mjs
`;

type HookJson = Record<string, any> | undefined;

describe("ANVIL Lead in the agent hooks", () => {
  it("keeps the agent on the running task and lets it stop once the task is done", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "anvil-lead-hooks-"));
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" });
    const hook = async (event: Parameters<typeof runHarnessHook>[0], input: Record<string, unknown>) =>
      (await runHarnessHook(event, JSON.stringify({ cwd: root, ...input }), { cwd: root })).json as HookJson;
    try {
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

      // Without a running task the hooks add nothing.
      expect(await hook("stop", {})).toBeUndefined();
      expect(await hook("pre-tool", { tool_name: "Edit", tool_input: { file_path: "README.md" } })).toBeUndefined();

      await nextTask(root, ".anvil/plan.md");
      const outside = await hook("pre-tool", { tool_name: "Edit", tool_input: { file_path: "README.md" } });
      expect(outside?.hookSpecificOutput?.permissionDecision).toBe("ask");
      expect(outside?.hookSpecificOutput?.permissionDecisionReason).toContain('outside the running task "mul"');
      expect(
        await hook("pre-tool", { tool_name: "Write", tool_input: { file_path: path.join(root, "src/math.mjs") } })
      ).toBeUndefined();

      const session = await hook("session-start", {});
      expect(session?.hookSpecificOutput?.additionalContext).toContain('ANVIL Lead · task "mul"');
      const prompt = await hook("prompt-submit", { prompt: "carry on" });
      expect(prompt?.hookSpecificOutput?.additionalContext).toContain("anvil lead done mul");

      const blocked = await hook("stop", {});
      expect(blocked?.decision).toBe("block");
      expect(blocked?.reason).toContain("has not been checked yet");
      // Never trap the agent: a second stop in a row is allowed.
      expect(await hook("stop", { stop_hook_active: true })).toBeUndefined();

      await writeFile(
        path.join(root, "src/math.mjs"),
        (await readFile(path.join(root, "src/math.mjs"), "utf8")) + "export const mul = (a, b) => a * b;\n"
      );
      expect((await finishTask(root, ".anvil/plan.md")).proof.passed).toBe(true);
      expect(await hook("stop", {})).toBeUndefined();
      expect(await hook("prompt-submit", { prompt: "carry on" })).toBeUndefined();
    } finally {
      await safeRm(root);
    }
  }, 60_000);
});
