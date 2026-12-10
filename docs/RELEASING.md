# Releasing ANVIL

Every release updates everything a user can see, not only `package.json`. Work through this list on the release branch before the tag is pushed.

## 1. Version strings

- Replace the old version everywhere it appears (`git grep -n "<old version>"`): `package.json`, `package-lock.json` (the two ANVIL entries only), `server.json`, `.well-known/mcp/server.json`, the plugin manifests, `plugin/hooks/hooks.json`, `action.yml`, `src/commands/shared.ts`, `src/core/sarif-formatter.ts`, `src/core/dashboard-server.ts`, `src/core/harness-installer/lifecycle.ts`, `api/app.ts`, `api/github/webhook.ts`, the README and the five translations, `llms.txt` and `public/llms.txt`, `docs/getting-started.md`, `docs/guides/cheat-bench.md` and `public/index.html`.
- Leave released history alone: earlier `CHANGELOG.md` sections, `docs/releases/v*.md` for earlier versions, and unrelated dependency versions.

## 2. Release text

- Rename `## Unreleased` in `CHANGELOG.md` to `## X.Y.Z — <one-line summary> (<Month Year>)`.
- Write `docs/releases/vX.Y.Z.md`: what changed in plain words, a "Numbers" table with the source of every number, and the upgrade command. The GitHub release page is built from this file.
- For a new minor version, update the **New in X.Y** note in `README.md` and the announcement pill in `public/index.html`, and the supported-versions table in `SECURITY.md`.

## 3. Numbers and pictures

- Every published number must match a fresh run: the cheat benchmark (`anvil cheat-bench --json`), the history replays, the Guard replay, the baseline checkers in `docs/agents-cheat-benchmark.md`, the site test count and the mutation report. Label anything not re-measured with the date and version it was measured on.
- Retake the screenshots that show a version or numbers: `docs/anvil-hero.png` (the site's first screen at 1440×900, after the terminal replay finishes) and `public/assets/dashboard-local.jpg` (`anvil dashboard .` on this repository, Policy & Gate tab). Delete images that are no longer used.
- Regenerate `public/assets/gate-demo.json` (`npm run site:demo`) and `docs/cli-reference.md` (`npm run docs:cli`).

## 4. Check, tag, publish

- `npm run lint`, `npm run docs:check`, `npx vitest run`, `npm run build`, `node dist/cli.js gate .`.
- Merge the release PR, then push the tag: `git tag vX.Y.Z && git push origin vX.Y.Z`.
- `release.yml` publishes to npm with provenance, creates the GitHub release from `docs/releases/vX.Y.Z.md`, and publishes `server.json` to the MCP Registry.
- GitHub releases in this repository are **immutable**: once the tag is pushed, the release page cannot be edited or re-created, so the release notes must be final before tagging. If only the MCP Registry step failed, run the **Publish to MCP Registry** workflow (`mcp-registry.yml`) with the tag.
- Afterwards, check that npm, the GitHub release page, the MCP Registry and the website show the new version, and update the repository description and topics on GitHub if a headline number changed.
