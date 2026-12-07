# Deployment requirements (Qurba MVP v3)

| | |
|---|---|
| Status | 2026-11-13. Written from the code on branch `ccr-6c715840-i5ltb0` (PR #21). Update this page in the same PR as any change to settings, ports, paths or commands. |
| Who does what | Infrastructure, server, Docker, Caddy, database, secrets, backups: **the owner** (with his tools). Application code, tests, this page: **Claude** (D-090). Nothing is changed on the server from the application side without coordination. |
| Secrets | **No real secret appears in this page or in the repository.** Values below are placeholders. Secrets live only in the server's secret store or `.env` files that are never committed. |
| Hosting rule | Core data and backups stay in Saudi Arabia (D-041): Oracle Cloud region **Saudi Arabia Central (Riyadh)**, Ampere A1 (**ARM64**). |

## 1. What runs

| Component | What it is | Listens on | Public? |
|---|---|---|---|
| **Caddy** | TLS (Let's Encrypt), static web app, reverse proxy to the API | 80, 443 | Yes, the only public entry |
| **qurba-api** | NestJS on Node.js 22 (`services/api`), one process; includes the Web Push worker | `HOST:PORT`, default `0.0.0.0:3000` | **No**: only Caddy reaches it |
| **PostgreSQL 16** | The only database (no Redis, no other store) | 5432 | **No**: only the API and the backup tool |
| **Web app** | Static files built from `apps/web` (Vite) | served by Caddy | Yes |

There is no other service: no queue, no cache, no object store. Photos (≤ 1 MB) live in PostgreSQL. Running more than one API instance is safe (the push worker takes a database advisory lock), but one is enough at MVP scale.

Outbound connections the API may make (open them in the firewall only when the feature is configured):

| To | When | Data sent |
|---|---|---|
| `oauth2.googleapis.com:443` | Google sign-in is configured | The authorization code; Google returns only the member's `sub` |
| The push services of browsers (e.g. `*.push.apple.com`, `fcm.googleapis.com`, `updates.push.services.mozilla.com`) on 443 | VAPID keys are configured | A content-free payload: «لديك إشعار جديد». No names, no personal data (D-055) |
| The mail provider | When a provider adapter is added (none yet) | The recipient's address and a link |

## 2. Versions and ARM64

| Item | Requirement | ARM64 notes |
|---|---|---|
| Node.js | **22.x** (`engines.node >= 22`); tested on 22.23 | Official `node:22-bookworm-slim` images are multi-arch (`linux/arm64`). Prefer the **glibc** (Debian) image over Alpine. |
| pnpm | **10.28.0** (`packageManager`) via `corepack enable` | — |
| PostgreSQL | **16** | Official `postgres:16` image is multi-arch. Uses `gen_random_uuid()` (built in since 13): **no extension needed**. |
| Native modules | Only `@node-rs/argon2` (password hashing) | The lockfile includes prebuilt `linux-arm64-gnu` and `linux-arm64-musl` binaries; nothing compiles. **Run `pnpm install` inside the ARM64 image** (or the build stage on ARM64), never copy `node_modules` from an x86 machine. |
| Everything else | Pure JavaScript (`pg`, `web-push`, NestJS, React) | — |
| Build tools | Not needed at runtime (no `node-gyp` builds) | — |

## 3. Environment variables (API)

Set them in the API container only. The API **refuses to start** in production (`NODE_ENV=production`) when a required value is missing or unsafe, and prints why (exit code 78). Optional integrations only print a warning and stay hidden in the app.

| Variable | Required | Example (placeholder) | Meaning |
|---|---|---|---|
| `NODE_ENV` | yes | `production` | Turns on secure cookies and the strict settings check |
| `DATABASE_URL` | yes | `postgres://qurba_app:<password>@db:5432/qurba` | The runtime database user (see §5) |
| `APP_ORIGIN` | yes in production | `https://qurba.example` | The public origin, **https, no trailing slash**. Used in mailed and invitation links, the Google redirect, and the request-origin check |
| `NOTES_KEY` | yes in production | output of `openssl rand -base64 32` | 32 random bytes, base64. Encrypts private notes, fund IBANs, help requests and hidden donors (AES-256-GCM). **Losing it makes that data unreadable; changing it needs a re-encryption step.** Back it up apart from the database backups. |
| `PORT` | no | `3000` | API port |
| `FUND_SINGLE_APPROVAL` | no | unset | #152 D-222: leave **unset** (fund spending needs two approvals). `allowed` lets a family choose single approval; set it only after the owner and the regulator approve. |
| `HOST` | no | `0.0.0.0` | Bind address (inside a container keep `0.0.0.0`; do not publish the port) |
| `TRUST_PROXY` | no | `loopback` (default), `1`, or a subnet like `172.16.0.0/12` | Express `trust proxy`, so rate limits see the visitor's IP behind Caddy. Set it to the Docker network subnet when Caddy runs in another container |
| `GOOGLE_CLIENT_ID` | optional | `xxxxxxxx.apps.googleusercontent.com` | Google sign-in. Without it the button is hidden |
| `GOOGLE_CLIENT_SECRET` | optional (with the id) | `<secret>` | Google sign-in |
| `VAPID_PUBLIC_KEY` | optional | from `npx web-push generate-vapid-keys` | Web Push. Without it no push is sent and the app says so |
| `VAPID_PRIVATE_KEY` | optional (with the public key) | `<secret>` | Web Push |
| `VAPID_SUBJECT` | with VAPID | `mailto:ops@qurba.example` | Contact for the push services |
| `PUSH_WORKER` | no | `off` | Stops the in-process push worker (e.g. on a second instance) |
| `MAINTENANCE_WORKER` | no | `off` | Stops the hourly retention job on this instance (help-request narratives 90 days after closure, import staging after 30 days, ended sessions, old sign-in and rate-limit rows). Leave it on in at least one instance; several instances are safe (advisory lock) |
| `PUSH_EXTRA_HOSTS` | no | (unset) | Comma-separated extra push-service hosts. Push subscriptions are accepted only for https endpoints on known push services (FCM, Apple, Mozilla, Windows). **Leave unset in production**; only tests use it |
| `POSTHOG_KEY` | optional | `phc_…` (project API key) | Usage analytics from the server (D-098). Without it nothing is sent |
| `POSTHOG_HOST` | with the key | `https://us.i.posthog.com` on Oracle (the code's default is EU) | PostHog region. The Oracle deploy accepts only the US host, which the CSP allows (`docs/operations/POSTHOG.md`) |
| `ANALYTICS_SALT` | recommended with the key | 32+ random bytes, base64 | Key for the analytics id (HMAC of the account id). Defaults to `NOTES_KEY`; set its own so the two are independent. Changing it starts new analytics ids |
| `MAIL_TRANSPORT` | no | (unset) | No mail provider exists yet. `dev-console` is **refused in production** |

Google OAuth client settings: type "Web application", **authorized redirect URI** `https://<your-domain>/api/auth/google/callback`, scope `openid` only.

Android uses that same Google OAuth client and HTTPS callback. Apply migration 057 with the API deployment before enabling it on a device. Verify that `GET /api/auth/methods?client=android` reports `googleAndroid: true` and test linking and sign-in through the browser return screen and the installed Android app.

Not used by the API: `WEB_ORIGIN` (development seed only), `TEST_DATABASE_URL` (tests only).

### Android Firebase push (separate from Web Push and Google sign-in)

The Android FCM sender is off by default. Only the exact API environment value `FCM_ENABLED=on` together with a usable `FCM_SERVICE_ACCOUNT_B64` enables it; retaining a provisioned credential alone does not turn on delivery. This is read when the API boots, so enabling or disabling takes effect at the next API start/restart. Do not commit, paste, or pass the service-account credential to the Android client. Keep real enablement behind separate approval, configuration matching the app's Firebase project, and controlled physical-device verification. Web Push keeps its own VAPID settings and is unaffected by the Android switch.

While enabled, the signed-in Android app reads a non-cacheable `GET /api/push/android` and echoes its opaque, non-bearer `sessionFence` on `POST /api/push/android` for the same cookie session. A missing or mismatched fence is rejected before any token transfer; logout/expiry/suspension are rechecked under the registration lock. Keep the fence in request memory only, never persist or log it or send it to Firebase. Older clients without the fence must not be distributed against this endpoint. A registration trying to transfer a token from another still-active session must supply the exact previous binding in `expectedPreviousBinding` from the same installation's local trusted state after an explicit opt-in. The API compares it under the token lock and requires a different new binding so the previous proof cannot be reused. A `409 android_binding_conflict` does not expose the live owner's binding or identity, changes nothing, and is not automatically retried. Revoked/expired prior owners and idempotent retries by the current session do not require this proof. The API never stores this field or sends it to Firebase. The native account-switch and user-tap flow still needs review and device validation before distribution. The Android test request `POST /api/push/android/test` also requires that same ephemeral fence and selects only the calling account/session's current active binding. A request for a former session cannot use a new cookie to test another account's device. This does not recall a message already selected or sent; no database lock spans provider I/O. The browser Web Push test is unchanged.

## 4. Build

From the repository root, in an ARM64 build environment with Node 22 and pnpm 10.28.0:

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm --filter @qurba/tokens build
pnpm --filter @qurba/arabic build
pnpm --filter @qurba/kinship build
pnpm --filter @qurba/gedcom build
pnpm --filter @qurba/api build        # → services/api/dist
pnpm --filter @qurba/web build        # → apps/web/dist (static files)
```

Web build variables (read at build time by Vite; public, not secret):

| Variable | Default | Purpose |
|---|---|---|
| `VITE_PUBLIC_ORIGIN` | `https://qorbaa.com` (in `apps/web/.env`) | Absolute address of the link-preview image (`og:image`) shown by WhatsApp. Set it to the server's address if different |
| `VITE_POSTHOG_KEY` | (unset) | PostHog project key for the app's page views (D-098). Unset: PostHog is not even in the bundle |
| `VITE_POSTHOG_HOST` | `https://eu.i.posthog.com` | PostHog address |

Quality gate before shipping an image (needs a throwaway PostgreSQL whose database name ends in `_test`; the tests wipe it):

```bash
TEST_DATABASE_URL=postgres://user:pass@host:5432/qurba_ci_test pnpm test   # must exit 0
pnpm typecheck                                                             # must exit 0
```

The runtime image of the API needs: `services/api/dist`, `services/api/migrations`, `services/api/package.json`, `services/api/scripts/grant-super-admin.mjs`, the built `packages/*/dist` (the API loads `@qurba/arabic`, `@qurba/kinship`, `@qurba/gedcom` from their `dist/cjs`), and the production `node_modules`. Verified way to get all of it in one folder (about 29 MB), **after** the builds above:

```bash
pnpm --filter @qurba/api deploy --prod --legacy /out/qurba-api   # --legacy is required with pnpm 10 here
# /out/qurba-api contains dist/, migrations/, scripts/ and node_modules/ (with @qurba/arabic, kinship, gedcom)
cd /out/qurba-api && node dist/main.js
```

Run it as a non-root user.

## 5. Database and migrations

- One database (e.g. `qurba`), UTF-8, time zone UTC.
- Two roles are recommended: **`qurba_owner`** owns the schema and runs migrations; **`qurba_app`** (the `DATABASE_URL` of the running API) has `SELECT, INSERT, UPDATE, DELETE` on all tables and `USAGE, SELECT` on all sequences in `public`, granted with `ALTER DEFAULT PRIVILEGES` so new tables are covered. Migrations create a trigger function (`queue_push`), so they must run as the owner role.
- **Migrate before starting a new API version**, with a verified backup taken first (`BACKUP-AND-RESTORE.md`, AGENTS.md §1.2):

```bash
DATABASE_URL=postgres://qurba_owner:<password>@db:5432/qurba node services/api/dist/db/migrate-cli.js
# prints "applied: 0NN_….sql, …" or "up to date"
```

- Migrations are plain SQL files `services/api/migrations/NNN_*.sql`, applied in order, each in its own transaction, recorded in `schema_migration`. As of this page: `001` to `017`, all additive except that `017` drops the fund's licence check (D-100); `015` and `016` widen check constraints; `015` adds two indexes; `017` adds `privacy_setting.presence_audience`. `GET /readyz` returns the number applied.
- **Never run** `seed-demo` or `seed-large` on production (they insert invented families). `seed-large` is for load tests on staging only.
- First super admin (once, by the operator, on the server):

```bash
DATABASE_URL=… node services/api/scripts/grant-super-admin.mjs <person-uuid-or-account-uuid>
```

  He then sets a password in the app (the admin console requires a password step-up every 15 minutes).
- **Founding import** of the family tree from GEDCOM (once, by the operator, on the server, with the owner's approval): `docs/operations/FOUNDING-IMPORT.md`. The command is `node services/api/dist/imports/founding-cli.js`; it needs `DATABASE_URL` (the app role is enough) and `APP_ORIGIN` (for the invitation link). The real file is copied to the server only, never to a laptop or AI tool, and deleted after the commit.

## 6. Start and health

```bash
NODE_ENV=production node services/api/dist/main.js
```

| Endpoint | Use | Answer |
|---|---|---|
| `GET /healthz` | Liveness (process up) | `200 {"status":"ok",…}` |
| `GET /readyz` | Readiness (database reachable, migrations table present) | `200 {"status":"ready","migrations":14}` or `503` |

Graceful shutdown on `SIGTERM` (closes the database pool). Logs go to stdout/stderr; they contain no personal data by design, but treat them as confidential (AGENT-OPS.md §3).

## 7. Caddy: paths and rules

| Path | Goes to | Notes |
|---|---|---|
| `/api/*` | API (`reverse_proxy qurba-api:3000`) | Keep the `/api` prefix (the API expects it). Forward the client IP (`X-Forwarded-For`, Caddy does by default). |
| `/api/imports`, `/api/imports/*` | API | **Request body up to 51 MB** (GEDCOM files up to 50 MB) and **read timeout ≥ 300 s** (large imports commit in one transaction). |
| `/api/profile/photo` | API | Body up to 1.1 MB. |
| other `/api/*` | API | Body up to 1 MB is plenty (JSON). |
| `/healthz`, `/readyz` | API | Optional to expose; they carry no personal data. |
| `/sw.js`, `/index.html`, `/manifest.webmanifest` | static | `Cache-Control: no-cache` (service worker and entry must update). |
| `/assets/*` | static | Hashed file names: `Cache-Control: public, max-age=31536000, immutable`. |
| everything else | static, **SPA fallback to `/index.html`** | Routes such as `/tree`, `/i/<token>`, `/join/<token>`, `/admin` are client-side. |

Recommended response headers on the static site (the API sets its own):

```
Strict-Transport-Security: max-age=31536000; includeSubDomains
Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' https://us.i.posthog.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: same-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

Fonts are bundled with the app (no Google Fonts), so `'self'` is enough. `'unsafe-inline'` in `style-src` is needed for small inline widths (progress bars).

An outline, to be adapted by the owner (placeholders only):

```caddy
qurba.example {
  encode zstd gzip
  @import path /api/imports /api/imports/*
  handle @import {
    request_body { max_size 51MB }
    reverse_proxy qurba-api:3000 { transport http { read_timeout 300s } }
  }
  handle /api/* {
    request_body { max_size 2MB }
    reverse_proxy qurba-api:3000
  }
  handle {
    root * /srv/qurba-web
    @nocache path /sw.js /index.html /manifest.webmanifest
    header @nocache Cache-Control "no-cache"
    header /assets/* Cache-Control "public, max-age=31536000, immutable"
    try_files {path} /index.html
    file_server
  }
}
```

## 8. Cookies, origin and HTTPS

- The session cookie `qurba_session` is `HttpOnly; SameSite=Lax; Secure` (in production), path `/`, 400 days. A session that goes unused for 90 days ends on the server. A password change requires the current password and ends all other sessions. The Google flow uses a 10-minute cookie `qurba_oauth` on `/api/auth/google`.
- The API refuses state-changing requests whose `Origin` is not `APP_ORIGIN` (`403 {"error":"origin_refused"}`). Serve the web app and the API on **the same origin**.
- HTTPS only; HTTP redirects to HTTPS (Caddy default).

## 9. Backups and keys (owner)

Policy: `BACKUP-AND-RESTORE.md` §2 (WAL archiving + daily base backup inside the Kingdom, RPO ≤ 5 min, monthly restore drill). Specific to this build:

- Back up **`NOTES_KEY`** separately and securely: without it, notes, fund IBANs, help requests and hidden-donor links cannot be decrypted, even from a good database backup.
- Take and verify a backup **before every migration** and before the founding GEDCOM import.
- GEDCOM files are never stored by the app (only a parsed staging copy, purged after 30 days).

## 10. Integration tests with the owner (when the infrastructure is ready)

Run together, on staging first, with invented data only:

1. `GET /readyz` returns the expected migration count; the API refuses to start with a missing `NOTES_KEY` (exit 78).
2. Personal invitation on a real phone through WhatsApp: welcome, father's name, «احفظ دخولك» (Spike C). Without saving a sign-in, a second invitation on another phone reopens the same account and signs the first phone out (D-092).
3. Email and password; then, once configured, the verification and reset mails arrive.
4. Google sign-in from Safari, Chrome and WhatsApp's in-app browser.
5. Web Push on Android Chrome and on an iPhone with Qurba added to the home screen: the alert says only «لديك إشعار جديد».
6. Rate limits see real client IPs (five wrong passwords lock that address only).
7. A 50 MB GEDCOM upload passes Caddy. The founding import of a **synthetic** 100,000-person file (`big()` from `@qurba/gedcom`) commits within 5 minutes on the production-size server (measured in the container: about 11 s, rollback about 28 s), then is rolled back; then the real file: `check`, `trial`, `commit`, first invitation.
8. Backup → restore to staging → `pnpm test`-level checks and the policy matrix pass on the restored copy.
