# `anvil supply-chain`

> **Index:** [Documentation Index](../README.md) · [Binary Guide](binary.md) · [Security Model](../security-model.md)

## What it does

`anvil supply-chain` runs a zero-dependency offline inspection across `node_modules` and package lockfiles (`scanSupplyChain`). It checks for risky install lifecycle scripts (`preinstall`, `install`, `postinstall`, `prepare`), native binaries (`.node`, PE/ELF/Mach-O/WASM), disguised executable extensions, obfuscated entrypoint payloads, network/env exfiltration patterns, plaintext HTTP or unpinned lockfile entries, symlink escapes, and potential dependency typosquatting.

## When to use it

- After `npm install` or lockfile updates in security-sensitive projects to audit install hooks and native addons offline.
- Before shipping CI/release builds when you want deterministic verification of `node_modules` without making network requests.
- With `--findings-only` to suppress informational inventory notices and focus on actionable warnings.

## Examples (observed on this repository)

```bash
node dist/cli.js supply-chain .
```

```text
# ANVIL Supply-Chain & Binary Dependency Scanner
Target: D:\ANVIL
Grade: A | Risk Score: 0/100 | Status: PASSED

Summary:
  Packages Scanned      : 57
  Lockfile Entries      : 114
  Lifecycle Hooks       : 3
  Native Binaries (.node/PE/ELF/Mach-O/WASM): 3
  Spoofed Extensions    : 0
  Findings              : Critical=0, High=0, Medium=0, Info=6

Findings (6):
  [INFO] ANVIL-SUP-001 (esbuild) - Package declares 'postinstall' lifecycle script
    File: node_modules/esbuild/package.json
    esbuild@0.28.2 invokes 'node install.js' during package installation.
    Remediation: Review install-time hooks periodically and consider npm '--ignore-scripts' where native builds are not needed.
  [INFO] ANVIL-SUP-001 (lightningcss) - Package declares 'prepare' lifecycle script
    File: node_modules/lightningcss/package.json
    lightningcss@1.33.0 invokes 'patch-package' during package installation.
    Remediation: Review install-time hooks periodically and consider npm '--ignore-scripts' where native builds are not needed.
  [INFO] ANVIL-SUP-001 (tinyexec) - Package declares 'prepare' lifecycle script
    File: node_modules/tinyexec/package.json
    tinyexec@1.3.1 invokes 'npm run build' during package installation.
    Remediation: Review install-time hooks periodically and consider npm '--ignore-scripts' where native builds are not needed.
...
```

(The full run on `D:\ANVIL` also lists `3` native binaries via `ANVIL-SUP-003` — `esbuild.exe`, `rolldown-binding.win32-x64-msvc.node`, and `lightningcss.win32-x64-msvc.node` — omitted above for brevity.)

## Flags

| Flag | Description |
|---|---|
| `[path]` | Project directory to scan (default `.`) |
| `--findings-only` | Omit `info`-level findings and the `Native Dependency Binaries` list in text output |
| `--max-packages N` | Cap number of installed packages inspected (must be a positive integer) |
| `--no-entrypoints` | Skip scanning package entrypoint JS files for obfuscation/exfiltration patterns |
| `--json` | Emit structured `SupplyChainReport` JSON |
| `--help`, `-h` | Show usage help |

## Limitations

- Static inspection only: install scripts and binaries are never executed.
- Bounded by `--max-packages` and per-package directory traversal depth; very deep or huge dependency trees stop at configured bounds.
- Exits with status code `1` only when `critical` or `high` findings exist (`report.passed === false`).
- Makes zero network requests; typosquatting compares direct npm dependencies against a bundled list of high-target packages, and CVE lookup requires offline `npm-audit.json` via `anvil deps`.
