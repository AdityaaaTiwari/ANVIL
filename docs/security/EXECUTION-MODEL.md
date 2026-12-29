# Execution model: what ANVIL runs, and where

ANVIL is mostly a static tool: it reads files and Git history and decides. A few commands also **run code
from your project** (your tests, your npm scripts, commands you pass with `--check`). This page lists every
one of them, so you know what runs on your machine and what is isolated.

Short version:

- **Read-only (never runs project code):** `anvil gate`, the Guard pre-tool hook, the stop hook (unless you
  add `verifyOnStop` scripts), the MCP server tools, the dashboard, the GitHub App, `anvil cheat-bench`
  (it runs its own fixtures only).
- **Runs project code on your host, as your user:** `anvil prove`, `anvil loop`, `anvil lead`, `anvil verify SCRIPT`, `anvil learn`,
  `verifyOnStop` scripts in the stop hook, `anvil fix --verify`, the `anvil race` setup command, and
  `anvil patch-verify` without `--sandbox-image`.
- **Runs project code in an isolated container:** only `anvil patch-verify ... --sandbox-image IMAGE@sha256:...`.

ANVIL does **not** sandbox commands automatically. If you would not run `npm test` on a branch yourself,
do not point a host-executing mode at it either.

## Per mode

| Mode | What it executes | Where | Shell | Notes |
| --- | --- | --- | --- | --- |
| `anvil gate`, `gate --diff` | `git` (status, diff, log) | host | no | Static checks only. Does not run tests or scripts. |
| `anvil prove` | Your test command and the `--setup` command, up to four times | host, in temporary git worktrees | yes | The copies are deleted afterwards. The Action input `prove` does the same in CI; do not use it with `pull_request_target`. |
| Guard pre-tool hook (`anvil hook pre-tool`) | nothing | host | n/a | Pure function over the agent's proposed command or edit. Returns allow, ask or deny. |
| Stop hook (`anvil hook stop`) | `git`; plus each `verifyOnStop.scripts` entry if you configured any | host | no | Scripts run as `npm run-script --ignore-scripts NAME`. Names must match `^[a-zA-Z0-9][a-zA-Z0-9:_-]*$`. Default list is empty. |
| `anvil verify SCRIPT` | one npm script | host | no (Windows: `cmd /d /s /c` with the validated name) | `--ignore-scripts`, so `pre`/`post` lifecycle scripts do not run. |
| `anvil loop --check "CMD"` | `CMD`, before and after every agent attempt; the agent CLI you chose | host | **yes** for `--check` | `CMD` is run by your shell exactly as written, with `CI=1` and `FORCE_COLOR=0` added. Treat it like a line in a Makefile. |
| `anvil loop` with no `--check` | `npm test` (Node projects only, printed before it runs) | host | yes | Other ecosystems must pass `--check`. |
| `anvil lead` | each task's `checks` | host | **yes** | Same runner as `loop`. |
| `anvil race` | your setup command, then each agent | host, one Git worktree per agent | **yes** for the setup command | Worktrees separate files, not processes. |
| `anvil learn --verify "CMD"` / `--recheck` | `CMD`; on `--recheck`, the `verify:` command stored in each learned skill file | host | **yes** | `--recheck` prints each stored command before it runs. A skill file in the repo is trusted input, like a `package.json` script; review new ones before rechecking. |
| `anvil fix --verify` | your test command after repairs | host | no (Windows `.cmd`/`.bat` via `cmd`) | Rolls the repair back if tests fail. |
| `anvil patch-verify ID SCRIPT` | one npm script against an approved patch | host, in a temporary copy of the project | no | Optional `--install-dependencies` runs `npm ci --ignore-scripts` with empty npm config files. Can reach the network. |
| `anvil patch-verify ... --sandbox-image IMAGE@sha256:D` | the same script | **Docker container** | no | `--network=none`, `--read-only`, `--cap-drop=ALL`, `no-new-privileges`, process and memory limits, non-root user. Image must be pinned by digest. `--require-rootless` refuses to run on a rootful daemon. |
| `anvil cheat-bench` | its own fixtures, in temporary Git repos | host | yes, fixture commands only | `--challenge PATCH` applies an untrusted patch to a fixture with Git isolated from your global config. The patch is never executed. |
| MCP server tools | nothing from your project | host | n/a | Read, search and analyse only. File reads are limited to the workspace and refuse symlinks that leave it. |
| Dashboard (`anvil dashboard`) | `git`, the gate | host, bound to `127.0.0.1` | no | Same as `gate`. |
| GitHub App / Action | the gate on the PR diff | GitHub's runner | no | Does not run the PR's code. |

## What this means in practice

1. **`--check` is trusted input.** It is your command, run by your shell. ANVIL protects the check from the
   agent (it flags edits that weaken tests, and Guard asks before an agent edits CI or test config), but it
   does not protect your machine from the check.
2. **The agent itself runs on the host.** `loop`, `lead` and `race` start the agent CLI you chose
   (Claude Code, Codex, and so on) with that agent's own permission settings. ANVIL Guard sits in front of
   its shell commands; it is a policy layer, not a sandbox.
3. **For code you do not trust, use the container path.** Stage the patch, then run
   `anvil patch-verify ID test --sandbox-image node@sha256:... --require-rootless`.
4. **Timeouts stop the whole process tree** in `loop`, `lead` and `race`: the check runs in its own process group
   on macOS and Linux, and `taskkill /T` is used on Windows, so a hung test does not leave children behind.

See also: [THREAT-MODEL.md](THREAT-MODEL.md) for trust boundaries, [../security-model.md](../security-model.md)
for Guard rules, and [../performance.md](../performance.md) for how much time each read-only mode adds.
