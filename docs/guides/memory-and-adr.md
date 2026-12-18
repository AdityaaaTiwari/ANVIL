# `anvil memory` and `anvil adr`

> **Index:** [Documentation Index](../README.md) · [Architecture Notes](../archive/architecture-notes.md)

## What they do

- `anvil memory` manages durable, queryable project notes (`decision`, `architecture`, `constraint`, `preference`, `fact`) stored locally in `.anvil/` so AI agents receive architectural decisions across sessions without re-discovering them.
- `anvil adr` manages **Architecture Decision Records** under `docs/adr/` following the MADR 3.0 markdown layout, and can synchronize `decision` items from project memory straight into numbered ADR files.

## When to use them

- Record stable repository constraints (`shell: false`, policy thresholds, naming rules) in `anvil memory` so coding assistants retrieve relevant facts via `anvil memory context`.
- Use `anvil adr init`, `anvil adr new`, and `anvil adr sync` when architectural choices should live alongside code in versioned Markdown (`docs/adr/`).

## Examples (observed on this repository)

List project memory entries:

```bash
node dist/cli.js memory list .
```

```text
mem-4f4a2c93-a0c1-4d39-828a-3aa69cb832a6 [decision] ANVIL verifies agents with its own checks; never trust an agent's claim of success.
mem-81d6ff21-18e2-4aa1-bc57-5e7c6867fd5d [constraint] Enforce .anvil/policy.json thresholds (0 critical, 0 high, max 10 medium) via centralized renderHtml DOM helper in dashboard client script and shell: false spawn guards.
mem-711b5919-18e2-4aa1-a5ce-b497cf7ab264 [architecture] Self-contained native catalog (49 agents, 76 catalog skills, 34 commands, 26 rule sets), 51 workspace skills, and native magic-byte binary intelligence (ANVIL-BIN-001..003).
```

Check ADR help and list existing records:

```bash
node dist/cli.js adr --help
```

```text
Usage: anvil adr <subcommand> [options]

Manage Architecture Decision Records (ADR) using the MADR 3.0 standard.

Subcommands:
  init [path]                           Initialize docs/adr/ directory with template
  new "Title" [path] [--status STATUS]  Create a new ADR record
  list [path]                           List all recorded ADRs
  sync [path]                           Sync decisions from project memory to docs/adr/
```

```bash
node dist/cli.js adr list .
```

```text
No Architecture Decision Records found. Run 'anvil adr init' to get started.
```

## Subcommands and flags

| Command | Subcommand / Flags | Description |
|---|---|---|
| `anvil memory list [path]` | — | Print saved memory entries (default action when omitted) |
| `anvil memory add [path]` | `--kind decision\|architecture\|constraint\|preference\|fact`, `--content TEXT`, `[--tags a,b]` | Save a typed memory entry (returns a `mem-...` ID) |
| `anvil memory remove [path] mem-ID` | — | Delete a saved memory entry by `mem-...` ID |
| `anvil memory context [path]` | `--query TEXT` | Render relevant project memory context matching `--query` |
| `anvil adr init [path]` | — | Initialize `docs/adr/` with the MADR 3.0 template |
| `anvil adr new "Title" [path]` | `--status STATUS`, `--context TEXT`, `--decision TEXT` | Create a new ADR markdown file (default status `Accepted`) |
| `anvil adr list [path]` | — | List existing ADRs from `docs/adr/` |
| `anvil adr sync [path]` | — | Export synced `decision` entries from project memory into `docs/adr/` |

## Limitations

- `anvil memory` entries live inside local `.anvil/` state (gitignored by default), whereas `docs/adr/` is meant to be tracked in Git.
- `anvil memory remove` expects an ID prefixed with `mem-`, and unknown subcommands exit with status `1`.
- `anvil adr sync` reads `decision`-kind entries from local project memory; it does not import external architecture docs.
