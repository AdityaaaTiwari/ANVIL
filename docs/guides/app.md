# `anvil app`

> **Index:** [Documentation Index](../README.md) · [Security Model](../security-model.md)

## What it does

`anvil app` inspects packaged applications, bundles, native binaries, and source maps locally using pure TypeScript parsers without invoking external reverse-engineering tools. Every supported format is also scanned for masked credentials and network endpoints.

Supported formats reported by `anvil app --help`:
- `.apk` / `.aab` (Android): manifest, permissions, exported components, signing, native library hardening
- `.ipa` (iOS): `Info.plist`, URL schemes, App Transport Security, executable hardening
- `app.asar` (Electron): package metadata, insecure `BrowserWindow` settings
- `.wasm` (WebAssembly): imports, exports, host detection (WASI or JS), debug info
- `.map` (Source maps): inventory and optional recovery of original sources via `--extract DIR`
- `.js` / zip archives (`.jar`, `.vsix`, `.xpi`, bundles): embedded credentials and endpoints
- ELF / PE / Mach-O native binaries (`.so`, `.exe`, `.dll`, `.dylib`, executables): PIE/ASLR, NX/DEP, RELRO, stack canary, FORTIFY, CFG, code signing, linked libraries, and `RPATH`

## When to use it

- Before shipping a mobile, desktop, Wasm, or JS release artifact to check for accidental `.map` exposure, hardcoded keys, or missing binary hardening flags.
- In CI release checks with `--fail-on <severity>` to block builds carrying critical or high findings.

## Examples (observed on this repository)

```bash
node dist/cli.js app dist/cli.js
```

```text
ANVIL app inspection: cli.js
  kind  js-bundle · 0.01 MiB
  lines               163
  sourceMappingURL    cli.js.map
  minified            false

Findings: none

Notes:
  - Bundle points at a source map (cli.js.map); if it is deployed, its original sources are public.
```

Recovering original files from a `.map` bundle into a folder:

```bash
anvil app dist/cli.js.map --extract ./recovered-sources
```

## Flags

| Flag | Description |
|---|---|
| `--json` | Output the structured JSON inspection report |
| `--fail-on <critical\|high\|medium\|low>` | Exit with status code `1` if any finding has severity at or above the threshold |
| `--extract <DIR>` | Extract recoverable sources from a `.map` source map into `DIR` |
| `--include-third-party` | Include third-party `node_modules` sources when using `--extract` |
| `--help`, `-h` | Show usage help |

## Limitations

- Accepts **one file per invocation** (`Give one file to inspect`); does not recursively scan whole build directories.
- `--extract` works **only on `.map` source maps** and errors on other formats.
- Static inspection only: it parses headers, manifests, and strings without executing binaries or running dynamic analysis.
