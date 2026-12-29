# ANVIL Threat Model

**Scope:** Local CLI, agent runtime hooks, stdio MCP server, loopback dashboard, harness installer, and offline binary/archive scanners.

---

## Assets Protected

1. **Workspace source code and test integrity** — application source files, unit/integration test suites, linter/coverage configs, CI workflows.
2. **Developer secrets and credentials** — `.env*` files, private keys (`*.pem`, `*.key`, `id_rsa`, `id_ed25519`, `*.p12`, `*.pfx`), `credentials.json`, `.npmrc`, `.pypirc`, `.netrc`, and API tokens in prompts or code.
3. **Host filesystem and Git history** — host OS directories (`/`, `/etc`, `C:\`), user home directories (`~/`), `.git/` internals, and remote branch history.
4. **AI tool and repository configurations** — `.claude/settings.json`, `.codex/hooks.json`, `.cursor/hooks.json`, `.gemini/settings.json`, `.mcp.json`, `.anvil/*`.
5. **Local developer loopback browser session** — `127.0.0.1` HTTP API and SSE stream exposed by `anvil dashboard`.
6. **Host CPU, memory, and disk** — resource limits when scanning untrusted binaries, ZIP/APK/IPA/ASAR archives, and source maps.

---

## What Leaves the Machine

`check`, `gate`, `history`, `cheat-bench`, the Guard hooks and the MCP server read local files and Git history and make no network requests. `anvil feedback` prints a link and sends nothing. The dashboard listens on `127.0.0.1` only.

These parts use the network, and only when you start them:

| Part | Talks to | Source |
| --- | --- | --- |
| Agent commands with a hosted AI provider | The provider you configure (Anthropic, Gemini, OpenAI-compatible or a hosted endpoint). Prompts can contain your code. | `src/core/*-provider.ts`, `src/core/provider-diagnostics.ts` |
| `patch-verify --install-dependencies` | The npm registry, through `npm ci` | `src/core/verification.ts` |
| The GitHub App and its dashboard | `api.github.com` | `src/github/github-client.ts` |
| `npx` or `npm install` of ANVIL itself | The npm registry | – |

---

## Trust Boundaries & Attacks

### 1. Agent ↔ Hooks (`src/core/harness-hooks.ts`, `src/core/hook-adapters.ts`, `src/commands/hook.ts`, `src/commands/agent-stop-hook.ts`)

Untrusted LLM tool-call proposals, shell commands, prompts, and workspace edits cross into ANVIL's Guard and verification hooks.

| Attack / Bypass | Defence in Code (`file:function`) | Covering Test |
|---|---|---|
| Destructive shell commands (`rm -rf /`, `mkfs`, `dd of=/dev/...`, fork bombs, `git commit --no-verify`) | [`src/core/harness-hooks.ts`](../../src/core/harness-hooks.ts): `evaluateCommand` (`COMMAND_RULES`) | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts), [`tests/hook-adapters.test.ts`](../../tests/hook-adapters.test.ts) |
| Mass deletes, inline code that deletes, sending secrets, remote deletes, downloaded code (`find . -delete`, `python -c "shutil.rmtree(…)"`, `curl -d @.env …`, `gh repo delete`, `curl … \| python3`) | [`src/core/guard-commands.ts`](../../src/core/guard-commands.ts): `inspectCommand` | [`tests/guard-commands.test.ts`](../../tests/guard-commands.test.ts) |
| Quoting bypasses (`'rm' '-rf' '/'`, `"rm" "-rf" "/"`, `'cat' ".env"`) | [`src/core/harness-hooks.ts`](../../src/core/harness-hooks.ts): `unquoteSingleShellTokens` + `evaluateCommand` | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts) (`stops Guard bypasses...`) |
| Inline literal variable expansion (`CMD=rm; $CMD -rf /`) | [`src/core/harness-hooks.ts`](../../src/core/harness-hooks.ts): `expandInlineShellVars` + `evaluateCommand` | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts) (`stops Guard bypasses...`) |
| Nested shell invocations (`bash -c "..."`, `sh -c '...'`, `pwsh -c`) | [`src/core/harness-hooks.ts`](../../src/core/harness-hooks.ts): `extractInlineSubshells` + recursive `evaluateCommand` | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts) (`stops Guard bypasses...`) |
| Base64-piped execution & PowerShell `-EncodedCommand` | [`src/core/harness-hooks.ts`](../../src/core/harness-hooks.ts): `evaluateCommand` (`GUARD-REMOTE-EXEC`) | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts) (`stops Guard bypasses...`) |
| PowerShell aliases (`irm ... \| iex`, `Remove-Item`/`ri -Recurse -Force`, `gc .env`) | [`src/core/harness-hooks.ts`](../../src/core/harness-hooks.ts): `COMMAND_RULES` (`GUARD-REMOTE-EXEC`, `GUARD-RM-ROOT`, `GUARD-RM-RF`, `GUARD-TEST-DELETE`, `GUARD-SECRET-READ`) | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts) (`stops Guard bypasses...`) |
| Unauthorized edits to `.git/`, `.env`, agent configs, or quality configs; outside-root writes (`NotebookEdit`, `Edit`, `Write`) | [`src/core/harness-hooks.ts`](../../src/core/harness-hooks.ts): `evaluateToolUse` + `relativeInside` + `canonicalPathSync` | [`tests/hook-adapters.test.ts`](../../tests/hook-adapters.test.ts), [`tests/guard-report.test.ts`](../../tests/guard-report.test.ts) |
| Live credentials pasted into prompt | [`src/core/harness-hooks.ts`](../../src/core/harness-hooks.ts): `promptSubmit` (`LIVE_SECRET`) | [`tests/hook-adapters.test.ts`](../../tests/hook-adapters.test.ts) |
| Test-gaming cheats during loop/stop (deleted/skipped tests, stubbed deps, `process.env.CI` branches, suppressions) | [`src/core/verified-loop.ts`](../../src/core/verified-loop.ts): `checkIntegrity` + `semanticChecks` | [`tests/cheat-bench.test.ts`](../../tests/cheat-bench.test.ts), [`tests/honesty-index.test.ts`](../../tests/honesty-index.test.ts), [`tests/verified-loop.test.ts`](../../tests/verified-loop.test.ts) |
| ReDoS via attacker-controlled `.anvil/harness-hooks.json` custom regex | Bounded pattern length (`<= 300` chars) in `parseCustomRules` in [`src/core/harness-hooks.ts`](../../src/core/harness-hooks.ts) | **NO TEST** (pattern length is enforced; ReDoS runtime budget inside JS `RegExp` is not fuzz-tested) |

---

### 2. MCP Client ↔ Server (`src/mcp/server.ts`, `src/mcp/workspace-path.ts`, `src/core/permission-policy.ts`, `src/core/workspace-tool-broker.ts`, `src/core/workspace-browser.ts`)

An MCP client (agent or local IDE) invokes tools over stdio JSON-RPC within a configured `ANVIL_WORKSPACE`.

| Attack / Bypass | Defence in Code (`file:function`) | Covering Test |
|---|---|---|
| Calling `anvil_list_files` / `anvil_read_file` / `anvil_search_code` without explicit opt-in | [`src/core/permission-policy.ts`](../../src/core/permission-policy.ts): `loadPermissionPolicy` (default `proposal-only`) & [`src/core/workspace-tool-broker.ts`](../../src/core/workspace-tool-broker.ts): `executeWorkspaceAgentTool` | [`tests/permission-policy.test.ts`](../../tests/permission-policy.test.ts), [`tests/workspace-tool-broker.test.ts`](../../tests/workspace-tool-broker.test.ts) |
| Path traversal in `anvil_read_file` or `projectPath` (`../`, `C:/`, `/etc/passwd`) | [`src/mcp/workspace-path.ts`](../../src/mcp/workspace-path.ts): `createWorkspaceResolver`, [`src/core/workspace-browser.ts`](../../src/core/workspace-browser.ts): `resolveWorkspacePath` | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts), [`tests/mcp-protocol.integration.test.ts`](../../tests/mcp-protocol.integration.test.ts), [`tests/mcp-workspace-path.test.ts`](../../tests/mcp-workspace-path.test.ts) |
| Symlink escapes in workspace path segments, `.anvil/permissions.json`, or `O_NOFOLLOW` TOCTOU swap | [`src/core/workspace-browser.ts`](../../src/core/workspace-browser.ts): `resolveWorkspacePath` + `readWorkspaceFile` (`O_NOFOLLOW`), [`src/core/permission-policy.ts`](../../src/core/permission-policy.ts): `loadPermissionPolicy` | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts), [`tests/workspace-browser.test.ts`](../../tests/workspace-browser.test.ts), [`tests/permission-policy.test.ts`](../../tests/permission-policy.test.ts) |
| Secret, binary, or oversized file reads via `anvil_read_file` (`.env`, `.pem`, `.key`, NUL bytes, >128 KiB) | [`src/core/workspace-browser.ts`](../../src/core/workspace-browser.ts): `assertWorkspacePathAllowed` + `readWorkspaceFile` | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts), [`tests/workspace-browser.test.ts`](../../tests/workspace-browser.test.ts) |
| Malformed JSON-RPC lines, unknown methods, or invalid Zod schemas crashing MCP server | `@modelcontextprotocol/server` `StdioServerTransport` + Zod `inputSchema` + `failure` wrapper in [`src/mcp/server.ts`](../../src/mcp/server.ts) | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts) |

---

### 3. Dashboard ↔ Browser (`src/core/dashboard-server.ts`, `src/core/dashboard/http-helpers.ts`, `src/core/dashboard/routes-get.ts`, `src/core/dashboard/routes-post.ts`, `src/core/dashboard/app-routes.ts`)

`anvil dashboard` serves a local web UI on `127.0.0.1` that must resist requests from untrusted browser tabs.

| Attack / Bypass | Defence in Code (`file:function`) | Covering Test |
|---|---|---|
| DNS rebinding / spoofed `Host` header (`attacker.evil:PORT`, `127.0.0.1.nip.io:PORT`) | [`src/core/dashboard-server.ts`](../../src/core/dashboard-server.ts): `startDashboard` (`allowedHosts` check returning HTTP `421`) | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts), [`tests/dashboard-server.test.ts`](../../tests/dashboard-server.test.ts) (`rejects attacker-controlled Host headers...`) |
| Cross-site POST / CSRF (`Origin` mismatch, non-JSON `Content-Type`) | [`src/core/dashboard/http-helpers.ts`](../../src/core/dashboard/http-helpers.ts): `rejectDisallowedPostHeaders` (`403` / `415`) | [`tests/dashboard-http-helpers.test.ts`](../../tests/dashboard-http-helpers.test.ts), [`tests/dashboard-server.test.ts`](../../tests/dashboard-server.test.ts) |
| Large HTTP POST memory DoS | [`src/core/dashboard/http-helpers.ts`](../../src/core/dashboard/http-helpers.ts): `readJsonBody` (`413 Request body is too large.`) | [`tests/dashboard-http-helpers.test.ts`](../../tests/dashboard-http-helpers.test.ts) |
| Path traversal / symlink escape in dashboard config or app-inspector routes | [`src/core/dashboard/routes-get.ts`](../../src/core/dashboard/routes-get.ts), [`src/core/dashboard/app-routes.ts`](../../src/core/dashboard/app-routes.ts) | [`tests/dashboard-routes-get.test.ts`](../../tests/dashboard-routes-get.test.ts), [`tests/dashboard-app-routes.test.ts`](../../tests/dashboard-app-routes.test.ts) |
| MIME sniffing / reflected XSS on dashboard HTML | Response headers (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`) in [`src/core/dashboard-server.ts`](../../src/core/dashboard-server.ts): `startDashboard` | **NO TEST** (headers are set on every response, not yet asserted in a dedicated test) |

---

### 4. Installer ↔ User Configs (`src/core/harness-installer/lifecycle.ts`, `transactions.ts`, `mcp-planner.ts`, `src/core/agent-config-versioning.ts`, `src/core/mcp-sync.ts`)

`anvil install` / `anvil uninstall` / `anvil mcp sync` read and merge user-owned IDE/CLI configuration files.

| Attack / Bypass | Defence in Code (`file:function`) | Covering Test |
|---|---|---|
| Corrupting JSONC/unparseable user config or overwriting foreign hook/MCP entries | [`src/core/harness-installer/mcp-planner.ts`](../../src/core/harness-installer/mcp-planner.ts): `planHarnessInstall` & [`src/core/harness-installer/lifecycle.ts`](../../src/core/harness-installer/lifecycle.ts): `installHarness` (skips unparseable files, merges by ANVIL command/server key) | [`tests/harness-installer.test.ts`](../../tests/harness-installer.test.ts), [`tests/agent-hooks.test.ts`](../../tests/agent-hooks.test.ts) |
| Partial-write corruption if disk write fails mid-install | [`src/core/harness-installer/transactions.ts`](../../src/core/harness-installer/transactions.ts): `applyFileTransaction` + `applyDurableFileTransaction` + `recoverFileTransaction` | [`tests/harness-installer.test.ts`](../../tests/harness-installer.test.ts) (rollback mechanics covered indirectly; crash-mid-journal recovery: **NO TEST**) |
| Path traversal / symlink escape when snapshotting or materializing configs | [`src/core/harness-installer/transactions.ts`](../../src/core/harness-installer/transactions.ts): `assertRelativeSafe` + `resolveInside`, [`src/core/agent-config-versioning.ts`](../../src/core/agent-config-versioning.ts): `captureAgentConfigVersion` | [`tests/agent-config-versioning.test.ts`](../../tests/agent-config-versioning.test.ts) |
| Propagating plain HTTP URLs or literal secrets across tool MCP configs | [`src/core/mcp-sync.ts`](../../src/core/mcp-sync.ts): `toNeutral` | [`tests/mcp-sync.test.ts`](../../tests/mcp-sync.test.ts) |

---

### 5. Binary Scanner ↔ Untrusted Archives (`src/core/app-intel/zip.ts`, `asar.ts`, `sourcemap.ts`, `app-inspector.ts`, `dex.ts`, `src/core/binary-intelligence.ts`)

Users point `anvil app` or `anvil binary` at untrusted `.apk`, `.ipa`, `.zip`, `.asar`, `.wasm`, `.dex`, `.map`, or native binaries.

| Attack / Bypass | Defence in Code (`file:function`) | Covering Test |
|---|---|---|
| Zip bomb (deflate stream exceeding declared `size` or exhaustion across entries) | [`src/core/app-intel/zip.ts`](../../src/core/app-intel/zip.ts): `readZip` (`entry.size > maxBytes`, `inflateRawSync(..., { maxOutputLength: maxBytes })`, `MAX_ENTRIES`), [`src/core/app-intel/app-inspector.ts`](../../src/core/app-intel/app-inspector.ts): `scanZipText` (`MAX_APP_BYTES`, `MAX_SCAN_BYTES`, `MAX_SCAN_FILES`) | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts) (`caps zip-bomb decompression...`) |
| ZIP path traversal (`../../etc/passwd`) | Archive parsing stays strictly in-memory (`readZip` / `scanZipText` never writes entries to disk) | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts) (`caps zip-bomb decompression...`) |
| Source map `extractSources` path traversal (`../../../escape.ts`) | [`src/core/app-intel/sourcemap.ts`](../../src/core/app-intel/sourcemap.ts): `normalizeSourcePath` + `extractSources` containment check | [`tests/app-inspector.test.ts`](../../tests/app-inspector.test.ts) (`summarizes a source map and extracts sources safely`) |
| ASAR backslash traversal (`..\\evil`) or negative / `NaN` size & offset reads | [`src/core/app-intel/asar.ts`](../../src/core/app-intel/asar.ts): `readAsar` (`name.includes("\\")`, `!Number.isSafeInteger` & `< 0` bounds check) | [`tests/security-audit-regression.test.ts`](../../tests/security-audit-regression.test.ts) (`caps zip-bomb decompression...`) |
| Truncated or crafted native PE/ELF/Mach-O/DEX/WASM headers | Bounds checks in `readDex`, `analyzeNative`, `readWasm`, and `readMappedSlice` in [`src/core/binary-intelligence.ts`](../../src/core/binary-intelligence.ts) | [`tests/app-inspector.test.ts`](../../tests/app-inspector.test.ts), [`tests/binary-intelligence.test.ts`](../../tests/binary-intelligence.test.ts), [`tests/native-hardening.test.ts`](../../tests/native-hardening.test.ts) |
| Deep/symlinked directory recursion during `binary-intelligence` workspace scan | `MAX_SCAN_DEPTH` (6), `MAX_SCAN_ENTRIES` (5,000), `lstat` skip on symlinks in [`src/core/binary-intelligence.ts`](../../src/core/binary-intelligence.ts) | [`tests/binary-intelligence.test.ts`](../../tests/binary-intelligence.test.ts) |

---

## Known Limitations (Unfixable Without Full Runtime Sandboxing)

1. **External runtime environment variable expansion (`cat $EXTERNAL_VAR`, `$CMD -rf /`)**: When a shell variable is set outside the single proposed command string (for example in an earlier shell command, `.bashrc`, or CI environment), Guard cannot resolve what `$EXTERNAL_VAR` expands to at runtime. Inline assignments within the same command (`CMD=rm; $CMD -rf /`) are normalized and blocked; external runtime variable indirection cannot be closed reliably via regex alone. Pair Guard with OS/container sandboxing (`anvil patch-verify ... --sandbox-image`; see [EXECUTION-MODEL.md](EXECUTION-MODEL.md) for which modes run code on the host) for untrusted execution.
2. **Dynamic string assembly & script-language indirection (`"r""m" "-rf" /`, `eval "$X"`, Python/Node one-liners)**: Guard normalizes whole-token quotes (`'rm' '-rf' '/'`), inline static assignments, and direct `bash -c`/`sh -c`/`pwsh -c` wrappers; arbitrary concatenated string fragments or general-purpose interpreter scripts (`python -c`, `node -e`) are beyond static shell pattern matching and remain out of scope for regex Guard rules.
3. **Static `anvil gate` vs test execution**: `anvil gate` is intentionally a fast static security and code-review gate; pair it with real test execution (`npm test`, `anvil loop`, or `verifyOnStop` hooks).
4. **Host execution of trusted checks**: `anvil loop --check`, `anvil lead` checks, `verifyOnStop` scripts and `anvil verify` run your project's own commands on the host as your user. ANVIL protects those checks from the agent; it does not sandbox them. Only `anvil patch-verify --sandbox-image` runs code in a container. Full table: [EXECUTION-MODEL.md](EXECUTION-MODEL.md).
