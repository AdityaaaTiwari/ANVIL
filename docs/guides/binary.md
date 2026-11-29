# `anvil binary`

> **Index:** [Documentation Index](../README.md) · [Supply-Chain Guide](supply-chain.md) · [App Inspector Guide](app.md)

## What it does

`anvil binary` scans a workspace for tracked binaries, source maps, WebAssembly modules, mobile packages, network captures, and SQLite databases (`analyzeBinaryIntelligence`). It flags native binaries tracked inside `src/` or `lib/` (`ANVIL-BIN-001`), high-entropy packed/encrypted native files (`ANVIL-BIN-005`), source maps containing embedded credentials (`ANVIL-BIN-002`), network captures containing auth/cookies (`ANVIL-BIN-003`), and disguised executables hiding under non-binary extensions (`ANVIL-BIN-004`). Optionally combines the `node_modules` scan when `--supply-chain` is passed.

## When to use it

- In pre-release or clean-room CI checks (`anvil binary . --clean-room`) to catch accidentally committed binaries, source maps with secrets, `.har` auth captures, or extension-spoofed payloads.
- Alongside `--supply-chain` to inspect both workspace binary assets and third-party dependency trees in one pass.

## Examples (observed on this repository)

```bash
node dist/cli.js binary .
```

```text
# ANVIL Binary & Provenance Intelligence
Target: D:\ANVIL
Total Binary/Bundle Assets: 0

Asset Breakdown:

Provenance Compliance: PASSED
Workspace binary provenance checks passed across 0 binary/bundle asset(s).
```

## Flags

| Flag | Description |
|---|---|
| `[path]` | Project directory to scan (default `.`) |
| `--supply-chain` | Also run `scanSupplyChain` across `node_modules` and lockfiles |
| `--findings-only` | Suppress the `Tracked Assets (Sample)` list in text output |
| `--clean-room` | Alias for `--findings-only` |
| `--json` | Emit JSON report (combines `supplyChain` field when `--supply-chain` is passed) |
| `--help`, `-h` | Show usage help |

## Limitations

- Workspace traversal is capped at depth `6` and `5,000` directory entries; JSON keeps up to `100` `assets` and text mode prints up to `15` sample lines.
- High-entropy detection (`>= 7.45` bits/byte via `ANVIL-BIN-005`) applies only to native binaries under `src/`, `lib/`, or `.node` files.
- Exits with code `1` only on `critical`/`high` provenance findings (`!report.cleanRoomReport.compliant`) or failed `--supply-chain` checks.
- To deep-inspect a single packaged artifact (`.apk`, `.dex`, `.ipa`, `.dll`/`.exe`/`.NET`, `.har`, `.wasm`, `.map`, `.js`), use [`anvil app`](app.md).
