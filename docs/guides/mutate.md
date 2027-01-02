# Do your tests notice a bug?

`anvil mutate` breaks the lines you changed, one at a time, and runs your tests each time. If the tests stay green with a bug in the code, no test checks that line.

An agent often writes a test that runs the new code and checks almost nothing, such as `assert.ok(result)`. The test is green, the coverage report is green, and `anvil check` finds nothing wrong with it, because nothing was weakened. The test only shows its value when the code is wrong.

```bash
anvil mutate                                # finds the test command, compares with the default branch
anvil mutate --test "npm test"              # names the test command
anvil mutate --base HEAD~1                  # only the last commit
anvil mutate --setup "npm run build"        # runs this before each test run
anvil mutate --min 80                       # exit code 1 below 80%
```

**It runs your test command.** Use it on code that you would test on this machine anyway. It works in a temporary git worktree, so your files are never touched, also when you press Ctrl+C. If the process is killed, the next run removes the copy it left.

**The copy is not a sandbox.** The tests run as you, with your environment variables and your network, and some installed packages are shared with the original folder. For code that you do not trust, run ANVIL in a container or a throwaway machine without credentials.

## Example

New code, with a test that only looks at whether something came back:

```js
export function checkout(items, coupon) {
  if (!items.length) {
    throw new Error("empty cart");
  }
  let sum = total(items);
  if (coupon === "TEN" && sum > 50) {
    sum = sum * 0.9;
  }
  return Math.round(sum * 100) / 100;
}

test("checkout works", () => {
  const result = checkout([{ price: 100 }], "TEN");
  assert.ok(result);
});
```

`anvil mutate` prints:

```text
ANVIL mutate · lines changed since main (07bf89a)

✗ The tests missed 6 of 8 deliberate bugs.

Your tests stay green with each of these bugs:

src/cart.js
  5 - throw new Error("empty cart");
    + (line removed)
  8 - if (coupon === "TEN" && sum > 50) {
    + if (!(coupon === "TEN" && sum > 50)) {
  8 - if (coupon === "TEN" && sum > 50) {
    + if (coupon === "TEN" || sum > 50) {
  9 - sum = sum * 0.9;
    + sum = sum / 0.9;
  9 - sum = sum * 0.9;
    + sum = sum * 1.9;
  11 - return Math.round(sum * 100) / 100;
     + return Math.round(sum / 100) / 100;

Add a test that fails with the bug, or skip it if the line does not matter. Some bugs change nothing you can see.
```

## The results

| Result | Meaning | Exit code |
| --- | --- | ---: |
| The tests caught all bugs | A test failed for every bug that was tried. | 0 |
| The tests missed some | The list shows each line before and after. With `--min`, too few caught is exit code 1. | 0 or 1 |
| No test loads a file | The tests pass even when the whole file is broken. If they run on a build, add `--setup`. | 0 or 1 |
| Nothing to break | The change has no condition, result or call in source code. | 0 |
| No answer | The tests fail or run nothing without any bug, or the time ran out before all tests were asked about a bug. | 2 |

**A missed bug is a question, not a verdict.** Some lines do not matter, and some bugs change nothing that anyone can see. ANVIL does not fail the command for them unless you ask with `--min`.

When the change also edits tests, ANVIL runs them once on the code from before the change. If they pass there too, it says so. That is right for a refactoring. For a fix or a new feature, those tests do not test what changed.

## What it breaks

In changed lines of source files, at most 20 bugs (`--max`), spread over the files. JavaScript, TypeScript, Python, Go, Rust, Java, Kotlin, C#, Ruby, PHP and Swift:

- turns a condition around, or swaps `&&` and `||`, `==` and `!=`, `<` and `>=`
- returns nothing instead of the result
- removes a call, an assignment to an object, or a `throw`
- swaps `+` and `-`, `*` and `/`, `true` and `false`, and adds one to a number in a calculation

It leaves out logging, imports, types, settings files, scripts, examples and generated code. A bug that does not compile does not count.

## Close the gaps

```bash
anvil mutate --missed                       # tries only the bugs that the last run missed
```

ANVIL keeps the last result in `.anvil/mutate/last.json`, with a `.gitignore` next to it. Add a test and run `--missed`: it finds the same lines again, also when they moved, and says how many are caught now. The exit code is 0 when all are caught, 1 when some are still missed and 2 without an answer. In Claude Code, `/close-gaps` lets the agent write the tests. See [Close test gaps](close-test-gaps.md) for what that did on eight public commits.

## When the tests do not finish

A bug can make the tests run forever, and a busy computer can make them slow. In both cases no test said no. ANVIL lists these bugs on their own and counts them neither as caught nor as missed. If the tests finish with none of the bugs, there is no answer (exit code 2), also with `--min`. Some other tools count a timeout as caught.

## Speed

ANVIL asks as few tests as possible for each bug:

1. **The tests next to the change run first:** the ones the change adds or edits, and the ones named like a changed file (`src/url.ts` and `test/url.test.ts`, `test_url.py`). If one of them fails, the bug is caught and the other tests do not run.
2. **Bugs that they let through go to all tests**, which stop at the first failure. With several such bugs, ANVIL finds out which test files load the source file and runs only those.

So a bug is only called missed after every test that could have noticed it has run. Tests that run alone have to pass alone first; otherwise ANVIL uses the whole command. This works with Vitest, Jest, Mocha, AVA, `node --test`, Bun, pytest, `go test` and RSpec. Other runners get the whole command for each bug.

- **Several copies run at the same time** when that saves time: half of the processor cores, at most 4. `--jobs 1` turns it off. ANVIL first checks that the tests also pass side by side.
- **Tests that need a build:** if they fail without any bug and `package.json` has a `build` script, ANVIL runs it in the copy and tries again. It says so in a note. For other builds, use `--setup`.
- **5 minutes** is the limit for new runs (`--budget`). A run that is still going a minute later is stopped and does not count. The order covers the whole change, also when the time runs out. Bugs that only the tests next to the change have answered are then listed on their own, not as missed.
- With your own narrow `--test` command, "missed" means missed by those tests.

We compared 3.6.0 with 3.5.0 on 2 January 2027: 37 commits of five projects, with all tests of the project as the command and at most 12 bugs for each commit. **Both versions gave the same answer for all 37 commits**, with the same 13 missed bugs out of 145.

| Project | Commits | Bugs | 3.5.0 | 3.6.0 |
| --- | ---: | ---: | ---: | ---: |
| click | 9 | 66 | 456 s | 167 s |
| ufo | 11 | 29 | 131 s | 60 s |
| express | 9 | 20 | 109 s | 52 s |
| flask | 4 | 8 | 31 s | 28 s |
| hono | 4 | 22 | 2,869 s | 58 s |
| **All** | **37** | **145** | **3,596 s** | **365 s** |
| All without hono | 33 | 123 | 727 s | 307 s |

The gain is large when the tests of the whole project are slow and the tests next to the change catch the bugs. It is small when many bugs go through, because then all tests have to run: three commits of click with 4 missed bugs each went from about 64 s to 43 s. The computer has two cores, so nothing ran side by side, and other work was running. The data is in [`benchmarks/agent-prs/mutate-speed.json`](../../benchmarks/agent-prs/mutate-speed.json).

## In GitHub Actions

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0
- run: npm ci
- uses: AdityaaaTiwari/ANVIL@v3.6.0
  with:
    mutate: npm test
```

Missed bugs show a warning and are listed in the job summary. `mutate-min: "80"` fails the job below 80%, and also when there is no answer. Do not use this with `pull_request_target`: it runs code from the pull request.

## How much do real tests miss?

We ran it on 30 December 2026 on two groups. The test files that a change adds or edits were run, without network access.

| | Tried | With an answer | Bugs | Caught | Changes with at least one miss |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pull requests by AI agents (Copilot, Cursor, Claude) | 66 | 17 | 166 | 130 (78%) | 11 of 17 |
| Merged commits of click, defu, express, flask, hono, ky, requests and ufo | 93 | 52 | 211 | 180 (85%) | 10 of 52 |

- **In 11 of 17 agent pull requests, at least one bug went past the tests of that pull request.** We read all 36 missed bugs. At least one hardly matters, because it only changes the name of an error class.
- **An example:** in [one of them](https://github.com/geostyler/geostyler/pull/2838) an agent replaced lodash with functions of its own and wrote tests for them. The tests caught 9 of 15 bugs. They stayed green when the comparison of two sets or maps used their size the wrong way round.
- **The groups are not a fair race.** The second group are small libraries that are known for good tests, and their changes are smaller. 17 pull requests are too few for a general statement about agents.
- **We got this wrong at first.** The first run left out test files that a pull request adds, and showed 66% for the agents. We found it while checking the example above, and ran the affected pull requests again.
- **On well tested code it stays quiet:** of 44 bugs in 15 commits of hono, the tests caught 43.
- **No answer or nothing to do** for the others: 31 of the 66 pull requests needed a build, a service or a private package that our setup did not have, 8 could not be run at all, 9 changed nothing that can be broken, and in one the tests did not load the changed code.
- **Time:** the median was 5 s for the commits and about a minute for the pull requests.

Every result is in [`benchmarks/agent-prs/mutate.json`](../../benchmarks/agent-prs/mutate.json), with the line and kind of each missed bug.

## What it does not do

- It does not know whether the new behaviour is right. A test that expects a wrong result passes this check. [`anvil prove`](prove.md) and [`anvil check`](../getting-started.md) look at changed expectations.
- It tries single-line bugs only.
- Tests that already fail are left out, with a note. If a test of this change fails on its own, there is no answer.
- It is not a replacement for full mutation testing tools such as Stryker or mutmut. They try every bug in the whole project; this looks at one change and needs no setup.
