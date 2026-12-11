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
4. **Database backup + additive migrations `063–072`**.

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
   - Preserve exact `Host` header to `qurba-api:3000`:
     - Caddy `reverse_proxy /api/* api:3000` and `/manifest.webmanifest` / `/pwa-icon/*` proxied to `api:3000` (`header_up Host {http.request.host}`) so `FamilyAppsService.extractSubdomainLabel(req.headers.host)` serves per-family manifests (`start_url: "/"`, `scope: "/"`) and `renderAppIconPng` dynamically per origin.
     - Static frontend (`apps/web/dist`) served with HTML/SW `Cache-Control: no-cache, must-revalidate` for `/sw.js`, `/index.html`, and `/manifest.webmanifest` (`U-8`), and long-lived immutable cache for hashed `/assets/*`.
   - Security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, CSP connecting only `self` + configured endpoints) apply identically across apex and `*.qorbaa.com`.

---

## 3. Staging Verification Sequence (`U-2` Physical-Device Gate)

1. Build ARM64 images cleanly on staging (`pnpm install --frozen-lockfile`, packages -> `api` -> `web`, as in `DEPLOYMENT-REQUIREMENTS.md §4`).
2. Take a full PostgreSQL logical backup (`pg_dump -Fc`) of staging DB, then start `qurba-api` (auto-runs additive migrations `063–072`, OR run migration step explicitly and verify `schema_migration` reaches `072_wp0_access_remaining_family_id.sql`).
3. Verify general Qorbaa continuity first: sign in on apex `https://staging.qorbaa.com`, verify `/manifest.webmanifest` is general Qorbaa (`name: "قُربى"`), `/api/health` is `200`, feed/tree work unchanged.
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
| 3 | Deploy new container with `FAMILY_APPS_ENABLED=0` first; apply migrations `063–072` transactionally. | Check `schema_migration` has `063..072`; verify existing apex Qorbaa apex smoke test passes 100% with feature flag off. |
| 4 | Enable wildcard DNS/TLS (`*.qorbaa.com`), set valid `VAPID_SUBJECT`, flip `FAMILY_APPS_ENABLED=1` and restart API + Caddy. | Smoke test general Qorbaa + one internal synthetic family app origin. |

---

## 5. Deterministic Rollback Plan

1. **Instant Feature-Flag Disable (< 30 seconds, zero DB downtime):**
   - Set `FAMILY_APPS_ENABLED=0` and restart `qurba-api`.
   - All family subdomain routes (`/api/family-apps/*`, manifest subdomain branding, SSO handoff) return cleanly to `feature_disabled` / general manifest while apex `qorbaa.com` accounts, genealogy, notifications, feed, ihsan, and messages continue operating normally with zero data loss.
   - Migrations `063–072` are strictly additive (nullable columns & new tables) and **never mutate existing `person.component_id` or `relation` rows**, so rolling back application code from R1 to baseline `main` (`062`) works safely without tearing down tables.
2. **Full Schema Restore (only if needed before live family-app writes):**
   - Restore `qorbaa_pre_r1_*.dump` into PostgreSQL 16 and redeploy previous image tag.
