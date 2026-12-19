# `anvil context` and `anvil cost`

> **Index:** [Documentation Index](../README.md) · [Token Benchmark Results](../archive/token-benchmark-results.md)

## What they do

- `anvil context` inspects the instruction files, rules, skill indexes, agent files, and MCP server configs loaded at startup across AI harnesses (`claude`, `codex`, `cursor`, `gemini`, `copilot`), estimates the per-session prompt token overhead, assigns a letter grade (`A`–`F`), and surfaces concrete trim suggestions.
- `anvil cost` summarizes token usage (`input`, `output`, `cacheWrite`, `cacheRead`) and estimated USD spend from Claude Code session transcripts recorded in `.anvil/session/costs.jsonl`.

## When to use them

- Run `anvil context .` after installing rules, skills, or MCP servers to make sure harness startup context stays compact instead of inflating every prompt.
- Run `anvil cost .` to review token usage across recent Claude Code sessions when hooks are enabled.

## Examples (observed on this repository)

Measure baseline startup context across configured harnesses:

```bash
node dist/cli.js context .
```

```text
ANVIL context budget · grade A · heaviest harness ≈ 1,903 tokens before your first prompt

  claude   ██                             ≈  1,424 tok · 27 item(s) · 1 MCP server(s)
                170  CLAUDE.md
                130  .claude/rules/anvil/common/security.md
                121  .claude/rules/anvil/common/coding-style.md
  codex    ██                             ≈  1,903 tok · 7 item(s)
               1691  AGENTS.md
                 42  .agents/skills/anvil-strategic-compaction/SKILL.md
                 40  .agents/skills/anvil-secrets-management/SKILL.md
  copilot  ▏                              ≈      0 tok · 0 item(s) · 1 MCP server(s)

No context waste found.

Token counts are estimates (about 4 characters per token). MCP tool definitions are counted as servers, not tokens.
```

Check recorded session costs:

```bash
node dist/cli.js cost .
```

```text
No session costs recorded yet. Install hooks with `anvil install --hooks`; costs are recorded when a Claude Code session stops.
```

## Flags

| Command | Flag | Description |
|---|---|---|
| `anvil context [path]` | `--path DIR` | Target project directory (defaults to positional path or `.`) |
| `anvil context [path]` | `--verbose` | Print full per-item breakdown instead of top items |
| `anvil context [path]` | `--json` | Output the structured JSON context budget report |
| `anvil cost [path]` | `--path DIR` | Target project directory (defaults to `.`) |
| `anvil cost [path]` | `--json` | Output the structured JSON cost report |

## Limitations

- `anvil context` estimates tokens heuristically at **`~4 characters per token`** rather than running each vendor's exact tokenizer, and counts configured MCP servers separately rather than summing MCP tool JSON schemas.
- `anvil cost` reads Claude Code JSONL transcripts logged by ANVIL stop hooks into `.anvil/session/costs.jsonl`; sessions from harnesses without ANVIL hook recording or sessions run without `anvil install --hooks` are not included.
- USD figures in `anvil cost` are **estimates** using default model rates (`opus`, `sonnet`, `haiku`) unless overridden in `.anvil/harness-hooks.json` (`cost.pricing`), and show `estimatedUsd` as omitted when no pricing rate matches the model name.
