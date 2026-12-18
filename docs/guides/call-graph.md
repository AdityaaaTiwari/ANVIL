# `anvil call-graph`

> **Index:** [Documentation Index](../README.md) · [Documentation Index & Architecture](../archive/architecture-notes.md)

## What it does

`anvil call-graph` parses TypeScript and JavaScript files in a repository using the TypeScript compiler API (`buildSymbolCallGraph`) to construct a deterministic function/method/class call graph. It reports file and symbol counts, cross-file vs local edges, top high fan-in hotspots, orphan exported symbols, multi-hop caller/callee traces for a given `--symbol`, and Mermaid diagrams (`--mermaid`).

## When to use it

- Before changing or removing a shared function to inspect upstream callers and downstream callees (`--symbol NAME --depth N`).
- Identifying high fan-in bottlenecks or exported functions with no detected callers (`orphanExportedSymbols` in `--json`).
- Generating a Mermaid call-flow graph (`--mermaid`) for architecture docs or PR reviews.

## Examples (observed on this repository)

Overview of symbols and fan-in hotspots:

```bash
node dist/cli.js call-graph .
```

```text
# ANVIL Symbol Call-Graph
Root: D:\ANVIL
Files Analyzed: 247 | Symbols: 1157 (668 exported)
Call Edges: 2865 (1117 cross-file, 1748 local)

Most Referenced Symbols (Fan-In):
  - sendJson (src/core/dashboard/http-helpers.ts) — called by 93, calls 0
  - getAnvilEnv (src/core/env-compat.ts) — called by 70, calls 0
  - edit (src/core/cheat-bench.ts) — called by 58, calls 0
  - result (src/mcp/server.ts) — called by 42, calls 0
  - Category.check (src/core/harness-scorecard.ts) — called by 37, calls 0
...
```

Trace callers and callees for a specific symbol:

```bash
node dist/cli.js call-graph . --symbol runApp
```

```text
# ANVIL Symbol Call-Graph
Root: D:\ANVIL
Files Analyzed: 247 | Symbols: 1157 (668 exported)
Call Edges: 2865 (1117 cross-file, 1748 local)

Symbol Trace for 'runApp' (2 match(es)):
  Upstream Callers: none detected.
  Downstream Callees (30):
    [hop 1] src/commands/app.ts#runApp -> src/core/app-intel/app-inspector.ts#inspectApp (src/commands/app.ts:51)
    [hop 1] src/commands/app.ts#runApp -> src/core/app-intel/app-inspector.ts#formatAppReport (src/commands/app.ts:53)
    [hop 1] src/commands/app.ts#runApp -> src/commands/arg-parse.ts#reportCommandError (src/commands/app.ts:64)
    [hop 1] src/commands/approve.ts#runApprove -> src/core/run-store.ts#decideTaskApproval (src/commands/approve.ts:14)
    [hop 2] src/core/app-intel/app-inspector.ts#inspectApp -> src/core/app-intel/app-inspector.ts#readWhole (src/core/app-intel/app-inspector.ts:523)
...
```

(The full trace shows up to `20` callers and `20` callees in text mode; lines beyond `[hop 2]` above are abbreviated.)

## Flags

| Flag | Description |
|---|---|
| `[path]` | Project directory to analyze (default `.`) |
| `--symbol NAME` | Trace upstream callers and downstream callees for matching symbol names |
| `--depth N` | Maximum traversal hop depth, clamped to `1`–`5` (default `2`) |
| `--include-tests` | Include test files in graph construction and symbol counts |
| `--mermaid` | Output a `flowchart LR` Mermaid diagram instead of the text summary |
| `--json` | Emit full `SymbolCallGraphReport` (plus `trace` when `--symbol` is passed) |
| `--help`, `-h` | Show usage help |

## Limitations

- Parses only TypeScript/JavaScript AST files (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`); calls in Python, Go, Rust, Java, or dynamic runtime dispatch are not included.
- `--symbol` uses substring/case-insensitive matching across symbol names (so `--symbol runApp` can match `runApprove` too); inspect the full IDs in the trace output.
- `--depth` is clamped to `1`–`5`, text mode displays at most `20` callers/callees per trace, and `--mermaid` emits at most `40` edges (cross-file only when `--symbol` is omitted).
