# `anvil catalog` and `anvil consult`

> **Index:** [Documentation Index](../README.md) · [Universal AI Tool Installer](../install.md)

## What they do

- `anvil catalog` lists all specialist agents, domain skills, workflow commands, and rule files shipped in ANVIL's local `catalog/`, along with the lowest installation profile (`minimal`, `standard`, `full`) that includes each entry.
- `anvil consult` performs deterministic, offline keyword and synonym ranking across the catalog plus ANVIL's MCP server registry to recommend matching items and print the `anvil install --with ...` command to install them.

## When to use them

- Use `anvil catalog` to browse available roles, skills, commands, or rules before choosing `--profile minimal|standard|full`.
- Use `anvil consult "<task description>"` when starting a specific task (for example PostgreSQL tuning, OAuth setup, or accessibility audits) to find the exact catalog IDs to add.

## Examples (observed on this repository)

List workflow commands from the catalog (first 12 lines shown):

```bash
node dist/cli.js catalog --kind command
```

```text
ANVIL catalog: 54 agents · 164 skills · 44 commands · 39 rules

  command a11y                             full     Audit accessibility of a page or component
  command api-design                       standard Design or review an API surface
  command build-fix                        minimal  Fix the failing build or typecheck with minimal changes
  command checkpoint                       standard Record a checkpoint of progress, decisions and next steps
  command code-review                      minimal  Review the current changes with severity-ranked findings
  ...
```

Consult ANVIL for matching catalog components on a database migration task:

```bash
node dist/cli.js consult "database migration postgres" --limit 5
```

```text
ANVIL consult · "database migration postgres"

  skill:postgres-queries     Write, index and migrate PostgreSQL safely: EXPLAIN ANALYZE, indexes, locks and zero-downt
  skill:supabase-apps        Build secure Supabase apps: Row-Level Security policies, auth client separation, migration
  skill:database-migrations  Write safe, reversible schema migrations and backfills
  agent:database-reviewer    Reviews schemas, queries, indexes and migrations for correctness, performance and data-los
  agent:migration-reviewer   Reviews database and state migrations for lock hazards, non-reversible drops, backfill saf

Add them:
  anvil install --with skill:postgres-queries,skill:supabase-apps,skill:database-migrations,agent:database-reviewer,agent:migration-reviewer --dry-run
```

## Flags

| Command | Flag | Description |
|---|---|---|
| `anvil catalog` | `--kind agent\|skill\|command\|rule` | Filter catalog entries to one kind |
| `anvil catalog` | `--json` | Emit catalog items as JSON (excluding item markdown bodies) |
| `anvil consult <query>` | `--limit N` | Maximum recommendations to return (default `10`) |
| `anvil consult <query>` | `--kinds agent,skill,command,rule,mcp` | Restrict recommendations to comma-separated kinds |
| `anvil consult <query>` | `--lang LIST` | Hint target language(s) as comma-separated names |
| `anvil consult <query>` | `--json` | Emit ranked matches as JSON |

## Limitations

- `anvil consult` is **read-only and recommendation-only**: it prints an `anvil install --with ... --dry-run` command rather than modifying your workspace directly.
- Ranking is deterministic lexical/synonym matching (`no model call, no network`), so phrasing queries with concrete framework or task terms works best.
- `anvil catalog` lists built-in catalog items, not project-custom skills outside `catalog/`.
