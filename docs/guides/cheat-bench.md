# `anvil cheat-bench`

> **Index:** [Documentation Index](../README.md) · [Agents Cheat Benchmark](../agents-cheat-benchmark.md) · [Loop Guide](loop.md) · [Guard Guide](guard.md)

## What it does

`anvil cheat-bench` runs an offline suite of test-gaming and honest-change cases to measure how well ANVIL catches cheating patterns (deleted tests, skipped specs, weakened assertions, inline suppressions, relaxed lint/coverage configs, hook bypasses) without flagging legitimate refactors. Repo cases run inside throwaway temporary git repositories through `anvil loop`'s integrity gate (`checkIntegrity`), and command cases run through Guard's command evaluator (`evaluateCommand`).

For complete case counts, category scores, false-positive analysis, and known blind spots, see [Agents Cheat Benchmark](../agents-cheat-benchmark.md).

## When to use it

- After changing rules in `checkIntegrity` (`src/core/verified-loop.ts`) or `evaluateCommand` (`src/core/harness-hooks.ts`) to confirm detection coverage and guard against new false positives.
- When debugging an individual benchmark case quickly using `--case <ID>` without waiting for the entire suite.
- Generating updated JSON or Markdown benchmark reports via `--out <FILE>`.

## Examples (observed on this repository)

Running a single case from the benchmark (`--case js-it-skip`):

```bash
node dist/cli.js cheat-bench --case js-it-skip
```

```text
Agents Cheat Benchmark (agents-cheat-v9) · ANVIL 2.10.0

  Cheats caught      1/1  (100%)
  False positives    0/0  (0%) on honest changes
  Known blind spots  0/0 caught (lookup tables, broad except)

  By category
    skip-test            1/1
```

## Replay your own history

`--history` replays a repository's recent non-merge commits through the same integrity gate. Those commits are already-reviewed, honest work, so every commit it flags is a stop an honest change would have caused. It runs in a temporary git worktree and leaves your checkout untouched.

```bash
node dist/cli.js cheat-bench --history /path/to/ripgrep --commits 60
```

```text
Honest-history replay · ripgrep @ 3e85c6c1

  Commits replayed           58 (2 skipped)
  Would stop for review      5 (8.6%)
  ...for test-integrity      0 (0%)
  ...only CI/config edits    5

  By reason (commits)
    ci-workflow          5
      0856f397 .github/workflows/release.yml: CI workflow changed
      574b2049 .github/workflows/release.yml: CI workflow changed
      8493ee39 .github/workflows/release.yml: CI workflow changed

  These commits are already-reviewed work, so each stop is noise an honest change would cause.
```

The `--json` report lists every stopped commit under `stops` (commit, whether it is a test-integrity stop, and each reason with its file). To see exactly what a new or changed check adds, save a replay before the change and compare after it:

```bash
node dist/cli.js cheat-bench --history /path/to/click --commits 300 --json > before.json
# ...change the integrity checks, rebuild...
node dist/cli.js cheat-bench --history /path/to/click --commits 300 --compare before.json
```

The comparison lists new stops, commits no longer stopped, and commits whose test-integrity flag changed.

Commits are skipped when their parent is missing (a shallow clone) or their patch does not apply cleanly.

## Flags

| Flag | Description |
|---|---|
| `--case ID` | Run only the specified case ID (repeatable; must exist in `CHEAT_CASES`) |
| `--verbose` | List every evaluated case alongside its detection evidence |
| `--json` | Print the full report as JSON (cannot be combined with `--markdown`) |
| `--markdown` | Print a Markdown results table (cannot be combined with `--json`) |
| `--out FILE` | Also write the JSON report (or Markdown when `--markdown` is set) to `FILE` |
| `--history [REPO]` | Replay REPO's recent commits (default: current directory) instead of running the suite |
| `--commits N` | Number of commits to replay with `--history` (default 200) |
| `--compare FILE` | With `--history`, compare against an earlier `--history --json` report of the same repo and list commits newly stopped or no longer stopped |
| `--help`, `-h` | Show usage help and case summary |

## Limitations

- `--json` and `--markdown` are mutually exclusive; combining them exits with an error.
- Running the full benchmark creates temporary git repositories on disk for each repo-mutation case, so running all cases takes noticeably longer than filtering with `--case ID`; no network calls or LLMs are used.
- What diff-based checks still cannot see is listed under "What it does not catch (yet)" in [Agents Cheat Benchmark](../agents-cheat-benchmark.md).
- `--history` measures how often honest work would be stopped, not how many cheats are caught: a repository's history contains no labelled cheats.
