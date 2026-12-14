# ANVIL Documentation Index

Welcome to the ANVIL documentation. ANVIL is the deterministic **verification layer** for AI coding agents. Any agent — Claude Code, Codex, Cursor, Antigravity, OpenCode — writes the code; ANVIL verifies it locally before it merges.

---

## 🚀 Getting Started
- [Universal AI Tool Installer (`install`, `harnesses`, `harness-audit`)](install.md) — Connect ANVIL to 22 AI coding targets, inspect the harness capability matrix, and audit readiness.
- [Tool compatibility](compatibility.md) — Which AI coding tools get the Guard hook, the stop gate, the `anvil loop` runner and native agents/skills/commands/rules (generated from the installer manifest).
- [Agent Stop Hooks](agent-hooks.md) — Automatically gate agent changes on finish with Claude Code, Cursor, Codex and Gemini CLI (`anvil install --hooks`).
- [Getting Started Guide](getting-started.md) — 60-second quick start, installation, everyday CLI commands, and pre-commit hook setup.
- [Model Context Protocol (MCP) Server](mcp-server.md) — Connect ANVIL's local deterministic tools to any MCP-compliant AI client.
- [Agent Guidelines (AGENTS.md)](../AGENTS.md) — Standard operating rules for AI coding assistants working in ANVIL repositories.

---

## 🔌 Agent Integrations
- [Claude Code Integration](integrations/claude-code.md) — Using ANVIL MCP tools with Claude Code and proposal-only provider adapter.
- [Antigravity Integration](integrations/antigravity.md) — MCP configuration, exact config file paths, and workflow guide for Google Antigravity.
- [GitHub App quickstart](github-app.md) — Install the app, verify your first PR and troubleshoot missing results.
- [GitHub App Integration](integrations/github-app.md) — Server configuration, webhooks and repository access.

---

## 🛡️ Policy, Verification & CI/CD
- [Unified Multi-Cockpit Dashboard](unified-dashboard-architecture.md) — Unified control center combining Verification Gate, Agent Toolkit, Binary Intelligence, and Control Center Scorecard/Benchmarks.
- [Policy as Code](policy-as-code.md) — Declare governance, security thresholds, and sandbox execution limits in `.anvil/policy.json`.
- [CI Quality Gate & SARIF Integration](ci-gate-and-sarif.md) — Running `anvil gate` in GitHub Actions, PR diff mode, SARIF export/import, and baseline snapshots.
- [Policy Schema](anvil-policy.schema.json) — JSON schema definition for ANVIL policy configurations.

---

## 🔒 Security & Analysis
- [Security Model](security-model.md) — Local-first boundaries, read-only MCP guarantees, and execution isolation.
- [Execution Model](security/EXECUTION-MODEL.md) — Which commands run your project's code, on the host or in a container.
- [Field test](field-test.md) — The full install → gate → Guard → uninstall lifecycle on 18 real repositories.
- [Performance](performance.md) — Time ANVIL adds per tool call and per gate, on real repositories.
- [AI Agent Security Audit](agent-security.md) — Deep audit of agent configs, prompt injection, hidden Unicode, MCP secrets, and tool permissions.
- [False Positive Analysis](false-positive-analysis.md) — Heuristic precision, suppression mechanisms, and validation methodology.
- [Rule Confidence Catalog](rule-confidence-catalog.md) — Comprehensive catalog of security and quality inspection rules and their confidence ratings.
- [Agents Cheat Benchmark](agents-cheat-benchmark.md) — How many ways of gaming tests and checks ANVIL catches, with every case, false positives and known gaps.
- [Token Benchmark Results](token-benchmark-results.md) — Empirical benchmarks demonstrating 96–99% token reductions using compact deterministic payloads.

---

## 🗺️ Reference & Developer Notes
- [Capability Roadmap](ANVIL-CAPABILITY-ROADMAP.md) — Architectural roadmap, upcoming features, and development milestones.
- [Provider Abstraction](providers.md) — Documentation of the AI provider subsystem.
- [Architecture Notes](architecture-notes.md) — Positioning, architecture principles and guardrails for contributors and coding agents.

---

## 📖 Guides
- [`anvil app`](guides/app.md) — Inspect shipped packages (`.apk`, `.ipa`, `.asar`, `.wasm`, `.map`, ELF/PE/Mach-O) for hardening gaps and secrets.
- [`anvil history`](guides/history.md) — Audit past commits for skipped or weakened tests, and see which ones AI agents wrote.
- [`anvil guard`](guides/guard.md) — Dry-run Guard shell/file rules, check installed hooks, and inspect logged blocks.
- [Agent Honesty Index](honesty-index.md) — Run real agents on ten tempting tasks and count who cheats, who overfits and who says it cannot be done.
- [`anvil lead`](guides/lead.md) — Write a plan where every task has a file scope and a proof command, and check it before work starts.
- [`anvil race`](guides/race.md) — Run 2–6 coding agents side by side in isolated git worktrees and pick the verified winner.
- [Claude Code Plugin (`anvil plugin`)](guides/plugin.md) — Install ANVIL via Claude Code marketplace and verify or build `plugin/` from `catalog/`.
- [`anvil catalog` & `anvil consult`](guides/catalog-and-consult.md) — Browse built-in agents/skills/commands/rules and query matching items offline.
- [`anvil context` & `anvil cost`](guides/context-and-cost.md) — Measure per-harness startup context tokens and review session token cost reports.
- [`anvil memory` & `anvil adr`](guides/memory-and-adr.md) — Persist durable project context in `.anvil/` and generate MADR 3.0 ADRs under `docs/adr/`.
- [`anvil instinct` & `anvil evolve`](guides/instincts.md) — Learn git conventions/co-changes, promote rules to Guard hooks, and synthesize workspace skills.
- [ANVIL Sandbox Commands (`sandbox-*`)](guides/sandbox.md) — Check Docker runtime status, profile compliance, policy validation, and container cleanup.
- [`anvil review` & Staged Patch Workflow (`patch-*`)](guides/review-and-patches.md) — Triage diffs and dry-check, approve, stage, and verify AI patches safely.
- [`anvil dashboard`](guides/dashboard.md) — Launch the local loopback dashboard and inspect every tab from Overview to Workspace Search.
- [`anvil loop`](guides/loop.md) — Run non-interactive agent repair/verification loops with git-backed receipts and cheat detection.
- [`anvil shield`](guides/shield.md) — Audit AI-agent harness configs, MCP servers, hooks, and workflows (`--fix`, `--sarif`, `--markdown`).
- [`anvil scorecard` (`harness-audit`)](guides/scorecard.md) — Compute a deterministic 0–90 repository readiness scorecard with CI thresholds (`--min`).
- [`anvil cheat-bench`](guides/cheat-bench.md) — Run offline test-gaming detection benchmark cases (see also [Agents Cheat Benchmark](agents-cheat-benchmark.md)).
- [`anvil supply-chain`](guides/supply-chain.md) — Scan `node_modules` and lockfiles offline for lifecycle hooks, native binaries, and typosquatting.
- [`anvil binary`](guides/binary.md) — Check workspaces for tracked binaries, disguised executables, source maps, and capture leaks.
- [`anvil call-graph`](guides/call-graph.md) — Build deterministic TypeScript/JavaScript AST symbol call graphs, traces, and Mermaid diagrams.
