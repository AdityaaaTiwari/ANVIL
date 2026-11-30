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
```

`anvil lead check` exits with code 1 when the plan has errors, so an agent can be told
"do not start until `anvil lead check` passes".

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

## What comes next

Plan check is the first part of ANVIL Lead. Next: a task runner that hands one task at a
time to your agent, drift detection against each task's `files:` scope, the integrity
gate and the task's `check:` commands after every task, and a receipt that records the
proof for each step.
