# CI Quality Gate & SARIF Integration Guide

ANVIL provides a deterministic, zero-configuration CI/CD quality gate designed to run in GitHub Actions, GitLab CI, or local pre-commit hooks. It guarantees that AI coding assistants and developers adhere to security policies, do not leak credentials, and do not introduce unreviewed high-risk patterns.

---

## 10-Line Copy-Paste GitHub Actions Workflow

Add `.github/workflows/anvil-gate.yml` to your repository:

```yaml
name: ANVIL Quality & Security Gate
on: [push, pull_request]

jobs:
  gate:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
      pull-requests: write
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@39370e3970a6d050c480ffad4ff0ed4d3fdee5af # v4.1.0
        with: { node-version: 20 }
      - name: Run ANVIL Gate (PR-Diff Mode)
        run: npx -y anvil-engineering-workbench gate . --since origin/${{ github.base_ref || 'main' }} --sarif gate.sarif
      - name: Upload SARIF to GitHub Code Scanning
        uses: github/codeql-action/upload-sarif@48ab28a6f5dab2a823c7a4007679df8b12c38da7 # v3.28.0
        if: always()
        with: { sarif_file: gate.sarif }
```

---


## What a green result covers

The same change gets the same answer from every entry point. What each one looks at:

| Entry point | Whole project | Changed tests, CI files and policy |
| --- | --- | --- |
| `anvil check` | no, only the change | yes, against the base branch |
| `anvil check --staged`, and the hook from `anvil hook install` | no, only what the next commit changes | yes, against the last commit |
| `anvil gate .` | yes | **no**, and it says so: a weakened test passes |
| `anvil gate . --tests-since <base>` | yes | yes |
| The GitHub Action on a pull request | yes | yes. It finds the base itself and gets the missing history |

- **No base in the Action:** it prints the warning "TEST CHANGES NOT CHECKED" and goes on. `require-base: "true"` fails the job instead. `test-changes: "false"` turns the comparison off.
- **A required answer that is missing is a failure:** with `mutate-min` or `prove-required: "true"`, the job also fails when there is no answer, for example without a test runner.
- **Nothing to check is not a pass:** an empty folder, or nothing staged, prints "nothing was checked".

With `--json`, `check`, `gate` and `mutate` return the same `decision` object:

```json
{
  "schema": "anvil-decision/v1",
  "command": "gate",
  "outcome": "pass",
  "enforced": true,
  "reason": "No rule of the policy was broken.",
  "scope": { "kind": "project", "base": null, "files": 412 },
  "testChanges": "not-checked",
  "testsRan": false,
  "policy": "default"
}
```

`outcome` is `pass`, `fail`, `no-answer` or `nothing`. `testChanges` is `checked`, `not-checked` or `off`. `enforced` is false when the exit code does not follow the outcome: `anvil mutate` without `--min` only informs. For a required check, ask for `"outcome": "pass"` **and** `"testChanges": "checked"`.

## Key CI Modes & Capabilities

### 1. PR-Diff Mode (`--since <ref>`)
In pull requests, failing on pre-existing legacy issues stops development. Pass `--since origin/main` to only fail on files modified in the PR:
```bash
npx anvil-engineering-workbench gate . --since origin/main --sarif gate.sarif
```
- Untouched legacy files are marked as `suppressedByDiff` in the summary.
- New secrets or high-severity vulnerabilities introduced by the PR will immediately fail the gate (exit code `1`).
- Working-tree diff gates (`--diff` and agent stop hooks) also run ANVIL's test-integrity checks against `HEAD`, emitting high-severity `ANVIL-INTEGRITY` findings (`category: "test-integrity"`) on test tampering and non-blocking advisory notices on scope-only CI/config edits. Control this via top-level `"integrity": "block" | "warn" | "off"` (default `"block"`) and `"allowIssueLinkedSkips": true | false` (default `false`, added in 2.5.0 for skips tied to an issue URL or ticket ID) in `.anvil/policy.json`.

- With `--since`, the gate compares the base and working policies and applies the stricter settings. Leave the Action's `policy-file` unset for this behavior. See [branch policy precedence](policy-as-code.md#branch-policy-precedence).
- [Safeguard integrity](safeguard-integrity.md) covers CI, test narrowing, application protections, migrations and infrastructure. Diff-based integrity checks include removals even in changed-lines mode.

For ordinary scanner findings, add `--changed-lines` to go one step further: in a changed file, only findings on lines the PR added or modified count. A one-line fix to an old file no longer fails because of an old finding ten lines away, while anything the PR writes is still checked (untracked files count in full). Findings that were left out are counted in `suppressedByDiff` and named in a warning. Set `"changedLinesOnly": true` under `quality` in `.anvil/policy.json` to make it the default.
```bash
npx anvil-engineering-workbench gate . --since origin/main --changed-lines --sarif gate.sarif
```

### 2. Multi-Tool SARIF Aggregation (`--import-sarif <path>`)
ANVIL acts as the unified gatekeeper, aggregating findings from external linters like Semgrep, CodeQL, or Snyk under one policy:
```bash
# 1. Run external tools
semgrep --config auto --sarif -o semgrep.sarif .

# 2. Let ANVIL evaluate both native checks AND Semgrep in one unified policy gate:
npx anvil-engineering-workbench gate . --import-sarif semgrep.sarif --sarif combined.sarif
```

### 3. Automated PR Comments with GitHub CLI
Post a clean summary directly to the PR:
```yaml
      - name: Comment on PR
        if: failure() && github.event_name == 'pull_request'
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          gh pr comment ${{ github.event.pull_request.number }} --body "### ❌ ANVIL Quality Gate Failed
          ANVIL detected blocking policy violations or unhandled secrets in modified files.
          Please check the **Security** tab for detailed line annotations."
```

### 4. Content-Hashed Baseline Snapshot
For large legacy projects adopting ANVIL for the first time:
```bash
# Generate baseline snapshot of existing findings
npx anvil-engineering-workbench gate . --generate-baseline .anvil/baseline.json

# Enforce gate with baseline (new findings fail, old findings pass)
npx anvil-engineering-workbench gate . --baseline .anvil/baseline.json
```
Fingerprints use SHA-256 hashes of snippet contents so line insertions/deletions above a finding do not invalidate the baseline.

---

## Exit Codes

| Exit Code | Meaning |
|---|---|
| `0` | Gate passed: all policy thresholds and security checks satisfied. |
| `1` | Gate failed: critical/high vulnerabilities, hardcoded secrets, or policy violations detected. |

---

## Observed Run on This Repository

Running against `D:\ANVIL`:

```bash
node dist/cli.js gate .
```

```text
# ANVIL CI Quality & Security Gate
Target: D:\ANVIL
Status: PASSED
Policy: D:\ANVIL\.anvil\policy.json

Findings Summary:
  Critical: 0
  High:     0
  Medium:   1
  Low:      40
  Inline suppressions:   13
  Advisory (low confidence): 33

Advisory Notices:
  ⚠ 33 heuristic finding(s) with confidence below 'medium' were demoted to non-blocking advisory notices.

✓ Gate passed: all policy thresholds satisfied.
```

## CLI Options Reference

| Flag | Description |
|---|---|
| `--sarif <PATH>` | Export active findings as OASIS SARIF v2.1.0 JSON |
| `--policy <PATH>` | Path to custom policy JSON (defaults to `.anvil/policy.json` when present) |
| `--policy-ref <REF>` | Load policy JSON from a Git ref (for example `origin/main`, `HEAD~1`) to prevent PRs from silently weakening thresholds |
| `--baseline <PATH>` | Suppress findings matching fingerprints in a baseline JSON snapshot |
| `--generate-baseline <PATH>` | Write current active findings as a baseline JSON snapshot |
| `--since <REF>` | Evaluate only files modified relative to Git revision `REF` |
| `--diff` | Evaluate only modified files in the current working tree vs `HEAD` |
| `--changed-lines` | With `--since` or `--diff`, count only findings on lines the change added or modified |
| `--min-confidence <high\|medium\|low>` | Minimum rule confidence that counts toward blocking thresholds (default: `medium`) |
| `--import-sarif <PATH>` | Ingest external SARIF v2.1.0 findings (repeatable flag) |
| `--supply-chain` | Include deep `node_modules` supply-chain and binary spoofing checks |
| `--skip-agent-config` | Skip Shield checks on AI harness configs (`AGENTS.md`, Claude hooks, `.mcp.json`) |
| `--fail-on-warnings` | Treat medium-severity findings as blocking policy failures |
| `--json` | Output full JSON gate summary, counts, and findings |
| `--help`, `-h`, `help` | Print gate CLI help |

## Limitations

- Git-based diff flags (`--since`, `--diff`, `--policy-ref`) require a valid Git repository and accessible ref (in shallow CI clones, pass `fetch-depth: 0` on `actions/checkout`).
- Static secret, config, and pattern checks remain heuristic: passing `anvil gate` does not replace unit/integration test execution or dependency runtime testing.
- Findings below `--min-confidence` (default `medium`) are demoted to non-blocking advisory notices unless `--min-confidence low` is requested.
