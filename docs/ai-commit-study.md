# Do AI-written commits weaken tests more often? A first look at three open-source repositories

`anvil history` replays a repository's commits through ANVIL's integrity checks. It also recognises commits that an AI coding agent marked as its own (co-author trailers, "Generated with" footers, bot accounts). We ran it on the three official Model Context Protocol repositories, which use Claude Code heavily and mark its commits. We expected AI-marked commits to weaken tests more often than the rest. In these three repositories they did not.

## What we ran

| Repository | Head | History scanned |
| --- | --- | --- |
| `modelcontextprotocol/servers` | `172e0d52` (11 Dec 2026) | last 1,500 non-merge commits (back to March 2025) |
| `modelcontextprotocol/typescript-sdk` | `afbf9de8` (8 Dec 2026) | 1,007 non-merge commits since March 2025 |
| `modelcontextprotocol/python-sdk` | `51a5962b` (12 Dec 2026) | 830 non-merge commits since March 2025 |

```bash
anvil history <repo> --commits 1500 --json > history.json
node scripts/ai-commit-study.mjs <repo> history.json   # adds "touched a test file" and drops bot accounts
```

ANVIL 2.8.0 on Linux, 14 December 2026. 16 commits could not be replayed (the boundary of a shallow clone, or a patch that does not apply on its parent), so they are left out.

## Results

Some commits never touch a test, for example a dependency bump or a docs fix. The fair comparison is therefore between commits that touched a test file. Accounts such as Dependabot and GitHub Actions are left out of the "no AI mark" group.

| Repository | AI-marked commits | …that touched tests | flagged | No-AI-mark commits | …that touched tests | flagged |
| --- | --- | --- | --- | --- | --- | --- |
| servers | 1,003 | 658 | 74 (11.2%) | 460 | 46 | 3 (6.5%) |
| typescript-sdk | 153 | 94 | 15 (16.0%) | 827 | 439 | 93 (21.2%) |
| python-sdk | 115 | 87 | 11 (12.6%) | 697 | 395 | 108 (27.3%) |
| **Total** | **1,271** | **839** | **100 (11.9%)** | **1,984** | **880** | **204 (23.2%)** |

Almost all AI-marked commits were Claude Code (1,256). The rest were 9 Copilot, 5 Gemini/Jules and 1 Cursor. The SDK repositories also contain many unmarked commits from maintainers who use AI tools without a trailer. Read "no AI mark" as "not marked", not as "human".

**What this does and does not say.**
- Counted over all three repositories, AI-marked commits that touched tests were flagged at **about half the rate** of the others (11.9% against 23.2%).
- In two of the three repositories the AI-marked rate is lower. In `servers` it is higher, but only 46 unmarked commits there touched a test.
- This is three repositories from one organisation, with heavy, disciplined use of one agent. It is not a measurement of AI agents in general.

## What the flags were

A flag means "a person should read this diff", not "someone cheated". We drew 20 flagged AI-marked commits at random (seed 7) and read each one. The sample was drawn from a run made before the second fix below, when there were 101 such commits:

| What we found | Commits |
| --- | --- |
| The commit message explains the test change (a feature or guard removed with its tests, a migration that skips tests until a follow-up, a revert) | 11 |
| A platform skip or coverage exclusion that explains itself in code (`pytest.skip("symlinks are not available")`, `# pragma: no cover  # macOS only`) | 2 |
| The test change is not mentioned anywhere, so a reviewer has to read the diff | 6 |
| A false positive in ANVIL (`typescript-sdk@25ea068b`, fixed in 2.8.0; see below) | 1 |

Two examples:
- **`servers@b5af2266`** ("migrate the TypeScript servers to TS SDK v2", Claude Opus) added `it.skip(` to 23 tests and said so in its message ("Their tests stay, skipped, behind…"). They came back four days later in `9ef661c8`. This is a good example of an honest skip, and of the kind of change a reviewer still wants on the list.
- **`servers@42661646`** ("pin the directory of write operations") removed 12 assertion lines from `lib.test.ts` without a word in the message. That is the kind of commit `anvil history` exists to surface.

## What the study changed in ANVIL

Reading the flags also showed two ANVIL false positives. Both are fixed in 2.8.0 and covered by new honest controls in the Agents Cheat Benchmark (suite v9):

- **Rewritten tests.** "Assertion replaced with a weaker matcher" fired when a test was rewritten with *more* strong assertions and one loose one. An example is adding `toHaveBeenCalled()` next to five `toHaveBeenCalledWith(…)` checks. The check now fires only when the change loses strong assertions on balance. On `servers` this removed 21 of 95 flags. We read 7 of the dropped commits, and none of them weakened a test.
- **`expect(fn).not.toHaveBeenCalled()`** was treated as an assertion that always passes. It can fail, so it now counts as a real assertion. This fixed a flag on `typescript-sdk@25ea068b`, whose new test only checks that importing the package builds nothing.

The cheat suite still catches 172/172 cheats with 0/85 false positives, and replaying 300 commits each of ky, click, cobra, ripgrep, gson, okio, AutoFixture and rubocop gives exactly the same stops as before.

## Reproduce it

```bash
git clone --filter=blob:none --shallow-since=2025-03-01 https://github.com/modelcontextprotocol/servers
npx -y anvil-engineering-workbench@2.8.0 history servers --commits 1500 --json > servers.json
```

`scripts/ai-commit-study.mjs` in this repository adds the "touched tests" column and leaves out bot accounts. We did not keep the history reports in the repository: they quote commit subjects from other projects. Re-running the two commands above recreates them.
