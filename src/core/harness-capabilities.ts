/**
 * Versioned capability manifest for supported agent harnesses.
 *
 * These declarations describe ANVIL's current renderer and hook integration,
 * not every feature the upstream harness may support. "shared" means ANVIL
 * installs common Markdown/instructions rather than a native harness feature.
 */

import type { HarnessTarget } from "./harness-installer.js";

export const HARNESS_CAPABILITY_SCHEMA_VERSION = 1 as const;

export type CapabilitySupport = "native" | "shared" | "unsupported";

export interface HarnessCapability {
  target: HarnessTarget;
  displayName: string;
  schemaVersion: typeof HARNESS_CAPABILITY_SCHEMA_VERSION;
  capabilities: {
    agents: CapabilitySupport;
    skills: CapabilitySupport;
    commands: CapabilitySupport;
    rules: CapabilitySupport;
    hooks: CapabilitySupport;
  };
  notes: string[];
}

export const HARNESS_CAPABILITIES: readonly HarnessCapability[] = [
  {
    target: "claude",
    displayName: "Claude Code",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "native", skills: "native", commands: "native", rules: "native", hooks: "native" },
    notes: ["ANVIL can merge its runtime hooks into Claude Code settings when --hooks is enabled."],
  },
  {
    target: "cursor",
    displayName: "Cursor",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "shared", commands: "native", rules: "native", hooks: "native" },
    notes: [
      "Agents and skills are rendered as Cursor rules; they are not installed as native subagents or skill packages.",
      "With --hooks, ANVIL writes .cursor/hooks.json: Guard on shell commands and file reads, the prompt secret guard, the verification gate on stop, edit tracking and session memory.",
    ],
  },
  {
    target: "codex",
    displayName: "Codex",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "shared", commands: "shared", rules: "shared", hooks: "native" },
    notes: [
      "Shared project instructions are referenced from AGENTS.md; skills use the shared .agents/skills layout.",
      "With --hooks, ANVIL writes .codex/hooks.json (Bash and apply_patch Guard, prompt guard, verification gate, memory). Codex asks you to trust project hooks with /hooks; Codex cannot pause for approval, so ANVIL turns 'ask' into a deny with instructions.",
    ],
  },
  {
    target: "opencode",
    displayName: "OpenCode",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "native", skills: "shared", commands: "native", rules: "shared", hooks: "unsupported" },
    notes: [
      "Rules are exposed through shared ANVIL Markdown and project instructions.",
      "ANVIL runtime hooks are not installed for this target.",
    ],
  },
  {
    target: "gemini",
    displayName: "Gemini CLI",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "shared", commands: "native", rules: "shared", hooks: "native" },
    notes: [
      "Shared instructions are referenced from GEMINI.md; skills use the shared .agents/skills layout.",
      "With --hooks, ANVIL merges hooks into .gemini/settings.json (BeforeTool Guard, BeforeAgent prompt guard, AfterAgent verification gate, memory and compaction handoffs).",
    ],
  },
  {
    target: "copilot",
    displayName: "GitHub Copilot",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "native", skills: "shared", commands: "native", rules: "native", hooks: "unsupported" },
    notes: [
      "Rules become .github/instructions/*.instructions.md with applyTo globs; workflows become .github/prompts/*.prompt.md; agents become .github/agents/*.agent.md.",
      "A managed block in .github/copilot-instructions.md indexes the shared harness.",
      "Opt-in target: install with --target copilot, or ANVIL adds it when .github/copilot-instructions.md exists.",
    ],
  },
  {
    target: "windsurf",
    displayName: "Windsurf",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "shared", commands: "native", rules: "native", hooks: "unsupported" },
    notes: [
      "Rules become .windsurf/rules with always_on, glob or model_decision triggers; workflows become .windsurf/workflows.",
      "Agents and skills are indexed from AGENTS.md.",
      "Opt-in target: ANVIL adds it when .windsurf/ exists.",
    ],
  },
  {
    target: "kiro",
    displayName: "Kiro",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "shared", commands: "shared", rules: "native", hooks: "unsupported" },
    notes: [
      "Rules become .kiro/steering files with always, fileMatch or manual inclusion.",
      "Agents and workflows become manual steering files you pull in with #anvil-<kind>-<id>.",
      "Opt-in target: ANVIL adds it when .kiro/ exists.",
    ],
  },
  {
    target: "cline",
    displayName: "Cline",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "shared", commands: "native", rules: "native", hooks: "unsupported" },
    notes: [
      "Rules become .clinerules/*.md (with paths frontmatter when scoped); workflows become .clinerules/workflows.",
      "A managed .clinerules/anvil-harness.md indexes agents and skills.",
      "Opt-in target: ANVIL adds it when .clinerules exists.",
    ],
  },
  {
    target: "zed",
    displayName: "Zed",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "shared", commands: "shared", rules: "shared", hooks: "unsupported" },
    notes: [
      "Zed's agent reads AGENTS.md, so ANVIL installs the shared harness and its managed AGENTS.md block.",
      "If the project has a .rules file, Zed prefers it over AGENTS.md; add a pointer to AGENTS.md there.",
      "Opt-in target: ANVIL adds it when .zed/ or .rules exists.",
    ],
  },
  {
    target: "amp",
    displayName: "Amp",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "native", commands: "shared", rules: "shared", hooks: "unsupported" },
    notes: [
      "Amp reads AGENTS.md and loads skills natively from .agents/skills/.",
      "The ANVIL MCP server goes in .amp/settings.json (amp.mcpServers); run `amp mcp approve anvil` once, since Amp asks before starting workspace servers.",
      "Opt-in target: ANVIL adds it when .amp/ exists.",
    ],
  },
  {
    target: "qoder",
    displayName: "Qoder",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "shared", commands: "shared", rules: "shared", hooks: "unsupported" },
    notes: [
      "Qoder reads AGENTS.md, so ANVIL installs the shared harness and its managed AGENTS.md block.",
      "Qoder CLI reads project MCP servers from .mcp.json, where ANVIL registers its server.",
      "Opt-in target: ANVIL adds it when .qoder/ exists.",
    ],
  },
  {
    target: "pi",
    displayName: "Pi",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "native", commands: "shared", rules: "shared", hooks: "unsupported" },
    notes: [
      "Pi reads AGENTS.md and loads skills natively from .agents/skills/.",
      "Pi has no built-in MCP client, so use the ANVIL CLI (anvil gate, anvil guard check) from Pi's bash tool.",
      "Opt-in target: ANVIL adds it when .pi/ exists.",
    ],
  },
  {
    target: "qwen",
    displayName: "Qwen Code",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "native", commands: "shared", rules: "shared", hooks: "unsupported" },
    notes: [
      "Qwen Code reads AGENTS.md (alongside QWEN.md), so ANVIL installs the shared harness and its managed AGENTS.md block.",
      "Skills are copied to .qwen/skills/, the project skills folder Qwen Code loads natively.",
      "The ANVIL MCP server goes in .qwen/settings.json (mcpServers).",
      "Opt-in target: ANVIL adds it when .qwen/ or QWEN.md exists.",
    ],
  },
  {
    target: "kimi",
    displayName: "Kimi Code CLI",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "native", commands: "shared", rules: "shared", hooks: "unsupported" },
    notes: [
      "Kimi Code CLI reads AGENTS.md and loads project skills natively from .agents/skills/.",
      "The ANVIL MCP server goes in .kimi-code/mcp.json (mcpServers); project servers load only in a trusted folder.",
      "Opt-in target: ANVIL adds it when .kimi-code/ exists.",
    ],
  },
  {
    target: "vibe",
    displayName: "Mistral Vibe",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "native", commands: "shared", rules: "shared", hooks: "unsupported" },
    notes: [
      "Mistral Vibe reads the root AGENTS.md and loads project skills natively from .agents/skills/.",
      "The ANVIL MCP server is a [[mcp_servers]] entry in .vibe/config.toml; Vibe loads project config only when the folder is trusted.",
      "Opt-in target: ANVIL adds it when .vibe/ exists.",
    ],
  },
  {
    target: "hermes",
    displayName: "Hermes Agent",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "shared", commands: "shared", rules: "shared", hooks: "unsupported" },
    notes: [
      "Hermes Agent reads AGENTS.md, but a .hermes.md or HERMES.md file wins if present; add a pointer to AGENTS.md there.",
      "Hermes keeps skills and MCP servers in ~/.hermes/config.yaml, which ANVIL does not edit. Add .agents/skills to skills.external_dirs and register the server with hermes mcp add.",
      "Opt-in only (--target hermes): a project with .hermes.md is exactly the case where Hermes skips AGENTS.md.",
    ],
  },
  {
    target: "openclaw",
    displayName: "OpenClaw",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "shared", skills: "native", commands: "shared", rules: "shared", hooks: "unsupported" },
    notes: [
      "OpenClaw reads AGENTS.md and skills from its agent workspace, so this target helps only when the project is that workspace (agents.defaults.workspace).",
      "Skills go in .agents/skills/, which OpenClaw loads as project agent skills. ANVIL does not register an MCP server for OpenClaw.",
      "Opt-in target: ANVIL adds it when SOUL.md or HEARTBEAT.md exists.",
    ],
  },
  {
    target: "codebuddy",
    displayName: "CodeBuddy Code",
    schemaVersion: HARNESS_CAPABILITY_SCHEMA_VERSION,
    capabilities: { agents: "native", skills: "native", commands: "native", rules: "native", hooks: "unsupported" },
    notes: [
      "Agents, skills, commands and rules go in .codebuddy/agents, .codebuddy/skills, .codebuddy/commands and .codebuddy/rules.",
      "The ANVIL MCP server goes in the project .mcp.json, shared with Claude Code and Qoder.",
      "Opt-in target: ANVIL adds it when .codebuddy/ or CODEBUDDY.md exists.",
    ],
  },
] as const;

export function getHarnessCapability(target: HarnessTarget): HarnessCapability {
  const capability = HARNESS_CAPABILITIES.find((item) => item.target === target);
  if (!capability) throw new Error(`No capability manifest exists for harness "${target}".`);
  return capability;
}

export function listHarnessCapabilities(): HarnessCapability[] {
  return HARNESS_CAPABILITIES.map((item) => ({
    ...item,
    capabilities: { ...item.capabilities },
    notes: [...item.notes],
  }));
}

/** Human-readable capability matrix for `anvil harnesses`. */
export function formatHarnessCapabilities(): string {
  const rows = listHarnessCapabilities();
  const columns = ["agents", "skills", "commands", "rules", "hooks"] as const;
  const lines = [
    "ANVIL harness capability matrix (native = native format; shared = shared Markdown; unsupported = not integrated)",
    "",
    "Harness".padEnd(16) + columns.map((column) => column.padEnd(13)).join(""),
  ];
  for (const item of rows) {
    lines.push(item.displayName.padEnd(16) + columns.map((column) => item.capabilities[column].padEnd(13)).join(""));
  }
  for (const item of rows) {
    lines.push("", item.displayName + ":");
    for (const note of item.notes) lines.push("  - " + note);
  }
  lines.push("", "Manifest schema: " + HARNESS_CAPABILITY_SCHEMA_VERSION);
  return lines.join("\n");
}

/** Harnesses `anvil loop --agent` and `anvil honesty run --agent` can drive (kept in sync with LOOP_AGENTS by a test). */
export const LOOP_RUNNER_TARGETS: readonly HarnessTarget[] = ["claude", "codex", "gemini", "opencode"];

const SUPPORT_LABEL: Record<CapabilitySupport, string> = { native: "native", shared: "shared", unsupported: "—" };

/**
 * docs/compatibility.md, generated from HARNESS_CAPABILITIES so the published
 * table cannot drift from what the installer does. Regenerate with
 * `tsx scripts/build-compat-doc.ts`; tests/harness-capabilities.test.ts fails if it is stale.
 */
export function harnessCompatibilityMarkdown(): string {
  const yes = (value: boolean) => (value ? "yes" : "—");
  const rows = HARNESS_CAPABILITIES.map((item) => {
    const hooks = item.capabilities.hooks === "native";
    return `| ${item.displayName} | ${yes(hooks)} | ${yes(hooks)} | ${yes(LOOP_RUNNER_TARGETS.includes(item.target))} | ${(
      ["agents", "skills", "commands", "rules"] as const
    )
      .map((column) => SUPPORT_LABEL[item.capabilities[column]])
      .join(" | ")} |`;
  });
  const hooked = HARNESS_CAPABILITIES.filter((item) => item.capabilities.hooks === "native").map((i) => i.displayName);
  return [
    "# Tool compatibility",
    "",
    "<!-- Generated from src/core/harness-capabilities.ts by `tsx scripts/build-compat-doc.ts`. Do not edit by hand. -->",
    "",
    "ANVIL works with an AI coding tool at four levels. They are different things, so this page keeps them apart:",
    "",
    "- **Guard hook**: ANVIL checks each shell command (and, where the tool allows, file reads and edits) before the tool runs it, and blocks or questions risky ones.",
    "- **Stop gate**: when the agent says it is done, ANVIL runs `anvil gate --diff` and sends findings back to the agent instead of letting it finish.",
    "- **`anvil loop` runner**: ANVIL can start the agent itself (`anvil loop --agent`, `anvil lead run`, `anvil honesty run`) and judge the result.",
    "- **Git pre-commit hook** (`anvil hook install`): runs `anvil check --staged` on every commit: it judges exactly what the commit would change, tests included, whatever tool wrote the code. Works with all tools below and with none.",
    "",
    `Guard and stop hooks are installed by \`anvil install --hooks\` for ${hooked.slice(0, -1).join(", ")} and ${hooked.at(-1)}. Every other tool gets ANVIL's shared instructions and, where it has an MCP client, the ANVIL MCP server, but no runtime hooks: use the pre-commit hook or the GitHub Action there.`,
    "",
    "| Tool | Guard hook | Stop gate | `anvil loop` runner | Agents | Skills | Commands | Rules |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    "**native** means ANVIL writes the tool's own format; **shared** means the tool reads ANVIL's shared Markdown (for example `AGENTS.md` or `.agents/skills/`); **—** means not integrated.",
    "",
    "Run `anvil harnesses` to see the same matrix with per-tool notes, and `anvil guard status .` to see where Guard is live in a project.",
    "",
  ].join("\n");
}
