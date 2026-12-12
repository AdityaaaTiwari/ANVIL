# Performance: how much time ANVIL adds

ANVIL sits in an agent's loop, so its own run time matters. This page reports what it costs, measured on
real repositories, with the script so you can rerun it.

## Results

Machine: Linux, 2-core Intel Xeon @ 2.10 GHz, Node 22. 15 runs per cell (5 for the full gate),
median / p95 in milliseconds. `node -e ""` alone takes 26 ms on this machine.

| Repo (pinned SHA as in the [history replay](agents-cheat-benchmark.md)) | Tracked files | Guard pre-tool hook | `gate --diff` (stop hook) | Full `gate` |
| --- | ---: | ---: | ---: | ---: |
| ky | 115 | 66 / 76 | 1,423 / 1,538 | 670 / 700 |
| click | 179 | 66 / 72 | 1,675 / 1,793 | 624 / 643 |
| cobra | 66 | 67 / 74 | 1,135 / 1,293 | 581 / 600 |
| ripgrep | 231 | 62 / 71 | 1,851 / 2,069 | 641 / 655 |
| gson | 320 | 66 / 70 | 1,844 / 2,002 | 632 / 671 |
| AutoFixture | 1,095 | 67 / 75 | 2,443 / 3,014 | 752 / 796 |
| ANVIL itself | 1,226 | 82 / 90 | 3,328 / 3,693 | 1,249 / 1,353 |

What each column means:

- **Guard pre-tool hook** runs before every shell command or edit the agent makes. This is the number an
  agent session feels most: about 65 ms per tool call, of which about 26 ms is Node starting up.
- **`gate --diff`** is what the stop hook runs once, when the agent says it is done. One test file is
  changed so the integrity checks have work to do.
- **Full `gate`** is the static gate over the whole repo, as in CI.

## Before and after the hook fast path (v2.6.0)

Until v2.5.0, `anvil hook pre-tool` loaded every CLI command and the gate engine before deciding, which cost
**550–590 ms per tool call** on the same machine. The hook now loads only what it needs; the stop gate is
loaded on demand. Same decisions, about 8x faster. `tests/hook-fast-path.test.ts` keeps it that way.

## Known slow spot

`gate --diff` is slower than a full `gate` on every repo above (about 2x). The diff mode also runs the
test-integrity checks against Git history, which the full gate does not. It is still a one-off cost at the end
of a session, but it is the next thing to make faster.

## Rerun it

```bash
npm run build
node scripts/measure-overhead.mjs path/to/repo [more repos] --runs 15        # table
node scripts/measure-overhead.mjs path/to/repo --json                        # raw numbers
```

The script edits one test file for the `--diff` run and restores it byte for byte afterwards. It does not
run your tests. Numbers depend heavily on the machine and disk; compare runs on the same machine only.
