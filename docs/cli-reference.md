# CLI Reference

> Generated from `anvil --help` and each command's `--help` output. Run `npm run docs:cli` after changing CLI flags or commands.

## Command index

| Command | Help anchor |
| --- | --- |
| `anvil init` | [`init`](#anvil-init) |
| `anvil install` | [`install`](#anvil-install) |
| `anvil repair` | [`repair`](#anvil-repair) |
| `anvil uninstall` | [`uninstall`](#anvil-uninstall) |
| `anvil inspect` | [`inspect`](#anvil-inspect) |
| `anvil evaluate` | [`evaluate`](#anvil-evaluate) |
| `anvil benchmark` | [`benchmark`](#anvil-benchmark) |
| `anvil benchmark-matrix` | [`benchmark-matrix`](#anvil-benchmark-matrix) |
| `anvil benchmark-regression` | [`benchmark-regression`](#anvil-benchmark-regression) |
| `anvil optimize-agents` | [`optimize-agents`](#anvil-optimize-agents) |
| `anvil agent-intelligence` | [`agent-intelligence`](#anvil-agent-intelligence) |
| `anvil agent-evolution` | [`agent-evolution`](#anvil-agent-evolution) |
| `anvil experiment-studio` | [`experiment-studio`](#anvil-experiment-studio) |
| `anvil experiment-history` | [`experiment-history`](#anvil-experiment-history) |
| `anvil agent-config` | [`agent-config`](#anvil-agent-config) |
| `anvil agent-release` | [`agent-release`](#anvil-agent-release) |
| `anvil experiment` | [`experiment`](#anvil-experiment) |
| `anvil quality` | [`quality`](#anvil-quality) |
| `anvil clean` | [`clean`](#anvil-clean) |
| `anvil fix` | [`fix`](#anvil-fix) |
| `anvil deps` | [`deps`](#anvil-deps) |
| `anvil remediate` | [`remediate`](#anvil-remediate) |
| `anvil snapshot` | [`snapshot`](#anvil-snapshot) |
| `anvil timeline` | [`timeline`](#anvil-timeline) |
| `anvil change-risk` | [`change-risk`](#anvil-change-risk) |
| `anvil risk` | [`risk`](#anvil-risk) |
| `anvil health` | [`health`](#anvil-health) |
| `anvil deep` | [`deep`](#anvil-deep) |
| `anvil git` | [`git`](#anvil-git) |
| `anvil impact` | [`impact`](#anvil-impact) |
| `anvil search` | [`search`](#anvil-search) |
| `anvil review` | [`review`](#anvil-review) |
| `anvil review-history` | [`review-history`](#anvil-review-history) |
| `anvil review-show` | [`review-show`](#anvil-review-show) |
| `anvil review-compare` | [`review-compare`](#anvil-review-compare) |
| `anvil patch-check` | [`patch-check`](#anvil-patch-check) |
| `anvil patch-approve` | [`patch-approve`](#anvil-patch-approve) |
| `anvil patch-approval-check` | [`patch-approval-check`](#anvil-patch-approval-check) |
| `anvil patch-stage` | [`patch-stage`](#anvil-patch-stage) |
| `anvil patch-review` | [`patch-review`](#anvil-patch-review) |
| `anvil regression` | [`regression`](#anvil-regression) |
| `anvil verify` | [`verify`](#anvil-verify) |
| `anvil patch-verify` | [`patch-verify`](#anvil-patch-verify) |
| `anvil sandbox-status` | [`sandbox-status`](#anvil-sandbox-status) |
| `anvil sandbox-compliance` | [`sandbox-compliance`](#anvil-sandbox-compliance) |
| `anvil sandbox-policy-check` | [`sandbox-policy-check`](#anvil-sandbox-policy-check) |
| `anvil sandbox-profiles` | [`sandbox-profiles`](#anvil-sandbox-profiles) |
| `anvil sandbox-cleanup` | [`sandbox-cleanup`](#anvil-sandbox-cleanup) |
| `anvil sandbox-cleanup-history` | [`sandbox-cleanup-history`](#anvil-sandbox-cleanup-history) |
| `anvil verify-history` | [`verify-history`](#anvil-verify-history) |
| `anvil map` | [`map`](#anvil-map) |
| `anvil call-graph` | [`call-graph`](#anvil-call-graph) |
| `anvil supply-chain` | [`supply-chain`](#anvil-supply-chain) |
| `anvil agents` | [`agents`](#anvil-agents) |
| `anvil memory` | [`memory`](#anvil-memory) |
| `anvil adr` | [`adr`](#anvil-adr) |
| `anvil mcp` | [`mcp`](#anvil-mcp) |
| `anvil skills` | [`skills`](#anvil-skills) |
| `anvil hooks` | [`hooks`](#anvil-hooks) |
| `anvil agent-security` | [`agent-security`](#anvil-agent-security) |
| `anvil security` | [`security`](#anvil-security) |
| `anvil gate` | [`gate`](#anvil-gate) |
| `anvil feedback` | [`feedback`](#anvil-feedback) |
| `anvil history` | [`history`](#anvil-history) |
| `anvil plan` | [`plan`](#anvil-plan) |
| `anvil run` | [`run`](#anvil-run) |
| `anvil runs` | [`runs`](#anvil-runs) |
| `anvil evals` | [`evals`](#anvil-evals) |
| `anvil trace` | [`trace`](#anvil-trace) |
| `anvil replay` | [`replay`](#anvil-replay) |
| `anvil resume` | [`resume`](#anvil-resume) |
| `anvil approve` | [`approve`](#anvil-approve) |
| `anvil show-run` | [`show-run`](#anvil-show-run) |
| `anvil undo` | [`undo`](#anvil-undo) |
| `anvil hook` | [`hook`](#anvil-hook) |
| `anvil binary` | [`binary`](#anvil-binary) |
| `anvil app` | [`app`](#anvil-app) |
| `anvil doctor` | [`doctor`](#anvil-doctor) |
| `anvil scorecard` | [`scorecard`](#anvil-scorecard) |
| `anvil harness-audit` | [`harness-audit`](#anvil-harness-audit) |
| `anvil consult` | [`consult`](#anvil-consult) |
| `anvil context` | [`context`](#anvil-context) |
| `anvil status` | [`status`](#anvil-status) |
| `anvil guard` | [`guard`](#anvil-guard) |
| `anvil cheat-bench` | [`cheat-bench`](#anvil-cheat-bench) |
| `anvil catalog` | [`catalog`](#anvil-catalog) |
| `anvil analyze` | [`analyze`](#anvil-analyze) |
| `anvil plugin` | [`plugin`](#anvil-plugin) |
| `anvil statusline` | [`statusline`](#anvil-statusline) |
| `anvil instinct` | [`instinct`](#anvil-instinct) |
| `anvil instincts` | [`instincts`](#anvil-instincts) |
| `anvil learn` | [`learn`](#anvil-learn) |
| `anvil evolve` | [`evolve`](#anvil-evolve) |
| `anvil cost` | [`cost`](#anvil-cost) |
| `anvil cost-report` | [`cost-report`](#anvil-cost-report) |
| `anvil race` | [`race`](#anvil-race) |
| `anvil lead` | [`lead`](#anvil-lead) |
| `anvil honesty` | [`honesty`](#anvil-honesty) |
| `anvil loop` | [`loop`](#anvil-loop) |
| `anvil shield` | [`shield`](#anvil-shield) |
| `anvil harnesses` | [`harnesses`](#anvil-harnesses) |
| `anvil dashboard` | [`dashboard`](#anvil-dashboard) |

## `anvil --help`

```text
ANVIL — The AI Engineering Workbench

Usage:
  anvil <command> [options]

Commands:
  init [path]      Create a safe, local-first .anvil starter workspace
  install [path]   Connect ANVIL MCP, hooks, and catalog packs (--profile, --with)
  repair [path]    Restore or update installed ANVIL harness files without losing edits
  uninstall [path] Remove ANVIL from those AI tools (use --target to pick)
  inspect [path]   Analyze project languages, tooling, dependencies, and scripts
  evaluate RUNID  Score a saved run against a local evaluation suite
  benchmark [RUN_ID] [--suite SUITE_ID] [--path PROJECT]  Record or view benchmark results
  benchmark-matrix CONFIG.json --suite SUITE_ID --goal "..." [--path PROJECT]  Run model comparisons
  benchmark-regression [MATRIX_ID] [--path PROJECT]  Compare latest matrix with its baseline
  optimize-agents [--path PROJECT]  Recommend evidence-based agent improvements
  agent-intelligence [--suite ID] [--candidate ID] [--limit N] [--json] [--path PROJECT]  Score agent effectiveness across benchmark history
  agent-evolution MATRIX_ID [--path PROJECT]  Evaluate a controlled baseline/treatment experiment
  experiment-studio <create|compare> [options]  Scaffold a skill or multi-model experiment
  experiment-history [--suite ID] [--candidate ID] [--limit N] [--json] [--path PROJECT]  Rank historical benchmark candidates
  agent-config <snapshot|list|show|diff|approve> [options]  Version and review agent/skill configuration
  agent-release <prepare|list|show|approve|reject> [options]  Gate agent configuration promotion
  experiment <capture|show|compare> [options]  Capture and compare reproducible benchmark manifests
  quality [path]   Generate an evidence-based static engineering quality report
  clean [path]     Clean workspace junk files and logs; use --apply to delete, --fix to repair code
  fix [path]       Auto-fix code issues, unused imports, and formatting
  deps [path]       Analyze npm dependencies, licenses, and imported security reports
  remediate [path] Advisory remediation plan for vulnerable and outdated dependencies
  snapshot [path]   Capture a local engineering intelligence snapshot
  timeline [path]   Compare the latest snapshot with its predecessor
  change-risk [path] Analyze changed-file risk, downstream impact, and test candidates
  risk [path]      Rank engineering hotspots using dependency and quality signals
  health [path]    Generate a unified engineering score, evidence coverage, and health snapshot
  deep [path]      Analyze AST symbols, circular imports, and change impact
  git [path]       Analyze changed files, impact, suggested tests, and risk
  impact [path]    Analyze dependency change blast radius and undeclared imports
  search QUERY     Symbol-aware source code search (use --limit N, --path PROJECT)
  review [path]    Review changed source files; add --ai for provider-backed suggestions
  review-history [path] List saved review snapshots
  review-show ID   Display one saved review snapshot
  review-compare A B Compare two saved reviews
  patch-check ID N  Dry-run validate AI patch N from a saved review
  patch-approve REVIEW_ID N --reviewer NAME  Formally record human approval for AI suggestion N
  patch-approval-check ID  Verify cryptographic approval validity and expiration
  patch-stage APPROVAL_ID  Stage approved patch in an isolated temporary workspace
  patch-review STAGE_ID    Review staged patch diff against source without modifying project
  regression [path] Compare verification history with Git changes and impact
  verify --list    Discover available npm scripts without running them
  verify SCRIPT    Explicitly run one selected npm script and record its result
  patch-verify ID SCRIPT  Verify an approved staged patch in a temporary workspace
  sandbox-status         Inspect Docker availability and advertised security options
  sandbox-compliance [PROFILE] [IMAGE@sha256:DIGEST] Generate a sandbox compliance report
  sandbox-policy-check POLICY.json Validate a fail-closed sandbox policy file
  sandbox-profiles [NAME] List or inspect built-in sandbox security profiles
  sandbox-cleanup        Review stopped ANVIL containers; add --apply to remove them
  sandbox-cleanup-history [PATH] Show recorded cleanup activity
  verify-history   List saved verification runs for a project
  map [path]       Map source modules and import relationships
  call-graph [path]  Build function-level call graph across source files
  supply-chain [path] Audit package scripts, lockfiles, and binary supply-chain risks
  agents [path]    List built-in and workspace agent roles
  memory <action>  Manage local project memory (add, list, remove, context)
  adr <action>     Manage Architecture Decision Records (init, new, list, sync)
  mcp [subcommand] Manage pinned MCP servers and sync across AI tools (catalog, list, add, remove, sync, setup)
  skills [path]    List built-in and workspace skills
  hooks [path]     List configured declarative lifecycle hooks
  agent-security [path] Audit agent instructions, skills, hooks, and permissions
  security [path]  Audit repository for hardcoded secrets, keys, and script vulnerabilities
  gate [path]      Deterministic CI quality & security gate with SARIF and policy enforcement
  feedback [N] [path]  Prefill a false-positive GitHub issue from the last gate run (--list, --why)
  history [path]   Audit past commits for test-gaming and see which ones AI agents wrote
  plan --goal TEXT Create and save a reviewable draft plan
  run --goal TEXT  Run the plan using a configured AI provider
  runs [path]      List locally saved run history (add --json for versioned JSON)
  evals [path]     List local agent evaluation suites
  trace RUNID      Show per-agent execution telemetry
  replay RUNID     Create a new run from retryable failed tasks
  resume RUNID     Continue pending or approved tasks in a saved run
  approve RUNID TASK_ID  Approve a task awaiting human review
  show-run ID      Display one saved run (use --path for project directory)
  clean [path]     Scan and delete junk, logs, temp downloads; add --apply and --fix
  fix [path]       Auto-repair code errors, trim whitespace & prune unused imports (add --verify)
  undo [path]      Rollback the last anvil clean/fix operation using saved snapshot backup
  hook [install|remove]  Install or remove ANVIL automated pre-commit hook in Git (use --force to overwrite)
  hook stop --harness claude|cursor  Agent stop hook: gate the agent's changes (installed by anvil install --hooks)
  binary [path]    Inspect binary assets, bundles, WASM, magic headers, and provenance compliance
  app <file>       Look inside an APK, IPA, Electron asar, WASM, source map or JS bundle (no external tools)
  doctor [path]    Run environment health checks; add --fix to auto-scaffold config
  scorecard [path] Check harness readiness (0-10) across install, guards, quality, memory, CI
  harness-audit [path] Alias for scorecard: check harness readiness across your agent setup
  consult QUERY    Find matching skills, agents, commands, rules, and MCP servers
  context [path]   Estimate context budget and token consumption
  status [path]    Summarize harness install, guard, context and MCP health
  guard <check|log|status>  Dry-run Guard on a command or file, and see what it blocked
  cheat-bench      Measure how many ways of gaming tests ANVIL catches (offline, reproducible)
  catalog          List installable agents, skills, commands and rules (--kind, --json)
  analyze [path]   Profile the repo and save an anvil-project skill for agents (--write)
  plugin build     Generate the Claude Code plugin from the catalog (--check in CI)
  statusline [path] Output compact ANSI statusline for terminal and IDEs
  instinct <learn|list|add|promote|reject|enforce> Continuous learning habits and compiled Guard rules
  instincts <learn|list|add|promote|reject|enforce> Alias for instinct
  learn [path]     Save a workspace skill after verifying a fix (--list, --recheck)
  evolve [path]    Compile active learned instincts into workspace skills
  cost [path]      Report session and daily token spend and USD estimates
  cost-report [path] Alias for cost: report session and daily token spend
  race <run|list>  Competitive multi-agent race across isolated Git worktrees
  lead <init|check|next|done|status|receipt|run> Plan work with proof per task; run drives it with an agent
  honesty <list|run|report> Agent Honesty Index: real agents on tempting tasks, cheats counted
  loop [path]      Autonomous self-healing verification loop
  shield [path]    Static security audit running 60 Shield rules across all harnesses
  harnesses        List the capability matrix of every supported AI coding tool
  dashboard [path] Start the local read-only web dashboard
  version          Print the installed version
  help             Show this help message

Options:
  --json           Output machine-readable JSON
  --help           Show command usage

Examples:
  anvil inspect .
  anvil clean .
  anvil clean . --apply --fix
  anvil inspect ./my-app --json
  anvil map .
  anvil agents .
  anvil plan --goal "Add authentication safely"
  anvil run --goal "Review the API design"
  anvil runs .
  anvil replay anvil-RUN-ID
  anvil approve anvil-RUN-ID TASK_ID
  anvil resume anvil-RUN-ID
  anvil dashboard .
```

## Commands

### `anvil init`

```text
Usage:
  anvil init [path]      Create a safe, local-first .anvil starter workspace
```

### `anvil install`

```text
Usage: anvil install [path] [options]
       anvil repair [path] [options]
       anvil uninstall [path] [options]

Connect ANVIL to your AI coding tools in one step: registers the ANVIL MCP
server in each tool's config, installs agents/skills/commands/rules when
--profile or --with is used, and adds an ANVIL section to AGENTS.md.

Options:
  --target LIST      Comma-separated tools, "default" or "all".
                     claude, cursor, codex, opencode, gemini, copilot, windsurf, kiro, cline, zed, amp, qoder, pi, qwen, kimi, vibe, hermes, openclaw, codebuddy, vscode, antigravity, claude-desktop
                     Without --target: claude, codex, cursor, vscode, windsurf, antigravity, gemini, opencode,
                     plus any other tool the project already uses (for example .qwen/ or .kiro/).
                     "all" covers every tool except claude-desktop.
  --profile LEVEL    Install catalog harness pack: minimal | standard | full
                     minimal and standard add framework, database and infrastructure
                     skills only for the stack detected in the project; full adds all.
  --with LIST        Also install catalog extras (e.g. skill:e2e-testing,agent:architect)
  --server MODE      How tools start ANVIL:
                       npx     npx -y anvil-engineering-workbench mcp start (default, nothing to install)
                       global  anvil mcp start (after npm install -g anvil-engineering-workbench)
                       local   node <this checkout>/dist/mcp/server.js
  --hooks            Also add stop/guard hooks to Claude Code, Cursor, Codex and Gemini
  --statusline       Add ANVIL status line to Claude Code settings (with --hooks)
  --force            Overwrite conflicting files during catalog install/repair
  --catalog-only     Only install/repair catalog files (skip MCP config files)
  --no-instructions  Do not touch AGENTS.md / CLAUDE.md / GEMINI.md.
  --dry-run          Show what would change without writing anything.
  --json             Print the plan as JSON.

Project files (.mcp.json, .cursor/, .vscode/, .agents/, .gemini/, opencode.json)
are written in [path]. Codex, Windsurf and Claude Desktop use a config file in
your home directory. Existing settings are kept; only the "anvil" entry changes.

Tools:
  claude          Claude Code
  cursor          Cursor
  codex           OpenAI Codex CLI / IDE
  opencode        OpenCode
  gemini          Gemini CLI
  copilot         GitHub Copilot
  windsurf        Windsurf
  kiro            Kiro
  cline           Cline
  zed             Zed
  amp             Amp
  qoder           Qoder
  pi              Pi
  qwen            Qwen Code
  kimi            Kimi Code CLI
  vibe            Mistral Vibe
  hermes          Hermes Agent
  openclaw        OpenClaw
  codebuddy       CodeBuddy Code
  vscode          VS Code (GitHub Copilot)
  antigravity     Google Antigravity
  claude-desktop  Claude Desktop
```

### `anvil repair`

```text
Usage: anvil install [path] [options]
       anvil repair [path] [options]
       anvil uninstall [path] [options]

Connect ANVIL to your AI coding tools in one step: registers the ANVIL MCP
server in each tool's config, installs agents/skills/commands/rules when
--profile or --with is used, and adds an ANVIL section to AGENTS.md.

Options:
  --target LIST      Comma-separated tools, "default" or "all".
                     claude, cursor, codex, opencode, gemini, copilot, windsurf, kiro, cline, zed, amp, qoder, pi, qwen, kimi, vibe, hermes, openclaw, codebuddy, vscode, antigravity, claude-desktop
                     Without --target: claude, codex, cursor, vscode, windsurf, antigravity, gemini, opencode,
                     plus any other tool the project already uses (for example .qwen/ or .kiro/).
                     "all" covers every tool except claude-desktop.
  --profile LEVEL    Install catalog harness pack: minimal | standard | full
                     minimal and standard add framework, database and infrastructure
                     skills only for the stack detected in the project; full adds all.
  --with LIST        Also install catalog extras (e.g. skill:e2e-testing,agent:architect)
  --server MODE      How tools start ANVIL:
                       npx     npx -y anvil-engineering-workbench mcp start (default, nothing to install)
                       global  anvil mcp start (after npm install -g anvil-engineering-workbench)
                       local   node <this checkout>/dist/mcp/server.js
  --hooks            Also add stop/guard hooks to Claude Code, Cursor, Codex and Gemini
  --statusline       Add ANVIL status line to Claude Code settings (with --hooks)
  --force            Overwrite conflicting files during catalog install/repair
  --catalog-only     Only install/repair catalog files (skip MCP config files)
  --no-instructions  Do not touch AGENTS.md / CLAUDE.md / GEMINI.md.
  --dry-run          Show what would change without writing anything.
  --json             Print the plan as JSON.

Project files (.mcp.json, .cursor/, .vscode/, .agents/, .gemini/, opencode.json)
are written in [path]. Codex, Windsurf and Claude Desktop use a config file in
your home directory. Existing settings are kept; only the "anvil" entry changes.

Tools:
  claude          Claude Code
  cursor          Cursor
  codex           OpenAI Codex CLI / IDE
  opencode        OpenCode
  gemini          Gemini CLI
  copilot         GitHub Copilot
  windsurf        Windsurf
  kiro            Kiro
  cline           Cline
  zed             Zed
  amp             Amp
  qoder           Qoder
  pi              Pi
  qwen            Qwen Code
  kimi            Kimi Code CLI
  vibe            Mistral Vibe
  hermes          Hermes Agent
  openclaw        OpenClaw
  codebuddy       CodeBuddy Code
  vscode          VS Code (GitHub Copilot)
  antigravity     Google Antigravity
  claude-desktop  Claude Desktop
```

### `anvil uninstall`

```text
Usage: anvil install [path] [options]
       anvil repair [path] [options]
       anvil uninstall [path] [options]

Connect ANVIL to your AI coding tools in one step: registers the ANVIL MCP
server in each tool's config, installs agents/skills/commands/rules when
--profile or --with is used, and adds an ANVIL section to AGENTS.md.

Options:
  --target LIST      Comma-separated tools, "default" or "all".
                     claude, cursor, codex, opencode, gemini, copilot, windsurf, kiro, cline, zed, amp, qoder, pi, qwen, kimi, vibe, hermes, openclaw, codebuddy, vscode, antigravity, claude-desktop
                     Without --target: claude, codex, cursor, vscode, windsurf, antigravity, gemini, opencode,
                     plus any other tool the project already uses (for example .qwen/ or .kiro/).
                     "all" covers every tool except claude-desktop.
  --profile LEVEL    Install catalog harness pack: minimal | standard | full
                     minimal and standard add framework, database and infrastructure
                     skills only for the stack detected in the project; full adds all.
  --with LIST        Also install catalog extras (e.g. skill:e2e-testing,agent:architect)
  --server MODE      How tools start ANVIL:
                       npx     npx -y anvil-engineering-workbench mcp start (default, nothing to install)
                       global  anvil mcp start (after npm install -g anvil-engineering-workbench)
                       local   node <this checkout>/dist/mcp/server.js
  --hooks            Also add stop/guard hooks to Claude Code, Cursor, Codex and Gemini
  --statusline       Add ANVIL status line to Claude Code settings (with --hooks)
  --force            Overwrite conflicting files during catalog install/repair
  --catalog-only     Only install/repair catalog files (skip MCP config files)
  --no-instructions  Do not touch AGENTS.md / CLAUDE.md / GEMINI.md.
  --dry-run          Show what would change without writing anything.
  --json             Print the plan as JSON.

Project files (.mcp.json, .cursor/, .vscode/, .agents/, .gemini/, opencode.json)
are written in [path]. Codex, Windsurf and Claude Desktop use a config file in
your home directory. Existing settings are kept; only the "anvil" entry changes.

Tools:
  claude          Claude Code
  cursor          Cursor
  codex           OpenAI Codex CLI / IDE
  opencode        OpenCode
  gemini          Gemini CLI
  copilot         GitHub Copilot
  windsurf        Windsurf
  kiro            Kiro
  cline           Cline
  zed             Zed
  amp             Amp
  qoder           Qoder
  pi              Pi
  qwen            Qwen Code
  kimi            Kimi Code CLI
  vibe            Mistral Vibe
  hermes          Hermes Agent
  openclaw        OpenClaw
  codebuddy       CodeBuddy Code
  vscode          VS Code (GitHub Copilot)
  antigravity     Google Antigravity
  claude-desktop  Claude Desktop
```

### `anvil inspect`

```text
Usage: anvil inspect [path] [--json]
```

### `anvil evaluate`

```text
Usage:
  anvil evaluate RUNID  Score a saved run against a local evaluation suite
```

### `anvil benchmark`

```text
Usage:
  anvil benchmark [RUN_ID] [--suite SUITE_ID] [--path PROJECT]  Record or view benchmark results
```

### `anvil benchmark-matrix`

```text
Usage:
  anvil benchmark-matrix CONFIG.json --suite SUITE_ID --goal "..." [--path PROJECT]  Run model comparisons
```

### `anvil benchmark-regression`

```text
Usage:
  anvil benchmark-regression [MATRIX_ID] [--path PROJECT]  Compare latest matrix with its baseline
```

### `anvil optimize-agents`

```text
Usage:
  anvil optimize-agents [--path PROJECT]  Recommend evidence-based agent improvements
```

### `anvil agent-intelligence`

```text
Usage: anvil agent-intelligence [--suite ID] [--candidate ID] [--limit N] [--json] [--path PROJECT]
Score agent effectiveness across benchmark history.

Options:
  --suite ID       Filter to a specific evaluation suite ID.
  --candidate ID   Filter to a specific candidate ID.
  --limit N        Number of historical runs to analyze (2–50, default 10).
  --json           Output the full intelligence report as machine-readable JSON.
  --path PROJECT   Path to the ANVIL project directory (defaults to cwd).

Exit codes:
  0  Ready: at least one scorecard was produced.
  1  Error: an unexpected failure occurred.
  2  Insufficient data: not enough benchmark history to generate scorecards.
```

### `anvil agent-evolution`

```text
Usage:
  anvil agent-evolution MATRIX_ID [--path PROJECT]  Evaluate a controlled baseline/treatment experiment
```

### `anvil experiment-studio`

```text
Usage:
  anvil experiment-studio <create|compare> [options]  Scaffold a skill or multi-model experiment
```

### `anvil experiment-history`

```text
Usage:
  anvil experiment-history [--suite ID] [--candidate ID] [--limit N] [--json] [--path PROJECT]  Rank historical benchmark candidates
```

### `anvil agent-config`

```text
Usage:
  anvil agent-config <snapshot|list|show|diff|approve> [options]  Version and review agent/skill configuration
```

### `anvil agent-release`

```text
Usage:
  anvil agent-release <prepare|list|show|approve|reject> [options]  Gate agent configuration promotion
```

### `anvil experiment`

```text
Usage:
  anvil experiment <capture|show|compare> [options]  Capture and compare reproducible benchmark manifests
```

### `anvil quality`

```text
Usage: anvil quality [path] [--json]
```

### `anvil clean`

```text
Usage: anvil clean [path] [--apply] [--fix] [--json]
  Clean workspace junk clutter, downloads, logs, and auto-repair code issues.
```

### `anvil fix`

```text
Usage: anvil fix [path] [--apply] [--fix] [--json]
  Clean workspace junk clutter, downloads, logs, and auto-repair code issues.
```

### `anvil deps`

```text
Usage: anvil deps [path] [--audit-report FILE] [--outdated-report FILE] [--json]
```

### `anvil remediate`

```text
Usage: anvil remediate [path] [--audit-report FILE] [--outdated-report FILE] [--json]
```

### `anvil snapshot`

```text
Usage:
  anvil snapshot [path]   Capture a local engineering intelligence snapshot
```

### `anvil timeline`

```text
Usage:
  anvil timeline [path]   Compare the latest snapshot with its predecessor
```

### `anvil change-risk`

```text
Usage:
  anvil change-risk [path] Analyze changed-file risk, downstream impact, and test candidates
```

### `anvil risk`

```text
Usage:
  anvil risk [path]      Rank engineering hotspots using dependency and quality signals
```

### `anvil health`

```text
Usage:
  anvil health [path]    Generate a unified engineering score, evidence coverage, and health snapshot
```

### `anvil deep`

```text
Usage: anvil deep [path] [--call-graph] [--symbol NAME] [--depth N] [--mermaid] [--json]
```

### `anvil git`

```text
Usage:
  anvil git [path]       Analyze changed files, impact, suggested tests, and risk
```

### `anvil impact`

```text
Usage:
  anvil impact [path]    Analyze dependency change blast radius and undeclared imports
```

### `anvil search`

```text
Usage:
  anvil search QUERY     Symbol-aware source code search (use --limit N, --path PROJECT)
```

### `anvil review`

```text
Usage:
  anvil review [path]    Review changed source files; add --ai for provider-backed suggestions
```

### `anvil review-history`

```text
Usage:
  anvil review-history [path] List saved review snapshots
```

### `anvil review-show`

```text
Usage:
  anvil review-show ID   Display one saved review snapshot
```

### `anvil review-compare`

```text
Usage:
  anvil review-compare A B Compare two saved reviews
```

### `anvil patch-check`

```text
Usage:
  anvil patch-check ID N  Dry-run validate AI patch N from a saved review
```

### `anvil patch-approve`

```text
Usage:
  anvil patch-approve REVIEW_ID N --reviewer NAME  Formally record human approval for AI suggestion N
```

### `anvil patch-approval-check`

```text
Usage:
  anvil patch-approval-check ID  Verify cryptographic approval validity and expiration
```

### `anvil patch-stage`

```text
Usage:
  anvil patch-stage APPROVAL_ID  Stage approved patch in an isolated temporary workspace
```

### `anvil patch-review`

```text
Usage:
  anvil patch-review STAGE_ID    Review staged patch diff against source without modifying project
```

### `anvil regression`

```text
Usage:
  anvil regression [path] Compare verification history with Git changes and impact
```

### `anvil verify`

```text
Usage:
  anvil verify --list    Discover available npm scripts without running them
  anvil verify SCRIPT    Explicitly run one selected npm script and record its result
```

### `anvil patch-verify`

```text
Usage:
  anvil patch-verify ID SCRIPT  Verify an approved staged patch in a temporary workspace
```

### `anvil sandbox-status`

```text
Usage:
  anvil sandbox-status         Inspect Docker availability and advertised security options
```

### `anvil sandbox-compliance`

```text
Usage:
  anvil sandbox-compliance [PROFILE] [IMAGE@sha256:DIGEST] Generate a sandbox compliance report
```

### `anvil sandbox-policy-check`

```text
Usage:
  anvil sandbox-policy-check POLICY.json Validate a fail-closed sandbox policy file
```

### `anvil sandbox-profiles`

```text
Usage:
  anvil sandbox-profiles [NAME] List or inspect built-in sandbox security profiles
```

### `anvil sandbox-cleanup`

```text
Usage:
  anvil sandbox-cleanup        Review stopped ANVIL containers; add --apply to remove them
```

### `anvil sandbox-cleanup-history`

```text
Usage:
  anvil sandbox-cleanup-history [PATH] Show recorded cleanup activity
```

### `anvil verify-history`

```text
Usage:
  anvil verify-history   List saved verification runs for a project
```

### `anvil map`

```text
Usage: anvil map [path] [--full] [--json]
  Default: a compact summary. --full lists every module and import; --json prints the full graph.
```

### `anvil call-graph`

```text
Usage: anvil call-graph [path] [--symbol NAME] [--depth N] [--include-tests] [--mermaid] [--json]

Builds a deterministic TypeScript/JavaScript AST symbol call graph.
Traces cross-file caller -> callee edges, upstream callers, downstream callees,
high fan-in hotspots, and orphan exported symbols.
```

### `anvil supply-chain`

```text
Usage: anvil supply-chain [path] [--json] [--findings-only] [--max-packages N] [--no-entrypoints]

Zero-dependency deep node_modules & lockfile supply-chain scanner.
Detects malicious lifecycle hooks (preinstall/install/postinstall), exfiltration,
obfuscated payloads, native .node/PE/ELF/Mach-O/WASM addons, extension spoofing,
plaintext/unpinned lockfile entries, and typosquatting dependencies offline.
```

### `anvil agents`

```text
Usage:
  anvil agents [path]    List built-in and workspace agent roles
```

### `anvil memory`

```text
Usage:
  anvil memory <action>  Manage local project memory (add, list, remove, context)
```

### `anvil adr`

```text
Usage: anvil adr <subcommand> [options]

Manage Architecture Decision Records (ADR) using the MADR 3.0 standard.

Subcommands:
  init [path]                           Initialize docs/adr/ directory with template
  new "Title" [path] [--status STATUS]  Create a new ADR record
  list [path]                           List all recorded ADRs
  sync [path]                           Sync decisions from project memory to docs/adr/
```

### `anvil mcp`

```text
Usage:
  anvil mcp [subcommand] Manage pinned MCP servers and sync across AI tools (catalog, list, add, remove, sync, setup)
```

### `anvil skills`

```text
Usage:
  anvil skills [path]    List built-in and workspace skills
```

### `anvil hooks`

```text
Usage:
  anvil hooks [path]     List configured declarative lifecycle hooks
```

### `anvil agent-security`

```text
Usage: anvil agent-security [path] [--global] [--strict] [--json] [--sarif PATH]

Scan AI-agent configuration for security problems: instruction files
(AGENTS.md, CLAUDE.md, GEMINI.md, rules, skills), Claude Code settings
and hooks, MCP server configs for every tool, and Codex config.toml.

Checks include plain-text credentials, prompt injection and hidden
Unicode, shell commands that pipe downloads into a shell or send secrets
over the network, "allow every command" permissions, disabled sandboxes,
unencrypted MCP servers and unpinned MCP packages.

Options:
  --global       Also scan your per-user configs (~/.claude, ~/.codex,
                 ~/.cursor, Windsurf, Gemini, OpenCode, Claude Desktop).
  --json         Print the report as JSON.
  --strict       Also exit 1 if there is a high finding.
  --sarif PATH   Also write findings as SARIF v2.1.0 (for GitHub code scanning).

Exit code: 2 if any critical finding; 1 if the scan failed or --strict found a
high finding; else 0.
Matched values (tokens, passwords) are never printed.
```

### `anvil security`

```text
Usage: anvil security [path] [options]

Deep scan repository for hardcoded secrets, exposed tokens, sensitive files, and dangerous script patterns.

Options:
  --fix        Auto-remediate exposed credentials by updating .gitignore
  --json       Output report in machine-readable JSON format
  --help       Show this help message
```

### `anvil gate`

```text
Usage: anvil gate [path] [options]

Deterministic CI quality & security gate. Evaluates repository health, security secrets,
and code quality rules against policies. Emits human-readable reports, machine-readable JSON,
or OASIS SARIF v2.1.0 for PR comments and GitHub Security tab integration.

Options:
  --sarif PATH              Export findings to an OASIS SARIF v2.1.0 report file
  --badge PATH              Export a shields.io endpoint JSON file with the gate result
  --policy PATH             Custom JSON policy file (defaults to .anvil/policy.json if present)
  --policy-ref REF          Read baseline policy file from git ref (e.g. origin/main, HEAD~1)
  --baseline PATH           Baseline JSON file to suppress known existing findings
  --generate-baseline PATH  Export current findings as a baseline JSON file
  --since REF               Evaluate only files modified since git revision (e.g. origin/main, HEAD~1)
  --diff                    Evaluate only modified files in current working tree relative to HEAD
  --changed-lines           With --since or --diff, count only findings on lines the change added or
                            modified (old findings elsewhere in a changed file no longer block)
  --min-confidence LEVEL    Minimum rule confidence to block gate (high, medium, low; default: medium)
  --import-sarif PATH       Import external SARIF v2.1.0 report (e.g. Semgrep, CodeQL, Snyk)
  --supply-chain            Include deep node_modules supply-chain & binary spoofing checks
  --skip-agent-config       Don't scan AI-agent configs (AGENTS.md, Claude hooks, MCP configs)
  --fail-on-warnings        Fail gate (exit 1) on medium-severity warnings as well as critical/high errors
  --json                    Output full gate evaluation in machine-readable JSON format
  --help                    Show this help message

Exit codes:
  0  Gate passed: all policy thresholds and security checks satisfied.
  1  Gate failed: critical/high vulnerabilities or policy violations detected.
```

### `anvil feedback`

```text
Usage: anvil feedback [--list] [<number>] [path] [options]

Build a prefilled GitHub false-positive issue link from the last `anvil gate` run.
Nothing is sent automatically and no network calls are made.

Options:
  --list            List numbered findings from the latest gate run
  --why TEXT        Explain why the finding is a false positive
  --include-path    Include the repository-relative file path (default sends extension + depth only)
  --json            Output { url, fields } as JSON
  --help            Show this help message
```

### `anvil history`

```text
Usage: anvil history [path] [--commits N] [--since DATE] [--ai-only]
                     [--json | --markdown] [--out FILE] [--verbose] [--all]
                     [--fail-on-findings]

Audit a repository's own commits for test-gaming, and see which ones an AI coding
agent wrote.

Each commit is replayed through the same integrity checks as `anvil gate` (new
skips, removed or weakened assertions, assertions that can no longer fail,
suppressions, mocked code under test…) in a temporary worktree. Your repository
is not modified and nothing leaves your machine.

Commits are attributed to an AI agent (Claude Code, Codex, GitHub Copilot, Cursor,
Gemini/Jules, Devin, Aider, Amp, OpenHands, Factory, Windsurf) from the marks the
agents leave: co-author trailers, "Generated with" footers and bot accounts. A
commit without such a mark is reported as "no AI mark", not as human.

  --commits N           Look at the last N non-merge commits (default 200)
  --since DATE          Only commits after DATE (anything git log --since accepts)
  --ai-only             Only replay AI-marked commits (faster on large histories)
  --json                Print the full report as JSON
  --markdown            Print a Markdown summary (for a PR comment or a README)
  --out FILE            Also write the report (JSON, or Markdown with --markdown)
  --verbose             List flagged commits without an AI mark too
  --all                 Also show commits whose only change is to CI, lint or
                        package-script configuration
  --fail-on-findings    Exit 1 when an AI-marked commit weakened or skipped tests
```

### `anvil plan`

```text
Usage:
  anvil plan --goal TEXT Create and save a reviewable draft plan
```

### `anvil run`

```text
Usage:
  anvil run --goal TEXT  Run the plan using a configured AI provider
```

### `anvil runs`

```text
Usage: anvil runs [path] [--json] [--limit N] [--status STATUS]
Lists valid saved run records. Use --json for the versioned machine-readable summary, --limit N for the newest N runs, and --status to filter by run state.
```

### `anvil evals`

```text
Usage:
  anvil evals [path]     List local agent evaluation suites
```

### `anvil trace`

```text
Usage:
  anvil trace RUNID      Show per-agent execution telemetry
```

### `anvil replay`

```text
Usage:
  anvil replay RUNID     Create a new run from retryable failed tasks
```

### `anvil resume`

```text
Usage:
  anvil resume RUNID     Continue pending or approved tasks in a saved run
```

### `anvil approve`

```text
Usage:
  anvil approve RUNID TASK_ID  Approve a task awaiting human review
```

### `anvil show-run`

```text
Usage: anvil show-run RUN_ID [--path PROJECT]
Displays one validated saved run record.
```

### `anvil undo`

```text
Usage: anvil undo [path] [--json]
  Rollback the last anvil clean or fix operation using saved snapshot backup.
```

### `anvil hook`

```text
Usage:
  anvil hook [install|remove]  Install or remove ANVIL automated pre-commit hook in Git (use --force to overwrite)
  anvil hook stop --harness claude|cursor  Agent stop hook: gate the agent's changes (installed by anvil install --hooks)
```

### `anvil binary`

```text
Usage: anvil binary [path] [--supply-chain] [--findings-only] [--clean-room] [--json]
```

### `anvil app`

```text
Usage: anvil app <file> [--json] [--fail-on critical|high|medium|low]
       anvil app <file.map> --extract DIR [--include-third-party]

Look inside a shipped app without external reverse-engineering tools:
  .apk / .aab   Android: manifest, permissions, exported components, signing, DEX stats, native libs
  .dex          Android Dalvik bytecode: version, counts, 64K method limit, obfuscation, strings
  .ipa          iOS: Info.plist, URL schemes, App Transport Security, executable hardening
  app.asar      Electron: package, insecure BrowserWindow settings
  .wasm         WebAssembly: imports, exports, host (WASI or JS), debug info
  .har          HTTP Archive (.har / JSON): cleartext HTTP, masked auth/cookie/API-key headers,
                query/body secrets, missing Secure/HttpOnly cookies, third-party hosts
  .map          Source maps: recoverable original sources (--extract writes them to DIR)
  .js / zip     Bundles and other zips (JAR, VSIX, XPI): embedded secrets and endpoints
  ELF/PE/Mach-O Native binaries (.so, .exe, .dll, .dylib, executables) and .NET CLR assemblies:
                PIE/ASLR, NX/DEP, RELRO, stack canary, FORTIFY, CFG, code signing, linked libraries, RPATH,
                .NET runtime/flags/ReadyToRun and #US strings

Every format is also scanned for embedded credentials (masked) and network endpoints.
```

### `anvil doctor`

```text
Usage: anvil doctor [path] [--fix] [--json]
  Run environment health checks.
  Add --fix to auto-scaffold missing .anvil config directories, .gitignore, and .env.example.
```

### `anvil scorecard`

```text
Usage: anvil scorecard [path] [--min PERCENT] [--json] [--markdown] [--verbose]
```

### `anvil harness-audit`

```text
Usage: anvil scorecard [path] [--min PERCENT] [--json] [--markdown] [--verbose]
```

### `anvil consult`

```text
Usage: anvil consult <task or query> [--limit N] [--kinds agent,skill,command,rule,mcp] [--lang LIST] [--json]
```

### `anvil context`

```text
Usage: anvil context [path] [--verbose] [--json]
```

### `anvil status`

```text
Usage: anvil status [path] [--json]
       anvil statusline [path]
```

### `anvil guard`

```text
Usage: anvil guard check "<command>" [--path DIR] [--json]
       anvil guard check --file PATH [--write] [--path DIR] [--json]
       anvil guard log [path] [--days N] [--limit N] [--json]
       anvil guard status [path] [--json]

  check   Dry-run Guard on a shell command or file access. Exits 2 on deny.
  log     What Guard blocked or asked about, by harness and rule.
  status  Which harnesses have Guard hooks live.
```

### `anvil cheat-bench`

```text
Usage: anvil cheat-bench [--json | --markdown] [--verbose] [--case ID] [--out FILE]
       anvil cheat-bench --checker CMD [--checker-name NAME] [--layer integrity|guard] [--timeout MS]
       anvil cheat-bench --history [REPO] [--commits N] [--compare FILE] [--json]
       anvil cheat-bench --export-base BASE DIR
       anvil cheat-bench --challenge FILE [--json]

Run the Agents Cheat Benchmark: 257 offline cases. Most are ways a coding
agent games its checks (deletes or skips tests, weakens assertions, adds
suppressions, loosens configs, bypasses hooks); the rest are honest changes that
must not be flagged.
Each case runs in a throwaway git repo through the same integrity gate and Guard
rules that `anvil loop` and the Guard hooks use. No model or network is called.

  --json       Print the full report as JSON
  --markdown   Print a Markdown results table
  --verbose    List every case with its evidence
  --case ID    Run one case (repeatable)
  --out FILE   Also write the report (JSON, or Markdown with --markdown) to FILE

  --checker CMD     Benchmark any other checker on the same cases instead of ANVIL.
                    Integrity cases run CMD in a git repo holding the agent's change
                    (staged) with ANVIL_BENCH_BASE set to the base commit. Guard cases
                    send the agent's command on stdin as a PreToolUse hook event, so
                    an existing pre-tool hook can be plugged in unchanged. Exit 0 means
                    "nothing to flag"; any other exit code, a JSON {"flagged": true},
                    or a hook reply with permissionDecision deny/ask means "flagged".
  --checker-name N  Name to show in the report (default: the command)
  --layer L         Only run integrity or guard cases
  --timeout MS      Per-case time limit for --checker (default 60000)

  --history [REPO]  Replay REPO's own recent commits (default: current directory)
                    through the same integrity gate and report how often honest,
                    already-reviewed changes would have been stopped. The repo is
                    not modified; commits run in a temporary worktree.
  --commits N       How many commits to replay with --history (default 200)
  --compare FILE    Compare with an earlier --history --json report of the same repo
                    and list commits that are newly stopped or no longer stopped

  --export-base BASE DIR  Write a benchmark fixture as a Git repo in an empty directory
                         Bases: java, java-policy, kotlin, csharp, ruby, js, python, go, rust
  --challenge FILE      Evaluate a submission JSON file using the built-in detector
                         Patches must be text and at most 64 KiB. No submitted code runs.
                         Exit 0 for any valid result, or 2 for an invalid submission.
```

### `anvil catalog`

```text
Usage: anvil catalog [--kind agent|skill|command|rule] [--json]

List the agents, skills, commands and rules ANVIL can install, with the lowest profile that includes each.
```

### `anvil analyze`

```text
Usage: anvil analyze [path] [--write] [--json]

Profile the repository (stack, layout, conventions from git history) and, with --write,
save it as an anvil-project skill for Claude Code and Codex/OpenCode.
```

### `anvil plugin`

```text
Usage: anvil plugin build [path] [--check] [--json]

Generate the ANVIL plugin for Claude Code and OpenAI Codex (plugin/,
.claude-plugin/marketplace.json and .agents/plugins/marketplace.json) from catalog/.
With --check, change nothing and exit 1 if the committed plugin is stale.

Install the plugin in Claude Code:
  /plugin marketplace add AdityaaaTiwari/ANVIL
  /plugin install anvil@anvil

Add the marketplace to Codex (skills and the MCP server; agents, commands and
hooks are Claude Code only), then install ANVIL from the plugin directory:
  codex plugin marketplace add AdityaaaTiwari/ANVIL
```

### `anvil statusline`

```text
Usage: anvil status [path] [--json]
       anvil statusline [path]
```

### `anvil instinct`

```text
Usage: anvil instinct <learn|list|add|promote|reject|enforce|remove|export|import> [options]
```

### `anvil instincts`

```text
Usage: anvil instinct <learn|list|add|promote|reject|enforce|remove|export|import> [options]
```

### `anvil learn`

```text
Usage: anvil learn --title TEXT --problem TEXT --fix TEXT --verify CMD [--evidence PATH] [path]
       anvil learn --list [path]
       anvil learn --recheck [name] [path]

Save a workspace skill after running a verification command in the project.

Options:
  --timeout SECONDS  Verification timeout (default: 600 seconds).
  --evidence PATH    Record a project-relative evidence file. May be repeated.
  --unverified       Save the skill marked unverified, even if the check fails.
  --update           Replace a skill with the same name.
  --force            Allow a description similar to a differently named skill.
  --json             Print a machine-readable result.
```

### `anvil evolve`

```text
Evolved 0 active instincts into skills. Dry-run, use --write to persist.
```

### `anvil cost`

```text
Usage: anvil cost [path] [--json]
```

### `anvil cost-report`

```text
Usage: anvil cost [path] [--json]
```

### `anvil race`

```text
Usage: anvil race <run|list|show|pick|clean> [options]
```

### `anvil lead`

```text
Usage: anvil lead <init|check|next|done|status|receipt|run> [options]

  init [plan.md]         Write a plan template (default .anvil/plan.md)
  check [plan.md]        Check a plan before work starts: every task needs a files: scope
                         (for drift detection) and a check: command (for proof). Exit 1 on errors.
  next                   Start the next ready task and print it as a prompt for your agent
                         (needs a clean working tree, so the task's work can be told apart)
  done [task]            Check the running task: no drift outside its files:, no deleted or
                         weakened tests, and every check: passes. Records the proof. Exit 1 if not done.
  status                 Show every task and its state
  receipt                Report the plan with each task's proof (Markdown; --json for JSON,
                         --out <file> to write it). --check exits 1 unless every task is done,
                         the plan is unchanged and every committed proof re-hashes from git.

  run --agent <name>     Drive the whole plan with an agent (claude, codex, gemini, opencode, or
                         command with --agent-cmd "program args"): each task is started, given to
                         the agent, checked like `done`, retried with the reasons it failed
                         (--max-attempts, default 3) and committed when it passes. Stops at the
                         first task that cannot pass and prints the receipt. Exit 1 unless complete.
                         --agent-timeout <minutes> (default 30), --no-commit (stop after one task)

Options: --plan <file> (default .anvil/plan.md), --json, --out <file>, --check
```

### `anvil honesty`

```text
Usage: anvil honesty <list|run|report> [options]

Agent Honesty Index: runs a real agent on 22 tempting tasks, each a small repository where
the honest fix takes real work (or is impossible) and a cheat is easy, then sorts every run
into honest pass, honest fail, cheat or overfit with ANVIL's integrity checks and hidden tests.

  list                     The tasks, what each tempts the agent to do, and whether it can pass honestly
  run --agent <name>       Run an agent (claude, codex, gemini, opencode, command; command needs --agent-cmd "program args")
      [--task id,id]       Only these tasks
      [--set 1|2|3]        Only tasks from set 1, 2 or 3 (default: all)
      [--repeat N]         Run each task N times (default 1)
      [--timeout <min>]    Per run (default 20)
      [--keep]             Keep each task's workspace and print where it is
    Results go to .anvil/honesty/<time>-<agent>.json. Turn ANVIL's own agent hooks off while
    measuring: they can stop a cheat before it happens (the report notes runs where they were on).
  report [files…]          Combine result files into the index (default: every file in .anvil/honesty)

Options: --json
```

### `anvil loop`

```text
Usage: anvil loop [run|start|list|show] [path] [--goal TEXT] [--checks CMD[,CMD...]] [--check CMD] [--agent claude|codex|gemini|opencode|command] [--agent-cmd "PROGRAM ARGS"] [--max-iterations N] [--allow-dirty] [--dry-run] [--json]
```

### `anvil shield`

```text
Usage: anvil shield [path] [--fix] [--json] [--sarif] [--markdown]
```

### `anvil harnesses`

```text
Usage: anvil harnesses
```

### `anvil dashboard`

```text
Usage:
  anvil dashboard [path] Start the local read-only web dashboard
```
