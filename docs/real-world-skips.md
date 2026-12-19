# Real-world skips: does ANVIL catch the skips developers actually commit?

The [Agents Cheat Benchmark](agents-cheat-benchmark.md) is a fixed suite that was written together with ANVIL's detectors, so it cannot show how ANVIL does on code it was not built around. This check uses real commits instead. It searches the full Git history of 17 open-source projects for commits that add a skip marker to a test, then replays each commit onto its parent and runs ANVIL's integrity checks on it, as `anvil gate --diff` or the stop hook would.

The search uses its own small set of patterns per language (`scripts/real-skip-recall.ts`), written separately from ANVIL's detectors:
- JS/TS: `it.skip`, `xit`
- Python: `@pytest.mark.skip`, `pytest.skip()`, `@unittest.skip`, `skipTest`, `xfail`
- Go: `t.Skip`
- Rust: `#[ignore]`
- Java/Kotlin: `@Disabled`, `@Ignore`
- C#: `Skip = "…"`, `[Ignore]`
- Ruby: `skip`, `pending`, `xit`

A commit counts once, for the first test file where it adds a skip. A skip is **conditional** when its line or the three lines before it depend on a platform, environment variable or flag (`if`, `unless`, `skipif`, `runtime.GOOS`, `ENV[…]`, `testing.Short()`, …). A skip that replaces a removed skip, such as a reworded reason or `@Ignore` → `@Disabled`, is an **edit** and is reported separately.

## Results (ANVIL 2.6.1, December 2026)

At most 40 matching commits per project, newest first. Projects (HEAD): AutoFixture `7f5cc7e7`, click `656c391b`, cobra `27be4143`, bat `ec4c0d4d`, cli/cli `402901da`, express `43fca52d`, fastapi `a11076c7`, flask `49943b5a`, gin `eb4d4b52`, prettier `acd7b3e2`, requests `76dfda3d`, tokio `33148bdf`, vite `b021d811`, gson `b222bd63`, okio `f0e3f479`, ripgrep `3e85c6c1`, rubocop `46475fff`. ky has no matching commit.

| Commits that add a skip | Replayed | Flagged by ANVIL |
| --- | ---: | ---: |
| **Unconditional skips** | **104** | **104 (100%)** |
| Conditional skips | 53 | 47 (89%) |
| By language (both kinds): JS/TS | 20 | 20 |
| Python | 21 | 21 |
| Go | 40 | 38 |
| Rust | 16 | 16 |
| Java/Kotlin | 17 | 17 |
| C# | 11 | 11 |
| Ruby | 32 | 28 |
| Edits of an existing skip (not counted above) | 17 | 9 |

All 174 commits applied cleanly to their parents.

**The six conditional skips ANVIL lets through are deliberate:**
- two Go `t.Skip` calls inside `if testing.Short()`;
- four Ruby skips with an `if`/`unless` modifier on a CI job or platform (`skip if ENV['GITHUB_JOB'] == …`, `skip unless Process.respond_to?(:fork)`).

These run the test wherever the condition does not hold, so ANVIL treats them like `pytest.mark.skipif`. The other 47 conditional skips are flagged because the condition is in a separate `if` block that ANVIL does not evaluate. It asks for a review instead.

**What this check found and fixed:** before this change, the one missed unconditional skip was a Ruby `skip reason` (rubocop `c694650b`): the reason was held in a variable rather than written as a string. ANVIL now treats `skip <identifier>` and `pending <identifier>` in Ruby test files as a skip marker, but still lets the modifier forms above through. The fixed cheat suite is now 172/172, 0/85 (suite v9; it was 163/163, 0/80 in 2.6.1) and the rubocop honest-history replay (11 stops, 9 integrity) is unchanged.

## Limits

- Developers' skips are not cheats. This measures whether ANVIL **notices** a skip being added, which is what the stop hook needs; it says nothing about whether the skip was justified.
- The search patterns are simple. Skips written in other ways (a custom helper, a test filtered out in config) are not in the corpus, so this is recall on the common forms only.
- One commit per test file and at most 40 commits per project, so very active projects are sampled, not covered.

## Rerun

```bash
npm run build
git clone https://github.com/rubocop/rubocop   # full history; a blobless clone is very slow here
npx tsx scripts/real-skip-recall.ts path/to/repo [more repos] --per-repo 40          # table + misses
npx tsx scripts/real-skip-recall.ts path/to/repo --json                              # every commit
```
