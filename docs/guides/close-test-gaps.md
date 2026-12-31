# Close test gaps

Use `/close-gaps` in Claude Code or ask an agent to apply the `close-test-gaps` skill. The agent adds tests for observable behavior and checks that the tests catch the same deliberate bugs. It stops after at most three rounds. If the original code appears wrong, it stops and explains the problem.

## Try it by hand

Run this in a trusted Git project. ANVIL runs the project's test command and any setup in a temporary copy. A copy is not a sandbox.

```sh
anvil mutate --base main --test "npm test" --json
# Add a test, then check it against the real code.
npm test
anvil mutate --missed
anvil check
```

Suppose a test checks only that a discounted price is positive. It can pass even if the discount is missing. Check that a 10% discount makes a $100 order cost $90 and that an order without a coupon stays at $100.

Run the retry in the same folder. ANVIL reads `.anvil/mutate/last.json`, finds the nearest exact copy of each original line, and retries the saved changes. It reuses the base, test command and setup. Use `--test` or `--setup` to override a command. Use `--json` for structured results.

- Exit 0 means the tests caught all the bugs retried.
- Exit 1 means some bugs still got through.
- Exit 2 means there was no answer, for example because the record was missing or no matching line remained.

Keep the record private and out of Git. It contains source lines and commands, so never put credentials in them. ANVIL refuses a Git-tracked record. If it cannot save a result, it prints a note. An incomplete retry keeps the previous list.

## Limits

Renaming a file or changing even the spacing on a line can leave a bug out. ANVIL reports missing text separately. Identical lines can be ambiguous. A bug can also change no behavior a user would notice. Explain exclusions and report untested files separately. A successful retry covers only the selected bugs. Run a fresh mutation check to look for other gaps.

## What happened in eight public commits

On Windows with Node 24.18.0 and Python 3.14.6, we ran the skill at `e6e484fd` against eight commits in separate checkouts. We used the parent of each commit as the base. We saved a full run with `--max 40 --json` and kept it hidden while writing tests. We used only the shorter `--max 12` run to choose tests, retried with `--missed`, then repeated the full run. We kept the skill and the test command for each comparison fixed.

The first group contains the bugs selected for the short run. Only the misses in this group guided the work. The second group contains the rest of the full run. The numbers show bugs caught before and after, out of the total in each group. A dash means that the short run already covered every bug.

| Project | Commit | Short run | Never shown | No answer |
| --- | --- | --- | --- | --- |
| unjs/defu | `4111333b7f` | 5 → 12 / 12 | 0 → 1 / 1 | 0 |
| unjs/ufo | `0181677683` | 5 → 5 / 5 | — | 0 |
| expressjs/express | `89f198c6a5` | 3 → 3 / 3 | — | 0 |
| expressjs/express | `9a34acf03c` | 3 → 4 / 4 | — | 0 |
| sindresorhus/ky | `7b7dab8ea1` | 10 → 12 / 12 | 0 → 0 / 1 | 0 |
| pallets/click | `9f0bcdf0d8` | 8 → 12 / 12 | 1 → 2 / 2 | 0 |
| pallets/click | `b90faad178` | 8 → 11 / 12 | 7 → 9 / 9 | 0 |
| honojs/hono | `c025533af0` | 3 → 4 / 4 | — | 0 |
| **Total** | | **45 → 63 / 64** | **8 → 12 / 13** | **0** |

The new tests caught **18 of 19** misses from the short runs and **4 of 5** previously missed bugs outside those runs. Five unseen misses are too few to predict results on another project. No production files changed. Two commits already caught every selected bug with these test commands.

We ran the defu and punycode suites with Vitest, Express request and send suites with Mocha, ky's subclassed request suite with AVA, Click's arguments, options and deprecations suites with pytest, and Hono's client utilities with Vitest. Hono initially gave no answer because the installed Vite lacked the module runner required by Vitest. We installed Vite 8 and restarted both measurements before writing tests. All eight final comparisons gave answers.

Tests covered dictionary defaults and special objects, the byte length advertised on HEAD requests, request identity and upload progress, parameter display names, warning locations and response decoding. The Click fallback at `core.py:125` in `b90faad178` remained untested. We could not find an ordinary application call that exhausts the stack without an external caller. The unseen logic change at `Ky.ts:1325` also survived. We left it untouched after opening the full results. The defu commit itself added a skipped test, so its parent-based check failed. The check of our test additions against that commit passed.
