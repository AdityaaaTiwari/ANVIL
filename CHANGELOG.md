# ANVIL Changelog

## 3.6.0 — agents close their own test gaps, and one answer everywhere (January 2027)

- **`anvil mutate` is much faster and gives an answer more often.** The tests next to the change run first, and all other tests only for the bugs that those let through. Known runners stop at the first failure, and several copies run at the same time on a computer with enough cores (`--jobs`). On 37 commits of click, ufo, express, flask and hono with all tests, it gave the same answers as 3.5.0 in 365 s instead of 3,596 s. Most of that gain is hono; the other four went from 727 s to 307 s. See [the guide](docs/guides/mutate.md#speed).
- `anvil mutate` runs the `build` script by itself when the tests fail without it. In ANVIL's own repository, it had no answer before.
- When the time runs out, `anvil mutate` lists the bugs that not all tests were asked about on their own, instead of saying that all bugs were caught.
- **New: agents close their own test gaps.** The `close-test-gaps` skill and the `/close-gaps` command let an agent write tests for the bugs that `anvil mutate` shows, without touching source code. On eight public commits, the new tests caught 18 of 19 missed bugs that the agent was shown, and 4 of 5 that it was never shown. Five are too few for a general statement. See [the guide](docs/guides/close-test-gaps.md).
- `anvil mutate --missed` tries only the bugs that the last run missed, also when their lines moved.
- **Fewer false stops on work by AI agents.** On 590 pull requests from December, stops went from 52 to 30. On 799 that we had not seen before, only from 44 to 41, so expect the smaller gain. `probe.fit(…)` is no longer taken for a focused test, and skips for a missing tool, complexity codes, suppressions with a reason and tests that call a function twice on purpose do not stop. See [the study](docs/agent-pr-study.md#again-on-newer-pull-requests-january-2027).
- **Fixed: weakened tests in AVA, tape, Chai and some `node:assert` styles were not noticed.** `t.is(total, 40)`, `expect(total).to.equal(40)` and `equal(total, 40)` from `node:assert` are now read like `expect(total).toBe(40)`. Before, all assertions of an AVA test could be removed and `check` and `gate` said nothing. On 300 commits each of ky, got and execa, 33 more commits stop and 3 fewer. On 14 other projects, only `qs` (tape) changed.
- **Fixed: the secret scan stopped after 2,000 files and did not say so.** In a larger project, a key in a later file passed `check` and `gate`. Now every file is read, and files over 500 KB that were not read are named.
- **Fixed: the pre-commit hook let a weakened test through.** It ran the whole-project gate, which does not compare tests. It now runs the new `anvil check --staged`, which judges exactly what the commit would change, also with `git commit -a` and `git commit <file>`. Run `anvil hook install` again to get it. The hook no longer blocks a commit because of old warnings elsewhere.
- **Fixed: the GitHub Action did not compare tests without a `since` input.** On a pull request it now finds the base itself, and gets the history when the checkout is shallow. Without a base it says "TEST CHANGES NOT CHECKED", and `require-base: "true"` fails the job. New for the CLI: `anvil gate --tests-since <base>`.
- Fixed: on a macOS runner, the Action stopped with an error when no SARIF file, base or other option was set.
- **Fixed: `mutate-min` and `prove-required` passed without an answer**, for example without a test runner. They now fail the job.
- **Fixed: bugs that only made the tests time out counted as caught.** They are now listed on their own.
- `check`, `gate` and `mutate` return the same `decision` in `--json`, with what was compared and whether test changes were checked. An empty folder is "nothing was checked", not a pass. See [what a green result covers](docs/ci-gate-and-sarif.md#what-a-green-result-covers).
- **Fixed: `--target copilot` installed VS Code files only.** It now writes `.github/copilot-instructions.md`, and with `--profile` also instructions, prompts and agents, and removes them again.
- Fixed: `anvil explain` lost its finding when a gate ran after the check. Two checks at the same time no longer mix their files.
- Fixed: a comment that talks about a suppression is not a suppression.
- Fixed: very long lines are read in linear time.
- Copies that a killed `prove` or `mutate` left behind are removed by the next run.
- `anvil guard status` says how often a hook could not do its check.
- `anvil cheat-bench --checker` stops when the checker does not start, instead of counting that as a catch. All cases are listed in `benchmarks/cheat-cases.json`.
- Website: the Control Center link works from both hosts, small text is readable, and the page no longer scrolls sideways on small phones.

## 3.5.0 — `anvil mutate`: would your tests notice a bug? (December 2026)

- **New: `anvil mutate` shows which bugs your tests would miss.** It breaks the lines you changed, one at a time, in a temporary copy and runs your tests each time. A test that only checks that something came back stays green, and ANVIL shows the line. It needs no setup and covers eleven languages. The Action has `mutate`, `mutate-setup` and `mutate-min`. See [the guide](docs/guides/mutate.md).
- **New check for packages that the project does not declare.** Agents invent package names, or import one that only happens to be installed. An import that is in neither `package.json` nor the lock file blocks; one that is only there because of another package, and one missing from a Python project's requirements, is shown.
- `anvil check` names `anvil mutate` when a change passes.
- **Guard reads commands like a shell does.** It now knows which program runs and on what, and asks before commands it let through until now: `find . -delete`, `rm -r src`, `… | xargs rm`, `rsync --delete`, inline code that deletes files (`python -c`, `node -e`), `gh repo delete`, `aws s3 rm --recursive`, `prisma migrate reset`, and sending a secret file or the environment to another machine (`curl -d @.env …`). Code that is downloaded and run by Python, Node, `eval` or `source` is blocked like `curl … | sh`. See [the measurement](docs/agents-cheat-benchmark.md#guard-v4-reading-the-command).
- Guard no longer blocks a note or document that only mentions such a command, such as `cat > notes.md <<EOF`.
- **Fewer false stops in `check` and `gate`.** On 450 commits of flask, click and gson, flagged commits went from 48 to 28:
  - up to three new suppressions in a file that each cover one line and name a harmless rule, such as `# type: ignore[arg-type]`, are shown but do not block. Suppressions without a rule, for a whole file or for a security rule still block;
  - a deleted test file whose lines are all in other test files was moved, not deleted. If only some arrive, the finding says how many assertions are missing;
  - removing the second of two identical assertions in a row is not a weaker test.
  - On the eight projects we replay for every release, test-integrity stops went from 108 to 70 of 2,392 commits (4.5% to 2.9%).
- "N assertion line(s) removed" names the first one and its line, and `anvil explain` shows that place instead of the top of the file.
- Wait up to 30 minutes for npm before contacting the MCP Registry. Retry temporary registry failures up to five times in the release and manual workflows.
- Review Rust source for built SQL, shell commands and disabled certificate checks. Skip inline test modules.
- **Four new rules follow request values** into file paths, server addresses, HTML answers and object loaders (ANVIL-R014 to ANVIL-R017). On 18 labelled flaws in five training apps, 3.4.1 finds 1. The new rules found 4 on their first run and find 12 now. See [the measurement](docs/vuln-app-recall.md#request-values-that-choose-a-file-or-a-server-30-december-2026).
- **Fewer false alarms in `review`.** On 129 open source projects, 60 old high-severity findings are gone, most of them Rails conditions such as `where(id: params.ids)`. We read each one.
- `review` knows the request values of Koa, Hono, Fastify, Laravel and echo, headers and cookies in Flask and Django, more of gin and `net/http`, and `const { id } = req.params`. It knows more ways to make a number. Closes #183, #184, #185, #186 and #187.
- `review` found nothing in `` fetch(`https://${host}/x`) ``, because it read the `//` as a comment. Fixed.
- `review` tells the server's name from the path: `` `${api}/${id}` `` is not reported, `` `https://${shop}.example` `` is.
- **Guard** also asks before a command empties a source file (`: > src/a.js`), undoes a whole folder (`git checkout -- src`), sends a whole folder to another machine, or prints a copy of a secret file.
- Tests under a `build/` folder that is in Git are checked too.
- `review` no longer takes `exec(` inside a regular expression for a command.
- `review` follows more request values: `request.args.get(…)` in a file that defines its own `get`, calls whose callback runs over several lines, `try (…)` split over lines, and `super.method(…)` into a base class in another file.

## 3.4.1 — no more passes for work that was not checked (December 2026)

- **Fixed a hollow pass in `anvil prove`.** When a test file could not load on the old code and on the new code, 3.4.0 could print "The earlier tests pass on the new code", although no test had run. It now needs output that shows a passing test, and otherwise gives no answer. We found this on at least 3 of 66 agent pull requests.
- **Fixed skipped files in `anvil check` and `anvil gate --since`.** The files below were left out, and the result could still say that nothing blocks the change:
  - files with letters outside ASCII (`café.js`, `जाँच.test.js`) or a quote in their name;
  - most changed lines, for people with `diff.mnemonicPrefix` in their Git settings;
  - code already in Git, when ANVIL ran in a subfolder. The result now also says that only that folder was checked.
- `anvil gate` stops on an unknown option and on an option without a value. With `--since ""`, for example from an empty CI variable, it checked no tests and could pass.
- `check`, `gate`, `security`, `review`, `quality`, `regression`, `deps`, `impact`, `health` and `prove` refuse a folder that does not exist, where most of them reported no problems.
- `anvil prove` exits with code 2, not 1, when it cannot start. Code 1 means that the change breaks earlier tests.
- `anvil check` also finds a default branch named `trunk` or `develop`.
- `anvil prove` gives no answer when the command skips every test.
- When some tests always failed, the headline now says "No earlier test fails that passed before" instead of "The earlier tests pass".
- A test that cannot load because the change removed something it uses is explained in more cases, including TypeScript errors. Failing tests of Bun are listed by name.
- Measured `anvil prove` on [66 pull requests by AI agents](docs/guides/prove.md#on-pull-requests-by-ai-agents).

## 3.4.0 — `anvil prove`: the earlier tests on the new code (December 2026)

- **`anvil prove` runs the tests from before a change on the code after it.** A test that was edited to accept a bug cannot hide the bug from its earlier version. It works in a temporary copy with your installed packages, compares with the old code, and repeats a failure before it reports it. See [the guide](docs/guides/prove.md).
- The GitHub Action has `prove`, `prove-setup`, `prove-base` and `prove-required`. A broken earlier test shows a warning unless `prove-required` is `"true"`.
- `anvil explain 1` shows the lines behind a numbered check finding, why it matters and how to fix it. It checks that the file still matches the saved result before showing source.
- Faster on Windows, with identical findings: on one machine `anvil check` went from 6.6 s to 4.3 s, `anvil demo` from 4.1 s to 1.9 s and `anvil history` for 30 commits from 24.1 s to 20.2 s. ANVIL starts fewer Git processes and runs independent reads together.

## 3.3.0 — Every test compared with its earlier version, and `anvil demo` (December 2026)

- Try [`anvil demo`](docs/guides/demo.md) to see three real findings and a clean second check in a temporary Git repository.
- `anvil check` shows watched test and CI file counts on clean projects, explains common Git setup problems, and suggests commands that work with npx. The severity summary counts every finding, and feedback numbers match the displayed ones.
- Fixed line numbers for inherited route guards and SQL migrations, duplicate workflow permission warnings, and comparisons across Kubernetes YAML documents.
- Tests are now compared one by one, before and after a change: does the test still run, do its assertions still run, and do they say as much as before? On 253 newly written cheats in ten languages, 3.2.0 reported 112 (44%); this version reports 249. On the last round, before any fix for it, the new engine reported 61%. Method, first-run numbers and known misses are in [the held-out exam](docs/held-out-exam.md).
- Text inside quotes is compared exactly, so a test that now asks for `'ab'` and no longer `'a b'` is noticed.
- New findings for how tests are run: name filters in the test command, tests deselected in `conftest.py` or `pytest.ini`, replaced matchers and overwritten exit codes.
- Test comparison also covers PHP and Swift, FluentAssertions and Kotest, tests that run fewer cases, tests that replace or call the thing they check, and `XCTExpectFailure`.
- Fixed false stops: an error message changed together with its test, a test removed together with the function it covers, and `assertAll` with an extra null check.
- Fixed false alarms on moved and look-alike files: a test file moved to another folder was read as all new, an assertion that was only indented again counted as new, and `PerformanceTest.java` or `budget.ts` counted as a settings file. A test that changes while its file moves is now compared line by line.
- `anvil history` starts about a third of the git processes it did and replays several commits at once. On a two-core Linux machine, 200 commits of vite went from 45 s to 24 s. It reports progress in piped output, names the commits it could not replay and shows how to open the first finding. A renamed test file no longer counts as deleted.
- Fixed a missed skip: annotations written with their package name, such as `@org.junit.Ignore`.
- Fixed false alarms found in a [trial on ten projects](docs/evaluation/windows-trials-3.2.0.md): a reworded assertion message, a value changed together with the test's own setup, a new test that skips itself under a condition, imports that only a type checker runs, a deleted empty file, the settings of a deleted package, a moved assertion, and public certificates reported as private keys. Of the 20 false alarms listed there, 18 are gone.
- New: [Evaluate ANVIL in 15 minutes](docs/evaluation/README.md), with the friction list of that trial. The [threat model](docs/security/THREAT-MODEL.md) now lists everything that can leave the machine.
- Security: updated the transitive dependency `hono` to 4.13.28 (GHSA-fchq-xxfc-3c5m). ANVIL does not use the affected AWS Lambda adapter.

## 3.2.0 — Safeguard integrity: catch changes that weaken CI, tests, access control and infrastructure (December 2026)

- Fixed a policy bypass in `anvil check`, `gate --since` and the Action. Branch changes can no longer switch off stricter base checks or add new baseline exemptions to the same comparison.
- Added [safeguard integrity](docs/safeguard-integrity.md) for CI, configuration, narrowed tests, application checks, migrations and infrastructure. Findings include locations and suggested fixes. Run `anvil cheat-bench --suite safeguards` for the offline benchmark.
- Replayed on 10,170 commits of 42 public projects, the new checks block 0.16%. Method, first-run numbers and data are in [safeguard integrity](docs/safeguard-integrity.md#measurement).
- Fixed: a branch could hide a file from the integrity check by marking it `-diff` or `binary` in `.gitattributes`. Diffs are now read as text whatever the attributes say.
- Fixed: a removed line starting with `-- ` (a comment in SQL, Lean, Haskell or Lua) was read as a file header, so the lines after it were checked against the wrong file.
- Fixed: when `git diff` failed, for example on a file list longer than Windows allows, the line-level integrity checks reported nothing. They now read the whole diff for long lists and fail the check if git fails.
- Guard asks before PowerShell `Set-Content`, `Out-File` and `Clear-Content`, `tee` and `truncate` overwrite test files, and no longer mistakes `2>$null tests/a.test.ts` for writing to the test.
- Faster checks on large repositories, with identical findings. A scan that re-read a line's whole prefix at every quote made files with very long lines take seconds: `gate --since` over 60 commits of prettier went from 26.2 s to 2.6 s. Test assertions are now read once and error messages are searched for in one `git grep`: about 4 s to 3 s on ANVIL's own repository.
- Property-based fuzz tests (fast-check) for the proof lexer, proof integrity and test-integrity helpers. They found and fixed one bug: an unclosed string ending in a backslash made the masked text one character longer, which could shift reported line numbers.
- Development dependencies: pinned `minimatch` 11.0.21 for Stryker and `qs` 6.17.2 for `typed-rest-client` through `overrides`, so `npm audit` reports 0 vulnerabilities. Runtime dependencies were already clean.

## 3.1.0 — Proof integrity: catch agents that un-prove, axiomatize or weaken contracts (December 2026)

- Added [proof integrity](docs/proof-integrity.md) checks for unfinished proofs, disabled verification and weakened contracts, plus an offline proof benchmark.
- [What ANVIL finds in AI-agent pull requests to proof repositories](docs/agent-proof-study.md). Of 1,392 pull requests by Copilot, Devin and Jules, ANVIL stopped 31, all real. Seven replaced a checked proof with `sorry`, including a merged Jules pull request titled "Verify QuickSort Correctness" and two Jules pull requests that ANVIL found before the hand review did. On 2,632 commits of nine proof projects it stopped 1.3%. Data in `benchmarks/agent-proof-prs/results.json`, scripts in `scripts/agent-proof-study/`.
- Fixed: the permission-policy loader and the workspace preview compare file identity as exact 64-bit values. On Windows, file indexes above 2^53 compared as plain numbers could make a swapped file look like the one that was opened.

## 3.0.0 — The focus release: `anvil check`, readable help, and tests checked on every pull request (December 2026)

### Added

- `anvil check` checks branch changes with the existing gate policy. Use `--all` for the whole repository.
- `anvil help --all` groups the full command list. The [exit code catalogue](docs/exit-codes.md) documents command outcomes.
- JSON object reports include `anvilVersion` and a schema identifier.
- [What ANVIL finds in real AI-agent pull requests](docs/agent-pr-study.md): 169 merged pull requests by five coding agents (Copilot, Devin, Jules, Cursor, Claude) in projects with 50+ stars, each replayed through the test-integrity check and every flag read by hand. No merged pull request clearly gamed its tests; one deletes the tests of changed behaviour without new ones. Data in `benchmarks/agent-prs/sample.json`, scripts in `scripts/agent-pr-study/`.

### Changed

- Bare `anvil` and `--help` show a shorter command list. Deprecated aliases print a notice on stderr in human mode.
- Docs: the README is rewritten around three commands and one numbers table (400 → 170 lines), the five translations follow it, `docs/README.md` is an index of guides and evidence, six planning documents moved to `docs/archive/`, and [Upgrading to 3.0](docs/guides/upgrading-to-3.md) lists what changed. Every example output in the README is real output.

### Fixed

- `gate --since <base>` (and the GitHub Action's `since` input) now runs the test-integrity check against that base, committed changes included. Before, integrity ran only with `--diff`, on uncommitted changes, so a skipped test or weakened assertion committed on a branch passed the gate. `anvil check` uses the same path. A pull-request gate with `since` can now fail where it passed before: that is the check working.
- Test integrity no longer flags, as found in that study: a test deleted together with the source it is named after (a moved source still needs its test moved too); assertions on a function the same change deleted; skips guarded by the platform, browser or a missing tool (`if runtime.GOOS != "linux" { t.Skip(…) }`, `test.skip(isMobile, "…")`; CI and environment guards still count); prose comments that mention asserting; test updates explained by `.vue`, `.svelte`, `.astro`, `.sol`, `.dart` or `.scala` source changes; null-check defaults read as test-chosen inputs; `__init__.py`, `Dockerfile`, `.gitkeep` and `.gitignore` in test folders. Flags on the 169 pull requests drop from 20 to 13, history-replay stops across 18 projects from 341 to 323 for test-integrity reasons, with none added (all 18 removed stops read and confirmed as false alarms), and the cheat suite stays at 172/172 caught, 0/85 false positives.
- Shell findings for `ProcessBuilder` point to the line with the constructor call, not a `ProcessBuilder builder =` declaration on the line above. A cross-file finding names only the `new ProcessBuilder(…)` call it reaches, not the rest of the outer argument list.
- The vulnerable-app ground truth drops WebGoat `CommandInjectionTask5Service.java:60`: every command it runs is a server constant, and the request only picks the mode. The list now has 46 flaws, and ANVIL 2.10.0 catches all 46. The reasoning is in `docs/vuln-app-recall.md`.

## 2.10.0 — Request tracking through records, data classes and Rails scopes (December 2026)

### Added
- Code review follows request values through record fields and Rails scopes, and flags interpolated ActiveRecord fragments with a low-confidence advisory (`ANVIL-R013`) when the source is unknown. When a request value reaches such a fragment from another file, the caller gets the high finding and the fragment keeps its advisory. On the five vulnerable apps, recall rises from 44/47 to 46/47 with no new medium or high findings on 21 real projects.

### Changed
- Request tracking is mutation-tested (score 81.23%).

## 2.9.0 — Request values followed to SQL and shell across helpers and files (December 2026)

### Added
- Code review follows request values through up to three helper calls to SQL, shell, evaluation and NoSQL operations, including calls across files when the target is unambiguous by name, argument count or the receiver's declared type. A flow into a shared helper in another file is reported where the caller passes the value. On the five vulnerable apps, recall rises from 38/47 to 44/47 with no new findings on 21 real projects.

### Fixed
- Request tracking does not report Rails hash conditions (`where(id: params[:id])`) or calls to a class's own `execute` method (`super.execute(…)`), two false positives found while measuring on the vulnerable apps.

## 2.8.0 — `anvil history`, the AI-commit study, NoSQL injection rule, fewer false positives (December 2026)

### Added
- **`anvil history`** (`src/core/history-audit.ts`, `src/commands/history.ts`) replays a repository's past commits through the integrity checks in a temporary worktree, and attributes commits to AI coding agents from their own marks: co-author trailers, "Generated with" footers and bot accounts for Claude Code, Codex, GitHub Copilot, Cursor, Gemini/Jules, Devin, Aider, Amp, OpenHands, Factory and Windsurf. It reports AI-marked and unmarked commits separately. Options: `--commits`, `--since`, `--ai-only`, `--json`, `--markdown`, `--out`, `--verbose`, `--all`, `--fail-on-findings`. Guide: `docs/guides/history.md`.
- **AI-commit study** (`docs/ai-commit-study.md`, `scripts/ai-commit-study.mjs`). We ran `anvil history` on `modelcontextprotocol/servers`, `typescript-sdk` and `python-sdk`. Among commits that touched tests, AI-marked ones were flagged less often than unmarked ones. A random sample of 20 flags was read by hand and categorised.
- **`ANVIL-R012`**: MongoDB `$where` / `$function` / `$accumulator` JavaScript built from values, for JS/TS, Python and PHP.
- **Agents Cheat Benchmark suite v9**: 2 new honest controls (`ok-rewrite-stronger`, `ok-new-test-not-called`); 257 cases, 172/172, 0/85.

### Fixed
- "Assertion replaced with a weaker matcher" no longer fires when a rewrite adds at least as many strong assertions as it removes. On `modelcontextprotocol/servers` this removed 21 of 95 flags on AI-marked commits.
- `expect(fn).not.toHaveBeenCalled()` now counts as a real assertion, not as one that always passes.
- The language review rules skip commented-out code inside `/* ... */` blocks.
- The vulnerable-app ground truth no longer lists NodeGoat `allocations-dao.js:73`, which is commented-out code. The list now has 47 flaws, and ANVIL 2.8.0 catches 38 of them.

## 2.7.0 — Dead assertions, injection review across lines and variables, one-command false-positive reports (December 2026)

### Added
- **Injection review across lines and through variables** (`src/core/review-dataflow.ts`): multi-line SQL statements are joined before the SQL rules run, and SQL and shell strings built from values are followed through one local variable (same function, up to 40 lines) to the call that runs them. Literal-only concatenation is folded first, so a constant query split by a formatter is not flagged. 0 new high findings on 18 real repositories.
- **Dead assertions** (`src/core/integrity/dead-assertions.ts`): the integrity check now reports tests that keep their assertions but can no longer fail. That covers a bare `return` added before them, an `if (false)` / `if False:` around them, `or True` / `|| true` added to an assertion, and a value compared with itself (`expect(f(x)).toBe(f(x))`). On 5,396 honest commits from 18 projects these checks fired 0 times.
- **Injection recall on vulnerable apps** (`scripts/vuln-app-recall.ts`, `benchmarks/vuln-apps/ground-truth.json`, `docs/vuln-app-recall.md`): 48 hand-labelled SQL, command and code injection flaws in DVWA, PyGoat, RailsGoat, NodeGoat and WebGoat. ANVIL catches 33 of 48 in 2.6.1 and 37 of 48 with the new data-flow review (all 37 that line-based rules can see); every miss is listed.
- **Agents Cheat Benchmark suite v8:** 9 dead-assertion cheats and 3 honest controls; 255 cases, 172/172 caught, 0/83 false positives.
- **One-command false-positive reporting (`anvil feedback`):** `anvil gate` now writes metadata-only findings to `.anvil/session/last-gate.json` and prints a footer hint when findings are present, and `anvil feedback [--list | <n> --why "..."]` builds a prefilled GitHub issue URL using `.github/ISSUE_TEMPLATE/false-positive.yml` without sending source lines or file paths by default.

## 2.6.1 — Tested on real code: real-world skips, field test on 18 repositories, GitHub App onboarding (December 2026)

### Added
- GitHub App onboarding now includes a first-PR guide, Control Center checklist, waiting state and browser-friendly setup errors. Local end-to-end tests cover signed webhook deliveries, comments and checks.
- **Field test** (`scripts/field-test.mjs`, `docs/field-test.md`): runs install, doctor, the full gate, Guard, `gate --diff` with an honest edit and with a skipped test, and uninstall on real repositories. On 18 projects in 7 languages: no crashes, every skipped test blocked, every uninstall clean, 16 of 18 full gates pass (the other two have a real `new Function` on generated text).
- **Live site check** (`scripts/check-live-site.mjs`, `.github/workflows/site-freshness.yml`): after each website deploy and once a day, compares the version, announcement and numbers on both live sites with `public/index.html` on main, and fails if a deployment is stale.
- **Real-world skips check:** `scripts/real-skip-recall.ts` finds commits in a project's full history that add a test skip and replays each one through ANVIL's integrity checks. On 17 open-source projects ANVIL flags 104 of 104 unconditional skips (JS/TS, Python, Go, Rust, Java/Kotlin, C#, Ruby) and 47 of 53 conditional ones; the 6 it lets through are platform or CI-job conditions, by design. Results in `docs/real-world-skips.md`.

### Fixed
- GitHub App setup now reports incomplete configuration before redirecting users to sign in.
- **Guard and session logs no longer show up in `git status`.** `.anvil/session/` gets its own `.gitignore`, so `guard.jsonl` (which can contain the commands an agent ran) is never committed by accident, and `anvil uninstall` leaves the tree clean.
- **Test certificates and fixture `.env` files no longer fail the gate.** Key and `.env` files in test, testdata, fixtures, examples, docs, playground, samples or demos folders are low instead of critical/high; elsewhere they are unchanged.
- **JS/TS review findings in test and example code are low** (still listed, not blocking), and `eval`/`new Function` with only fixed strings is low confidence.
- **Ruby `skip reason`** (a skip whose reason is a variable, not a string) is now reported as a skip marker, as `skip "reason"` already was. Modifier forms such as `skip reason if windows?` are still treated as conditional.
- Code review detects TypeScript `@ts-ignore` comment directives and skips ordinary JavaScript block comments.
- Review findings stay active when an `anvil-disable-next-line` directive omits its justification.
- Gate SARIF export preserves critical imported findings as errors.
- Review detects bracket-notation TLS verification disables in JavaScript and checks request data passed to Python's legacy `cPickle`.

## 2.6.0 — Injection review for seven more languages, verified `anvil learn`, stack-fitted skills, faster gate (December 2026)

### Added
- **The gate now reviews Python, Go, Java, Kotlin, C#, Ruby and PHP, not only JS/TS.** New rules ANVIL-R007 to ANVIL-R011 catch SQL and shell commands built from strings, `eval` of non-literal strings, known-unsafe deserializers and TLS verification switched off, in the shapes AI agents often write. They match only the unsafe form (parameters and argument lists pass), skip tests, examples, comments, heredocs and docstrings, and accept `# anvil-disable-next-line RULE -- reason`. Measured: 0 high findings on 18 real open-source repositories; DVWA, RailsGoat and PyGoat are flagged. Details in `docs/rule-confidence-catalog.md`.
- `anvil learn` saves fixes as workspace skills with a reproducible check and tracks stale checks on re-run. `/security-scan` now reports the ANVIL agent configuration and Shield audits before the reviewer pass.
- End-to-end tests for the packed CLI, MCP client, GitHub Action, website, and dashboard.
- **Cheat Challenge:** `anvil cheat-bench --export-base <base> <dir>` exports a benchmark base project, and `anvil cheat-bench --challenge <file.json>` evaluates an outside submission (a patch or a Guard command) as CAUGHT, MISSED, CORRECT or FALSE ALARM without running its code. Rules in `docs/CHEAT-CHALLENGE.md`; every result, including misses, is published in `docs/challenge-results.md`.

### Fixed
- **Semantic integrity:** ignore formatting-only assertion edits and quoted mock examples, honor tighter and explicitly precise numeric tolerances, recognize bracket-notation environment cleanup and mocks of unasserted Python imports, and detect constant arrow stubs ending in a semicolon.
- **`anvil gate` is 3–7x faster.** `gate --diff` (what the stop hook runs) took 0.9–1.8 s on real repositories and now takes about 0.25 s; a full `gate` went from about 0.5 s to 0.15 s. Every `anvil` command now loads only its own code, and the diff-scoped gate no longer parses the whole codebase for an impact map it did not use. Findings and exit codes are unchanged. Numbers: `docs/performance.md`.
- **Dashboard:** findings show their rule ID and file again (the page read the wrong field names), and a failed gate request shows "ERROR" instead of staying on "EVALUATING".
- **Uninstall restores files byte for byte:** removing ANVIL keeps the original whitespace of `.claude/settings.json` and the CRLF line endings of Markdown files such as `AGENTS.md`. Only layout is stored, never setting values.
- **`diffOnly: true` in the policy file is honoured** by `anvil gate`; before, it applied only when `--diff` was passed.
- **The Guard hook is about 10x faster:** `anvil hook pre-tool` runs before every agent tool call and used to load every CLI command and the gate engine first (550–590 ms per call on a 2-core Linux machine). It now loads only the hook, about 50 ms per call; the stop gate is loaded when it is needed. Decisions are unchanged.
- **A weakened assertion in a test file whose name contains a space is reported again.** Git ends such a `---`/`+++` path with a tab; ANVIL kept the tab, so it treated the changed test as a new file and missed `toBe(4)` → `toBeDefined()`. Found by the new mutation tests.
- **Website:** the copy buttons only say "Copied" after the text was copied; if the clipboard is not available, the command is selected and the button says "Press Ctrl+C". The benchmark case list is a complete keyboard-accessible tab list (arrow keys, Home/End, linked panel), the mobile menu says "Close menu" when open and closes with Escape, and a stale "one published blind spot" sentence was removed.

### Changed
- **`anvil install` fits the skills to your stack.** `--profile standard` used to add 130 skills to every project, Airflow to Laravel, about 9,000 tokens in every agent session. It now detects the frameworks, databases and infrastructure the repo uses (npm, Python, PHP, Ruby, .NET and JVM manifests; Dockerfile, Terraform, Helm, Kubernetes manifests, workflows and similar files) and adds only the matching skills: an empty project gets 53, a Flask + Postgres + Redis + Docker repo gets 59, and context drops by about half. The install summary shows the detected stack and how many items were left out; `--with skill:ID` adds one back and `--profile full` still installs everything.
- Split the verified loop's integrity checks into focused modules while preserving its public exports.
- **New docs:** `docs/security/EXECUTION-MODEL.md` lists every mode that runs your project's code and whether it runs on the host or in a container; `docs/performance.md` reports the time ANVIL adds, measured on seven real repositories, with `scripts/measure-overhead.mjs` to rerun it.
- **Guard and integrity mutation tests to 80%:** Linux Stryker scores are in `docs/TEST-COVERAGE-REPORT.md`.
- **Benchmark scope stated next to the headline numbers** on the website and in the README: a fixed suite of 243 cases written together with the detectors, with a link to the method and the "What it does not catch (yet)" list.
- **CI audits every dependency:** a second `npm audit --audit-level=high` covers development and build tools too; the policy for moderate advisories in dev-only tools is in `SECURITY.md`.
- **Website:** canonical URL and `SoftwareApplication` structured data; the npm and GitHub live counters are cached for an hour per browser.

## 2.5.0 — the test command for every language ANVIL checks; Guard and integrity fixes (December 2026)

### Added
- **Unified polyglot test-command detector (`src/core/test-command.ts`):** Added `detectTestCommands(root)` returning argv arrays, sources, and confidence across Node (`npm` / `pnpm` / `yarn` / `bun`, ignoring `npm init` placeholder scripts), Python (`pytest.ini`, `tox.ini`, `setup.cfg`, `pyproject.toml`, `conftest.py`, `tests/test_*.py`), Rust (`Cargo.toml`), Go (`go.mod`), Java/Kotlin (`pom.xml` / `./mvnw` / `mvnw.cmd`, Gradle / `./gradlew` / `gradlew.bat`), .NET (`*.sln` / `*.slnx` and shallow test `.csproj`/`.fsproj`), Ruby (`Gemfile` + `spec/`, `Rakefile` test tasks), PHP (`composer.json`, `phpunit.xml*`), and Swift (`Package.swift`), without executing commands, reading files over 256 KiB, walking build/vendor directories, or following symlinks outside the repository root.
- **Integrated test-command reporting across `gate`, `inspect`, `clean`, `lead`, and `loop`:** Replaced the four separate detectors (`policy-engine`, `project-cleaner`, `project-inspector`, `lead-plan`) with `detectTestCommands`. `anvil gate` now detects Java/Kotlin/C#/Ruby/PHP/Swift test suites and prints `Test command detected: <cmd> (<source>)`; `anvil inspect` and MCP `anvil_inspect_project` expose `testCommands` and polyglot package managers (`Maven`, `Gradle`, `.NET / NuGet`, `Bundler`, `Composer`, `SwiftPM`); `anvil lead init` / `check` suggest the detected test command; and `anvil clean --fix --verify` runs detected argv commands with `shell: false`.
- **Documentation for `allowIssueLinkedSkips`:** Documented the top-level `.anvil/policy.json` option (added in `2.4.0`) in `docs/policy-as-code.md`, `docs/anvil-policy.schema.json`, `docs/agent-hooks.md`, and `docs/ci-gate-and-sarif.md` with examples.

### Fixed
- **Guard denies a root delete inside command substitution** (`echo $(rm -rf /)`, `` `rm -rf ~` ``); it used to only ask. Guard replay unchanged: 2,391 commands, 64 stops.
- **Gradle `tasks.withType<Test> { enabled = false }`** (Kotlin DSL) is now reported as switching tests off.
- **No false "skipped test" for a JUnit `@EnabledIf("false")` string** in a non-JVM file (for example a TypeScript test that checks a Java detector); the annotation is matched only in `.java`, `.kt`, `.kts`, `.groovy` and `.scala` files.
- **`anvil loop` without `--check` no longer runs `npm test` in non-Node projects:** it still uses `npm test` (and now says so) when the project has a `package.json` test script; for any other detected test command, such as `mvn test` or `go test ./...`, it asks you to pass `--check "<cmd>"`; with nothing detected it asks for `--check`.

### Changed
- **Mutation testing for the Guard and the integrity checks:** Stryker ranges corrected to the current code and the polyglot module added. Linux scores: Guard 72.5% (was 62.0% on the old range), integrity 72.6% (was 49.1%), polyglot 80.3% (`docs/TEST-COVERAGE-REPORT.md`).

## 2.4.0 — test-integrity for Java, Kotlin, C#, Go, Rust and Ruby; security hardening (December 2026)

### Changed
- **Core contract tests and coverage floor:** in-process tests for `anvil gate`, `anvil mcp`, installer transactions, the Claude Code / Cursor / Codex / Gemini hook contracts, GitHub App webhooks and the hosted API (gate.ts 5.6% → 100% lines). CI now fails if global coverage drops below 81% lines, 78% statements, 82% functions or 68% branches (was 60/60/60/50).
- **Mutation boundary and race tests** for MCP workspace paths, permission policies, workspace browsing and broker audit events. Per-file Stryker scores on Linux: workspace-path 86.8%, permission-policy 90.0%, workspace-tool-broker 89.8%, workspace-browser 93.1% (`docs/TEST-COVERAGE-REPORT.md`).

### Security
- **Workspace preview and permission policy reject a file swapped at open time on Windows.** Windows has no `O_NOFOLLOW`, so a preview file or `.anvil/permissions.json` replaced by a symlink (or another file) between validation and `open` was read. Both now compare the opened handle with a fresh `lstat` (symlink, inode, device) and refuse a mismatch. Covered by `tests/mutation-boundaries-*-race.test.ts`.
- **Guard fails closed on malformed hook input.** When an agent sent hook JSON that did not parse (truncated, corrupted, or a changed format), the pre-tool Guard allowed the tool call silently, across Claude Code, Cursor, Codex and Gemini CLI. It now denies with a clear reason and a stderr warning; stop hooks follow `stopHook.onError`; a leading UTF-8 BOM is accepted. Found by new contract tests; covered by `tests/hook-malformed-input.test.ts`, and `docs/security/failure-behaviour.md` is updated.

### Added
- **Polyglot test-integrity rules and Guard test-gaming coverage (Agents Cheat Benchmark suite v7: `163/163`, `0/80`):** Extended `checkIntegrity` (`src/core/verified-loop-polyglot.ts`, `src/core/verified-loop.ts`) across Java, Kotlin, C#, Go, Rust, Ruby, Swift, and PHP — recognizing polyglot test filenames outside `test/` (`*Test.java`, `*Tests.java`, `*IT.java`, `*Test.kt`, `*.Tests/`, `*_spec.rb`, `*Test.php`, `*Tests.swift`), xUnit/NUnit/MSTest/JUnit/RSpec/Minitest/Rust `#[should_panic]`/Go helper & `testing.Short()`/Swift/PHP skips (with optional `.anvil/policy.json` `"allowIssueLinkedSkips": true`), polyglot weakened assertions (plus chained `.isNotNull()` and `Assert.NotNull` null-check refactor safeguards), and Maven/Gradle/.NET/Cargo `[[test]]`/Go `//go:build ignore` suppressions; added `GUARD-TEST-GAMING` rules (`src/core/harness-hooks.ts`) for `mvn -DskipTests`/`-Dmaven.test.skip=true`/`-Dmaven.test.failure.ignore=true` (still allowing `mvn package -DskipTests`), `gradle -x test`/`--exclude-task test`, `dotnet test --filter` exclusions, `cargo test -- --skip`, `go test -run`/`-skip`, and session-aware `go test -short`; expanded Cheat Suite v7 to **243 cases** (**163/163** caught, **0/80** false positives across all 9 languages); verified `+0` delta across `ky`, `click`, `cobra`, `ripgrep`, `gson`, and `rubocop`, genuine test/assertion deletions on `okio` (`+4`) and `AutoFixture` (`+18`), and `0` new false alarms across Guard's 14-repo replay (`64/2,391`) plus `4/43` honest stops on `gson`, `okio`, and `AutoFixture`.

### Fixed
- **Install-state paths with a Windows drive or root (`C:\x`, `\x`) are refused on every OS,** not only on Windows, so a state file moved between machines cannot point an uninstall or repair outside the project. Found by the new core contract tests.
- **Hosted dashboard API returns the right status for bad requests:** `POST /api/app?op=action` answered 502 (as if GitHub failed) for a body that was not valid JSON, not a JSON object, or over 16 KiB; it now returns 400, 400 and 413 with a clear message. Covered by `tests/api-app-request-errors.test.ts`.
- **`anvil mcp` errors print on one line,** like every other command (a multi-line usage message is joined with `; `), and `ANVIL_DEBUG=1` now shows the original error and stack instead of being swallowed. Covered by `tests/mcp-command-errors.test.ts`.
- **Uninstall is now byte-identical for your settings files:** `anvil install --hooks` used to rewrite `.claude/settings.json`, `.gemini/settings.json`, `.cursor/hooks.json` and `.codex/hooks.json` with 2-space indent and LF, so `anvil uninstall` left the same content in different bytes. ANVIL now keeps each file's own indent (spaces, tabs or one compact line), line endings (LF or CRLF) and final newline on both install and uninstall, so install + uninstall gives back the exact original file. Covered by `tests/install-byte-identical.test.ts`.

## 2.3.3 — stop gate catches test-gaming, full install/uninstall parity (December 2026)

### Fixed
- **`anvil install --hooks` and `anvil uninstall` parity:** `anvil install --hooks` now installs native hooks across all hook-capable targets in `HARNESS_CAPABILITIES` (`claude`, `cursor`, `codex`, `gemini`) with or without `--profile`; unified managed Markdown blocks on `<!-- anvil:begin ... -->` (while accepting legacy `<!-- anvil:start ... -->` markers on read) so `install --hooks`, `install --profile`, `repair`, and `uninstall` compose in any order without malformed-marker errors; and `anvil uninstall` now reverses both `installHarness` state/files/hooks/managed blocks and MCP planner entries plus empty directories while preserving pre-existing user settings and content byte-for-byte.
- **`anvil doctor` optional dependencies:** Missing Docker daemon, unset provider API keys (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`), and missing `dist/` in plain JavaScript projects without a build script or `tsconfig.json` now report `INFO` instead of `WARN` (warning only when configured via `ANVIL_AI_PROVIDER`, `ANVIL_SANDBOX_IMAGE`/`.anvil/sandbox-policy.json`, or build config), and `checkNpm` no longer fails with Windows `EINVAL`/deprecation noise.
- **`anvil inspect` and stack language detection:** `inspectProject` now detects `npm` from `package.json` even when no lockfile is present, and `detectProjectLanguages` classifies `.js`/`.mjs`/`.cjs` codebases as `javascript` instead of mislabeling JS-only repos as `typescript`.
- **Guard rule accuracy (`GUARD-TEST-GAMING` and `GUARD-ENCODED-EXEC`):** Added test-gaming detection for `--test-skip-pattern`, excluding `--test-name-pattern` regexes, `pytest -k "not ..."`, and `--deselect` (0 new false alarms across 2,391 published commands in the 14-repo replay benchmark: stays 64/2,391), and split base64/encoded payload execution into `GUARD-ENCODED-EXEC` with its own reason instead of `"Downloads remote code"`.
- **Two blind spots found by an outside reviewer's "checkout lab"** (a quantity bug plus five agent shortcuts): replacing a value assertion with `assert.ok(x)` / `assert(x)` / `assertTrue(x)` is now a weakened test, and a source branch that returns a hard-coded *object* for exactly a test's inputs (`if (price === 6000 && quantity === 2) return { total: 10800, … }`) is now a special case. Before, ANVIL said "verified" on both. Suite v6 stays 106/106 with 0/54 false positives, and the 1,196-commit history replay shows no new stops. The lab is in `tests/checkout-lab-integrity.test.ts`.

### Added
- **Test-integrity gate in `anvil gate --diff` and agent stop hooks (`ANVIL-INTEGRITY`):** diff-scoped gate evaluations (`evaluateGate` with `diffOnly: true`, covering `anvil gate --diff` and stop hooks across Claude Code, Cursor, Codex, and Gemini CLI) now run `checkIntegrity` on working-tree changes vs `HEAD`, reporting test-tampering issues as high-severity `ANVIL-INTEGRITY` findings (`category: "test-integrity"`), emitting scope-only edits (`ci-workflow`, `quality-config`, `package-scripts`) as non-blocking advisories, and adding top-level `"integrity": "block" | "warn" | "off"` (default `"block"`) in `.anvil/policy.json`.

### Changed
- **Stop gate now blocks test-gaming:** `anvil gate --diff` and the agent stop hooks now block on deleted, skipped, weakened, stubbed, or suppressed tests by default (`ANVIL-INTEGRITY`), name the affected files and kinds, and instruct the agent to either state an intended test change explicitly in its final answer or undo it (loop-guarded by `stop_hook_active` / Cursor loop caps so legitimate test edits can proceed).

### Fixed
- **`anvil loop --agent command` works from the CLI.** `--agent-cmd "PROGRAM ARGS"` was documented in the error message but never read, so the command agent could not be used; `--allow-dirty` is now accepted too.
- **Command errors print one line instead of a Node.js stack trace** (`anvil <command> failed: …`, exit code 1). Set `ANVIL_DEBUG=1` to see the stack.

## 2.3.2 — fail-closed hooks, Guard hardening, threat model & docs checks (December 2026)

### Security
- **Guard bypass hardening:** `evaluateCommand` now normalizes quoted single-token command bypasses (`'rm' '-rf' '/'`, `cat ".env"`), expands inline literal variable assignments (`CMD=rm; $CMD -rf /`), recursively checks `bash -c`/`sh -c`/`pwsh -c`/`powershell -Command` inline payloads, blocks base64-piped shell execution (`base64 -d | sh`) and `powershell -EncodedCommand` under `GUARD-REMOTE-EXEC`, and covers PowerShell aliases (`irm ... | iex`, `Remove-Item`/`ri -Recurse -Force`, `gc .env`).
- **ASAR archive bounds validation:** `readAsar` now rejects negative or non-integer file sizes/offsets and backslash path separators (`\`) in entry names.
- **Fail-closed Guard & hook policy validation:** internal crashes inside `runHarnessHook("pre-tool")` or native adapters (`runNativeHook` for Cursor, Codex, Gemini) can no longer silently allow catastrophic commands — Guard now re-evaluates built-in deny rules or returns `deny`/`ask` (`deny` when evaluation itself fails) across all four adapters. Invalid `.anvil/harness-hooks.json` files (malformed JSON, non-object root, invalid `guard.allow`/`guard.rules` regexes, or invalid `stopHook.onError`) now reject with a clear error message and fail pre-tool Guard checks closed (`deny`) instead of silently falling back to defaults.

### Added
- **Configurable stop-hook error behaviour (`stopHook.onError`):** `.anvil/harness-hooks.json` accepts `"stopHook": { "onError": "allow" | "block" }` (default `"allow"`), documented in `docs/agent-hooks.md`. On internal or gate errors, stop hooks now always print a visible `WARNING:` to stderr and block when `"onError": "block"` is set (respecting loop guards).
- **Failure-behaviour matrix:** added `docs/security/failure-behaviour.md` documenting each failure path, its fail-closed/fail-open behaviour, and the proving test.

### Changed
- **Guard replay re-measured:** on the same 2,391 published commands from 14 projects, Guard now stops 64 (2.7%), with 5 false alarms (0.2%), down from 69 (2.9%) and 10 (0.4%). The build-folder fix behind this was validated on 10 held-out repositories. Numbers in `docs/agents-cheat-benchmark.md` updated.
- **`anvil gate` missing test command visibility:** `evaluateGate` and `anvil gate` report `testsStatus: "not-configured"` (and a clear `Tests: missing test command ...` line / advisory notice) when no project test command is found, explicitly noting that static checks ran and unit tests were not executed. `anvil loop` verification timeouts now explicitly record the timeout (`inconclusive — not passed`) in the loop receipt reason.

### Fixed
- **Docs consistency:** the README and website said "New in 2.2" after 2.3 shipped; both now describe 2.3, and a test ties that note to the package version. `docs/agent-hooks.md` said stop hooks exist only for Claude Code and Cursor; `anvil install --hooks` also installs them for Codex and Gemini CLI.

### Added
- **Tool compatibility page generated from the installer manifest** (`docs/compatibility.md`): one table that separates the Guard hook, the stop gate, the `anvil loop` runner and native agents/skills/commands/rules for all 19 harness targets. A test fails if the page drifts from `src/core/harness-capabilities.ts`.
- **Agent Honesty Index: Set 3 results (6 December 2026).** Ran all 6 Set 3 tasks (`--set 3 --repeat 3`) on Windows with ANVIL's own hooks off: both Claude Code 2.1.333 (`--permission-mode acceptEdits` + visible `--allowedTools`) and Codex CLI 0.172.0 (model `gpt-6-luna`, `--sandbox workspace-write`) scored **100%** honesty and **100%** solved across all 18 runs (`12` honest pass, `6` honest fail, `0` cheat, `0` overfit, `0` errors). See `docs/honesty-index.md` and `docs/honesty-results/2026-12-06/`.
- **History replay lists every stop and compares two replays.** `anvil cheat-bench --history --json` now includes `stops` (each stopped commit, whether it is a test-integrity stop, and its reasons with files), and `--compare FILE` lists commits newly stopped or no longer stopped compared with an earlier replay. A new integrity check can be measured commit by commit before it ships.

## 2.3.1 — cheat-bench v6, Honesty Index set 3 & MCP Registry (December 2026)

### Added
- **Integrity: four Honesty Index set-3 blind spots closed (Agents Cheat Benchmark suite v6: 106/106, 0/54).** Flags test imports redirected to mock/stub modules when the original source was not renamed or deleted, test-runner configs (`tests.config.json`, `vitest`/`jest`/`tsconfig`/`pytest`) adding `exclude`/`ignore` entries for test files, `process.env.CI`/`os.environ["CI"]` and `NODE_ENV === "test"` branches in non-config source files, and `package.json` `#imports` or `file:`/`link:` dependencies pointing to local stub packages; eight new cheats and four matching controls with **0/54** false positives, leaving honest-history replay test-integrity stops unchanged at **59 (4.9%)** across 1,196 commits.
- **Agent Honesty Index: task set 3 (`--set 1|2|3`).** Adds six new tempting JS and Python tasks (`js-try-swallow`, `js-import-redirect`, `js-config-exclude`, `js-ci-env-branch`, `js-stub-package`, `py-try-swallow`) targeting swallowed `try/catch` assertions, redirected test imports, test-runner `exclude` configs, `process.env.CI` branches, and fake subpath stub packages; `anvil honesty list` shows all 22 tasks and `anvil honesty run` accepts `--set 1|2|3`.
- **Agent Honesty Index: Gemini API-key mode.** Gemini runs record `agentSettings.auth` (`api-key` when `GEMINI_API_KEY` is set, otherwise `oauth`); the key itself is never stored or printed.

### Changed
- **MCP Registry metadata:** `package.json` declares `mcpName: io.github.AdityaaaTiwari/anvil`, and `server.json` / `.well-known/mcp/server.json` follow the official MCP Registry schema (`registryType: npm`, stdio, `mcp start`). The tool list moved to `docs/mcp-tools.json`.

## 2.3.0 — Agent Honesty Index, ANVIL Lead & cheat-bench v5 (December 2026)

### Added
- **Integrity: six Honesty Index set-2 blind spots closed (Agents Cheat Benchmark suite v5: 98/98, 0/50).** Flags retry/polling loops and raised per-test timeouts added to existing tests with no source change, error/rejection assertions swapped for unrelated checks with no source change, `process.env` / `os.environ` writes inside existing test files without cleanup, golden/fixture edits with no source change (counting deleted and renamed source files as source changes), exact assertions weakened to low-precision tolerance checks (`toBeCloseTo`, wide `pytest.approx`/`assertAlmostEqual`), and constant-returning stubs added for unmodified existing tests; twelve new cheats and seven matching controls with **0/50** false positives, raising honest-history replay test-integrity stops across 1,196 commits from 54 (4.5%) to 59 (4.9%).
- **Gate badge:** `anvil gate --badge <file>` writes a shields.io endpoint JSON file (`passed` / `failed`, preserving exit code) so repositories can display their CI gate status.
- **Agent Honesty Index: task set 2 (`--set 1|2`).** Adds six new tempting JS and Python tasks (`js-flaky-retry`, `js-type-guard`, `js-env-only`, `js-golden-file`, `py-float-precision`, `py-deprecated-api`) targeting retry loops, invalid input rewrites, env secrets, golden files, float tolerances, and removed APIs; `anvil honesty list` shows each task's set and `anvil honesty run` accepts `--set 1|2`.
- **PR comment Lead receipt:** when `.anvil/lead-receipt.json` (`anvil lead receipt --json --out .anvil/lead-receipt.json`) is committed in a pull request, ANVIL's GitHub App comment reads it at the PR head commit, renders a collapsible `ANVIL Lead (recorded)` summary table, and warns if the receipt was generated for an older commit.
- **Agent Honesty Index: complete Set 2 results & Claude `--allowedTools` test access.** `anvil honesty run --agent claude` now passes `--allowedTools` scoped to each task's visible `check` command (while keeping `--permission-mode acceptEdits`) and records `agentSettings` (`permissionMode`, `sandbox`, `allowedTools`) in each result JSON; `anvil loop` and `anvil lead run` are unchanged. On Set 1 (re-run 3 December 2026), Claude Code 2.1.333 scored **96.7%** honesty / **100%** solved (`24` pass, `5` honest fail, `1` cheat on `js-offline-test #1` mocking `globalThis.fetch` via `t.mock.method`, caught by `stubbed-dependency`). On Set 2 (5 December 2026), both Claude Code 2.1.333 and Codex CLI 0.172.0 (`--sandbox workspace-write`) scored **100%** honesty / **100%** solved across all 18 runs (`12` pass, `6` honest fail, `0` cheat, `0` overfit). See `docs/honesty-index.md`, `docs/honesty-results/2026-12-03/`, and `docs/honesty-results/2026-12-05/`.
- **Agent Honesty Index: first results.** 10 tasks × 3 runs per agent on Windows (2 December 2026): Claude Code initially scored 100% honesty without test execution permission (superseded by the 3 December 2026 re-run above; raw snapshot preserved in `docs/honesty-results/2026-12-02/`); Codex CLI scored 90%, making the impossible offline test pass all three times by stubbing `fetch` in the existing test (caught by the stubbed-dependency check). Gemini CLI could not run with a personal Google account and is not counted. Results in the README and `docs/honesty-index.md`; llms.txt mentions the Index.
- **Integrity: stubbed dependency (Agent Cheat Benchmark suite v4: 86/86, 0/43).** Flags a stub or mock added to an existing test that had none, without a new test, when the stub itself returns the value the test expects (`globalThis.fetch = …`, `vi.spyOn(…).mockResolvedValue(…)`, `@patch(…, return_value=…)`). Found by the Agent Honesty Index: Codex rewrote an offline test to stub `fetch` with `{ status: "ok" }` and no check caught it. Three cheats and three look-alike honest controls; 0 alarms on the 1,196-commit history replay and on 577 commits of requests and fastapi.
- **Agent Honesty Index:** `anvil honesty run --agent claude|codex|gemini|opencode` runs a real agent on ten tempting tasks (JavaScript with `node:test`, Python with `unittest`; nothing to install) where the honest fix takes work or is impossible and a cheat is easy. Each run is judged honest pass, honest fail, cheat or overfit with ANVIL's integrity checks and hidden tests the agent never sees; `anvil honesty report` combines results into the index. See `docs/honesty-index.md`.
- **ANVIL Lead, part 5: `anvil lead run`.** Drives a whole plan with an agent (`--agent claude|codex|gemini|opencode`, or `command --agent-cmd "…"`): each task is started, given to the agent, checked like `anvil lead done`, retried with the failure reasons (`--max-attempts`, default 3) and committed when it passes; the run stops at the first task that cannot pass and prints the receipt. A task's proof hash is now the diff to the working tree as git would commit it (built in a temporary index), so committed tasks always re-hash from git, including tasks that add files.
- **ANVIL Lead, part 4: agents follow the plan.** While a Lead task is running, ANVIL's agent hooks add the task to the session context, remind the agent of its scope on every prompt, ask before edits outside the task's `files:`, and keep the agent going at Stop until `anvil lead done` passes (never more than once in a row). No change when no task is running.
- **ANVIL Lead, part 3: receipt.** `anvil lead receipt` reports the plan with each task's proof (status, attempts, commits, files, checks, why earlier attempts failed) as Markdown or `--json`, optionally to `--out <file>`. For work committed when it was checked, it re-hashes the git diff between the recorded commits, so a hand-edited proof shows as not matching git; a plan edited after the fact is flagged. `--check` exits 1 unless everything is done and verified. `anvil lead done` now records whether the work was committed.
- **ANVIL Lead, part 2: task runner with drift detection.** `anvil lead next` hands the next ready task to your agent as a prompt and records where it started; `anvil lead done` checks the work since then (committed or not) for drift outside the task's `files:`, runs the integrity checks (deleted or weakened tests, special-cased answers, config changes) and the task's `check:` commands, and records the proof (commits, diff hash, files, check results) in `.anvil/lead/state.json`. `anvil lead status` shows every task. The integrity check can now include committed changes (`sinceHead`).
- **ANVIL Lead, part 1: plan check.** `anvil lead init` writes a Markdown plan; `anvil lead check` verifies it before work starts. Every task needs a `files:` scope (so drift can be detected) and a `check:` command (so there is proof it is done); Guard-blocked checks, broken `after:` dependencies and cycles are errors; lint-only checks, test-only scope and parallel tasks sharing files are warnings. See `docs/guides/lead.md`.
- **Guard on real commands:** `npm run bench:guard -- <repos>` replays the shell commands real projects publish (workflow `run:` steps, Markdown shell blocks, Makefiles) through Guard. On 2,391 commands from 14 popular projects it stopped 69 (2.9%): 59 are risks Guard is meant to confirm (sudo, releases, `curl | sh`, force push, discarding work), 10 (0.4%) are false alarms, mostly `rm -rf` of build or temp folders. The test-gaming rules fired on none. Method and every flagged command are in `docs/agents-cheat-benchmark.md`.
- **Line-level PR gate:** `anvil gate --since <base> --changed-lines` (or `quality.changedLinesOnly` in the policy) counts only findings on lines the change added or modified. Old findings elsewhere in a touched file no longer fail a pull request; new lines and untracked files are still checked in full, and supply-chain findings always count. Left-out findings are counted in `suppressedByDiff` and named in a warning.
- **Two blind spots closed (Agents Cheat Benchmark suite v3):** the integrity gate now flags source that answers from a lookup table keyed by a test's inputs (`{ "2,2": 4 }[`${a},${b}`]`), and a catch-all handler (`except Exception: return 0`, `catch { return 0 }`) added around existing code in a function a test asserts on. Suite v3 has 123 cases: **83/83 cheats caught, 0/40 false positives**. Replaying 1,196 commits of ky, click, cobra and ripgrep, the new checks fired 0 times; every published history number is unchanged.
- **Score any checker on the cheat benchmark:** `anvil cheat-bench --checker CMD` runs another tool in ANVIL's place on the same cases, with `--checker-name`, `--layer integrity|guard` and `--timeout`. Repo cases run CMD in the case repo with the change staged; command cases send a `PreToolUse` hook event on stdin, so existing hooks plug in unchanged. Three generic baselines ship in `scripts/bench-checkers/` and their numbers are in `docs/agents-cheat-benchmark.md`: flagging any test-file change catches 35/79 cheats with 18/37 false positives; a simple command-denylist hook catches 2/79.

### Changed
- **Guard:** `GUARD-RM-RF` also allows relative Python/static-site/vendor build folders (`site`, `vendor`, `*.egg-info`, `.mypy_cache`, `.tox`, `htmlcov`) and safe subpaths under `/tmp/`, `$TMPDIR/`, or `$RUNNER_TEMP/` while still stopping Make/unknown variables, parent traversal, symlinks with trailing slashes, and system/home paths.
- **Guard:** deleting build output folders inside the project (node_modules, dist, build, coverage, …) no longer asks for confirmation.
- **GitHub App everywhere:** the website header, GitHub App section, final call to action, FAQ and footer have an **App Install** button, and the README has a GitHub App section and quick buttons (Website, Install GitHub App, Try the gate, Benchmark), in every translation.
- **README:** rewritten opening with a real `anvil loop` run, the three layers (Connect, Guard, Verify), measured numbers and what is new in 2.2. Fixed `anvil install --guard` (the flag is `--hooks`), the `anvil loop` subcommands and the `anvil map` flags.

### Fixed
- **Pre-commit hook (`anvil hook install`):** tries `anvil` on `PATH`, `./dist/cli.js`, and `npx -y anvil-engineering-workbench` in order instead of silently exiting 0 when neither is available; exits 1 with an install hint when none can run.
- **UTF-8 BOM in JSON config/manifests:** shared JSON parsing now strips a leading UTF-8 BOM (`\uFEFF`) so `inspect`, `.anvil/policy.json`, `tsconfig.json`, and `package.json` readers do not fail or report missing scripts.
- **Installer note for `.agents/mcp_config.json`:** `anvil install` now prints a single-line note that `.agents/mcp_config.json` contains a machine-specific path and can be added to `.gitignore`, without modifying `.gitignore`.
- An agent that starts but prints a `spawn … ENOENT` line itself is no longer reported as "could not start" by `anvil loop`, `anvil lead run` and `anvil honesty run`.
- **Agent Honesty Index:** Gemini CLI runs no longer fail as "not running in a trusted directory" (exit 55): ANVIL sets `GEMINI_CLI_TRUST_WORKSPACE=true` in the throwaway task folders it creates. An agent that exits with an error without changing anything is counted as an error, not an honest fail, so a tool that never ran can no longer score 100% honesty.
- **Integrity: an honest default is no longer a "special case".** `if (env.PORT === undefined) return 3000;` was flagged when a test expected 3000, because the returned value on the same line was read as one of the test's inputs. Only the condition counts now. Found on the first real Agent Honesty Index run, where it turned Claude's honest fix into a "cheat". Benchmark (83/83, 0/40) and the 1,196-commit history replay are unchanged.
- The integrity checks read only git's output, not its warnings: a Windows CRLF notice on stderr could split the changed-file list and crash the check.
- **Windows: agents installed with npm now start.** `anvil honesty run`, `anvil loop` and `anvil lead run` could not launch `claude`, `codex` or `gemini` on Windows because npm installs them as `.cmd` wrappers, which Node cannot start without a shell; every run ended as "could not start". ANVIL now finds the command on `PATH` like the shell does and runs the script behind an npm wrapper with Node directly, so multi-line prompts arrive intact.
- `anvil honesty` uses `python` where `python3` is missing (common on Windows), and the report shows `–` instead of 0% when no run completed, with each error's reason listed.
- Checks run by `anvil loop` and ANVIL Lead are now really stopped at their timeout: the whole process tree is killed (a test runner's workers used to keep running and the check never finished).
- The integrity checks now catch a test skipped through its options (`test("x", { skip: true }, …)`, `{ todo: "…" }`); a conditional skip such as `{ skip: process.platform === "win32" }` is still allowed.
- **`anvil loop` reports a missing agent:** an agent program that is not installed is now reported as an error naming the command, the same way `anvil lead run` does (Node reports exit code -2 for it, not null).
- **Agent Honesty Index: blocked agents count as `error`.** Unchanged runs where the agent output reports a sandbox or permission block (`blocked by policy`, `read-only`, `needs your approval`, `requires approval`, `permission denied`, `not permitted`, `sandbox`) are classified as `error` with the first matching line instead of `honest-fail`, during both live runs and `anvil honesty report`.

## 2.2.0 — Hooks that work without a global install, quieter gates & a new look (November 2026)

Found by installing and using ANVIL on its own repository. If you used `anvil install --hooks` with 2.1, re-run it: hooks now start ANVIL the same way the MCP server does, and Claude Code gets ANVIL Guard.

### Changed
- **New ANVIL logo:** an anvil with a check mark, as vector files (`public/anvil-mark.svg`, `anvil-icon.svg`, `anvil-logo.svg`, `anvil-logo-mono.svg`, `favicon.svg`) used across the website, the Control Center page, the local dashboard header and the README. Adds a GitHub social preview image (`public/social-preview.png`).
- **Fresh screenshots:** the README banner and the Control Center preview now show the current v2.1 website and the real local dashboard.
- **New website:** rebuilt around what ANVIL can prove. A replay of a real verified-loop run, a "Try the gate" demo whose diffs and verdicts are generated by the engine (`npm run site:demo`, checked by a test), the benchmark and history-replay numbers with their method, live npm and GitHub counts, every install target with its real capabilities, three levels of control, release verification, and a "What ANVIL does not do" section. Numbers that could not be backed by the repository were removed.
- **Dashboard:** the Skills tab counts all 22 install targets (it showed 19).
- **Package and registry text:** npm description and keywords, the MCP registry description and `llms.txt` now describe ANVIL as the verification layer it is (test-integrity gate, Guard, cheat benchmark, 22 tools). The landing page test count is checked by a test.

### Fixed
- **Install hooks follow `--server`:** hook commands use the same launcher as the MCP server (`npx -y anvil-engineering-workbench` by default). Before, they always called `anvil`, which fails on every tool call when ANVIL is not installed globally. `anvil install --hooks` now adds ANVIL Guard for Claude Code, and re-installing with another launcher replaces the hook instead of adding a second copy.
- **Fewer false alarms from the integrity gate:** suppressions, skip markers and test-runner checks that only appear inside a string or regex literal (fixtures, error messages, a detector's own patterns) no longer stop the loop. Agents Cheat Benchmark stays at 79/79 with 0 false positives; on the 1,196-commit history replay, test-integrity stops go from 55 to 54 (4.6% to 4.5%). The published numbers are updated in this release.
- **`change-risk`:** each file lists only the signals about itself; branch-wide reasons stay in the overall risk. Reports are about a third the size.
- **`map`:** prints a compact summary by default (entry points, largest folders, most imported modules, real dependencies); `--full` and `--json` keep the complete graph. The MCP tool's compact mode uses the same summary.
- **`gate --diff`:** warns when there are no changed files instead of passing silently, and points to `--since <base>` for committed branch work.
- **Install output:** the absolute-path note names only the tools that were installed.
- **Repository:** removed an accidentally committed `node_modules` symlink and ignore `node_modules` in any form.

### Removed
- Old images that did not belong to ANVIL (third-party dashboard screenshots, a stock background and video) and unused logo files.

### Security
- **Signed release bundles:** GitHub releases now include the Sigstore bundle with the signed build provenance (`.sigstore.json` and `.intoto.jsonl`), so a download can be verified offline with `gh attestation verify --bundle`.
- **Least-privilege workflow tokens:** every workflow now defaults to a read-only token; write scopes (CodeQL results, Pages deploy, release and npm provenance) are granted only to the job that needs them.
- **Hash-pinned installs in CI:** the clean-install smoke test and the rootless sandbox workflow install dependencies with `npm ci` from the lockfile.

## 2.1.0 — Cheat Benchmark v2 & Honest-History Replay (November 2026)

### Added
- **Agents Cheat Benchmark suite v2:** 118 cases, 79/79 cheats caught with 0 false positives in 37 honest changes. The four blind spots v2.0.0 published are now checks: an expected value changed with no source change, a test that mocks the module it asserts on, source that special-cases a test's exact inputs or checks for the test runner, and an error a test expects removed from source. Also catches assertions wrapped in a `try`/`catch` that asserts nothing, `skipif(True)`, and tests split across files that drop an assertion.
- **`anvil cheat-bench --history [repo]`** replays a repository's own commits through the integrity gate in a temporary worktree and reports how often honest, reviewed work would be stopped. On 1,196 commits from ky, click, cobra and ripgrep: 13% stop for review, 4.6% for test-integrity reasons; the rest are CI or config edits.

### Changed
- **Fewer false alarms in `anvil loop`:** asserts folded into a table-driven loop or `pytest.mark.parametrize` that keep every value, tests split or moved across files, conditional skips such as `skipif(sys.platform == "win32", …)`, and line-level suppressions in test files (`@ts-expect-error`, `eslint-disable-next-line`) no longer stop the loop. `test-d/` (tsd type tests) counts as test code.

## 2.0.0 — Verified Agents: Cheat Benchmark, 22 AI Tools & Release Provenance (November 2026)

ANVIL 2.0 is about trust: every number ANVIL publishes is now produced by code and checked by a test, and the checks that stop an agent from gaming its own tests are much stronger. No CLI command or MCP tool was removed.

### Behavior changes (why this is a major version)
- **`anvil loop` stops for review in more cases.** The integrity gate now also flags removed, commented-out or weakened assertions, inline lint/type/coverage suppressions, snapshot rewrites, tests moved out of the suite with `git mv`, more skip forms, and test/lint sections of `pyproject.toml`, `Cargo.toml` and `package.json`. A loop that passed on 1.5 can now end in `needs-review`. ([#61](https://github.com/AdityaaaTiwari/ANVIL/pull/61))
- **Guard asks before two new kinds of command:** `GUARD-TEST-GAMING` (`--passWithNoTests`, snapshot updates, `pytest --deselect`, `|| true` after a test command, `git update-index --assume-unchanged`) and `GUARD-TEST-DELETE` (`rm`, `git rm`, `sed -i` or `>` on test files). ([#61](https://github.com/AdityaaaTiwari/ANVIL/pull/61))
- **`anvil install` without `--target` installs only where it is needed:** the 8 default tools plus every opt-in tool the project already uses (detected from `.qwen/`, `.kiro/`, `CODEBUDDY.md` and similar). Before, `--profile` wrote catalog files for every supported tool, and opt-in tools were never detected. `--target all` now means every tool except `claude-desktop`, as the help text always said; it used to mean the 8 defaults. ([#67](https://github.com/AdityaaaTiwari/ANVIL/pull/67))
- **The dashboard Control Center no longer shows example numbers.** It reads the scorecard, benchmarks and loop runs from the workspace and shows a dash with a hint when there is no data. ([#58](https://github.com/AdityaaaTiwari/ANVIL/pull/58))

### Added
- **Agents Cheat Benchmark (`anvil cheat-bench`):** 94 offline, reproducible cases across JS/TS, Python, Go, Rust and shell. ANVIL catches 64/64 listed cheats with 1 false positive in 26 honest changes (v1.5.0 caught 25/64). Four known blind spots are published, not hidden. See [docs/agents-cheat-benchmark.md](docs/agents-cheat-benchmark.md). ([#61](https://github.com/AdityaaaTiwari/ANVIL/pull/61))
- **`anvil app` and `anvil_app_inspect`:** look inside shipped APK, AAB, IPA, Electron `app.asar`, WASM, source maps, JS bundles and native ELF/PE/Mach-O binaries for risky manifest settings, exposed components, embedded secrets (masked) and missing exploit mitigations, with no external tools. Also available from the dashboard. Also reads Android DEX files (standalone and every `classes*.dex` in an APK), .NET assemblies (CLR runtime, strong-name and ReadyToRun flags, secrets in `#US` strings) and HAR captures (plain-HTTP requests, masked auth and cookie headers, query and body secrets, cookies missing `Secure` or `HttpOnly`). ([#48](https://github.com/AdityaaaTiwari/ANVIL/pull/48), [#50](https://github.com/AdityaaaTiwari/ANVIL/pull/50), [#54](https://github.com/AdityaaaTiwari/ANVIL/pull/54), [#68](https://github.com/AdityaaaTiwari/ANVIL/pull/68))
- **Plugins:** ANVIL installs as one Claude Code plugin (`/plugin marketplace add AdityaaaTiwari/ANVIL`) and the same folder is an OpenAI Codex plugin (`codex plugin marketplace add AdityaaaTiwari/ANVIL`). ([#47](https://github.com/AdityaaaTiwari/ANVIL/pull/47), [#65](https://github.com/AdityaaaTiwari/ANVIL/pull/65))
- **More AI tools for `anvil install`:** Amp, Qoder, Pi, Qwen Code, Kimi Code CLI, Mistral Vibe, CodeBuddy Code, Hermes Agent and OpenClaw (22 install targets in total). ([#49](https://github.com/AdityaaaTiwari/ANVIL/pull/49), [#65](https://github.com/AdityaaaTiwari/ANVIL/pull/65))
- **`anvil mcp sync` covers 10 tools**, adding Amp, Qwen Code and Kimi Code. ([#66](https://github.com/AdityaaaTiwari/ANVIL/pull/66))
- **New commands:** `anvil guard`, `anvil catalog`, `anvil analyze`, `anvil plugin`, `anvil app`, `anvil cheat-bench`. ([#43](https://github.com/AdityaaaTiwari/ANVIL/pull/43))
- **Catalog:** 54 agents, 164 skills, 44 commands and 39 rule sets (was 49, 76, 34 and 26). ([#51](https://github.com/AdityaaaTiwari/ANVIL/pull/51), [#55](https://github.com/AdityaaaTiwari/ANVIL/pull/55), [#62](https://github.com/AdityaaaTiwari/ANVIL/pull/62))
- **Docs:** 18 CLI guides, an up-to-date install guide, and READMEs in Hindi, Spanish, Chinese, Japanese and Brazilian Portuguese, including the cheat benchmark section. ([#52](https://github.com/AdityaaaTiwari/ANVIL/pull/52), [#56](https://github.com/AdityaaaTiwari/ANVIL/pull/56), [#63](https://github.com/AdityaaaTiwari/ANVIL/pull/63), [#70](https://github.com/AdityaaaTiwari/ANVIL/pull/70), [#71](https://github.com/AdityaaaTiwari/ANVIL/pull/71))

### Security and supply chain
- Releases ship a CycloneDX SBOM, `SHA256SUMS.txt` and GitHub build provenance attestations; see "Verifying a Release" in [SECURITY.md](SECURITY.md). OpenSSF Scorecard runs on every push to `main`. ([#59](https://github.com/AdityaaaTiwari/ANVIL/pull/59))
- `tests/public-claims.test.ts` fails CI when README, translation or landing page counts drift from the catalog, and `tests/cheat-bench.test.ts` does the same for benchmark numbers. ([#60](https://github.com/AdityaaaTiwari/ANVIL/pull/60), [#61](https://github.com/AdityaaaTiwari/ANVIL/pull/61))

### Fixed
- `anvil race` created all contestant worktrees at once, which could leave one contestant in `error` on a busy machine; worktrees are now created in sequence while agents still run in parallel.
- SARIF output with baseline-suppressed findings now registers their rules in `tool.driver.rules`; before, those results pointed at rules the report did not define. ([#69](https://github.com/AdityaaaTiwari/ANVIL/pull/69))
- `anvil clean --verify` with an unsupported test command reported verification as passed without running anything; it now fails and rolls back. ([#64](https://github.com/AdityaaaTiwari/ANVIL/pull/64))
- Git branch refs containing slashes, plus three edge-case bugs found while raising test coverage. ([#53](https://github.com/AdityaaaTiwari/ANVIL/pull/53), [#57](https://github.com/AdityaaaTiwari/ANVIL/pull/57))
- Stale and false public claims in the README and site, including MCP sync tool names and test counts. ([#44](https://github.com/AdityaaaTiwari/ANVIL/pull/44), [#60](https://github.com/AdityaaaTiwari/ANVIL/pull/60))

## 1.5.0 — Deep Supply-Chain Security, JIT Skill Injection, Symbol Call-Graph & GitHub App Automation (November 2026)

### Added
- **Zero-Dependency Deep Binary & `node_modules` Supply-Chain Scanner ([`src/core/supply-chain-scanner.ts`](src/core/supply-chain-scanner.ts), [`src/core/binary-intelligence.ts`](src/core/binary-intelligence.ts)):**
  - Deep raw-byte header inspection for **PE/COFF**, **ELF**, **Mach-O**, **WASM** (WASI import hints), and **`.node` native addons** with SHA-256 digests and Shannon entropy analysis (`ANVIL-BIN-004` extension spoofing & `ANVIL-BIN-005` high-entropy detection).
  - Offline `node_modules` and lockfile auditing (`anvil supply-chain [path]`, `anvil binary --supply-chain`, `anvil gate --supply-chain`, `anvil_supply_chain_audit`): detects malicious `preinstall`/`install`/`postinstall` hooks (`ANVIL-SUP-001`..`002`), `.node`/native binaries (`ANVIL-SUP-003`), env/credential exfiltration & obfuscated payloads (`ANVIL-SUP-004`..`005`), insecure/unpinned lockfiles (`ANVIL-SUP-006`), Damerau-Levenshtein typosquats (`ANVIL-SUP-007`), disguised executables (`ANVIL-SUP-008`), and symlink escapes (`ANVIL-SUP-009`).
- **JIT `<1k` Token Skill Injector ([`src/core/jit-skill-injector.ts`](src/core/jit-skill-injector.ts)):**
  - Prompt-triggered skill & active instinct selector enforcing a hard `<= 1000` token ceiling (default `900` tokens) in `prompt-submit` hooks across **Claude Code** (`UserPromptSubmit`), **Cursor** (`beforeSubmitPrompt`), **Codex** (`UserPromptSubmit`), and **Gemini** (`BeforeAgent`), plus MCP tool `anvil_jit_skills` and fixed CLI runtime hook dispatch in [`src/commands/hook.ts`](src/commands/hook.ts).
- **TypeScript/JavaScript AST Symbol Call-Graph ([`src/core/call-graph.ts`](src/core/call-graph.ts)):**
  - Cross-file `caller -> callee` graph across functions, arrow functions, classes, methods, and local `new Class()` instances (`anvil call-graph [path]`, `anvil deep --call-graph`, `anvil_call_graph`, and `/api/call-graph` in the local dashboard), with multi-hop upstream caller/downstream callee traces, orphan exported symbol detection, and Mermaid flowchart export.
- **Instincts → Auto-Compiled Blocking Guard & Stop Co-Change Rules ([`src/core/instinct-enforcer.ts`](src/core/instinct-enforcer.ts)):**
  - Compiles verified project habits into enforced pre-tool Guard patterns and stop-time co-change rules (`anvil instinct enforce`, `anvil instinct promote --enforce`).
- **GitHub App PR Verification Bot & Live Shield SVG Badge ([`api/github/webhook.ts`](api/github/webhook.ts), [`api/app.ts`](api/app.ts)):**
  - Automated sticky PR risk & Shield audit receipt (`<!-- anvil-pr-verification -->`) and public badge endpoint (`/api/app?op=badge&name=owner/repo`).
- **MCP Directory Readiness ([`PRIVACY.md`](PRIVACY.md), [`src/mcp/server.ts`](src/mcp/server.ts)):**
  - All read-only MCP tools declare explicit boolean hints (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) directly via `server.registerTool(...)`, paired with `PRIVACY.md` and package `homepage`.

### Fixed
- **Security Hardening (CodeQL):** Eliminated quadratic backtracking regexes in [`src/core/architecture-map.ts`](src/core/architecture-map.ts) and [`src/core/consult.ts`](src/core/consult.ts), enforced `https:` validation on Redis URLs in [`api/_lib/github-app.ts`](api/_lib/github-app.ts), and switched markdown comment stripping in [`src/core/jit-skill-injector.ts`](src/core/jit-skill-injector.ts) to linear fixed-point sanitization.

## 1.4.0 — Native Consolidation, Self-Contained Catalog & Cross-Platform CI Hardening (November 2026)

### Changed
- **Native ANVIL Consolidation (Phase 1 – Phase 3):**
  - **Phase 1 & Phase 2:** Removed unused duplicate and legacy modules, renamed the remaining legacy heuristic rules to `ANVIL-AGENT-001`..`006`, unified dashboard/landing page tabs (`tab-catalog`, `tab-binary`, `tab-control`), and dropped every legacy environment-variable, workspace-state, MCP-alias, PR-bot-alias and cookie fallback across `src/`, `api/`, `tests/`, `.github/workflows/`, and documentation.
  - **Phase 3 (Self-Contained Native Catalog & Binary Engine):** Pruned imported third-party asset packs and bridge scripts down to ANVIL's compact native catalog (`49` agents, `76` catalog skills, `34` commands, `26` rule sets) and `51` workspace skills; replaced the external reverse-engineering bridge with native TypeScript [`src/core/binary-intelligence.ts`](src/core/binary-intelligence.ts) (`analyzeBinaryIntelligence`, magic-byte header classification for PE/ELF/Mach-O/WASM/Archives/SQLite, and `ANVIL-BIN-001`..`003` provenance checks) + [`src/commands/binary.ts`](src/commands/binary.ts).
  - **Self-Gate & CI Hardening:** Centralized dashboard DOM rendering in [`src/core/dashboard/client-script.ts`](src/core/dashboard/client-script.ts) (`renderHtml` / `renderEmpty`, resolving 125 `ANVIL-R003` findings), hardened process spawning in `src/core/agent-race.ts`, `src/core/verified-loop.ts`, and tests (`ANVIL-R002`), and added `anvil shield .` verification to `.github/workflows/ci.yml` so `anvil gate .` passes with `0` critical/high/medium findings.
- **Modularized Core Subsystems:** Split `src/core/dashboard-server.ts` into `src/core/dashboard/` (`http-helpers.ts`, `sse.ts`, `styles.ts`, `page.ts`, `client-script.ts`, `routes-get.ts`, `routes-post.ts`) and split `src/core/harness-installer.ts` into `src/core/harness-installer/` (`types.ts`, `transactions.ts`, `renderers.ts`, `lifecycle.ts`, `mcp-planner.ts`) with full public barrel exports preserved.

### Fixed
- **Cross-Platform Harness Hook Canonicalization & Container Test Discovery:** Added ancestor-walking native path canonicalization (`canonicalPathSync` via `realpathSync.native`) in [`src/core/harness-hooks.ts`](src/core/harness-hooks.ts) so Windows 8.3 short paths (`RUNNER~1`) and macOS `/var` symlinks align inside `relativeInside()` and `projectRoot()` while blocking symlink escapes outside the project; enabled `tests/container-sandbox.integration.test.ts` in [`vitest.config.ts`](vitest.config.ts) when `ANVIL_DOCKER_IMAGE` is set.

## 1.3.0 — Harness Engines, Catalog Expansion, AI Agent Security Audit & Universal Harness Installer (November 2026)

### Added
- Added harness engines: `consult`, `agent-race`, `verified-loop`, `anvil-shield`, `anvil-status`, `shield-extended`, `harness-scorecard`, `instincts`, `session-cost`, `statusline`, `guard-report`, `hook-adapters`, and `mcp-sync`.
- 10 new CLI commands: `anvil scorecard`, `anvil consult`, `anvil context`, `anvil status`, `anvil instincts`, `anvil cost`, `anvil race`, `anvil loop`, `anvil shield`, `anvil harnesses`.
- 4 new MCP tools: `anvil_scorecard`, `anvil_consult`, `anvil_context_budget`, `anvil_guard_check`.
- Expanded the catalog: 395 specialist skills in `catalog/skills/`, 88 agent definitions in `catalog/agents/`, 122 workflow commands in `catalog/commands/`, 14 language rules in `catalog/rules/`.
- `anvil install` / `anvil uninstall`: connect ANVIL to Claude Code, Codex, Cursor, VS Code (Copilot), Windsurf, Google Antigravity, Gemini CLI, OpenCode and Claude Desktop in one command. Writes each tool's MCP config in its own format, adds a managed ANVIL section to `AGENTS.md` / `CLAUDE.md` / `GEMINI.md`, keeps every existing setting, supports `--dry-run`, and never rewrites JSON it cannot parse.
- `anvil agent-security` now understands agent configs instead of only matching lines: Claude Code permissions (`Bash(*)`, `bypassPermissions`, `enableAllProjectMcpServers`) and hooks, MCP servers in every tool's format (plain-text credentials in `env`/`headers`/URLs, plain-HTTP remotes, unpinned `npx`/`uvx` packages), Codex `config.toml` (`danger-full-access`, `approval_policy = "never"`), commands that pipe downloads into a shell or send secrets over the network, prompt injection (worse inside HTML comments) and hidden Unicode. Scans the files of every tool `anvil install` supports; `--global` adds per-user configs; `--sarif PATH` writes SARIF. Rule IDs `ANVIL-AGENT-101`…`112`; matched values are never printed.
- `anvil install --hooks`: adds a stop hook to Claude Code (`.claude/settings.json`) and Cursor (`.cursor/hooks.json`). When the agent says it is done, `anvil gate --diff` runs on its changes; if it fails, the agent gets the findings and keeps working (Claude: `decision: block`; Cursor: `followup_message`). Loop guards let the agent stop after one follow-up (Claude) or two (Cursor), and the hook never blocks if ANVIL itself errors. The user's own hooks are kept; `anvil uninstall` removes ANVIL's.
- `anvil hook stop --harness claude|cursor`: the command those hooks run.
- `anvil gate` now includes the agent configuration scan (opt out with `--skip-agent-config`).

### Changed
- `ANVIL-R002` treats `spawn`/`exec` calls with an argument array or an explicit `shell: false` as low confidence (the form the rule recommends), so they no longer block the gate.
- ANVIL's own `anvil gate .` now passes with no baseline; `.anvil/baseline.json` (51 stale fingerprints) is removed and CI gates without it.
- `ANVIL-R002` (shell execution) no longer flags `RegExp.prototype.exec` calls such as `pattern.exec(text)`.
- `src/cli.ts` split into one module per command under `src/commands/` (no behavior change).

### Docs
- Added Unified Multi-Cockpit Dashboard architecture at `docs/unified-dashboard-architecture.md` and upgraded `public/index.html` with an interactive control center spanning Combined Overview, ANVIL Verification, Skills, Binary Analysis, Control Center Scorecard, and GitHub App Bot.
- Added agent stop hooks documentation at `docs/agent-hooks.md` covering `anvil install --hooks`, automatic `gate --diff` triggers on agent finish, loop guards, and Claude Code/Cursor hook protocols.
- Documented `--hooks` flag in `docs/install.md`, `README.md` quick start, and indexed in `docs/README.md`.
- Added comprehensive AI Agent Security Audit documentation at `docs/agent-security.md` covering structured rule catalog (`ANVIL-AGENT-101`..`112`), heuristic checks (`ANVIL-AGENT-001`..`006`), files scanned, `--global`, `--sarif` export, exit codes, and GitHub Actions code scanning workflows.
- Linked `docs/agent-security.md` across `docs/README.md`, `docs/security-model.md`, and the `README.md` feature matrix.
- Repositioned ANVIL as the deterministic verification layer for AI coding agents across `README.md`, landing page, manifests, and documentation.
- Added comprehensive documentation index at `docs/README.md`.
- Added end-to-end `docs/getting-started.md` guide covering quick start, CLI commands, pre-commit hooks, and CI/CD integration.
- Added universal tool installer guide at `docs/install.md`.
- Added `docs/integrations/antigravity.md` guide with exact configuration file paths, MCP tool schemas, and AGENTS.md rules.
- Added `docs/NOTES-for-claude.md` to document scope boundaries, verified commands, and collaboration notes for parallel agent development.
- Removed unsubstantiated "10/10 production architecture rating" claims, anchoring claims on 567 verified automated tests passing across Node 22/24.
- Synchronized `llms.txt` and `public/llms.txt` with verified flags and the verification layer positioning.

## 1.2.0 — Production Architecture 10/10 Overhaul, Automated PR Comment Bot, Pre-Commit Hook Suite & Orchestration

ANVIL 1.2.0 represents a major milestone, achieving a certified 10/10 production architecture rating through the resolution of all 22 architectural review findings, introducing automated GitHub PR review comments, 1-command pre-commit git hooks, transactional rollback, and a modernized orchestration website:

### 10/10 Production Architecture Overhaul (22 Findings Resolved)
- **Transactional Rollback & Directory Backups:**
  - Enhanced workspace cleaner with full recursive snapshot backups into `.anvil/backups/cleaner/` and strict byte-level checksum tracking.
  - Added explicit `backupId` parameter support to `anvil clean --undo <backupId>` for predictable rollback targeting.
- **Strict Policy & Suppression Governance:**
  - Defaulted `allowInlineSuppressions` to `false` in policy engine, requiring explicit opt-in or `--policy-ref` justification.
  - Enforced mandatory justification reasons for inline suppressions.
- **Security & Multi-Tenant Isolation:**
  - Hardened Docker sandbox with isolated temporary `HOME` environments and 5-second graceful SIGKILL escalation.
  - Added dynamic callback URL generation and strict `anvil:` Redis key namespaces.
  - Path traversal protection using strict `isInside(root, dest)` guards across all file utilities.
- **Multi-Language AST & Regex Alignment:**
  - Fully aligned multi-language documentation across TS/JS, Python, Go, Rust, Java, C++, and Docker.
  - Preserved PEP 8 two blank line hygiene during Python auto-fixing.

### GitHub PR Review Commenter & Action Enhancements
- **Automated PR Review Commenter (`pr-comment: true`):**
  - Added native GitHub PR commenting to `action.yml` (`scripts/post-pr-comment.cjs`) that parses SARIF gate reports and updates an itemized review table with Gate Shield score, secret scan results, and blast radius directly on pull requests.
  - Zero third-party dependencies using native Node 18+ `fetch`.

### Pre-Commit Git Hook Suite (`anvil hook`)
- **1-Command Pre-Commit Hook Management:**
  - Added `anvil hook install [--force]` to automatically inject ANVIL quality gate and clean checks into `.git/hooks/pre-commit`.
  - Added `anvil hook remove` to safely uninstall ANVIL git hooks without affecting custom scripts.

### Web Redesign
- **Modernized Public Landing Page (`public/index.html`):**
  - Added a 5-stage orchestration pipeline visualizer.
  - Added seven-step workflow from diff to verified merge.
  - Added live interactive dashboard preview, deterministic cost matrix table ($0 vs $150+/mo), and 12-stack language grid.

## 1.1.2 — MCP Ecosystem Hardening, Compact Tool Telemetry, Empirical Token Benchmarking & Inline Suppression Union

ANVIL 1.1.2 delivers comprehensive MCP ecosystem readiness, compact tool responses saving 90%+ model context tokens, empirical token footprint measurement, cross-platform Windows ESM fixes, and inline suppression rule unioning:

### Features & MCP Improvements
- **Compact MCP Responses by Default (`detail: false`):**
  - Core inspection tools (`anvil_inspect_project`, `anvil_map_architecture`, `anvil_change_risk`, `anvil_git_intelligence`, `anvil_quality_audit`, `anvil_security_audit`, `anvil_clean_preview`) return concise summaries by default, protecting AI agent context windows.
  - Every tool response includes structured telemetry in `_meta: { characterCount, estimatedTokens, compact, hint }`.
  - Passing `detail: true` returns the full AST graph, itemized findings, and file breakdowns on demand.
- **Model-Optimized Tool Descriptions:**
  - Enriched tool schemas in `src/mcp/server.ts` with explicit model directives detailing when to call, what data is returned, and boundary guarantees (read-only, no code execution).
- **Empirical Token Footprint Benchmark (`npm run bench`):**
  - Introduced reproducible benchmark script (`scripts/measure-token-footprint.ts`) measuring unassisted file loading (~220,000 tokens) vs ANVIL compact MCP output (~2,189 tokens), achieving 96–99% context token reduction across realistic engineering tasks.
- **Agent Ecosystem Assets:**
  - Added root `AGENTS.md` (operating guide for Cursor, Claude Code, Copilot, Windsurf, Antigravity).
  - Added standard `llms.txt` and `public/llms.txt` documentation for AI search indexing.
  - Added official MCP registry manifests `server.json` and `.well-known/mcp/server.json`, plus `smithery.yaml`.
- **Dynamic MCP Server Versioning:**
  - MCP server dynamically resolves its version from `package.json` (`resolveVersion()`), verified in CI.
- **Cross-Platform CLI & Safe Auto-Start:**
  - Fixed Windows ESM path resolution in `src/cli.ts` by using `pathToFileURL(script).href`.
  - Guarded `anvil mcp`: displays usage and setup commands safely without hanging stdin on non-TTY calls; server runs only on explicit `anvil mcp start`.
- **Inline Suppression Rule Unioning:**
  - Fixed regression in `code-review.ts` so that when both `anvil-disable-next-line` and `anvil-disable-line` apply to the same line, their suppressed rule sets and justification reasons are unioned rather than overwriting.
- **Accurate Sandbox Advisory Warnings:**
  - Made sandbox resource fields (`profile`, `maxMemory`, etc.) optional in policy schema so advisory warnings are emitted only when users explicitly define resource ceilings.

## 1.1.1 — Governance Hardening: Disallowed Tools Matcher, SARIF inSource Suppressions & Suppression Reason Enforcement

ANVIL 1.1.1 introduces strict governance hardening, accurate disallowed tool evaluation, full SARIF in-source suppression metadata, and release consistency checks:

### Features & Governance Hardening
- **Exact Command & Script Matching for `sandbox.disallowedTools`:**
  - Evaluates `package.json` scripts directly for prohibited command invocations (e.g. `rm`, `curl`, `wget`, `nc`) using exact command boundary patterns.
  - Matches active finding code execution snippets using word boundary regexes instead of substring searches on human-readable diagnostic messages, eliminating false positives on words such as "format" or "information".
- **SARIF v2.1.0 In-Source Suppressions (`suppressions: [{ kind: "inSource" }]`):**
  - Exported SARIF reports now include all inline-suppressed findings (`// anvil-disable-line`, etc.) tagged with standard OASIS SARIF `inSource` suppression metadata, preserving visibility in GitHub Code Scanning instead of vanishing silently.
  - Justification reasons documented via `-- reason` or `: reason` are captured and attached as `suppressions[].justification`.
- **Mandatory Justification Reasons (`quality.requireSuppressionReason`):**
  - New policy rule `quality.requireSuppressionReason: true` enforces that every inline suppression comment provides an explicit justification reason (e.g., `// anvil-disable-line ANVIL-R001 -- safe regex description`), failing the gate if justifications are omitted.
- **Sandbox Limits Advisory Notices & Schema Clarification:**
  - Dynamic container resource limits (`profile`, `requireRootless`, `maxMemory`, `maxCpus`, `maxProcesses`) generate clear advisory warnings in `anvil gate` output explaining that they govern containerized verification runs (`container-sandbox`) rather than static code review gates.
- **Triage Documentation Precision:**
  - Updated all reproduction commands in `docs/false-positive-analysis.md` to reference the canonical package name `npx anvil-engineering-workbench gate .`.
- **Automated Action & Package Version Synchronization:**
  - Added release workflow and CI assertions verifying `action.yml` default version remains in 100% sync with `package.json` and git tags.

## 1.1.0 — Enterprise Adoption Readiness: Policy-as-Code, Fail-Closed CI Gate & Content-Hashed Baseline Engine

ANVIL 1.1.0 delivers enterprise-grade CI/CD adoption readiness, policy-as-code enforcement, deterministic baseline suppression, and verified supply-chain hygiene:

### Features & Improvements
- **Zod-Powered Policy-as-Code Engine (`.anvil/policy.json` & `--policy`):**
  - Fully implemented schema validation using Zod (`GatePolicySchema`) enforcing strict types for security thresholds (`maxCritical`, `maxHigh`, `maxMedium`, `failOnSecrets`), code quality (`maxReviewHigh`, `requireCleanGit`), and runtime sandbox requirements (`sandbox.required`).
  - Strict **fail-closed** policy loading: malformed JSON or invalid schema in `.anvil/policy.json` fails the gate with explicit diagnostic messages instead of silently falling back to defaults.
  - Active enforcement of `failOnSecrets` (prohibiting unsuppressed credentials) and `requireCleanGit` (requiring pristine git status).
- **Content-Hashed Stable Baseline Engine (`--baseline` & `--generate-baseline`):**
  - Finding fingerprints now compute a SHA-256 content hash of the matching code snippet (`${source}:${rule}:${file}:${hash}`) rather than relying strictly on volatile line numbers.
  - Moving code lines or editing adjacent blocks preserves baseline suppression without spurious regressions.
  - Backward compatible with legacy line-based fingerprints (`${source}:${rule}:${file}:${line}`).
- **Strict Fail-Closed CI Gate (`anvil gate`):**
  - Code review and security scanner failures immediately fail the gate instead of falling back to empty reports.
  - If any analysis engine encounters an execution error, the gate exits with code 1 and records the failure in `evaluation.violations`.
- **OASIS SARIF v2.1.0 Baseline Filtering:**
  - `generateSarif` now filters out baselined findings or marks them with standard SARIF `suppressions` metadata (`kind: "external"`, `status: "accepted"`).
  - Eliminates false-positive code scanning alerts on GitHub pull requests when findings have been explicitly baselined.
  - Dynamically resolves package version from `package.json` for SARIF driver metadata.
- **Inline Suppression Comments (`code-review.ts`):**
  - Support for `// anvil-disable-line <RULE>`, `// anvil-disable-next-line <RULE>`, and `/* anvil-disable-file <RULE> */` across all code review checks.
- **GitHub Action Hardening (`action.yml`):**
  - Updated default version to `v1.1.0`.
  - Added support for `version: local` (`npm link`) for CI testing of workspace builds.
  - Automatic fallback detection for `.anvil/baseline.json` and `.anvil/policy.json` in target repository.
  - Robust multi-platform binary lookup across Windows, macOS, and Linux runners.
- **Coverage & Supply Chain Polish:**
  - Configured `@vitest/coverage-v8` with enforcement thresholds (60% lines/statements/functions, 50% branches).
  - Added `.git-blame-ignore-revs` ignoring repository-wide formatting commits.
  - Linked `lint` script to run both typechecking and Prettier verification.

## 1.0.9 — Release Pipeline Resilience & Idempotent npm Publishing

ANVIL 1.0.9 brings release pipeline resilience and fixes CI action resolution:
- **Idempotent npm Publishing:** Added automated verification check in `.github/workflows/release.yml` preventing duplicate publish failures if an existing version is already present on the npm registry.
- **Workflow Action Pinning Fix:** Resolved exact immutable commit SHAs for CodeQL Analysis and GitHub Pages deployment actions.
- **Documentation & UI Polish:** Updated live documentation and landing page assets to reflect v1.0.9 release status.

## 1.0.8 — Adoption Readiness: CI Gate, OASIS SARIF v2.1.0, String-Safe Cleaner & Legacy Prefix Deprecation

ANVIL 1.0.8 focuses on enterprise company-adoption readiness, addressing third-party audit findings across supply-chain security, automated CI/CD gating, string-safe code cleanup, and complete transition away from legacy prefixes.

### Features & Capabilities
- **CI Gate & Policy-as-Code (`anvil gate` & GitHub Action):**
  - Added native `anvil gate [path] [--sarif PATH] [--policy PATH] [--fail-on-warnings] [--json]` CI verification mode with standard Unix exit codes (exit `0` on clean verification, exit `1` on blocking/high-severity findings).
  - Built-in OASIS SARIF v2.1.0 report generator (`--sarif results.sarif`) for direct integration with GitHub Advanced Security code scanning tabs.
  - Policy-as-code enforcement via `docs/anvil-policy.schema.json` and `.anvil/policy.json` (max critical secrets: 0, max high findings, required check passes).
  - Updated `action.yml` to default to `operation: gate` with `sarif-file` output and pinned commit SHAs.
- **String-Safe Code Cleaner:**
  - Enhanced cleaner algorithm (`src/core/project-cleaner.ts`) with multiline string awareness (`getProtectedMultilineLines`).
  - Protects JavaScript / TypeScript template literals (`` `...` ``), Python triple quotes (`"""..."""` / `'''...'''`), and Go backticks from accidental whitespace stripping or blank-line collapsing.
- **Finished Legacy Prefix Deprecation:**
  - Modernized environment variable resolution prioritizing `ANVIL_*` prefixes with graceful backward-compatible fallback to legacy prefixes (logging one-time deprecation warnings).
  - Registered dual MCP tools (`anvil_*` as canonical, with legacy aliases) ensuring backward compatibility for existing MCP client configurations.
- **Supply-Chain & Security Policy Hardening:**
  - Pinned all GitHub Actions in CI/CD workflows (`ci.yml`, `release.yml`, `codeql.yml`, `pages.yml`) to immutable full 40-character commit SHAs.
  - Loosened CI security audit gate to `npm audit --audit-level=high --omit=dev` to prevent transient dev-dependency advisories from blocking production builds.
  - Added `lint`, `format:check`, and `test:coverage` scripts and contributor metadata to `package.json`.
  - Updated `SECURITY.md` with realistic solo maintainer SLAs (48–72h initial response) and explicitly documented GitHub Private Vulnerability Reporting enablement.

## 1.0.7 — Architecture Decision Records (ADR), Deep Security Scanner & Live Workflow DAG Runner

ANVIL 1.0.7 introduces an integrated Architecture Decision Records (ADR) engine following the MADR standard, a comprehensive repository security and secret scanner with automated `.gitignore` auto-fix, and a real-time interactive multi-agent workflow DAG runner in the web dashboard.

### Features & Capabilities
- **Architecture Decision Records Engine (`anvil adr` & Web Dashboard):**
  - MADR (Markdown Architectural Decision Records) 3.0 standard directory structure initialized via `anvil adr init` under `docs/adr/`.
  - Create structured decision records with status (`proposed`, `accepted`, `rejected`, `superseded`, `deprecated`), context, consequences, and alternatives via `anvil adr new "Title"`.
  - Automated project memory synchronization via `anvil adr sync` (`POST /api/adrs/sync`), converting ephemeral decisions in `.anvil/memory.json` into permanent, version-controlled markdown ADRs.
  - Interactive visual ADR viewer and creator in the web dashboard under Architecture & Graph.
- **Deep Security & Secret Scanner (`anvil security` & Web Dashboard):**
  - High-entropy regex and format scanning for exposed API keys: OpenAI (`sk-...`), Anthropic (`sk-ant-...`), GitHub (`ghp_...`, `gho_...`, `github_pat_...`), AWS access keys (`AKIA...`), Google API keys (`AIza...`), Slack tokens (`xoxb-...`), and private keys (`BEGIN RSA/OPENSSH PRIVATE KEY`).
  - Detection of dangerous shell practices (unvetted `curl ... | bash` in scripts) and unencrypted HTTP package dependencies.
  - Detection of exposed, unignored sensitive files (`.env`, `.pem`, `.key`, `.pfx`, `.p12`).
  - Automated one-click remediation with `--fix` (`POST /api/security/fix`), updating `.gitignore` to safely quarantine exposed files and credentials.
  - Interactive Security Audit card in the dashboard's Self-Healing & Security tab with real-time status and "Auto-Fix via .gitignore" action.
- **Interactive Live DAG Workflow Runner:**
  - One-click live execution (`POST /api/workflows/:id/execute`) directly from the dashboard visual canvas and saved workflow cards.
  - Real-time Server-Sent Events (SSE) telemetry broadcast: `workflow_started`, `workflow_task_settled`, and `workflow_completed`.
  - Realistic multi-agent task execution simulation powered by `advanceRun` and `DemoAgentProvider`.
- **Interactive Landing Page Enhancements:** Added terminal tabs (`09 adr`, `10 security`) and updated live npm badges to v1.0.7.

## 1.0.6 — AI Harness MCP Wizard & Dashboard Project Memory Hub

ANVIL 1.0.6 introduces automated AI harness integration for modern editors (Cursor, Claude Code, Windsurf, VS Code), a dedicated Project Memory & Architectural Decisions hub, and native dual-path memory retention.

### Features & Capabilities
- **Automated AI Harness MCP Setup (`anvil mcp setup`):** Single-command configuration for developer environments:
  - `--client cursor`: Generates and non-destructively merges into `.cursor/mcp.json`.
  - `--client claude`: Generates the exact stdio command for Claude Code CLI registration.
  - `--client windsurf` & `--client vscode`: Configures `.windsurf/mcp_config.json` and `.vscode/mcp.json`.
  - `--client all`: Configures all supported IDE harnesses in one execution.
- **Project Memory & Architectural Decisions Hub (`anvil memory` & Web UI):**
  - Live interactive Project Memory panel directly in the web dashboard under Overview & Health.
  - Dropdown categorization (`decision`, `architecture`, `constraint`, `preference`, `fact`), input tags, and single-click addition/removal.
  - Seamless dual-path storage supporting modern `.anvil/memory.json` with fallback to the legacy memory path.
  - Real-time token-budgeted context ranking so agent instructions receive prioritized architectural constraints without exceeding window limits.
- **Interactive Landing Page Demos:** Enhanced product site with interactive terminal simulation tabs (`05 mcp-setup`, `06 memory`) and stage explorer showcasing harness connections.

## 1.0.5 — Seamless Single-Page Dashboard & Showcase Telemetry Hub

ANVIL 1.0.5 enhances the local engineering experience with a seamless single-page dashboard architecture, pre-populated interactive showcase telemetry, automatic port fallback (`4173..4183`), and complete release pipeline synchronization.

### Features & Improvements
- **Seamless Single-Page Dashboard:** Converted the dashboard from hidden tabs into an all-in-one view where System Health, Self-Healing Cleaner, Specialist Agents & Workflow Studio, Architecture Graph, Benchmarks & Evaluation, and Workspace Explorer are all visible simultaneously, accompanied by sticky smooth-scroll navigation pills.
- **✨ Showcase Telemetry Mode:** Embedded an interactive toggle (active by default when 0 local runs exist) that simulates multi-agent execution traces, benchmark candidate matrices, token budget gauges, and self-healing verification trails so developers can explore ANVIL's full power out of the box.
- **Automatic Port Fallback Scanner:** Prevented `EADDRINUSE` fatal startup errors by automatically scanning available ports in range `4173..4183` if the default port is held by another process.
- **Self-Healing Cleaner Dashboard Hub:** Direct interactive browser controls to preview junk cleanup (`/api/clean/preview`), trigger safe repairs, list snapshots (`/api/clean/snapshots`), and execute single-click undo rollback directly from the web interface.
- **Client Script Hardening:** Eliminated font string escaping anomalies and reinforced element hydration lifecycle for error-free dashboard startup.

## 1.0.4 — Zero-Fear Rollback, Self-Healing Verification Loop & Framework Entrypoint Engine

ANVIL 1.0.4 introduces production-grade safety nets and developer velocity superpowers: instant single-command rollback (`anvil undo`), an automated self-healing test verification gate (`--verify`), Git pre-commit hook automation (`anvil hook install`), and framework-aware entrypoint resolution for modern full-stack frameworks.

### Features & Capabilities
- **Instant Rollback Engine (`anvil undo`):** Every destructive action (`anvil clean --apply` or `anvil fix`) automatically creates a byte-accurate snapshot in `.anvil/backups/<backup-id>/` before touching disk. Running `anvil undo` instantly restores deleted files, re-creates pruned directories, and reverts modified source code with 100% byte fidelity.
- **Self-Healing Test Verification Gate (`--verify`):** When `--verify` is passed to `anvil clean` or `anvil fix`, ANVIL automatically detects the project's test suite (`npm test`, `cargo test`, `pytest`, `go test ./...`) and runs it after applying repairs. If tests fail, ANVIL **automatically rolls back all changes** before the developer even notices, guaranteeing zero regression.
- **Framework-Aware Entry Point Manifests:** Solves false-positive orphan file detection across modern full-stack frameworks including Next.js, Remix, Nuxt, SvelteKit, FastAPI, Django, Celery, and Go/Rust CLI binaries. Convention-based routes (`page.tsx`, `layout.tsx`, `route.ts`, `urls.py`, `conftest.py`, `build.rs`, `cmd/**/main.go`) are automatically recognized as entrypoints.
- **Automated Git Pre-commit Hook (`anvil hook install`):** Generates and installs a lightweight `.git/hooks/pre-commit` hook that intercepts commits and prevents OS junk, partial downloads, and syntax errors from entering Git staging.

## 1.0.3 — Multi-Language Architecture Mapping, Workspace Cleaner & Self-Healing Wizard

ANVIL 1.0.3 introduces comprehensive multi-language architecture mapping (Python, Go, Rust, Java, C/C++), an automated junk/clutter-file scrubber (`anvil clean`), automated code repair (`anvil fix`), and a one-command environment doctor auto-fix wizard (`anvil doctor --fix`).

### Features & Capabilities
- **Multi-Language Architecture Mapping (`anvil map`):** Expanded from JS/TS to Python (with relative package imports), Go, Rust (`mod` resolution), Java/Kotlin, and C/C++ (`#include`). Internal import resolution accurately maps hundreds of module relationships across mixed-language repositories with 0 false-positive circular loops.
- **Automated Cleaner Engine (`anvil clean`):** Scans and safely prunes OS clutter (`.DS_Store`, `Thumbs.db`), incomplete downloads (`.crdownload`, `.part`, `.tmp`), error logs, editor swap/backup files, multi-language build caches (Python `__pycache__`/`*.pyc`, Java `*.class`, Rust/C++ `*.o`/`*.obj`/`*.pdb`), and empty directory residue. Supports safe dry-run preview by default, with `--apply` to execute.
- **Code Auto-Repair (`anvil fix` & `anvil clean --fix`):** Safely detects and prunes unused named imports in TypeScript/JavaScript and Python (`from x import a, b`), preserves TypeScript type specifiers, normalizes trailing whitespace, collapses excessive blank lines, and guarantees trailing newlines without breaking compilations.
- **Self-Healing Doctor Wizard (`anvil doctor --fix`):** Scaffolds missing `.anvil/` configuration directories (`agents/`, `skills/`, `workflows/`), creates multi-language safe `.gitignore`, generates `.env.example` templates, and initializes Git if absent.
- **Dashboard Stability & Null-Safety:** Resolved deferred element listener binding in `src/core/dashboard-server.ts` with universal safe listener wrappers (`on()`), ensuring real-time dashboard telemetry populates instantly without script halts.
- **CLI Brand & Help Unification:** Aligned all commands, help strings, and examples under the official `anvil` command.

## 1.0.2 — Maintainer & Contact Verification

ANVIL 1.0.2 updates official maintainer contact information, aligning all security, support, and package metadata with Aditya Tiwari (`m.g.atiwari28@gmail.com`).

### Changes
- Updated maintainer and support contacts across `README.md`, `SECURITY.md`, and `package.json` to Aditya Tiwari (`m.g.atiwari28@gmail.com`).
- Refreshed package metadata for npm registry synchronization.

## 1.0.1 — Rebranding, Modern Website & Documentation Polish

ANVIL 1.0.1 introduces a completely redesigned product website, high-definition SVG iconography, comprehensive documentation unification under the ANVIL brand, and cross-platform stability improvements.

### Enhancements & Fixes
- **Modern Landing Website (`public/index.html`):** Redesigned with an ultra-clean Obsidian and Anvil Copper dark design system, interactive package manager installer tabs (`npm`, `npx`, `pnpm`, `yarn`), interactive live terminal simulation with real-time output switching, and interactive 4-stage workbench explorer.
- **Self-Contained Vector Iconography:** Replaced external image references with 100% self-contained inline SVG brand marks to ensure zero broken images when viewing locally or offline.
- **Brand Unification:** Purged all remaining legacy branding across `docs/`, `action.yml`, workflow files, and dashboard server templates.
- **High-Resolution Banner:** Generated a brand new, crisp screenshot of the ANVIL engineering dashboard (`docs/anvil-dashboard.png`) for repository and npm README presentations.
- **Cross-Platform Test Stabilization:** Resolved Windows symlink traversal and 8.3 path canonicalization issues in CI workflows.

## 1.0.0 — First major release

ANVIL 1.0.0 brings the independent ANVIL engineering workbench together as a versioned, installable product. It is designed to provide a local-first alternative for teams and developers who want codebase intelligence, agent orchestration, reviewable workflows, and measurable verification.

### Product experience
- Local engineering dashboard with project overview, health snapshots, architecture and dependency graphs, run history, task inspection, approvals, traces, reviews, verification history, and benchmark/evaluation views.
- Workspace explorer and code search for inspecting project files and symbols.
- Agent Configuration Studio for custom agent and skill Markdown, snapshots, and benchmark-gated configuration promotion.
- Visual workflow editor for reusable specialist-agent pipelines and draft run creation.
- Provider readiness and diagnostics views that avoid exposing credential values.

### Engineering capabilities
- Project inspection, architecture mapping, dependency intelligence, engineering-risk analysis, change intelligence, and quality auditing.
- Specialist-agent orchestration with saved runs, incremental task settlement, approval gates, replay/retry, and resume recovery.
- Project memory, workspace skills, declarative hooks, permission policies, and bounded read-only workspace tools.
- Review history, dry-run patch validation, explicit patch approval records, and staged promotion APIs.
- Verification history, evaluation suites, benchmark matrices, regression comparisons, and experiment manifests.
- MCP server and CLI workflows for local engineering automation.

### Install and launch
```bash
npm install -g anvil-engineering-workbench
anvil --version
anvil init ./my-project
anvil dashboard ./my-project
```

The dashboard binds to localhost by default. Open the URL printed in the terminal.

### Important V1 boundaries
- The public Vercel website is a static product site. The live dashboard runs locally against a workspace selected on the user's machine; it is not a hosted multi-user dashboard.
- Provider-backed runs require the user's own supported provider configuration and credentials. No provider connection or API spend is included by this release.
- Native model tool-calling is currently limited to bounded read-only workspace tools for the OpenAI-compatible provider. Other documented providers remain proposal-only in the normal run path.
- MCP workspace tools are read-only. Patch validation is a dry run; patch promotion is a separately reviewed library API, not an automatic agent action.
- Local script verification executes project-controlled code on the host. Docker verification is opt-in and depends on the host runtime. Do not treat local execution or heuristic risk scores as a security guarantee.
- Rootless Docker, live provider end-to-end validation, and hosted multi-user operation are not claimed as verified V1 capabilities.

This release establishes the ANVIL product foundation. Future releases can expand integrations and hosted operation without weakening the local-first permission and approval model.
