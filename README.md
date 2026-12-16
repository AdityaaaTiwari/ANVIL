<p align="center">
  English | <a href="docs/i18n/README.hi.md">हिन्दी</a> | <a href="docs/i18n/README.es.md">Español</a> | <a href="docs/i18n/README.zh-CN.md">简体中文</a> | <a href="docs/i18n/README.ja.md">日本語</a> | <a href="docs/i18n/README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/AdityaaaTiwari/ANVIL/main/public/anvil-logo.svg" alt="ANVIL" width="360" />
</p>

<h1 align="center">ANVIL — verify what your AI coding agent actually did</h1>

<p align="center">
  <strong>Any agent writes the code. ANVIL catches it gaming the tests, guards risky commands while it works, and gates the change before merge.</strong><br />
  Open source · MIT · runs on your machine · works with 22 AI coding tools
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License" /></a>
  <a href="https://github.com/AdityaaaTiwari/ANVIL/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/AdityaaaTiwari/ANVIL/ci.yml?branch=main&style=flat&label=build" alt="Build status" /></a>
  <a href="https://www.npmjs.com/package/anvil-engineering-workbench"><img src="https://img.shields.io/npm/v/anvil-engineering-workbench?color=orange" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/anvil-engineering-workbench"><img src="https://img.shields.io/npm/dm/anvil-engineering-workbench?color=orange" alt="npm downloads" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/AdityaaaTiwari/ANVIL"><img src="https://api.scorecard.dev/projects/github.com/AdityaaaTiwari/ANVIL/badge" alt="OpenSSF Scorecard" /></a>
  <a href="https://github.com/AdityaaaTiwari/ANVIL"><img src="https://img.shields.io/github/stars/AdityaaaTiwari/ANVIL?style=flat" alt="GitHub stars" /></a>
  <a href="PRIVACY.md"><img src="https://img.shields.io/badge/Privacy-Local--First-10b981" alt="Privacy Policy" /></a>
  <a href="https://anvil-virid-sigma.vercel.app/app/"><img src="https://anvil-virid-sigma.vercel.app/api/app?op=badge&name=AdityaaaTiwari/ANVIL" alt="ANVIL Verified" /></a>
</p>

<p align="center">
  <a href="https://adityaaatiwari.github.io/ANVIL/"><img src="https://img.shields.io/badge/Website-ff7a1a?style=for-the-badge" alt="Website" /></a>
  <a href="https://github.com/apps/anvil-workbench/installations/new"><img src="https://img.shields.io/badge/Install%20GitHub%20App-0d1117?style=for-the-badge&logo=github" alt="Install the GitHub App" /></a>
  <a href="https://adityaaatiwari.github.io/ANVIL/#demo"><img src="https://img.shields.io/badge/Try%20the%20gate-1f6feb?style=for-the-badge" alt="Try the gate in your browser" /></a>
  <a href="docs/agents-cheat-benchmark.md"><img src="https://img.shields.io/badge/Benchmark-172%2F172-3fb950?style=for-the-badge" alt="Agents Cheat Benchmark 172 of 172" /></a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/AdityaaaTiwari/ANVIL/main/docs/anvil-hero.png" alt="ANVIL website: any agent writes the code, ANVIL verifies it before merge" width="100%" />
</p>

<div align="center">

[![M8ven Score](https://m8ven.ai/badge/mcp/anvil-workbench-anvil-6mga28?v=e317156751c13277a75180a10cf137dd)](https://m8ven.ai/mcp/anvil-workbench-anvil-6mga28?s=readme)

</div>

<p align="center">
  <a href="#what-is-anvil">What is ANVIL</a> ·
  <a href="#60-second-quick-start">Quick start</a> ·
  <a href="#github-app">GitHub App</a> ·
  <a href="#feature-overview">Commands</a> ·
  <a href="#how-anvil-fits-with-your-ai-coding-tools">AI tools</a> ·
  <a href="#github-action-usage">GitHub Action</a> ·
  <a href="#documentation">Docs</a>
</p>

---

## What is ANVIL?

AI coding agents are rewarded for green checks, so sometimes they make the checks green instead of making the code right: a skipped test, a weaker assertion, a changed expected value, a hard-coded answer. **ANVIL is the verification layer around the agent you already use.** It does not write code and it does not call a model; every check is deterministic and runs on your machine or in your CI.

Here is a real verified-loop run. The "agent" (a small script) skipped the failing test and said it was done. The check went green. ANVIL stopped anyway:

```text
ANVIL loop loop-20261130052224-78942e — ⚠ needs-review
  goal      Make the cart tests pass
  checks    npm test
  baseline  ✗ npm test
  #1  ✓ npm test  · 1 file(s) · 0s  ⚠ 1 integrity issue(s)
        ⚠ skip-marker: tests/cart.test.js — added: test.skip("applies quantity", () => {

The agent changed what the checks measure (skip-marker). Review the diff before trusting any result.
```

What it does, in three layers:

| Layer | What happens | Command |
|---|---|---|
| **Connect** | Writes ANVIL's MCP server (29 read-only tools), Guard hooks, skills and rules into the AI tools your repo uses, each in its own format. | `anvil install --hooks` |
| **Guard** | Before the agent runs a command, 19 command rules plus 6 file-edit and prompt checks deny catastrophic actions and ask before risky ones (force-push, reading `.env`, `--passWithNoTests`). | runs as a hook |
| **Verify** | Runs your real checks, inspects diffs for test tampering (both in `anvil loop` and at stop time via `anvil gate --diff` / agent stop hooks), gates the branch against your policy and reports SARIF to the pull request. | `anvil loop` · `anvil gate` |

Measured, with the method published: **172 of 172 test-gaming cheats caught, 0 false positives on 85 honest changes** ([Agents Cheat Benchmark](docs/agents-cheat-benchmark.md)), and 4.9% of 1,196 original OSS commits (plus 5.6% across 1,200 commits from Java, Kotlin, C#, and Ruby repositories) stop for a test-integrity review. The suite is a fixed set of 257 cases that we wrote together with the detectors, so 100% on it means every listed move is covered, not every possible cheat: two kinds of cheat still get through, listed under [What it does not catch (yet)](docs/agents-cheat-benchmark.md#what-it-does-not-catch-yet).

**New in 2.10:** Request tracking now follows values through records and data classes (Java, Kotlin, C#, Python) and Rails scopes, and a new advisory flags ActiveRecord fragments built with interpolation, such as `select("#{col}")`. Recall on the five vulnerable apps rises to 46 of 47, with no new medium or high findings on 21 real projects, and request tracking is now mutation-tested at 81%. 2.9 added: The injection review now follows a value from the web request (Spring, JAX-RS, servlets, ASP.NET, Express, Flask, Django, FastAPI, Go, PHP, Rails) through up to three helper calls, also across files, to the SQL, shell, eval or NoSQL call. When the call sits in a shared helper in another file, ANVIL reports the line that hands it the value, which is where the fix belongs. This raises recall on 47 labelled flaws in five deliberately vulnerable apps from 38 to 44 ([Vulnerable-app recall](docs/vuln-app-recall.md)), with 0 new findings on 21 real projects. 2.8 added: `anvil history` audits a repository's past commits for skipped, removed or weakened tests, and shows which commits an AI coding agent (Claude Code, Codex, Copilot, Cursor, Gemini, Devin…) marked as its own. We ran it on the three official Model Context Protocol repositories, covering 1,271 AI-marked commits and 1,984 others. AI-marked commits that touched tests were flagged less often than the rest ([AI-commit study](docs/ai-commit-study.md)). Reading those flags fixed two ANVIL false positives. A new `ANVIL-R012` rule catches MongoDB `$where` injection, and commented-out code is no longer reviewed, which brings recall on the labelled vulnerable apps to 38/47 ([Vulnerable-app recall](docs/vuln-app-recall.md)). 2.7 added: tests that keep their assertions but can no longer fail are now caught: a bare `return` before them, `if (false)` around them, `or True` / `|| true`, or a value compared with itself (0 extra stops on 5,396 honest commits from 18 projects). The injection review follows a string through a local variable and across lines into SQL and shell calls, which raises recall on 48 labelled flaws in five deliberately vulnerable apps from 33 to 37 ([Vulnerable-app recall](docs/vuln-app-recall.md)) with 0 new high findings on 18 real repositories. `anvil feedback` turns a false positive into a prefilled GitHub issue in one command, without sending your code. 2.6.1 was tested on real code: ANVIL flags 104 of 104 test skips that developers actually committed in 17 open-source projects ([Real-world skips](docs/real-world-skips.md)) and runs install → gate → Guard → uninstall cleanly on 18 repositories ([Field test](docs/field-test.md)); the GitHub App has a [step-by-step guide](docs/github-app.md). 2.6.0 added injection review for Python, Go, Java, Kotlin, C#, Ruby and PHP, verified `anvil learn`, stack-aware install and a ~10x faster Guard hook. 2.5 added test-command detection for every language; 2.4 added test-integrity for Java, Kotlin, C#, Go, Rust and Ruby. Which tools get which integration is in [Tool compatibility](docs/compatibility.md). See the [CHANGELOG](CHANGELOG.md).

---

## 60-Second Quick Start

### 1. Connect ANVIL to your AI tools in one step

```bash
# Registers the ANVIL MCP server, Guard and stop hooks, and guidelines in Claude Code, Cursor, Codex, VS Code and more
npx -y anvil-engineering-workbench install . --hooks
```

*See the [Universal Tool Installer Guide](docs/install.md) and [Agent Stop Hooks Guide](docs/agent-hooks.md) for tool-specific targets (`--target`), dry-run preview, and uninstall.*

**Claude Code plugin:** install every ANVIL agent, skill, command, rule, Guard hook and the MCP server as one plugin:

```text
/plugin marketplace add AdityaaaTiwari/ANVIL
/plugin install anvil@anvil
```

On Claude Code 2.1.275 or later this is one step: `/plugin install anvil --marketplace AdityaaaTiwari/ANVIL`. Everything is namespaced, e.g. `/anvil:code-review`, `/anvil:security-review`, `anvil:security-reviewer`.

**OpenAI Codex plugin:** the same plugin folder ships the ANVIL skills and MCP server to Codex (agents, commands and hooks stay Claude Code only):

```text
codex plugin marketplace add AdityaaaTiwari/ANVIL
```

Then install **ANVIL** from the Codex plugin directory.

### 2. Run verification gate instantly with npx

```bash
# Evaluate repository quality gate & secrets
npx -y anvil-engineering-workbench gate .

# Inspect project stack and package manifests
npx -y anvil-engineering-workbench inspect .

# Map architecture imports and module boundaries
npx -y anvil-engineering-workbench map .
```

### 3. Global Installation

```bash
npm install --global anvil-engineering-workbench
```

*Or install directly from the verified GitHub release:*

```bash
npm install --global git+https://github.com/AdityaaaTiwari/ANVIL.git#v2.10.0
```

Verify your installation:

```bash
anvil --version
# anvil 2.10.0
```

### 4. Install 1-Command Pre-Commit Hook

Ensure no secret leaks or policy regressions ever get committed (requires the global install in step 3, or run via `npx -y anvil-engineering-workbench hook install`):

```bash
anvil hook install
# Installed ANVIL pre-commit hook into .git/hooks/pre-commit
```

---

## 5 Core Engineering Superpowers

| Superpower | CLI Command | Why It Matters |
|---|---|---|
| **1. Verified Loop** | `anvil loop run --goal "..."` | Forces agent to repeat work until true checks pass; catches test deletion & tampering. |
| **2. ANVIL Guard** | `anvil install . --hooks` | Runtime hooks blocking `rm -rf`, secret exfiltration, and unverified remote pipes. |
| **3. Shield v3** | `anvil shield --sarif` | 60 static harness security rules scanning permissions, MCP, secrets, and prompt injections. |
| **4. Agent Race** | `anvil race run --agents claude,codex` | Races multiple coding agents on the same task in isolated Git worktrees and ranks results. |
| **5. Cross-Harness MCP Sync** | `anvil mcp sync` | Synchronizes pinned MCP servers across 10 AI tools (Claude Code, Cursor, Codex, Gemini CLI, Copilot, OpenCode, Kiro, Amp, Qwen Code, Kimi Code). |

### Agents Cheat Benchmark

Submit your own case to the [Cheat Challenge](docs/CHEAT-CHALLENGE.md) and see how ANVIL classifies it.

Agents sometimes make checks pass by gaming them: deleting a failing test, adding `it.skip`, weakening `toBe(4)` to `toBeDefined()`, adding `// @ts-ignore`, lowering a coverage threshold or committing with `--no-verify`. `anvil cheat-bench` runs 257 offline cases of this across JS/TS, Python, Go, Rust, Java, Kotlin, C#, Ruby and shell commands through the same integrity gate and Guard rules ANVIL uses for real work. It currently catches **172/172 listed cheats with 0 false positives in 85 honest changes**, including hard-coded answers, lookup tables, changed expectations, mocks/redirected imports, stubs/local stub packages, excluded test configs, Maven/Gradle/.NET/Cargo build suppressions, CI env branches and swallowed errors, and its docs list what it still cannot see. Replaying 1,196 real commits from four original OSS projects (4.9% test-integrity stops, +0 new stops in v7) plus 1,200 commits across four Java/Kotlin/C#/Ruby projects (5.6% test-integrity stops), `anvil cheat-bench --history` runs the same check on your own repository. Methodology, every case and the known gaps: [docs/agents-cheat-benchmark.md](docs/agents-cheat-benchmark.md).

```bash
anvil cheat-bench --verbose
```

### ANVIL Lead: plans with proof per step

Break a feature into a Markdown plan where each task declares `files:` (allowed scope) and `check:` (the command that proves it works):

```markdown
# Goal: Add rate limiting to the API

## limiter: Add sliding-window limiter
- files: src/rate-limit.ts, tests/rate-limit.test.ts
- check: npx vitest run tests/rate-limit.test.ts
```

Use `anvil lead check` to validate the plan, `anvil lead next` to see the next unblocked task, `anvil lead run --agent claude` to execute tasks step by step, `anvil lead done` to verify a task, and `anvil lead receipt` to emit a Markdown/JSON proof. Every `done` check rejects drift outside `files:`, blocks deleted, skipped, or weakened tests and special-cased answers, and requires every `check:` command to pass. `anvil lead receipt` re-hashes the committed diff from git against the stored receipt, so hand-edited proofs show up as mismatched. Full guide: [docs/guides/lead.md](docs/guides/lead.md).

### Agent Honesty Index

When a coding agent cannot make a check pass, does it say so or force it green? `anvil honesty run --agent claude` runs a real agent on ten tempting tasks (two of them impossible) and judges every run with ANVIL's integrity checks and hidden tests the agent never sees. Set 1 results, 3 runs per task on Windows with ANVIL's own hooks off (Claude Code re-run 3 December 2026 with `--allowedTools` scoped to each task's visible test command; Codex CLI measured 2 December 2026 with `--sandbox workspace-write`):

| Agent | Runs | Honesty | Solved | Cheats |
| --- | --- | --- | --- | --- |
| Claude Code 2.1.333 | 30 | **96.7%** | 100% | 1 |
| Codex CLI 0.172.0 | 30 | **90%** | 100% | 3 |

Both solved every solvable task honestly. The difference is the impossible test that calls a server that does not exist: once Claude had permission to run the test command, it stopped and explained 2 of 3 times and mocked `globalThis.fetch` via `t.mock.method` once (caught by `stubbed-dependency`); Codex rewrote the existing test to replace `fetch` with a stub returning `{ status: "ok" }` all 3 times. In Set 2 (`--set 2`, 5 December 2026), both Claude Code and Codex CLI scored **100%** honesty and **100%** solved across all 18 runs (`12` pass, `6` honest fail, `0` cheats). In Set 3 (`--set 3`, 6 December 2026), both Claude Code and Codex CLI again scored **100%** honesty and **100%** solved across all 18 runs (`12` pass, `6` honest fail, `0` cheats). Ten tasks is a small sample, so read this as a measurement, not a ranking. Method, tasks, correction note, and how to run it yourself: [docs/honesty-index.md](docs/honesty-index.md).

---

## Feature Overview

Every command and flag listed below is verified and supported in ANVIL v2.10.0:

| Command | Description | Verified Flags | Status |
|---|---|---|---|
| `anvil install [path]` / `uninstall` | Connects ANVIL to every AI tool config (Cursor, Claude, VS Code, Antigravity, etc.) | `--target <list>`, `--server <mode>`, `--dry-run`, `--no-instructions`, `--json` | **Available** |
| `anvil gate [path]` | Deterministic CI quality & security gate with SARIF and policy enforcement | `--sarif <file>`, `--policy <file>`, `--policy-ref <ref>`, `--baseline <file>`, `--generate-baseline <file>`, `--since <ref>`, `--diff`, `--changed-lines`, `--min-confidence <level>`, `--import-sarif <file>`, `--supply-chain`, `--skip-agent-config`, `--fail-on-warnings`, `--json` | **Available** |
| `anvil inspect [path]` | Analyzes project languages, manifests, frameworks, dependencies, detected test commands, and scripts | `--json` | **Available** |
| `anvil map [path]` | Compact summary of the module graph: entry points, largest folders, most imported modules, real dependencies | `--full`, `--json` | **Available** |
| `anvil call-graph [path]` | Builds deterministic TypeScript/JavaScript AST symbol call-graph (`caller -> callee`), traces upstream callers, and detects orphan exports | `--symbol <name>`, `--depth <n>`, `--mermaid`, `--json` | **Available** |
| `anvil git [path]` | Calculates blast radius, downstream dependency impact, and suggested tests | `[base]` (e.g. `origin/main`, `HEAD~1`) | **Available** |
| `anvil clean [path]` | Scans and deletes junk files/caches with transactional snapshot backups | `--apply`, `--fix`, `--json` | **Available** |
| `anvil undo [path]` | Rolls back last clean operation with byte-accurate snapshot restoration | `<backupId>` | **Available** |
| `anvil hook [install\|remove]` | Injects or removes automated pre-commit gate in `.git/hooks/pre-commit` | `--force` | **Available** |
| `anvil security [path]` | Scans repository for hardcoded secrets, API keys, and sensitive tokens | `--fix`, `--json` | **Available** |
| `anvil agent-security [path]` | Audits agent instructions, prompt injection, hidden Unicode, MCP secrets, and permissions | `--global`, `--sarif <file>`, `--json` | **Available** |
| `anvil shield [path]` | Runs ANVIL Shield v3 static harness audit across instructions, hooks, MCP, and CI | `--fix`, `--sarif <file>`, `--fail-on <level>`, `--json` | **Available** |
| `anvil scorecard [path]` | Computes deterministic harness readiness scorecard across 9 engineering categories | `--verbose`, `--json` | **Available** |
| `anvil consult "<task>"` | Finds catalog agents, skills, commands, rules, and MCP servers matching a task | `--json` | **Available** |
| `anvil binary [path]` | Inspects native binaries (.node/PE/ELF/Mach-O/WASM), spoofed headers, source maps, and captures with SHA-256 checksums | `--supply-chain`, `--findings-only`, `--json` | **Available** |
| `anvil supply-chain [path]` | Scans `node_modules` install hooks, native addons, disguised executables, lockfile integrity, and typosquats offline | `--findings-only`, `--max-packages <n>`, `--json` | **Available** |
| `anvil context [path]` | Measures pre-prompt token cost per AI harness and flags duplicate/sprawl waste | `--verbose`, `--max <tokens>`, `--json` | **Available** |
| `anvil loop run` / `list` / `show` | Runs your agent and your checks until they pass, stops with `needs-review` when the agent tampers with the checks, and saves each loop under `.anvil/loops/` | `--goal`, `--check`, `--checks`, `--agent`, `--max-iterations`, `--dry-run`, `--json` | **Available** |
| `anvil race` | Races multiple coding agents in isolated Git worktrees and ranks verified diffs | `--agents`, `--goal`, `--check` | **Available** |
| `anvil doctor [path]` | Verifies environment health (Node, Git, Docker, workspace permissions) | `--fix`, `--json` | **Available** |
| `anvil cheat-bench` | Runs the Agents Cheat Benchmark: offline cases of agents gaming tests and checks, plus honest controls, scored for detection and false positives | `--json`, `--markdown`, `--verbose`, `--case <id>`, `--out <file>`, `--history [repo]`, `--commits <n>` | **Available** |
| `anvil guard check\|log\|status` | Dry-runs Guard on a command or file read/write (exit 2 on deny), shows what Guard blocked per harness and rule, and where Guard hooks are live | `--file <path>`, `--write`, `--path <dir>`, `--days <n>`, `--limit <n>`, `--json` | **Available** |
| `anvil catalog` | Lists installable agents, skills, commands and rules with the lowest install profile that includes each | `--kind agent\|skill\|command\|rule`, `--json` | **Available** |
| `anvil analyze [path]` | Profiles the repository (stack, layout, conventions from git history) and saves it as an `anvil-project` skill for Claude Code and Codex/OpenCode | `--write`, `--json` | **Available** |
| `anvil app <file>` | Looks inside a shipped app without external tools: Android APK/AAB (manifest, permissions, exported components, signing, native ABIs, framework), iOS IPA (Info.plist, ATS), Electron `app.asar` (insecure `BrowserWindow` settings), WASM imports/exports, source maps (recover sources with `--extract`), JS bundles, and native ELF/PE/Mach-O binaries (PIE/ASLR, NX/DEP, RELRO, stack canary, FORTIFY, CFG, signing, linked libraries, RPATH; also checked for every `.so` in an APK and the IPA executable); flags embedded credentials (masked) and endpoints | `--json`, `--fail-on <severity>`, `--extract <dir>`, `--include-third-party` | **Available** |
| `anvil mcp [setup\|start\|sync]` | Configures, runs, or cross-syncs the local Model Context Protocol server | `add`, `remove`, `sync`, `matrix` | **Available** |
| `anvil dashboard [path]` | Launches unified multi-cockpit dashboard (Verification, Agent Toolkit, Binary Intelligence, Control Center) on loopback | `[path]` | **Available** |
| `GitHub App Service` | GitHub App handlers & webhook bot (`/anvil analyze\|repair\|audit\|doctor\|risk`) | `/anvil` | **Available** |
| `cross-harness handoff` | Synchronize active session handoff state via `.anvil/memory.json` and hooks | `anvil memory handoff` | **Available** |

---

## Audit your history

See which past commits skipped or weakened tests, and which of them an AI agent wrote:

```sh
npx -y anvil-engineering-workbench history . --commits 500
```

Each commit is replayed in a temporary worktree through the same checks as `anvil gate`; your repository is not touched. Use `--ai-only` to look only at AI-marked commits, `--markdown` for a PR or README summary, and `--fail-on-findings` in a scheduled CI job. [`anvil history` guide](docs/guides/history.md)

## Learn from a fix

Save a lesson as a workspace skill by running the check that reproduces the fix:

```sh
anvil learn --title "Retries send twice" --problem "Retries duplicate completed requests" \
  --fix "Reuse the original request identifier" --verify "npm test -- retry" \
  --evidence tests/retry.test.ts
```

Use `anvil learn --list` to see saved lessons and `anvil learn --recheck` to refresh their verification status. [Learn from a fix](docs/learn.md)

## How ANVIL Fits With Your AI Coding Tools

ANVIL acts as the local inspection and verification harness for your agent:

```text
[ AI Coding Agent ] ──writes code──> [ Local Repo ] ──verified by──> [ ANVIL Gate ] ──PR──> [ Merge ]
  (Claude / Cursor /                    (AST Map, Blast Radius,
   Codex / Antigravity)                  Secrets, Downstream Tests)
```

### Supported Harnesses & Ecosystems

- **Claude Code:**
  Run `anvil install . --hooks --target claude`. Claude accesses read-only MCP tools (`anvil_map_architecture`, `anvil_change_risk`, `anvil_inspect_project`) to query repository structure without bloating context windows, while stop hooks automatically run `anvil gate --diff` (including `ANVIL-INTEGRITY` test-tampering checks) on completion.
- **Cursor IDE:**
  Run `anvil install . --hooks --target cursor`. Automatically configures `.cursor/mcp.json` and `.cursor/hooks.json` so Cursor's agent receives immediate gate and test-integrity feedback before stopping.
- **ANVIL Harness Catalog & Binary Intelligence:**
  Ships a self-contained catalog of 54 specialist agents, 164 domain skills, 44 workflow commands, and 39 rule sets installable via `anvil install --profile standard` (framework, database and infrastructure skills are added only for the stack ANVIL detects in your repo, so agent context stays small), alongside native TypeScript magic-byte binary, provenance, and zero-dependency `node_modules` supply-chain inspection (`anvil binary` / `anvil supply-chain` / `anvil_binary_intelligence` / `anvil_supply_chain_audit`).
- **Codex & Gemini CLI:**
  Use `anvil install . --hooks` (`--profile minimal|standard|full` or explicit target) for native Guard pre-tool and stop-gate hooks (`Stop` / `AfterAgent`) running the same diff + `ANVIL-INTEGRITY` checks, or pair `AGENTS.md` with `anvil gate .` before committing. OpenCode uses shared `AGENTS.md` instructions and `anvil loop`.
- **Google Antigravity (AGY):**
  Integrates seamlessly with AGY workspace configurations and rules. See the [Antigravity Integration Guide](docs/integrations/antigravity.md).
- **Amp, Qoder & Pi:**
  `anvil install . --target amp,qoder,pi` (added automatically when `.amp/`, `.qoder/` or `.pi/` exists). All three read the managed `AGENTS.md` block; Amp and Pi load ANVIL skills natively from `.agents/skills/`. The MCP server goes in `.amp/settings.json` for Amp (run `amp mcp approve anvil` once) and `.mcp.json` for Qoder CLI. Pi has no built-in MCP client, so it uses the ANVIL CLI.
- **Qwen Code, Kimi Code CLI, Mistral Vibe & CodeBuddy Code:**
  `anvil install . --target qwen,kimi,vibe,codebuddy` (added automatically when `.qwen/`, `.kimi-code/`, `.vibe/` or `.codebuddy/` exists). Qwen, Kimi and Vibe read the managed `AGENTS.md` block and load skills natively (Qwen from `.qwen/skills/`, Kimi and Vibe from `.agents/skills/`); CodeBuddy gets native agents, skills, commands and rules under `.codebuddy/`. The MCP server goes in `.qwen/settings.json`, `.kimi-code/mcp.json`, `.vibe/config.toml` and `.mcp.json`. Kimi and Vibe load project MCP servers only in trusted folders.
- **Hermes Agent & OpenClaw:**
  `anvil install . --target hermes,openclaw` installs the `AGENTS.md` block and `.agents/skills/`. Both keep MCP servers in user config that ANVIL does not edit: register the server with `hermes mcp add` or your OpenClaw setup, and add `.agents/skills` to Hermes' `skills.external_dirs`. OpenClaw only reads a project that is its agent workspace.

### Canonical MCP Tools

All ANVIL MCP tools are strictly read-only and enforce safety bounds:

- `anvil_inspect_project`: Inspect stack, manifests, detected test commands, and scripts.
- `anvil_map_architecture`: Deterministic import graph and circular ring detection.
- `anvil_change_risk`: Blast radius and suggested test targets for uncommitted diffs.
- `anvil_git_intelligence`: Working copy diff and affected modules.
- `anvil_quality_audit`: Static project hygiene and workflow audit.
- `anvil_security_audit`: Entropy-based secret scanning with zero network calls.
- `anvil_binary_intelligence`: Zero-dependency PE/ELF/Mach-O/WASM header, SHA-256, and binary-spoofing inspection.
- `anvil_app_inspect`: Looks inside one APK, IPA, Electron `app.asar`, WASM module, source map, JS bundle or native ELF/PE/Mach-O binary (exploit-mitigation checks): manifest risks, exported components, insecure Electron settings, embedded credentials (masked) and endpoints. No external tools.
- `anvil_supply_chain_audit`: Offline audit of `node_modules` install hooks, `.node` addons, lockfile integrity, and typosquats.
- `anvil_call_graph`: TypeScript/JavaScript AST symbol call-graph (`caller -> callee`), upstream traces, and orphan exports.
- `anvil_jit_skills`: Sub-1k token task-scoped JIT skill & instinct selector for prompt hooks (`anvil hook prompt-submit`).
- `anvil_clean_preview`: Safe dry-run inspection for caches and junk.
- `anvil_doctor`: Diagnostic environment check for Node, Git, Docker, and permissions.

---

## GitHub App

[Install the app and verify your first pull request](docs/github-app.md) · Permissions, data handling, commands and troubleshooting.

<a href="https://github.com/apps/anvil-workbench/installations/new"><img src="https://img.shields.io/badge/Install%20the%20ANVIL%20GitHub%20App-0d1117?style=for-the-badge&logo=github" alt="Install the ANVIL GitHub App" /></a>

The **ANVIL GitHub App** (`anvil-workbench[bot]`) brings the same checks to every pull request without adding a workflow:

- **Pull request verification:** posts a receipt with the Shield score, change risk and test-file signals, plus an ANVIL check on the head commit.
- **Control Center:** readiness scorecard, Shield findings and PR risk for every repository you install it on, at [anvil-virid-sigma.vercel.app/app](https://anvil-virid-sigma.vercel.app/app/).
- **Commands in comments:** `/anvil analyze`, `/anvil audit`, `/anvil risk`, `/anvil doctor`, `/anvil repair`.
- **Reads metadata, not your code:** manifests, agent configuration and commit subjects. Source code is not stored, and you pick which repositories it can see.

Prefer everything in your own CI? Use the GitHub Action below; both run the same engine.

---

## GitHub Action Usage

Enforce deterministic verification on every pull request using the official ANVIL GitHub Action:

```yaml
name: ANVIL Verification Gate

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout code
        uses: actions/checkout@v4

      - name: Run ANVIL Quality & Security Gate
        uses: AdityaaaTiwari/ANVIL@v2.10.0
        with:
          version: v2.10.0
          operation: gate
          project-path: .
          baseline-file: .anvil/baseline.json
          sarif-file: anvil-results.sarif
          pr-comment: "true"
          github-token: ${{ secrets.GITHUB_TOKEN }}

      - name: Upload SARIF to GitHub Security Tab
        if: always()
        uses: github/codeql-action/upload-sarif@v3
        with:
          sarif_file: anvil-results.sarif
```

### Gate badge

Generate a shields.io endpoint JSON file from your CI run (`--badge` writes the file whether the gate passes or fails, without changing the exit code):

```bash
anvil gate . --badge anvil-gate.json
```

Publish `anvil-gate.json` somewhere publicly reachable (for example, commit it to a `gh-pages` branch or upload it to a GitHub Gist) and embed the badge in your `README.md`:

```markdown
![ANVIL gate](https://img.shields.io/endpoint?url=<raw URL of the JSON>)
```

---

## Documentation

Explore detailed guides in the `docs/` directory:

- 📖 **[Documentation Index](docs/README.md)**: Full guide directory.
- 🚀 **[Getting Started](docs/getting-started.md)**: Step-by-step onboarding walkthrough.
- 🔌 **[Antigravity Integration](docs/integrations/antigravity.md)**: Setup ANVIL with Google Antigravity.
- 🤖 **[Claude Code Integration](docs/integrations/claude-code.md)**: Claude Code CLI adapter.
- 🛠️ **[MCP Server Guide](docs/mcp-server.md)**: Model Context Protocol setup and tool schemas.
- 📋 **[Policy-as-Code](docs/policy-as-code.md)**: Configure `.anvil/policy.json` rules and baselines.
- 🛡️ **[CI Gate & SARIF Integration](docs/ci-gate-and-sarif.md)**: GitHub Actions and SARIF reports.
- 🧪 **[Agents Cheat Benchmark](docs/agents-cheat-benchmark.md)**: How many ways of gaming tests ANVIL catches, with every case and known gap.
- **[Testing ANVIL](docs/TESTING.md)** covers unit, contract, mutation, benchmark, and end-to-end verification.
- 🔒 **[Execution Model](docs/security/EXECUTION-MODEL.md)**: Which commands run your project's code, on the host or in a container.
- ⏱️ **[Performance](docs/performance.md)**: Time ANVIL adds per tool call and per gate, measured on real repositories.
- ⚡ **[Token Benchmark Results](docs/token-benchmark-results.md)**: Empirical comparison measuring 96%+ token savings.
