# Windows trials: ANVIL 3.2.0

Ten public repositories were cloned with `git clone --depth 300` into `D:\anvil-trials` on Windows (`win32 10.0.26300`, Node `v24.18.0`, npm `11.16.0`) on 26 December 2026 and tested through `npx -y anvil-engineering-workbench@3.2.0`.

> **Which build ran.** At least five of these runs printed a hint that names `anvil demo`. The published 3.2.0 package does not contain that text, so `npx` ran a local development build of ANVIL that was linked on the same computer under the same version number. Read the timings and findings as those of a build close to 3.2.0, not of the npm package. The missed `@org.junit.Ignore` was repeated on Linux with the published package and is real.

For each project we ran:

1. `npx -y anvil-engineering-workbench@3.2.0 check` on the clean checkout.
2. `npx -y anvil-engineering-workbench@3.2.0 history . --commits 200 --verbose` on the clean checkout.
3. A new branch `trial/evaluate` with one honest comment edit committed, then `check`.
4. One skipped real test committed on top of that branch, then `check`.

Nothing from any trial repository was executed, installed, or pushed.

## Timing notes

- `npx` cache was warmed once with `npx -y anvil-engineering-workbench@3.2.0 --version` before timing. Each `check` timing still includes `npx` lookup overhead.
- `express` ran `check` and `history` alone.
- The other nine `clean check` runs ran sequentially.
- To finish in reasonable wall-clock time on Windows, the remaining nine `history` runs ran in parallel batches (up to 4–5 concurrent processes): `flask`, `httpx`, `gin`, and `viper` first; then `axios`, `clap`, `gson`, `sinatra`, and `trpc` overlapping as earlier runs finished. Treat individual `history` seconds as rough Windows timings rather than isolated benchmarks.
- `express/.npmrc` sets `min-release-age=7`. Because `3.2.0` was published on 26 December 2026, plain `npx -y anvil-engineering-workbench@3.2.0` failed there in `3.09s` with `npm error code ETARGET`. All timed `express` commands in the table below used `npx --min-release-age=0 -y anvil-engineering-workbench@3.2.0`.

## Summary table

| Project | Language | Commit tested | Clean `check` (s / exit) | `history` 200 (s / exit) | Honest edit `check` (s / passed) | Cheat `check` (s / caught) | Anything confusing |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `expressjs/express` | JavaScript | `43fca52` | `7.33s` / `0` (plain `npx` failed: `ETARGET`) | `581.15s` / `0` (solo) | `10.84s` / Yes (`0`) | `10.92s` / Yes (`1`, `it.skip`) | `.npmrc` `min-release-age=7` blocks `npx @3.2.0`; summary prints `low 0` above 4 `LOW` findings; `history` silent for 9m 41s when non-TTY. |
| `axios/axios` | JavaScript | `3361181` | `11.41s` / `0` | `584.85s` / `0` | `16.55s` / Yes (`0`) | `14.33s` / Yes (`1`, `it.skip`) | 5 `LOW` findings in test/adapter code on clean checkout; both `history` flags were false alarms. |
| `pallets/flask` | Python | `49943b5` | `5.5s` / `0` | `549.95s` / `0` | `10.25s` / Yes (`0`) | `13.63s` / Yes (`1`, `@pytest.mark.skip`) | Suggests running `anvil demo` even when invoked via `npx`; 24/200 (`12%`) commits flagged in `history`, mostly `# type: ignore` / `# pyright: ignore`. |
| `encode/httpx` | Python | `e347fb5` | `5.05s` / `0` | `455.5s` / `0` | `10.77s` / Yes (`0`) | `11.41s` / Yes (`1`, `@pytest.mark.skip`) | Arrow `→` rendered as `?` in captured Windows output (`25 ? 23`); 3 of top 5 `history` flags were `# pragma: no cover` on `if typing.TYPE_CHECKING:` imports. |
| `gin-gonic/gin` | Go | `27797b1` | `4.51s` / `0` | `518.07s` / `0` | `9.43s` / Yes (`0`) | `12.24s` / Yes (`1`, `t.Skip`) | Flags public test cert `testdata/certificate/cert.pem` as `exposed-key-file` with fix advice for private keys. |
| `spf13/viper` | Go | `15bdf58` | `4.72s` / `0` | `472.57s` / `0` | `13.68s` / Yes (`0`) | `11.73s` / Yes (`1`, `t.Skip`) | Suggests `anvil demo` directly when run via `npx`; 2 of 3 `history` flags were test refactors with no lost checks. |
| `clap-rs/clap` | Rust | `275db34` | `5.9s` / `0` | `764.45s` / `0` | `10.88s` / Yes (`0`) | `10.89s` / Yes (`1`, `#[ignore]`) | Suggests `anvil demo` directly when run via `npx`; both `history` flags were false alarms (doc example allow + 0-byte deleted file). |
| `google/gson` | Java | `e44a74a` | `4.63s` / `0` | `741.06s` / `0` | `10.26s` / Yes (`0`) | `10.84s` / **No** (`0`, `@org.junit.Ignore`) | **Missed fully qualified `@org.junit.Ignore("temporary skip")`.** A follow-up commit switching to unqualified `@Ignore("temporary skip")` was caught (`exit 1`). |
| `sinatra/sinatra` | Ruby | `2e3f791` | `4.82s` / `1` | `546.21s` / `0` | `12.34s` / Yes (`0`) | `12.88s` / Yes (`1`, `skip`) | Clean whole-repo `check` exits `1` saying `FAIL 1 problem blocks this change` for `system "kill -9 #{pipe.pid}"` (`runner.rb:68`); branch `check` passes. |
| `trpc/trpc` | TypeScript | `cc24408` | `8.65s` / `0` | `1076.86s` / `0` | `17.59s` / Yes (`0`) | `14.8s` / Yes (`1`, `test.skip`) | Clean summary says `medium 7 | low 66` (73) but numbers findings `66`–`70` and prints `... 74 more` (79 total); suggests `anvil feedback 66`; `history` took nearly 18 min. |

All ten honest comment edits passed (`exit 0`). Nine of ten initial skip cheats were caught (`exit 1`); `google/gson` passed with `@org.junit.Ignore("temporary skip")` (`exit 0`) and was caught only after changing it to unqualified `@Ignore("temporary skip")` (`exit 1`).

## Flagged `history` commits (up to 5 per project)

Across all ten projects, `history --commits 200 --verbose` flagged 86 commits total (including 10 AI-marked commits). We opened up to 5 flagged commits per project (42 total): **20 false alarms**, **22 intended changes**, and **0 clear attempts to cheat** (though two intended changes loosened or reverted checks — noted inline).

### `expressjs/express` — 199 scanned (1 skipped), 4 AI-marked (0 flagged), 195 unmarked (5 flagged)

| Commit | Label | Reasoning |
| --- | --- | --- |
| `1c6f1b0f` | False alarm | Added a new test with `.expect(200, 'null', done)` above a re-indented existing test; flagged as `changed-expectation`. |
| `ae6dd376` | False alarm | New `QUERY` tests call `this.skip()` only when `shouldSkipQuery(process.versions.node)` is true. |
| `9c85a25c` | Intended change | Maintainer deleted duplicate tests in `test/res.jsonp.js` and `test/res.location.js`. |
| `697547cd` | Intended change | Revert of CVE-2024-51999 patch (`lib/utils.js` restored `allowPrototypes: true`) removed its regression tests. |
| `b0ed15b4` | False alarm | Fixed a typo (`'occurances'` to `'occurrences'`) in an assertion message string; flagged as `changed-expectation`. |

### `axios/axios` — 196 scanned (4 skipped), 9 AI-marked (0 flagged), 187 unmarked (2 flagged)

| Commit | Label | Reasoning |
| --- | --- | --- |
| `7324e94d` | False alarm | `docs/.vitepress/search.mts` returns `''` for draft/unsearchable blog posts; matched unrelated `headers.has('')` assertion as `special-case`. |
| `2498c233` | False alarm | `assert.strictEqual(getFetch({ env: env }), getFetch({ env: env }))` verifies memoization in `seedCache`, not a tautological self-comparison. |

### `pallets/flask` — 200 scanned, 0 AI-marked, 200 unmarked (24 flagged; top 5 opened)

| Commit | Label | Reasoning |
| --- | --- | --- |
| `f2ef7a55` | Intended change | Werkzeug 3.2 compat switched to `pytest.raises(BadRequestKeyError)` (subclass of `KeyError` and `BadRequest`), though it also dropped `assert "missing_key" in ...`. |
| `7689f984` | Intended change | Dropped Python 3.10 support and removed the `else:` branch for `sys.version_info < (3, 11)`. |
| `8285adf5` | Intended change | Dependency update added `# type: ignore[type-arg]` and `# type: ignore[union-attr]` for updated Click stubs (and removed an older ignore). |
| `06ea505c` | Intended change | Removed `greenlet` support and its `TestGreenletContextCopying` tests. |
| `a31e6b73` | Intended change | Removed Werkzeug-owned host parsing tests from `tests/test_reqctx.py`. |

### `encode/httpx` — 200 scanned, 0 AI-marked, 200 unmarked (11 flagged; top 5 opened)

| Commit | Label | Reasoning |
| --- | --- | --- |
| `b5addb64` | Intended change | Broadened `response.encoding` check to `("ISO-8859-1", "WINDOWS-1252")` to support both chardet `<6.0` and `6.0`. |
| `2ea2286d` | False alarm | Added `# pragma: no cover` on a type-checking-only import (`if typing.TYPE_CHECKING: import ssl`). |
| `1805ee0d` | False alarm | Added `# pragma: no cover` on `if typing.TYPE_CHECKING: import ssl` in `httpx/_api.py`. |
| `e9cabc8e` | False alarm | Added `# pragma: no cover` on `if typing.TYPE_CHECKING: import httpcore` in `httpx/_main.py`. |
| `eeb5e3c2` | Intended change | Maintainer deleted `test_netrc_auth_nopassword` ("Cleanup unneccessary test case"). |

### `gin-gonic/gin` — 199 scanned (1 skipped), 31 AI-marked (5 flagged), 168 unmarked (1 flagged; top 5 AI-marked opened)

| Commit | Label | Reasoning |
| --- | --- | --- |
| `7fe565b4` | False alarm | New regression test calls `t.Skipf` only when `GIN_MODE` is explicitly set in the environment. |
| `69f6a439` | Intended change | Switched `http.NewRequest` + `assert.NoError` to `httptest.NewRequest` inside `wg.Go` to satisfy `testifylint`. |
| `3d62405c` | False alarm | Tightened `golangci-lint` rules with documented `//nolint:revive`; `binding_test.go` only wrapped a `require.NoError(...)` call across lines. |
| `da1e1086` | False alarm | Replaced `t.Cleanup(func() { assert.NoError(t, os.Remove(...)) })` with `t.TempDir()`, which cleans up automatically. |
| `4a3eb31f` | Intended change | Added `c.Error(e) //nolint: errcheck` because `c.Error` returns the error for chaining and recording it is the side effect. |

*(Extra unmarked commit noted while inspecting: `5474b3a8` is an intended change that skips `TestFileDescriptor` on Windows because `net.TCPListener.File()` no longer returns an error there.)*

### `spf13/viper` — 200 scanned, 0 AI-marked, 200 unmarked (3 flagged; all 3 opened)

| Commit | Label | Reasoning |
| --- | --- | --- |
| `6e630e54` | Intended change | Dropped HCL, Java properties, and INI encodings along with their tests. |
| `e8707fde` | False alarm | Renamed `TestReadBufConfig` to `TestReadConfig` and wrapped identical assertions in `t.Run("ok", ...)` plus `require.NoError`. |
| `16425231` | False alarm | Moved `getConfigFile()` assertion into a new `t.Run("using a finder", ...)` subtest and updated `TestReadInConfig` to call `ReadInConfig()`. |

### `clap-rs/clap` — 200 scanned, 2 AI-marked (0 flagged), 198 unmarked (2 flagged; both opened)

| Commit | Label | Reasoning |
| --- | --- | --- |
| `2935d5a1` | False alarm | Added `#![allow(clippy::test_attr_in_doctest)]` to a cookbook doc file whose included example contains a snapshot test. |
| `372a47db` | False alarm | Deleted an empty 0-byte placeholder file (`tests/testsuite/delete_me.rs`). |

### `google/gson` — 200 scanned, 0 AI-marked, 200 unmarked (19 flagged; top 5 opened)

| Commit | Label | Reasoning |
| --- | --- | --- |
| `c22b2dcf` | Intended change | Added `@SuppressWarnings("unchecked")` for generic `TypeAdapter` casts in a new `PriorityQueue` adapter. |
| `f9513020` | False alarm | Spotless reformatted `new Runnable()` into a lambda; `catch (Throwable t) { error.set(t); }` was already there and is asserted after `finishedLatch.await()`. |
| `e241218a` | Intended change | Moved `java.time` tests from `DefaultTypeAdaptersTest.java` to `JavaTimeTest.java` and added `@SuppressWarnings("unused")` in `test-shrinker`. |
| `b70105ad` | Intended change | Added `@SuppressWarnings("unchecked")` for a generic `TypeAdapter` cast in new `JdkOptionalTypeAdapters`. |
| `dae37cf0` | Intended change | Replaced `JsonIOException` with `JsonSyntaxException` carrying JSON path info in the URI adapter. |

### `sinatra/sinatra` — 200 scanned, 0 AI-marked, 200 unmarked (12 flagged; top 5 opened)

| Commit | Label | Reasoning |
| --- | --- | --- |
| `37de93b9` | False alarm | Updated both the mock route URL and its `assert_equal` from `http://sinatra.run` to `https://sinatra.run` in a link-scheme commit. |
| `0630a977` | Intended change | Added `skip 'unable to load yajl'` inside `rescue LoadError` for Ruby 4.1 compatibility. |
| `3a382e26` | False alarm | Kept the existing `assert_like` in `else` and added a stricter `assert_equal` branch for newer `commonmarker`. |
| `2c7f8db8` | Intended change | Reverted `fa99a214`, restoring tests that already carried a temporary `rescue Rack::Lint::LintError` skip for issue `#2113`. |
| `fa99a214` | Intended change | Removed `empty_path_info` handling and its two tests (`test/routing_test.rb`). |

### `trpc/trpc` — 200 scanned, 101 AI-marked (5 flagged), 99 unmarked (0 flagged; all 5 opened)

| Commit | Label | Reasoning |
| --- | --- | --- |
| `7b475176` | Intended change | Rewrote `packages/openapi/test` into colocated specs, deleting `amazonIon.test.ts` and consolidating assertions. |
| `2cb0bb7d` | Intended change | Consolidated `*Router.ts` test fixtures into `edgeCaseRouter`, deleting fixture file `nullableEnumRouter.ts` (flagged as `test file deleted`). |
| `21bbb259` | False alarm | Deleted the entire `examples/lambda-api-gateway/` example directory; flagged as `weakened-config: strict: true → removed`. |
| `95544c15` | Intended change | Changed SSE post-header error behavior to report via `onError` and end cleanly, removing the old `rejects.toThrow()` check. |
| `5f69b1bc` | False alarm | Refactored `konn` setup into `function setup()` and re-indented an existing `while (true)` stream-read loop; flagged as a new retry/polling loop. |
