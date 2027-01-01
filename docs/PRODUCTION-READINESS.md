# ANVIL Production Readiness

This document states the verified maturity of ANVIL honestly, separating what is covered by automated checks from what still needs external review or independent users. Items are never marked verified without linking to executable tests or CI workflows in this repository.

---

## 1. Verified and implemented

- **Policy-as-code CI gate & SARIF output (`anvil gate`)**: Strict Zod validation of `.anvil/policy.json`, baseline fingerprinting, PR-diff / changed-lines scoping, exit-code enforcement, and OASIS SARIF v2.1.0 export.
  - Evidence: [`tests/policy-enforcement.test.ts`](../tests/policy-enforcement.test.ts), [`tests/policy-engine-extra.test.ts`](../tests/policy-engine-extra.test.ts), [`tests/cli-gate.test.ts`](../tests/cli-gate.test.ts), [`tests/sarif-formatter.test.ts`](../tests/sarif-formatter.test.ts), [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)
- **Agents Cheat Benchmark & Verified Loop integrity checks (`anvil loop`, `anvil cheat-bench`)**: Deterministic git-diff & AST/pattern integrity checks (`172/172` benchmark cheats caught, `0/85` false positives on controls, `32` of `1,196` original + `38` of `1,196` polyglot historical OSS commits flagged for test-integrity signals).
  - Evidence: [`tests/cheat-bench.test.ts`](../tests/cheat-bench.test.ts), [`tests/verified-loop.test.ts`](../tests/verified-loop.test.ts), [`tests/honesty-index.test.ts`](../tests/honesty-index.test.ts)
- **Agent runtime hooks & Guard rules (`anvil hook`, `anvil install --hooks`)**: Pre-tool command/file rules across Claude Code, Cursor, Codex, and Gemini CLI, including hardening against quoted single-token bypasses, inline static env-var expansion, `bash -c`/`pwsh -c` nesting, base64-piped execution, PowerShell `-EncodedCommand` / `irm | iex` / `Remove-Item` / `gc .env`, plus prompt credential redaction.
  - Evidence: [`tests/security-audit-regression.test.ts`](../tests/security-audit-regression.test.ts), [`tests/hook-adapters.test.ts`](../tests/hook-adapters.test.ts), [`tests/guard-report.test.ts`](../tests/guard-report.test.ts), [`tests/guard-replay.test.ts`](../tests/guard-replay.test.ts)
- **Read-only MCP stdio server & permission policy (`anvil mcp`)**: Strict `"proposal-only"` default, allowlisted read-only tools when `"restricted"` is configured, workspace path/symlink/secret containment in `anvil_read_file`, and malformed JSON-RPC resilience.
  - Evidence: [`tests/mcp-protocol.integration.test.ts`](../tests/mcp-protocol.integration.test.ts), [`tests/mcp-workspace-path.test.ts`](../tests/mcp-workspace-path.test.ts), [`tests/permission-policy.test.ts`](../tests/permission-policy.test.ts), [`tests/workspace-browser.test.ts`](../tests/workspace-browser.test.ts), [`tests/workspace-tool-broker.test.ts`](../tests/workspace-tool-broker.test.ts), [`tests/security-audit-regression.test.ts`](../tests/security-audit-regression.test.ts)
- **Loopback dashboard origin & Host validation (`anvil dashboard`)**: Strict loopback Host header check (`421`) preventing DNS rebinding, POST Origin/Content-Type verification (`403`/`415`), and bounded body parsing (`413`).
  - Evidence: [`tests/security-audit-regression.test.ts`](../tests/security-audit-regression.test.ts), [`tests/dashboard-server.test.ts`](../tests/dashboard-server.test.ts), [`tests/dashboard-http-helpers.test.ts`](../tests/dashboard-http-helpers.test.ts)
- **Safe harness config installation & restoration (`anvil install`, `anvil uninstall`)**: Preserves non-ANVIL entries, skips unparseable JSONC configs, restores prior user configs on uninstall, and verifies symlink containment on config snapshots.
  - Evidence: [`tests/harness-installer.test.ts`](../tests/harness-installer.test.ts), [`tests/agent-hooks.test.ts`](../tests/agent-hooks.test.ts), [`tests/agent-config-versioning.test.ts`](../tests/agent-config-versioning.test.ts)
- **Cross-platform CI, supply-chain pinning, & static analysis**: Automated matrix builds and test runs across Ubuntu, Windows, and macOS (Node 22 and 24), pinned workflow action SHAs, `npm audit`, CodeQL, and OpenSSF Scorecard.
  - Evidence: [`.github/workflows/ci.yml`](../.github/workflows/ci.yml), [`.github/workflows/codeql.yml`](../.github/workflows/codeql.yml), [`.github/workflows/scorecard.yml`](../.github/workflows/scorecard.yml), [`tests/readme-version-sync.test.ts`](../tests/readme-version-sync.test.ts)

---

## 2. Tested but not independently audited

- **Offline binary, archive, and supply-chain scanners (`anvil app`, `anvil binary`, `anvil supply-chain`)**: Bounded ZIP/ASAR/DEX/PE/ELF/Mach-O/WASM/HAR inspection including zip-bomb inflate limits and ASAR bounds/backslash checks verified by author tests, but parsers handle arbitrary untrusted binary formats without external fuzz-audit review.
  - Current coverage: [`tests/security-audit-regression.test.ts`](../tests/security-audit-regression.test.ts), [`tests/app-inspector.test.ts`](../tests/app-inspector.test.ts), [`tests/binary-intelligence.test.ts`](../tests/binary-intelligence.test.ts), [`tests/native-hardening.test.ts`](../tests/native-hardening.test.ts), [`tests/supply-chain-scanner.test.ts`](../tests/supply-chain-scanner.test.ts)
- **Containerized patch verification (`--sandbox-image`)**: Tested with mocked runtimes on all OSes and rootless Docker integration on Linux CI (`ANVIL_DOCKER_IMAGE`), but relies on operator container/runtime configuration and has not undergone third-party security review.
  - Current coverage: [`tests/container-sandbox.test.ts`](../tests/container-sandbox.test.ts), [`tests/container-sandbox.integration.test.ts`](../tests/container-sandbox.integration.test.ts)
- **Self-audit threat model & batch-8 sibling hardening branches**: Threat analysis ([`docs/security/THREAT-MODEL.md`](security/THREAT-MODEL.md)), fail-closed hook crash tests (`fix/fail-closed`), docs CI checks (`chore/docs-check`), and Stryker mutation baselines (`chore/mutation-testing`) were produced internally by the project author/assistants and await external PR review/merge.

---

## 3. Not yet implemented

- **OS-level command sandboxing inside pre-tool hooks**: Guard inspects static command strings; dynamic external environment variables (`$EXTERNAL_VAR`), split-token obfuscation, or general-purpose inline scripts (`python -c`, `node -e`) are not intercepted by a kernel/OS syscall sandbox during IDE hook checks (documented in [`docs/security/THREAT-MODEL.md`](security/THREAT-MODEL.md#known-limitations-unfixable-without-full-runtime-sandboxing)).
- **Property/fuzz testing for binary & regex parsers**: No automated libFuzzer / fast-check property fuzzing yet for malformed ELF/PE/ZIP/ASAR inputs or custom Guard `.anvil/harness-hooks.json` regex backtracking (ReDoS).
- **Response-header checks on rendered dashboard pages**: Two headless browser tests open `anvil dashboard` ([`tests/e2e/dashboard.e2e.test.ts`](../tests/e2e/dashboard.e2e.test.ts)), and unit tests cover the HTTP status codes and route handlers. No test checks the CSP headers and XSS resistance of every rendered page yet.
- **Isolation of the tests that `prove` and `mutate` run**: They run in a temporary Git worktree as the same user, with the same environment variables and network. ANVIL does not start a container for them. Reports under `.anvil/` are plain files that the same user can change, so a required check has to run in CI, from a workflow that the pull request cannot edit.
- **Unprivileged Windows file-symlink CI enforcement**: Directory junctions work without elevated privileges on Windows, while Windows `file` symlinks skip gracefully (`trySymlink`) on standard runners without Developer Mode.

---

## 4. Requires external validation

The items below cannot be self-certified by the maintainer or automated local tests and remain **open** until completed by independent outsiders:

- **Independent third-party security audit**: Full external code and threat-model audit of the Guard hook adapters, MCP stdio server & permission broker, dashboard HTTP server, installer transaction logic, and binary/archive parsers.
- **External developer beta testing**: At least several outside developers executing the 30-minute walkthrough ([`docs/BETA-TESTING.md`](BETA-TESTING.md)) on unfamiliar real-world repositories (macOS, Linux, Windows) and reporting results via [Beta Report](../.github/ISSUE_TEMPLATE/beta-report.yml).
- **Second independent maintainer**: At least one additional maintainer with independent code-review, incident-response, and release-signing access (`release.yml`) so operational trust is not single-person bound.
