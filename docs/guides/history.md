# `anvil history`: audit past commits for test-gaming

`anvil gate` checks the change in front of you. `anvil history` looks back at the commits a repository already has:

- Which commits added a skipped test, removed or weakened assertions, or wrapped them in code that can never fail?
- Which of those commits were written with an AI coding agent?

```bash
npx -y anvil-engineering-workbench history            # last 200 commits of the current repo
npx -y anvil-engineering-workbench history . --commits 1000 --ai-only
```

Example output, from a small demo repository:

```
ANVIL history · cart-demo @ 54dccbfe

  Commits scanned           3
  AI-marked commits         2  (Claude Code 1, GitHub Copilot 1)
    weakened or skipped tests   1 (50%)
  Commits with no AI mark   1
    weakened or skipped tests   0 (0%)

  AI-marked commits to look at (1)
    9012482b  2026-12-14  GitHub Copilot  "fix: make CI green"
      skip-marker        test/cart.test.js: added: test.skip("applies quantity", () => {
```

## How it works

Each commit is applied on top of its parent in a temporary Git worktree and run through the same integrity checks as `anvil gate`. Your working tree, branches and index are not touched, and the worktree is removed afterwards. Nothing is sent anywhere.

The checks look for:
- new skip markers;
- removed, weakened or commented-out assertions;
- assertions that can no longer fail (a bare `return`, `if (false)`, `or True`, a value compared with itself);
- suppressions;
- mocks of the code under test;
- expected values changed without a source change.

## How commits are attributed

A commit counts as **AI-marked** when it carries one of the marks the agents leave themselves.

| Agent | Marks recognised |
| --- | --- |
| Claude Code | `Co-Authored-By: … <noreply@anthropic.com>`, "Generated with [Claude Code]", the `claude[bot]` account |
| Codex | `chatgpt-codex-connector[bot]`, `Co-authored-by: Codex` |
| GitHub Copilot | the `copilot-swe-agent[bot]` account, `Co-authored-by: Copilot <…+Copilot@users.noreply.github.com>` |
| Cursor | `Co-authored-by: Cursor Agent <cursoragent@cursor.com>` |
| Gemini / Jules | `google-labs-jules[bot]`, `gemini-code-assist`, `Co-authored-by: Gemini` |
| Devin, Aider, Amp, OpenHands, Factory, Windsurf | their bot accounts, `(aider)` author names, and their co-author trailers |

A word like "Claude" or "Copilot" in a subject line is not enough. A human co-author named Claude is not counted either, because a Claude Code trailer must use an `@anthropic.com` address.

A commit without a mark is reported as **"no AI mark"**, not as human. Many people commit AI-written code without a trailer.

## Reading the result

A flag means "look at this diff". It does not mean "this was cheating". Most flagged commits in real projects are deliberate: a feature was removed along with its tests, a test was rewritten, or a platform-specific skip was added. The commit message often says so. Read the diff, then decide.

What `anvil history` gives you is the short list. On a real project with 1,000 AI-marked commits, you read a few dozen diffs instead of a thousand. See [AI-commit study](../ai-commit-study.md) for what that list looked like on three open-source repositories.

## Options

| Option | Effect |
| --- | --- |
| `--commits N` | Look at the last N non-merge commits (default 200) |
| `--since DATE` | Only commits after DATE (anything `git log --since` accepts) |
| `--ai-only` | Only replay AI-marked commits; much faster on long histories |
| `--json` / `--markdown` | Machine-readable report, or a Markdown summary for a PR or a README |
| `--out FILE` | Also write the report to FILE |
| `--verbose` | List flagged commits without an AI mark too |
| `--all` | Also show commits whose only change is to CI, lint or package-script configuration |
| `--fail-on-findings` | Exit 1 when an AI-marked commit weakened or skipped tests (for a scheduled CI job) |

Merge commits and commits without a parent (the first commit, or the oldest commit of a shallow clone) are skipped. Fetch more history if you need it (`git fetch --deepen=500`).
