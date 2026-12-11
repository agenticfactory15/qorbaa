# Family Applications Release 1 — Minimal Executable Infrastructure & Cutover Plan (`U-3`, `D-282`)

| | |
|---|---|
| Status | Prepared (`2026-12-11`); **no production or staging server changes applied** |
| Owner decision | `U-3` (`D-282`), continuing [DEPLOYMENT-REQUIREMENTS.md](DEPLOYMENT-REQUIREMENTS.md) & `ops/oracle/runtime/mvp/Caddyfile` |
| Hosting rule | KSA data residency (`D-041`): Oracle Cloud **Riyadh ARM64** VM; single PostgreSQL 16 + `qurba-api` (Node 22) + Caddy; zero permanent new paid infra |

---

## 1. Reuse & Minimal Delta Overview

General Qorbaa (`qorbaa.com`) stays unchanged when `FAMILY_APPS_ENABLED` is unset. Enabling independent family applications on **staging first**, then production after `U-2` physical-device sign-off, requires only:
1. **Wildcard DNS** (`*.qorbaa.com` -> existing Oracle VM public IP).
2. **Wildcard TLS in Caddy** (automated ACME DNS-01 challenge for `*.qorbaa.com` on existing Caddy instance, or Cloudflare DNS proxy if configured by owner).
3. **Environment variables** on `qurba-api`:
   - `APP_ORIGIN=https://qorbaa.com` (staging: `https://staging.qorbaa.com`)
   - `FAMILY_APPS_ENABLED=1`
   - `VAPID_SUBJECT=mailto:ops@qorbaa.com` (real domain contact verified during E1/E2 physical iOS APNs testing — `push.apple.com` rejected non-matching/example `VAPID_SUBJECT` with `403` before this fix)
4. **Database backup + additive migrations `063–075`**.

---

## 2. Wildcard DNS & TLS Routing (`Caddyfile`)

Current `ops/oracle/runtime/mvp/Caddyfile` serves general origin `:80` / single domain. Before enabling `*.qorbaa.com`:

1. **DNS (Owner DNS panel):**
   - Keep apex `@` (`qorbaa.com`) `A` record pointing to Oracle VM IP.
   - Add wildcard `*.qorbaa.com` `A` (or `CNAME` to `@`) pointing to the same Oracle VM IP.
   - Staging uses `staging.qorbaa.com` and `*.staging.qorbaa.com` pointing to the staging host/virtual host.

2. **Caddy TLS & Host Header Forwarding:**
   - Extend Caddy site block to accept both apex `qorbaa.com` and wildcard `*.qorbaa.com` over TLS using DNS-01 ACME (`tls { dns cloudflare {env.CF_API_TOKEN} }` or owner's DNS provider plugin in Caddy ARM64 build):
     - **Important:** Do NOT terminate TLS with a self-signed certificate; iOS Standalone PWA installation and Web Push (`Notification` + `PushManager`) strictly require a publicly trusted HTTPS certificate on the subdomain origin.
   - Isolate the API listener. Keep the external authority in `Host` and overwrite `X-Forwarded-Host`, `X-Forwarded-Proto` and `X-Forwarded-For` at the trusted proxy. Set `TRUST_PROXY` to the actual ingress hop/network. The existing Oracle upgrade template rewrites the authority to the central origin and needs a staging configuration that preserves each accepted public host.
   - Route `/api/*`, `/manifest.webmanifest`, `/healthz` and `/readyz` to the API. App icons are under `/api/family-apps/:id/icon/*`. Verify matching Host and Origin through ingress for both the central and branded origins, and unavailable responses for unknown, draft, suspended or expired hosts.
   - Revalidate HTML and `/sw.js`; apply immutable HTTP cache headers only to hashed `/assets/*`. Keep the manifest network-only. Preserve the existing 51 MB upload limit and the agreed import timeout.
   - Configure the staging Google client for the exact `APP_ORIGIN/api/auth/google/callback` URI and provide the staging credentials, database, notes key and VAPID keys through the existing configuration channel.
   - Security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, CSP connecting only `self` + configured endpoints) apply identically across apex and `*.qorbaa.com`.

---

## 3. Staging Verification Sequence (`U-2` Physical-Device Gate)

1. Build ARM64 images cleanly on staging (`pnpm install --frozen-lockfile`, packages -> `api` -> `web`, as in `DEPLOYMENT-REQUIREMENTS.md §4`).
2. Take a full PostgreSQL logical backup (`pg_dump -Fc`) of staging DB, then start `qurba-api` (auto-runs additive migrations `063–075`, OR run migration step explicitly and verify `schema_migration` reaches `075_family_google_handoff.sql`).
3. Verify general Qorbaa continuity first: sign in on apex `https://staging.qorbaa.com`, verify `/manifest.webmanifest` is general Qorbaa (`name: "قُربى"`), `/healthz` and `/readyz` return `200`, feed/tree work unchanged.
4. Create/publish one synthetic family app (`slug: syn-al-fahad`) via UI wizard (`FAMILY_APPS_ENABLED=1`), verify `https://syn-al-fahad.staging.qorbaa.com/manifest.webmanifest` returns family identity & PNG 192/512/maskable icons.
5. Execute physical-device `U-2` checklist (`FINAL-ARCHITECTURE-AND-R1 §5`):
   - **Android Chrome:** install prompt without Chrome badge (`beforeinstallprompt`), WhatsApp invite `/i/:token` & `/f/:slug` continuity, pre-auth local push + post-auth bind + real Web Push arrival while app backgrounded.
   - **iPhone Safari (`iOS >= 16.4`):** Add to Home Screen, verify Safari opens branded icon, grant permission inside Standalone PWA (`window.matchMedia('(display-mode: standalone)').matches`), receive APNs Web Push (`VAPID_SUBJECT` on matching domain), test `sso_handoff_ticket` cross-origin switch preserving host-only cookies, and verify `D-274` address lock after exposure/install.

---

## 4. Production Cutover Runbook (`U-6`, Requires Separate Owner Authorization)

| Step | Action | Verification |
|---|---|---|
| 1 | Announce brief read-safe maintenance window; stop background push worker (`PUSH_WORKER=off` or stop API container). | Zero in-flight push batches. |
| 2 | Take verified PG16 dump (`pg_dump -Fc -f qorbaa_pre_r1_$(date +%F_%H%M).dump $DATABASE_URL`) and verify dump file non-empty + restorable checksum. | Backup stored off-VM inside Riyadh region. |
| 3 | Deploy new container with `FAMILY_APPS_ENABLED=0` first; apply migrations `063–075` transactionally. | Check `schema_migration` has `063..075`; verify existing apex Qorbaa apex smoke test passes 100% with feature flag off. |
| 4 | Enable wildcard DNS/TLS (`*.qorbaa.com`), set valid `VAPID_SUBJECT`, flip `FAMILY_APPS_ENABLED=1` and restart API + Caddy. | Smoke test general Qorbaa + one internal synthetic family app origin. |

---

## 5. Containment and rollback verification

1. For immediate containment, disable `FAMILY_APPS_ENABLED` and pause `PUSH_WORKER` until outstanding announcement jobs are reconciled. The central origin continues to serve general Qorbaa and family origins give the unavailable response. The running application's schema and shared code paths remain at R1.
2. Codex Server owns the application rollback exercise on a synthetic clone. Pin the baseline application SHA at schema 062 and the candidate SHA at schema 075. Establish the 073 compatibility checkpoint separately in the same exercise. Stage representative R1 writes before starting the baseline binary.
3. Demonstrate baseline read/write behavior above the candidate schema for gatherings with null `component_id`, posts with the 073 trigger, ambiguous ownership, relation preservation, and fund/help isolation. Keep the old push worker disabled while the baseline binary runs. Check the queue, subscription/session binding and withdrawn membership before enabling the candidate worker.
4. Record exact images, schema versions, backup checksum, results of each data reconciliation and the successful forward restoration. Treat rollback compatibility as pending until the exercise produces that evidence. Restoring the pre-R1 backup after R1 writes requires a reconciliation plan and separate owner authorization.
