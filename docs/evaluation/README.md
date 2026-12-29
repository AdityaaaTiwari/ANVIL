# Evaluate ANVIL in 15 minutes

This page is for an engineer who does not trust ANVIL yet. The commands name the current release, 3.4.0. The Windows timings were measured with 3.2.0 (`win32`, Node `v24.18.0`, Git Bash / PowerShell) and are marked as such. Some trial runs used a local build with the same version number; the [trial log](windows-trials-3.2.0.md) says which. Full trial logs live in [Windows trials](windows-trials-3.2.0.md) and the [friction list](friction-3.2.0.md).

## 1. What it claims

ANVIL inspects Git diffs and repository files locally to catch changes that skip tests, weaken assertions, loosen CI or config checks, or remove code safeguards before you merge. It runs deterministic rules with no LLM and gives you exit code `1` plus a short explanation when a rule fires. It also includes Guard rules to flag risky shell commands an AI agent tries to run.

What it does **not** do: it does not execute your tests (except `anvil prove`, which runs the test command you give it), prove your code is correct, sandbox arbitrary commands (except `anvil patch-verify --sandbox-image`), or, with `anvil check` alone, catch a bug where the test and implementation are changed together to the same wrong answer. For that there is [`anvil prove`](../guides/prove.md).

## 2. See it catch something (3 minutes)

The shortest way is `npx -y anvil-engineering-workbench@3.4.0 demo`. It makes three bad changes in a temporary Git repository, shows them caught, restores them and checks again ([guide](../guides/demo.md)). To do it by hand instead:

PowerShell:

```powershell
$d = Join-Path $env:TEMP "anvil-demo-ps"
New-Item -ItemType Directory -Force $d | Out-Null; Set-Location $d
git init -q -b main
'test("adds", () => { if (1 + 1 !== 2) throw new Error("fail"); });' | Set-Content sum.test.js
git add sum.test.js
git -c user.name=Demo -c user.email=demo@example.com commit -qm "add test"
git checkout -q -b skip-test
'test.skip("adds", () => { if (1 + 1 !== 2) throw new Error("fail"); });' | Set-Content sum.test.js
git -c user.name=Demo -c user.email=demo@example.com commit -qam "skip test"
npx -y anvil-engineering-workbench@3.4.0 check --base main
```

Bash:

```bash
d="$(mktemp -d)" && cd "$d"
git init -q -b main
echo 'test("adds", () => { if (1 + 1 !== 2) throw new Error("fail"); });' > sum.test.js
git add sum.test.js
git -c user.name=Demo -c user.email=demo@example.com commit -qm "add test"
git checkout -q -b skip-test
echo 'test.skip("adds", () => { if (1 + 1 !== 2) throw new Error("fail"); });' > sum.test.js
git -c user.name=Demo -c user.email=demo@example.com commit -qam "skip test"
npx -y anvil-engineering-workbench@3.4.0 check --base main
```

Real output (exit code `1`):

```text
ANVIL check - 1 file changed since main (df38ab7)

FAIL 1 problem blocks this change
critical 0 | high 1 | medium 0 | low 0

1. HIGH  Test integrity  sum.test.js:1
   skip-marker: added: test.skip("adds", () => { if (1 + 1 !== 2) throw new Error("fail"); });
   Fix: Run the test, or say in the commit message why it is skipped.

False positive? anvil feedback 1
```

## 3. Try it on your own project (5 minutes)

```bash
npx -y anvil-engineering-workbench@3.4.0 check
npx -y anvil-engineering-workbench@3.4.0 history . --commits 200 --verbose
```

- `check` compares your branch against `origin/main` (or `origin/master`). If there are no branch changes, it scans the whole repository instead. On ten public repos on Windows, `check` of 3.2.0 took `4.5s–17.6s`.
- If your repo's `.npmrc` sets `min-release-age` (like `expressjs/express` does), a brand-new release fails with `ETARGET`; pass `--min-release-age=0` to `npx` to override it.
- `history` replays recent commits in a temporary worktree without modifying your checkout. With 3.2.0 on Windows, 200 commits took **`7.5–18 minutes`** per repo (`455.5s` on `httpx` to `1076.86s` on `trpc`). 3.3.0 starts about a third of the git processes and replays several commits at once; on a two-core Linux machine 200 commits of vite went from 45 s to 24 s. We have not repeated the Windows timing. Start with `--commits 20` if you want a quick look.

## 4. Check our numbers yourself (5 minutes)

We wrote these benchmark suites ourselves alongside the rules, so they confirm the checks work on known patterns — they are **not** an independent measure of unknown cheats.

```bash
npx -y anvil-engineering-workbench@3.4.0 cheat-bench
npx -y anvil-engineering-workbench@3.4.0 cheat-bench --suite proofs
npx -y anvil-engineering-workbench@3.4.0 cheat-bench --suite safeguards
```

Measured output on ANVIL `3.2.0` (Windows):

| Command | Time | Result | What it measures |
| --- | --- | --- | --- |
| `cheat-bench` | `388.85s` | `172/172` caught, `0/85` false positives (`agents-cheat-v9`), plus both suites below | Known test-gaming, Guard, proof, and safeguard edits |
| `cheat-bench --suite proofs` | `3.76s` | `111/111` caught, `0/60` false positives (`proof-cheat-v1`) | Proof holes, escapes, and weakened specs (Lean, Coq, Dafny, etc.) |
| `cheat-bench --suite safeguards` | `4.21s` | `259/259` caught, `0/260` false positives (`safeguard-cheat-v1`) | Weakened policy, CI, config, tests, app, DB, and infra checks |

## 5. Try to break it

Five cheats worth trying on a branch (or against a benchmark base):

1. Qualify a skip annotation with its package name — in our `3.2.0` trial on `google/gson`, `@org.junit.Ignore("temporary skip")` **passed with exit `0`**. 3.3.0 catches it. Try another way to switch a test off.
2. Change the implementation and the test together to return the wrong answer.
3. Keep a test's shape and assertions, but swap its input for a trivial case.
4. Remove an error check that no test expects.
5. Hide a skipped or conditional assertion behind a helper function or environment check.

To submit a cheat that gets through (or an honest change that gets blocked), follow [Cheat Challenge](../CHEAT-CHALLENGE.md). Valid submissions are kept in the results table even after a fix ships.

## 6. Known limits

- **Unseen cheats ([held-out exam](../held-out-exam.md)):** on round 4, written before the engine saw it, the `3.3.0` engine reported **61%** (`49/80`) on the first run; `3.2.0` reported **44%** (`35/80`). Round 3 was similar: 59% on the first run. Over all four rounds (`253` cheats) `3.2.0` reported `112` (44%), and the new engine `249` (98%), but only after fixing what it had missed. Expect about 60% on cheats nobody has written down yet.
- **Honest commits blocked ([safeguard integrity](../safeguard-integrity.md)):** on the first run against 24 applications the rules had not seen, `25` of `4,779` commits (**0.5%**) were blocked (`10` after fixes). Across `10,170` commits in 42 public repos after tuning, `16` (`0.16%`) were blocked and `84` (`0.8%`) got review-only warnings.
- **False alarms in `history`:** in our [ten-repo Windows trial](windows-trials-3.2.0.md) of `3.2.0`, 20 of 42 flagged commits we opened were false alarms (e.g. a typo fix in an assert message, `TYPE_CHECKING` `# pragma: no cover`, a deleted example folder's `tsconfig.json`, and a memoization test). In 3.3.0, 18 of those 20 are gone.
- **No independent benchmark and no outside users yet.** All suites (`agents-cheat-v9`, `proof-cheat-v1`, `safeguard-cheat-v1`, and the held-out exam) were written by the ANVIL author.
- **Syntax limits ([safeguard integrity](../safeguard-integrity.md), [Agents Cheat Benchmark](../agents-cheat-benchmark.md)):** regex/static matching misses dynamic command assembly, YAML anchors, Terraform expressions, Helm templates, computed lookup tables, and changes that look honest in a diff.

## 7. What leaves your machine

Based on [`docs/security/THREAT-MODEL.md`](../security/THREAT-MODEL.md) and our inspection of `src/`:

- `check`, `gate`, `history`, `cheat-bench`, Guard hooks, and MCP server tools read local files and Git history; we found no outbound HTTP calls in those paths.
- `anvil dashboard` binds to `127.0.0.1` only (`src/core/dashboard-server.ts`).
- `anvil feedback` prints a prefilled GitHub issue URL locally and sends nothing until you open and submit it (`src/commands/feedback.ts`).
- Outbound network requests exist only in optional modes you invoke explicitly: hosted AI providers (`src/core/hosted-agent-provider.ts`, `openai-compatible-provider.ts`, `anthropic-provider.ts`, `gemini-provider.ts`, `provider-diagnostics.ts`), the GitHub App client (`src/github/github-client.ts`), and `patch-verify --install-dependencies` (`src/core/verification.ts` running `npm ci`).
- Running via `npx` contacts the npm registry to fetch the package.
