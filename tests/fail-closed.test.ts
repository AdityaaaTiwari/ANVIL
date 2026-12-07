import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runAgentStopHook } from "../src/commands/agent-stop-hook.js";
import { HARNESS_HOOK_CONFIG_PATH, loadHarnessHookConfig, runHarnessHook } from "../src/core/harness-hooks.js";
import { runNativeHook } from "../src/core/hook-adapters.js";
import { evaluateGate, loadGatePolicy } from "../src/core/policy-engine.js";
import { runVerification } from "../src/core/verification.js";
import { runVerifiedLoop } from "../src/core/verified-loop.js";

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve("./dist/cli.js");
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
  );
});

describe("fail-closed failure behaviour", () => {
  it("never allows catastrophic commands when Guard pre-tool crashes across all 4 harness adapters", async () => {
    const root = await makeTempDir("anvil-guard-crash-");
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const crashModes = [
      () => new Date(Number.NaN), // throws inside preTool -> logGuard -> now.toISOString()
      () => {
        throw new Error("simulated internal Guard crash");
      },
    ];

    for (const now of crashModes) {
      const claude = await runHarnessHook(
        "pre-tool",
        JSON.stringify({ cwd: root, tool_name: "Bash", tool_input: { command: "rm -rf /" } }),
        { now }
      );
      expect(claude.json).toBeTruthy();
      expect(
        (claude.json as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput?.permissionDecision
      ).toBe("deny");

      const cursor = await runNativeHook(
        "cursor",
        "beforeShellExecution",
        JSON.stringify({ command: "rm -rf /", workspace_roots: [root] }),
        { now }
      );
      expect(cursor.json?.permission).toBe("deny");

      const codex = await runNativeHook(
        "codex",
        "PreToolUse",
        JSON.stringify({ cwd: root, tool_name: "Bash", tool_input: { command: "rm -rf /" } }),
        { now }
      );
      expect(
        (codex.json as { hookSpecificOutput?: { permissionDecision?: string } })?.hookSpecificOutput?.permissionDecision
      ).toBe("deny");

      const gemini = await runNativeHook(
        "gemini",
        "BeforeTool",
        JSON.stringify({ cwd: root, tool_name: "run_shell_command", tool_input: { command: "rm -rf /" } }),
        { now }
      );
      expect(gemini.json?.decision).toBe("deny");
    }

    // Even for non-catastrophic commands, an internal crash never silently returns "allow"
    const preCrashSafe = await runHarnessHook(
      "pre-tool",
      JSON.stringify({ cwd: root, tool_name: "Bash", tool_input: { command: "git status" } }),
      {
        now: () => {
          throw new Error("clock unavailable");
        },
      }
    );
    expect(
      ["deny", "ask"].includes(
        String(
          (preCrashSafe.json as { hookSpecificOutput?: { permissionDecision?: string } })?.hookSpecificOutput
            ?.permissionDecision
        )
      )
    ).toBe(true);
  });

  it("fails Guard closed with a clear message on invalid .anvil/harness-hooks.json", async () => {
    const cases: Array<{ label: string; content: string; pattern: RegExp }> = [
      { label: "malformed JSON", content: "{ broken json", pattern: /Invalid \.anvil\/harness-hooks\.json/ },
      { label: "non-object root", content: "[]", pattern: /root must be a JSON object/ },
      {
        label: "invalid allow regex",
        content: JSON.stringify({ guard: { allow: ["[unclosed"] } }),
        pattern: /guard\.allow\[0\].*not a valid regex/,
      },
      {
        label: "invalid custom rule",
        content: JSON.stringify({ guard: { rules: [{ id: "CUSTOM-BAD", decision: "deny", pattern: "(unclosed" }] } }),
        pattern: /guard\.rules\[0\]\.pattern is not a valid regex/,
      },
      {
        label: "invalid stopHook.onError",
        content: JSON.stringify({ stopHook: { onError: "panic" } }),
        pattern: /stopHook\.onError must be "allow" or "block"/,
      },
    ];

    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    for (const c of cases) {
      const root = await makeTempDir("anvil-bad-hooks-cfg-");
      await mkdir(path.join(root, ".anvil"), { recursive: true });
      await writeFile(path.join(root, HARNESS_HOOK_CONFIG_PATH), c.content, "utf8");

      await expect(loadHarnessHookConfig(root), c.label).rejects.toThrow(c.pattern);

      const claude = await runHarnessHook(
        "pre-tool",
        JSON.stringify({ cwd: root, tool_name: "Bash", tool_input: { command: "echo safe" } })
      );
      const claudeSpecific = (
        claude.json as { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }
      )?.hookSpecificOutput;
      expect(claudeSpecific?.permissionDecision, c.label).toBe("deny");
      expect(claudeSpecific?.permissionDecisionReason, c.label).toMatch(c.pattern);

      const cursor = await runNativeHook(
        "cursor",
        "beforeShellExecution",
        JSON.stringify({ command: "echo safe", workspace_roots: [root] })
      );
      expect(cursor.json?.permission, c.label).toBe("deny");
      expect(String(cursor.json?.user_message), c.label).toMatch(c.pattern);

      const codex = await runNativeHook(
        "codex",
        "PreToolUse",
        JSON.stringify({ cwd: root, tool_name: "Bash", tool_input: { command: "echo safe" } })
      );
      expect(
        (codex.json as { hookSpecificOutput?: { permissionDecision?: string } })?.hookSpecificOutput
          ?.permissionDecision,
        c.label
      ).toBe("deny");

      const gemini = await runNativeHook(
        "gemini",
        "BeforeTool",
        JSON.stringify({ cwd: root, tool_name: "run_shell_command", tool_input: { command: "echo safe" } })
      );
      expect(gemini.json?.decision, c.label).toBe("deny");
    }
  });

  it("keeps stop hook fail-open by default with a visible warning, and blocks when stopHook.onError is block", async () => {
    const root = await makeTempDir("anvil-stop-onerror-");
    await mkdir(path.join(root, ".anvil"), { recursive: true });
    await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "stop-test" }));

    // Trigger stop hook internal crash via invalid Date in runtime stop hook
    const stderrAllow: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrAllow.push(String(chunk));
      return true;
    });
    const allowRes = await runHarnessHook("stop", JSON.stringify({ cwd: root }), {
      now: () => {
        throw new Error("stop clock failure");
      },
    });
    expect(allowRes.exitCode).toBe(0);
    expect((allowRes.json as { decision?: string } | undefined)?.decision).toBeUndefined();
    expect(stderrAllow.join("")).toMatch(/WARNING:.*stopHook\.onError is "allow"/);

    // Trigger agent-stop-hook gate crash (invalid .anvil/policy.json) with default onError="allow"
    await writeFile(path.join(root, ".anvil", "policy.json"), "{ invalid");
    const stdoutDefault: string[] = [];
    const stderrDefault: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      stdoutDefault.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrDefault.push(String(chunk));
      return true;
    });
    await runAgentStopHook(["stop", "--harness", "claude", root]);
    expect(stdoutDefault.join("")).toBe("");
    expect(stderrDefault.join("")).toMatch(/WARNING:.*stopHook\.onError is "allow"/);

    // Enable stopHook.onError = "block"
    await writeFile(
      path.join(root, HARNESS_HOOK_CONFIG_PATH),
      JSON.stringify({ stopHook: { onError: "block" } }),
      "utf8"
    );

    const stderrBlock: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderrBlock.push(String(chunk));
      return true;
    });

    const blockHarness = await runHarnessHook("stop", JSON.stringify({ cwd: root }), {
      now: () => {
        throw new Error("stop clock failure");
      },
    });
    expect((blockHarness.json as { decision?: string })?.decision).toBe("block");
    expect(stderrBlock.join("")).toMatch(/WARNING:.*stopHook\.onError is "block"/);

    // Native adapters translate stopError block cleanly
    const cursorBlock = await runNativeHook("cursor", "stop", JSON.stringify({ workspace_roots: [root] }), {
      now: () => {
        throw new Error("stop clock failure");
      },
    });
    expect(String(cursorBlock.json?.followup_message)).toContain("stopHook.onError");

    const codexBlock = await runNativeHook("codex", "Stop", JSON.stringify({ cwd: root }), {
      now: () => {
        throw new Error("stop clock failure");
      },
    });
    expect(codexBlock.json?.decision).toBe("block");

    const geminiBlock = await runNativeHook("gemini", "AfterAgent", JSON.stringify({ cwd: root }), {
      now: () => {
        throw new Error("stop clock failure");
      },
    });
    expect(geminiBlock.json?.decision).toBe("deny");

    // Loop guard still wins when stop_hook_active=true so the agent is not trapped forever
    const loopGuard = await runHarnessHook("stop", JSON.stringify({ cwd: root, stop_hook_active: true }), {
      now: () => {
        throw new Error("stop clock failure");
      },
    });
    expect((loopGuard.json as { decision?: string } | undefined)?.decision).toBeUndefined();

    // agent-stop-hook also blocks when stopHook.onError="block" and gate fails to load invalid policy
    const stdoutAgentBlock: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      stdoutAgentBlock.push(String(chunk));
      return true;
    });
    await runAgentStopHook(["stop", "--harness", "claude", root]);
    const agentBlockPayload = JSON.parse(stdoutAgentBlock.join("")) as { decision: string; reason: string };
    expect(agentBlockPayload.decision).toBe("block");
    expect(agentBlockPayload.reason).toContain('stopHook.onError is "block"');
  });

  it("never reports a missing test command as passed across verify, gate, stop-verify, and loop", async () => {
    const root = await makeTempDir("anvil-missing-test-");
    await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "no-test-cmd", version: "1.0.0" }));
    await writeFile(path.join(root, "index.ts"), "export const x = 1;\n");

    // anvil gate marks testsStatus as not-configured and emits inconclusive warning
    const evaluation = await evaluateGate(root);
    expect(evaluation.testsStatus).toBe("not-configured");
    expect(
      evaluation.warnings.some((w) => w.includes("No test command configured") && w.includes("inconclusive"))
    ).toBe(true);

    // anvil verify refuses missing script
    await expect(runVerification(root, "test")).rejects.toThrow(/Script "test" is not defined/);

    // anvil hook stop with verifyOnStop.scripts=["test"] blocks when test script is missing
    await mkdir(path.join(root, ".anvil", "session"), { recursive: true });
    await writeFile(
      path.join(root, HARNESS_HOOK_CONFIG_PATH),
      JSON.stringify({ verifyOnStop: { scripts: ["test"] } }),
      "utf8"
    );
    await writeFile(
      path.join(root, ".anvil", "session", "edits.json"),
      JSON.stringify({ files: ["index.ts"], updatedAt: "" })
    );
    const stopRes = await runHarnessHook("stop", JSON.stringify({ cwd: root }));
    expect((stopRes.json as { decision?: string; reason?: string })?.decision).toBe("block");
    expect((stopRes.json as { reason?: string })?.reason).toContain("could not run");

    // anvil loop rejects empty --check commands
    await expect(runVerifiedLoop({ projectPath: root, goal: "test", checks: [] })).rejects.toThrow(/--check command/);
  });

  it("never reports verification timeouts as passed in anvil loop or stop verify", async () => {
    const root = await makeTempDir("anvil-loop-timeout-");
    const agents = await makeTempDir("anvil-loop-timeout-agent-");
    tempDirs.push(agents);

    await writeFile(path.join(root, "sum.js"), "module.exports = () => 1;\n");
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "slow-app", scripts: { slow: 'node -e "setTimeout(() => {}, 10000)"' } })
    );
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, shell: false, stdio: "ignore" });
    git("init", "-q");
    git("config", "user.email", "anvil@example.com");
    git("config", "user.name", "ANVIL test");
    git("add", "-A");
    git("commit", "-qm", "init");

    const touchAgent = path.join(agents, "touch.mjs");
    await writeFile(
      touchAgent,
      'import { writeFileSync } from "node:fs";\nwriteFileSync("sum.js", "module.exports = () => 2;\\n");\n'
    );

    const record = await runVerifiedLoop({
      projectPath: root,
      goal: "fix timeout test",
      checks: ['node -e "setTimeout(() => {}, 10000)"'],
      agent: "command",
      agentCommand: ["node", touchAgent],
      maxIterations: 1,
      checkTimeoutMs: 400,
    });
    expect(record.status).not.toBe("passed");
    expect(record.status).toBe("failed");
    expect(record.baseline.checks[0]?.timedOut).toBe(true);
    expect(record.baseline.checks[0]?.passed).toBe(false);
    expect(record.iterations[0]?.checks[0]?.timedOut).toBe(true);
    expect(record.iterations[0]?.checks[0]?.passed).toBe(false);
    expect(record.reason).toContain("timed out");

    // verifyOnStop timeout also blocks and reports timed_out
    await mkdir(path.join(root, ".anvil", "session"), { recursive: true });
    await writeFile(
      path.join(root, HARNESS_HOOK_CONFIG_PATH),
      JSON.stringify({ verifyOnStop: { scripts: ["slow"], timeoutMs: 1000 } }),
      "utf8"
    );
    await writeFile(
      path.join(root, ".anvil", "session", "edits.json"),
      JSON.stringify({ files: ["sum.js"], updatedAt: "" })
    );
    const stopTimeout = await runHarnessHook("stop", JSON.stringify({ cwd: root }));
    expect((stopTimeout.json as { decision?: string })?.decision).toBe("block");
    expect((stopTimeout.json as { reason?: string })?.reason).toContain("timed_out");
  }, 30_000);

  it("fails closed on invalid .anvil/policy.json in core API and CLI", async () => {
    const root = await makeTempDir("anvil-bad-policy-");
    await mkdir(path.join(root, ".anvil"), { recursive: true });
    await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "bad-policy-app" }));

    // Strict schema typo
    await writeFile(
      path.join(root, ".anvil", "policy.json"),
      JSON.stringify({ version: 1, security: { maxHighTypo: 0 } })
    );
    await expect(loadGatePolicy(root)).rejects.toThrow(/Policy schema validation failed/);
    await expect(evaluateGate(root)).rejects.toThrow(/Policy schema validation failed/);

    // Malformed JSON via CLI `anvil gate`
    await writeFile(path.join(root, ".anvil", "policy.json"), "{ invalid json");
    let failed = false;
    try {
      await execFileAsync(process.execPath, [CLI_PATH, "gate", root, "--json"]);
    } catch (error) {
      const err = error as { code?: number; stdout?: string; stderr?: string };
      failed = true;
      expect(err.code).toBe(1);
      expect(String(err.stdout)).not.toContain("PASSED");
      expect(String(err.stderr)).toContain("Failed to parse policy JSON");
    }
    expect(failed).toBe(true);
  });
});
