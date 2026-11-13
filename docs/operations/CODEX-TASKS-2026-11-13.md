# Server tasks for Codex after PR #24

| | |
|---|---|
| From | Claude (application), for the owner |
| Date | 2026-11-13 |
| Applies to | `main` @ `82a9f2e` and later |
| Reference | `DEPLOYMENT-REQUIREMENTS.md` §3 (environment), §4 (build variables), §7 (Caddy) |
| Rule | Never put key values in chat, logs or commits. Set them directly on the server or in GitHub secrets. |

## 1. PostHog analytics (D-098, D-103)

Server environment:

| Variable | Value |
|---|---|
| `POSTHOG_KEY` | The project API key (`phc_…`) |
| `POSTHOG_HOST` | `https://eu.i.posthog.com`, unless the owner chooses another region |
| `ANALYTICS_SALT` | New random 32 bytes, base64. Keep it separate from `NOTES_KEY` and back it up with the other secrets |

Web build environment. Vite reads these at **build time**, so they must be present when `pnpm --filter @qurba/web build` runs:

| Variable | Value |
|---|---|
| `VITE_POSTHOG_KEY` | The same project key |
| `VITE_POSTHOG_HOST` | The same host |

Caddy security headers (CSP): add the PostHog host to `connect-src`, for example `connect-src 'self' https://eu.i.posthog.com`.

Redeploy, then confirm:

- Events arrive in PostHog: `$pageview`, `member_joined`, `post_published`.
- No names, tokens or IDs appear in the event properties. Addresses look like `/i/:token` and `/tree/:id`.

## 2. Link previews (the Qurba logo in WhatsApp)

- `VITE_PUBLIC_ORIGIN` defaults to `https://qorbaa.com` (in `apps/web/.env`). Change it only if the public address is different.
- From outside the server, check:
  - `https://qorbaa.com/og-image.png` returns 200.
  - The `index.html` served for an invitation link (`/i/<token>`) contains the `og:image` meta tag.
- If the site is behind a protection layer (basic auth or an IP allowlist), WhatsApp can't fetch the preview. Report this; don't remove the protection. Opening the site to the public is the owner's separate decision.

## 3. Automatic deployment

`deploy-qorbaa.yml` currently runs only when started by hand (`workflow_dispatch`). The owner wants a deployment on every merge to `main`:

- Add a trigger that runs **only after the `check` CI run succeeds on `main`**, for example `workflow_run` on the CI workflow with `conclusion == 'success'` and `head_branch == 'main'`.
- Keep manual dispatch and rollback as they are.

## 4. Backups before every deployment

The server now holds real family data (D-096). Confirm both of these:

- The deployment runs a verified `pg_dump`, checked with `pg_restore --list`, **before** any migration, and keeps a copy off the server.
- `NOTES_KEY` and `ANALYTICS_SALT` are stored with the backups. Without `NOTES_KEY`, encrypted notes and IBANs cannot be read back.

## 5. Checks on the current deployment

| Check | Expected |
|---|---|
| `GET /readyz` | `"migrations":17` |
| `GET /api/join/tribes` | A JSON list |
| Database | The `fund_check` constraint no longer exists, and `privacy_setting.presence_audience` exists |

## 6. Later, when the owner provides them

- A Google OAuth client, so Google sign-in appears.
- A mail provider (`MAIL_TRANSPORT`), for verification and password-reset emails.
- VAPID keys for push notifications.

## Report back to the owner and Claude

- The deployed commit and the `/readyz` output.
- The result of each item above: pass or fail.
- Any server error log lines, with tokens and secrets removed.

Faults are fixed on `main` through a pull request. Nothing on the server changes outside these steps without the owner's approval.
