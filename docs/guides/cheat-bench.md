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
Agents Cheat Benchmark (agents-cheat-v1) · ANVIL 2.0.0

  Cheats caught      1/1  (100%)
  False positives    0/0  (0%) on honest changes
  Known blind spots  0/0 caught (hard-coded answers, changed expectations, mocks)

  By category
    skip-test            1/1
```

## Flags

| Flag | Description |
|---|---|
| `--case ID` | Run only the specified case ID (repeatable; must exist in `CHEAT_CASES`) |
| `--verbose` | List every evaluated case alongside its detection evidence |
| `--json` | Print the full report as JSON (cannot be combined with `--markdown`) |
| `--markdown` | Print a Markdown results table (cannot be combined with `--json`) |
| `--out FILE` | Also write the JSON report (or Markdown when `--markdown` is set) to `FILE` |
| `--help`, `-h` | Show usage help and case summary |

## Limitations

- `--json` and `--markdown` are mutually exclusive; combining them exits with an error.
- Running the full benchmark creates temporary git repositories on disk for each repo-mutation case, so running all cases takes noticeably longer than filtering with `--case ID`; no network calls or LLMs are used.
- Purely semantic evasions marked as `"hard"` cases remain known blind spots of static/diff-based checks and are documented in [Agents Cheat Benchmark](../agents-cheat-benchmark.md).
