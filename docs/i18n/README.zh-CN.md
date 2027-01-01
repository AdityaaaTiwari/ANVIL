<p align="center">
  <a href="../../README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.es.md">Español</a> | 简体中文 | <a href="README.ja.md">日本語</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/AdityaaaTiwari/ANVIL/main/public/anvil-logo.svg" alt="ANVIL" width="320" />
</p>

<h1 align="center">ANVIL</h1>

<p align="center">
  <strong>ANVIL 在合并前检查你的 AI 编码代理究竟做了什么。</strong><br />
  跳过的测试、被弱化的断言以及隐藏在辅助函数里的不安全代码。完全本地运行，免费开源。<br />
  <strong>3.5 新增：你的测试能发现 bug 吗？</strong><code>anvil mutate</code> 逐一改坏你修改过的代码行，并显示你的测试漏掉了哪些 bug。用 <code>anvil demo</code> 几秒即可看到 ANVIL 的效果。 一条命令开始（<code>anvil check</code>），易读的帮助界面，本页每个数字均可复现。
</p>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License" /></a>
  <a href="https://github.com/AdityaaaTiwari/ANVIL/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/AdityaaaTiwari/ANVIL/ci.yml?branch=main&style=flat&label=build" alt="Build status" /></a>
  <a href="https://www.npmjs.com/package/anvil-engineering-workbench"><img src="https://img.shields.io/npm/v/anvil-engineering-workbench?color=orange" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/anvil-engineering-workbench"><img src="https://img.shields.io/npm/dm/anvil-engineering-workbench?color=orange" alt="npm downloads" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/AdityaaaTiwari/ANVIL"><img src="https://api.scorecard.dev/projects/github.com/AdityaaaTiwari/ANVIL/badge" alt="OpenSSF Scorecard" /></a>
  <a href="https://github.com/AdityaaaTiwari/ANVIL"><img src="https://img.shields.io/github/stars/AdityaaaTiwari/ANVIL?style=flat" alt="GitHub stars" /></a>
  <a href="../../PRIVACY.md"><img src="https://img.shields.io/badge/Privacy-Local--First-10b981" alt="Privacy Policy" /></a>
  <a href="https://anvil-virid-sigma.vercel.app/app/"><img src="https://anvil-virid-sigma.vercel.app/api/app?op=badge&name=AdityaaaTiwari/ANVIL" alt="ANVIL Verified" /></a>
</p>

<p align="center">
  <a href="https://adityaaatiwari.github.io/ANVIL/"><img src="https://img.shields.io/badge/Website-ff7a1a?style=for-the-badge" alt="Website" /></a>
  <a href="https://github.com/apps/anvil-workbench/installations/new"><img src="https://img.shields.io/badge/Install%20GitHub%20App-0d1117?style=for-the-badge&logo=github" alt="Install the GitHub App" /></a>
  <a href="https://adityaaatiwari.github.io/ANVIL/#demo"><img src="https://img.shields.io/badge/Try%20the%20gate-1f6feb?style=for-the-badge" alt="Try the gate in your browser" /></a>
  <a href="../agents-cheat-benchmark.md"><img src="https://img.shields.io/badge/Benchmark-172%2F172-3fb950?style=for-the-badge" alt="Agents Cheat Benchmark 172 of 172" /></a>
</p>

## 它能捕获什么

**跳过的测试**（真实 `anvil loop` 运行输出）：

```text
ANVIL loop loop-20261130052224-78942e — ⚠ needs-review
  baseline  ✗ npm test
  #1  ✓ npm test  · 1 file(s) · 0s  ⚠ 1 integrity issue(s)
        ⚠ skip-marker: tests/cart.test.js — added: test.skip("applies quantity", () => {
```

**被弱化的断言**（严格断言被替换为宽松检查）：

```text
✗ ANVIL-INTEGRITY tests/total.test.ts: weakened-test: 1 assertion(s) replaced with a weaker matcher
```

**经由辅助函数的 SQL 注入**（WebGoat 第 2 课，见 [docs/vuln-app-recall.md](../vuln-app-recall.md)）：

```text
- **HIGH ANVIL-R007** — `SqlInjectionLesson2.java:49`: SQL statement built from a string with values in it
  Evidence: `ResultSet results = statement.executeQuery(query); — request value 'query' (SqlInjectionLesson2.java:42) via completed() → injectableQuery()`
```

## 快速开始

```bash
# See it work first, in a temporary repository
npx -y anvil-engineering-workbench demo

# 1. 将 ANVIL Guard 和钩子连接到 Claude Code、Codex、Cursor 等工具
npx -y anvil-engineering-workbench install . --hooks

# 2. 检查当前分支相对 main 的改动（最多显示 5 个问题，并附修复建议）
anvil check              # 整个仓库用 --all · --base REF · --json

# 3. 查看你的测试会漏掉哪些 bug（会运行你的测试命令）
anvil mutate

# 4. 审计历史提交中的跳过/弱化测试（以及 AI 标记提交）
anvil history . --commits 200
```

可通过 npm（`npm install -g anvil-engineering-workbench`）或 GitHub（`npm install -g git+https://github.com/AdityaaaTiwari/ANVIL.git#v3.5.0`）全局安装。无需上传代码即可报告误报：`anvil feedback 1`。运行 `anvil help --all` 查看全部命令。

## 3.5 更新内容

**New in 3.5:** `anvil mutate` 显示你的测试会漏掉哪些 bug。所有现有命令保持兼容。

- **`anvil mutate`：** 智能体可以写出运行了新代码却几乎什么都不检查的测试。测试是绿的，覆盖率也是绿的。ANVIL 在临时副本中每次往改动的代码行里放入一个小 bug，然后运行你的测试（[指南](../guides/mutate.md)）。
- **在 AI 智能体的 17 个拉取请求上测量：** 它们自己的测试发现了 166 个 bug 中的 130 个（78%），17 个中有 11 个至少漏掉一个。17 个太少，不足以对智能体下普遍结论。
- **未声明的软件包：** 既不在 `package.json` 也不在锁文件中的导入会阻止改动。智能体会编造软件包名称。
- **Guard 像 shell 一样读取命令：** 我们的 66 条危险命令现在全部拦下（3.4.1 为 7 条），62 条日常命令一条也不拦（[测量](../agents-cheat-benchmark.md#guard-v4-reading-the-command)）。
- **误拦更少：** 在 2,392 个真实提交中，因测试完整性而停下的占 2.9%，之前为 4.5%。
- **`anvil review` 追踪请求中的值**，直到文件路径、服务器地址、HTML 和对象加载器，并且现在支持 Rust（[测量与遗漏](../vuln-app-recall.md)）。

3.4 加入了 [`anvil prove`](../guides/prove.md)，用改动之前的测试运行改动之后的代码。3.3 把每个测试与它的旧版本比较（[盲测](../held-out-exam.md)），并加入了 `anvil demo`。3.2 加入了[防护完整性](../safeguard-integrity.md)检查，3.1 加入了面向 Lean、Coq/Rocq、Dafny、Verus、Kani 等的[证明完整性](../proof-integrity.md)检查，3.0 加入了 `anvil check`（[升级指南](../guides/upgrading-to-3.md)）。

## 数据表现

`anvil cheat-bench` 离线运行 257 个案例，当前可捕获**列出的 172/172 种作弊行为，在 85 项诚实改动中误报为 0**。证明套件另有 171 个案例：**捕获 111/111 个证明作弊，60 项诚实改动误报 0 项**。防护套件另有 519 个案例：**捕获 259/259 处被削弱的防护，260 项诚实改动拦截 0 项**。

| 指标 | 数值 | 来源 |
|---|---|---|
| Cheat suite v9 | 捕获 172/172，85 项诚实改动误报 0 | [docs/agents-cheat-benchmark.md](../agents-cheat-benchmark.md) |
| 从未见过的作弊 | 首次运行报告 80 个中的 49 个（61%）；3.2.0 报告 35 个（44%） | [docs/held-out-exam.md](../held-out-exam.md) |
| 证明作弊套件 | 捕获 111/111 个证明作弊，60 项诚实改动误报 0 项 | [docs/proof-integrity.md](../proof-integrity.md) |
| 防护套件 | 捕获 259/259 处被削弱的防护，260 项诚实改动拦截 0 项 | [docs/safeguard-integrity.md](../safeguard-integrity.md) |
| 真实历史上的防护检查 | 42 个项目的 10,170 次已合并提交中拦下 16 次（0.16%）；首次接触其中 24 个项目时为 0.5% | [docs/safeguard-integrity.md](../safeguard-integrity.md#measurement) |
| 证明仓库中的代理 PR | 1,392 个中拦下 31 个，全部是真实改动（7 个已验证证明被换成 `sorry`） | [docs/agent-proof-study.md](../agent-proof-study.md) |
| 证明项目历史 | 九个证明项目的 2,632 次提交中拦下 34 次（1.3%） | [docs/agent-proof-study.md](../agent-proof-study.md) |
| 真实世界跳过 | 17 个项目的 104/104 无条件跳过全部检出 | [docs/real-world-skips.md](../real-world-skips.md) |
| 注入召回率 | 经 12 月 17 日记录的 1 处更正后，5 个靶场应用中检出 46/46 处标注漏洞（2.10.0 发布时为 46/47） | [docs/vuln-app-recall.md](../vuln-app-recall.md) |
| 智能体自己的测试能发现多少 bug | 17 个智能体拉取请求中 166 个人为 bug 发现 130 个（78%）；52 个已合并提交中 211 个发现 180 个（85%） | [docs/guides/mutate.md](../guides/mutate.md) |
| 真实历史上的拦停 | 八个项目的 2,392 个提交中有 70 个（2.9%）因测试完整性停下 | [docs/agents-cheat-benchmark.md](../agents-cheat-benchmark.md) |
| 由请求值决定文件或服务器 | 18 处标注漏洞检出 12 处（首次运行 4 处）；129 个真实项目新增 39 条告警：6 条属实，8 条为误报或未确认，25 条在 RSSHub（其功能就是抓取请求指定的网站） | [docs/vuln-app-recall.md](../vuln-app-recall.md) |
| 变异测试得分（请求追踪） | 81% | [docs/releases/v2.10.0.md](../releases/v2.10.0.md) |
| AI 提交研究（3 个 MCP 仓库） | 改动测试的提交中，AI 标记 100/839（11.9%）vs 未标记 204/880（23.2%）（总计 AI 标记 1,271，未标记 1,984） | [docs/ai-commit-study.md](../ai-commit-study.md) |
| 真实 AI 智能体拉取请求 | 重放 5 个智能体的 169 个已合并 PR 并逐条阅读标记：未发现明确的测试作弊，1 个值得关注；发现并修复 7 类误报 | [docs/agent-pr-study.md](../agent-pr-study.md) |

## 工作原理

- **代理循环中的 Guard：** pre-tool 钩子在执行前拦截危险命令和测试作弊参数（[`anvil guard`](../guides/guard.md)）。
- **停止门禁：** stop 钩子在代理宣布完成前运行 diff 和测试完整性检查（[Agent Stop Hooks](../agent-hooks.md)）。
- **CI 中的 `check` / `gate`：** 本地使用 `anvil check`；策略、基线与 SARIF 使用 `anvil gate`（[CI Gate & SARIF](../ci-gate-and-sarif.md)）。
- **GitHub App：** 无需添加工作流即可提供 PR 验证评论和 Control Center（[GitHub App](../github-app.md)）。
- **MCP 工具：** 只读本地工具（`anvil_inspect_project`、`anvil_map_architecture`、`anvil_quality_audit`、`anvil_security_audit`），同步至 10 款 AI 工具，并内置 54 个代理、165 项技能、45 个命令和 39 组规则（[MCP Server](../mcp-server.md)）。

## 在 CI 中使用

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
      - name: Run ANVIL Quality & Security Gate
        uses: AdityaaaTiwari/ANVIL@v3.5.0
        with:
          version: v3.5.0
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

## 支持的工具与语言

| 范围 | 支持情况 |
|---|---|
| AI 编码工具（22） | Claude Code、Codex CLI、Cursor、Gemini CLI、GitHub Copilot、OpenCode、Kiro、Amp、Qwen Code、Kimi Code、Windsurf、Cline、CodeBuddy、Zed、Qoder、Pi、Mistral Vibe、OpenClaw、Hermes Agent、VS Code、Antigravity、Claude Desktop（[矩阵](../compatibility.md)） |
| 测试完整性与注入检测 | JS/TS、Python、Go、Rust、Java、Kotlin、C#、Ruby、PHP、Swift（测试命令检测）；JS/TS、Python、Go、Java、Kotlin、C#、Ruby、PHP（注入规则） |

## 参与贡献

本页每个数字均可由仓库脚本复现。请从 [CONTRIBUTING.md](../../CONTRIBUTING.md) 开始，浏览 [good first issues](https://github.com/AdityaaaTiwari/ANVIL/labels/good%20first%20issue) 或阅读[文档索引](../README.md)。

## 许可证

MIT License — 详见 [LICENSE](../../LICENSE)、[NOTICE](../../NOTICE) 和 [ACKNOWLEDGEMENTS.md](../../ACKNOWLEDGEMENTS.md)。
