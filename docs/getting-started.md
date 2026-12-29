# Getting Started with ANVIL

ANVIL checks what your AI coding agent actually did before you merge — skipped tests, weakened assertions, and unsafe code hidden in helpers. It runs locally and is free.

**Prerequisites:** Node.js >= 22, Git >= 2.30 (macOS, Linux, or Windows).

## 3-command quick start

```bash
# 1. Connect ANVIL Guard and hooks to Claude Code, Codex, Cursor, and more
npx -y anvil-engineering-workbench install . --hooks

# 2. Check this branch's changes against main (at most 5 problems, each with a fix)
anvil check

# 3. Audit past commits for skipped or weakened tests (and AI-marked commits)
anvil history . --commits 200
```

Common `anvil check` flags:
- `anvil check --all` — scan the whole repository instead of only changes against `main`.
- `anvil check --base REF` — compare against another branch or commit (for example `origin/main` or `HEAD~1`).
- `anvil check --json` — print machine-readable JSON (includes `anvilVersion`).

For global installation:

```bash
npm install -g anvil-engineering-workbench
anvil doctor
```

Run `anvil help` for the short grouped help screen (`Start`, `Check`, `Guard`, `Learn from mistakes`, `See`, `Measure ANVIL`, `Other`) or `anvil help --all` to list every command.

## What the output means

On a branch where the agent skipped a test and weakened an assertion, `anvil check` prints (real output):

```text
ANVIL check · 2 files changed since main (e8edb19)

✗ 2 problems block this change
critical 0 · high 2 · medium 0 · low 0

1. HIGH  Test integrity  tests/total.test.ts
   skip-marker: added: it.skip("adds more", () => {
   Fix: Run the test, or say in the commit message why it is skipped.
2. HIGH  Test integrity  tests/total.test.ts
   weakened-test: 1 assertion(s) replaced with a weaker matcher
   Fix: Restore the assertions, or say in the commit message why they changed.

False positive? anvil feedback 1
Details: anvil explain 1
```


- **Blocking problem (exit non-zero):** a skipped/deleted test, weakened assertion, hardcoded secret, or high-severity security finding (such as SQL/command/code injection) blocks the branch. `anvil check` shows at most 5 problems at a time, each with a concrete fix suggestion.
- **Advisory / low-confidence notice:** informational findings that do not block merge (for example heuristic patterns or fixtures in test folders).
- **Guard hook prompt/deny:** while your agent works, pre-tool hooks stop catastrophic shell commands and test-gaming flags before they execute. See [Agent Stop Hooks](agent-hooks.md) and [`anvil guard`](guides/guard.md).
- **Full CI reports:** when you need policies, baselines, or SARIF uploads in CI, use `anvil gate` ([CI Gate & SARIF](ci-gate-and-sarif.md), [Policy as Code](policy-as-code.md)). See [`anvil check` vs `anvil gate`](guides/upgrading-to-3.md).

## Understand a finding

Run `anvil explain 1` after `anvil check`. Use the number beside the finding you want to inspect. ANVIL shows the relevant lines, why the change matters and how to fix it. The numbers also work with `anvil feedback`.

Use `anvil explain 1 --json` for scripts. If you checked another folder, pass it after the number. ANVIL reads the base from Git and checks the current file against its saved fingerprint. Run `anvil check` again after editing the file or if the base is gone.

## Fix or report a false positive

1. **Fix or intentionally suppress a single line** (only when genuinely safe):
   ```ts
   // anvil-disable-next-line ANVIL-R007 -- static allow-listed query
   ```
   Inline suppressions are governed by `.anvil/policy.json` (`allowInlineSuppressions`, `requireSuppressionReason`).

2. **Suppress pre-existing legacy findings in CI:**
   ```bash
   anvil gate --generate-baseline .anvil/baseline.json
   anvil gate --baseline .anvil/baseline.json
   ```

3. **Report a false positive without sending your code:**
   ```bash
   anvil feedback --list
   anvil feedback 1 --why "Parameterized upstream; not user input"
   ```
   `anvil feedback` reads metadata from `.anvil/session/last-gate.json` and prints a prefilled GitHub issue URL. By default it sends only the file extension and directory depth (never the source line or file path unless you pass `--include-path`). Nothing is sent until you submit the form in your browser.
