# Agent Stop Hooks (`anvil install --hooks`)

ANVIL can automatically gate an AI coding agent's changes right when the agent signals that it has finished working, preventing regressions and policy violations from ever being presented as "done".

With `anvil install --hooks`, ANVIL registers a native stop hook with Claude Code, Cursor, Codex and Gemini CLI (together with the Guard hook that checks commands before they run; see [Tool compatibility](compatibility.md) for which tool gets what). When the agent attempts to stop or declare victory, the hook runs `anvil gate --diff` against the active changes in the working tree. If policy violations or vulnerabilities exist, the hook intercepts completion, provides the agent with structured feedback, and prompts it to fix the issues autonomously.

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
                              - Displays top 10 blocking findings (most severe first)
                              - Shows exact file:line locations and rule IDs
                              - Instructs agent to remediate issues before finishing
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

## 🛠️ Supported Tools & Hook Configurations

| Tool | Hook Location | Trigger & Protocol |
|---|---|---|
| **Claude Code** | `.claude/settings.json` (`hooks.Stop`) | Fires on agent `Stop` event. Responds with `{ "decision": "block", "reason": "<feedback>" }`. |
| **Cursor** | `.cursor/hooks.json` (`hooks.stop`) | Fires on agent completion event. Responds with `{ "followup_message": "<feedback>" }`. |
| **Codex** | `.codex/hooks.json` (`Stop`) | Fires when the agent finishes. Codex asks you to trust project hooks once with `/hooks`. |
| **Gemini CLI** | `.gemini/settings.json` (`hooks.AfterAgent`) | Fires after the agent's turn. |
| **Every other tool** (Copilot, Windsurf, Antigravity, OpenCode, …) | `.git/hooks/pre-commit` | No native ANVIL stop hook. Gate every commit with `anvil hook install`, or in CI with the GitHub Action. |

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

  Supported values for `stopHook.onError` are `"allow"` (default) and `"block"`. Invalid values or malformed `.anvil/harness-hooks.json` Guard rules fail Guard pre-tool checks closed with a clear error message.

---

## 🧹 Removal & Uninstallation

To remove ANVIL's stop hooks and restore your configurations:

```bash
anvil uninstall .
```

- Removes ANVIL's hook commands from `.claude/settings.json` and `.cursor/hooks.json`.
- If no user hooks remain, `.cursor/hooks.json` is cleanly deleted.
- If existing user hooks were present, they are preserved byte-for-byte.
