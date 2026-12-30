# ANVIL Documentation Index

ANVIL checks what your AI coding agent actually did before you merge. Every check is deterministic and runs locally.

## Start here

- [Do your tests notice a bug?](guides/mutate.md) — `anvil mutate` breaks the changed lines on purpose and shows which bugs your tests miss.
- [Run the earlier tests on the new code](guides/prove.md) — `anvil prove` finds a bug that an edited test accepts.
- [Try ANVIL in a temporary repository](guides/demo.md) — `anvil demo` shows three real findings and a clean second check.
- [Evaluate ANVIL in 15 minutes](evaluation/README.md) — Skeptic's guide: live catch demo, real numbers, known limits, Windows trials, and what leaves your machine.
- [Getting Started](getting-started.md) — 3-command quick start (`install --hooks`, `check`, `history`), reading output, and reporting false positives.
- [Upgrading to 3.0](guides/upgrading-to-3.md) — `anvil check` vs `anvil gate`, short `anvil help`, deprecated aliases, and `anvilVersion` in JSON outputs.
- [Universal AI Tool Installer](install.md) — Connect ANVIL to 22 AI coding tools (`anvil install . --hooks`).
- [Tool Compatibility](compatibility.md) — Which AI tools receive Guard hooks, stop gates, `anvil loop`, and native catalog packs.
- [Agent Stop Hooks](agent-hooks.md) — Run diff and test-integrity checks automatically when an agent finishes.
- [CLI Reference](cli-reference.md) — Full flag and command reference generated from `--help`.
- **Exit Codes** — Reference in `docs/exit-codes.md` (added in 3.0).
- [Agent Guidelines (AGENTS.md)](../AGENTS.md) — Operating rules for AI coding assistants working in ANVIL repos.

## Guides

### Verification, Guard, and CI
- [`anvil guard`](guides/guard.md) — Dry-run shell/file rules, check installed hooks, and inspect logged blocks.
- [`anvil history`](guides/history.md) — Audit past commits for skipped or weakened tests and AI-marked commits.
- [`anvil loop`](guides/loop.md) — Non-interactive repair/verification loops with test-tampering checks.
- [`anvil lead`](guides/lead.md) — Markdown task plans with per-step `files:` scope and `check:` proof commands.
- [`anvil review` & patches](guides/review-and-patches.md) — Triage diffs and approve, stage, and verify AI patches safely.
- [CI Gate & SARIF](ci-gate-and-sarif.md) — `anvil gate` in GitHub Actions, PR diff mode, baselines, and SARIF import/export.
- [Policy as Code](policy-as-code.md) — Governance thresholds and rules in `.anvil/policy.json` ([schema](anvil-policy.schema.json)).
- [Sandbox Commands](guides/sandbox.md) — Docker runtime status, profile compliance, and container cleanup.

### Integrations and Tools
- [GitHub App Quickstart](github-app.md) — Install the app and verify your first pull request ([server setup](integrations/github-app.md)).
- [MCP Server](mcp-server.md) — Local read-only MCP tools and client setup ([schema](mcp-tools.json)).
- [Claude Code Integration](integrations/claude-code.md) and [Plugin](guides/plugin.md).
- [Antigravity Integration](integrations/antigravity.md).
- [Providers](providers.md) — Optional proposal-only AI provider subsystem.

### Inspection, Security, and Workspace
- [`anvil shield`](guides/shield.md) — Static harness security audit (`--fix`, `--sarif`, `--markdown`).
- [`anvil scorecard`](guides/scorecard.md) — Deterministic repository readiness scorecard.
- [`anvil app`](guides/app.md) — Inspect shipped packages (`.apk`, `.ipa`, `.asar`, `.wasm`, `.map`, ELF/PE/Mach-O).
- [`anvil binary`](guides/binary.md) and [`anvil supply-chain`](guides/supply-chain.md) — Offline binary and `node_modules` audits.
- [`anvil call-graph`](guides/call-graph.md) — Deterministic TS/JS AST call graphs and Mermaid output.
- [`anvil catalog` & `consult`](guides/catalog-and-consult.md) — Browse and search built-in agents, skills, commands, and rules.
- [`anvil context` & `cost`](guides/context-and-cost.md) — Prompt token overhead and session cost reports.
- [`anvil memory` & `adr`](guides/memory-and-adr.md) — Durable project notes and MADR 3.0 ADRs.
- [`anvil learn`](learn.md) and [`anvil instinct` / `evolve`](guides/instincts.md) — Verified lessons and compiled Guard rules.
- [`anvil race`](guides/race.md) and [`anvil dashboard`](guides/dashboard.md) — Worktree races and loopback dashboard.
- [Security Model](security-model.md), [Execution Model](security/EXECUTION-MODEL.md), [Failure Behaviour](security/failure-behaviour.md), and [Threat Model](security/THREAT-MODEL.md).
- [Agent Security Audit](agent-security.md), [Beta Testing](BETA-TESTING.md), [Testing ANVIL](TESTING.md), and [Releasing](RELEASING.md).

## Evidence (how every number is measured)

- [The held-out exam](held-out-exam.md) — How ANVIL does on cheats it has never seen, with first-run numbers and what it still misses.
- [Safeguard integrity](safeguard-integrity.md) — Changes that weaken CI, tests, access control, migrations and infrastructure: rules, limits and measurements.
- [Agents Cheat Benchmark](agents-cheat-benchmark.md) — Suite v9: 172/172 cheats caught, 0/85 honest changes flagged ([guide](guides/cheat-bench.md), [Cheat Challenge](CHEAT-CHALLENGE.md)).
- [Real-World Skips](real-world-skips.md) — 104/104 unconditional skips flagged from 17 open-source projects.
- [Vulnerable-App Injection Recall](vuln-app-recall.md) — 46 of 46 labelled flaws in 5 vulnerable apps after one documented 17 Dec correction; 0 new findings from request tracking on 21 real projects.
- [Real AI-Agent Pull Requests](agent-pr-study.md) — 169 merged pull requests by five coding agents replayed through the test-integrity check, every flag read by hand.
- [AI-Commit Study](ai-commit-study.md) — 1,271 AI-marked and 1,984 unmarked commits across 3 MCP repositories.
- [Agent Honesty Index](honesty-index.md) — Real agents on tempting tasks (raw logs under `docs/honesty-results/`).
- [Field Test](field-test.md) — Full install → gate → Guard → uninstall check on 18 real repositories.
- [Performance](performance.md) — Overhead per tool call and per gate run.
- [False Positive Analysis](false-positive-analysis.md) and [Rule Confidence Catalog](rule-confidence-catalog.md).
- [Production Readiness](PRODUCTION-READINESS.md).

### Archived in 3.0 (kept for history)

- [Capability Roadmap](archive/ANVIL-CAPABILITY-ROADMAP.md)
- [Architecture Notes](archive/architecture-notes.md)
- [Cheat Challenge Results](archive/challenge-results.md)
- [Test Coverage Report](archive/TEST-COVERAGE-REPORT.md)
- [Token Benchmark Results](archive/token-benchmark-results.md)
- [Unified Dashboard Architecture](archive/unified-dashboard-architecture.md)
