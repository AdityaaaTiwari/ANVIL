# `anvil review` and Staged Patch Commands (`patch-*`)

> **Index:** [Documentation Index](../README.md) · [Security Model](../security-model.md) · [Sandbox Commands](sandbox.md)

## What they do

ANVIL splits AI-assisted code review and patch application into explicit, non-destructive stages so neither a tool nor a reviewer accidentally mutates your working tree blindly:

1. `anvil review [path]` — runs deterministic heuristic triage over changed source files (or `--all`), optionally attaches AI suggestions with `--ai`, and saves an immutable review snapshot.
2. `anvil patch-check REVIEW_ID N` — dry-run validates whether suggestion `N` from review `REVIEW_ID` applies cleanly against current source hashes without editing files.
3. `anvil patch-approve REVIEW_ID N --reviewer NAME` — creates a signed/hashed human approval record capturing reviewer identity, expiration, patch SHA-256, and source SHA-256.
4. `anvil patch-stage APPROVAL_ID` — copies the approved patch into an isolated temporary workspace snapshot (`The original project file was not modified`).
5. `anvil patch-verify PATCH_STAGE_ID SCRIPT` — executes a project verification script (`test`, `lint`, `build`) against the staged temporary workspace (either on host or inside a pinned Docker container), then removes the temporary workspace.

## When to use them

- Run `anvil review` locally or in PR checks to triage modified files quickly and capture an inspectable snapshot (`review-history`, `review-show`, `review-compare`).
- Run `patch-check` -> `patch-approve` -> `patch-stage` -> `patch-verify` whenever testing an AI-proposed change safely in isolation before applying it to your repo.

## Examples (observed on this repository)

Run deterministic review against `HEAD~1`:

```bash
node dist/cli.js review . --base HEAD~1
```

```text
# ANVIL Code Review

- Scope: changed-files
- Files reviewed: 1
- Findings: 0 (high 0, medium 0, low 0)

## Findings
- No configured heuristic patterns detected.

## Files reviewed
- `tests/public-claims.test.ts`

## Method and limitations
- This is deterministic pattern-based triage, not an AI review, compiler analysis, or security audit.
- Findings are heuristic candidates and may be false positives; absence of findings does not prove correctness or safety.
- Review scope defaults to changed, non-deleted source files relative to the selected Git base. Use --all to scan the source tree.

Saved review: review-5eb95cf0-e1f7-4297-96cc-1e29831ce410
```

Inspect usage contracts for the patch workflow stages:

```bash
node dist/cli.js patch-check
# ANVIL patch validation failed: Usage: anvil patch-check REVIEW_ID SUGGESTION_NUMBER --path PROJECT

node dist/cli.js patch-approve
# ANVIL patch approval failed: Usage: anvil patch-approve REVIEW_ID SUGGESTION_NUMBER --reviewer NAME [--reason TEXT] --path PROJECT

node dist/cli.js patch-stage
# ANVIL patch staging failed: Usage: anvil patch-stage APPROVAL_ID --path PROJECT

node dist/cli.js patch-verify
# ANVIL staged verification failed: Usage: anvil patch-verify PATCH_STAGE_ID SCRIPT [--install-dependencies] [--sandbox-image IMAGE@sha256:DIGEST] [--require-rootless] [--profile balanced|hardened|rootless-required] [--policy POLICY.json] [--path PROJECT]
```

## Commands and flags

| Command | Required Arguments | Key Flags |
|---|---|---|
| `anvil review [path]` | — | `--base REF` (default `HEAD`), `--all`, `--ai` (requires `ANVIL_API_KEY` or `OPENAI_API_KEY`), `--path DIR`, `--json` |
| `anvil patch-check REVIEW_ID N` | `REVIEW_ID`, `N` | `--path PROJECT` (exits `1` if status is not `applicable`) |
| `anvil patch-approve REVIEW_ID N` | `REVIEW_ID`, `N`, `--reviewer NAME` | `--reason TEXT`, `--path PROJECT` |
| `anvil patch-stage APPROVAL_ID` | `APPROVAL_ID` | `--path PROJECT` |
| `anvil patch-verify STAGE_ID SCRIPT` | `STAGE_ID`, `SCRIPT` | `--install-dependencies`, `--sandbox-image IMAGE@sha256:DIGEST`, `--require-rootless`, `--profile balanced\|hardened\|rootless-required`, `--policy POLICY.json`, `--path PROJECT` |

## Limitations

- `--ai` in `anvil review` calls `OpenAICompatibleProvider` using `ANVIL_API_KEY` (or `OPENAI_API_KEY`) alongside optional `ANVIL_MODEL` (default `gpt-4.1-mini`) and `ANVIL_BASE_URL` (default `https://api.openai.com/v1`), failing if neither key is set.
- `patch-approve`, `patch-stage`, and `patch-verify` enforce hash/expiration integrity and **never overwrite tracked workspace files** directly.
- Without `--sandbox-image IMAGE@sha256:DIGEST`, `patch-verify` runs `SCRIPT` in a temporary directory on the **local host** rather than an OS/container sandbox; passing `--require-rootless`, `--profile`, or `--policy` requires `--sandbox-image` pinned by `sha256` digest.
