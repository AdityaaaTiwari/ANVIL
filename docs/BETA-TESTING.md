# External Beta Testing Script (30 Minutes)

Thank you for helping test ANVIL on a real repository outside our own machine. Follow this 30-minute walkthrough verbatim, note timestamps and any friction, and send back your notes using the [Beta Report issue form](../.github/ISSUE_TEMPLATE/beta-report.yml).

> **Important:** Make sure you run this on a repository where `git status` is clean so you can verify `anvil uninstall` leaves your repository and tool configs intact.

---

## Before You Start (2 minutes)

Check your environment:

```bash
node -v        # Requires Node.js >= 22
git status     # Should be clean
```

Pick one supported AI coding tool you already use on this machine: **Claude Code**, **Codex CLI**, **Cursor**, or **Gemini CLI**.

Before running `anvil install`, back up or check your existing config so you can verify restoration at the end:

```bash
# Claude Code (repo and/or global):
cat .claude/settings.json 2>/dev/null || echo "no local .claude/settings.json"
cat ~/.claude.json 2>/dev/null || echo "no global ~/.claude.json"

# Codex CLI (repo and/or global):
cat .codex/hooks.json 2>/dev/null || echo "no local .codex/hooks.json"
cat ~/.codex/config.toml 2>/dev/null || echo "no ~/.codex/config.toml"

# Cursor (repo):
cat .cursor/hooks.json 2>/dev/null || echo "no local .cursor/hooks.json"

# Gemini CLI (repo):
cat .gemini/settings.json 2>/dev/null || echo "no local .gemini/settings.json"
```

---

## Step 1 — Install & Connect Claude Code, Codex, Cursor, or Gemini CLI (5 minutes)

Run ANVIL via `npx` (or global install `npm i -g anvil-engineering-workbench`) inside your test repository root:

```bash
# Start a timer here for "Time to first gate"
npx -y anvil-engineering-workbench install . --hooks --target claude
# Or for Codex CLI / Cursor / Gemini CLI:
# npx -y anvil-engineering-workbench install . --hooks --target codex
# npx -y anvil-engineering-workbench install . --hooks --target cursor
# npx -y anvil-engineering-workbench install . --hooks --target gemini
```

Verify installation health:

```bash
npx -y anvil-engineering-workbench doctor .
npx -y anvil-engineering-workbench guard status .
```

If using Codex CLI, open Codex in the repo and accept the one-time `/hooks` trust prompt if prompted.

---

## Step 2 — Run Your First Static Gate (5 minutes)

Run ANVIL's static quality and security gate against your repository:

```bash
npx -y anvil-engineering-workbench gate .
```

Note your **Time to first gate** (elapsed minutes since Step 1). If your repo is large and has pre-existing findings, also try PR-diff mode:

```bash
npx -y anvil-engineering-workbench gate . --since HEAD~1
```

Notice whether any findings are false positives on clean code.

### Found a false positive?

`anvil gate` saves metadata about its latest findings locally in `.anvil/session/last-gate.json` (no source lines or evidence are stored). You can list the numbered findings and generate a prefilled GitHub issue URL in one command — nothing is sent until you submit the form in your browser:

```bash
npx -y anvil-engineering-workbench feedback --list .
npx -y anvil-engineering-workbench feedback 1 . --why "Safe internal helper, not user input"
```

By default `feedback` sends only the file extension and directory depth (pass `--include-path` to include the relative path), and never includes the flagged source line.

---

## Step 3 — Read & Understand a Failed Check (10 minutes)

Test both parts of ANVIL's failure reporting cleanly without leaving permanent changes:

### 3A. Trigger a deliberate policy failure in `anvil gate`

Create a disposable file triggering `ANVIL-R001` (`eval` on untrusted input) — and delete it immediately after reading the output:

```bash
printf 'export function runProbe(userInput: string) { return eval(userInput); }\n' > _anvil_beta_probe.ts
npx -y anvil-engineering-workbench gate . --diff
rm -f _anvil_beta_probe.ts
```

Check:
- Did `anvil gate . --diff` exit `1` and show clear `file:line`, rule ID, and actionable feedback?
- Was the failure message understandable without reading source docs?

### 3B. Dry-run Guard on a dangerous shell command

```bash
npx -y anvil-engineering-workbench guard check "rm -rf /"
echo "exit=$?"
```

Check that Guard prints `✗ deny` (`GUARD-RM-ROOT`) and exits with code `2`.

---

## Step 4 — Uninstall & Confirm Config Is Restored (8 minutes)

Remove all ANVIL registrations and hooks:

```bash
npx -y anvil-engineering-workbench uninstall .
```

Verify restoration cleanly:

```bash
git status --short
# Inspect the files you checked before Step 1:
# - Pre-existing hooks / settings should be preserved untouched
# - ANVIL-created empty files (.claude/settings.json, .codex/hooks.json, .cursor/hooks.json, .gemini/settings.json, .mcp.json, .anvil/) should be cleanly removed
```

Confirm your AI coding tool still starts normally after uninstall.

---

## What to Send Back

Open a [Beta Report issue](../.github/ISSUE_TEMPLATE/beta-report.yml) (or send these exact fields directly):

1. **OS** (macOS / Linux / Windows PowerShell / WSL2) & Node version
2. **Tool tested** (Claude Code, Codex CLI, Cursor, or Gemini CLI + version)
3. **Repo language & approximate size**
4. **Did `anvil install --hooks` succeed cleanly?** (Yes / Partial / No)
5. **False positives** seen during `gate` or `guard check` (do **not** paste real credentials!)
6. **Crashes, timeouts, or leftover config diffs** after `uninstall`
7. **Time to first gate** (minutes from Step 1 to Step 2)
8. **Any confusing output or documentation gaps**
