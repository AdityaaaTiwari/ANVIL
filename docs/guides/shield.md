# `anvil shield`

> **Index:** [Documentation Index](../README.md) · [Security Model](../security-model.md) · [AI Agent Security Audit](../agent-security.md)

## What it does

`anvil shield` runs a deterministic static security audit across AI-agent harness configurations in your repository: instruction files, Claude Code settings and hooks, MCP server definitions (Claude, Cursor, VS Code, Gemini), installed skills/agents, and GitHub workflows. It calculates a `0`–`100` score and an `A`–`F` grade without ever printing raw matched secret values.

## When to use it

- Before committing edits to `.mcp.json`, Claude/Cursor/Codex/Gemini settings, hooks, or agent prompt/rule files.
- In CI pipelines using `--markdown` or `--sarif` to fail pull requests when harness vulnerabilities appear.
- With `--fix` to automatically remediate supported safe-fix findings (invisible/bidi Unicode characters and missing `.env`/key `Read(...)` deny rules in settings JSON).

## Examples (observed on this repository)

```bash
node dist/cli.js shield .
```

```text
ANVIL Shield — agent harness security review
Score 91/100 · Grade A · 65 files scanned
Findings: 0 critical · 0 high · 2 medium · 1 low

[MEDIUM] SHIELD-MCP-002 · MCP server package is not version-pinned
  .mcp.json:3  Server `anvil` runs `anvil-engineering-workbench` without a pinned version.
  → Pin the package (e.g. `npx -y @scope/server@1.2.3`) so a compromised release cannot run automatically.
[MEDIUM] SHIELD-MCP-009 · Same MCP server name defined differently in two configs
  .vscode/mcp.json:3  Server `anvil` is also defined in .mcp.json with a different command or URL.
  → Rename or remove the duplicate; a later config can silently shadow a trusted server.
[LOW] ANVIL-AGENT-106 · MCP server package is not pinned to a version
  .mcp.json:3  MCP server "anvil" runs "anvil-engineering-workbench" without a version, so every start can pull a different (possibly compromised) release.
  → Pin it, e.g. "anvil-engineering-workbench@1.2.3", and update deliberately.

  · Static analysis of known harness configuration locations; it does not prove an agent setup is safe.
  · Secret values and matched lines are never included in reports.
  · Runtime behavior of hooks, MCP servers and remote endpoints is not executed or observed.
```

## Flags

| Flag | Description |
|---|---|
| `[path]` | Project directory to scan (default `.`) |
| `--fix` | Apply safe automatic fixes (`SHIELD-INJ-001` hidden Unicode removal and `SHIELD-PERM-006` secret-read deny rules) |
| `--json` | Print the full `ShieldReport` JSON payload |
| `--sarif` | Emit SARIF 2.1.0 output for GitHub Code Scanning |
| `--markdown` | Format findings as a Markdown report |
| `--help`, `-h` | Show usage help |

## Limitations

- In check mode (without `--fix`), exits with status code `1` whenever at least one finding of any severity (including `low`) is reported.
- `--fix` only repairs findings marked `fixable` (`SHIELD-INJ-001` and `SHIELD-PERM-006`); MCP pinning (`SHIELD-MCP-002`), shadowing (`SHIELD-MCP-009`), and unsafe permissions still require manual configuration edits.
- Static inspection only: it does not execute hooks, start MCP servers, or inspect external endpoints at runtime.
