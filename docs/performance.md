# Performance: how much time ANVIL adds

ANVIL sits in an agent's loop, so its own run time matters. This page reports what it costs, measured on
real repositories, with the script so you can rerun it.

## Results

Machine: Linux, 2-core Intel Xeon @ 2.10 GHz, Node 22. 15 runs per cell (5 for the full gate),
median / p95 in milliseconds. `node -e ""` alone takes 18 ms on this machine. The last two columns
compare the medians with the build before the fixes below (v2.5.0 plus #158), measured in the same session.

| Repo (pinned SHA as in the [history replay](agents-cheat-benchmark.md)) | Tracked files | Guard pre-tool hook | `gate --diff` (stop hook) | Full `gate` | `gate --diff` before → now | Full `gate` before → now |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ky | 115 | 48 / 52 | 246 / 283 | 165 / 175 | 1,054 → 246 | 532 → 165 |
| click | 179 | 49 / 62 | 251 / 287 | 141 / 167 | 1,302 → 251 | 481 → 141 |
| cobra | 66 | 49 / 52 | 222 / 227 | 117 / 141 | 877 → 222 | 475 → 117 |
| ripgrep | 231 | 49 / 52 | 229 / 273 | 154 / 159 | 1,390 → 229 | 488 → 154 |
| gson | 320 | 62 / 65 | 270 / 308 | 149 / 168 | 1,404 → 270 | 483 → 149 |
| AutoFixture | 1,095 | 55 / 67 | 246 / 349 | 127 / 131 | 1,836 → 246 | 455 → 127 |
| ANVIL itself | 1,253 | 51 / 57 | 805 / 900 | 755 / 803 | 2,417 → 805 | 753 → 755 |

What each column means:

- **Guard pre-tool hook** runs before every shell command or edit the agent makes. This is the number an
  agent session feels most: about 50 ms per tool call, of which about 18 ms is Node starting up.
- **`gate --diff`** is what the stop hook runs once, when the agent says it is done. One test file is
  changed so the integrity checks have work to do.
- **Full `gate`** is the static gate over the whole repo, as in CI.

## Large repositories

Measured on 2 January 2027 (3.6.0) with Node 22 on Linux with 2 cores. The repository is generated: many small JavaScript files, one changed source file and one test. It shows how the time grows with the number of files, not with the size of an application. Windows opens files more slowly, so expect more there.

| Files | Command | First run | Median | Slowest | Peak memory |
| ---: | --- | ---: | ---: | ---: | ---: |
| 5,000 | check | 0.9 s | 1.0 s | 1.1 s | 103 MB |
| 5,000 | check --staged | 1.2 s | 1.2 s | 1.2 s | 105 MB |
| 5,000 | gate (whole project) | 1.3 s | 1.3 s | 1.4 s | 105 MB |
| 5,000 | mutate, 2 bugs or more | 1.3 s | 1.3 s | 1.5 s | 67 MB |
| 50,000 | check | 6.5 s | 5.8 s | 6.5 s | 163 MB |
| 50,000 | check --staged | 8.3 s | 7.6 s | 8.3 s | 166 MB |
| 50,000 | gate (whole project) | 9.1 s | 9.7 s | 9.9 s | 168 MB |
| 50,000 | mutate, 2 bugs or more | 2.9 s | 2.9 s | 3.2 s | 76 MB |

- **`check` and `gate` grow with the number of files**, because following a value from a request to a query needs the other source files too. `check` reads only the changed files for secrets.
- **`mutate` hardly grows**, because it runs the tests next to the change first. With a real project, your own tests take most of the time. See [the guide](guides/mutate.md#speed).
- **One very long line** (630,000 characters, as in minified files) took 6.2 s in 3.5.0 and takes 0.3 s now.

Repeat it with `npm run build && node scripts/measure-large-repo.mjs`.

## What made it faster

- **Guard hook (#158):** `anvil hook pre-tool` used to load every CLI command and the gate engine before
  deciding: 550–590 ms per tool call. It now loads only the hook.
- **Every command loads only its own code:** the command registry imports a command's module when that
  command runs, instead of all ~100 commands up front (about 0.4 s saved on every `anvil` call).
- **`gate --diff` no longer builds the architecture impact map.** The gate only needs the list of changed
  files, but it also parsed every source file with the TypeScript compiler to work out which modules each
  change affects, then threw that away.

The gate's findings and exit codes are unchanged: the JSON reports of `gate` and `gate --diff` were compared
with the previous build on ky, click and gson (with an honest change and with a skipped test) and on ANVIL
itself, and were identical. `tests/hook-fast-path.test.ts` and `tests/git-intelligence.test.ts` keep these
paths fast.

On ANVIL's own repo (1,253 files) the full gate still takes about 0.75 s: there the time goes into the
security and code-review scans of the files themselves.

## Rerun it

```bash
npm run build
node scripts/measure-overhead.mjs path/to/repo [more repos] --runs 15        # table
node scripts/measure-overhead.mjs path/to/repo --json                        # raw numbers
```

The script edits one test file for the `--diff` run and restores it byte for byte afterwards. It does not
run your tests. Numbers depend heavily on the machine and disk; compare runs on the same machine only.
