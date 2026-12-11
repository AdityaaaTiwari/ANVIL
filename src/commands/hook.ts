import path from "node:path";
import { loadHooks } from "../core/hook-engine.js";
import { HOOK_EVENTS, resolveStopHookOnError, runHarnessHook, type HookEventName } from "../core/harness-hooks.js";
import {
  NATIVE_EVENTS,
  NATIVE_HOOK_HARNESSES,
  runNativeHook,
  translateOutput,
  type NativeHookHarness,
} from "../core/hook-adapters.js";
import { readStdin } from "./stdin.js";

function emitHookOutput(json: Record<string, unknown> | undefined, exitCode: number): void {
  if (json !== undefined) {
    process.stdout.write(JSON.stringify(json) + "\n");
  }
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

export async function runHook(_command: string, rest: string[]): Promise<void> {
  // Legacy stop gate adapter: `anvil hook stop --harness claude|cursor [path]`
  if (rest[0] === "stop" && rest.includes("--harness")) {
    // Loaded on demand: the gate engine is large and the pre-tool hook runs before every command.
    const { runAgentStopHook } = await import("./agent-stop-hook.js");
    await runAgentStopHook(rest);
    return;
  }

  // Native harness adapter protocol: `anvil hook --harness cursor|codex|gemini <EventName>`
  const harnessIdx = rest.indexOf("--harness");
  if (harnessIdx >= 0) {
    const harness = rest[harnessIdx + 1] as NativeHookHarness | undefined;
    const nativeEvent = rest.find((arg, idx) => !arg.startsWith("--") && idx !== harnessIdx + 1);
    if (harness && NATIVE_HOOK_HARNESSES.includes(harness) && nativeEvent) {
      try {
        const stdinRaw = await readStdin(5_000);
        const result = await runNativeHook(harness, nativeEvent, stdinRaw, { cwd: process.cwd() });
        emitHookOutput(result.json, result.exitCode);
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        const mapped = NATIVE_EVENTS[harness]?.[nativeEvent];
        if (mapped === "pre-tool") {
          const reason = `ANVIL Guard failed closed due to an internal error (${errMsg}).`;
          process.stderr.write(`WARNING: ${reason}\n`);
          emitHookOutput(translateOutput(harness, nativeEvent, { decision: "deny", reason }), 0);
        } else if (mapped === "stop") {
          const onError = await resolveStopHookOnError(process.cwd());
          const warning = `WARNING: ANVIL stop hook failed (${errMsg}); allowing agent=${onError === "allow"}.`;
          process.stderr.write(warning + "\n");
          emitHookOutput(
            translateOutput(
              harness,
              nativeEvent,
              onError === "block" ? { decision: "allow", block: warning } : { decision: "allow" }
            ),
            0
          );
        } else {
          process.stderr.write(`WARNING: ANVIL hook ${harness} ${nativeEvent} failed: ${errMsg}\n`);
          emitHookOutput(undefined, 1);
        }
      }
      return;
    }
  }

  // Claude Code runtime hook protocol: `anvil hook <pre-tool|post-edit|stop|session-start|prompt-submit|pre-compact|session-end>`
  const eventArg = rest[0] as HookEventName | undefined;
  if (eventArg && HOOK_EVENTS.includes(eventArg)) {
    try {
      const stdinRaw = await readStdin(5_000);
      const result = await runHarnessHook(eventArg, stdinRaw, { cwd: process.cwd() });
      emitHookOutput(result.json, result.exitCode);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      if (eventArg === "pre-tool") {
        const reason = `ANVIL Guard failed closed due to an internal error (${errMsg}).`;
        process.stderr.write(`WARNING: ${reason}\n`);
        emitHookOutput(
          {
            hookSpecificOutput: {
              hookEventName: "PreToolUse",
              permissionDecision: "deny",
              permissionDecisionReason: reason,
            },
          },
          0
        );
      } else if (eventArg === "stop") {
        const onError = await resolveStopHookOnError(process.cwd());
        const warning = `WARNING: ANVIL stop hook failed (${errMsg}); ${
          onError === "block"
            ? 'blocking stop because stopHook.onError is "block".'
            : 'allowing agent to stop because stopHook.onError is "allow".'
        }`;
        process.stderr.write(warning + "\n");
        emitHookOutput(onError === "block" ? { decision: "block", reason: warning } : { systemMessage: warning }, 0);
      } else {
        emitHookOutput({ systemMessage: `ANVIL hook ${eventArg} failed: ${errMsg}` }, 1);
      }
    }
    return;
  }

  if (rest[0] === "install" || rest.includes("--install")) {
    const force = rest.includes("--force") || rest.includes("-f");
    const target = path.resolve(
      rest.find((arg) => !arg.startsWith("--") && arg !== "install" && arg !== "pre-commit") ?? "."
    );
    try {
      const { installPrecommitHook } = await import("../core/project-cleaner.js");
      const result = await installPrecommitHook(target, { force });
      process.stdout.write(`${result.detail}\n`);
      if (!result.success) process.exitCode = 1;
    } catch (error) {
      process.stderr.write(
        "Could not install hook: " + (error instanceof Error ? error.message : String(error)) + "\n"
      );
      process.exitCode = 1;
    }
    return;
  }
  if (rest[0] === "remove" || rest[0] === "uninstall" || rest.includes("--remove") || rest.includes("--uninstall")) {
    const target = path.resolve(
      rest.find((arg) => !arg.startsWith("--") && arg !== "remove" && arg !== "uninstall" && arg !== "pre-commit") ??
        "."
    );
    try {
      const { uninstallPrecommitHook } = await import("../core/project-cleaner.js");
      const result = await uninstallPrecommitHook(target);
      process.stdout.write(`${result.detail}\n`);
      if (!result.success) process.exitCode = 1;
    } catch (error) {
      process.stderr.write("Could not remove hook: " + (error instanceof Error ? error.message : String(error)) + "\n");
      process.exitCode = 1;
    }
    return;
  }
  const target = path.resolve(rest.find((arg) => !arg.startsWith("--")) ?? ".");
  try {
    const hooks = await loadHooks(target);
    process.stdout.write(
      hooks.length
        ? hooks.map((hook) => hook.id + " [" + hook.event + "] " + hook.action + ": " + hook.message).join("\n") + "\n"
        : "No lifecycle hooks configured.\n"
    );
  } catch (error) {
    process.stderr.write("Could not load hooks: " + (error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  }
  return;
}
