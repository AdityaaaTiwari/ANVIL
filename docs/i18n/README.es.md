<p align="center">
  <a href="../../README.md">English</a> | <a href="README.hi.md">हिन्दी</a> | Español | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/AdityaaaTiwari/ANVIL/main/public/anvil-logo.svg" alt="ANVIL" width="320" />
</p>

<h1 align="center">ANVIL</h1>

<p align="center">
  <strong>ANVIL comprueba lo que tu agente de IA realmente hizo antes de hacer merge.</strong><br />
  Pruebas omitidas, aserciones debilitadas y código inseguro oculto en helpers. Funciona en local y es gratis.<br />
  <strong>Novedad en 3.6: los agentes cierran los huecos de sus propios tests.</strong> <code>anvil mutate</code> rompe las líneas que cambiaste y muestra qué errores se les escapan a tus tests. Con <code>/close-gaps</code>, tu agente escribe los tests que faltan y ANVIL los comprueba. Mira ANVIL en acción en segundos con <code>anvil demo</code>. Un comando para empezar (<code>anvil check</code>). Una ayuda legible. Cada número en esta página es reproducible.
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

## Qué detecta

**Prueba omitida** (ejecución real de `anvil loop`):

```text
ANVIL loop loop-20261130052224-78942e — ⚠ needs-review
  baseline  ✗ npm test
  #1  ✓ npm test  · 1 file(s) · 0s  ⚠ 1 integrity issue(s)
        ⚠ skip-marker: tests/cart.test.js — added: test.skip("applies quantity", () => {
```

**Aserción debilitada** (se detecta cuando una comprobación estricta se sustituye por una débil):

```text
✗ ANVIL-INTEGRITY tests/total.test.ts: weakened-test: 1 assertion(s) replaced with a weaker matcher
```

**Inyección SQL a través de un helper** (lección 2 de WebGoat, de [docs/vuln-app-recall.md](../vuln-app-recall.md)):

```text
- **HIGH ANVIL-R007** — `SqlInjectionLesson2.java:49`: SQL statement built from a string with values in it
  Evidence: `ResultSet results = statement.executeQuery(query); — request value 'query' (SqlInjectionLesson2.java:42) via completed() → injectableQuery()`
```

## Inicio rápido

```bash
# See it work first, in a temporary repository
npx -y anvil-engineering-workbench demo

# 1. Conecta ANVIL Guard y hooks a Claude Code, Codex, Cursor y más
npx -y anvil-engineering-workbench install . --hooks

# 2. Comprueba los cambios de esta rama frente a main (máximo 5 problemas, cada uno con solución)
anvil check              # --all para todo el repo · --base REF · --json

# 3. Mira qué errores no detectarían tus tests (ejecuta tu comando de tests)
anvil mutate

# 4. Audita commits pasados en busca de pruebas omitidas o debilitadas (y commits marcados por IA)
anvil history . --commits 200
```

Instalación global desde npm (`npm install -g anvil-engineering-workbench`) o GitHub (`npm install -g git+https://github.com/AdityaaaTiwari/ANVIL.git#v3.6.0`). Reporta un falso positivo sin enviar tu código: `anvil feedback 1`. Ejecuta `anvil help --all` para ver todos los comandos.

## Novedades en 3.6

**New in 3.6:** los agentes cierran los huecos de sus propios tests, y todas las partes de ANVIL dan la misma respuesta. Todos los comandos siguen siendo compatibles.

- **`/close-gaps`:** `anvil mutate` muestra los errores que se les escapan a tus tests. Ahora el agente escribe tests para ellos sin tocar el código fuente, y ANVIL comprueba el resultado. En ocho commits públicos, los tests nuevos detectaron 18 de 19 errores que se le mostraron al agente y 4 de 5 que nunca vio. Cinco son muy pocos para una afirmación general ([guía](../guides/close-test-gaps.md)).
- **`anvil mutate` es más rápido:** primero se ejecutan los tests cercanos al cambio. 37 commits de cinco proyectos tardaron 365 s en lugar de 3.596 s, con las mismas respuestas. La mayor parte de la mejora viene de un proyecto; los otros cuatro tardaron 307 s en lugar de 727 s ([medición](../guides/mutate.md#speed)).
- **Una sola respuesta en todas partes:** el hook de pre-commit y la GitHub Action ahora también comparan tus tests con sus versiones anteriores. Antes solo `anvil check` lo hacía siempre. "No se comprobó nada" ya no se muestra como aprobado.
- **Se leen todos los estilos de tests de JavaScript.** En tests escritos con AVA, tape, Chai o con funciones importadas de `node:assert`, una comprobación debilitada o eliminada podía pasar sin aviso. Ahora se detiene ([medición](../agents-cheat-benchmark.md#honest-history-does-it-stop-real-work)).
- **La búsqueda de secretos lee todos los archivos.** Hasta la 3.5 se detenía tras 2.000 archivos y no lo decía.
- **Menos paradas falsas en el trabajo de agentes:** en 799 pull requests de agentes de IA que no habíamos visto antes, las paradas bajaron de 44 a 41. En los 590 con los que ajustamos las reglas, de 52 a 30 ([estudio](../agent-pr-study.md#again-on-newer-pull-requests-january-2027)).

La 3.5 añadió [`anvil mutate`](../guides/mutate.md), la comprobación de paquetes que nadie declaró, un Guard que [lee los comandos como un shell](../agents-cheat-benchmark.md#guard-v4-reading-the-command) y reglas de `anvil review` que siguen los valores de la petición. La 3.4 añadió [`anvil prove`](../guides/prove.md), que ejecuta los tests anteriores a un cambio sobre el código posterior. La 3.3 compara cada test con su versión anterior ([examen a ciegas](../held-out-exam.md)) y añadió `anvil demo`. La 3.2 añadió la [integridad de las protecciones](../safeguard-integrity.md). La 3.1 añadió la [integridad de pruebas formales](../proof-integrity.md) para Lean, Coq/Rocq, Dafny, Verus, Kani y más. La 3.0 añadió `anvil check` ([guía de actualización](../guides/upgrading-to-3.md)).

## Los números

`anvil cheat-bench` ejecuta 257 casos sin conexión y detecta actualmente **172/172 trampas con 0 falsos positivos en 85 cambios honestos**. Su suite de pruebas formales añade 171 casos: **111/111 trampas detectadas, 0/60 cambios honestos marcados**. Su suite de protecciones añade 519: **259/259 protecciones debilitadas detectadas, 0/260 cambios honestos bloqueados**.

| Métrica | Valor | Fuente |
|---|---|---|
| Cheat suite v9 | 172/172 trampas detectadas, 0/85 cambios honestos marcados | [docs/agents-cheat-benchmark.md](../agents-cheat-benchmark.md) |
| Trampas nunca vistas | 49 de 80 señaladas en la primera ejecución (61 %); la 3.2.0 señaló 35 (44 %) | [docs/held-out-exam.md](../held-out-exam.md) |
| Suite de trampas en pruebas | 111/111 trampas detectadas, 0/60 cambios honestos marcados | [docs/proof-integrity.md](../proof-integrity.md) |
| Suite de protecciones | 259/259 protecciones debilitadas detectadas, 0/260 cambios honestos bloqueados | [docs/safeguard-integrity.md](../safeguard-integrity.md) |
| Protecciones en historial real | 16 de 10.170 commits fusionados bloqueados (0,16 %) en 42 proyectos; 0,5 % al ver 24 de ellos por primera vez | [docs/safeguard-integrity.md](../safeguard-integrity.md#measurement) |
| PRs de agentes en repos de pruebas | 31 de 1.392 detenidos, todos cambios reales (7 demostraciones sustituidas por `sorry`) | [docs/agent-proof-study.md](../agent-proof-study.md) |
| Historial de proyectos de pruebas | 34 de 2.632 commits detenidos (1,3 %) en nueve proyectos | [docs/agent-proof-study.md](../agent-proof-study.md) |
| Skips en el mundo real | 104/104 skips incondicionales detectados en 17 proyectos | [docs/real-world-skips.md](../real-world-skips.md) |
| Recall de inyección | 46 de 46 fallos etiquetados en 5 apps vulnerables, tras una corrección documentada el 17 dic (publicado como 46/47 en 2.10.0) | [docs/vuln-app-recall.md](../vuln-app-recall.md) |
| Errores que detectan los tests de los propios agentes | 130 de 166 errores introducidos (78%) en 17 pull requests de agentes; 180 de 211 (85%) en 52 commits integrados | [docs/guides/mutate.md](../guides/mutate.md) |
| Paradas en historial real | 77 de 2.392 commits (3,2%) de ocho proyectos se detienen por integridad de tests | [docs/agents-cheat-benchmark.md](../agents-cheat-benchmark.md) |
| Valores de la petición que eligen un archivo o servidor | 12 de 18 fallos etiquetados (4 en la primera ejecución); 39 hallazgos nuevos en 129 proyectos reales: 6 reales, 8 falsos o sin confirmar y 25 en RSSHub, que descarga los sitios que pide la petición | [docs/vuln-app-recall.md](../vuln-app-recall.md) |
| Puntuación de mutación (request tracking) | 81% | [docs/releases/v2.10.0.md](../releases/v2.10.0.md) |
| Estudio de commits de IA (3 repos MCP) | 100/839 (11.9%) marcados por IA frente a 204/880 (23.2%) sin marca en commits que tocan pruebas (1,271 marcados, 1,984 sin marca) | [docs/ai-commit-study.md](../ai-commit-study.md) |
| Pull requests reales de agentes de IA | 169 PR fusionados de 5 agentes reproducidos y cada alerta revisada: ningún caso claro de trampa en tests, 1 que merece revisión; 7 tipos de falsa alarma encontrados y corregidos | [docs/agent-pr-study.md](../agent-pr-study.md) |

## Cómo funciona

- **Guard en el bucle del agente:** los hooks pre-tool bloquean comandos peligrosos y flags que alteran las pruebas antes de ejecutarse ([`anvil guard`](../guides/guard.md)).
- **Stop gate:** los hooks de parada ejecutan comprobaciones de diff e integridad de pruebas antes de aceptar que el agente terminó ([Agent Stop Hooks](../agent-hooks.md)).
- **`check` / `gate` en CI:** `anvil check` para personas; política completa, baselines y SARIF con `anvil gate` ([CI Gate & SARIF](../ci-gate-and-sarif.md)).
- **GitHub App:** comentarios automáticos de verificación en PR y Control Center sin añadir workflows ([GitHub App](../github-app.md)).
- **Herramientas MCP:** herramientas locales de solo lectura (`anvil_inspect_project`, `anvil_map_architecture`, `anvil_quality_audit`, `anvil_security_audit`), sincronizadas en 10 herramientas de IA, además de un catálogo de 54 agentes, 165 habilidades, 45 comandos y 39 reglas ([MCP Server](../mcp-server.md)).

## Úsalo en CI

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

## Herramientas y lenguajes compatibles

| Área | Cobertura |
|---|---|
| Herramientas de IA (22) | Claude Code, Codex CLI, Cursor, Gemini CLI, GitHub Copilot, OpenCode, Kiro, Amp, Qwen Code, Kimi Code, Windsurf, Cline, CodeBuddy, Zed, Qoder, Pi, Mistral Vibe, OpenClaw, Hermes Agent, VS Code, Antigravity, Claude Desktop ([matriz](../compatibility.md)) |
| Integridad de pruebas e inyección | JS/TS, Python, Go, Rust, Java, Kotlin, C#, Ruby, PHP, Swift (detección de comando de pruebas); reglas de inyección en JS/TS, Python, Go, Java, Kotlin, C#, Ruby, PHP |

## Contribuir

Cada número aquí es reproducible desde scripts del repositorio. Empieza con [CONTRIBUTING.md](../../CONTRIBUTING.md), explora [good first issues](https://github.com/AdityaaaTiwari/ANVIL/labels/good%20first%20issue) o lee el [Índice de Documentación](../README.md).

## Licencia

MIT License — ver [LICENSE](../../LICENSE), [NOTICE](../../NOTICE) y [ACKNOWLEDGEMENTS.md](../../ACKNOWLEDGEMENTS.md).
