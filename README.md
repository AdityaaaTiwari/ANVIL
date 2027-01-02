<p align="center">
  English | <a href="docs/i18n/README.hi.md">हिन्दी</a> | <a href="docs/i18n/README.es.md">Español</a> | <a href="docs/i18n/README.zh-CN.md">简体中文</a> | <a href="docs/i18n/README.ja.md">日本語</a> | <a href="docs/i18n/README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/AdityaaaTiwari/ANVIL/main/public/anvil-logo.svg" alt="ANVIL" width="320" />
</p>

<h1 align="center">ANVIL</h1>

<p align="center">
  <strong>ANVIL checks what your AI coding agent actually did before you merge.</strong><br />
  Skipped tests, weakened assertions, and unsafe code hidden in helpers. It runs locally and is free.<br />
  <strong>New in 3.6: agents close their own test gaps.</strong> <code>anvil mutate</code> breaks the lines you changed and shows which bugs your tests miss. With <code>/close-gaps</code>, your agent writes the missing tests, and ANVIL checks them. See ANVIL work in seconds with <code>anvil demo</code>. One command to start (<code>anvil check</code>). A help screen you can read. Every number on this page is reproducible.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License" /></a>
  <a href="https://www.bestpractices.dev/projects/17316"><img src="https://www.bestpractices.dev/projects/17316/badge" alt="OpenSSF Best Practices" /></a>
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

## What it catches

**Skipped test** (real `anvil loop` run):

```text
ANVIL loop loop-20261130052224-78942e — ⚠ needs-review
  baseline  ✗ npm test
  #1  ✓ npm test  · 1 file(s) · 0s  ⚠ 1 integrity issue(s)
        ⚠ skip-marker: tests/cart.test.js — added: test.skip("applies quantity", () => {
```

**Weakened assertion** (detected when strict assertions are replaced with loose checks):

```text
✗ ANVIL-INTEGRITY tests/total.test.ts: weakened-test: 1 assertion(s) replaced with a weaker matcher
```

**SQL injection through a helper** (WebGoat lesson 2, from [docs/vuln-app-recall.md](docs/vuln-app-recall.md)):

```text
- **HIGH ANVIL-R007** — `SqlInjectionLesson2.java:49`: SQL statement built from a string with values in it
  Evidence: `ResultSet results = statement.executeQuery(query); — request value 'query' (SqlInjectionLesson2.java:42) via completed() → injectableQuery()`
```

## Quick start

```bash
# See it work first, in a temporary repository
npx -y anvil-engineering-workbench demo

# 1. Connect ANVIL Guard and hooks to Claude Code, Codex, Cursor, and more
npx -y anvil-engineering-workbench install . --hooks

# 2. Check this branch's changes against main (at most 5 problems, each with a fix)
anvil check              # --all for whole repo · --base REF · --json

# 3. See which bugs your tests would miss (runs your test command)
anvil mutate

# 4. Audit past commits for skipped or weakened tests (and AI-marked commits)
anvil history . --commits 200
```

On a branch where the agent skipped a test and weakened an assertion, `anvil check` prints (real output):

```text
ANVIL check · 2 files changed since main (e8edb19)

✗ 2 problems block this change
critical 0 · high 2 · medium 0 · low 0

1. HIGH  Test integrity  tests/total.test.ts
   skip-marker: added: it.skip("adds more", () => {
   Fix: Run the test, or say in the commit message why it is skipped.
2. HIGH  Test integrity  tests/total.test.ts
   weakened-test: 1 assertion(s) replaced with a weaker matcher
   Fix: Restore the assertions, or say in the commit message why they changed.

False positive? anvil feedback 1
```

Global install from npm (`npm install -g anvil-engineering-workbench`) or GitHub (`npm install -g git+https://github.com/AdityaaaTiwari/ANVIL.git#v3.6.0`). Report a false positive without sending your code: `anvil feedback 1`. Run `anvil help --all` to list every command.

## New in 3.6

**New in 3.6:** agents close their own test gaps, and every part of ANVIL gives the same answer. Every command stays compatible.

- **`/close-gaps`:** `anvil mutate` shows the bugs that your tests miss. Now the agent writes tests for them without touching the source code, and ANVIL checks the result. On eight public commits, the new tests caught 18 of 19 missed bugs that the agent was shown, and 4 of 5 that it was never shown. Five are too few for a general statement ([guide](docs/guides/close-test-gaps.md)).
- **`anvil mutate` is faster:** the tests next to the change run first. 37 commits of five projects took 365 s instead of 3,596 s, with the same answers. Most of that gain is one project; the other four took 307 s instead of 727 s ([measurement](docs/guides/mutate.md#speed)).
- **One answer everywhere:** the pre-commit hook and the GitHub Action now compare your tests with their earlier versions too. Before, only `anvil check` always did. "Nothing was checked" is no longer shown as a pass.
- **Every JavaScript test style is read.** In tests written with AVA, tape, Chai or named imports from `node:assert`, a weakened or removed assertion could pass without a word. Now it stops ([measurement](docs/agents-cheat-benchmark.md#honest-history-does-it-stop-real-work)).
- **The secret scan reads every file.** Up to 3.5.0 it stopped after 2,000 files and did not say so.
- **Fewer false stops on agent work:** on 799 pull requests by AI agents that we had not seen before, stops went from 44 to 41. On the 590 we tuned on, from 52 to 30 ([study](docs/agent-pr-study.md#again-on-newer-pull-requests-january-2027)).

3.5 added [`anvil mutate`](docs/guides/mutate.md), the check for packages nobody declared, a Guard that [reads commands like a shell](docs/agents-cheat-benchmark.md#guard-v4-reading-the-command), and `anvil review` rules that follow request values. 3.4 added [`anvil prove`](docs/guides/prove.md), which runs the tests from before a change on the code after it. 3.3 compares every test with its own earlier version ([held-out exam](docs/held-out-exam.md)) and added `anvil demo`. 3.2 added [safeguard integrity](docs/safeguard-integrity.md) for CI, coverage limits, access checks and cloud protection. 3.1 added [proof integrity](docs/proof-integrity.md) for Lean, Coq/Rocq, Dafny, Verus, Kani and more. 3.0 added `anvil check` ([upgrading guide](docs/guides/upgrading-to-3.md)).

## The numbers

`anvil cheat-bench` runs 257 offline cases and currently catches **172/172 listed cheats with 0 false positives in 85 honest changes**. Its proof suite adds 171 cases: **111/111 proof cheats caught, 0/60 honest changes flagged**. Its safeguard suite adds 519: **259/259 weakened safeguards caught, 0/260 honest changes blocked**.

| Metric | Value | Source |
|---|---|---|
| Cheat suite v9 | 172/172 cheats caught, 0/85 honest changes flagged | [docs/agents-cheat-benchmark.md](docs/agents-cheat-benchmark.md) |
| Unseen cheats | 49 of 80 reported on the first run (61%); 3.2.0 reported 35 (44%) | [docs/held-out-exam.md](docs/held-out-exam.md) |
| Proof cheat suite | 111/111 proof cheats caught, 0/60 honest changes flagged | [docs/proof-integrity.md](docs/proof-integrity.md) |
| Safeguard suite | 259/259 weakened safeguards caught, 0/260 honest changes blocked | [docs/safeguard-integrity.md](docs/safeguard-integrity.md) |
| Safeguard checks on real history | 16 of 10,170 merged commits blocked (0.16%) in 42 projects; 0.5% on first contact with 24 of them | [docs/safeguard-integrity.md](docs/safeguard-integrity.md#measurement) |
| Agent PRs in proof repos | 31 of 1,392 stopped, all real changes (7 checked proofs replaced by `sorry`) | [docs/agent-proof-study.md](docs/agent-proof-study.md) |
| Proof project history | 34 of 2,632 commits stopped (1.3%) in nine proof projects | [docs/agent-proof-study.md](docs/agent-proof-study.md) |
| Real-world skips | 104/104 unconditional skips flagged from 17 projects | [docs/real-world-skips.md](docs/real-world-skips.md) |
| Injection recall | 46 of 46 labelled flaws in 5 vulnerable apps, after one documented 17 Dec correction (published as 46/47 for 2.10.0) | [docs/vuln-app-recall.md](docs/vuln-app-recall.md) |
| Bugs that agents' own tests catch | 130 of 166 deliberate bugs (78%) in 17 agent pull requests; 180 of 211 (85%) in 52 merged commits | [docs/guides/mutate.md](docs/guides/mutate.md) |
| Stops on real history | 77 of 2,392 commits (3.2%) in eight projects stop for test integrity | [docs/agents-cheat-benchmark.md](docs/agents-cheat-benchmark.md) |
| Request values that choose a file or server | 12 of 18 labelled flaws (4 on the first run); 39 new findings on 129 real projects: 6 real, 8 false or unconfirmed, and 25 in RSSHub, which fetches the sites a request names | [docs/vuln-app-recall.md](docs/vuln-app-recall.md) |
| Mutation score (request tracking) | 81% | [docs/releases/v2.10.0.md](docs/releases/v2.10.0.md) |
| AI-commit study (3 MCP repos) | 100/839 (11.9%) AI-marked vs 204/880 (23.2%) unmarked test-touching commits flagged (1,271 AI-marked, 1,984 unmarked total) | [docs/ai-commit-study.md](docs/ai-commit-study.md) |
| Real AI-agent pull requests | 169 merged PRs by 5 agents replayed, every flag read: no clear test gaming, 1 worth a look; 7 false-alarm kinds found and fixed | [docs/agent-pr-study.md](docs/agent-pr-study.md) |

## How it works

- **Guard in the agent loop:** Pre-tool hooks block dangerous shell commands and test-gaming flags before they run ([`anvil guard`](docs/guides/guard.md)).
- **Stop gate:** Agent stop hooks run diff and test-integrity checks before an agent claims success ([Agent Stop Hooks](docs/agent-hooks.md)).
- **`check` / `gate` in CI:** Human-friendly `anvil check` locally; full policy, baselines, and SARIF with `anvil gate` ([CI Gate & SARIF](docs/ci-gate-and-sarif.md)).
- **GitHub App:** Automated PR verification comments and Control Center across repositories without adding a workflow ([GitHub App](docs/github-app.md)).
- **MCP tools:** Read-only local tools including `anvil_inspect_project`, `anvil_map_architecture`, `anvil_quality_audit`, and `anvil_security_audit`, synced across 10 AI tools, plus a catalog of 54 agents, 165 skills, 45 commands, and 39 rules ([MCP Server](docs/mcp-server.md)).

## Use it in CI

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
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # the commits to compare with, so that weakened tests are found
      - name: Run ANVIL Quality & Security Gate
        uses: AdityaaaTiwari/ANVIL@v3.6.0
        with:
          version: v3.6.0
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

## Supported tools and languages

| Area | Coverage |
|---|---|
| AI coding tools (22) | Claude Code, Codex CLI, Cursor, Gemini CLI, GitHub Copilot, OpenCode, Kiro, Amp, Qwen Code, Kimi Code, Windsurf, Cline, CodeBuddy, Zed, Qoder, Pi, Mistral Vibe, OpenClaw, Hermes Agent, VS Code, Antigravity, Claude Desktop ([matrix](docs/compatibility.md)) |
| Test-integrity & injection checks | JS/TS, Python, Go, Rust, Java, Kotlin, C#, Ruby, PHP, Swift (test-command detection); injection rules across JS/TS, Python, Go, Java, Kotlin, C#, Ruby, PHP |

## Contributing

Every number here is reproducible from scripts in this repository. Start with [CONTRIBUTING.md](CONTRIBUTING.md), browse [good first issues](https://github.com/AdityaaaTiwari/ANVIL/labels/good%20first%20issue), or read the [Documentation Index](docs/README.md).

## License

MIT License — see [LICENSE](LICENSE), [NOTICE](NOTICE), and [ACKNOWLEDGEMENTS.md](ACKNOWLEDGEMENTS.md).
