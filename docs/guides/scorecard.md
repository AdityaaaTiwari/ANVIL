# `anvil scorecard` (`anvil harness-audit`)

> **Index:** [Documentation Index](../README.md) · [Universal AI Tool Installer](../install.md) · [Shield Guide](shield.md)

## What it does

`anvil scorecard` (also invoked via its alias `anvil harness-audit`) computes a deterministic `0`–`90` repository readiness scorecard across 9 equal-weighted categories (`0`–`10` points each): Harness install, Harness coverage, Security posture, Runtime guards, Quality gates, Project context, Memory persistence, Continuous learning, and CI integration. Every awarded point is backed by files on disk, and missing points produce prioritized remediation actions.

## When to use it

- After onboarding a repository with `anvil install` to see which safety layers (guards, CI gates, memory, instincts) are active.
- In CI or repository health checks with `--min <PERCENT>` to enforce a minimum readiness baseline.
- With `--verbose` to audit exact evidence lines and missing-point actions per category.

## Examples (observed on this repository)

```bash
node dist/cli.js scorecard .
```

(Running `node dist/cli.js harness-audit .` produces the exact same output.)

```text
ANVIL harness scorecard — 73/90 (81%, grade B)

  Harness install        █████████░  9/10
  Harness coverage       ██████████ 10/10
  Security posture       ███████░░░  7/10
  Runtime guards         ██████████ 10/10
  Quality gates          ██████████ 10/10
  Project context        ███████░░░  7/10
  Memory persistence     ███████░░░  7/10
  Continuous learning    ███░░░░░░░  3/10
  CI integration         ██████████ 10/10

Top actions:
  1. Record what a session learned: `anvil memory add --kind lesson --content "..."`.
  2. Run `anvil inspect` or open a setup PR to generate a project skill from the repo.
  3. End sessions with `anvil memory add --kind handoff` (the stop hook does this automatically).
  4. Review 2 medium Shield finding(s); `anvil shield --fix` repairs the fixable ones.
  5. Use `--profile standard` for the full reviewer and planner set.
```

## Flags

| Flag | Description |
|---|---|
| `[path]` | Project directory to evaluate (default `.`) |
| `--path DIR` | Alternate flag form to specify project directory |
| `--min PERCENT` | Exit with status code `4` if overall percentage is strictly less than `PERCENT` |
| `--verbose` | Show per-category `+N` evidence lines and `→` remediation actions |
| `--json` | Output the structured `Scorecard` JSON object |
| `--markdown` | Render the scorecard and evidence table as Markdown |
| `--help`, `-h` | Show usage help |

## Limitations

- Failing `--min PERCENT` sets exit code `4` (rather than `1`); scripts checking threshold failures must check for non-zero / code `4`.
- Scores disk artifacts deterministically (`.anvil/`, harness directories, Shield findings, `.github/workflows/`); it does not test runtime agent quality or execute project tests.
- Maximum score is fixed at `90` across the 9 categories (grade thresholds: `>= 90%` A, `>= 75%` B, `>= 60%` C, `>= 40%` D, `< 40%` F).
