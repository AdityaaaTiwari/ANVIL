# Testing ANVIL

Run `npm ci` from the checkout with Node.js 22 or later.

| Layer | What it proves | How to run |
| --- | --- | --- |
| Unit | Individual parsers, rules, and helpers handle their inputs and errors. | `npx vitest run` |
| Contract | Commands, agent hook adapters, and API handlers honor specific inputs, output shapes, and error behavior in-process. | `npx vitest run tests/core-contracts` |
| Mutation | Assertions detect deliberate changes to selected Guard, integrity, and workspace-boundary code. | `npm run mutation` or `npx stryker run --mutate "src/core/harness-hooks.ts:252-623"` |
| Benchmark | Guard and integrity classify a fixed suite of cheating and honest changes. History replay measures flags on previously reviewed commits. | `npm run build`, then `node dist/cli.js cheat-bench` or `node dist/cli.js cheat-bench --history <repo>` |
| End to end | The packed CLI, standard MCP client, GitHub Action, website, and dashboard work through their user-facing interfaces. | Follow the instructions below. |

The [test coverage report](archive/TEST-COVERAGE-REPORT.md) records mutation scores and surviving mutants. The [benchmark methodology](agents-cheat-benchmark.md) defines the cases and known blind spots.

## End-to-end tests

```sh
npm run build
npx playwright install chromium
npm run test:e2e
```

On a Linux host that lacks Chromium's system libraries, use `npx playwright install --with-deps chromium`. To use a Chrome or Chromium that is already installed instead, set `ANVIL_E2E_CHROMIUM=/path/to/chrome`. The regular Vitest run leaves out `tests/e2e/`. The E2E runner packs the current build, installs the tarball with npm in a temporary project, and invokes the installed entry point. Package installation may use the npm registry. Projects and homes are temporary, and the Playwright tests use local HTTP servers.

The **ANVIL Action E2E** [workflow](../.github/workflows/e2e-action.yml) copies independent Git fixtures, exercises the local composite action, and checks the honest outcome, the blocked skip, and the corresponding SARIF files. It runs on pull requests and by manual dispatch.

## What still needs manual verification

These tests do not launch real Claude Code, Cursor, Codex, or Gemini sessions. The hook contracts use fixture payloads, and the install test checks hook registration and uninstall in a temporary home. Agent upgrades and platform-specific behavior inside those live sessions still need manual verification.
