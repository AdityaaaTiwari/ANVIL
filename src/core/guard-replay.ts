import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { evaluateCommand } from "./harness-hooks.js";

/**
 * Replays honest shell commands from a real repository through Guard: the
 * `run:` steps of its GitHub workflows, the shell blocks of its Markdown docs,
 * and its Makefile recipes. Those are commands the maintainers expect people
 * (and now agents) to run, written without ANVIL in mind, so every ask or deny
 * is either a real risk the project takes on purpose or a false alarm.
 */
export interface GuardReplayCommand {
  repo: string;
  source: string;
  command: string;
  decision: "allow" | "ask" | "deny";
  ruleId?: string;
}

export interface GuardReplayReport {
  repos: string[];
  commands: number;
  asked: number;
  denied: number;
  byRule: Array<{ ruleId: string; decision: "ask" | "deny"; commands: number; examples: string[] }>;
  flagged: GuardReplayCommand[];
}

const SHELL_FENCE = /^(?:sh|bash|shell|console|zsh|shell-session)$/i;

/** Joins `\` continuations, drops comments, blanks and prompts. */
function shellLines(lines: string[], promptOnly = false): string[] {
  const out: string[] = [];
  let pending = "";
  for (const raw of lines) {
    let line = raw.replace(/\s+$/, "");
    if (promptOnly) {
      if (!pending && !/^\s*[$%>] /.test(line)) continue;
    }
    line = pending ? line.trimStart() : line.replace(/^\s*[$%>] /, "");
    if (line.endsWith("\\")) {
      pending += line.slice(0, -1).trimEnd() + " ";
      continue;
    }
    const command = (pending + line).trim();
    pending = "";
    if (command && !command.startsWith("#")) out.push(command);
  }
  if (pending.trim()) out.push(pending.trim());
  return out;
}

export function commandsFromMarkdown(text: string): string[] {
  const out: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const fence = /^\s*(`{3,}|~{3,})\s*([\w-]*)/.exec(lines[i] ?? "");
    if (!fence) continue;
    const close = fence[1] ?? "```";
    const lang = fence[2] ?? "";
    const body: string[] = [];
    for (i++; i < lines.length && !(lines[i] ?? "").trim().startsWith(close); i++) body.push(lines[i] ?? "");
    if (!SHELL_FENCE.test(lang)) continue;
    // A block that uses prompts mixes commands with their output: keep only the prompted lines.
    const prompted = body.some((line) => /^\s*[$%] /.test(line));
    out.push(...shellLines(body, prompted || /console|session/i.test(lang)));
  }
  return out;
}

export function commandsFromWorkflow(text: string): string[] {
  const out: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const run = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(lines[i] ?? "");
    if (!run) continue;
    const value = (run[2] ?? "").trim();
    if (value && !/^[|>][-+]?$/.test(value)) {
      const quoted = /^"(.*)"$/.exec(value);
      // A double-quoted YAML scalar can hold a whole script with \n escapes.
      const script = quoted
        ? (quoted[1] ?? "").replace(/\\n/g, "\n").replace(/\\"/g, '"')
        : value.replace(/^'(.*)'$/, "$1");
      out.push(...shellLines(script.split("\n")));
      continue;
    }
    const indent = (run[1] ?? "").length;
    const body: string[] = [];
    for (i++; i < lines.length; i++) {
      const line = lines[i] ?? "";
      if (line.trim() && line.length - line.trimStart().length <= indent) break;
      body.push(line);
    }
    i--;
    out.push(...shellLines(body));
  }
  return out;
}

export function commandsFromMakefile(text: string): string[] {
  const recipe = text
    .split(/\r?\n/)
    .filter((line) => line.startsWith("\t"))
    .map((line) => line.slice(1).replace(/^[@-]+/, ""));
  return shellLines(recipe);
}

const SKIP_DIRS = new Set([".git", "node_modules", "vendor", "target", "dist", "build", ".tox", ".venv", "testdata"]);

async function walk(root: string, dir = root, depth = 0): Promise<string[]> {
  if (depth > 4) return [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...(await walk(root, full, depth + 1)));
    } else files.push(path.relative(root, full).replace(/\\/g, "/"));
  }
  return files;
}

export async function commandsFromRepo(root: string): Promise<Array<{ source: string; command: string }>> {
  const seen = new Set<string>();
  const out: Array<{ source: string; command: string }> = [];
  for (const file of (await walk(root)).sort()) {
    let extract: ((text: string) => string[]) | undefined;
    if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) extract = commandsFromWorkflow;
    else if (/\.(?:md|markdown)$/i.test(file)) extract = commandsFromMarkdown;
    else if (/(?:^|\/)(?:GNU)?[Mm]akefile$/.test(file)) extract = commandsFromMakefile;
    // Files under a test directory are fixtures (sample Makefiles, docs to parse), not commands anyone runs.
    if (!extract || /(?:^|\/)(?:tests?|__tests__|fixtures|__fixtures__)\//.test(file)) continue;
    const text = await readFile(path.join(root, file), "utf8").catch(() => "");
    for (const command of extract(text)) {
      if (command.length > 2000 || seen.has(command)) continue;
      seen.add(command);
      out.push({ source: file, command });
    }
  }
  return out;
}

export async function replayGuard(roots: string[]): Promise<GuardReplayReport> {
  const all: GuardReplayCommand[] = [];
  for (const root of roots) {
    const repo = path.basename(path.resolve(root));
    for (const { source, command } of await commandsFromRepo(root)) {
      const verdict = evaluateCommand(command);
      all.push({
        repo,
        source,
        command,
        decision: verdict.decision,
        ...(verdict.ruleId ? { ruleId: verdict.ruleId } : {}),
      });
    }
  }
  const flagged = all.filter((c) => c.decision !== "allow");
  const rules = new Map<string, GuardReplayReport["byRule"][number]>();
  for (const c of flagged) {
    const key = `${c.ruleId}:${c.decision}`;
    const entry = rules.get(key) ?? {
      ruleId: c.ruleId ?? "?",
      decision: c.decision as "ask" | "deny",
      commands: 0,
      examples: [],
    };
    entry.commands += 1;
    if (entry.examples.length < 3) entry.examples.push(`${c.repo}: ${c.command.slice(0, 100)}`);
    rules.set(key, entry);
  }
  return {
    repos: roots.map((root) => path.basename(path.resolve(root))),
    commands: all.length,
    asked: flagged.filter((c) => c.decision === "ask").length,
    denied: flagged.filter((c) => c.decision === "deny").length,
    byRule: [...rules.values()].sort((a, b) => b.commands - a.commands),
    flagged,
  };
}
