# Test Coverage & Mutation Testing Report

Line and branch coverage below was measured locally on **2026-12-06**. Per-file mutation scores were remeasured with the task AH boundary tests on **2026-12-10**.

> **Module mapping note:** ANVIL does not have a standalone `src/core/fs-safety.ts` file; filesystem path-safety enforcement lives in `src/core/workspace-browser.ts` and `src/mcp/workspace-path.ts`, and MCP tool permission checks live in `src/core/permission-policy.ts` and `src/core/workspace-tool-broker.ts`.

## Commands & Scope

- **Line / branch coverage:** `npm run test:coverage` (`vitest run --coverage`, full suite: **141 test files, 953 tests passed** on 2026-12-06)
- **Mutation testing:** four changed modules run separately with `npx stryker run --mutate <file>`; Stryker uses `vitest.mutation.config.ts`, `coverageAnalysis: "perTest"`, `ignoreStatic: true`, and `concurrency: 4`.
  - To keep local and weekly CI mutation runs bounded (under 15 minutes), `vitest.mutation.config.ts` excludes the multi-minute git-replay suites (`tests/cheat-bench.test.ts`, `tests/honesty-index.test.ts`, and Docker-gated `tests/container-sandbox.integration.test.ts`) and targets the critical guard (`src/core/harness-hooks.ts:105-512`), integrity (`src/core/verified-loop.ts:1037-1305`), path-safety, and MCP permission modules. Full coverage metrics in Section 1 include the entire 141-file suite.

---

## 1. Line & Branch Coverage (`vitest --coverage`)

| Module | Role | % Stmts | % Branch | % Funcs | % Lines |
|---|---|---:|---:|---:|---:|
| `src/core/harness-hooks.ts` | Guard rules, command splitting, tool-use path checks | 80.89% | 74.76% | 83.33% | 85.13% |
| `src/core/verified-loop.ts` | Verification loop & `checkIntegrity` anti-cheat checks | 92.84% | 88.34% | 87.42% | 95.46% |
| `src/core/workspace-browser.ts` | Workspace file preview & path/symlink safety | 91.02% | 88.70% | 100.00% | 96.87% |
| `src/mcp/workspace-path.ts` | MCP workspace root resolution & traversal guard | 93.33% | 88.00% | 83.33% | 96.00% |
| `src/core/permission-policy.ts` | `.anvil/permissions.json` schema & symlink/size loading | 94.82% | 95.58% | 100.00% | 94.33% |
| `src/core/workspace-tool-broker.ts` | Allowlisted MCP tool execution, policy mode & audit | 100.00% | 100.00% | 100.00% | 100.00% |
| **Repository total (`All files`)** | Full codebase across 141 test files | **85.38%** | **74.53%** | **87.68%** | **88.76%** |

---

## 2. Mutation Scores Before & After (individual modules)

| Module (mutated scope) | Before Total % | Before Covered % | Before (K / T / S / NoCov) | After Total % | After Covered % | After (K / T / S / NoCov) | Delta (Total) |
|---|---:|---:|---|---:|---:|---|---:|
| `src/core/harness-hooks.ts` (`L105-512`) | 62.02% | 67.05% | 283 / 6 / 142 / 35 | 62.02% | 67.05% | 283 / 6 / 142 / 35 | **+0.00%** |
| `src/core/verified-loop.ts` (`L1037-1305`) | 49.06% | 51.62% | 285 / 2 / 269 / 29 | 49.06% | 51.62% | 285 / 2 / 269 / 29 | **+0.00%** |
| `src/core/workspace-browser.ts` | 57.54% | 59.54% | 103 / 0 / 70 / 6 | 80.45% | 82.76% | 144 / 0 / 30 / 5 | **+22.91%** |
| `src/mcp/workspace-path.ts` | 65.06% | 66.67% | 54 / 0 / 27 / 2 | 67.47% | 69.14% | 56 / 0 / 25 / 2 | **+2.41%** |
| `src/core/permission-policy.ts` | 73.74% | 76.04% | 146 / 0 / 46 / 6 | 79.80% | 82.29% | 158 / 0 / 34 / 6 | **+6.06%** |
| `src/core/workspace-tool-broker.ts` | 87.50% | 87.50% | 112 / 0 / 16 / 0 | 89.84% | 89.84% | 115 / 0 / 13 / 0 | **+2.34%** |
| **All 6 critical targets** | **60.46%** | **63.48%** | **983 / 8 / 570 / 78** | **64.00%** | **67.16%** | **1041 / 8 / 513 / 77** | **+3.54%** |

---

## 3. Top 10 Baseline Surviving Mutants That Mattered Most

Added focused regression tests in [`tests/mutation-critical-modules.test.ts`](../tests/mutation-critical-modules.test.ts) without altering production source behavior:

1. **`src/core/workspace-tool-broker.ts:52` (`LogicalOperator`)** — `policy.mode !== "restricted" || !policy.allowedTools.includes(tool.name)` mutated to `&&` `[Survived -> Killed]`: previously allowed a `proposal-only` policy whose `allowedTools` listed `"list-files"` to execute the tool. Killed by testing `proposal-only` with `"list-files"` in `allowedTools`.
2. **`src/core/workspace-tool-broker.ts:55` (`BooleanLiteral`)** — Audit log `allowed: false` mutated to `allowed: true` on denied tool invocations `[Survived -> Killed]`: masked policy denials in audit logs. Killed by asserting `outcome: "denied", allowed: false`.
3. **`src/core/workspace-browser.ts:87` & `L90` (`BlockStatement` / `ConditionalExpression`)** — Intermediate path segment symlink traversal loop replaced with `{}` / `if (false)` `[Survived -> Killed]`: previously unchecked by unit tests if symlinked directory pointed outside the project. Killed via directory symlink/junction traversal test.
4. **`src/mcp/workspace-path.ts:25` & `L28` (`BlockStatement` / `ConditionalExpression`)** — Segment-by-segment `lstat` symlink check inside `createWorkspaceResolver` emptied to `{}` `[Survived -> Killed]`: killed via symlinked intermediate directory test on MCP workspace resolution.
5. **`src/mcp/workspace-path.ts:37` (`ConditionalExpression`)** — `if (!info.isDirectory()) throw ...` mutated to `if (false)` `[Survived -> Killed]`: regular files could be accepted as workspace roots. Killed by passing a file path to `createWorkspaceResolver`.
6. **`src/core/permission-policy.ts:81` (`EqualityOperator`)** — `info.size > 16 * 1024` mutated to `>= 16 * 1024` `[Survived -> Killed]` (plus `L29` `allowedTools.length > 32`): killed with exact boundary fixtures (`16 KiB` vs `16 KiB + 1`, `32` vs `33` tools).
7. **`src/core/permission-policy.ts:53` (`BlockStatement` / `ConditionalExpression`)** — `.anvil` symlinked directory check emptied `[NoCoverage -> Killed]`: killed with symlinked `.anvil/` fixture.
8. **`src/core/harness-hooks.ts:398` & `L468` (`ConditionalExpression` / `LogicalOperator`)** — Absolute/tilde/dollar path guard in `isAllowedBuildTarget` and `notebook_path` handling in `evaluateToolUse` `[NoCoverage/Survived -> Killed]`: killed by testing quoted/newline `rm -rf` targets and `NotebookEdit` `notebook_path`.
9. **`src/core/verified-loop.ts:1299` (`BlockStatement`) & `L1186` (`BooleanLiteral`)** — `checkFiles` hash verification loop and `TEST_FILE.test(from) && !TEST_FILE.test(file)` test-move check `[NoCoverage/Survived -> Killed]`: killed by modifying a tracked check file and `git mv`-ing a test file into `src/`.
10. **`src/core/workspace-browser.ts:171` & `L173` (`EqualityOperator` / `ConditionalExpression`)** — `MAX_PREVIEW_BYTES` (`128 KiB`) exact boundary and NUL-byte binary check (`content.includes("\u0000")`) `[Survived -> Killed]`: killed with exact `128 KiB` vs `128 KiB + 1` and embedded NUL-byte tests.

### Notable Remaining Survivors

- **`src/core/harness-hooks.ts:249` / `src/core/permission-policy.ts:42` / `src/mcp/workspace-path.ts:6-7`**: Platform-specific case-folding (`process.platform === "win32"`) and defensive OS errno object shape guards (`error && typeof error === "object" && "code" in error`) remain as expected platform/runtime-specific branches when measured on a single OS. The workspace resolver's lowercasing and containment mutants are equivalent for canonical paths after `realpath` and prior traversal/symlink checks. The loader's post-open file-type and containment checks duplicate earlier checks absent a filesystem race; Windows has no `O_NOFOLLOW` flag.
- **Known expected failures:** `tests/mutation-boundaries-permission-policy.test.ts` documents that an overridden array `.some` can bypass tool ID validation for direct JavaScript callers (`src/core/permission-policy.ts:30`). `tests/mutation-boundaries-symlink-race.test.ts` documents the final-component symlink race in workspace preview (`src/core/workspace-browser.ts:167`); it skips on Windows when symlink creation is not permitted.
- **`src/core/verified-loop.ts:1232` (`movedLines`)**: Moving exact assertion lines across test files keeps a subset of AST loop/boolean edge mutations alive; `tests/cheat-bench.test.ts` covers full end-to-end semantic integrity scenarios outside Stryker's fast mutation config.
