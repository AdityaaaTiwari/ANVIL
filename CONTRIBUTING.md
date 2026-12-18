# Contributing to ANVIL

Thank you for your interest in contributing to ANVIL!

## Governance & Contribution Model

To maintain code stability and security:
- **No Direct Pushes:** Direct commits or pushes to the `main` branch are blocked.
- **Review First:** All contributions must be submitted as Pull Requests (PRs) from your own fork.
- **Maintainer Approval:** Every PR requires review and approval from the maintainer (@AdityaaaTiwari) before it can be merged.

## Your first PR in 15 minutes

Start with one of the 6 open [good first issues](https://github.com/AdityaaaTiwari/ANVIL/labels/good%20first%20issue) — most add a framework request source or a focused test:

1. **Clone, install, and run one fast test file:**
   ```bash
   git clone https://github.com/<you>/ANVIL.git
   cd ANVIL
   npm ci
   npx vitest run tests/review-taint.test.ts
   ```
2. **Find where request sources live:** open `src/core/review-taint.ts` and inspect the `frameworks` sources table (`lines 28–47`). Each entry lists file `extensions` plus `parameter`, `expression`, or `route` patterns for a web framework.
3. **Add a test:** add a minimal case in `tests/review-taint.test.ts` covering both the unsafe pattern (flagged) and the safe/parameterized pattern (not flagged).
4. **Commit clearly:** use a concise conventional subject (`feat: ...`, `fix: ...`, `docs: ...`) with no unneeded trailers, run `npm run lint`, and open a PR against `main`.

## How to Contribute

See the [testing guide](docs/TESTING.md) for the verification layers and how to run them locally.

1. **Fork the Repository:** Create a fork under your personal GitHub account.
2. **Clone & Branch:** Clone your fork and create a descriptive branch:
   ```bash
   git checkout -b feature/your-feature-name
   ```
3. **Run Checks Locally:** Ensure all checks pass before submitting:
   ```bash
   npm ci
   npm run format:check
   npm run lint
   npm run build
   npm test
   ```
   If you changed `catalog/` or bumped the version, regenerate the Claude Code plugin with `npm run build && node dist/cli.js plugin build` and commit `plugin/`. CI fails when it is stale.
4. **Commit Clearly:** Write concise, clear commit messages describing your changes.
5. **Open a Pull Request:** Submit your PR against the `main` branch of the upstream repository. Complete the PR template checklist.

## Guidelines

- Keep pull requests focused on a single change or fix.
- Include automated tests for any new functionality or bug fixes.
- Never commit credentials, secrets, private keys, or sensitive environment variables.
- Contributions are licensed under the repository's MIT License.
