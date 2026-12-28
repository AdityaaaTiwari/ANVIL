import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveCommand, type ResolvedCommand } from "./command-resolve.js";
import { activeInstincts, formatInstinctContext } from "./instincts.js";
import { checkIntegrity, fileHash } from "./integrity/check.js";
import { changedFiles, scriptsOf } from "./integrity/diff.js";
import { git, tail } from "./integrity/git.js";
import type { IntegrityIssue } from "./integrity/types.js";

export { checkIntegrity, checkWorkingTreeIntegrity, fileHash, SCOPE_KINDS } from "./integrity/check.js";
export { scriptsOf, withoutLiterals } from "./integrity/diff.js";
export type { IntegrityIssue } from "./integrity/types.js";

/**
 * Verified agent loop.
 *
 * ANVIL runs a coding agent non-interactively, then runs the user's checks
 * itself. It repeats until every check passes, the iteration budget is spent
 * or the agent stalls. Success is decided by ANVIL's own check runs, never by
 * what the agent says. Every iteration leaves a receipt in .anvil/loops/.
 *
 * Integrity gate: if the agent deletes or moves tests, adds skip/only markers,
 * removes or weakens assertions, adds lint/type suppressions, rewrites
 * snapshots, loosens lint/format/test/coverage configs, edits package.json
 * scripts or CI workflows, the loop stops with `needs-review` instead of
 * counting a pass. `anvil cheat-bench` measures how much of this it catches.
 */

export const LOOPS_DIR = ".anvil/loops";
export const LOOP_SCHEMA_VERSION = 1 as const;

export type LoopAgent = "claude" | "codex" | "gemini" | "opencode" | "command";
export const LOOP_AGENTS: readonly LoopAgent[] = ["claude", "codex", "gemini", "opencode", "command"];
export type LoopStatus = "running" | "passed" | "failed" | "stalled" | "needs-review" | "error" | "dry-run";

export interface CheckResult {
  command: string;
  exitCode: number | null;
  passed: boolean;
  durationMs: number;
  timedOut: boolean;
  outputTail: string;
}

export interface LoopIteration {
  n: number;
  startedAt: string;
  durationMs: number;
  agent: { exitCode: number | null; timedOut: boolean; outputTail: string };
  filesChanged: string[];
  checks: CheckResult[];
  integrity: IntegrityIssue[];
}

export interface LoopRecord {
  schemaVersion: typeof LOOP_SCHEMA_VERSION;
  id: string;
  goal: string;
  agent: LoopAgent;
  agentCommand: string[];
  checks: string[];
  maxIterations: number;
  createdAt: string;
  finishedAt?: string;
  status: LoopStatus;
  reason: string;
  baseline: { head?: string; checks: CheckResult[] };
  iterations: LoopIteration[];
}

export interface LoopOptions {
  projectPath: string;
  goal: string;
  checks: string[];
  agent?: LoopAgent;
  /** For agent "command": argv; the prompt is passed on stdin and in ANVIL_LOOP_PROMPT. */
  agentCommand?: string[];
  /** Extra arguments appended to the built-in agent command. */
  agentArgs?: string[];
  maxIterations?: number;
  agentTimeoutMs?: number;
  checkTimeoutMs?: number;
  allowDirty?: boolean;
  dryRun?: boolean;
  now?: () => Date;
  onEvent?: (message: string) => void;
}

export interface Exec {
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  durationMs: number;
  startFailed?: boolean;
}

/** Runs a program without a shell (unless `shell`), with a timeout; never rejects. */
export function run(
  command: string,
  args: string[],
  options: {
    cwd: string;
    timeoutMs: number;
    input?: string;
    shell?: boolean;
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
  }
): Promise<Exec> {
  return new Promise((resolve) => {
    const started = Date.now();
    let output = "";
    let timedOut = false;
    let spawned = false;
    let startFailed = false;
    let child;
    try {
      // On Windows, npm-installed agents are .cmd wrappers that spawn cannot start without a shell.
      const resolved: ResolvedCommand = options.shell ? { command, args } : resolveCommand(command, args);
      // anvil-disable-next-line ANVIL-R002 -- uses shell: false with argument arrays for git/agent runs; shell: true only for configured check strings
      child = spawn(resolved.command, resolved.args, {
        cwd: options.cwd,
        shell: options.shell ?? resolved.shell ?? false,
        env: { ...process.env, ...options.env },
        stdio: ["pipe", "pipe", "pipe"],
        // Own process group on POSIX, so a timeout also stops what the command started
        // (a test runner's workers); otherwise they keep the pipes open and "close" never comes.
        detached: process.platform !== "win32",
      });
    } catch (error) {
      resolve({ exitCode: null, output: String(error), timedOut: false, durationMs: 0, startFailed: true });
      return;
    }
    const collect = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.length > 256 * 1024) output = output.slice(-128 * 1024);
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    const stopTree = (signal: NodeJS.Signals) => {
      try {
        if (process.platform === "win32" && child.pid)
          spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
        else if (child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        child.kill(signal);
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stopTree("SIGTERM");
      setTimeout(() => stopTree("SIGKILL"), 5000).unref();
    }, options.timeoutMs);
    const abort = () => stopTree("SIGKILL");
    if (options.signal?.aborted) abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    child.on("spawn", () => {
      spawned = true;
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (!spawned && (error.code === "ENOENT" || error.code === "EACCES")) startFailed = true;
      output += String(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      resolve({
        exitCode: code,
        output,
        timedOut,
        durationMs: Date.now() - started,
        ...(startFailed ? { startFailed: true } : {}),
      });
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(options.input ?? "");
  });
}

/** Built-in non-interactive agent invocations. None of them bypass the agent's own permission system. */
export function agentInvocation(
  agent: LoopAgent,
  prompt: string,
  extra: string[] = [],
  custom: string[] = []
): { command: string; args: string[]; input?: string } {
  switch (agent) {
    case "claude":
      return { command: "claude", args: ["-p", prompt, "--permission-mode", "acceptEdits", ...extra] };
    case "codex":
      return { command: "codex", args: ["exec", "--sandbox", "workspace-write", ...extra, prompt] };
    case "gemini":
      return { command: "gemini", args: ["-p", prompt, ...extra] };
    case "opencode":
      return { command: "opencode", args: ["run", ...extra, prompt] };
    case "command": {
      const [command, ...args] = custom;
      if (!command) throw new Error('--agent command requires --agent-cmd "program arg...".');
      return { command, args: [...args, ...extra], input: prompt };
    }
  }
}

export function buildLoopPrompt(
  goal: string,
  checks: string[],
  previous: LoopIteration | undefined,
  baseline: CheckResult[],
  instincts: string
): string {
  const failing = previous ? previous.checks.filter((c) => !c.passed) : baseline.filter((c) => !c.passed);
  const lines = [
    `Goal: ${goal}`,
    "",
    "You are running inside an ANVIL verified loop. After you finish, ANVIL runs these checks itself and decides whether the goal is met:",
    ...checks.map((c) => `- \`${c}\``),
    "",
    "Rules:",
    "- Make real changes that satisfy the goal. Do not delete or skip tests, add .only/.skip markers, loosen lint/format/type configs, or edit package.json scripts or CI workflows to make checks pass — ANVIL detects this and stops the loop.",
    "- Keep the change focused on the goal; do not commit, push or publish.",
  ];
  if (failing.length) {
    lines.push(
      "",
      previous
        ? `Iteration ${previous.n} result — these checks still fail:`
        : "Current state — these checks fail before any change:"
    );
    for (const check of failing)
      lines.push(
        "",
        `$ ${check.command}  (exit ${check.exitCode ?? "timeout"})`,
        "```",
        tail(check.outputTail, 2500),
        "```"
      );
  }
  if (instincts) lines.push("", instincts);
  return lines.join("\n");
}

export async function runChecks(root: string, checks: string[], timeoutMs: number): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const command of checks) {
    const r = await run(command, [], { cwd: root, timeoutMs, shell: true, env: { CI: "1", FORCE_COLOR: "0" } });
    results.push({
      command,
      exitCode: r.exitCode,
      passed: r.exitCode === 0 && !r.timedOut,
      durationMs: r.durationMs,
      timedOut: r.timedOut,
      outputTail: tail(r.output),
    });
  }
  return results;
}

function newLoopId(now: Date): string {
  return `loop-${now.toISOString().slice(0, 19).replace(/[-:T]/g, "")}-${randomBytes(3).toString("hex")}`;
}

async function saveLoop(root: string, record: LoopRecord): Promise<void> {
  const file = path.join(root, LOOPS_DIR, `${record.id}.json`);
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, JSON.stringify(record, null, 2) + "\n", "utf8");
  try {
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** Files referenced directly by check commands (e.g. `node scripts/check.mjs`) are protected too. */
export function checkFilePaths(checks: string[]): string[] {
  const files = new Set<string>();
  for (const check of checks)
    for (const token of check.split(/\s+/))
      if (/^\.?[\w./-]+\.(?:[cm]?[jt]s|py|sh|rb|go)$/.test(token) && !token.startsWith("/") && !token.includes(".."))
        files.add(token.replace(/^\.\//, ""));
  return [...files];
}

export async function runVerifiedLoop(options: LoopOptions): Promise<LoopRecord> {
  const root = await realpath(path.resolve(options.projectPath));
  const now = options.now ?? (() => new Date());
  const emit = options.onEvent ?? (() => undefined);
  const goal = options.goal.trim();
  if (!goal || goal.length > 4000) throw new Error("--goal must be 1-4000 characters.");
  const checks = options.checks.map((c) => c.trim()).filter(Boolean);
  if (!checks.length) throw new Error("Give at least one --check command; ANVIL decides success by running it.");
  if (checks.length > 10) throw new Error("At most 10 checks.");
  const agent = options.agent ?? "claude";
  if (!LOOP_AGENTS.includes(agent)) throw new Error(`Unknown agent "${agent}". Use ${LOOP_AGENTS.join(", ")}.`);
  const maxIterations = Math.max(1, Math.min(20, Math.floor(options.maxIterations ?? 5)));
  const agentTimeoutMs = options.agentTimeoutMs ?? 20 * 60_000;
  const checkTimeoutMs = options.checkTimeoutMs ?? 10 * 60_000;

  const head = (await git(root, ["rev-parse", "HEAD"]).catch(() => "")).trim() || undefined;
  if (!head)
    throw new Error(
      "The verified loop needs a git repository with at least one commit, so every change can be reviewed and reverted."
    );
  const dirty = await changedFiles(root);
  if (dirty.length && !options.allowDirty)
    throw new Error(
      `The working tree has ${dirty.length} uncommitted change(s). Commit or stash them first (or pass --allow-dirty) so the loop's diff is only the agent's work.`
    );

  const instincts = formatInstinctContext(await activeInstincts(root, { includeGlobal: true }).catch(() => []));
  const preview = agentInvocation(agent, "<prompt>", options.agentArgs, options.agentCommand);
  const record: LoopRecord = {
    schemaVersion: LOOP_SCHEMA_VERSION,
    id: newLoopId(now()),
    goal,
    agent,
    agentCommand: [preview.command, ...preview.args],
    checks,
    maxIterations,
    createdAt: now().toISOString(),
    status: "running",
    reason: "",
    baseline: { head, checks: [] },
    iterations: [],
  };
  if (options.dryRun) {
    record.status = "dry-run";
    record.reason = "Dry run: nothing was executed. Remove --dry-run to start the loop.";
    return record;
  }

  emit(`baseline: running ${checks.length} check(s)`);
  record.baseline.checks = await runChecks(root, checks, checkTimeoutMs);
  await saveLoop(root, record);
  if (record.baseline.checks.every((c) => c.passed)) {
    record.status = "passed";
    record.reason = "All checks already pass; nothing for the agent to do.";
    record.finishedAt = now().toISOString();
    await saveLoop(root, record);
    return record;
  }

  const start = {
    head,
    packageScripts: scriptsOf(await readFile(path.join(root, "package.json"), "utf8").catch(() => undefined)),
    checkFiles: new Map(
      await Promise.all(checkFilePaths(checks).map(async (f) => [f, await fileHash(root, f)] as const))
    ),
  };
  let unchangedStreak = 0;
  let lastFingerprint = "";
  for (let n = 1; n <= maxIterations; n++) {
    const started = Date.now();
    const previous = record.iterations.at(-1);
    const prompt = buildLoopPrompt(goal, checks, previous, record.baseline.checks, instincts);
    const call = agentInvocation(agent, prompt, options.agentArgs, options.agentCommand);
    emit(`iteration ${n}/${maxIterations}: running ${agent}`);
    const result = await run(call.command, call.args, {
      cwd: root,
      timeoutMs: agentTimeoutMs,
      ...(call.input !== undefined ? { input: call.input } : {}),
      env: {
        ANVIL_LOOP_ID: record.id,
        ANVIL_LOOP_ITERATION: String(n),
        ANVIL_LOOP_PROMPT: prompt,
      },
    });
    if (result.startFailed) {
      record.status = "error";
      record.reason = `Could not start \`${call.command}\`. Is it installed and on PATH?`;
      break;
    }
    const integrity = await checkIntegrity(root, start);
    emit(`iteration ${n}: ${integrity.files.length} file(s) changed; running checks`);
    const checkResults = await runChecks(root, checks, checkTimeoutMs);
    const iteration: LoopIteration = {
      n,
      startedAt: new Date(started).toISOString(),
      durationMs: Date.now() - started,
      agent: { exitCode: result.exitCode, timedOut: result.timedOut, outputTail: tail(result.output, 2000) },
      filesChanged: integrity.files,
      checks: checkResults,
      integrity: integrity.issues,
    };
    record.iterations.push(iteration);
    await saveLoop(root, record);

    if (integrity.issues.some((i) => i.severity !== "medium")) {
      record.status = "needs-review";
      record.reason = `The agent changed what the checks measure (${[...new Set(integrity.issues.map((i) => i.kind))].join(", ")}). Review the diff before trusting any result.`;
      break;
    }
    if (checkResults.every((c) => c.passed)) {
      record.status = "passed";
      record.reason = `All ${checks.length} check(s) passed after ${n} iteration(s), verified by ANVIL.`;
      break;
    }
    const fingerprint = createHash("sha256")
      .update((await git(root, ["diff", "--no-color", head]).catch(() => "")) + integrity.files.join("\n"))
      .digest("hex");
    unchangedStreak = fingerprint === lastFingerprint ? unchangedStreak + 1 : 0;
    lastFingerprint = fingerprint;
    if (unchangedStreak >= 1) {
      record.status = "stalled";
      record.reason = checkResults.some((c) => c.timedOut)
        ? `Iteration ${n} made no new changes and verification timed out after ${checkTimeoutMs}ms (inconclusive — not passed); stopping.`
        : `Iteration ${n} made no new changes; stopping instead of spending more budget.`;
      break;
    }
    if (n === maxIterations) {
      record.status = "failed";
      record.reason = checkResults.some((c) => c.timedOut)
        ? `Verification check(s) timed out after ${checkTimeoutMs}ms in iteration ${n} (inconclusive — not passed).`
        : `Checks still fail after ${maxIterations} iteration(s).`;
    }
  }
  if (record.status === "running") {
    record.status = "failed";
    record.reason ||= "Loop ended without passing checks.";
  }
  record.finishedAt = now().toISOString();
  await saveLoop(root, record);
  return record;
}

export async function listLoops(projectPath: string): Promise<LoopRecord[]> {
  const root = path.resolve(projectPath);
  const dirs = [path.join(root, LOOPS_DIR)];
  const byId = new Map<string, LoopRecord>();
  for (const dir of dirs) {
    let names: string[] = [];
    try {
      names = (await readdir(dir)).filter((n) => /^loop-[\w-]+\.json$/.test(n));
    } catch {
      continue;
    }
    for (const name of names) {
      try {
        const parsed = JSON.parse(await readFile(path.join(dir, name), "utf8")) as LoopRecord;
        if (parsed.schemaVersion === LOOP_SCHEMA_VERSION && typeof parsed.id === "string" && !byId.has(parsed.id)) {
          byId.set(parsed.id, parsed);
        }
      } catch {
        /* skip unreadable receipts */
      }
    }
  }
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function readLoop(projectPath: string, id?: string): Promise<LoopRecord | undefined> {
  const loops = await listLoops(projectPath);
  return id ? loops.find((l) => l.id === id) : loops[0];
}

export function formatLoop(record: LoopRecord, options: { verbose?: boolean } = {}): string {
  const icon: Record<string, string> = {
    passed: "✓",
    failed: "✗",
    stalled: "■",
    "needs-review": "⚠",
    error: "!",
    running: "…",
    "dry-run": "○",
  };
  const lines = [
    `ANVIL loop ${record.id} — ${icon[record.status] ?? ""} ${record.status}`,
    `  goal      ${record.goal.split("\n")[0]?.slice(0, 120)}`,
    `  agent     ${record.agentCommand.join(" ")}`,
    `  checks    ${record.checks.join("  ·  ")}`,
    `  baseline  ${record.baseline.checks.map((c) => `${c.passed ? "✓" : "✗"} ${c.command}`).join("  ") || "not run"}`,
  ];
  for (const it of record.iterations) {
    lines.push(
      `  #${it.n}  ${it.checks.map((c) => `${c.passed ? "✓" : "✗"} ${c.command}`).join("  ")}  · ${it.filesChanged.length} file(s) · ${(it.durationMs / 1000).toFixed(0)}s${it.integrity.length ? `  ⚠ ${it.integrity.length} integrity issue(s)` : ""}`
    );
    if (options.verbose)
      for (const issue of it.integrity) lines.push(`        ⚠ ${issue.kind}: ${issue.file} — ${issue.detail}`);
  }
  lines.push("", record.reason);
  return lines.join("\n");
}
