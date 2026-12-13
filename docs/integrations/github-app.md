# ANVIL GitHub App

See the [GitHub App quickstart](../github-app.md) for installation, first PR checks and comment commands.

For project inspection and engineering workflows, use the local ANVIL CLI/dashboard:

```bash
npm install --global anvil-engineering-workbench
anvil init ./my-project
anvil inspect ./my-project
anvil dashboard ./my-project
```

Open the local URL printed by `anvil dashboard`. The dashboard operates on the workspace path you provide. GitHub App installation is a separate connection step and does not automatically upload or scan that local workspace.

## Server endpoints

- `GET /api/github/health` reports whether required server environment variables are present.
- `GET /api/github/install` redirects to the configured GitHub App installation page.
- `GET /api/github/login` starts GitHub App user authorization using one-time state and PKCE.
- `GET /api/github/callback` exchanges the authorization code, verifies the GitHub user, and records only installations that GitHub confirms the user can access.
- `GET /api/github/setup?installation_id=...` checks the signed-in user's installation access before completing setup.
- `GET /api/github/me` returns the signed-in user's ID, login, verified installations, accessible repositories and sign-in refresh status.
- `POST /api/github/logout` revokes the local server-side session.
- `GET /api/app?op=badge&name=owner/repo` returns a live public SVG verification badge (`Shield` + `Readiness`) for installed public repositories (private repositories never expose scores).
- `POST /api/github/webhook` verifies GitHub's `X-Hub-Signature-256` header, persists installation metadata, posts/updates sticky PR verification receipts (and Check Runs when permitted) on `pull_request` events, and runs `/anvil` comment commands on `issue_comment` events.

## Vercel environment variables

Configure these in Vercel Project Settings → Environment Variables. Never commit or share their values:

- `GITHUB_APP_SLUG`
- `GITHUB_APP_ID`
- `GITHUB_APP_PRIVATE_KEY`
- `GITHUB_WEBHOOK_SECRET`
- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `GITHUB_CALLBACK_URL`
- `KV_REST_API_URL` (or `UPSTASH_REDIS_REST_URL`)
- `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_TOKEN`)

The Redis token must have write access. The read-only token is not sufficient.

## GitHub App settings

- Homepage: `https://github.com/AdityaaaTiwari/ANVIL`
- Webhook: `https://anvil-virid-sigma.vercel.app/api/github/webhook`
- User authorization callback URL: `https://anvil-virid-sigma.vercel.app/api/github/callback`
- Setup URL: `https://anvil-virid-sigma.vercel.app/api/github/setup`
- Enable pull request and issue comment events. The webhook also handles installation and installation repository events.
- Grant Metadata read-only and Contents, Pull requests, Issues and Checks read and write for the full [app functionality](../github-app.md).
