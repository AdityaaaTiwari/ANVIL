# `anvil dashboard`

> **Index:** [Documentation Index](../README.md) · [Unified Dashboard Architecture](../archive/unified-dashboard-architecture.md) · [Policy as Code](../policy-as-code.md)

## What it does

`anvil dashboard` starts a local HTTP server bound strictly to loopback (`127.0.0.1`) serving ANVIL's interactive multi-tab engineering web console over your local workspace files, `.anvil/` history, architecture graph, quality/security gates, and workflow tools.

## When to use it

- When you prefer visually exploring findings, call graphs, benchmarks, skills, binary provenance, and saved runs in a browser instead of scanning CLI tables.
- When managing visual workflows, workspace agent markdown configs, or cleanup rollbacks interactively on your own machine.

## Example (observed on this repository)

Start the dashboard against the repository (listening on `127.0.0.1`, port `4173` by default or explicit `--port`):

```bash
node dist/cli.js dashboard . --port 4299
```

```text
ANVIL dashboard: http://127.0.0.1:4299
Project: D:\ANVIL
Press Ctrl+C to stop.
```

Probing the live endpoint from the same local host returned:

```text
HTTP 200 bytes=1353
```

## Header Controls and All 11 Tabs

Global header controls at the top of the UI (`src/core/dashboard/page.ts`):
- **Showcase Toggle (`showcaseToggle`):** Switches optional synthetic telemetry banner (`DEMO MODE`) vs raw local workspace data.
- **⚡ Doctor Check:** Triggers an on-demand environment diagnostic check.
- **🧹 Self-Healing Scan:** Scans workspace caches/junk artifacts safely via ANVIL Cleaner.
- **Live Status (`● LOCAL WORKSPACE`):** Connection/SSE live indicator.

| Tab Label | Internal ID | What It Shows |
|---|---|---|
| **📊 Overview & Health** | `tab-overview` | Source file/directory/dependency/saved-run counters, language composition, detected stack, specialist agents, recent runs, project signals, Project Health Center, GitHub Community / CI Gate & Achievements, engineering quality audit, verification history, project memory & ADRs, and MCP/harness empirical token footprint comparison. |
| **🛡️ Policy & Gate** | `tab-gate` | Gate pass/fail status, new findings vs baseline debt, inline suppressions, policy evaluation details (`.anvil/policy.json`), and filterable active findings & suppressions list. |
| **🧠 Skills & Rules** | `tab-catalog` | Loaded builtin + workspace skill totals, prompt-injection scan status across loaded skills, installed AI harness targets, `verifyOnStop` stop-gate timeout from `.anvil/harness-hooks.json`, and the Skill & Rule Library browser. |
| **🔬 Binary & Provenance** | `tab-binary` | Total compiled binaries/maps/WASM assets, provenance compliance status (`ANVIL-BIN-001..005`), `node_modules` supply-chain grade and install hooks/native `.node` addons, an interactive **Inspect an App** launcher, detected compiled assets, and supply-chain/lifecycle hook findings. |
| **⚡ ANVIL Control Center** | `tab-control` | Live Harness Scorecard score (`0–10`), benchmark pass rate, Shield static rule count on agent configs, Verified Loops receipts (`.anvil/loops/`), and category-by-category harness readiness breakdown. |
| **🐙 GitHub App & PR Bot** | `tab-github` | Overview of GitHub PR automation (`anvil gate` checks, PR secret scanning, SARIF uploads to GitHub Security tab), hosted live PR status indicator, and an example PR verification comment preview (illustrative UI, not live GitHub API polling locally). |
| **⚡ Self-Healing & Security** | `tab-cleaner` | Self-healing verification status, polyglot auto-fix counts, generated folders, pre-commit hook status, interactive Workspace Cleaner actions, `anvil undo` rollback snapshot backups, whitelisted dynamic framework routes, and repository security/secret scan results. |
| **🤖 Agents & Workflow Studio** | `tab-agents` | Saved run inspector, agent activity & task status for the latest run, Visual workflow editor & Pipeline canvas (create/run/refresh multi-task pipelines), and Agent Configuration Studio (edit/version markdown configs, check provider readiness, benchmark-gated promotion, and version history). |
| **🗺️ Architecture & Graph** | `tab-architecture` | Architecture snapshot, symbol call-graph & structural hotspots, dependency risk explorer, engineering risk intelligence, change risk & test candidates, dependency security & license intelligence, engineering timeline, and Architecture Decision Records (ADR Engine). |
| **🔬 Benchmarks & Evaluation** | `tab-benchmarks` | Experiment History & Leaderboard (filter by suite/candidate + visual candidate comparison), Benchmark Lab, regression intelligence, agent performance, skill experiments, evaluation history, adaptive agent recommendations, agent evaluation intelligence, per-agent utilization & provider health observability, and code review history. |
| **🔍 Workspace & Search** | `tab-workspace` | Deterministic symbol/text code search (`anvil_search_code`-style bounded search) and read-only Workspace file explorer. |

## Flags

| Flag | Description |
|---|---|
| `[path]` | Target project directory (positional argument; defaults to `.`) |
| `--port <N>` | TCP port integer from `0` to `65535` (defaults to `4173`; when `--port` is omitted, ANVIL probes `4173..4182` automatically if a port is in use) |

## Limitations

- Binds strictly to **`127.0.0.1` (loopback only)** for local security—there is no remote auth layer, so do not tunnel or expose unauthenticated traffic publicly.
- Passing an explicit `--port` disables automatic port fallback: if that port is occupied, startup fails instead of scanning neighboring ports.
- Local runs without `npm run build` cannot be served by older prebuilt binaries if `dist/` is stale; rebuild after `src/` edits.
