# `anvil guard`

> **Index:** [Documentation Index](../README.md) · [Agent Stop Hooks](../agent-hooks.md)

## What it does

`anvil guard` lets you test ANVIL's runtime command and file-access rules before an AI agent runs them, inspect which harnesses currently have live Guard hooks, and review logged blocks/prompts saved in `.anvil/session/guard.jsonl`.

## When to use it

- To verify whether a shell command or file read/write will trigger `allow`, `ask`, or `deny` under your project's Guard configuration (`anvil guard check`).
- After running `anvil install --hooks` to confirm which coding-agent harnesses have live hooks configured (`anvil guard status`).
- After long agent sessions to audit what Guard blocked or flagged across harnesses (`anvil guard log`).

## Examples (observed on this repository)

Dry-run a destructive shell command (exits with status `2` on `deny`):

```bash
node dist/cli.js guard check "rm -rf /"
```

```text
✗ deny  rm -rf /
  GUARD-RM-ROOT: Recursive force-delete of a system, home or parent directory.
```

Dry-run a file write to `.env`:

```bash
node dist/cli.js guard check --file .env --write
```

```text
? ask   write .env
  GUARD-SECRET-WRITE: Writes to a secret or credential file.
  Codex, Gemini and Cursor file reads cannot pause for approval, so "ask" is enforced as a deny there.
```

Check live Guard hook installation and intervention log:

```bash
node dist/cli.js guard status .
```

```text
ANVIL Guard
  live in:   claude, codex
  blocked or asked so far: 0
```

```bash
node dist/cli.js guard log .
```

```text
ANVIL Guard has not blocked or questioned anything yet.
Install the hooks with `anvil install --hooks` (Claude Code, Cursor, Codex and Gemini CLI).
```

## Subcommands and flags

| Command | Flags | Purpose |
|---|---|---|
| `anvil guard check "<command>"` | `--path DIR`, `--json`, `--` | Dry-run Guard on a shell command (exits `2` on `deny`, `0` otherwise) |
| `anvil guard check --file PATH` | `--write`, `--path DIR`, `--json` | Dry-run Guard on a file read or write (`--write`) |
| `anvil guard status [path]` | `--json` | Report harnesses with live hooks vs instruction-only harnesses |
| `anvil guard log [path]` | `--days N`, `--limit N`, `--json` | Summarize recent logged `ask`/`deny` events (defaults: up to `10` entries) |
| `--help`, `-h`, `help` | — | Print Guard usage summary |

## Limitations

- `guard log` reads `.anvil/session/guard.jsonl`, so no events appear until hooks have been installed (`anvil install --hooks`) and triggered.
- `--days` must be a whole number between `1` and `3650`, and `--limit` must be an integer from `1` to `500`.
- Codex, Gemini, and Cursor cannot pause interactively on `"ask"` file-read verdicts, so `"ask"` is enforced as `deny` on those harnesses.
