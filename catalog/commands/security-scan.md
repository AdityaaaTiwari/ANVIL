---
description: Audit agent configuration, hooks, MCP servers and code for security risks
profile: minimal
---

# /security-scan

1. Run `anvil agent-security . --global` to audit the project and supported user-level configuration, including Claude Code and Codex. Run `anvil shield .` for the workspace audit. Report the findings from both commands first. These commands never print secret values.
2. Act as the ANVIL **Security Reviewer** on the current changes and on agent surfaces: `.claude/settings*.json`, hooks, `.mcp.json`, `.cursor/`, `AGENTS.md`, CI workflows.
3. Report exploitable findings with severity, exploit scenario, fix and verification.
