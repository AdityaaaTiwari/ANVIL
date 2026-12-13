# From installation to your first ANVIL PR check

The ANVIL GitHub App (`anvil-workbench`) reviews changes to agent configuration, estimates change risk and posts a verification receipt on pull requests. No workflow file is needed. Installing the app alone leaves your repository files unchanged.

## Try it on one repository

1. [Install ANVIL](https://github.com/apps/anvil-workbench/installations/new) on your account or organization. If GitHub asks for owner approval, wait for that approval before testing.
2. Choose **Only select repositories**, select a test repository and confirm **Install**. You can expand access later in [GitHub installation settings](https://github.com/settings/installations).
3. Follow the redirect and authorize GitHub sign-in. You can also open the [Control Center](https://anvil-virid-sigma.vercel.app/app/) and select **Sign in with GitHub**. Use an account with access to the installation. Sign in again after changing repository selection.
4. Open a small PR, such as a README edit. Alternatively, post `/anvil analyze` in a new issue comment to request a setup PR. Review the proposed files before merging. If the configuration is current, ANVIL replies without opening a PR.

On the PR's **Conversation** tab, look for **ANVIL Pull Request Verification**. The comment shows the Shield score, changed-file risk, test-file signals, a shortened receipt digest and the head commit. Check **Checks** for **ANVIL**. Push another commit and look for the updated comment and a check on the new head.

Critical or high Shield findings in changed files fail the check. Other findings in changed files or high or critical change risk give a neutral result. Otherwise the check succeeds. Test signals come from file changes. Use CI to execute your tests.

## Commands

Start the first nonblank line of a new issue or PR conversation comment with a command. Edits and bot comments are ignored. ANVIL accepts GitHub's owner, member and collaborator associations. For other authors it checks for write, maintain or admin permission.

| Comment | Result |
| --- | --- |
| `/anvil help` | List available commands. |
| `/anvil analyze` or `/anvil setup` | Inspect the default branch and propose agent files on `anvil/setup`. |
| `/anvil repair` | Refresh managed files on `anvil/repair`. Review the diff for local customizations. |
| `/anvil audit` | Run Shield on the PR head or, for an issue, the default branch. |
| `/anvil doctor` | Check the default branch for missing or outdated ANVIL files. |
| `/anvil risk` | Explain change risk and suggest reviewers on a PR. |

To narrow setup, try `/anvil analyze --targets claude,codex --profile minimal`. Setup and repair can update their existing branches. Keep your own work on a separate branch.

## Permissions and deliveries

The [handlers](../src/github/app-handlers.ts) and [GitHub client](../src/github/github-client.ts) use the following repository permissions for full functionality. GitHub displays the configured grants during installation.

| Permission | Access | Used for |
| --- | --- | --- |
| Metadata | Read | Repository identity, default branch and collaborator access checks |
| Contents | Read and write | Read trees, files and commits. Create setup and repair commits and branch references |
| Pull requests | Read and write | Inspect PRs and changed files, open setup and repair PRs |
| Issues | Read and write | Read, post and update conversation comments |
| Checks | Read and write | Publish the ANVIL check on the head commit |

The [webhook](../api/github/webhook.ts) accepts signed deliveries at `/api/github/webhook` and handles four event types.

- `installation` records installation changes and removes the record on `deleted`.
- `installation_repositories` refreshes installation metadata when selection changes.
- `pull_request` runs verification for `opened`, `synchronize`, `reopened` and `ready_for_review`.
- `issue_comment` processes `created` commands on issues and PRs.

## Data and removal

Sign-in uses GitHub OAuth with PKCE to read your identity, installations and accessible repositories. The browser gets an opaque, secure HTTP-only session cookie. GitHub access tokens are used during requests and are never saved in KV.

ANVIL reads file paths, manifests, recent commit messages, PR file changes, agent instructions, hooks, workflows and configuration. It can also read committed ANVIL state, memory, instincts and receipts. Shield uses temporary files removed after scanning. ANVIL never stores repository source code in KV. Comments, checks and proposed changes live on GitHub.

| Server-side KV (Redis) | Retention |
| --- | --- |
| OAuth state, verifier and optional installation ID | Consumed on callback or expires after 10 minutes |
| Session with user ID, login, installation IDs, repository names and privacy flags | Eight hours or successful logout |
| Installation ID, app ID, account, selection mode, target, suspension and timestamps | Until the uninstall delivery deletes the record |
| Repository activity with time, event, action, details and links | Latest 50 entries per repository, no automatic expiry |
| Badge cache with repository name, privacy, scores and latest PR summary | 30 days from the last write |

To disconnect, sign out of the Control Center and uninstall ANVIL in the account or organization's GitHub App settings. Revoke user authorization separately in GitHub's application settings. Uninstalling leaves GitHub comments, commits and checks in place. Remove merged configuration through a reviewed change.

For immediate cleanup, ask the deployment operator to remove remaining records for your installation and repositories. Provide the installation ID and repository names only. Operators should verify ownership, check that the installation record is gone, and remove the corresponding `anvil:repo:<owner/repo>:events` and `anvil:repo:<owner/repo>:badge` keys using lowercase names. End active sessions or let them expire. Never send a key, token or session cookie.

## Troubleshooting

- **No PR comment.** Confirm the repository is selected and the installation is active. Push a commit to trigger a fresh delivery. Look under Checks as well. GitHub can deny one write while allowing the other. Check Issues, Pull requests and Checks permissions and approve any pending access changes.
- **Private repository missing.** Confirm both your GitHub account and the app have access, then sign in again. Private scores are hidden from public badges. Open the repository in the Control Center.
- **No response to a command.** Post a fresh conversation comment as a trusted collaborator. Inline review comments do not trigger `issue_comment`.
- **Webhook failures.** Ask the app operator to inspect recent deliveries for the event, action and response. Verify the webhook URL and JSON payload. A 401 means signature verification failed. Check that the configured secret matches and the raw body reaches the handler unchanged. A 502 can indicate a failed GitHub API call. Correct the configuration before redelivery. A 200 with `ignored` can mean the event was unsupported or installation details were missing.
- **503 or “GitHub App setup is incomplete”.** Retry later or contact the operator. Check `/api/github/health` for missing settings, then verify the app slug, ID, private key, webhook secret, OAuth credentials, callback URL and writable HTTPS KV connection against the [deployment guide](integrations/github-app.md). Health checks presence only. A session lookup can also fail when storage is unreachable.

## App or GitHub Action?

Choose the app for team-wide onboarding, automatic comments, checks and the hosted Control Center. Choose the [GitHub Action](../README.md#github-action-usage) to run the gate in your own workflow with a checked-out workspace, a pinned version and CI policy. Teams can use both and require the CI job before merging.
