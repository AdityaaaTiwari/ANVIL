# Agent Stop Hooks (`anvil install --hooks`)

ANVIL can automatically gate an AI coding agent's changes right when the agent signals that it has finished working, preventing regressions and policy violations from ever being presented as "done".

With `anvil install --hooks`, ANVIL registers a native stop hook with Claude Code, Cursor, Codex and Gemini CLI (together with the Guard hook that checks commands before they run; see [Tool compatibility](compatibility.md) for which tool gets what). When the agent attempts to stop or declare victory, the hook runs `anvil gate --diff` against the active working-tree changes relative to `HEAD`, running both static policy rules and ANVIL's test-integrity checks (`ANVIL-INTEGRITY`). If policy violations, vulnerabilities, or test tampering are found, the hook intercepts completion, names the affected files and kinds, and asks the agent to fix or explain them before finishing.

---

## 🔄 The Verification Flow

```text
[ AI Agent writes code ]
          │
          ▼
[ Agent attempts to complete/stop ]
          │
          ▼
[ ANVIL Stop Hook intercepts event ]
          │
   Runs: anvil gate --diff
          │
          ├──> [ PASSED ] ──> Agent completes silently and exits
          │
          └──> [ FAILED ] ──> Intercepts stop event:
                              - Lists top 10 blocking findings (critical/high/medium + test-integrity)
                              - Shows exact file:line locations, rule IDs, and test-integrity kinds
                              - Instructs agent to fix violations, or explain/undo test changes
                              - Agent resumes work and self-heals
```

---

## ⚡ Installation

Install stop hooks alongside MCP server registration in your repository:

```bash
# Register MCP servers and configure Guard + stop hooks for Claude Code, Cursor, Codex and Gemini CLI
npx -y anvil-engineering-workbench install . --hooks
```

To scope to specific tools:
```bash
# Install hooks only for Cursor and Claude Code
anvil install . --hooks --target claude,cursor
```

---

## 🧪 Test-Integrity Checks in the Stop Gate

Every diff-scoped gate (`anvil gate --diff` and every agent stop hook) runs ANVIL's test-integrity engine (`checkIntegrity`) on working-tree changes against `HEAD`:

- **What fails (`ANVIL-INTEGRITY`, severity `HIGH`, category `test-integrity`):** Deleted or moved-out test files, skip markers (`test.skip`, `it.only`, `@pytest.mark.skip`, `t.Skip`, `#[ignore]`), weakened/commented/swallowed assertions, inline lint/type suppressions, unbacked snapshot/golden edits, stubbed/mocked units under test, special-cased constants/tables, and removed expected errors.
- **Scope-only edits stay advisory:** Changes limited to CI workflows (`ci-workflow`), quality/test runner configs (`quality-config`), or `package.json` scripts (`package-scripts`) are logged as non-blocking advisory notices rather than failing the gate.
- **Explain-or-undo feedback:** When `ANVIL-INTEGRITY` blocks, the stop hook names each affected file and integrity kind and instructs the agent: *"If this change is intended (for example the task asked you to change the test), say so explicitly in your final answer; otherwise undo it."* Because the loop guard allows the follow-up stop (`stop_hook_active: true`), intended test changes are never trapped.
- **Per-repo override (`.anvil/policy.json`):** Set top-level `"integrity"` to `"block"` (default), `"warn"` (advisory notice without blocking), or `"off"` (skip integrity checks in diff gates and stop hooks). Since ANVIL 2.5.0, you can also set `"allowIssueLinkedSkips": true` to permit skip annotations that cite an explicit issue URL or ticket ID:

```json
{
  "version": 1,
  "integrity": "block",
  "allowIssueLinkedSkips": false
}
```

---

## 🛠️ Supported Tools & Hook Configurations

| Tool | Hook Location | Trigger & Protocol |
|---|---|---|
| **Claude Code** | `.claude/settings.json` (`hooks.Stop`) | Fires on agent `Stop` event. Responds with `{ "decision": "block", "reason": "<feedback>" }`. |
| **Cursor** | `.cursor/hooks.json` (`hooks.stop`) | Fires on agent completion event. Responds with `{ "followup_message": "<feedback>" }`. |
| **Codex** | `.codex/hooks.json` (`Stop`) | Fires when the agent finishes. Codex asks you to trust project hooks once with `/hooks`. |
| **Gemini CLI** | `.gemini/settings.json` (`hooks.AfterAgent`) | Fires after the agent's turn. |
| **Every other tool** (Copilot, Windsurf, Antigravity, OpenCode, …) | `.git/hooks/pre-commit` | No native ANVIL stop hook. Check every commit with `anvil hook install` (it runs `anvil check --staged`), or in CI with the GitHub Action. |

### Preserves Existing Hooks
ANVIL's installer safely merges into `.claude/settings.json`, `.cursor/hooks.json`, `.codex/hooks.json` and `.gemini/settings.json` without modifying or removing any existing user hooks.

---

## 🔁 Loop Guards & Safety Limits

To guarantee that agents do not become stuck in infinite evaluation loops:

- **Claude Code Loop Guard (`stop_hook_active`):** Claude Code passes `stop_hook_active: true` when it has already continued once after a gate failure. ANVIL detects this flag and permits the agent to stop, allowing at most **1 follow-up**.
- **Cursor Loop Guard (`loop_count`):** Cursor tracks iterations via `loop_count`. ANVIL allows at most **2 follow-ups** (`loop_count < 2`). When `loop_count >= 2`, ANVIL stops checking and returns `{}`.
- **Aborted / Non-Completed Runs:** If Cursor signals a status other than `"completed"` (e.g. `"aborted"` or `"error"`), the hook stays silent and does not block.
- **Stop Hook Error Handling (`stopHook.onError`):** By default (`"allow"`), if ANVIL encounters an internal error or cannot evaluate the gate during a stop hook, it prints a clear `WARNING:` to stderr and lets the agent exit so sessions are never wedged. To fail closed on stop-hook errors instead (still bounded by the loop guards above), set `"onError": "block"` in `.anvil/harness-hooks.json`:

```json
{
  "stopHook": {
    "onError": "block"
  }
}
```

  `anvil guard status` says how often a hook could not do its check, and how often the agent could finish without one. Only the time, the event and the kind of error are kept.
  Supported values for `stopHook.onError` are `"allow"` (default) and `"block"`. Invalid values or malformed `.anvil/harness-hooks.json` Guard rules fail Guard pre-tool checks closed with a clear error message.

---

## 🧹 Removal & Uninstallation

To remove ANVIL's stop hooks and restore your configurations:

```bash
anvil uninstall .
```

- Removes ANVIL's hook commands from `.claude/settings.json`, `.cursor/hooks.json`, `.codex/hooks.json`, and `.gemini/settings.json`, along with ANVIL's MCP entries, catalog files, and managed instruction blocks (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`).
- If no user settings or hooks remain in a file ANVIL created, the file (and any empty parent directories ANVIL created) is cleanly deleted.
- Pre-existing user hooks, permissions, and content outside ANVIL's managed blocks are preserved byte-for-byte.
