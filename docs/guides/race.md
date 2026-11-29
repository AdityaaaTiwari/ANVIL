# `anvil race`

> **Index:** [Documentation Index](../README.md) · [Getting Started](../getting-started.md)

## What it does

`anvil race` runs the same coding goal concurrently across 2 to 6 agent contestants in isolated detached `git worktree` checkouts branched from the same `HEAD`, runs your configured verification commands in each worktree, checks test-integrity rules (blocking deleted tests, skip markers, or weakened configs), and ranks contestants without modifying your main working tree until you run `anvil race pick`.

## When to use it

- When comparing how different coding agents or model profiles handle the same refactoring or bug-fix task cleanly side by side.
- When you want deterministic check execution (`npm test`, lint, build) rather than trusting an agent's self-reported completion claims.

## Examples (observed on this repository)

Check usage and list saved races in the current repository:

```bash
node dist/cli.js race --help
```

```text
Usage: anvil race <run|list|show|pick|clean> [options]
```

```bash
node dist/cli.js race list
```

```text
Found 0 race(s).
```

Inspecting or starting a race:

```bash
anvil race run --goal "Fix parser edge case" --contestants claude,codex --checks "npm test,npm run lint"
anvil race show <RACE_ID>
anvil race pick <RACE_ID> <CONTESTANT>
anvil race clean <RACE_ID>
```

## Subcommands and flags

| Command | Flags | Purpose |
|---|---|---|
| `anvil race run` | `--goal <GOAL>` / `--prompt <GOAL>`, `--contestants <LIST>`, `--checks <CMD>` / `--check <CMD>`, `--path DIR`, `--json` | Run 2–6 contestants in parallel worktrees (default checks: `["npm test"]`) |
| `anvil race list [path]` | `--path DIR`, `--json` | List recorded races from `.anvil/races` (default action when no subcommand is given) |
| `anvil race show <RACE_ID>` | `--path DIR`, `--json` | Print the scorecard and contestant rankings for one race |
| `anvil race pick <RACE_ID> <CONTESTANT>` | `--path DIR` | Apply the chosen contestant's diff onto the main working tree |
| `anvil race clean <RACE_ID>` | `--path DIR` | Remove worktrees and race directory artifacts for a saved race |
| `--help`, `-h`, `help` | — | Show usage syntax |

## Limitations

- Requires a **Git repository with at least one commit (`HEAD`)**; uncommitted working-tree edits are not included in contestant worktrees.
- Accepts between **2 and 6** distinct lowercase contestants (`claude`, `codex`, `gemini`, `opencode`, or `command`).
- Creates worktrees under `.anvil/races`; clean up old races with `anvil race clean <RACE_ID>` to avoid keeping extra worktrees on disk.
