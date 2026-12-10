# `anvil lead`

ANVIL Lead turns a coding goal into a plan where **every step carries its own proof**.
A plan is a Markdown file that a person or an agent writes before work starts. Each task
names the files it may change and the commands that prove it is done:

```markdown
# Goal: Add rate limiting to the API

## config: Limit settings
- files: src/config.ts, tests/config.test.ts
- check: npm test -- config

## limiter: Token bucket limiter
- files: src/limiter.ts, tests/limiter.test.ts
- check: npm test -- limiter
- after: config

Keep the bucket in memory; no new dependencies.
```

- `## id: title` starts a task. Text under it is the task's instructions.
- `- files:` is the task's scope: files, folders (`src/limits/`) or globs (`src/**/*.ts`).
  Work outside it is drift.
- `- check:` is a command that proves the task is done. Several `check:` lines are allowed.
- `- after:` lists tasks that must finish first.

## Commands

```bash
anvil lead init [plan.md]          # write a template (default .anvil/plan.md)
anvil lead check [plan.md] [--json] # check the plan before any work starts
anvil lead next                    # start the next ready task; prints it as a prompt for your agent
anvil lead done [task]             # check the running task and record its proof
anvil lead status                  # every task and its state
anvil lead receipt [--out r.md]    # the plan with each task's proof (--json, --check)
anvil lead run --agent claude      # drive the whole plan with an agent, task by task
```

`next`, `done` and `status` take `--plan <file>` and `--json`.

`anvil lead init` inspects your repository and prefills `- check:` with the detected project test command (across Node, Python, Rust, Go, Java, Kotlin, .NET, Ruby, PHP, and Swift). `anvil lead check` exits with code 1 when the plan has errors—suggesting any detected test command when a task lacks `check:`—so an agent can be told "do not start until `anvil lead check` passes".

| Check | Level | Why |
| --- | --- | --- |
| Task has no `files:` | error | Without a scope, drift from the plan cannot be detected. |
| Scope is the whole repo (`*`, `**`, `.`) or outside it | error | Same: a scope must narrow what may change. |
| Task has no `check:` | error | Without a check there is no proof the task is done. |
| Guard blocks a check (`curl … \| sh`) | error | A proof command must be safe to run unattended. |
| Unknown `after:`, a task waiting for itself, or a cycle | error | The plan cannot be ordered. |
| No goal, no tasks, duplicate ids | error | |
| No check runs tests (lint or build only) | warning | Lint or a build alone proves little. |
| Guard would ask before a check (`--passWithNoTests`, `-k`) | warning | The check may pass without proving anything. |
| Only test files in scope | warning | A task that can change tests but no code can pass by weakening them. |
| Two tasks share files but neither waits for the other | warning | They could conflict when run in parallel. |
| A path whose folder does not exist | warning | Usually a typo. |

## Running a plan

1. `anvil lead next` picks the first task whose `after:` tasks are done, prints it as a
   prompt (instructions, the files it may change, the checks that must pass) and records
   the commit it starts from. It needs a clean working tree, so the task's work can be told
   apart from anything else; while a task is running, `next` prints the same task again.
2. Your agent does the work, committed or not.
3. `anvil lead done` checks everything changed since the task started:
   - **Drift:** every changed file must be inside the task's `files:`.
   - **Integrity:** the same checks as `anvil loop` and the cheat benchmark: no deleted,
     moved, skipped or weakened tests, no special-cased answers, no changed test, lint
     or CI config. Config, snapshot, `package.json` or check files that the task names
     explicitly in `files:` are allowed, because the plan declared them.
   - **Proof:** every `check:` command must pass.

   If all three pass, the task is done and the next one is ready. If not, `done` exits
   with code 1, lists what failed, and the task stays open for another attempt.

Every attempt is kept in `.anvil/lead/state.json` with its proof: the start and end
commits, a sha256 of the task's diff, the changed files, any drift or integrity issues,
and each check's exit code and output tail.

## Receipt

`anvil lead receipt` turns the recorded proof into one report for a reviewer or a pull
request: the goal, the plan's sha256, and for every task its status, attempts, commits,
changed files, checks with exit codes, and why earlier attempts failed. `--json` gives the
same data for tools; `--out receipt.md` writes it to a file.

The receipt also checks the proof against git. When a task's work was committed at the
time `anvil lead done` passed it, the receipt re-hashes the diff between the two recorded
commits and compares it with the recorded hash, so a proof edited by hand shows up as
**not matching git**. Work that was not committed when it was checked is marked as such
instead of being called verified. A plan edited after tasks ran is flagged too.

`anvil lead receipt --check` exits with code 1 unless every task is done, the plan is
unchanged and no proof fails that check, so it can gate a pull request in CI.

To show the receipt in ANVIL's pull-request comment automatically, write the JSON report
and commit `.anvil/lead-receipt.json` with your pull request:
`anvil lead receipt --json --out .anvil/lead-receipt.json`. ANVIL's GitHub App reads that
file at the PR head commit and notes whether its commit matches the pull request head.

## With Claude Code and other agents

If ANVIL's agent hooks are installed (`anvil install --hooks`), they follow the plan on
their own while a Lead task is running; nothing changes when no task is running:

- **Session start:** the running task (instructions, files, checks, and why the last
  `anvil lead done` failed, if it did) is added to the agent's context.
- **Every prompt:** one line reminds the agent which files it may change and how to finish.
- **Before an edit:** writing a file outside the task's `files:` asks for confirmation,
  because `anvil lead done` would report it as drift.
- **Stop:** the agent is asked to keep going while the task has not passed
  `anvil lead done`. It is never trapped: a second stop in a row is allowed.

These run through the same hooks for Cursor, Codex and Gemini CLI where those tools
support the event.

## Let an agent run the whole plan

```bash
anvil lead run --agent claude              # or codex, gemini, opencode
anvil lead run --agent command --agent-cmd "my-agent --flag"   # any program; the prompt comes on stdin
```

For each ready task, `anvil lead run`:

1. starts it (`anvil lead next`) and gives the agent the task prompt;
2. checks the work exactly like `anvil lead done`: drift, integrity, and every `check:`;
3. if it did not pass, runs the agent again with the reasons and the failing check output
   (up to `--max-attempts`, default 3);
4. when it passes, commits the work as `lead(<id>): <title>` (your git hooks run as usual)
   and points the proof at that commit, so the receipt can re-hash it from git.

It stops at the first task that cannot pass, leaves that task open, prints the receipt and
exits with code 1. The agent runs non-interactively with its own permission system, the
same way `anvil loop` runs it; `--agent-timeout <minutes>` (default 30) limits each run.
The agent sees `ANVIL_LEAD_TASK`, `ANVIL_LEAD_ATTEMPT` and `ANVIL_LEAD_PROMPT` in its
environment. `--no-commit` leaves the first passing task's changes uncommitted and stops.

Each task's proof hash is the diff from the task's start commit to the working tree as
git would commit it (built in a temporary index, so your own index is not touched), which
is why a committed task always re-hashes to the same value.
