# `anvil app`

> **Index:** [Documentation Index](../README.md) · [Security Model](../security-model.md)

## What it does

`anvil app` inspects packaged applications, bundles, native binaries, and source maps locally using pure TypeScript parsers without invoking external reverse-engineering tools. Every supported format is also scanned for masked credentials and network endpoints.

Supported formats reported by `anvil app --help`:
- `.apk` / `.aab` (Android): manifest, permissions, exported components, signing, `classes*.dex` stats, native library hardening
- `.dex` (Android Dalvik bytecode): DEX version, class/method/string counts, 65,536 method-reference limit check, 1–2 letter obfuscation signs, masked secrets and endpoints
- `.ipa` (iOS): `Info.plist`, URL schemes, App Transport Security, executable hardening
- `app.asar` (Electron): package metadata, insecure `BrowserWindow` settings
- `.wasm` (WebAssembly): imports, exports, host detection (WASI or JS), debug info
- `.map` (Source maps): inventory and optional recovery of original sources via `--extract DIR`
- `.js` / zip archives (`.jar`, `.vsix`, `.xpi`, bundles): embedded credentials and endpoints
- ELF / PE / Mach-O native binaries (`.so`, `.exe`, `.dll`, `.dylib`, executables) and `.NET` CLR assemblies: PIE/ASLR, NX/DEP, RELRO, stack canary, FORTIFY, CFG, code signing, linked libraries, `RPATH`, plus `.NET` runtime version (`BSJB`), CorFlags (`ILONLY`, `32BITREQUIRED`, `STRONGNAMESIGNED`), ReadyToRun status, and UTF-16LE `#US` string scanning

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

Inspecting a standalone Android `.dex` file (synthetic fixture with 61,200 method refs and masked test secrets):

```bash
node dist/cli.js app classes.dex
```

```text
ANVIL app inspection: classes.dex
  kind  android-dex · 0.00 MiB
  dexVersion          039
  endianness          little
  classes             3
  methods             61200
  strings             6
  types               3
  nearMethodLimit     true
  shortClassNames     2/3 (67%)
  obfuscated          true

Endpoints (2):
  api.demo-api.io ×1
  legacy.demo-api.net ×1

Findings (4):
  [CRITICAL] ANVIL-APP-SECRET-AWS classes.dex
    Embedded AWS access key: AKIA…OP (20 chars)
    fix: Anything shipped in an app can be extracted. Revoke this credential and move the call behind your own server.
  [LOW] ANVIL-APP-DEX-METHOD-LIMIT classes.dex
    classes.dex: 61,200 / 65,536 method references (93%) — near the single-DEX 65,536 limit.
    fix: Enable multidex or configure R8/ProGuard code shrinking to keep method references within single-DEX bounds.
  [LOW] ANVIL-APP-HTTP-ENDPOINT (app text)
    Plain HTTP endpoints: legacy.demo-api.net
    fix: Use HTTPS for every network call.
  [INFO] ANVIL-APP-DEX-OBFUSCATED classes.dex
    classes.dex: 2/3 classes (67%) use 1–2 letter names (obfuscation/minification signs).
    fix: Expected for R8/ProGuard release builds; keep mapping.txt archived privately for crash symbolication, or inspect unknown third-party SDKs.
```

Inspecting a `.NET` ReadyToRun assembly (synthetic fixture showing native PE hardening alongside the `.NET:` section and UTF-16LE `#US` string scan):

```bash
node dist/cli.js app Payments.dll
```

```text
ANVIL app inspection: Payments.dll
  kind  native · 0.00 MiB
  format              pe
  type                dll
  arch                x86-64/64
  hardening           PE dll x86-64/64 · aslr yes · nx yes · cfg no · signed no
  libraries           none

.NET:
  runtimeVersion      v4.0.30319
  flags               ILONLY, STRONGNAMESIGNED
  readyToRun          true
  userStrings         3
  streams             #US, #~

Endpoints (2):
  api.clr-api.io ×1
  legacy.clr-api.net ×1

Findings (3):
  [CRITICAL] ANVIL-APP-SECRET-AWS Payments.dll
    Embedded AWS access key: AKIA…OP (20 chars)
    fix: Anything shipped in an app can be extracted. Revoke this credential and move the call behind your own server.
  [LOW] ANVIL-APP-HTTP-ENDPOINT (app text)
    Plain HTTP endpoints: legacy.clr-api.net
    fix: Use HTTPS for every network call.
  [LOW] ANVIL-NATIVE-UNSIGNED Payments.dll
    Not code-signed.
    fix: Sign release binaries so users and the OS can verify the publisher.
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
