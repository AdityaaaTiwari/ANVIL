<p align="center">
  <a href="../../README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.es.md">Español</a> | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a> | Português (BR)
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/AdityaaaTiwari/ANVIL/main/public/anvil-logo.svg" alt="ANVIL" width="320" />
</p>

<h1 align="center">ANVIL</h1>

<p align="center">
  <strong>O ANVIL verifica o que seu agente de IA realmente fez antes do merge.</strong><br />
  Testes pulados, asserções enfraquecidas e código inseguro escondido em helpers. Roda localmente e é gratuito.<br />
  <strong>Novo no 3.6: os agentes fecham as lacunas dos próprios testes.</strong> <code>anvil mutate</code> quebra as linhas que você mudou e mostra quais bugs seus testes deixam passar. Com <code>/close-gaps</code>, o seu agente escreve os testes que faltam e o ANVIL os verifica. Veja o ANVIL funcionando em segundos com <code>anvil demo</code>. Um comando para começar (<code>anvil check</code>). Uma ajuda legível. Cada número nesta página é reproduzível.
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

## O que ele detecta

**Teste pulado** (execução real do `anvil loop`):

```text
ANVIL loop loop-20261130052224-78942e — ⚠ needs-review
  baseline  ✗ npm test
  #1  ✓ npm test  · 1 file(s) · 0s  ⚠ 1 integrity issue(s)
        ⚠ skip-marker: tests/cart.test.js — added: test.skip("applies quantity", () => {
```

**Asserção enfraquecida** (quando uma verificação estrita é trocada por uma mais fraca):

```text
✗ ANVIL-INTEGRITY tests/total.test.ts: weakened-test: 1 assertion(s) replaced with a weaker matcher
```

**Injeção SQL por meio de um helper** (lição 2 do WebGoat, em [docs/vuln-app-recall.md](../vuln-app-recall.md)):

```text
- **HIGH ANVIL-R007** — `SqlInjectionLesson2.java:49`: SQL statement built from a string with values in it
  Evidence: `ResultSet results = statement.executeQuery(query); — request value 'query' (SqlInjectionLesson2.java:42) via completed() → injectableQuery()`
```

## Início rápido

```bash
# See it work first, in a temporary repository
npx -y anvil-engineering-workbench demo

# 1. Conecte ANVIL Guard e hooks ao Claude Code, Codex, Cursor e mais
npx -y anvil-engineering-workbench install . --hooks

# 2. Verifique as mudanças desta branch contra main (até 5 problemas, cada um com correção)
anvil check              # --all para o repo inteiro · --base REF · --json

# 3. Veja quais bugs seus testes deixariam passar (roda o seu comando de testes)
anvil mutate

# 4. Audite commits passados em busca de testes pulados ou enfraquecidos (e marcados por IA)
anvil history . --commits 200
```

Instalação global via npm (`npm install -g anvil-engineering-workbench`) ou GitHub (`npm install -g git+https://github.com/AdityaaaTiwari/ANVIL.git#v3.6.0`). Reporte um falso positivo sem enviar seu código: `anvil feedback 1`. Rode `anvil help --all` para listar todos os comandos.

## Novidades no 3.6

**New in 3.6:** os agentes fecham as lacunas dos próprios testes, e todas as partes do ANVIL dão a mesma resposta. Todos os comandos continuam compatíveis.

- **`/close-gaps`:** `anvil mutate` mostra os bugs que seus testes deixam passar. Agora o agente escreve testes para eles sem tocar no código-fonte, e o ANVIL verifica o resultado. Em oito commits públicos, os testes novos pegaram 18 de 19 bugs que foram mostrados ao agente e 4 de 5 que ele nunca viu. Cinco são poucos para uma afirmação geral ([guia](../guides/close-test-gaps.md)).
- **`anvil mutate` está mais rápido:** os testes próximos da mudança rodam primeiro. 37 commits de cinco projetos levaram 365 s em vez de 3.596 s, com as mesmas respostas. A maior parte do ganho vem de um projeto; os outros quatro levaram 307 s em vez de 727 s ([medição](../guides/mutate.md#speed)).
- **Uma só resposta em todo lugar:** o hook de pre-commit e a GitHub Action agora também comparam seus testes com as versões anteriores. Antes, só `anvil check` sempre fazia isso. "Nada foi verificado" não aparece mais como aprovado.
- **Todos os estilos de testes de JavaScript são lidos.** Em testes escritos com AVA, tape, Chai ou com funções importadas de `node:assert`, uma verificação enfraquecida ou removida podia passar sem aviso. Agora ela para ([medição](../agents-cheat-benchmark.md#honest-history-does-it-stop-real-work)).
- **A busca por segredos lê todos os arquivos.** Até o 3.5 ela parava depois de 2.000 arquivos e não avisava.
- **Menos paradas falsas no trabalho de agentes:** em 799 pull requests de agentes de IA que não tínhamos visto antes, as paradas caíram de 44 para 41. Nos 590 usados para ajustar as regras, de 52 para 30 ([estudo](../agent-pr-study.md#again-on-newer-pull-requests-january-2027)).

O 3.5 trouxe [`anvil mutate`](../guides/mutate.md), a verificação de pacotes que ninguém declarou, um Guard que [lê comandos como um shell](../agents-cheat-benchmark.md#guard-v4-reading-the-command) e regras do `anvil review` que seguem os valores da requisição. O 3.4 trouxe [`anvil prove`](../guides/prove.md), que roda os testes de antes de uma mudança no código de depois. O 3.3 compara cada teste com a sua versão anterior ([exame às cegas](../held-out-exam.md)) e trouxe `anvil demo`. O 3.2 trouxe a [integridade das proteções](../safeguard-integrity.md). O 3.1 trouxe a [integridade de provas formais](../proof-integrity.md) para Lean, Coq/Rocq, Dafny, Verus, Kani e mais. O 3.0 trouxe `anvil check` ([guia de atualização](../guides/upgrading-to-3.md)).

## Os números

`anvil cheat-bench` roda 257 casos offline e detecta atualmente **172/172 trapaças com 0 falsos positivos em 85 mudanças honestas**. A suíte de provas adiciona 171 casos: **111/111 trapaças detectadas, 0/60 mudanças honestas sinalizadas**. A suíte de proteções adiciona 519: **259/259 proteções enfraquecidas detectadas, 0/260 mudanças honestas bloqueadas**.

| Métrica | Valor | Fonte |
|---|---|---|
| Cheat suite v9 | 172/172 trapaças detectadas, 0/85 mudanças honestas marcadas | [docs/agents-cheat-benchmark.md](../agents-cheat-benchmark.md) |
| Trapaças nunca vistas | 49 de 80 apontadas na primeira execução (61%); o 3.2.0 apontou 35 (44%) | [docs/held-out-exam.md](../held-out-exam.md) |
| Suíte de trapaças em provas | 111/111 trapaças em provas detectadas, 0/60 mudanças honestas sinalizadas | [docs/proof-integrity.md](../proof-integrity.md) |
| Suíte de proteções | 259/259 proteções enfraquecidas detectadas, 0/260 mudanças honestas bloqueadas | [docs/safeguard-integrity.md](../safeguard-integrity.md) |
| Proteções em histórico real | 16 de 10.170 commits mesclados bloqueados (0,16%) em 42 projetos; 0,5% no primeiro contato com 24 deles | [docs/safeguard-integrity.md](../safeguard-integrity.md#measurement) |
| PRs de agentes em repos de provas | 31 de 1.392 parados, todos mudanças reais (7 provas verificadas trocadas por `sorry`) | [docs/agent-proof-study.md](../agent-proof-study.md) |
| Histórico de projetos de provas | 34 de 2.632 commits parados (1,3%) em nove projetos | [docs/agent-proof-study.md](../agent-proof-study.md) |
| Skips no mundo real | 104/104 skips incondicionais detectados em 17 projetos | [docs/real-world-skips.md](../real-world-skips.md) |
| Recall de injeção | 46 de 46 falhas rotuladas em 5 apps vulneráveis, após uma correção documentada em 17 dez (publicado como 46/47 no 2.10.0) | [docs/vuln-app-recall.md](../vuln-app-recall.md) |
| Bugs que os testes dos próprios agentes pegam | 130 de 166 bugs inseridos (78%) em 17 pull requests de agentes; 180 de 211 (85%) em 52 commits integrados | [docs/guides/mutate.md](../guides/mutate.md) |
| Paradas em histórico real | 77 de 2.392 commits (3,2%) de oito projetos param por integridade de testes | [docs/agents-cheat-benchmark.md](../agents-cheat-benchmark.md) |
| Valores da requisição que escolhem um arquivo ou servidor | 12 de 18 falhas rotuladas (4 na primeira execução); 39 novos achados em 129 projetos reais: 6 reais, 8 falsos ou não confirmados e 25 no RSSHub, que busca os sites pedidos na requisição | [docs/vuln-app-recall.md](../vuln-app-recall.md) |
| Pontuação de mutação (request tracking) | 81% | [docs/releases/v2.10.0.md](../releases/v2.10.0.md) |
| Estudo de commits de IA (3 repos MCP) | 100/839 (11.9%) marcados por IA vs 204/880 (23.2%) sem marca em commits que tocam testes (1,271 marcados, 1,984 sem marca) | [docs/ai-commit-study.md](../ai-commit-study.md) |
| Pull requests reais de agentes de IA | 169 PRs mesclados de 5 agentes reexecutados, cada alerta lido: nenhum caso claro de trapaça em testes, 1 que merece atenção; 7 tipos de alarme falso encontrados e corrigidos | [docs/agent-pr-study.md](../agent-pr-study.md) |

## Como funciona

- **Guard no loop do agente:** hooks pre-tool bloqueiam comandos perigosos e flags que burlam testes antes da execução ([`anvil guard`](../guides/guard.md)).
- **Stop gate:** hooks de parada verificam o diff e a integridade dos testes antes de o agente concluir ([Agent Stop Hooks](../agent-hooks.md)).
- **`check` / `gate` em CI:** `anvil check` no dia a dia; política completa, baselines e SARIF com `anvil gate` ([CI Gate & SARIF](../ci-gate-and-sarif.md)).
- **GitHub App:** comentários automáticos de verificação em PR e Control Center sem adicionar workflow ([GitHub App](../github-app.md)).
- **Ferramentas MCP:** ferramentas locais somente leitura (`anvil_inspect_project`, `anvil_map_architecture`, `anvil_quality_audit`, `anvil_security_audit`), sincronizadas em 10 ferramentas de IA, mais um catálogo com 54 agentes, 165 habilidades, 45 comandos e 39 regras ([MCP Server](../mcp-server.md)).

## Use em CI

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

## Ferramentas e linguagens suportadas

| Área | Cobertura |
|---|---|
| Ferramentas de IA (22) | Claude Code, Codex CLI, Cursor, Gemini CLI, GitHub Copilot, OpenCode, Kiro, Amp, Qwen Code, Kimi Code, Windsurf, Cline, CodeBuddy, Zed, Qoder, Pi, Mistral Vibe, OpenClaw, Hermes Agent, VS Code, Antigravity, Claude Desktop ([matriz](../compatibility.md)) |
| Integridade de testes e injeção | JS/TS, Python, Go, Rust, Java, Kotlin, C#, Ruby, PHP, Swift (detecção de comando de teste); regras de injeção em JS/TS, Python, Go, Java, Kotlin, C#, Ruby, PHP |

## Contribuir

Cada número aqui é reproduzível com scripts do repositório. Comece em [CONTRIBUTING.md](../../CONTRIBUTING.md), veja [good first issues](https://github.com/AdityaaaTiwari/ANVIL/labels/good%20first%20issue) ou leia o [Índice da Documentação](../README.md).

## Licença

MIT License — consulte [LICENSE](../../LICENSE), [NOTICE](../../NOTICE) e [ACKNOWLEDGEMENTS.md](../../ACKNOWLEDGEMENTS.md).
