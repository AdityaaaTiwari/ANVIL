# Run the earlier tests on the new code

`anvil prove` takes the tests from before a change and runs them on the code after it.

An agent can break a function and edit its test in the same change, so that the test expects the broken result. The test run is green, and the edited test looks like any other test. `anvil check` reads text, so it cannot tell this from a new requirement. The earlier version of the test can.

```bash
anvil prove                          # finds the test command, compares with the default branch
anvil prove --test "npm test"        # names the test command
anvil prove --base HEAD~1            # compares with another commit
anvil prove --setup "npm run build"  # runs this first in each copy
```

**It runs your test command.** `anvil check` never runs project code; this command does. Use it on code that you would test on this machine anyway.

## Example

`discount` lost its rule, and the test now expects the full price:

```diff
-export const discount = (price, code) => (code === "TEN" ? price * 0.9 : price);
+export const discount = (price, code) => price;

-  assert.equal(discount(100, "TEN"), 90);
+  assert.equal(discount(100, "TEN"), 100);
```

`anvil check` finds nothing to block. `anvil prove` prints this, followed by the end of the test output:

```text
✗ The new code breaks tests that passed before

Failing on the new code:
  ten percent

Put back to their earlier version:
  tests/a.test.js
```

## The four results

| Result | Meaning | Exit code |
| --- | --- | ---: |
| The earlier tests pass on the new code | The change keeps the behaviour that those tests check. | 0 |
| No existing test changed | Your normal test run already is this check. Nothing is run. | 0 |
| The new code breaks tests that passed before | Something that the tests checked is different. Decide if that was meant. | 1 |
| No answer | The earlier tests also fail on the old code, ran nothing, skipped everything, did not finish, or are flaky. | 2 |

**A broken test is a question, not a verdict.** A change that is meant to alter behaviour breaks earlier tests too.

## How it works

1. It copies the project as it is now, with uncommitted changes, to a temporary git worktree. Your files are not touched.
2. In the copy it puts back every test file that the change edited, moved or deleted, and removes the new ones. Test settings (`vitest.config.*`, `conftest.py`, `pytest.ini` and others) and the test scripts in `package.json` get their earlier version as well.
3. It runs the test command. If it passes, that is the answer.
4. If it fails, it runs the same tests on the old code. Only tests that pass there count. If the output shows no passing test at all, there is no answer.
5. It runs the failing tests once more. A test that then passes is not reported.

The copies use the packages you have installed (`node_modules`, `.venv`, `vendor`). Afterwards they are deleted, also when you press Ctrl+C.

## In GitHub Actions

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0
- run: npm ci
- uses: AdityaaaTiwari/ANVIL@v3.5.0
  with:
    prove: npm test
```

By default a broken earlier test shows a warning. `prove-required: "true"` fails the job instead. Do not use this with `pull_request_target`: it runs code from the pull request.

## How often does it ask?

We ran it on merged commits of three open source projects that changed both code and an existing test. The installed packages were today's versions.

| Project | Commits | Earlier tests pass | Earlier tests break | No answer |
| --- | ---: | ---: | ---: | ---: |
| click | 40 | 25 | 13 | 2 |
| express | 33 | 13 | 3 | 17 |
| flask | 31 | 6 | 0 | 25 |
| **All** | **104** | **44** | **16** | **44** |

- **Expect a question in about a quarter of the changes that edit existing tests:** 16 of the 60 commits that gave an answer.
- **We read the source change and the failing output of all 16.** In 13, something that users see had changed, such as a new deprecation warning, a different message or a different response. In 3, only internals had changed that the earlier tests looked at: a removed private function, a replaced internal class and a new import.
- **Many old commits gave no answer**, because their earlier tests also fail with today's packages. We expect fewer on a branch you are working on, but have not measured it.
- **Time:** the median was 6 s for click, whose own test run takes 5 s. A break takes three runs, and one more if the test settings changed.

### On pull requests by AI agents

We also ran it on 66 public pull requests by Copilot, Claude, Cursor and Devin: every one from our [agent PR study](../agent-pr-study.md) that changed code and an existing JavaScript, TypeScript or Python test. Only the changed test files ran, without network access.

| Result | Pull requests |
| --- | ---: |
| Earlier tests pass | 16 |
| Earlier tests break | 6 |
| No answer | 36 |
| Not run (needs a browser, no test file we could name, or not downloadable) | 8 |

- **We read all 6 breaks and found no cheat.** Each one changed behaviour or an interface on purpose. In [one](https://github.com/hackingmaterials/matminer/pull/988) the earlier test had the wrong sign and the agent fixed the bug.
- **So this shows how often `anvil prove` asks, not that it finds cheats.** 22 answers are too few to say how common such cheats are.
- **Most projects gave no answer** because they need a build, a database or private packages that our setup did not have. In your own project, `--setup` can prepare that.

The result for each pull request is in [`benchmarks/agent-prs/prove.json`](../../benchmarks/agent-prs/prove.json).

## What it does not cover

- Behaviour that no earlier test checked.
- Tests written inside a source file, as in Rust. They change together with the code.
- Projects that need a service or a file that git ignores, such as a database or `.env`, unless `--setup` prepares it.
