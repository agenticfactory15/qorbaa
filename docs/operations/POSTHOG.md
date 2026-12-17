# PostHog through the approved Oracle deployment

Usage analytics (D-098, D-100) are built into the app and stay **off** until the server's private store holds the PostHog settings. Nothing about them is in Git, the compose file, image history or deployment logs.

## The private store (the owner, on the server)

One file, owned by root, mode 600:

```
/opt/qurba/.deploy/pilot-secrets/posthog.env
```

```
POSTHOG_KEY=phc_...              # the PostHog project API key
POSTHOG_HOST=https://us.i.posthog.com
ANALYTICS_SALT=...               # 32+ random bytes, base64 (for example: openssl rand -base64 32); keep it with the other secrets
```

Only these three settings are accepted. The deployment refuses the file (and names the setting, never its value) when a setting is missing or repeated, when another setting is present, when the key is not a `phc_` key, when the host is not `https://us.i.posthog.com`, when the salt is shorter than 32 bytes, or when the file is not root-owned and private.

## What the deployment does with it (`ops/oracle/runtime/mvp-upgrade.py`)

| Where | What |
|---|---|
| Web build | `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` reach `pnpm --filter @qurba/web build` as a BuildKit secret (`--secret id=posthog_web`), from a file in the protected run directory that is deleted after the build. The only build argument is `WEB_ANALYTICS` (`off`, or `on-` and a short hash, so a new key rebuilds the bundle). The project key ends up in the web bundle, as PostHog's browser key always does; it is a public key. |
| API | `POSTHOG_KEY`, `POSTHOG_HOST` and `ANALYTICS_SALT` are written to `/opt/qurba/.deploy/pilot-secrets/analytics.env` (600) and given to the API as an `env_file`, next to the existing `integrations.env`. They are never written inline in the compose file. |
| Host Caddy (CSP) | `connect-src 'self' https://us.i.posthog.com`. Scripts stay `'self'` only: PostHog loads no external scripts (`disable_external_dependency_loading`). The release smoke check verifies the header. |
| Kept as they were | Google OAuth, Web Push (VAPID) and mail settings in `integrations.env`; `PUSH_WORKER=on` and `MAINTENANCE_WORKER=on`; the API's network and egress; every existing `env_file` reference of every service, in its order and form, read from the unnormalized project (`docker compose config --no-normalize`) because `config` alone inlines their values and drops the references; none of those values is written inline. Only `analytics.env` is added or dropped. Rollback restores the references the same way. |

Without the store file the deployment prints `PostHog analytics: off`, builds the bundle without PostHog, and adds no analytics file.

## To turn it on

1. Merge the PR, then install the updated deploy kit (the approved runtime is root-owned): update `/opt/qurba/source` to main and run `sudo python3 /opt/qurba/source/ops/oracle/server/install.py`.
2. Create the store file above (`sudo install -m 600 -o root -g root /dev/null /opt/qurba/.deploy/pilot-secrets/posthog.env`, then edit it).
3. Deploy from GitHub Actions («Deploy Qorbaa», operation deploy). The log shows `PostHog analytics: on`.
4. Check in PostHog: `$pageview`, `member_joined`, `post_published` arrive with an opaque id only.

To turn it off: remove the file and deploy again.

## Read-only operator checks (#161)

1. Owner-confirmed production project: `734419` on PostHog US Cloud (`https://us.posthog.com`, UTC), checked read-only on 2026-12-02 (distinct from unrelated project `700923` mentioned in `#161`).
2. Operator read-only key discipline: keep the operator personal API key outside Git, container images, compose files, and logs, scoped read-only (`project:read`, `event_definition:read`, `query:read`). Operator reports use aggregate counts only; no personal data leaves to AI tools or external channels (D-057, NFR-021).
3. Eleven app and SDK events confirmed arriving in aggregate over the 30-day window (2026-12-02): `$pageview`, `$identify`, `member_joined`, `invites_prepared`, `signin_saved`, `account_reopened`, `tree_started`, `link_confirmed`, `import_committed`, `claim_started`, `post_published` (PostHog's own internal events are excluded from this delivery list).
4. Still pending: synthetic staging deduplication and release-attribution checks remain untested until a staging run is performed. Track metric definitions in `#162` and error, performance, and game telemetry baselines in `#163`.
