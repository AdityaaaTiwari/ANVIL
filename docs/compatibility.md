# Tool compatibility

<!-- Generated from src/core/harness-capabilities.ts by `tsx scripts/build-compat-doc.ts`. Do not edit by hand. -->

ANVIL works with an AI coding tool at four levels. They are different things, so this page keeps them apart:

- **Guard hook**: ANVIL checks each shell command (and, where the tool allows, file reads and edits) before the tool runs it, and blocks or questions risky ones.
- **Stop gate**: when the agent says it is done, ANVIL runs `anvil gate --diff` and sends findings back to the agent instead of letting it finish.
- **`anvil loop` runner**: ANVIL can start the agent itself (`anvil loop --agent`, `anvil lead run`, `anvil honesty run`) and judge the result.
- **Git pre-commit hook** (`anvil hook install`): runs `anvil check --staged` on every commit: it judges exactly what the commit would change, tests included, whatever tool wrote the code. Works with all tools below and with none.

Guard and stop hooks are installed by `anvil install --hooks` for Claude Code, Cursor, Codex and Gemini CLI. Every other tool gets ANVIL's shared instructions and, where it has an MCP client, the ANVIL MCP server, but no runtime hooks: use the pre-commit hook or the GitHub Action there.

| Tool | Guard hook | Stop gate | `anvil loop` runner | Agents | Skills | Commands | Rules |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Code | yes | yes | yes | native | native | native | native |
| Cursor | yes | yes | — | shared | shared | native | native |
| Codex | yes | yes | yes | shared | shared | shared | shared |
| OpenCode | — | — | yes | native | shared | native | shared |
| Gemini CLI | yes | yes | yes | shared | shared | native | shared |
| GitHub Copilot | — | — | — | native | shared | native | native |
| Windsurf | — | — | — | shared | shared | native | native |
| Kiro | — | — | — | shared | shared | shared | native |
| Cline | — | — | — | shared | shared | native | native |
| Zed | — | — | — | shared | shared | shared | shared |
| Amp | — | — | — | shared | native | shared | shared |
| Qoder | — | — | — | shared | shared | shared | shared |
| Pi | — | — | — | shared | native | shared | shared |
| Qwen Code | — | — | — | shared | native | shared | shared |
| Kimi Code CLI | — | — | — | shared | native | shared | shared |
| Mistral Vibe | — | — | — | shared | native | shared | shared |
| Hermes Agent | — | — | — | shared | shared | shared | shared |
| OpenClaw | — | — | — | shared | native | shared | shared |
| CodeBuddy Code | — | — | — | native | native | native | native |

**native** means ANVIL writes the tool's own format; **shared** means the tool reads ANVIL's shared Markdown (for example `AGENTS.md` or `.agents/skills/`); **—** means not integrated.

Run `anvil harnesses` to see the same matrix with per-tool notes, and `anvil guard status .` to see where Guard is live in a project.
