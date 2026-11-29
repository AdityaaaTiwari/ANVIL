# `anvil instinct` and `anvil evolve`

> **Index:** [Documentation Index](../README.md) · [Agent Stop Hooks](../agent-hooks.md)

## What they do

- `anvil instinct` learns recurring Git co-change patterns and commit conventions from local history (`learn`), tracks user-approved or manual habits (`list`, `add`, `promote`, `reject`, `remove`), transfers instinct sets across projects (`export`, `import`), and compiles promoted habits into ANVIL Guard hooks (`enforce`).
- `anvil evolve` synthesizes active promoted instincts into reusable project workspace skills (`anvil-learned`).

## When to use them

- Run `anvil instinct learn` and `anvil instinct list` to discover files that frequently change together (co-changes) or repo commit conventions.
- Promote useful habits with `anvil instinct promote <ID...> --enforce` when you want Guard hooks or skills generated from verified team patterns.

## Examples (observed on this repository)

Inspect usage and list candidate/active instincts (first entries shown):

```bash
node dist/cli.js instinct --help
```

```text
Usage: anvil instinct <learn|list|add|promote|reject|enforce|remove|export|import> [options]
```

```bash
node dist/cli.js instinct list .
```

```text
inst-ff732cea60  candidate  97%  [git/git-convention]
    When writing a commit message: use Conventional Commits with a scope, e.g. `fix(api): handle empty body`
inst-41705047e9  candidate  92%  [code/git-cochange]
    When editing tests/dashboard-server.test.ts: also review src/core/dashboard-server.ts — they changed together in 7 of 7 commits
inst-307536dda6  candidate  75%  [frontend/git-cochange]
    When editing docs/ANVIL-CAPABILITY-ROADMAP.md: also review public/index.html — they changed together in 6 of 7 commits
...
```

Preview `anvil evolve` in safe dry-run mode (no files written unless `--write` is passed):

```bash
node dist/cli.js evolve .
```

```text
Evolved 0 active instincts into skills. Dry-run, use --write to persist.
```

## Subcommands and flags

| Command | Flags | Purpose |
|---|---|---|
| `anvil instinct learn [path]` | `--dry-run`, `--json` | Mine recent Git history for co-change and convention candidates |
| `anvil instinct list \| status [path]` | `--status STATUS`, `--global`, `--json` | List project or global instincts filtered optionally by status |
| `anvil instinct add [path]` | `--trigger TEXT`, `--action TEXT`, `--global` | Record a manual instinct rule |
| `anvil instinct promote <ID...> [path]` | `--enforce`, `--strict`, `--dry-run`, `--global`, `--json` | Activate `inst-<10-hex>` entries (and optionally compile Guard rules) |
| `anvil instinct reject <ID...> [path]` | `--global`, `--json` | Mark `inst-<10-hex>` entries rejected |
| `anvil instinct enforce [path]` | `<ID...>`, `--write`, `--strict`, `--dry-run`, `--global`, `--json` | Compile active instincts into Guard config (dry-run without `--write`) |
| `anvil instinct remove <ID> [path]` | `--global` | Delete one `inst-<10-hex>` entry |
| `anvil instinct export [path]` | `--global` | Print instincts as JSON to stdout |
| `anvil instinct import <FILE.json> [path]` | `--global` | Import instincts from a JSON file |
| `anvil evolve [path]` | `--write`, `--force`, `--global`, `--json` | Dry-run or write compiled skills from active instincts |

## Limitations

- `instinct` IDs follow `inst-[a-f0-9]{10}` for `promote`, `reject`, `enforce`, and `remove`; candidate instincts do not affect `evolve` or `enforce` until promoted to `active`.
- Both `anvil evolve` and standalone `anvil instinct enforce` stay dry-run unless `--write` is passed (`promote --enforce` writes unless `--dry-run` is added).
- `learn` relies on local Git commit history; repositories without commits yield no Git-derived habits.
