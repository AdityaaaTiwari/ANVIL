import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadHarnessCatalog, type HarnessCatalog, type InstallProfile } from "../core/harness-catalog.js";
import {
  buildInstallPlan,
  extractManagedBlock,
  HARNESS_TARGETS,
  INSTALL_STATE_PATH,
  parseProfile,
  parseTargets,
  sha256,
  STATE_SCHEMA_VERSION,
  withBlock,
  type HarnessTarget,
  type InstallState,
} from "../core/harness-installer.js";
import { formatShieldMarkdown, runShield, type ShieldFinding, type ShieldReport } from "../core/anvil-shield.js";
import { verificationSummary, type LeadReceipt, type ProofVerification } from "../core/lead-receipt.js";
import { GitHubApiError, type GitHubClient, type TreeEntry } from "./github-client.js";
import { assessPullRequestRisk, formatRiskMarkdown } from "./pr-risk.js";
import { analyzeRepository, MANIFEST_FILES, renderProjectSkill, type RepoProfile } from "./repo-analysis.js";

/**
 * ANVIL GitHub App event handlers. Transport-agnostic: the Vercel webhook
 * verifies signatures and passes parsed payloads plus an installation client.
 */

export interface AppContext {
  client: GitHubClient;
  anvilVersion?: string;
  catalogRoot?: string;
  now?: () => Date;
}

function resolveAppVersion(context: Pick<AppContext, "anvilVersion">): string {
  return context.anvilVersion ?? "0.0.0";
}

export interface VerificationSummary {
  shieldScore: number;
  shieldGrade: string;
  riskScore?: number;
  riskLevel?: string;
  conclusion?: "success" | "neutral" | "failure";
  prNumber?: number;
  headSha?: string;
  commentUrl?: string;
}

export interface HandlerResult {
  handled: boolean;
  action: string;
  detail?: string;
  url?: string;
  verification?: VerificationSummary;
}

const COMMANDS = ["help", "analyze", "setup", "repair", "audit", "doctor", "risk"] as const;
type AnvilCommand = (typeof COMMANDS)[number];

export interface ParsedCommand {
  command: AnvilCommand;
  options: Map<string, string>;
  flags: Set<string>;
}

export function parseAnvilCommand(body: string): ParsedCommand | undefined {
  const line =
    body
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find((item) => item.length > 0) ?? "";
  const match = line.match(/^\/anvil\s+([a-z-]+)((?:\s+\S+)*)\s*$/i);
  if (!match) return undefined;
  const command = (match[1] ?? "").toLowerCase();
  if (!COMMANDS.includes(command as AnvilCommand))
    return { command: "help", options: new Map(), flags: new Set(["unknown"]) };
  const tokens = (match[2] ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 10);
  const options = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? "";
    const value = tokens[index + 1];
    if (/^--(?:targets?|profile)$/.test(token) && value && !value.startsWith("--")) {
      options.set(token.replace(/^--/, "").replace(/s$/, ""), value);
      index += 1;
    } else if (/^--[a-z-]+$/.test(token)) flags.add(token.slice(2));
  }
  return { command: command as AnvilCommand, options, flags };
}

export function gitBlobSha(content: string): string {
  const buffer = Buffer.from(content, "utf8");
  return createHash("sha1").update(`blob ${buffer.length}\0`).update(buffer).digest("hex");
}

// ---------------------------------------------------------------------------
// Remote Shield: fetch only agent-configuration files into a temporary folder
// ---------------------------------------------------------------------------

const SHIELD_PATH =
  /^(?:AGENTS\.md|CLAUDE\.md|CLAUDE\.local\.md|GEMINI\.md|\.cursorrules|\.windsurfrules|\.clinerules|\.rules|\.mcp\.json|mcp\.json|opencode\.json|\.github\/copilot-instructions\.md|\.claude\/settings(?:\.local)?\.json|\.cursor\/mcp\.json|\.cursor\/hooks\.json|\.codex\/hooks\.json|\.vscode\/(?:mcp|settings)\.json|\.gemini\/settings\.json|\.codex\/config\.toml|\.zed\/settings\.json|\.kiro\/settings\/mcp\.json|\.roo\/mcp\.json|\.windsurf\/mcp\.json|\.anvil\/(?:permissions|policy)\.json)$|^(?:\.claude\/(?:agents|commands|skills|hooks|rules)|\.cursor\/(?:rules|commands)|\.opencode|\.gemini\/commands|\.agents\/skills|\.anvil\/(?:skills|hooks|harness)|\.github\/(?:workflows|instructions|prompts|agents)|\.windsurf\/(?:rules|workflows)|\.kiro\/steering|\.clinerules|\.roo\/rules)\/.+\.(?:md|mdc|json|ya?ml|toml|sh|js|mjs|cjs|ts|py)$/;
const MAX_REMOTE_FILES = 200;

/** Highest-risk surfaces first; ANVIL-generated catalog copies last. */
function shieldPriority(file: string): number {
  if (
    !file.includes("/") ||
    /settings(?:\.local)?\.json$|mcp\.json$|config\.toml$|permissions\.json$|policy\.json$/.test(file)
  )
    return 0;
  if (file.startsWith(".github/workflows/") || /\/hooks\//.test(file)) return 1;
  if (
    /(?:^|\/)anvil-[\w.-]+(?:\/SKILL)?\.(?:md|mdc|toml)$|^\.anvil\/harness\/|^\.(?:claude\/(?:commands|rules)|gemini\/commands)\/anvil\//.test(
      file
    )
  )
    return 3;
  return 2;
}

export function selectShieldPaths(entries: readonly TreeEntry[]): string[] {
  return entries
    .filter((entry) => entry.type === "blob" && (entry.size ?? 0) <= 256 * 1024 && SHIELD_PATH.test(entry.path))
    .map((entry) => entry.path)
    .sort((a, b) => shieldPriority(a) - shieldPriority(b) || a.localeCompare(b))
    .slice(0, MAX_REMOTE_FILES)
    .sort();
}

async function withRemoteFiles<T>(
  client: GitHubClient,
  owner: string,
  repo: string,
  ref: string,
  paths: string[],
  action: (root: string) => Promise<T>
): Promise<T> {
  const root = await mkdtemp(path.join(os.tmpdir(), "anvil-remote-"));
  try {
    const contents = await Promise.all(
      paths.map(async (file) => [file, await client.getFileText(owner, repo, file, ref)] as const)
    );
    for (const [file, content] of contents) {
      if (content === undefined) continue;
      const target = path.join(root, ...file.split("/"));
      if (!target.startsWith(root + path.sep)) continue;
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, "utf8");
    }
    return await action(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function remoteShield(
  client: GitHubClient,
  owner: string,
  repo: string,
  ref: string,
  entries?: TreeEntry[]
): Promise<ShieldReport> {
  const tree = entries ?? (await client.getTree(owner, repo, ref)).entries;
  return withRemoteFiles(client, owner, repo, ref, selectShieldPaths(tree), (root) => runShield(root));
}

// ---------------------------------------------------------------------------
// Repository analysis and setup pull request
// ---------------------------------------------------------------------------

const LANGUAGE_RULES: Record<string, string> = {
  TypeScript: "typescript",
  JavaScript: "typescript",
  Python: "python",
  Go: "golang",
  Rust: "rust",
  Java: "java",
  Kotlin: "java",
  "C#": "csharp",
  PHP: "php",
  Ruby: "ruby",
  Swift: "swift",
};

export function ruleLanguages(profile: RepoProfile): string[] {
  const languages = profile.languages
    .filter((item) => item.files >= 2)
    .map((item) => LANGUAGE_RULES[item.language])
    .filter((v): v is string => Boolean(v));
  if (profile.frameworks.some((name) => name === "React" || name === "Next.js")) languages.push("react");
  return [...new Set(languages)].sort();
}

export interface SetupPlan {
  profile: RepoProfile;
  files: Array<{ path: string; content: string }>;
  created: string[];
  updated: string[];
  skipped: string[];
  targets: HarnessTarget[];
  installProfile: InstallProfile;
}

async function readRepository(client: GitHubClient, owner: string, repo: string, ref: string) {
  const [{ entries, truncated }, commits] = await Promise.all([
    client.getTree(owner, repo, ref),
    client.listCommits(owner, repo, ref, 100).catch(() => []),
  ]);
  const present = new Set(entries.filter((entry) => entry.type === "blob").map((entry) => entry.path));
  const manifestPairs = await Promise.all(
    MANIFEST_FILES.filter((file) => present.has(file)).map(
      async (file) => [file, await client.getFileText(owner, repo, file, ref)] as const
    )
  );
  const manifests = Object.fromEntries(
    manifestPairs.filter((pair): pair is readonly [string, string] => typeof pair[1] === "string")
  );
  return { entries, truncated, commits, manifests };
}

export async function planRepositorySetup(
  context: AppContext,
  owner: string,
  repo: string,
  ref: string,
  requested: { targets?: HarnessTarget[]; profile?: InstallProfile },
  prefetched?: Awaited<ReturnType<typeof readRepository>>
): Promise<SetupPlan> {
  const { client } = context;
  const data = prefetched ?? (await readRepository(client, owner, repo, ref));
  const blobs = new Map(data.entries.filter((entry) => entry.type === "blob").map((entry) => [entry.path, entry.sha]));
  // Exclude ANVIL's own generated files so re-analysis after merging is stable.
  const ownFiles =
    /^\.anvil\/|(?:^|\/)anvil-[\w.-]+(?:\/SKILL)?\.(?:md|mdc|toml)$|(?:^|\/)anvil-project\/SKILL\.md$|^\.(?:claude\/(?:commands|rules)|gemini\/commands)\/anvil\//;
  const profile = analyzeRepository({
    name: `${owner}/${repo}`,
    files: [...blobs.keys()].filter((file) => !ownFiles.test(file)),
    manifests: data.manifests,
    commits: data.commits.map((commit) => commit.message),
  });

  let previous: InstallState | undefined;
  const statePath = blobs.has(INSTALL_STATE_PATH) ? INSTALL_STATE_PATH : undefined;
  if (statePath) {
    try {
      previous = JSON.parse((await client.getFileText(owner, repo, statePath, ref)) ?? "") as InstallState;
    } catch {
      previous = undefined;
    }
  }
  const targets =
    requested.targets ??
    (previous?.targets?.length
      ? previous.targets.filter((t) => HARNESS_TARGETS.includes(t))
      : (["claude", "cursor", "codex"] as HarnessTarget[]));
  const installProfile = requested.profile ?? previous?.profile ?? "standard";
  const catalog: HarnessCatalog = await loadHarnessCatalog(...(context.catalogRoot ? [context.catalogRoot] : []));
  const appVersion = resolveAppVersion(context);
  const plan = await buildInstallPlan({
    projectPath: os.tmpdir(),
    anvilVersion: appVersion,
    catalog,
    targets,
    profile: installProfile,
    languages: ruleLanguages(profile),
  });

  const previousHashes = new Map((previous?.files ?? []).map((file) => [file.path, file.sha256]));
  const files: Array<{ path: string; content: string }> = [];
  const created: string[] = [];
  const updated: string[] = [];
  const skipped: string[] = [];
  const stateFiles: InstallState["files"] = [];
  for (const file of plan.files) {
    const existing = blobs.get(file.path);
    const record = {
      path: file.path,
      sha256: sha256(file.content),
      targets: file.targets,
      ...(file.item ? { item: file.item } : {}),
    };
    if (!existing) {
      files.push({ path: file.path, content: file.content });
      created.push(file.path);
      stateFiles.push(record);
      continue;
    }
    if (existing === gitBlobSha(file.content)) {
      stateFiles.push(record);
      continue;
    }
    if (previousHashes.has(file.path)) {
      // ANVIL-managed file. Only replace it when it still matches what ANVIL wrote.
      const current = await client.getFileText(owner, repo, file.path, ref);
      if (current !== undefined && sha256(current) === previousHashes.get(file.path)) {
        files.push({ path: file.path, content: file.content });
        updated.push(file.path);
        stateFiles.push(record);
        continue;
      }
    }
    skipped.push(file.path);
  }
  const stateBlocks: InstallState["blocks"] = [];
  for (const block of plan.blocks) {
    const current = blobs.has(block.path) ? await client.getFileText(owner, repo, block.path, ref) : undefined;
    let existingBlock: string | undefined;
    try {
      existingBlock = current === undefined ? undefined : extractManagedBlock(current)?.block;
    } catch {
      skipped.push(block.path);
      continue;
    }
    stateBlocks.push({
      path: block.path,
      sha256: sha256(block.content),
      targets: block.targets,
      createdFile: current === undefined,
    });
    if (existingBlock === block.content) continue;
    files.push({ path: block.path, content: withBlock(current, block.content) });
    (current === undefined ? created : updated).push(block.path);
  }
  const skill = renderProjectSkill(profile);
  const skillPaths = [
    targets.includes("claude") ? ".claude/skills/anvil-project/SKILL.md" : undefined,
    targets.some((t) => t === "codex" || t === "opencode" || t === "gemini")
      ? ".agents/skills/anvil-project/SKILL.md"
      : undefined,
  ].filter((v): v is string => Boolean(v));
  for (const skillPath of skillPaths) {
    if (blobs.get(skillPath) === gitBlobSha(skill)) continue;
    files.push({ path: skillPath, content: skill });
    (blobs.has(skillPath) ? updated : created).push(skillPath);
  }
  if (files.length) {
    const state: InstallState = {
      schemaVersion: STATE_SCHEMA_VERSION,
      anvilVersion: appVersion,
      installedAt: (context.now ?? (() => new Date()))().toISOString(),
      profile: installProfile,
      targets,
      languages: plan.languages,
      files: stateFiles.sort((a, b) => a.path.localeCompare(b.path)),
      blocks: stateBlocks,
    };
    files.push({ path: INSTALL_STATE_PATH, content: `${JSON.stringify(state, null, 2)}\n` });
  }
  return { profile, files, created, updated, skipped, targets, installProfile };
}

function setupPullRequestBody(setup: SetupPlan, shield: ShieldReport): string {
  const p = setup.profile;
  return [
    "## ANVIL setup for this repository",
    "",
    "ANVIL analyzed the repository's files, manifests and recent commits and generated agent configuration for " +
      setup.targets.map((t) => `**${t}**`).join(", ") +
      ` (profile \`${setup.installProfile}\`).`,
    "",
    "### What ANVIL learned",
    "",
    `- Languages: ${
      p.languages
        .slice(0, 5)
        .map((l) => `${l.language} (${l.files})`)
        .join(", ") || "not detected"
    }`,
    `- Frameworks: ${p.frameworks.join(", ") || "none detected"}`,
    `- Package manager: ${p.packageManager ?? "unknown"} · Tests: ${p.testFramework ?? "not detected"}`,
    `- Verify commands: ${p.verifyCommands.map((c) => `\`${c}\``).join(", ") || "none detected"}`,
    `- Commit style: ${p.commitConvention.sampled ? `${p.commitConvention.conventional}% conventional (last ${p.commitConvention.sampled})` : "no history"}`,
    "",
    "### Files",
    "",
    `- ${setup.created.length} new, ${setup.updated.length} updated${setup.skipped.length ? `, ${setup.skipped.length} kept because they were edited by you` : ""}`,
    "- `anvil-project` skill: repository-specific conventions and verify commands (edit freely)",
    "- `.anvil/install-state.json`: lets `anvil doctor` / `anvil repair` and `/anvil doctor` track these files",
    "",
    formatShieldMarkdown(shield),
    "",
    "---",
    "Review the diff, then merge. Comment `/anvil repair` later to pull catalog updates without overwriting your edits.",
  ].join("\n");
}

export interface SetupOutcome {
  base: string;
  setup: SetupPlan;
  shield: ShieldReport;
  pull?: { html_url: string; number: number };
}

/** Analyze the default branch and open (or update) an ANVIL setup/repair pull request. */
export async function runRemoteSetup(
  context: AppContext,
  owner: string,
  repo: string,
  mode: "analyze" | "repair",
  requested: { targets?: HarnessTarget[]; profile?: InstallProfile } = {}
): Promise<SetupOutcome> {
  const { client } = context;
  const appVersion = resolveAppVersion(context);
  const repository = await client.getRepository(owner, repo);
  const base = repository.default_branch;
  const data = await readRepository(client, owner, repo, base);
  const setup = await planRepositorySetup(context, owner, repo, base, requested, data);
  const shield = await remoteShield(client, owner, repo, base, data.entries);
  if (!setup.files.length) return { base, setup, shield };
  const pull = await client.openPullRequestWithFiles({
    owner,
    repo,
    baseBranch: base,
    branch: mode === "repair" ? "anvil/repair" : "anvil/setup",
    title:
      mode === "repair"
        ? "chore(anvil): refresh ANVIL agent configuration"
        : "chore(anvil): add ANVIL agents, skills, rules and project guide",
    message: `chore(anvil): ${mode === "repair" ? "refresh" : "add"} ANVIL harness files\n\nGenerated by the ANVIL GitHub App (ANVIL ${appVersion}).`,
    body: setupPullRequestBody(setup, shield),
    files: setup.files,
  });
  return { base, setup, shield, pull };
}

export interface RemoteDoctor {
  installed: boolean;
  healthy: boolean;
  state?: Pick<InstallState, "anvilVersion" | "profile" | "targets" | "installedAt"> & {
    languages?: string[];
    hooks?: boolean;
    hookTargets?: string[];
  };
  missing: string[];
  outdated: string[];
  added: string[];
}

export async function computeRemoteDoctor(
  context: AppContext,
  owner: string,
  repo: string,
  prefetched?: { ref: string; entries: TreeEntry[] }
): Promise<RemoteDoctor> {
  const { client } = context;
  const appVersion = resolveAppVersion(context);
  const ref = prefetched?.ref ?? (await client.getRepository(owner, repo)).default_branch;
  const entries = prefetched?.entries ?? (await client.getTree(owner, repo, ref)).entries;
  const blobs = new Map(entries.filter((entry) => entry.type === "blob").map((entry) => [entry.path, entry.sha]));
  const statePath = blobs.has(INSTALL_STATE_PATH) ? INSTALL_STATE_PATH : undefined;
  const rawState = statePath ? await client.getFileText(owner, repo, statePath, ref) : undefined;
  if (!rawState) return { installed: false, healthy: false, missing: [], outdated: [], added: [] };
  const state = JSON.parse(rawState) as InstallState;
  const catalog = await loadHarnessCatalog(...(context.catalogRoot ? [context.catalogRoot] : []));
  const plan = await buildInstallPlan({
    projectPath: os.tmpdir(),
    anvilVersion: appVersion,
    catalog,
    profile: state.profile,
    targets: state.targets,
    languages: state.languages,
  });
  const missing = state.files.filter((file) => !blobs.has(file.path)).map((file) => file.path);
  const outdated = plan.files
    .filter((file) => blobs.has(file.path) && blobs.get(file.path) !== gitBlobSha(file.content))
    .map((file) => file.path);
  const added = plan.files
    .filter((file) => !blobs.has(file.path) && !state.files.some((entry) => entry.path === file.path))
    .map((file) => file.path);
  const installedVersion = state.anvilVersion;
  return {
    installed: true,
    healthy: !missing.length && !outdated.length && !added.length,
    state: {
      ...(installedVersion ? { anvilVersion: installedVersion } : {}),
      profile: state.profile,
      targets: state.targets,
      installedAt: state.installedAt,
      ...(Array.isArray(state.languages) ? { languages: state.languages } : {}),
      hooks: Boolean(state.settings) || Boolean(state.nativeHooks?.length),
      hookTargets: [
        ...(state.settings ? ["claude"] : []),
        ...(Array.isArray(state.nativeHooks) ? state.nativeHooks.map((entry) => String(entry.target)) : []),
      ],
    },
    missing,
    outdated,
    added,
  };
}

export function formatRemoteDoctor(doctor: RemoteDoctor, anvilVersion: string): string {
  if (!doctor.installed || !doctor.state)
    return "ANVIL is not installed on the default branch yet. Comment `/anvil analyze` to open a setup pull request.";
  const list = (title: string, items: string[]) =>
    items.length
      ? [
          `**${title} (${items.length})**`,
          ...items.slice(0, 15).map((item) => `- \`${item}\``),
          ...(items.length > 15 ? [`- …${items.length - 15} more`] : []),
          "",
        ]
      : [];
  const installedVersion = doctor.state.anvilVersion ?? "unknown";
  return [
    `### ANVIL doctor: ${doctor.healthy ? "✅ healthy" : "⚠️ needs attention"}`,
    "",
    `Installed by ANVIL ${installedVersion} · current ${anvilVersion} · profile \`${doctor.state.profile}\` · targets ${doctor.state.targets.join(", ")}`,
    "",
    ...list("Missing", doctor.missing),
    ...list("Different from the current catalog (edited by you, or an update is available)", doctor.outdated),
    ...list("New catalog items", doctor.added),
    doctor.healthy
      ? "Everything matches the current catalog."
      : "Comment `/anvil repair` to restore missing files and apply updates. Files you edited are kept.",
  ].join("\n");
}

export { readRepository, remoteShield };

// ---------------------------------------------------------------------------
// Event handlers
// ---------------------------------------------------------------------------

const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

interface CommentPayload {
  action?: string;
  comment?: { body?: string; user?: { login?: string; type?: string }; author_association?: string };
  issue?: { number?: number; pull_request?: unknown };
  repository?: { name?: string; owner?: { login?: string }; default_branch?: string };
  sender?: { type?: string; login?: string };
}

const HELP = [
  "**ANVIL commands** (comment on any issue or pull request):",
  "",
  "| Command | What it does |",
  "|---|---|",
  "| `/anvil analyze [--targets claude,cursor,codex,opencode,gemini] [--profile minimal\\|standard\\|full]` | Learn this repo and open a PR with ANVIL agents, skills, commands, rules and a repo-specific skill |",
  "| `/anvil repair` | Refresh ANVIL files from the latest catalog, keeping your edits |",
  "| `/anvil audit` | ANVIL Shield security review of agent settings, hooks, MCP servers, instructions and workflows |",
  "| `/anvil doctor` | Check installed ANVIL files for missing or outdated entries |",
  "| `/anvil risk` | (on a PR) explainable change-risk score and suggested reviewers |",
].join("\n");

export async function handleIssueComment(context: AppContext, payload: CommentPayload): Promise<HandlerResult> {
  if (payload.action !== "created") return { handled: false, action: "ignored", detail: "not a new comment" };
  if (payload.sender?.type === "Bot" || payload.comment?.user?.type === "Bot")
    return { handled: false, action: "ignored", detail: "bot comment" };
  const parsed = parseAnvilCommand(payload.comment?.body ?? "");
  if (!parsed) return { handled: false, action: "ignored", detail: "no /anvil command" };
  const owner = payload.repository?.owner?.login;
  const repo = payload.repository?.name;
  const issue = payload.issue?.number;
  if (!owner || !repo || !issue) return { handled: false, action: "ignored", detail: "incomplete payload" };
  const { client } = context;
  const appVersion = resolveAppVersion(context);

  const login = payload.comment?.user?.login ?? payload.sender?.login ?? "";
  let trusted = TRUSTED_ASSOCIATIONS.has(payload.comment?.author_association ?? "");
  if (!trusted && login) {
    try {
      trusted = ["admin", "maintain", "write"].includes(await client.getCollaboratorPermission(owner, repo, login));
    } catch {
      trusted = false;
    }
  }
  if (!trusted) {
    await client.createIssueComment(
      owner,
      repo,
      issue,
      `@${login} ANVIL commands can only be run by repository collaborators with write access.`
    );
    return { handled: true, action: "rejected", detail: "insufficient permission" };
  }

  const isPull = Boolean(payload.issue?.pull_request);
  try {
    switch (parsed.command) {
      case "help": {
        await client.createIssueComment(
          owner,
          repo,
          issue,
          (parsed.flags.has("unknown") ? "Unknown ANVIL command.\n\n" : "") + HELP
        );
        return { handled: true, action: "help" };
      }
      case "audit": {
        const ref = isPull
          ? (await client.getPull(owner, repo, issue)).head.sha
          : (await client.getRepository(owner, repo)).default_branch;
        const report = await remoteShield(client, owner, repo, ref);
        await client.createIssueComment(
          owner,
          repo,
          issue,
          `${formatShieldMarkdown(report)}\n\n<sub>Scanned \`${ref.slice(0, 12)}\` · ${report.filesScanned} agent configuration files · ANVIL ${appVersion}</sub>`
        );
        return {
          handled: true,
          action: "audit",
          detail: `score ${report.score}`,
          verification: { shieldScore: report.score, shieldGrade: report.grade },
        };
      }
      case "risk": {
        if (!isPull) {
          await client.createIssueComment(owner, repo, issue, "`/anvil risk` works on pull requests.");
          return { handled: true, action: "risk", detail: "not a pull request" };
        }
        const risk = assessPullRequestRisk(await client.listPullFiles(owner, repo, issue));
        await client.createIssueComment(owner, repo, issue, formatRiskMarkdown(risk));
        return { handled: true, action: "risk", detail: `${risk.level} ${risk.score}` };
      }
      case "doctor": {
        const doctor = await computeRemoteDoctor(context, owner, repo);
        await client.createIssueComment(owner, repo, issue, formatRemoteDoctor(doctor, appVersion));
        return {
          handled: true,
          action: "doctor",
          detail: !doctor.installed ? "not installed" : doctor.healthy ? "healthy" : "needs attention",
        };
      }
      case "analyze":
      case "setup":
      case "repair": {
        const targets = parsed.options.has("target") ? parseTargets(parsed.options.get("target")) : undefined;
        const profile = parsed.options.has("profile") ? parseProfile(parsed.options.get("profile")) : undefined;
        const outcome = await runRemoteSetup(context, owner, repo, parsed.command === "repair" ? "repair" : "analyze", {
          ...(targets ? { targets } : {}),
          ...(profile ? { profile } : {}),
        });
        if (!outcome.pull) {
          await client.createIssueComment(
            owner,
            repo,
            issue,
            `ANVIL is already up to date on \`${outcome.base}\`. Nothing to change.${outcome.setup.skipped.length ? ` (${outcome.setup.skipped.length} file(s) you edited were left alone.)` : ""}`
          );
          return { handled: true, action: parsed.command, detail: "up to date" };
        }
        await client.createIssueComment(
          owner,
          repo,
          issue,
          `Opened ${outcome.pull.html_url} — ${outcome.setup.created.length} new and ${outcome.setup.updated.length} updated files for ${outcome.setup.targets.join(", ")}. Shield score for \`${outcome.base}\`: ${outcome.shield.score}/100.`
        );
        return { handled: true, action: parsed.command, url: outcome.pull.html_url };
      }
    }
  } catch (error) {
    const message =
      error instanceof GitHubApiError && (error.status === 403 || error.status === 404)
        ? "ANVIL does not have permission for this action. A repository admin should grant the ANVIL GitHub App **Contents**, **Pull requests**, **Issues** and **Checks** read & write access."
        : `ANVIL could not complete \`/anvil ${parsed.command}\`: ${error instanceof Error ? error.message.slice(0, 300) : "unknown error"}`;
    await client.createIssueComment(owner, repo, issue, message).catch(() => undefined);
    return { handled: true, action: "error", detail: message };
  }
}

interface PullPayload {
  action?: string;
  pull_request?: { number?: number; draft?: boolean; head?: { sha?: string } };
  repository?: { name?: string; owner?: { login?: string } };
}

const CHECK_ACTIONS = new Set(["opened", "synchronize", "reopened", "ready_for_review"]);

export function buildCheckRun(
  headSha: string,
  shield: ShieldReport,
  risk: ReturnType<typeof assessPullRequestRisk>,
  changed: Set<string>
): Record<string, unknown> {
  const introduced = shield.findings.filter((item) => changed.has(item.file));
  const blocking = introduced.filter((item) => item.severity === "critical" || item.severity === "high");
  const conclusion = blocking.length
    ? "failure"
    : risk.level === "critical" || risk.level === "high" || introduced.length
      ? "neutral"
      : "success";
  const ordered: ShieldFinding[] = [...introduced, ...shield.findings.filter((item) => !changed.has(item.file))];
  const annotations = ordered.slice(0, 50).map((item) => ({
    path: item.file,
    start_line: Math.max(1, item.line),
    end_line: Math.max(1, item.line),
    annotation_level:
      item.severity === "critical" || item.severity === "high"
        ? "failure"
        : item.severity === "medium"
          ? "warning"
          : "notice",
    title: `${item.ruleId}: ${item.title}`.slice(0, 255),
    message: `${item.detail} ${item.recommendation}`.slice(0, 64_000),
  }));
  const title = blocking.length
    ? `${blocking.length} high-risk agent configuration issue(s) in this PR`
    : `Risk ${risk.level} (${risk.score}/100) · Shield ${shield.score}/100`;
  return {
    name: "ANVIL",
    head_sha: headSha,
    status: "completed",
    conclusion,
    output: {
      title,
      summary: [
        formatRiskMarkdown(risk),
        "",
        formatShieldMarkdown(shield),
        "",
        introduced.length
          ? `**${introduced.length} Shield finding(s) are in files changed by this PR.**`
          : "No Shield findings in files changed by this PR.",
      ]
        .join("\n")
        .slice(0, 65_000),
      annotations,
    },
  };
}

export const PR_VERIFICATION_MARKER = "<!-- anvil-pr-verification -->";

function receiptDigest(
  headSha: string,
  shield: ShieldReport,
  risk: ReturnType<typeof assessPullRequestRisk>,
  changed: Set<string>
): string {
  const payload = `${headSha}:${shield.score}:${shield.filesScanned}:${risk.score}:${[...changed].sort().join(",")}`;
  return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

const LEAD_STATUS_TEXT: Record<LeadReceipt["tasks"][number]["status"], string> = {
  done: "✓ done",
  failing: "✗ failing",
  running: "… running",
  pending: "pending",
};

const LEAD_PROOF_TEXT: Record<ProofVerification, string> = {
  matches: "✓ matches git",
  uncommitted: "uncommitted",
  mismatch: "✗ mismatch",
  "missing-commit": "✗ missing commit",
};

const escapeCell = (text: string) =>
  text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, " ");

export const LEAD_RECEIPT_PATH = ".anvil/lead-receipt.json";

export function formatPullLeadSection(receipt: LeadReceipt, headSha?: string): string {
  const rows = receipt.tasks.map((task) => {
    const proof = task.verification ? LEAD_PROOF_TEXT[task.verification] : "–";
    return `| \`${task.id}\` ${escapeCell(task.title)} | ${LEAD_STATUS_TEXT[task.status] ?? "pending"} | ${task.attempts} | ${proof} |`;
  });
  const headNote = headSha
    ? receipt.head === headSha
      ? "Receipt generated at this commit."
      : `⚠ This receipt was generated at ${receipt.head.slice(0, 7)}, not at the PR head ${headSha.slice(0, 7)}; run \`anvil lead receipt --out .anvil/lead-receipt.json --json\` again and commit it.`
    : undefined;
  return [
    `<details><summary>ANVIL Lead (recorded): ${receipt.done}/${receipt.total} tasks done · ${verificationSummary(receipt)}</summary>`,
    "",
    "| Task | Status | Attempts | Proof |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    ...(headNote ? [headNote, ""] : []),
    "Run `anvil lead receipt --check` to verify this receipt locally.",
    "",
    "</details>",
  ].join("\n");
}

function isLeadReceipt(value: unknown): value is LeadReceipt {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<LeadReceipt>;
  return (
    r.schema === "anvil-lead-receipt/v1" &&
    typeof r.done === "number" &&
    typeof r.total === "number" &&
    typeof r.head === "string" &&
    Array.isArray(r.tasks) &&
    r.tasks.every(isLeadReceiptTask)
  );
}

/** The receipt comes from the PR author: check every field the comment renders, so a bad file is skipped, not thrown on. */
function isLeadReceiptTask(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const t = value as Record<string, unknown>;
  return (
    typeof t.id === "string" &&
    /^[\w.-]{1,80}$/.test(t.id) &&
    typeof t.title === "string" &&
    typeof t.status === "string" &&
    t.status in LEAD_STATUS_TEXT &&
    typeof t.attempts === "number" &&
    Number.isInteger(t.attempts) &&
    (t.verification === undefined || (typeof t.verification === "string" && t.verification in LEAD_PROOF_TEXT))
  );
}

async function readRemoteLeadReceipt(
  client: GitHubClient,
  owner: string,
  repo: string,
  headSha: string
): Promise<LeadReceipt | undefined> {
  try {
    const text = await client.getFileText(owner, repo, LEAD_RECEIPT_PATH, headSha);
    if (!text) return undefined;
    const parsed: unknown = JSON.parse(text);
    return isLeadReceipt(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function buildPullVerificationReceipt(
  headSha: string,
  shield: ShieldReport,
  risk: ReturnType<typeof assessPullRequestRisk>,
  changed: Set<string>,
  anvilVersion: string,
  lead?: LeadReceipt
): { conclusion: "success" | "neutral" | "failure"; markdown: string; digest: string } {
  const introduced = shield.findings.filter((item) => changed.has(item.file));
  const blocking = introduced.filter((item) => item.severity === "critical" || item.severity === "high");
  const conclusion: "success" | "neutral" | "failure" = blocking.length
    ? "failure"
    : risk.level === "critical" || risk.level === "high" || introduced.length
      ? "neutral"
      : "success";
  const deletedTests = risk.reasons.some((r) => /Deletes test files/i.test(r.reason));
  const missingTests = risk.reasons.some((r) => /without any test changes/i.test(r.reason));
  const testIntegrity = deletedTests
    ? "❌ Test files deleted in this PR"
    : missingTests
      ? "⚠️ Source modified without corresponding test changes"
      : "✅ Clean";
  const statusLine =
    conclusion === "failure"
      ? `❌ **Action Required** — ${blocking.length} high-risk agent configuration issue(s) introduced in this PR`
      : conclusion === "neutral"
        ? `⚠️ **Review Recommended** — Risk \`${risk.level}\` (${risk.score}/100) · Shield ${shield.score}/100 (${shield.grade})`
        : `✅ **ANVIL Verified** — Risk \`${risk.level}\` (${risk.score}/100) · Shield ${shield.score}/100 (${shield.grade})`;
  const digest = receiptDigest(headSha, shield, risk, changed);
  const leadSection = lead ? ["", formatPullLeadSection(lead, headSha)] : [];
  const markdown = [
    PR_VERIFICATION_MARKER,
    "## 🛡️ ANVIL Pull Request Verification",
    "",
    statusLine,
    "",
    `| Signal | Result |`,
    `|---|---|`,
    `| **Shield Score** | **${shield.score}/100** (Grade ${shield.grade}) · ${shield.filesScanned} config files |`,
    `| **Change Risk** | **${risk.score}/100** (${risk.level}) |`,
    `| **Test Integrity** | ${testIntegrity} |`,
    `| **Receipt Digest** | \`sha256:${digest}\` · \`${headSha.slice(0, 10)}\` |`,
    "",
    formatRiskMarkdown(risk),
    "",
    formatShieldMarkdown(shield),
    "",
    introduced.length
      ? `> **${introduced.length} Shield finding(s)** occur in files changed by this PR.`
      : "> No Shield findings introduced in files changed by this PR.",
    ...leadSection,
    "",
    `<sub>Evaluated deterministically by ANVIL ${anvilVersion} · Run \`/anvil risk\`, \`/anvil audit\`, or \`/anvil repair\` in a comment.</sub>`,
  ]
    .join("\n")
    .slice(0, 64_000);
  return { conclusion, markdown, digest };
}

async function upsertPullComment(
  client: GitHubClient,
  owner: string,
  repo: string,
  pullNumber: number,
  body: string
): Promise<string | undefined> {
  try {
    if (typeof client.listIssueComments === "function" && typeof client.updateIssueComment === "function") {
      const comments = await client.listIssueComments(owner, repo, pullNumber, 30);
      const existing = comments.find(
        (item) => typeof item.body === "string" && item.body.includes(PR_VERIFICATION_MARKER)
      );
      if (existing) {
        const updated = await client.updateIssueComment(owner, repo, existing.id, body);
        return updated.html_url;
      }
    }
    if (typeof client.createIssueComment === "function") {
      const created = await client.createIssueComment(owner, repo, pullNumber, body);
      return created.html_url;
    }
    return undefined;
  } catch (error) {
    if (error instanceof GitHubApiError && (error.status === 403 || error.status === 404)) return undefined;
    throw error;
  }
}

export async function handlePullRequest(context: AppContext, payload: PullPayload): Promise<HandlerResult> {
  if (!CHECK_ACTIONS.has(payload.action ?? ""))
    return { handled: false, action: "ignored", detail: `pull_request.${payload.action}` };
  const owner = payload.repository?.owner?.login;
  const repo = payload.repository?.name;
  const number = payload.pull_request?.number;
  const headSha = payload.pull_request?.head?.sha;
  if (!owner || !repo || !number || !headSha)
    return { handled: false, action: "ignored", detail: "incomplete payload" };
  const { client } = context;
  const appVersion = resolveAppVersion(context);
  const files = await client.listPullFiles(owner, repo, number);
  const changed = new Set(files.map((file) => file.filename));
  const risk = assessPullRequestRisk(files);
  const shield = await remoteShield(client, owner, repo, headSha);
  const check = buildCheckRun(headSha, shield, risk, changed);
  const lead = await readRemoteLeadReceipt(client, owner, repo, headSha);
  const receipt = buildPullVerificationReceipt(headSha, shield, risk, changed, appVersion, lead);
  const commentUrl = await upsertPullComment(client, owner, repo, number, receipt.markdown);

  let checkUrl: string | undefined;
  let checkSucceeded = false;
  try {
    const created = await client.createCheckRun(owner, repo, check);
    checkUrl = created.html_url;
    checkSucceeded = true;
  } catch (error) {
    if (!(error instanceof GitHubApiError && (error.status === 403 || error.status === 404)) || !commentUrl) {
      throw error;
    }
  }

  const resolvedUrl = checkUrl ?? commentUrl;
  return {
    handled: true,
    action: checkSucceeded ? "check-run" : "pr-comment",
    detail: receipt.conclusion,
    ...(resolvedUrl ? { url: resolvedUrl } : {}),
    verification: {
      shieldScore: shield.score,
      shieldGrade: shield.grade,
      riskScore: risk.score,
      riskLevel: risk.level,
      conclusion: receipt.conclusion,
      prNumber: number,
      headSha,
      ...(commentUrl ? { commentUrl } : {}),
    },
  };
}

export async function handleGitHubEvent(context: AppContext, event: string, payload: unknown): Promise<HandlerResult> {
  if (event === "issue_comment") return handleIssueComment(context, payload as CommentPayload);
  if (event === "pull_request") return handlePullRequest(context, payload as PullPayload);
  return { handled: false, action: "ignored", detail: event };
}
