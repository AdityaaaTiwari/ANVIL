# ANVIL Claude Code Plugin (`anvil plugin build`)

> **Index:** [Documentation Index](../README.md) · [Claude Code Integration](../integrations/claude-code.md)

## What it does

ANVIL packages its built-in agents, skills, slash commands, rule sets, Guard hooks, and MCP launcher into a Claude Code plugin committed under `plugin/` and indexed in `.claude-plugin/marketplace.json`.

- **For users:** Install ANVIL directly inside Claude Code via marketplace commands without copying files manually.
- **For contributors:** `anvil plugin build` regenerates `plugin/` deterministically from `catalog/`, and `anvil plugin build --check` verifies in CI that `plugin/` matches `catalog/`.

## When to use it

- Run the Claude Code `/plugin` commands when setting up ANVIL inside Claude Code as a plugin bundle.
- Run `anvil plugin build` after adding or editing anything under `catalog/`, and `anvil plugin build --check` before pushing to confirm zero drift.

## Installing in Claude Code

From `anvil plugin --help`, install the plugin inside Claude Code:

```text
/plugin marketplace add AdityaaaTiwari/ANVIL
/plugin install anvil@anvil
```

## Installing in OpenAI Codex

The same `plugin/` folder carries `.codex-plugin/plugin.json`, which points Codex at the shared `skills/` and `.mcp.json`. The repository marketplace is `.agents/plugins/marketplace.json`:

```text
codex plugin marketplace add AdityaaaTiwari/ANVIL
```

Then install **ANVIL** from the Codex plugin directory. Codex gets the skills (including the rule skills) and the ANVIL MCP server; agents, slash commands and Guard hooks are Claude Code only.

## Examples (observed on this repository)

Check plugin CLI help and verify committed `plugin/` matches `catalog/`:

```bash
node dist/cli.js plugin --help
```

```text
Usage: anvil plugin build [path] [--check] [--json]

Generate the ANVIL plugin for Claude Code and OpenAI Codex (plugin/,
.claude-plugin/marketplace.json and .agents/plugins/marketplace.json) from catalog/.
With --check, change nothing and exit 1 if the committed plugin is stale.

Install the plugin in Claude Code:
  /plugin marketplace add AdityaaaTiwari/ANVIL
  /plugin install anvil@anvil

Add the marketplace to Codex (skills and the MCP server; agents, commands and
hooks are Claude Code only), then install ANVIL from the plugin directory:
  codex plugin marketplace add AdityaaaTiwari/ANVIL
```

```bash
node dist/cli.js plugin build --check
```

```text
ANVIL plugin is up to date (54 agents · 164 skills · 44 commands · 14 rule skills).
```

## Flags

| Flag | Description |
|---|---|
| `build [path]` | Regenerate `plugin/` and `.claude-plugin/marketplace.json` from `catalog/` (required subcommand) |
| `--check` | Perform a dry check only; write no files and exit with status `1` if `plugin/` is stale |
| `--json` | Emit `{ counts, drift }` JSON output |
| `--help`, `-h`, `help` | Print plugin usage and install commands |

## Limitations

- `build` is the only subcommand on `anvil plugin`; passing any other subcommand exits with a usage error.
- Never edit generated files under `plugin/` by hand: edit `catalog/` sources and regenerate with `anvil plugin build`, otherwise `anvil plugin build --check` will fail.
- Language rules are grouped into `ruleSkills` per rule language folder (`plugin/skills/rules-<language>/SKILL.md`), so rule skill count reflects rule groups rather than individual rule files.
