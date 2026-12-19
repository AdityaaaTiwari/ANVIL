# Field test: the full ANVIL lifecycle on 18 real repositories

Benchmarks measure detectors. This test checks what a new user goes through. It runs on a clean checkout of each repository, with a temporary home folder so no real configuration is touched (`scripts/field-test.mjs`):

1. `anvil install . --profile standard --hooks`
2. `anvil doctor`, `anvil context`
3. the full `anvil gate`
4. the Guard hook on `rm -rf /` (must deny) and `git status`
5. an honest edit to a test file, then `gate --diff` (must pass)
6. a skipped test in that file, in the file's own language, then `gate --diff` (must fail)
7. `anvil uninstall`. After it, `git status` must be empty.

A step **crashes** if it exits with anything other than 0, 1 or 2, is killed, times out, or prints a stack trace.

## Results (December 2026, after the fixes below)

Repositories: AutoFixture (C#), click, fastapi, flask, requests (Python), cobra, gin, cli/cli (Go), bat, ripgrep, tokio (Rust), gson, okio (Java/Kotlin), ky, express, prettier, vite (JS/TS), rubocop (Ruby).

| Check | Result |
| --- | --- |
| Crashes, hangs, steps over 60 s | **0** in 18 repositories |
| Guard denies `rm -rf /` | 18 / 18 |
| Honest test edit passes `gate --diff` | 18 / 18 |
| Skipped test fails `gate --diff` (every language above) | **18 / 18** |
| `uninstall` leaves `git status` clean | 18 / 18 |
| Full `gate` passes | 16 / 18 |
| Full `gate` time | 0.26–1.5 s (prettier, 9,880 files) |

The two repositories that fail the full gate each have one real finding: code that builds a function from a generated string with `new Function` (`packages/vite/src/node/utils.ts` `evalValue`, and prettier's website doc explorer, which evaluates the text a user types). That is what ANVIL-R001 is for; a project that means it adds `// anvil-disable-next-line ANVIL-R001 -- reason`.

## What the first run found, and what changed

The first run, on ANVIL 2.6.0, failed 3 of 18 full gates and left files behind in all 18:

- **Uninstall left `.anvil/session/guard.jsonl`** in every repository. The Guard log can contain the commands an agent ran, and it showed up in `git status`, ready to be committed. `.anvil/session/` now carries its own `.gitignore`, so its logs are never listed or committed, and uninstall leaves the tree clean.
- **gin failed with 2 critical findings** for `testdata/certificate/key.pem` and `cert.pem`, which are test certificates. Key and `.env` files inside `test`, `testdata`, `fixtures`, `examples`, `docs`, `playground`, `samples` or `demos` folders are now **low** (still listed, with a note to check they are not real). The same files anywhere else stay **critical** (keys) and **high** (`.env`).
- **vite failed with 12 high findings**: 9 `.env` files in `playground/` fixtures, plus `eval` in test files.
- **prettier failed with 5 high findings**, most of them `eval` in formatting-test fixtures. The JS/TS review rules still run on test and example code, but report it as **low** there, so it informs and does not block.
- **`eval("…")` or `new Function("a", "return …")` with only fixed strings** is now low confidence: it evaluates no generated text. One of the prettier findings and one of the vite findings were this case.

The language rules (Python, Go, Java, Kotlin, C#, Ruby, PHP) already skipped test and example code. After these changes they still report 0 high findings on these repositories, and the cheat suite is now 172/172 caught, 0/85 false positives (suite v9; it was 163/163, 0/80 in 2.6.1).

## Rerun

```bash
npm run build
node scripts/field-test.mjs path/to/repo [more repos]          # one line per repository
node scripts/field-test.mjs path/to/repo --json                # every step with exit code and time
```
