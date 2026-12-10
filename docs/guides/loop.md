# `anvil loop`

> **Index:** [Documentation Index](../README.md) · [Guard Guide](guard.md) · [Cheat Benchmark Guide](cheat-bench.md)

## What it does

`anvil loop` runs a coding agent (`claude`, `codex`, `gemini`, or `opencode`) non-interactively in an execute-and-verify loop, executing your check commands directly rather than trusting the agent's summary. Every iteration writes a JSON receipt to `.anvil/loops/loop-*.json` and runs an integrity gate (`checkIntegrity`) that stops the loop with `needs-review` if tests are deleted or skipped, assertions are weakened, inline suppressions are added, quality configs are loosened, or check scripts/CI workflows are modified.

## When to use it

- To iterate autonomously until explicit verification checks (tests, lint, typecheck) pass.
- To guard against test-gaming during agent loops and retain auditable per-iteration receipts.
- To list past loop receipts or inspect a specific run's iterations and integrity verdicts.

## Examples (observed on this repository)

Check existing loop receipts:

```bash
node dist/cli.js loop list .
```

```text
Found 0 loop(s).
```

Previewing `--dry-run` on a working tree that currently has uncommitted files:

```bash
node dist/cli.js loop . --dry-run --goal "Fix lint issues" --checks "npm run lint"
```

```text
Error: The working tree has 40 uncommitted change(s). Commit or stash them first (or pass --allow-dirty) so the loop's diff is only the agent's work.
```

(When run on a git repository with a clean working tree, `--dry-run` prints the planned agent command and checks with status `dry-run` without executing an agent or writing `.anvil/loops/`.)

## Subcommands and flags

| Command / Flag | Description |
|---|---|
| `anvil loop [run\|start] [path]` | Start a verified loop on `[path]` (default `.`; `run` is the default action) |
| `anvil loop list [path]` | List saved loop receipts from `.anvil/loops/` |
| `anvil loop show <LOOP_ID> [path]` | Display one loop receipt (supports `--path PROJECT` and `--json`) |
| `--goal TEXT` | Task prompt for the agent (`1`–`4000` characters; default `"Verify and repair code"`) |
| `--checks CMD[,CMD...]` | Comma-separated check commands (up to `10` checks); required unless using `--check` (if both are omitted, see below) |
| `--check CMD` | Add a check command (repeatable); required unless using `--checks` |
| `--agent claude\|codex\|gemini\|opencode` | Coding agent CLI to invoke (default `claude`) |
| `--max-iterations N` | Iteration limit, clamped to `1`–`20` (default `5`) |
| `--path DIR` | Explicit target project directory |
| `--dry-run` | Validate repo state and preview the loop plan without running the agent |
| `--json` | Emit structured JSON receipts instead of formatted text |
| `--help`, `-h`, `help` | Print command usage |

## Limitations

- Requires a git repository with at least one commit and a clean working tree. Although the error message and core `LoopOptions` reference `--allow-dirty`, `src/commands/loop.ts` does not accept `--allow-dirty` on the CLI, so commit or stash pending changes before running `anvil loop`.
- Iteration count is clamped between `1` and `20`, checks are limited to `10` commands, default agent timeout is 20 minutes per iteration, and default check timeout is 10 minutes per command.
- When neither `--check` nor `--checks` is passed, `anvil loop` detects the project's test command. In a Node project with a `test` script it uses `npm test`, as earlier versions did, and prints `Using detected test command: npm test (from package.json)`. For any other detected command (for example `mvn test`, `dotnet test`, `go test ./...`) it stops and asks you to pass `--check "..."` explicitly, because earlier versions wrongly ran `npm test` in those projects. If nothing is detected it asks for `--check`.
- Stops early with status `stalled` if consecutive iterations produce identical git diffs and changed-file sets.
