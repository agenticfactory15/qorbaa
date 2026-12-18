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

## Errors and logs (D-300)

The same PostHog settings also turn on production error capture and structured logs. **No new setting is needed** in `posthog.env`: errors and logs are sent whenever `POSTHOG_KEY` is set, and stay off (stdout only) without it.

| Where | What is sent |
|---|---|
| API, every request | One `request_completed` record to **PostHog Logs**: `request_id` (also the `x-request-id` response header), `method`, route template (`/api/tree/:id`, never the raw path), `status`, `duration_ms`, `release`, `environment`, and when known `account_ref` (the account's analytics id) and `family_ref` (keyed hash of the family id). Level: `error` for 5xx, `warn` for 429 or slower than 3 s, `info` otherwise. `/healthz`, `/readyz` and the manifest are recorded only when they fail. |
| API, every server error | An `unhandled_error` record to Logs and a `$exception` event to **PostHog Error tracking**, with the fields above plus `error_class`, `error_code` (database error code, when there is one), the scrubbed `error_message` and `error_stack` (code locations only). The client gets the same response as before. |
| API, background work | Maintenance (`maintenance_done` / `maintenance_failed`), notification sends (`push_send_failed`, `push_drain_failed`), governance (`governance_resume_failed`, `governance_outcome_unconfirmed`), claim sweeps (`claim_sweep_failed`), each with `operation` and its own `request_id`. Uncaught exceptions and unhandled rejections are recorded before the process exits, as it did before. |
| Web | Unhandled errors and promise rejections as `$exception` (at most 20 per page load): class, scrubbed message, frames in the app's own bundle by path (no host, so no family app name), page route label, `release`, `environment`, and `request_id` of the last failed API call (within a minute). Session recording stays off. |

**Never sent:** names, phone numbers, e-mails, one-time codes, tokens or cookies, note or tree contents, IP addresses, query strings, request or response bodies, raw account or person ids. A scrubber (`services/api/src/observability/scrub.ts`, `apps/web/src/frame/error-capture.ts`) removes Arabic text, e-mails, digit runs of 6 or more, ids, tokens, IPs and URL paths from error text; CI tests feed synthetic personal data through it.

`release` is the commit SHA, set by the image build (`ops/oracle/runtime/mvp/Dockerfile`: `QURBA_RELEASE` for the API, `VITE_QURBA_RELEASE` for the web build). `environment` is `QURBA_ENV` if set, otherwise `NODE_ENV` (`production` on the server).

### To turn it on after the PR is merged

1. Optional, in its own PR (D-311 (5)): the Dockerfile release label needs `/opt/qurba/source` updated to main and `sudo python3 /opt/qurba/source/ops/oracle/server/install.py` (as for any deploy-kit change). Without this step everything works, but `release` reads `dev`.
2. Deploy from GitHub Actions («Deploy Qorbaa», operation deploy).
3. In PostHog (project settings), recommended: turn on **Discard client IP data**, so PostHog does not keep the browser's IP address with web events and errors. Make sure Error tracking and Logs are available in the project.
4. Check: PostHog Logs shows `service.name = qorbaa-api` records with `request_completed`; a test 500 (or the next real one) shows in Error tracking with its `request_id`.

### Finding the cause of a complaint

- The person's errors, logs and usage events share one id: their analytics id (`/api/auth/me` → `analytics`). Filter Logs by `account_ref`, or open the person in PostHog.
- A web error carries `request_id` of the failed call; search Logs for that `request_id` to get the server's record, route and error.
- Every API response carries `x-request-id`, so a failing call seen in a browser's network panel can be looked up the same way.
- **D-311:** every API response also carries `x-error-ref` (`Q-XXXXXX`), the number the app shows after an error. Search Logs or Error tracking for `error_ref = Q-XXXXXX`: it finds the server's record (and its `request_id`) or the app's `$exception`.

## Problem detection and funnels (D-311)

### Events

| Event | Sent by | Properties (fixed words and numbers only) |
|---|---|---|
| `flow_step` | API, once per request to a key route | `flow`, `step`, `outcome` (ok, refused, denied, limited, failed), `status`, `duration_ms`, `error` (the server's error word when refused), `signed_in: false` before signing in |
| `push_outcome` | API, once per push | `kind` (message, comment, test…), `outcome` (sent, skipped, failed), `reason` (ok, no_device, pref_off, account_inactive, send_failed, worker_error…) |
| `push_worker_heartbeat` | API, every 10 minutes per server | `queued`, `oldest_queued_s`, `provider` |
| `add_relative_step` | Web, when the add sheet opens | `step: open`, `bulk` |
| existing | Web | `founding_step`, `family_app_step`, `family_app_published`, `invite_step`, `join_step` |

Flows and steps (`services/api/src/observability/flows.ts`): create_family (start), import_tree (plan, commit), family_app (draft_saved, publish, select_app), notifications (subscribe, test), invite (prepare, family_link, verify, not_me, relatives_confirm), join (match, claim, claim_child, answer, vote, not_him), add_relative (preview, save, batch, link_answer, confirm_answer, approval_vote), messages (start, send), posts (publish).

### Funnels to create after deployment (owner's yes first)

- **Create a family:** `founding_step` sign_in → sign_in_saved → `flow_step` create_family/start ok → `flow_step` add_relative/save ok.
- **Family app:** `flow_step` family_app/draft_saved → family_app/publish ok → `family_app_step` install → notifications/subscribe ok.
- **Answer an invitation:** `invite_step` (first screen) → `flow_step` invite/verify ok → `family_app_step` install → notifications/subscribe ok.
- **Join without an invitation:** `join_step` → join/match → join/claim ok → join/answer ok.
- **Add a relative:** `add_relative_step` open → add_relative/preview ok → add_relative/save ok.
- **Messages** (a trend, not a funnel: the sender and the recipient are different people): `flow_step` messages/send ok beside `push_outcome` kind=message, broken down by `outcome` and `reason`.

Break each funnel down by `outcome` and `error` to see where and why people stop.

### Alerts to create after deployment (owner's yes first)

1. **Errors rising:** `$exception` count per hour above its usual level.
2. **Notification worker stopped:** no `push_worker_heartbeat` for 30 minutes.
3. **Messages without notifications:** in one hour, `flow_step` messages/send ok above zero and `push_outcome` kind=message outcome=sent at zero.
