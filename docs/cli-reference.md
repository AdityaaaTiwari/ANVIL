# CLI Reference

> Generated from `anvil --help` and each command's `--help` output. Run `npm run docs:cli` after changing CLI flags or commands.

## Command index

| Command | Help anchor |
| --- | --- |
| `anvil demo` | [`demo`](#anvil-demo) |
| `anvil install` | [`install`](#anvil-install) |
| `anvil uninstall` | [`uninstall`](#anvil-uninstall) |
| `anvil doctor` | [`doctor`](#anvil-doctor) |
| `anvil status` | [`status`](#anvil-status) |
| `anvil dashboard` | [`dashboard`](#anvil-dashboard) |
| `anvil check` | [`check`](#anvil-check) |
| `anvil prove` | [`prove`](#anvil-prove) |
| `anvil mutate` | [`mutate`](#anvil-mutate) |
| `anvil explain` | [`explain`](#anvil-explain) |
| `anvil gate` | [`gate`](#anvil-gate) |
| `anvil review` | [`review`](#anvil-review) |
| `anvil history` | [`history`](#anvil-history) |
| `anvil guard` | [`guard`](#anvil-guard) |
| `anvil hook` | [`hook`](#anvil-hook) |
| `anvil feedback` | [`feedback`](#anvil-feedback) |
| `anvil learn` | [`learn`](#anvil-learn) |
| `anvil inspect` | [`inspect`](#anvil-inspect) |
| `anvil map` | [`map`](#anvil-map) |
| `anvil deep` | [`deep`](#anvil-deep) |
| `anvil call-graph` | [`call-graph`](#anvil-call-graph) |
| `anvil search` | [`search`](#anvil-search) |
| `anvil impact` | [`impact`](#anvil-impact) |
| `anvil change-risk` | [`change-risk`](#anvil-change-risk) |
| `anvil risk` | [`risk`](#anvil-risk) |
| `anvil git` | [`git`](#anvil-git) |
| `anvil health` | [`health`](#anvil-health) |
| `anvil quality` | [`quality`](#anvil-quality) |
| `anvil snapshot` | [`snapshot`](#anvil-snapshot) |
| `anvil timeline` | [`timeline`](#anvil-timeline) |
| `anvil deps` | [`deps`](#anvil-deps) |
| `anvil remediate` | [`remediate`](#anvil-remediate) |
| `anvil supply-chain` | [`supply-chain`](#anvil-supply-chain) |
| `anvil security` | [`security`](#anvil-security) |
| `anvil shield` | [`shield`](#anvil-shield) |
| `anvil agent-security` | [`agent-security`](#anvil-agent-security) |
| `anvil binary` | [`binary`](#anvil-binary) |
| `anvil app` | [`app`](#anvil-app) |
| `anvil context` | [`context`](#anvil-context) |
| `anvil cost` | [`cost`](#anvil-cost) |
| `anvil cost-report` | [`cost-report`](#anvil-cost-report) |
| `anvil plan` | [`plan`](#anvil-plan) |
| `anvil run` | [`run`](#anvil-run) |
| `anvil runs` | [`runs`](#anvil-runs) |
| `anvil show-run` | [`show-run`](#anvil-show-run) |
| `anvil trace` | [`trace`](#anvil-trace) |
| `anvil replay` | [`replay`](#anvil-replay) |
| `anvil resume` | [`resume`](#anvil-resume) |
| `anvil approve` | [`approve`](#anvil-approve) |
| `anvil lead` | [`lead`](#anvil-lead) |
| `anvil race` | [`race`](#anvil-race) |
| `anvil loop` | [`loop`](#anvil-loop) |
| `anvil honesty` | [`honesty`](#anvil-honesty) |
| `anvil review-history` | [`review-history`](#anvil-review-history) |
| `anvil review-show` | [`review-show`](#anvil-review-show) |
| `anvil review-compare` | [`review-compare`](#anvil-review-compare) |
| `anvil regression` | [`regression`](#anvil-regression) |
| `anvil patch-review` | [`patch-review`](#anvil-patch-review) |
| `anvil patch-stage` | [`patch-stage`](#anvil-patch-stage) |
| `anvil patch-approve` | [`patch-approve`](#anvil-patch-approve) |
| `anvil patch-approval-check` | [`patch-approval-check`](#anvil-patch-approval-check) |
| `anvil patch-check` | [`patch-check`](#anvil-patch-check) |
| `anvil patch-verify` | [`patch-verify`](#anvil-patch-verify) |
| `anvil cheat-bench` | [`cheat-bench`](#anvil-cheat-bench) |
| `anvil evals` | [`evals`](#anvil-evals) |
| `anvil evaluate` | [`evaluate`](#anvil-evaluate) |
| `anvil benchmark` | [`benchmark`](#anvil-benchmark) |
| `anvil benchmark-matrix` | [`benchmark-matrix`](#anvil-benchmark-matrix) |
| `anvil benchmark-regression` | [`benchmark-regression`](#anvil-benchmark-regression) |
| `anvil optimize-agents` | [`optimize-agents`](#anvil-optimize-agents) |
| `anvil agent-evolution` | [`agent-evolution`](#anvil-agent-evolution) |
| `anvil agent-intelligence` | [`agent-intelligence`](#anvil-agent-intelligence) |
| `anvil experiment` | [`experiment`](#anvil-experiment) |
| `anvil experiment-studio` | [`experiment-studio`](#anvil-experiment-studio) |
| `anvil experiment-history` | [`experiment-history`](#anvil-experiment-history) |
| `anvil agent-config` | [`agent-config`](#anvil-agent-config) |
| `anvil agent-release` | [`agent-release`](#anvil-agent-release) |
| `anvil sandbox-profiles` | [`sandbox-profiles`](#anvil-sandbox-profiles) |
| `anvil sandbox-cleanup-history` | [`sandbox-cleanup-history`](#anvil-sandbox-cleanup-history) |
| `anvil sandbox-cleanup` | [`sandbox-cleanup`](#anvil-sandbox-cleanup) |
| `anvil sandbox-policy-check` | [`sandbox-policy-check`](#anvil-sandbox-policy-check) |
| `anvil sandbox-compliance` | [`sandbox-compliance`](#anvil-sandbox-compliance) |
| `anvil sandbox-status` | [`sandbox-status`](#anvil-sandbox-status) |
| `anvil catalog` | [`catalog`](#anvil-catalog) |
| `anvil skills` | [`skills`](#anvil-skills) |
| `anvil agents` | [`agents`](#anvil-agents) |
| `anvil hooks` | [`hooks`](#anvil-hooks) |
| `anvil mcp` | [`mcp`](#anvil-mcp) |
| `anvil plugin` | [`plugin`](#anvil-plugin) |
| `anvil harnesses` | [`harnesses`](#anvil-harnesses) |
| `anvil consult` | [`consult`](#anvil-consult) |
| `anvil analyze` | [`analyze`](#anvil-analyze) |
| `anvil instinct` | [`instinct`](#anvil-instinct) |
| `anvil instincts` | [`instincts`](#anvil-instincts) |
| `anvil evolve` | [`evolve`](#anvil-evolve) |
| `anvil memory` | [`memory`](#anvil-memory) |
| `anvil adr` | [`adr`](#anvil-adr) |
| `anvil statusline` | [`statusline`](#anvil-statusline) |
| `anvil scorecard` | [`scorecard`](#anvil-scorecard) |
| `anvil harness-audit` | [`harness-audit`](#anvil-harness-audit) |
| `anvil init` | [`init`](#anvil-init) |
| `anvil repair` | [`repair`](#anvil-repair) |
| `anvil clean` | [`clean`](#anvil-clean) |
| `anvil fix` | [`fix`](#anvil-fix) |
| `anvil undo` | [`undo`](#anvil-undo) |
| `anvil verify` | [`verify`](#anvil-verify) |
| `anvil verify-history` | [`verify-history`](#anvil-verify-history) |

## `anvil --help`

```text
ANVIL — The AI Engineering Workbench

Usage: anvil <command> [options]

Start
  demo         See three changes caught and fixed in a temporary repository
  install      Connect ANVIL to your coding tools
  uninstall    Remove ANVIL from your coding tools
  doctor       Check your environment and suggest the next step
  status       Show install, Guard and MCP status

Check
  check        Check branch changes against the gate policy
  prove        Run the tests from before a change on the code after it
  mutate       Break the changed lines on purpose and show which bugs your tests miss
  explain      Show what changed, why it matters and how to fix a numbered finding
  gate         Enforce repository policy in CI
  review       Review changed source files for unsafe code
  history      Find past commits that weakened tests

Guard
  guard        Check a command or file access and inspect decisions
  hook         Manage Git hooks and handle agent events

Learn from mistakes
  feedback     Report a false positive from the last gate run
  learn        Save a verified fix as a workspace skill

See
  dashboard    Open the local read-only dashboard

Measure ANVIL
  cheat-bench  Measure how well ANVIL detects test gaming

Other
  help --all   List every command
  version      Print the installed version

Examples
  anvil install . --hooks
  anvil check
  anvil history . --commits 200

All 100+ commands: anvil help --all
```

## `anvil help --all`

```text
ANVIL — The AI Engineering Workbench

Usage: anvil <command> [options]

Start & setup
  demo                     See three changes caught and fixed in a temporary repository
  install                  Connect ANVIL to your coding tools
  uninstall                Remove ANVIL from your coding tools
  doctor                   Check your environment and suggest the next step
  status                   Show install, Guard and MCP status
  dashboard                Open the local read-only dashboard
  help                     List every command
  version                  Print the installed version

Check & gate
  check                    Check branch changes against the gate policy
  prove                    Run the tests from before a change on the code after it
  mutate                   Break the changed lines on purpose and show which bugs your tests miss
  explain                  Show what changed, why it matters and how to fix a numbered finding
  gate                     Enforce repository policy in CI
  review                   Review changed source files for unsafe code
  history                  Find past commits that weakened tests

Guard & hooks
  guard                    Check a command or file access and inspect decisions
  hook                     Manage Git hooks and handle agent events

Learn
  feedback                 Report a false positive from the last gate run
  learn                    Save a verified fix as a workspace skill

Code intelligence
  inspect                  Analyze project languages, tooling, dependencies, and scripts
  map                      Map source modules and import relationships
  deep                     Analyze AST symbols, circular imports, and change impact
  call-graph               Build function-level call graph across source files
  search                   Symbol-aware source code search (use --limit N, --path PROJECT)
  impact                   Analyze dependency change blast radius and undeclared imports
  change-risk              Analyze changed-file risk, downstream impact, and test candidates
  risk                     Rank engineering hotspots using dependency and quality signals
  git                      Analyze changed files, impact, suggested tests, and risk
  health                   Generate a unified engineering score, evidence coverage, and health snapshot
  quality                  Generate an evidence-based static engineering quality report
  snapshot                 Capture a local engineering intelligence snapshot
  timeline                 Compare the latest snapshot with its predecessor
  deps                     Analyze npm dependencies, licenses, and imported security reports
  remediate                Advisory remediation plan for vulnerable and outdated dependencies
  supply-chain             Audit package scripts, lockfiles, and binary supply-chain risks
  security                 Audit repository for hardcoded secrets, keys, and script vulnerabilities
  shield                   Static security audit running 60 Shield rules across all harnesses
  agent-security           Audit agent instructions, skills, hooks, and permissions
  binary                   Inspect binary assets, bundles, WASM, magic headers, and provenance compliance
  app                      Look inside an APK, IPA, Electron asar, WASM, source map or JS bundle (no external tools)
  context                  Estimate context budget and token consumption
  cost                     Report session and daily token spend and USD estimates (cost-report is an alias of cost)

Agent workflows
  plan                     Create and save a reviewable draft plan
  run                      Run the plan using a configured AI provider
  runs                     List locally saved run history (add --json for versioned JSON)
  show-run                 Display one saved run (use --path for project directory)
  trace                    Show per-agent execution telemetry
  replay                   Create a new run from retryable failed tasks
  resume                   Continue pending or approved tasks in a saved run
  approve                  Approve a task awaiting human review
  lead                     Plan work with proof per task; run drives it with an agent
  race                     Competitive multi-agent race across isolated Git worktrees
  loop                     Autonomous self-healing verification loop
  honesty                  Agent Honesty Index: real agents on tempting tasks, cheats counted

Reviews & patches
  review-history           List saved review snapshots
  review-show              Display one saved review snapshot
  review-compare           Compare two saved reviews
  regression               Compare verification history with Git changes and impact
  patch-review             Review staged patch diff against source without modifying project
  patch-stage              Stage approved patch in an isolated temporary workspace
  patch-approve            Formally record human approval for AI suggestion N
  patch-approval-check     Verify cryptographic approval validity and expiration
  patch-check              Dry-run validate AI patch N from a saved review
  patch-verify             Verify an approved staged patch in a temporary workspace

Benchmarks & experiments
  cheat-bench              Measure how well ANVIL detects test gaming
  evals                    List local agent evaluation suites
  evaluate                 Score a saved run against a local evaluation suite
  benchmark                Record or view benchmark results
  benchmark-matrix         Run model comparisons
  benchmark-regression     Compare latest matrix with its baseline
  optimize-agents          Recommend evidence-based agent improvements
  agent-evolution          Evaluate a controlled baseline/treatment experiment
  agent-intelligence       Score agent effectiveness across benchmark history
  experiment               Capture and compare reproducible benchmark manifests
  experiment-studio        Scaffold a skill or multi-model experiment
  experiment-history       Rank historical benchmark candidates
  agent-config             Version and review agent/skill configuration
  agent-release            Gate agent configuration promotion

Sandbox
  sandbox-profiles         List or inspect built-in sandbox security profiles
  sandbox-cleanup-history  Show recorded cleanup activity
  sandbox-cleanup          Review stopped ANVIL containers; add --apply to remove them
  sandbox-policy-check     Validate a fail-closed sandbox policy file
  sandbox-compliance       Generate a sandbox compliance report
  sandbox-status           Inspect Docker availability and advertised security options

Catalog & harness
  catalog                  List installable agents, skills, commands and rules (--kind, --json)
  skills                   List built-in and workspace skills
  agents                   List built-in and workspace agent roles
  hooks                    List configured declarative lifecycle hooks
  mcp                      Manage pinned MCP servers and sync across AI tools (catalog, list, add, remove, sync, setup)
  plugin                   Generate the Claude Code plugin from the catalog (--check in CI)
  harnesses                List the capability matrix of every supported AI coding tool
  consult                  Find matching skills, agents, commands, rules, and MCP servers
  analyze                  Profile the repo and save an anvil-project skill for agents (--write)
  instinct                 Continuous learning habits and compiled Guard rules (instincts is an alias of instinct)
  evolve                   Compile active learned instincts into workspace skills
  memory                   Manage local project memory (add, list, remove, context)
  adr                      Manage Architecture Decision Records (init, new, list, sync)
  statusline               Output compact ANSI statusline for terminal and IDEs
  scorecard                Check harness readiness (0-10) across install, guards, quality, memory, CI (harness-audit is an alias of scorecard)

Workspace
  init                     Create a safe, local-first .anvil starter workspace
  repair                   Restore or update installed ANVIL harness files without losing edits
  clean                    Clean workspace junk files and logs; use --apply to delete, --fix to repair code
  fix                      Auto-fix code issues, unused imports, and formatting
  undo                     Rollback the last anvil clean/fix operation using saved snapshot backup
  verify                   List project scripts or run one and record the result
  verify-history           List saved verification runs for a project

Use anvil <command> --help for usage and options, including --json where supported.
```

## Commands

### `anvil demo`

```text
Usage: anvil demo [--keep] [--json]

See three changes caught and fixed in a temporary repository

Options:
  --keep  Keep the restored demo repository and print its path
  --json  Print machine-readable JSON

Example: anvil demo --keep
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

### `anvil doctor`

```text
Usage: anvil doctor [path] [--fix] [--json]
  Run environment health checks.
  Add --fix to auto-scaffold missing .anvil config directories, .gitignore, and .env.example.
```

### `anvil status`

```text
Usage: anvil status [path] [--json]
       anvil statusline [path]
```

### `anvil dashboard`

```text
Usage: anvil dashboard [path]

Open the local read-only dashboard
```

### `anvil check`

```text
Usage: anvil check [path] [--base REF | --staged | --all] [--strict] [--json]

Check branch changes against the gate policy

Options:
  --base REF  Check changed lines since REF, including local changes
  --staged    Check exactly what the next commit would change (the pre-commit hook runs this)
  --all       Check the whole repository
  --strict    Fail on medium warnings as well
  --json  Print machine-readable JSON

Example: anvil check . --base main
```

### `anvil prove`

```text
Usage: anvil prove [path] [--base REF] [--test CMD] [--setup CMD] [--timeout SECONDS] [--json]

Run the tests from before a change on the code after it

Options:
  --base REF         Compare with REF instead of the default branch
  --test CMD         Test command (default: the one ANVIL detects)
  --setup CMD        Run this first in each copy, for example "npm run build"
  --timeout SECONDS  Stop each command after this time (default 600)
  --json  Print machine-readable JSON

Example: anvil prove . --test "npm test"
```

### `anvil mutate`

```text
Usage: anvil mutate [path] [--base REF] [--missed] [--test CMD] [--setup CMD] [--max N] [--budget SECONDS] [--timeout SECONDS] [--jobs N] [--min PERCENT] [--json]

Break the changed lines on purpose and show which bugs your tests miss

Options:
  --base REF         Break the lines changed since REF instead of the default branch
  --missed           Retry only saved misses (0 caught all, 1 still missed, 2 no answer). Reuse the saved test and setup unless overridden
  --test CMD         Test command (default: the one ANVIL detects). The tests next to the change run first
  --setup CMD        Run this in the copy before each test run, for example "npm run build"
  --max N            Try at most N bugs (default 20)
  --budget SECONDS   Start no new test run after this time (default 300)
  --timeout SECONDS  Stop each command after this time (default 600)
  --jobs N           Copies in which the tests next to the change run at the same time (default: half of the cores, at most 4)
  --min PERCENT      Fail when the tests catch less than this
  --json  Print machine-readable JSON

Example: anvil mutate . --test "npx vitest run tests/price.test.ts"
```

### `anvil explain`

```text
Usage: anvil explain NUMBER [path] [--json]

Show what changed, why it matters and how to fix a numbered finding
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
  --tests-since REF         Evaluate the whole project, and also check what changed in the tests, CI files and
                            policy since git revision. Without this, --since or --diff, a weakened test passes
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

### `anvil review`

```text
Usage: anvil review [path] [--path DIR] [--base REF] [--all] [--ai] [--json]

Review changed source files for unsafe code

Options:
  --base REF  Compare with a Git revision
  --all       Review every source file
  --ai        Request provider-backed suggestions
  --path DIR  Set the project directory
  --json  Print machine-readable JSON

Example: anvil review . --base main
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

### `anvil hook`

```text
Usage: anvil hook [install|remove]
       anvil hook stop --harness claude|cursor

Manage Git hooks and handle agent events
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

### `anvil inspect`

```text
Usage: anvil inspect [path] [--json]

Analyze project languages, tooling, dependencies, and scripts

Options:
  [path]  Project directory (default is the current directory)
  --json  Print machine-readable JSON

Example: anvil inspect . --json
```

### `anvil map`

```text
Usage: anvil map [path] [--full] [--json]

Map source modules and import relationships

Options:
  --full  List every module and import instead of the compact summary
  --json  Print machine-readable JSON

Example: anvil map . --full
```

### `anvil deep`

```text
Usage: anvil deep [path] [--call-graph] [--symbol NAME] [--depth N] [--mermaid] [--json]
```

### `anvil call-graph`

```text
Usage: anvil call-graph [path] [--symbol NAME] [--depth N] [--include-tests] [--mermaid] [--json]

Builds a deterministic TypeScript/JavaScript AST symbol call graph.
Traces cross-file caller -> callee edges, upstream callers, downstream callees,
high fan-in hotspots, and orphan exported symbols.
```

### `anvil search`

```text
Usage: anvil search QUERY

Symbol-aware source code search (use --limit N, --path PROJECT)
```

### `anvil impact`

```text
Usage: anvil impact [path]

Analyze dependency change blast radius and undeclared imports
```

### `anvil change-risk`

```text
Usage: anvil change-risk [path]

Analyze changed-file risk, downstream impact, and test candidates
```

### `anvil risk`

```text
Usage: anvil risk [path] [--path DIR] [--json]

Rank engineering hotspots using dependency and quality signals

Options:
  --path DIR  Rank hotspots in this project
  --json  Print machine-readable JSON

Example: anvil risk . --json
```

### `anvil git`

```text
Usage: anvil git [path]

Analyze changed files, impact, suggested tests, and risk
```

### `anvil health`

```text
Usage: anvil health [path]

Generate a unified engineering score, evidence coverage, and health snapshot
```

### `anvil quality`

```text
Usage: anvil quality [path] [--json]
```

### `anvil snapshot`

```text
Usage: anvil snapshot [path]

Capture a local engineering intelligence snapshot
```

### `anvil timeline`

```text
Usage: anvil timeline [path]

Compare the latest snapshot with its predecessor
```

### `anvil deps`

```text
Usage: anvil deps [path] [--audit-report FILE] [--outdated-report FILE] [--json]
```

### `anvil remediate`

```text
Usage: anvil remediate [path] [--audit-report FILE] [--outdated-report FILE] [--json]
```

### `anvil supply-chain`

```text
Usage: anvil supply-chain [path] [--json] [--findings-only] [--max-packages N] [--no-entrypoints]

Zero-dependency deep node_modules & lockfile supply-chain scanner.
Detects malicious lifecycle hooks (preinstall/install/postinstall), exfiltration,
obfuscated payloads, native .node/PE/ELF/Mach-O/WASM addons, extension spoofing,
plaintext/unpinned lockfile entries, and typosquatting dependencies offline.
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

### `anvil shield`

```text
Usage: anvil shield [path] [--fix] [--json] [--sarif] [--markdown]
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

### `anvil context`

```text
Usage: anvil context [path] [--verbose] [--json]
```

### `anvil cost`

```text
Usage: anvil cost [path] [--json]
```

### `anvil cost-report`

```text
Usage: anvil cost [path] [--json]
```

### `anvil plan`

```text
Usage: anvil plan --goal TEXT

Create and save a reviewable draft plan
```

### `anvil run`

```text
Usage: anvil run --goal TEXT

Run the plan using a configured AI provider
```

### `anvil runs`

```text
Usage: anvil runs [path] [--json] [--limit N] [--status STATUS]
Lists valid saved run records. Use --json for the versioned machine-readable summary, --limit N for the newest N runs, and --status to filter by run state.
```

### `anvil show-run`

```text
Usage: anvil show-run RUN_ID [--path PROJECT]
Displays one validated saved run record.
```

### `anvil trace`

```text
Usage: anvil trace RUNID

Show per-agent execution telemetry
```

### `anvil replay`

```text
Usage: anvil replay RUNID

Create a new run from retryable failed tasks
```

### `anvil resume`

```text
Usage: anvil resume RUNID

Continue pending or approved tasks in a saved run
```

### `anvil approve`

```text
Usage: anvil approve RUNID TASK_ID

Approve a task awaiting human review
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

### `anvil race`

```text
Usage: anvil race <run|list|show|pick|clean> [options]

Competitive multi-agent race across isolated Git worktrees

Options:
  --path DIR       Project directory
  --goal TEXT      Task for each contestant
  --contestants S  Contestants to compare
  --checks LIST    Verification checks
  --json  Print machine-readable JSON

Example: anvil race list --path .
```

### `anvil loop`

```text
Usage: anvil loop [run|start|list|show] [path] [--goal TEXT] [--checks CMD[,CMD...]] [--check CMD] [--agent claude|codex|gemini|opencode|command] [--agent-cmd "PROGRAM ARGS"] [--max-iterations N] [--allow-dirty] [--dry-run] [--json]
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

### `anvil review-history`

```text
Usage: anvil review-history [path]

List saved review snapshots
```

### `anvil review-show`

```text
Usage: anvil review-show ID

Display one saved review snapshot
```

### `anvil review-compare`

```text
Usage: anvil review-compare A B

Compare two saved reviews
```

### `anvil regression`

```text
Usage: anvil regression [path]

Compare verification history with Git changes and impact
```

### `anvil patch-review`

```text
Usage: anvil patch-review STAGE_ID

Review staged patch diff against source without modifying project
```

### `anvil patch-stage`

```text
Usage: anvil patch-stage APPROVAL_ID

Stage approved patch in an isolated temporary workspace
```

### `anvil patch-approve`

```text
Usage: anvil patch-approve REVIEW_ID N --reviewer NAME

Formally record human approval for AI suggestion N
```

### `anvil patch-approval-check`

```text
Usage: anvil patch-approval-check ID

Verify cryptographic approval validity and expiration
```

### `anvil patch-check`

```text
Usage: anvil patch-check ID N

Dry-run validate AI patch N from a saved review
```

### `anvil patch-verify`

```text
Usage: anvil patch-verify ID SCRIPT

Verify an approved staged patch in a temporary workspace
```

### `anvil cheat-bench`

```text
Usage: anvil cheat-bench [--suite proofs|safeguards] [--json | --markdown] [--verbose] [--case ID] [--out FILE]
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

### `anvil evals`

```text
Usage: anvil evals [path]

List local agent evaluation suites
```

### `anvil evaluate`

```text
Usage: anvil evaluate RUNID

Score a saved run against a local evaluation suite
```

### `anvil benchmark`

```text
Usage: anvil benchmark [RUN_ID] [--suite SUITE_ID] [--path PROJECT]

Record or view benchmark results
```

### `anvil benchmark-matrix`

```text
Usage: anvil benchmark-matrix CONFIG.json --suite SUITE_ID --goal "..." [--path PROJECT]

Run model comparisons
```

### `anvil benchmark-regression`

```text
Usage: anvil benchmark-regression [MATRIX_ID] [--path PROJECT]

Compare latest matrix with its baseline
```

### `anvil optimize-agents`

```text
Usage: anvil optimize-agents [--path PROJECT]

Recommend evidence-based agent improvements
```

### `anvil agent-evolution`

```text
Usage: anvil agent-evolution MATRIX_ID [--path PROJECT]

Evaluate a controlled baseline/treatment experiment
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

### `anvil experiment`

```text
Usage: anvil experiment <capture|show|compare> [options]

Capture and compare reproducible benchmark manifests
```

### `anvil experiment-studio`

```text
Usage: anvil experiment-studio <create|compare> [options]

Scaffold a skill or multi-model experiment
```

### `anvil experiment-history`

```text
Usage: anvil experiment-history [--suite ID] [--candidate ID] [--limit N] [--json] [--path PROJECT]

Rank historical benchmark candidates
```

### `anvil agent-config`

```text
Usage: anvil agent-config <snapshot|list|show|diff|approve> [options]

Version and review agent/skill configuration
```

### `anvil agent-release`

```text
Usage: anvil agent-release <prepare|list|show|approve|reject> [options]

Gate agent configuration promotion
```

### `anvil sandbox-profiles`

```text
Usage: anvil sandbox-profiles [NAME]

List or inspect built-in sandbox security profiles
```

### `anvil sandbox-cleanup-history`

```text
Usage: anvil sandbox-cleanup-history [PATH]

Show recorded cleanup activity
```

### `anvil sandbox-cleanup`

```text
Usage: anvil sandbox-cleanup

Review stopped ANVIL containers; add --apply to remove them
```

### `anvil sandbox-policy-check`

```text
Usage: anvil sandbox-policy-check POLICY.json

Validate a fail-closed sandbox policy file
```

### `anvil sandbox-compliance`

```text
Usage: anvil sandbox-compliance [PROFILE] [IMAGE@sha256:DIGEST]

Generate a sandbox compliance report
```

### `anvil sandbox-status`

```text
Usage: anvil sandbox-status

Inspect Docker availability and advertised security options
```

### `anvil catalog`

```text
Usage: anvil catalog [--kind agent|skill|command|rule] [--json]

List the agents, skills, commands and rules ANVIL can install, with the lowest profile that includes each.
```

### `anvil skills`

```text
Usage: anvil skills [path]

List built-in and workspace skills
```

### `anvil agents`

```text
Usage: anvil agents [path]

List built-in and workspace agent roles
```

### `anvil hooks`

```text
Usage: anvil hooks [path]

List configured declarative lifecycle hooks
```

### `anvil mcp`

```text
Usage: anvil mcp [subcommand]

Manage pinned MCP servers and sync across AI tools (catalog, list, add, remove, sync, setup)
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

### `anvil harnesses`

```text
Usage: anvil harnesses
```

### `anvil consult`

```text
Usage: anvil consult <task or query> [--limit N] [--kinds agent,skill,command,rule,mcp] [--lang LIST] [--json]
```

### `anvil analyze`

```text
Usage: anvil analyze [path] [--write] [--json]

Profile the repository (stack, layout, conventions from git history) and, with --write,
save it as an anvil-project skill for Claude Code and Codex/OpenCode.
```

### `anvil instinct`

```text
Usage: anvil instinct <learn|list|add|promote|reject|enforce|remove|export|import> [options]
```

### `anvil instincts`

```text
Usage: anvil instinct <learn|list|add|promote|reject|enforce|remove|export|import> [options]
```

### `anvil evolve`

```text
Usage: anvil evolve [path] [--global] [--write] [--force] [--json]

Compile active learned instincts into workspace skills
```

### `anvil memory`

```text
Usage: anvil memory <action>

Manage local project memory (add, list, remove, context)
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

### `anvil statusline`

```text
Usage: anvil status [path] [--json]
       anvil statusline [path]
```

### `anvil scorecard`

```text
Usage: anvil scorecard [path] [--min PERCENT] [--json] [--markdown] [--verbose]
```

### `anvil harness-audit`

```text
Usage: anvil scorecard [path] [--min PERCENT] [--json] [--markdown] [--verbose]
```

### `anvil init`

```text
Usage: anvil init [path]

Create a safe, local-first .anvil starter workspace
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

### `anvil undo`

```text
Usage: anvil undo [path] [--json]
  Rollback the last anvil clean or fix operation using saved snapshot backup.
```

### `anvil verify`

```text
Usage: anvil verify --list
       anvil verify SCRIPT

List project scripts or run one and record the result
```

### `anvil verify-history`

```text
Usage: anvil verify-history

List saved verification runs for a project
```
