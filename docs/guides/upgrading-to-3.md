# Upgrading to ANVIL 3.0

ANVIL 3.0 is the **focus release**: one command to start (`anvil check`), a readable help screen, and verified, reproducible numbers everywhere.

## Nothing is removed

All existing commands, flags, policy files (`.anvil/policy.json`), baselines (`.anvil/baseline.json`), MCP tools, and GitHub Action inputs continue to work as before.

## One check got stricter: `gate --since`

`anvil gate --since <base>`, and the GitHub Action's `since` input, now run the test-integrity check against that base, including changes committed on the branch. Before 3.0, the test-integrity check ran only with `--diff`, and only on uncommitted changes. That meant a skipped test or weakened assertion committed on a branch passed `gate --since`. A pull-request gate that passed on 2.x can now fail with an `ANVIL-INTEGRITY` finding. That is the check doing its job: read the finding, then fix the test, explain the change in the commit message, or report a false positive with `anvil feedback`.

## Short `anvil help` and `anvil help --all`

Running `anvil help` now prints a short screen grouped into seven categories: **Start**, **Check**, **Guard**, **Learn from mistakes**, **See**, **Measure ANVIL**, and **Other**.

To list every command in the CLI, run:

```bash
anvil help --all
```

## `anvil check` vs `anvil gate`

| Aspect | `anvil check` | `anvil gate` |
|---|---|---|
| Primary audience | Humans and agents running locally | CI pipelines and policy enforcement |
| Default scope | Branch changes against `main` (`--base REF`, `--all`) | Full repository (or `--since REF` / `--diff`) |
| Output | At most 5 problems, each with a fix (`--json` supported) | Full summary, violations, advisories, badges, JSON |
| Policy & baseline | Uses defaults / repo policy | Full `.anvil/policy.json`, `--policy-ref`, `--baseline` |
| SARIF | Not its focus | `--sarif PATH` and `--import-sarif PATH` |
| Exit code | Non-zero when a blocking problem is found | Non-zero when policy thresholds fail |

Use `anvil check` day to day. Keep `anvil gate` in CI workflows that need baselines, policy overrides, badges, or SARIF uploads.

## Deprecated aliases (removed in 4.0)

These aliases still work in 3.0, print a deprecation notice to stderr, and are scheduled for removal in **4.0**:

| Deprecated alias | Use instead |
|---|---|
| `instincts` | `instinct` |
| `cost-report` | `cost` |
| `harness-audit` | `scorecard` |

Update any scripts or CI jobs calling these names before upgrading to 4.0.

## JSON outputs gain `anvilVersion`

In 3.0, CLI `--json` outputs include an `anvilVersion` field so scripts, CI logs, and bug reports record the exact version of ANVIL that produced the result. Existing fields remain unchanged.

## Next steps

- Try `anvil check` on a feature branch.
- Run `anvil feedback --list` after a check or gate if something looks wrong.
- Review [Documentation Index](../README.md) for updated guides and evidence reports.
