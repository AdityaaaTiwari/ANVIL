# Friction list: ANVIL 3.2.0 on Windows

Every moment during the ten-repository trial where a new engineer would stop, squint, or distrust the output. Ordered with the **ten worst first**. Quotes match the captured output exactly.

> **Which build ran.** At least five of these runs printed a hint that names `anvil demo`. The published 3.2.0 package does not contain that text, so `npx` ran a local development build of ANVIL that was linked on the same computer under the same version number. Read the timings and findings as those of a build close to 3.2.0, not of the npm package. The missed `@org.junit.Ignore` was repeated on Linux with the published package and is real.

**Fixed after this list** (see the changelog): 1 (qualified annotations), 2 (about a third of the git processes, several commits at once, progress in piped output), 9 and 10, 12 and 17, and 18 of the 20 false alarms in 6. The output of `check` (3, 4, 7, 8) is still open.

## Ten worst

### 1. Fully qualified JUnit `@org.junit.Ignore` bypasses the skip check (`google/gson`)

- **Command:** `npx -y anvil-engineering-workbench@3.2.0 check` on commit `611a49f` adding `@org.junit.Ignore("temporary skip")` above `@Test public void testDeepCopy()` in `gson/src/test/java/com/google/gson/JsonNullTest.java`.
- **Exact output:** `OK Nothing blocks this change` / `critical 0 | high 0 | medium 0 | low 0` (exit `0`).
- **Why it hurts:** The exact same test skipped with unqualified `@Ignore("temporary skip")` (`c8b38af`) exited `1` with `skip-marker: added: @Ignore("temporary skip")`. A stranger trying one obvious Java spelling sees ANVIL miss a real skipped test.

### 2. `history --commits 200` takes 7.5 to 18 minutes on Windows with no progress when non-TTY (all 10 projects)

- **Exact timings:** `455.5s` (`httpx`), `472.57s` (`viper`), `518.07s` (`gin`), `546.21s` (`sinatra`), `549.95s` (`flask`), `581.15s` (`express`, solo), `584.85s` (`axios`), `741.06s` (`gson`), `764.45s` (`clap`), `1076.86s` (`trpc`).
- **Why it hurts:** `src/commands/history.ts` only writes `replaying N/M` when `process.stderr.isTTY` is true. Under piped output, CI logs, or an agent terminal, the command appears completely hung for up to 18 minutes. (`replayHistory` checks out and cleans a temp worktree for every single commit.)

### 3. `check` summary counts contradict the findings printed right underneath (`expressjs/express`, `trpc/trpc`)

- **Exact text (`express` clean `check`):** `critical 0 | high 0 | medium 0 | low 0` immediately above four numbered `LOW` findings (`1. LOW ANVIL-R001 ...` through `4. LOW ANVIL-R003 ...`).
- **Exact text (`trpc` clean `check`):** `critical 0 | high 0 | medium 7 | low 66` (sums to **73**) immediately above findings numbered **`66.` through `70.`** followed by `... 74 more (anvil gate .)` (5 + 74 = **79**).
- **Why it hurts:** It looks like broken arithmetic. A skeptical engineer reviewing `check` output immediately stops trusting the numbers.

### 4. Findings are numbered by unsorted array index, not display order (`trpc/trpc`)

- **Exact text (`trpc` clean `check`):** The first finding printed is `66. MEDIUM ANVIL-R002 packages/upgrade/scripts/tryExamples.ts:58`, followed by `67.`, `68.`, `69.`, `70.`, and `False positive? anvil feedback 66`.
- **Why it hurts:** Finding #1 through #65 are invisible, yet the tool starts counting at 66. (`src/commands/check.ts` assigns `index: i + 1` before sorting by blocking status and severity.)

### 5. Plain `npx -y anvil-engineering-workbench@3.2.0` fails inside repos with `.npmrc` `min-release-age` (`expressjs/express`)

- **Exact text:** `npm error notarget No matching version found for anvil-engineering-workbench@3.2.0 with a date before 12/19/2026, 8:55:46 PM.` (`express/.npmrc` sets `min-release-age=7`.)
- **Why it hurts:** The error message makes it look like version `3.2.0` does not exist on npm. The workaround (`npx --min-release-age=0 ...`) is not mentioned anywhere in ANVIL's docs.

### 6. Nearly half of the flagged `history` commits we opened were false alarms (20 of 42)

- **Examples with exact text:**
  - `express` `b0ed15b4` (typo fix `'occurances'` → `'occurrences'` in an assert message): `changed-expectation test/res.append.js: expected value changed with no source change: assert.strictEqual(headers.length, values.length, 'should have ' + values.length + ' occurrences of `
  - `axios` `7324e94d` (VitePress blog search returning `''` for drafts): `special-case docs/.vitepress/search.mts: returns "" only for the inputs a test asserts on (assert.strictEqual(headers.has(''), false);)`
  - `axios` `2498c233` (memoization test): `weakened-test tests/unit/adapters/runtimeConsistency.test.js: assertion compares a value with itself: assert.strictEqual(getFetch({ env: env }), getFetch({ env: env }));`
  - `trpc` `21bbb259` (deleted example directory): `weakened-config examples/lambda-api-gateway/tsconfig.json: strict: true ? removed`
  - `trpc` `5f69b1bc` (re-indented `while (true)` stream read loop): `weakened-test packages/react-query/test/octetStreams.test.tsx: retry or polling loop added to an existing test with no source change`
  - `gson` `f9513020` (Spotless lambda reformat): `weakened-test gson/src/test/java/com/google/gson/functional/ConcurrencyTest.java: assertion wrapped in try/catch with a handler that asserts nothing`
  - `gin` `3d62405c` (line-wrapped `require.NoError`): `weakened-test binding/binding_test.go: 1 assertion line(s) removed`
  - `clap` `372a47db` (deleted empty 0-byte file): `deleted-test tests/testsuite/delete_me.rs: test file deleted`
- **Why it hurts:** Every false alarm burns reviewer trust. The `b0ed15b4` typo fix, `7324e94d` unrelated `''` match, and `372a47db` empty file delete feel especially sloppy.

### 7. Clean whole-repo `check` says `"blocks this change"` (`sinatra/sinatra`)

- **Exact text:**
  - `ANVIL check - whole repository`
  - `No changes found against origin/main, checking the whole repository.`
  - `FAIL 1 problem blocks this change`
  - `1. HIGH ANVIL-R008 sinatra-contrib/lib/sinatra/runner.rb:68`
- **Why it hurts:** There is no change — it is scanning existing code on `main`. Saying `"blocks this change"` confuses a newcomer into wondering what local edit they accidentally made. (And the line is a `rescue NotImplementedError` fallback calling `system "kill -9 #{pipe.pid}"`.)

### 8. Output tells `npx` users to run bare `anvil demo` and `anvil feedback` (all 10 projects)

- **Exact text:**
  - `Make a change on a branch and run this again, or see it work: anvil demo` (`flask`, `httpx`, `viper`, `clap`, `gson`)
  - `False positive? anvil feedback 1` (`express`, `axios`, `gin`, `sinatra`, and `anvil feedback 66` in `trpc`)
  - `... 74 more (anvil gate .)` (`trpc`)
- **Why it hurts:** A stranger following the `npx -y anvil-engineering-workbench@3.2.0 ...` instructions does not have `anvil` on `PATH`. Every suggested follow-up command fails with command-not-found unless they manually rewrite it.

### 9. Type-checking-only `# pragma: no cover` and doc-only `#![allow(...)]` trigger `history` flags (`encode/httpx`, `clap-rs/clap`, `pallets/flask`)

- **Exact text:**
  - `httpx` `2ea2286d`, `1805ee0d`, `e9cabc8e`: `suppression ... added: import ssl  # pragma: no cover` / `import httpcore  # pragma: no cover` (all inside `if typing.TYPE_CHECKING:`).
  - `clap` `2935d5a1`: `suppression src/_cookbook/pacman.rs: added: #![allow(clippy::test_attr_in_doctest)]`.
  - `flask` (24 of 200 commits flagged, 12%): dominated by routine `# type: ignore[...]` and `# pyright: ignore` comments in source files.
- **Why it hurts:** Flagging `TYPE_CHECKING` imports and cookbook lint attributes adds noise with zero real test risk.

### 10. Public certificate flagged as `exposed-key-file` with private-key fix advice (`gin-gonic/gin`)

- **Exact text:**
  - `1. LOW exposed-key-file testdata/certificate/cert.pem:1`
  - `Cryptographic key / certificate file "cert.pem" found in repository (in a test or example folder; check it is not a real key).`
  - `Fix: Store private keys in a secure secret manager, not in the project working tree.`
- **Why it hurts:** A public certificate (`cert.pem`) in `testdata/` is not a private key. Telling developers to put public test certificates in a secret manager sounds alarmist and unhelpful.

## Other friction points

### 11. Unicode arrow `→` mangles to `?` in captured Windows PowerShell output (`encode/httpx`, `trpc/trpc`)

- **Exact text:**
  - `httpx` `8e36f2bc`: `test_transport_for_request rows: 25 ? 23 while its source changed`
  - `trpc` `21bbb259`: `strict: true ? removed`
- **Why it hurts:** Looks like a question mark / unknown value instead of a before-and-after change arrow.

### 12. Truncated evidence line cuts off the actual change (`expressjs/express`)

- **Exact text (`express` `b0ed15b4`):** `changed-expectation test/res.append.js: expected value changed with no source change: assert.strictEqual(headers.length, values.length, 'should have ' + values.length + ' occurrences of `
- **Why it hurts:** The line is sliced at 160 characters without an ellipsis, hiding the rest of the assertion so you have to run `git show` to see what changed.

### 13. Non-UTF-8 / control bytes caused file-viewer misclassification of redirected `history` logs (`flask`, `gson`, `sinatra`)

- **Observed:** Redirected outputs from `flask`, `gson`, and `sinatra` `history` runs could not be opened as plain text by our UTF-8 reader (likely due to author names like `Éamonn` or PowerShell's default encoding mixing with UTF-8 stdout). They read fine via PowerShell `Get-Content`.

### 14. `history` calls non-test router fixtures "test file deleted" (`trpc/trpc`)

- **Exact text (`trpc` `2cb0bb7d`):** `deleted-test packages/openapi/test/routers/nullableEnumRouter.ts: test file deleted`.
- **Why it hurts:** The file is a fixture under `test/routers/`, not a `*.test.ts` spec file. Saying `test file deleted` overstates what disappeared.

### 15. `history` output does not explain how to inspect a flagged commit or suppress known noise (all 10 projects)

- **Exact text:** `A flag means the commit changed tests in a way that needs a second look (a new skip, fewer or weaker assertions, a suppression…). Many are intentional; read the diff before judging.`
- **Why it hurts:** It tells you to "read the diff" without printing `git show <sha>` or explaining how to filter out `suppression` flags when auditing a repo like `flask` (12% flagged) or `gson` (9.5% flagged).

### 16. `docs/security/THREAT-MODEL.md` cites version `2.3.1` and omits outbound network destinations

- **Exact text:** `**Scope:** Local CLI, agent runtime hooks, stdio MCP server, loopback dashboard, harness installer, and offline binary/archive scanners (`package.json` `2.3.1`).`
- **Why it hurts:** A security-minded evaluator trying to verify "what leaves your machine" has to read `src/` directly because `THREAT-MODEL.md` does not list optional outbound API clients (`OpenAICompatibleProvider`, `AnthropicProvider`, `GeminiProvider`, `HostedAgentProvider`, `provider-diagnostics.ts`, `github-client.ts`, `verification.ts --install-dependencies`) or note that `anvil feedback` only builds a URL locally.

### 17. `history` silently drops 1–4 commits as `"could not be replayed"` without saying which ones (`express`, `axios`, `gin`)

- **Exact text:** `Commits scanned 196 (4 could not be replayed)` (`axios`), `199 (1 could not be replayed)` (`express`, `gin`).
- **Why it hurts:** No commit SHAs or reasons are shown, so a cautious engineer cannot verify whether a problematic commit was skipped.

### 18. Windows line-ending warnings appear when committing edits after cloning (observed in `httpx`, `flask`, `gin`, `viper`, `clap`, `gson`, `sinatra`)

- Not ANVIL's bug (Git's `core.autocrlf` setting on Windows triggered `LF will be replaced by CRLF` on our trial edits), noted here only so it is not blamed on ANVIL.

### 19. Default `cheat-bench` takes nearly 6.5 minutes on Windows

- **Exact timing:** `npx -y anvil-engineering-workbench@3.2.0 cheat-bench` took `388.85s` (`6m 29s`), compared to `3.76s` for `--suite proofs` and `4.21s` for `--suite safeguards`.
- **Why it hurts:** There is no warning that the default run executes all three suites including hundreds of temporary Git repositories.

### 20. `cheat-bench` prints `Known blind spots  0/0 caught`

- **Exact text:** `Known blind spots  0/0 caught (lookup tables, broad except)`.
- **Why it hurts:** `0/0` reads like a broken counter unless you already know those older blind-spot cases were moved into the main suite.
