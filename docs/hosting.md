# Host Mayor Pony

Deploy this repository to Vercel as a project with no framework preset and Node 24. The endpoint is `/api/github/webhook`. It requires a public HTTPS URL that GitHub can reach without Vercel login or deployment protection.

## GitHub App settings

- Webhook: Active, with the deployed production URL followed by `/api/github/webhook`.
- Webhook secret: a randomly generated secret, set identically in GitHub and the host.
- Repository permissions: Issues read/write; Pull requests read-only; Contents read-only; Metadata read-only (automatic). Pull requests read/write is accepted but is unnecessary for this implementation.
- Subscribe to Issue comment events. Other events, including pull request reviews, are acknowledged but ignored. Tallies refresh when a maintainer invokes a command.
- No OAuth callback, setup URL, user access token, or device flow is needed.
- Generate an App private key in the GitHub App settings.

## Vercel environment variables

| Variable | Value |
| --- | --- |
| GITHUB_APP_ID | 6218013 (Mayor Pony's App ID) |
| GITHUB_APP_PRIVATE_KEY | The generated PEM private key (actual multiline PEM or escaped newlines) |
| GITHUB_WEBHOOK_SECRET | The same webhook secret configured in GitHub |
| MAYOR_BOT_LOGIN | Optional; defaults to mayor-pony[bot] |
| MAYOR_REGISTRY_REPOSITORY | Optional; public owner/repo containing the shared registry |
| MAYOR_REGISTRY_PATH | Optional; defaults to .github/mayor.json |

Add the private key and webhook secret directly as sensitive production environment variables; never commit them. Redeploy after updating environment variables. The function deliberately returns 503 if the webhook secret is missing. The app uses the installation ID from a signed delivery and requests an installation token limited to the triggering repository, with write permission only for issues.

Install the app on a test repository, create a public registry with real consenting members, and run `/mayor status stewards` first (no mentions). Verify the reply is authored by mayor-pony[bot], then test a request with the intended participants.

## Delivery handling

The endpoint verifies HMAC-SHA256 over the raw request body before parsing JSON, ignores unsupported events and bot comments, and verifies current comment contents and caller permissions. Responses are synchronous: a large thread or slow GitHub API may exceed GitHub's delivery timeout. GitHub does not automatically redeliver failed webhooks; use the App's Recent deliveries page to inspect and redeliver them. Sequential duplicate commands are suppressed via bot-comment markers. Simultaneous deliveries across function instances may race; durable queueing and distributed locking are not implemented. External public registries use unauthenticated GitHub reads and are subject to public API rate limits.

The app does not make any changes beyond posting comments. It does not automatically update tallies, grant permissions, or enforce thresholds.
