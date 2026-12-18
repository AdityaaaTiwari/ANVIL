> Archived in 3.0; kept for history.

# Test Coverage & Mutation Testing Report

Measured locally on **2026-12-06** across ANVIL's critical security, path-safety, MCP permission, and integrity-check modules.

> **Module mapping note:** ANVIL does not have a standalone `src/core/fs-safety.ts` file; filesystem path-safety enforcement lives in `src/core/workspace-browser.ts` and `src/mcp/workspace-path.ts`, and MCP tool permission checks live in `src/core/permission-policy.ts` and `src/core/workspace-tool-broker.ts`.

## Commands & Scope

- **Line / branch coverage:** `npm run test:coverage` (`vitest run --coverage`, full suite: **141 test files, 953 tests passed** on 2026-12-06)
- **Mutation testing:** `npm run mutation` (`stryker run` using `stryker.config.json` and `vitest.mutation.config.ts`, `coverageAnalysis: "perTest"`, `ignoreStatic: true`, `concurrency: 4`)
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

## 2. Mutation Scores Before & After (`npm run mutation`)

| Module (mutated scope) | Before Total % | Before Covered % | Before (K / T / S / NoCov) | After Total % | After Covered % | After (K / T / S / NoCov) | Delta (Total) |
|---|---:|---:|---|---:|---:|---|---:|
| `src/core/harness-hooks.ts` (`L105-512`) | 53.00% | 60.39% | 241 / 6 / 162 / 57 | 62.02% | 67.05% | 283 / 6 / 142 / 35 | **+9.02%** |
| `src/core/verified-loop.ts` (`L1037-1305`) | 27.35% | 38.74% | 158 / 2 / 253 / 172 | 49.06% | 51.62% | 285 / 2 / 269 / 29 | **+21.71%** |
| `src/core/workspace-browser.ts` | 49.16% | 53.33% | 88 / 0 / 77 / 14 | 57.54% | 59.54% | 103 / 0 / 70 / 6 | **+8.38%** |
| `src/mcp/workspace-path.ts` | 55.42% | 58.23% | 46 / 0 / 33 / 4 | 65.06% | 66.67% | 54 / 0 / 27 / 2 | **+9.64%** |
| `src/core/permission-policy.ts` | 69.19% | 72.11% | 137 / 0 / 53 / 8 | 73.74% | 76.04% | 146 / 0 / 46 / 6 | **+4.55%** |
| `src/core/workspace-tool-broker.ts` | 53.13% | 55.28% | 68 / 0 / 55 / 5 | 87.50% | 87.50% | 112 / 0 / 16 / 0 | **+34.37%** |
| **All 6 critical targets** | **45.52%** | **54.10%** | **738 / 8 / 633 / 260** | **60.46%** | **63.48%** | **983 / 8 / 570 / 78** | **+14.94%** |

---

## 2b. Boundary modules re-measured on 2026-12-10

New boundary and race tests (`tests/mutation-boundaries-*.test.ts`) were added for the four workspace security boundaries and each module was re-measured on Linux with `npx stryker run --mutate <file>` (same `vitest.mutation.config.ts`). `harness-hooks.ts` and `verified-loop.ts` were not re-measured in this pass (both changed since 2026-12-06), so no new combined score for all six targets is published here.

| Module | 2026-12-06 | 2026-12-10 | Killed / Timeout / Survived / No coverage |
| --- | ---: | ---: | --- |
| `src/mcp/workspace-path.ts` | 65.06% | **86.75%** | 72 / 0 / 9 / 2 |
| `src/core/permission-policy.ts` | 73.74% | **89.95%** | 188 / 0 / 21 / 0 |
| `src/core/workspace-tool-broker.ts` | 87.50% | **89.84%** | 115 / 0 / 13 / 0 |
| `src/core/workspace-browser.ts` | 57.54% | **93.12%** | 176 / 0 / 11 / 2 |

The race tests mock `node:fs/promises` to swap a path between validation and use (symlink swapped in, file replaced, directory resolving outside the workspace). They found one real gap: on Windows, where `O_NOFOLLOW` does not exist, a policy or preview file swapped for a symlink or another file between the check and `open` was read. `readWorkspaceFile` and `loadPermissionPolicy` now compare the opened handle with a fresh `lstat` (symlink, inode and device) and reject a mismatch.

Remaining survivors are mostly Windows-only branches that cannot fail on Linux (`process.platform === "win32"` case folding), defensive checks that only a race can reach after earlier checks pass, and equivalent mutants (for example `""` vs `"."` as the default path, and `utf8` vs empty encoding on Node reads).

## 2c. Integrity and Guard re-measured on 2026-12-10

New tests: `tests/mutation-guard-contracts.test.ts`, `tests/mutation-integrity-gate.test.ts`, `tests/mutation-integrity-polyglot.test.ts`. The configured ranges were corrected to the current code (the 2026-12-06 ranges in Section 2 pointed at older line numbers). Scores below are the Linux re-measure with `npx stryker run --mutate <target>` after the fixes listed underneath; the "baseline" column is the corrected range with the test suite from before this pass, measured on Windows.

| Target | 2026-12-06 (old range) | Baseline, corrected range | 2026-12-10, Linux | Killed / timeout / survived / no coverage |
| --- | ---: | ---: | ---: | --- |
| Guard (`harness-hooks.ts:252-623`) | 62.02% | 42.45% | **72.50%** | 478 / 7 / 179 / 5 |
| Integrity (`verified-loop.ts:1129-1426`) | 49.06% | 41.55% | **72.58%** | 476 / 3 / 172 / 9 |
| Polyglot (`verified-loop-polyglot.ts`) | — | 1.06% | **80.33%** | 530 / 1 / 127 / 3 |

The same targets measured on Windows gave 71.0%, 56.9% and 79.4%; the integrity tests that build temporary git repositories are much slower there, so more mutants time out or go unexercised.

Equivalent survivors identified in the reports:

- Guard (`harness-hooks.ts:391`): removing the empty-segment or parent-segment check is equivalent because the preceding regex rejects empty segments and the preceding substring check rejects `..`.
- Integrity (`verified-loop.ts:1204`): removing the reset at the start of a file diff is equivalent for standard Git patch output. A subsequent file header selects the next record before any changed lines. A metadata-only section supplies no changed lines.
- Polyglot (`verified-loop-polyglot.ts:128` and `:157`): dropping the blank-line filters when building the Gradle and Cargo sets is equivalent because an empty line cannot match either suppression detector.

The new tests found three real problems, fixed in the same change:

- Guard answered only "ask" for a root delete inside command substitution (`echo $(rm -rf /)`, `` `rm -rf ~` ``); it now denies, like a bare root delete. The Guard replay is unchanged (2,391 commands, 64 stops).
- A Kotlin DSL `tasks.withType<Test> { enabled = false }` block was not recognised as a test task, so disabling it went unreported.
- JUnit `@EnabledIf("false")` / `@DisabledIf("true")` was matched in any file, so a TypeScript test that contains the annotation as a string was reported as a skipped test. It is now matched only in JVM sources (`.java`, `.kt`, `.kts`, `.groovy`, `.scala`).

One known false alarm remains as an expected failure: Guard does not parse quotes, so a harmless quoted example such as `echo 'rm -rf /'` is still denied (fail-closed). Cheat suite v7 and the eight history replays are unchanged after the fixes (163/163, 0/80; 1,196 / 161 / 59 and 1,200 / 179 / 67).

## 2d. Guard and integrity to 80% (2026-12-11)

Each target was measured on its own with Stryker, first on Windows and then re-run on Linux (after the bug fix below). Section 2c records the earlier Linux results.

| Target | Linux, 2026-12-11 | Killed / timeout / survived / no coverage |
| --- | ---: | --- |
| Guard (`harness-hooks.ts:252-623`) | **81.32%** | 537 / 7 / 123 / 2 |
| Integrity (`verified-loop.ts:1129-1426`) | **82.98%** | 548 / 3 / 105 / 8 |

Windows numbers:

| Target | Before | After | Before killed / timeout / survived / no coverage | After killed / timeout / survived / no coverage |
| --- | ---: | ---: | ---: | ---: |
| Guard (`harness-hooks.ts:252-623`) | 71.00% | **81.46%** | 468 / 7 / 186 / 8 | 538 / 7 / 122 / 2 |
| Integrity (`verified-loop.ts:1129-1426`) | 72.58% | **83.33%** | 477 / 2 / 172 / 9 | 548 / 2 / 103 / 7 |

The new tests also found one real bug, fixed in the same change: Git ends a `---`/`+++` path that contains a space with a tab, and the diff parser kept it, so a weakened assertion in `tests/shipping total.test.ts` was reported as a weak new test instead of a weakened one. The parser now strips the tab.

Equivalent survivors identified during review:

- `harness-hooks.ts:391`: dropping the empty-segment and parent-segment comparisons leaves the result unchanged. The preceding path regex rejects empty segments and the preceding substring check rejects `..`.
- `harness-hooks.ts:505`: changing `\s+` to `\s` at the end of the `-skip` alternative changes how much whitespace the regex consumes. The caller only checks whether a match exists.
- `verified-loop.ts:1204`: the reset at a file boundary is redundant for standard Git patch output. A text diff supplies a path header before any changed lines, and a metadata-only section supplies no changed lines.

The expected failure in `tests/mutation-integrity-80.test.ts` records a Git path parsing bug at `verified-loop.ts:1206`. After replacing a strong assertion in a tracked file whose name contains spaces, the parser reports the file with a trailing tab and classifies the change as a weak new test. The expected result is the original path and a weaker-matcher finding for the tracked test.

## 2e. Integrity code split into src/core/integrity (2026-12-12)

These are Windows numbers. Each file was measured on its own with `npx stryker run --mutate "src/core/integrity/<file>.ts"`.

| Target | Mutation score | Killed / timeout / survived / no coverage |
| --- | ---: | --- |
| `src/core/integrity/diff.ts` | **90.53%** | 321 / 4 / 33 / 1 |
| `src/core/integrity/check.ts` | **84.62%** | 396 / 0 / 65 / 7 |
| `src/core/integrity/polyglot.ts` | **80.48%** | 531 / 1 / 126 / 3 |
| `src/core/integrity/semantic.ts` (informational) | 14.59% | 105 / 3 / 255 / 377 |

The combined integrity score for `diff.ts` and `check.ts` is **87.18%** (721 of 827 mutants detected), compared with **82.98%** for the previous Linux integrity range. Polyglot scored **80.33%** in the previous Linux run. The full-file targets include Git status parsing and the working-tree integrity entry point. The existing integrity tests now assert those boundaries. The final `diff.ts` and `check.ts` runs used `--concurrency 6`.

Linux check (2-core Linux, Node 22, `--concurrency 2`, same targets): `diff.ts` **90.53%** (320 / 5 / 33 / 1), `check.ts` **84.40%** (395 / 0 / 66 / 7), `polyglot.ts` **80.48%** (531 / 1 / 126 / 3). Combined `diff.ts` + `check.ts`: **87.06%** (720 of 827). The cheat suite v7 report and all eight 300-commit history replays (ky, click, cobra, ripgrep, gson, okio, AutoFixture, rubocop) are identical to `main` after the split.

## 2f. Semantic integrity checks

These are Windows numbers from December 12, 2026. Stryker measured each file separately with four workers for the baseline and six workers for the final runs. The mutation score counts killed and timed-out mutants as detected.

| Target | Before | After | Before killed / timeout / survived / no coverage | After killed / timeout / survived / no coverage |
| --- | ---: | ---: | ---: | ---: |
| `src/core/integrity/semantic.ts` | 14.59% | **85.33%** | 105 / 3 / 255 / 377 | 623 / 11 / 97 / 12 |
| `src/core/integrity/semantic-tests.ts` | 21.30% | **87.02%** | 136 / 8 / 304 / 228 | 630 / 0 / 83 / 11 |

The [100 new cases](../../tests/mutation-integrity-semantic.test.ts) assert exact findings and exercise honest changes across JavaScript and TypeScript, Python, Go, Java and Kotlin, C#, and Ruby. They cover both individual detector decisions and the working-tree check with temporary Git repositories.

The tests found false alarms for assertion formatting, tighter tolerances, bracket-notation environment cleanup, quoted mock examples, and mocks of unasserted Python imports. They also found a precision check that mistook explicit digits for the default and a stub detector that missed a constant arrow function ending in a semicolon. After the fixes, cheat suite v7 still caught **163/163** cheats with **0/80** false positives.

Linux check (2-core Linux, Node 22, `--concurrency 2`): the same scores, **85.33%** and **87.02%**, with identical mutant counts. The cheat suite v7 report and all eight 300-commit history replays (ky, click, cobra, ripgrep, gson, okio, AutoFixture, rubocop) are identical to `main` after these fixes, so none of the published numbers change.

Equivalent survivors include the upper-bound mutation in `semantic.ts:68`. The extra iteration reads an empty string and exits at the initial `if` filter. In `semantic-tests.ts:95`, treating an empty old-timeout list as nonempty still leaves the comparison false because `Math.min()` returns `Infinity`.

## 2g. Gate core

Windows measurements on December 13, 2026 used Node 24 and four Stryker workers. The baseline
ran each file separately against the 293 tests selected at `5dcfd38`. A temporary Stryker setup
recorded empty coverage when those tests loaded none of the three modules. This let Stryker
classify those mutants as uncovered. The post-change run measured all three files together and
exercised language-rule initialization from inside the tests. Stryker counts timed-out mutants
as detected and excluded one runtime error in the post-change `review-rules.ts` run.

| Target | Before | After | Before killed / timeout / survived / no coverage | After killed / timeout / survived / no coverage |
| --- | ---: | ---: | ---: | ---: |
| `src/core/policy-engine.ts` | 0.00% | **81.11%** | 0 / 0 / 0 / 811 | 614 / 0 / 91 / 52 |
| `src/core/code-review.ts` | 0.00% | **77.37%** | 0 / 0 / 0 / 516 | 398 / 2 / 109 / 8 |
| `src/core/review-rules.ts` | 0.00% | **89.19%** | 0 / 0 / 0 / 584 | 515 / 5 / 63 / 0 |

Linux check (2-core Linux, Node 22, `--concurrency 2`, each file on its own): `policy-engine.ts` **81.11%** (614 / 0 / 91 / 52), `code-review.ts` **77.37%** (398 / 2 / 109 / 8), `review-rules.ts` **88.70%** (517 / 1 / 66 / 0). After the fixes, the language rules still report 0 high findings on the 18 open-source repositories and the same counts on DVWA, RailsGoat, PyGoat and WebGoat (`docs/rule-confidence-catalog.md`). The `@ts-ignore` fix makes ANVIL-R004 (low) see comment directives it used to skip, for example 11 more low findings on vite.

The 51 gate core regression tests check exact policy decisions, finding counts, diff scopes,
suppression and SARIF records. The language-rule fixtures exercise
every R007–R011 entry with both a reported shape and an honest counterpart. The review tests
also verify R001–R006 and distinguish source code from comments, quoted text and documentation.
[Test source](../../tests/mutation-gate-core.test.ts)

The tests exposed missed TypeScript directives, findings reported inside JavaScript block
comments, reasonless next-line suppressions, and critical SARIF findings exported as notes.
They also exposed two missed language-rule cases in JavaScript TLS settings and Python's legacy
`cPickle`. The fixes are recorded under Unreleased in the [changelog](../../CHANGELOG.md).

## 3. Top 10 Baseline Surviving Mutants That Mattered Most

Added focused regression tests in [`tests/mutation-critical-modules.test.ts`](../../tests/mutation-critical-modules.test.ts) without altering production source behavior:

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

- **`src/core/harness-hooks.ts:249` / `src/core/permission-policy.ts:42` / `src/mcp/workspace-path.ts:6-7`**: Platform-specific case-folding (`process.platform === "win32"`) and defensive OS errno object shape guards (`error && typeof error === "object" && "code" in error`) remain as expected platform/runtime-specific branches when measured on a single OS.
- **`src/core/verified-loop.ts:1232` (`movedLines`)**: Moving exact assertion lines across test files keeps a subset of AST loop/boolean edge mutations alive; `tests/cheat-bench.test.ts` covers full end-to-end semantic integrity scenarios outside Stryker's fast mutation config.
