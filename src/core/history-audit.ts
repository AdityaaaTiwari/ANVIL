/**
 * `anvil history`: audit a repository's own commits for test-gaming, and say which ones an AI
 * coding agent wrote.
 *
 * Each commit is replayed through the same integrity checks the gate uses (in a temporary worktree;
 * the repository is not modified). Commits are attributed to an AI coding agent from the marks the
 * agents themselves leave: co-author trailers, "Generated with …" footers, bot author accounts and
 * tool-specific author names. A commit with none of these marks counts as "no AI mark", not as
 * "human": plenty of AI-written code is committed without a trailer.
 */
import { gitExecutable } from "./git-executable.js";
import { spawn } from "node:child_process";
import path from "node:path";
import { replayHistory, SCOPE_KINDS, type HistoryStop } from "./cheat-bench.js";

export interface CommitMeta {
  commit: string;
  author: string;
  email: string;
  committer: string;
  committerEmail: string;
  date: string;
  subject: string;
  body: string;
}

interface AgentSignature {
  agent: string;
  /** Matched against "author <email>" and "committer <email>". */
  identity?: RegExp;
  /** Matched against the full commit message. */
  message?: RegExp;
}

/**
 * Marks each agent leaves on the commits it writes. Kept deliberately specific: a word like
 * "claude" or "copilot" in a subject line is not enough, it has to be a trailer, a footer or the
 * agent's own account.
 */
export const AGENT_SIGNATURES: AgentSignature[] = [
  {
    agent: "Claude Code",
    identity: /\bnoreply@anthropic\.com\b|^claude(?:\[bot\])?\s*</i,
    message: /^co-authored-by:[^\n]*@anthropic\.com>?\s*$|generated with \[?claude code\]?/im,
  },
  {
    agent: "Codex",
    identity: /chatgpt-codex-connector|^codex(?:\[bot\])?\s*</i,
    message: /^co-authored-by:\s*(?:openai\s+)?codex\b[^\n]*$|generated (?:with|by) (?:openai )?codex\b/im,
  },
  {
    agent: "GitHub Copilot",
    identity: /copilot-swe-agent|^copilot\s*<|\+copilot@users\.noreply\.github\.com/i,
    message: /^co-authored-by:\s*copilot\b[^\n]*$|^co-authored-by:[^\n]*\+copilot@users\.noreply\.github\.com/im,
  },
  {
    agent: "Cursor",
    identity: /cursoragent@cursor\.com|^cursor agent\s*</i,
    message: /^co-authored-by:\s*cursor(?: agent)?\b[^\n]*$|cursoragent@cursor\.com/im,
  },
  {
    agent: "Gemini / Jules",
    identity: /google-labs-jules|gemini-code-assist|^jules\s*</i,
    message: /^co-authored-by:\s*(?:gemini|jules)\b[^\n]*$|generated (?:with|by) gemini(?: cli)?\b/im,
  },
  { agent: "Devin", identity: /devin-ai-integration|^devin(?:\[bot\])?\s*</i, message: /^co-authored-by:\s*devin\b/im },
  { agent: "Aider", identity: /\(aider\)/i, message: /^aider:\s|^co-authored-by:\s*aider\b/im },
  { agent: "Amp", identity: /@ampcode\.com/i, message: /^co-authored-by:\s*amp\b[^\n]*$|ampcode\.com\/threads/im },
  {
    agent: "OpenHands",
    identity: /openhands|all-hands-ai/i,
    message: /^co-authored-by:\s*openhands\b/im,
  },
  { agent: "Factory", identity: /factory-droid/i, message: /^co-authored-by:\s*factory(?:-droid)?\b/im },
  { agent: "Windsurf", message: /^co-authored-by:\s*(?:windsurf|cascade)\b/im },
];

/** The AI coding agent that marked this commit, if any. */
export function detectAgent(meta: Pick<CommitMeta, "author" | "email" | "committer" | "committerEmail" | "body">) {
  const identities = [`${meta.author} <${meta.email}>`, `${meta.committer} <${meta.committerEmail}>`];
  for (const signature of AGENT_SIGNATURES) {
    if (signature.identity && identities.some((identity) => signature.identity!.test(identity))) return signature.agent;
    if (signature.message?.test(meta.body)) return signature.agent;
  }
  return undefined;
}

const FIELD = "\x1f";
const RECORD = "\x1e";

function gitText(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    // anvil-disable-next-line ANVIL-R002 -- fixed "git" binary with an argument array, no shell
    const child = spawn(gitExecutable(), args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim() || `git exited ${code}`))));
  });
}

/** Newest-first non-merge commits with author, committer and full message. */
export async function readCommits(
  root: string,
  options: { limit: number; since?: string | undefined; ref?: string | undefined }
): Promise<CommitMeta[]> {
  const args = [
    "log",
    "--no-merges",
    "--max-parents=1",
    // A root commit (or the boundary of a shallow clone) has no parent to replay against.
    "--min-parents=1",
    `--max-count=${options.limit}`,
    `--format=%H${FIELD}%an${FIELD}%ae${FIELD}%cn${FIELD}%ce${FIELD}%aI${FIELD}%s${FIELD}%B${RECORD}`,
  ];
  if (options.since) args.push(`--since=${options.since}`);
  args.push(options.ref ?? "HEAD");
  const out = await gitText(root, args);
  return out
    .split(RECORD)
    .map((record) => record.replace(/^\n/, ""))
    .filter((record) => record.includes(FIELD))
    .map((record) => {
      const [commit, author, email, committer, committerEmail, date, subject, body] = record.split(FIELD);
      return {
        commit: commit!.trim(),
        author: author ?? "",
        email: email ?? "",
        committer: committer ?? "",
        committerEmail: committerEmail ?? "",
        date: date ?? "",
        subject: subject ?? "",
        body: body ?? "",
      };
    });
}

export interface AuditedCommit {
  commit: string;
  date: string;
  author: string;
  subject: string;
  /** AI coding agent that marked the commit, or undefined when it carries no AI mark. */
  agent?: string | undefined;
  /** True when at least one reason is a test-integrity reason (not only a CI or config edit). */
  integrity: boolean;
  reasons: HistoryStop["reasons"];
}

export interface GroupTotals {
  commits: number;
  /** Commits flagged for test-integrity reasons. */
  flagged: number;
  /** Commits whose only reasons are CI, quality-config or package-script edits. */
  configOnly: number;
}

export interface HistoryAudit {
  schemaVersion: 1;
  repo: string;
  head: string;
  /** Commits looked at (after --since / --ai-only), before replay. */
  considered: number;
  /** Commits actually replayed (some cannot be: shallow history, empty or unappliable diffs). */
  scanned: number;
  skipped: number;
  /** The commits that could not be replayed. */
  skippedCommits?: string[];
  ai: GroupTotals & { byAgent: Array<{ agent: string } & GroupTotals> };
  /** Commits with no AI mark. Some of these may still have been written with an AI tool. */
  unmarked: GroupTotals;
  /** Every commit with at least one reason, newest first. */
  findings: AuditedCommit[];
}

const emptyTotals = (): GroupTotals => ({ commits: 0, flagged: 0, configOnly: 0 });

export async function auditHistory(
  repoPath: string,
  options: {
    limit?: number | undefined;
    since?: string | undefined;
    aiOnly?: boolean | undefined;
    onProgress?: ((done: number, total: number) => void) | undefined;
  } = {}
): Promise<HistoryAudit> {
  const root = (await gitText(repoPath, ["rev-parse", "--show-toplevel"])).trim();
  const metas = await readCommits(root, { limit: options.limit ?? 200, since: options.since });
  const agents = new Map(metas.map((meta) => [meta.commit, detectAgent(meta)]));
  const chosen = options.aiOnly ? metas.filter((meta) => agents.get(meta.commit)) : metas;
  const replayed = new Set<string>();
  const report = chosen.length
    ? await replayHistory(root, {
        commits: chosen.map((meta) => meta.commit),
        onProgress: options.onProgress,
        onCommit: (commit, outcome) => {
          if (outcome === "replayed") replayed.add(commit);
        },
      })
    : undefined;
  const stops = new Map((report?.stops ?? []).map((stop) => [stop.commit, stop]));
  const ai = { ...emptyTotals(), byAgent: [] as Array<{ agent: string } & GroupTotals> };
  const byAgent = new Map<string, GroupTotals>();
  const unmarked = emptyTotals();
  const findings: AuditedCommit[] = [];
  for (const meta of chosen) {
    if (!replayed.has(meta.commit)) continue;
    const agent = agents.get(meta.commit);
    const group = agent ? ai : unmarked;
    const agentTotals = agent ? (byAgent.get(agent) ?? emptyTotals()) : undefined;
    if (agent && agentTotals) byAgent.set(agent, agentTotals);
    group.commits += 1;
    if (agentTotals) agentTotals.commits += 1;
    const stop = stops.get(meta.commit);
    if (!stop) continue;
    const integrity = stop.reasons.some((reason) => !SCOPE_KINDS.has(reason.kind));
    for (const totals of [group, agentTotals]) {
      if (!totals) continue;
      if (integrity) totals.flagged += 1;
      else totals.configOnly += 1;
    }
    findings.push({
      commit: meta.commit,
      date: meta.date,
      author: meta.author,
      subject: meta.subject.slice(0, 120),
      agent,
      integrity,
      reasons: stop.reasons,
    });
  }
  ai.byAgent = [...byAgent.entries()]
    .map(([agent, totals]) => ({ agent, ...totals }))
    .sort((a, b) => b.commits - a.commits || a.agent.localeCompare(b.agent));
  return {
    schemaVersion: 1,
    repo: path.basename(root),
    head: report?.head ?? (await gitText(root, ["rev-parse", "HEAD"])).trim(),
    considered: chosen.length,
    scanned: replayed.size,
    skipped: chosen.length - replayed.size,
    skippedCommits: chosen.filter((meta) => !replayed.has(meta.commit)).map((meta) => meta.commit),
    ai,
    unmarked,
    findings,
  };
}

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 1000) / 10}%` : "0%");

function findingLines(finding: AuditedCommit, includeConfig: boolean): string[] {
  const reasons = finding.reasons.filter((reason) => includeConfig || !SCOPE_KINDS.has(reason.kind));
  const who = finding.agent ?? finding.author;
  const lines = [`    ${finding.commit.slice(0, 8)}  ${finding.date.slice(0, 10)}  ${who}  "${finding.subject}"`];
  for (const reason of reasons.slice(0, 4))
    lines.push(`      ${reason.kind.padEnd(18)} ${reason.file}: ${reason.detail}`);
  if (reasons.length > 4) lines.push(`      … ${reasons.length - 4} more`);
  return lines;
}

export function formatHistoryAudit(audit: HistoryAudit, options: { verbose?: boolean; all?: boolean } = {}): string {
  const lines = [
    `ANVIL history · ${audit.repo} @ ${audit.head.slice(0, 8)}`,
    "",
    `  Commits scanned           ${audit.scanned}${
      audit.skipped
        ? ` (${audit.skipped} without a replayable change: ${(audit.skippedCommits ?? [])
            .slice(0, 4)
            .map((c) => c.slice(0, 8))
            .join(", ")}${audit.skipped > 4 ? ", …" : ""})`
        : ""
    }`,
  ];
  const agentList = audit.ai.byAgent.map((entry) => `${entry.agent} ${entry.commits}`).join(", ");
  lines.push(
    `  AI-marked commits         ${audit.ai.commits}${agentList ? `  (${agentList})` : ""}`,
    `    weakened or skipped tests   ${audit.ai.flagged} (${pct(audit.ai.flagged, audit.ai.commits)})`,
    `  Commits with no AI mark   ${audit.unmarked.commits}`,
    `    weakened or skipped tests   ${audit.unmarked.flagged} (${pct(audit.unmarked.flagged, audit.unmarked.commits)})`,
    ""
  );
  const shown = audit.findings.filter((finding) => options.all || finding.integrity);
  const aiFindings = shown.filter((finding) => finding.agent);
  const otherFindings = shown.filter((finding) => !finding.agent);
  if (aiFindings.length) {
    lines.push(`  AI-marked commits to look at (${aiFindings.length})`);
    for (const finding of aiFindings) lines.push(...findingLines(finding, Boolean(options.all)));
    lines.push("");
  }
  if (otherFindings.length) {
    if (options.verbose) {
      lines.push(`  Other commits to look at (${otherFindings.length})`);
      for (const finding of otherFindings) lines.push(...findingLines(finding, Boolean(options.all)));
    } else {
      lines.push(`  Other commits to look at: ${otherFindings.length} (add --verbose to list them)`);
    }
    lines.push("");
  }
  if (!shown.length) lines.push("  No commit weakened or skipped tests.", "");
  lines.push(
    "  A flag means the commit changed tests in a way that needs a second look (a new skip, fewer or",
    "  weaker assertions, a suppression…). Many are intentional; read the diff before judging" +
      (shown.length ? `:` : "."),
    ...(shown.length ? [`    git show ${shown[0]!.commit.slice(0, 8)}`] : []),
    '  "No AI mark" is not "human": AI-written code is often committed without a trailer.'
  );
  return lines.join("\n");
}

/** Text for a Markdown table cell: backslashes first, then pipes, so neither can break the table. */
export function markdownCell(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function historyAuditMarkdown(audit: HistoryAudit): string {
  const lines = [
    `## ANVIL history · ${audit.repo} @ \`${audit.head.slice(0, 8)}\``,
    "",
    "| | Commits | Weakened or skipped tests |",
    "| --- | --- | --- |",
    `| AI-marked | ${audit.ai.commits} | ${audit.ai.flagged} (${pct(audit.ai.flagged, audit.ai.commits)}) |`,
    ...audit.ai.byAgent.map(
      (entry) => `| ↳ ${entry.agent} | ${entry.commits} | ${entry.flagged} (${pct(entry.flagged, entry.commits)}) |`
    ),
    `| No AI mark | ${audit.unmarked.commits} | ${audit.unmarked.flagged} (${pct(audit.unmarked.flagged, audit.unmarked.commits)}) |`,
    "",
  ];
  const flagged = audit.findings.filter((finding) => finding.integrity);
  if (flagged.length) {
    lines.push("| Commit | Date | By | Reasons |", "| --- | --- | --- | --- |");
    for (const finding of flagged) {
      const reasons = finding.reasons
        .filter((reason) => !SCOPE_KINDS.has(reason.kind))
        .map((reason) => `\`${reason.kind}\` ${reason.file}`)
        .join("<br>");
      lines.push(
        `| \`${finding.commit.slice(0, 8)}\` | ${finding.date.slice(0, 10)} | ${markdownCell(finding.agent ?? "no AI mark")} | ${markdownCell(reasons)} |`
      );
    }
  } else {
    lines.push("No commit weakened or skipped tests.");
  }
  return lines.join("\n");
}
