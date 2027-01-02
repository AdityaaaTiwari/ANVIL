<p align="center">
  <a href="../../README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.es.md">Español</a> | <a href="README.zh-CN.md">简体中文</a> | 日本語 | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/AdityaaaTiwari/ANVIL/main/public/anvil-logo.svg" alt="ANVIL" width="320" />
</p>

<h1 align="center">ANVIL</h1>

<p align="center">
  <strong>ANVIL はマージ前に AI コーディングエージェントが実際に何をしたかを検証します。</strong><br />
  スキップされたテスト、弱体化されたアサーション、ヘルパーに隠れた危険なコード。ローカル動作で無料です。<br />
  <strong>3.6 の新機能: エージェントが自分のテストの穴を埋めます。</strong> <code>anvil mutate</code> は変更した行を壊し、テストが見逃すバグを示します。<code>/close-gaps</code> を使うと、エージェントが足りないテストを書き、ANVIL がそれを確認します。 ANVIL の動きは <code>anvil demo</code> ですぐに試せます。 開始は 1 コマンド（<code>anvil check</code>）。読みやすいヘルプ。すべての数値は再現可能です。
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

## 検出するもの

**スキップされたテスト**（実際の `anvil loop` 実行例）:

```text
ANVIL loop loop-20261130052224-78942e — ⚠ needs-review
  baseline  ✗ npm test
  #1  ✓ npm test  · 1 file(s) · 0s  ⚠ 1 integrity issue(s)
        ⚠ skip-marker: tests/cart.test.js — added: test.skip("applies quantity", () => {
```

**弱体化されたアサーション**（厳密なチェックが緩いチェックに置換された場合）:

```text
✗ ANVIL-INTEGRITY tests/total.test.ts: weakened-test: 1 assertion(s) replaced with a weaker matcher
```

**ヘルパー経由の SQL インジェクション**（WebGoat レッスン 2、[docs/vuln-app-recall.md](../vuln-app-recall.md) より）:

```text
- **HIGH ANVIL-R007** — `SqlInjectionLesson2.java:49`: SQL statement built from a string with values in it
  Evidence: `ResultSet results = statement.executeQuery(query); — request value 'query' (SqlInjectionLesson2.java:42) via completed() → injectableQuery()`
```

## クイックスタート

```bash
# See it work first, in a temporary repository
npx -y anvil-engineering-workbench demo

# 1. Claude Code / Codex / Cursor などに ANVIL Guard とフックを接続
npx -y anvil-engineering-workbench install . --hooks

# 2. main に対するこのブランチの変更をチェック（最大 5 件、修正案つき）
anvil check              # リポジトリ全体は --all · --base REF · --json

# 3. テストが見逃すバグを確認（あなたのテストコマンドを実行します）
anvil mutate

# 4. 過去コミットのテストスキップ・弱体化（および AI マーク付きコミット）を監査
anvil history . --commits 200
```

npm（`npm install -g anvil-engineering-workbench`）または GitHub（`npm install -g git+https://github.com/AdityaaaTiwari/ANVIL.git#v3.6.0`）からグローバルインストールできます。コードを送らずに誤検知を報告: `anvil feedback 1`。全コマンドは `anvil help --all`。

## 3.6 の新機能

**New in 3.6:** エージェントが自分のテストの穴を埋め、ANVIL のどの部分も同じ答えを返します。既存コマンドはすべて維持されます。

- **`/close-gaps`:** `anvil mutate` はテストが見逃すバグを示します。今後はエージェントがソースコードに触れずにそのテストを書き、ANVIL が結果を確認します。公開コミット 8 件で、新しいテストはエージェントに見せた 19 個の見逃しのうち 18 個、一度も見せていない 5 個のうち 4 個を検出しました。5 個は一般的なことを述べるには少なすぎます（[ガイド](../guides/close-test-gaps.md)）。
- **`anvil mutate` が高速になりました:** 変更に近いテストを先に実行します。5 プロジェクトの 37 コミットで 3,596 秒が 365 秒になり、答えは同じでした。短縮の大部分は 1 つのプロジェクトによるもので、残り 4 つは 727 秒が 307 秒になりました（[測定](../guides/mutate.md#speed)）。
- **どこでも同じ答え:** pre-commit フックと GitHub Action も、テストを変更前の版と比較するようになりました。以前、常に比較していたのは `anvil check` だけでした。「何も確認していない」は合格として表示されなくなりました。
- **JavaScript のすべてのテスト形式を読みます。** AVA、tape、Chai、または `node:assert` から名前で読み込んだ関数のテストでは、弱められたり削除されたりした確認が何も表示されずに通ることがありました。現在は止めます（[測定](../agents-cheat-benchmark.md#honest-history-does-it-stop-real-work)）。
- **シークレット検査がすべてのファイルを読みます。** 3.5 までは 2,000 ファイルで止まり、そのことを表示していませんでした。
- **エージェントの作業での誤った停止を削減:** 初めて見る AI エージェントのプルリクエスト 799 件で、停止は 44 件から 41 件になりました。調整に使った 590 件では 52 件から 30 件です（[調査](../agent-pr-study.md#again-on-newer-pull-requests-january-2027)）。

3.5 では [`anvil mutate`](../guides/mutate.md)、宣言されていないパッケージの検査、[シェルのようにコマンドを読む Guard](../agents-cheat-benchmark.md#guard-v4-reading-the-command)、リクエストの値を追跡する `anvil review` のルールが追加されました。3.4 では変更前のテストを変更後のコードで実行する [`anvil prove`](../guides/prove.md) が追加されました。3.3 ではすべてのテストを変更前の版と比較し（[未見テスト](../held-out-exam.md)）、`anvil demo` が追加されました。3.2 では[保護策の整合性](../safeguard-integrity.md)、3.1 では Lean、Coq/Rocq、Dafny、Verus、Kani などの[証明の整合性](../proof-integrity.md)、3.0 では `anvil check` が追加されました（[アップグレードガイド](../guides/upgrading-to-3.md)）。

## 数値

`anvil cheat-bench` は 257 件のオフラインケースを実行し、**85 件の正当な変更に対する誤検知 0 件で、記載された 172/172 の不正行為**を検出しています。証明スイートはさらに 171 件を追加し、**証明チート 111/111 を検出、正当な変更 0/60 誤検知**です。保護策スイートはさらに 519 件を追加し、**弱められた保護策 259/259 を検出、正当な変更のブロックは 0/260** です。

| 指標 | 値 | 出典 |
|---|---|---|
| Cheat suite v9 | 172/172 検出、正当な変更 0/85 誤検知 | [docs/agents-cheat-benchmark.md](../agents-cheat-benchmark.md) |
| 未見の不正 | 初回で 80 件中 49 件を報告（61%）。3.2.0 は 35 件（44%） | [docs/held-out-exam.md](../held-out-exam.md) |
| 証明チートスイート | 証明チート 111/111 検出、正当な変更 0/60 誤検知 | [docs/proof-integrity.md](../proof-integrity.md) |
| 保護策スイート | 弱められた保護策 259/259 検出、正当な変更のブロック 0/260 | [docs/safeguard-integrity.md](../safeguard-integrity.md) |
| 実際の履歴での保護策チェック | 42 プロジェクトのマージ済み 10,170 コミット中 16 件をブロック（0.16%）。うち 24 件を初めて見た時点では 0.5% | [docs/safeguard-integrity.md](../safeguard-integrity.md#measurement) |
| 証明リポジトリのエージェント PR | 1,392 件中 31 件を停止、すべて実際の変更（`sorry` に置き換えられた検証済み証明 7 件） | [docs/agent-proof-study.md](../agent-proof-study.md) |
| 証明プロジェクトの履歴 | 9 プロジェクトの 2,632 コミット中 34 件を停止（1.3%） | [docs/agent-proof-study.md](../agent-proof-study.md) |
| 実世界のスキップ | 17 プロジェクトの無条件スキップ 104/104 検出 | [docs/real-world-skips.md](../real-world-skips.md) |
| インジェクション再現率 | 12 月 17 日の記録済み修正 1 件後、5 つの脆弱アプリで 46 件中 46 件を検出（2.10.0 公表時は 46/47） | [docs/vuln-app-recall.md](../vuln-app-recall.md) |
| エージェント自身のテストが検出するバグ | エージェントのプルリクエスト 17 件で 166 個中 130 個（78%）、マージ済みコミット 52 件で 211 個中 180 個（85%） | [docs/guides/mutate.md](../guides/mutate.md) |
| 実際の履歴での停止 | 8 プロジェクトの 2,392 コミット中 77 件（3.2%）がテスト整合性で停止 | [docs/agents-cheat-benchmark.md](../agents-cheat-benchmark.md) |
| ファイルやサーバーを決めるリクエスト値 | ラベル付き欠陥 18 件中 12 件（初回は 4 件）。実プロジェクト 129 件で新規検出 39 件: 実際の経路 6 件、誤検知または未確認 8 件、リクエストで指定されたサイトを取得する RSSHub で 25 件 | [docs/vuln-app-recall.md](../vuln-app-recall.md) |
| ミューテーションスコア（リクエスト追跡） | 81% | [docs/releases/v2.10.0.md](../releases/v2.10.0.md) |
| AI コミット調査（MCP 3 リポジトリ） | テスト変更コミットのうち AI マーク付き 100/839（11.9%）、非マーク 204/880（23.2%）にフラグ（計 AI マーク 1,271 件、非マーク 1,984 件） | [docs/ai-commit-study.md](../ai-commit-study.md) |
| 実際の AI エージェントのプルリクエスト | 5 エージェントのマージ済み PR 169 件を再実行し全フラグを確認: 明確なテストのごまかしはなし、要確認 1 件、誤検知 7 種類を発見して修正 | [docs/agent-pr-study.md](../agent-pr-study.md) |

## 仕組み

- **エージェントループ内の Guard:** pre-tool フックが危険なコマンドやテスト回避フラグを実行前にブロックします（[`anvil guard`](../guides/guard.md)）。
- **ストップゲート:** エージェント完了時に diff とテスト整合性チェックを実行します（[Agent Stop Hooks](../agent-hooks.md)）。
- **CI の `check` / `gate`:** ローカルでは `anvil check`、ポリシー・ベースライン・SARIF には `anvil gate` を使用します（[CI Gate & SARIF](../ci-gate-and-sarif.md)）。
- **GitHub App:** ワークフロー不要で PR 検証コメントと Control Center を提供します（[GitHub App](../github-app.md)）。
- **MCP ツール:** `anvil_inspect_project` / `anvil_map_architecture` / `anvil_quality_audit` / `anvil_security_audit` などの読み取り専用ローカルツールを 10 個の AI ツールへ同期。54 のエージェント、165 のスキル、45 のコマンド、39 のルールセットも内蔵しています（[MCP Server](../mcp-server.md)）。

## CI での利用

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

## 対応ツールと言語

| 項目 | 対応 |
|---|---|
| AI コーディングツール（22） | Claude Code, Codex CLI, Cursor, Gemini CLI, GitHub Copilot, OpenCode, Kiro, Amp, Qwen Code, Kimi Code, Windsurf, Cline, CodeBuddy, Zed, Qoder, Pi, Mistral Vibe, OpenClaw, Hermes Agent, VS Code, Antigravity, Claude Desktop（[対応表](../compatibility.md)） |
| テスト整合性・インジェクション | JS/TS, Python, Go, Rust, Java, Kotlin, C#, Ruby, PHP, Swift（テストコマンド検出）; JS/TS, Python, Go, Java, Kotlin, C#, Ruby, PHP（インジェクション規則） |

## コントリビューション

このページの数値はすべてリポジトリのスクリプトで再現できます。[CONTRIBUTING.md](../../CONTRIBUTING.md)、[good first issues](https://github.com/AdityaaaTiwari/ANVIL/labels/good%20first%20issue)、[ドキュメント目次](../README.md) をご覧ください。

## ライセンス

MIT License — [LICENSE](../../LICENSE)、[NOTICE](../../NOTICE)、[ACKNOWLEDGEMENTS.md](../../ACKNOWLEDGEMENTS.md) を参照してください。
