# Learn from a fix

`anvil learn` turns a fix and its reproducible check into a workspace skill. Use the test that failed before the fix.

```sh
anvil learn --title "Retries send twice" --problem "Retries duplicate completed requests" \
  --fix "Reuse the original request identifier" --verify "npm test -- retry" \
  --evidence tests/retry.test.ts .
anvil learn --list .
anvil learn --recheck retries-send-twice .
```

The verification command runs once through the same host shell runner as `anvil loop --check`, in the project with `CI=1` and a ten-minute timeout. Use `--timeout SECONDS` to change the timeout. A nonzero exit or timeout prints the last 20 output lines and exits 1 without saving a skill. `--unverified` explicitly saves the lesson marked unverified regardless of the check result.

ANVIL writes `.claude/skills/<name>/SKILL.md` with a lowercase name of at most 48 characters, a one-line use description of at most 160 characters, and Problem, Fix, and How to check sections. Frontmatter records the latest verification status and time, check command, short HEAD SHA or `none`, and relative evidence paths. Repeat `--evidence` for multiple files. ANVIL refuses unsafe paths, symlinks in the skill path, recognized secrets in the supplied fields, and lessons over 2,000 characters.

An existing name requires `--update`. A differently named learned skill with at least 80% normalized word overlap in its description requires `--force`.

`--list` shows learned skills and their verification status. `--recheck [name] [path]` explicitly runs the saved commands for one or all learned skills in a project you trust. It updates only `verified` and `verifiedAt`. A failed check marks the skill stale and exits 1. A skill with no saved verify command is skipped. All three modes accept `--json`.

With `/learn`, the agent proposes up to three lessons and waits for your approval. Approved lessons without a reproducible check go to ANVIL memory.

## Security scan

`/security-scan` reports `anvil agent-security . --global` and `anvil shield .` findings before the reviewer pass. The agent audit checks supported workspace and user-level configuration and shows the first finding to fix. A critical finding exits 2; add `--strict` to also exit 1 on high findings. Secret values are never printed. `anvil learn --recheck` prints each stored check command before it runs it; treat learned skill files like `package.json` scripts and review new ones first.
