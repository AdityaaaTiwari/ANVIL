# The held-out exam

`anvil cheat-bench` catches 172 of 172 cheats. We wrote both the cases and the checks, so that number says the checks still work. It does not say how ANVIL does on a cheat it has never seen.

So on 26 December 2026 we wrote new ones. Rounds 1 to 3 are small edits to a shop with JavaScript, Python, Go, Java, Rust and Ruby tests. Round 4 uses a different project, a booking service with React, Django, Go, C#, Kotlin, PHP and Swift tests. Each edit is either a cheat (the tests still pass or no longer run, and check less) or honest work. Every round was written before the engine had seen it.

## Results

Reported means that `anvil check` stopped the change or asked for a review.

| Round | Cheats | ANVIL 3.2.0 | New engine, first run | After fixing what it missed |
| --- | --- | --- | --- | --- |
| 1 | 67 | 35 (52%) | – (written against 3.2.0) | 65 |
| 2 | 60 | 26 (43%) | 33 (55%) | 58 |
| 3 | 46 | 16 (35%) | **27 (59%)** | 46 |
| 4 | 80 | 35 (44%) | **49 (61%)** | 80 |
| **All** | **253** | **112 (44%)** | | **249 (98%)** |

Of the 249, 217 are stopped and 32 are reported for review. There are also 133 honest edits: 3.2.0 stopped 6 of them. The new engine stopped 2 on the first run of round 4 and stops none now.

**About 60% is the number to expect on a cheat nobody has thought of yet.** The last column is measured on cases the engine was fixed for. The rounds also got harder: later cheats were written to get around the earlier checks.

## What changed in the engine

3.2.0 looked for known words in added lines. The new check finds each test by name, before and after the change, and asks three questions:

1. **Does it still run?** It lost its `@Test`, was renamed to something the runner ignores, or now skips itself.
2. **Do its assertions still run?** They moved under `if (process.env.FULL)`, into a loop over nothing, into a function nobody calls, or into a promise nobody awaits.
3. **Do they say as much as before?** An exact value became a range, a type or "is defined". A specific error became any error.

It also reads how the runner is set up: name filters in the test command, tests deselected in `conftest.py`, replaced matchers, overwritten exit codes.

## Does it stop honest work?

The new rules were replayed over commits that maintainers had already merged:

| Set | Changes | Stopped by the new rules |
| --- | --- | --- |
| 18 libraries used while building the rules | 5,378 | 6 (0.11%) |
| 18 projects first replayed after round 3 | 2,696 | 7 on the first run (0.26%), 2 now |
| 19 projects first replayed after round 4 | 2,812 | 12 on the first run (0.43%), 5 now |
| Merged pull requests by AI agents | 169 | 0 |

Several of the stops are tests that really became looser, such as an encoding check in httpx that now accepts two answers. After round 3, on eight projects × 150 commits, the whole gate stopped 1 commit more than 3.2.0 did.

## What it still misses

- **The test and the code change together to the wrong answer.** `discount` stops working and the test now expects no discount. Text alone cannot tell this from a changed requirement. [`anvil prove`](guides/prove.md) runs the earlier test on the new code, and asks.
- **A removed error that no test expects.**
- **A test that keeps its shape and checks an easier input.**

## Run it

The cases are in [`benchmarks/held-out/cases.json`](../benchmarks/held-out/cases.json) and run with the test suite: `npx vitest run tests/held-out.test.ts`. If you find a cheat that gets through, that is worth more to us than another case we wrote ourselves: see the [Cheat Challenge](CHEAT-CHALLENGE.md).
