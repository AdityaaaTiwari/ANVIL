# Universal AI Tool Installer (`anvil install`, `anvil harnesses`, `anvil harness-audit`)

> **Index:** [Documentation Index](README.md) · [Tool compatibility](compatibility.md) · [Agent Stop Hooks](agent-hooks.md) · [Scorecard Guide](guides/scorecard.md) · [Guard Guide](guides/guard.md)

`anvil install` (along with `anvil repair` and `anvil uninstall`) connects ANVIL to AI coding tools in one command. It registers the ANVIL Model Context Protocol (MCP) server in each tool's config, installs curated catalog agents/skills/commands/rules when `--profile` or `--with` is passed, installs runtime stop/guard hooks (`--hooks`), and adds a managed ANVIL section to `AGENTS.md` / `CLAUDE.md` / `GEMINI.md`.

Use `anvil harnesses` to inspect supported capabilities across coding harnesses, and `anvil harness-audit` (alias for `anvil scorecard`) to audit repository readiness.

```bash
# Connect ANVIL to every detected AI tool in your current repository
npx -y anvil-engineering-workbench install .
```

---

## Supported AI Tools & Configuration Files

`anvil install` supports 22 `--target` values. Without `--target` it sets up the 8 default tools (`claude`, `codex`, `cursor`, `vscode`, `windsurf`, `antigravity`, `gemini`, `opencode`) plus every opt-in tool the project already uses, detected from its folder or file (for example `.qwen/`, `.kiro/` or `CODEBUDDY.md`). `--target all` covers every tool except `claude-desktop`.

| AI Tool | Target Name | Configuration File | Scope |
|---|---|---|---|
| **Claude Code** | `claude` | `.mcp.json` | Project |
| **Cursor** | `cursor` | `.cursor/mcp.json` | Project |
| **VS Code (GitHub Copilot)** | `vscode` | `.vscode/mcp.json` | Project |
| **Google Antigravity** | `antigravity` | `.agents/mcp_config.json` | Project |
| **Gemini CLI** | `gemini` | `.gemini/settings.json` | Project |
| **OpenCode** | `opencode` | `opencode.json` | Project |
| **OpenAI Codex CLI / IDE** | `codex` | `~/.codex/config.toml` | User Home |
| **Windsurf** | `windsurf` | `~/.codeium/windsurf/mcp_config.json` | User Home |
| **Claude Desktop** | `claude-desktop` | OS AppData / Application Support | User Home (`--target claude-desktop`) |
| **Amp** | `amp` | `.amp/settings.json` (`amp.mcpServers`) | Project |
| **Qoder / CodeBuddy Code** | `qoder`, `codebuddy` | `.mcp.json` (shared with Claude Code) | Project |
| **Qwen Code** | `qwen` | `.qwen/settings.json` | Project |
| **Kimi Code CLI** | `kimi` | `.kimi-code/mcp.json` | Project |
| **Mistral Vibe** | `vibe` | `.vibe/config.toml` (`[[mcp_servers]]`) | Project |
| **GitHub Copilot / Kiro / Cline / Zed / Pi / Hermes Agent / OpenClaw** | `copilot`, `kiro`, `cline`, `zed`, `pi`, `hermes`, `openclaw` | Instructions and catalog files only; no MCP file is written (Hermes and OpenClaw keep MCP servers in user config) | Project |

> [!NOTE] ChatGPT vs. Codex
> The **ChatGPT** consumer web and desktop chat application cannot execute or connect to local stdio MCP servers on your workstation. For OpenAI models and agentic workflows, use **Codex** (OpenAI's coding agent CLI/IDE), which `anvil install` natively supports.

---

## Command Options & Usage

```text
Usage: anvil install [path] [options]
       anvil repair [path] [options]
       anvil uninstall [path] [options]
```

### Options (verified in `src/commands/install.ts`)

| Flag | Description |
|---|---|
| `--target <list>` / `--targets <list>` | Comma-separated tools (`claude,cursor,codex,opencode,gemini,copilot,windsurf,kiro,cline,zed,amp,qoder,pi,qwen,kimi,vibe,hermes,openclaw,codebuddy,claude-desktop,vscode,antigravity`), `default`, or `all` (every tool except `claude-desktop`). Without it: the 8 defaults plus detected tools |
| `--profile <level>` | Install catalog harness pack: `minimal`, `standard`, or `full` |
| `--with <list>` | Install extra catalog items (e.g. `skill:e2e-testing,agent:architect`) |
| `--hooks` | Register native Guard and stop hooks on Claude Code, Cursor, Codex, and Gemini CLI (with or without `--profile`). See [Agent Stop Hooks](agent-hooks.md). |
| `--statusline` | Add ANVIL status line to Claude Code settings (with `--hooks`) |
| `--force` | Overwrite conflicting files during catalog install/repair |
| `--catalog-only` | Only install/repair catalog files (skip MCP config files) |
| `--server <mode>` | How tools start ANVIL: `npx` (default), `global`, or `local` |
| `--dry-run` | Preview what files would be created or modified without making changes |
| `--json` | Output the installation plan or result as JSON |
| `--no-instructions` | Configure MCP servers without modifying `AGENTS.md`, `CLAUDE.md`, or `GEMINI.md` |
| `--help`, `-h` | Show usage help |

---

## Inspecting Harness Support (`anvil harnesses` & `anvil harness-audit`)

Preview an MCP installation plan safely on this repository:

```bash
node dist/cli.js install . --dry-run --target claude
```

```text
Connecting ANVIL to AI tools (dry run, nothing written)
Project: D:\ANVIL

  unchanged     Claude Code                .mcp.json
  unchanged     Agent instructions         AGENTS.md
  unchanged     Agent instructions         CLAUDE.md
```

Check native vs. shared capability support across all 19 agent harness integrations with `anvil harnesses` (supports `--help` / `-h` only):

```bash
node dist/cli.js harnesses
```

```text
ANVIL harness capability matrix (native = native format; shared = shared Markdown; unsupported = not integrated)

Harness         agents       skills       commands     rules        hooks
Claude Code     native       native       native       native       native
Cursor          shared       shared       native       native       native
Codex           shared       shared       shared       shared       native
OpenCode        native       shared       native       shared       unsupported
Gemini CLI      shared       shared       native       shared       native
GitHub Copilot  native       shared       native       native       unsupported
Windsurf        shared       shared       native       native       unsupported
Kiro            shared       shared       shared       native       unsupported
Cline           shared       shared       native       native       unsupported
Zed             shared       shared       shared       shared       unsupported
Amp             shared       native       shared       shared       unsupported
Qoder           shared       shared       shared       shared       unsupported
Pi              shared       native       shared       shared       unsupported
Qwen Code       shared       native       shared       shared       unsupported
Kimi Code CLI   shared       native       shared       shared       unsupported
Mistral Vibe    shared       native       shared       shared       unsupported
Hermes Agent    shared       shared       shared       shared       unsupported
OpenClaw        shared       native       shared       shared       unsupported
CodeBuddy Code  native       native       native       native       unsupported
```

Audit installed harness readiness (`anvil harness-audit`, alias for [`anvil scorecard`](guides/scorecard.md)):

```bash
node dist/cli.js harness-audit .
```

```text
ANVIL harness scorecard — 73/90 (81%, grade B)

  Harness install        █████████░  9/10
  Harness coverage       ██████████ 10/10
  Security posture       ███████░░░  7/10
  Runtime guards         ██████████ 10/10
  Quality gates          ██████████ 10/10
  Project context        ███████░░░  7/10
  Memory persistence     ███████░░░  7/10
  Continuous learning    ███░░░░░░░  3/10
  CI integration         ██████████ 10/10
```

---

## Server Execution Modes (`--server`)

1. **`npx` (Default):**
   ```json
   { "command": "npx", "args": ["-y", "anvil-engineering-workbench", "mcp", "start"] }
   ```
   Requires no local installation or setup. Runs on demand.

2. **`global`:**
   ```json
   { "command": "anvil", "args": ["mcp", "start"] }
   ```
   Fastest startup. Uses your globally installed ANVIL binary (`npm install -g anvil-engineering-workbench`).

3. **`local`:**
   ```json
   { "command": "node", "args": ["/path/to/ANVIL/dist/mcp/server.js"] }
   ```
   Directly executes your local repository build for development and contributor testing.

---

## Safety & Non-Destructive Design

- **Preserves Existing Settings:** If a configuration file already exists (e.g. `.cursor/mcp.json` with other MCP servers), ANVIL preserves all existing entries and only adds or updates the `"anvil"` key.
- **Comment-Safe:** If a configuration file contains JSON comments, ANVIL refuses to touch it destructively and instead prints the exact snippet for you to copy and paste manually.
- **Idempotent (`anvil repair`):** Running `anvil install` or `anvil repair` preserves state in `.anvil/install-state.json` and cleanly re-applies managed harness packs without churning unrelated files.

---

## Clean Uninstallation (`anvil uninstall`)

To remove ANVIL from your tools and restore original configurations:

```bash
# Uninstall from all tools
anvil uninstall .

# Uninstall from a specific tool
anvil uninstall . --target cursor
```

`anvil uninstall` reverses everything ANVIL installed: MCP server entries (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`, `.agents/mcp_config.json`, `.gemini/settings.json`, `opencode.json`, `~/.codex/config.toml`, `~/.codeium/windsurf/mcp_config.json`), runtime hooks across Claude Code (`.claude/settings.json`), Cursor (`.cursor/hooks.json`), Codex (`.codex/hooks.json`), and Gemini CLI (`.gemini/settings.json`), catalog files/rules/skills/agents, managed instruction blocks (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`), and any empty folders ANVIL created. Pre-existing user settings, hooks, and content outside ANVIL's managed blocks are left intact.
