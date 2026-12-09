# Handover to Claude — Independent Family Applications (UX Design, Prototyping & R1 Development)

**Status:** Draft Handover — **DO NOT START UX PROTOTYPING OR PRODUCTION CODING UNTIL GATE #219, EXPERIMENTS E1–E4, AND OWNER APPROVAL OF FINAL ARCHITECTURE & R1 SCOPE COMPLETE.**  
**Date:** 2026-12-09 · **Source Baseline:** `main` at `0398c8f7`  
**Authoritative References (Do Not Reproduce):**
- Requirements & Approved Simplifications (`SA1–SA9`): `#218 v1.3` (canonical IDs `FR-116`–`FR-135`, `D-231`–`D-261` in `PR #222` / `docs/product/FAMILY-BRANDED-APPS.md`).
- Founder Onboarding & Import Journey: `#154`.
- Family & Fund Governance: `#152` (`docs/product/FAMILY-GOVERNANCE-152.md`, `docs/ux/FAMILY-GOVERNANCE-152-UX.md`).
- Architecture Assessment & Feasibility Plan: `STAGE-A-ASSESSMENT.md` (`79b32b9`) and `SA-RECONCILIATION-AND-R1-PREP.md`.
- Design System & Tokens: `packages/tokens` (`@qurba/tokens`, RTL Arabic, `IBM Plex Sans Arabic`, `Reem Kufi`, `Amiri`).

---

## 1. Architecture & Proposed Release 1 Scope (Pending Gate #219 & Owner Approval)

### Architectural Principle
A family application is a **branded entry point to Qorbaa**, never a separate product, codebase, database, or authorization model.
- **Leading Origin Model (`SA3`):** Stable Qorbaa-managed subdomain (`{immutable-label}.qorbaa.com`) behind shared Caddy wildcard TLS + single Vite/React SPA build + single NestJS API + single Postgres database. (Path-based `/a/{id}/` retained only if `E1` fails.)
- **Session Continuity:** Host-only `HttpOnly; SameSite=Lax; Secure` cookie per origin; cross-origin sign-in/SSO reuses the short-lived hashed one-time ticket + challenge pattern from `057_android_google_handoff.sql`.
- **Cohesive Schema Addition:** `family_app` (config, 9 branding fields, `mandatory_push`, `hidden_modules`, manual entitlement/status), `family_app_revision` (preview/audit/rollback), `family_app_alias` (reserved historical slugs), plus `account.selected_app_id` and `device.app_id`.

### Proposed Release 1 In-Scope
- Family applications in R1; branch (`الفخذ`) and tribe (`القبيلة`) applications in R1 if `E3` confirms existing data/`#152` admin-auth readiness (else phased activation, architectural support preserved). Legitimate multiple paternal eligibility allows member choice of 1 primary branded app (Decision 5).
- Founder creation of new family + optional family app via existing `#154` onboarding (not blocked on optional `TreePhoto`); existing admin activation from Family Settings (shared config/publish/manage services).
- All 9 typed branding fields (`R2.2`, auto-generated icon `R2.3`, co-branded/white-label toggle `R2.1`) with sensible defaults so admins can publish without manually configuring every field.
- Installable PWA on Android Chrome & iOS Safari 16.4+ (`SA7`: shell-only offline cache, zero private data).
- Shared Qorbaa account & existing Google/Email auth (`SA6`: no SMS OTP).
- Verified sex-neutral paternal eligibility (`MF6`, separate from `D-217` male name governance).
- Branded personal (`/i/:token`) and family (`/f/:slug`) invitations, links, and downloadable QR codes.
- Install-first & notification-permission-first member onboarding (`SA1`/`SA8`/Decision 2): local `PushManager.subscribe()` before signup → authenticated binding after account + eligibility verification → diagnostic welcome push; Mandatory default (admin-configurable Optional) with the approved 6-case exception policy.
- Existing unified inbox, shared category preferences, central timing policy reusing `D-130`/`D-191` (`SA5`/Decision 3), selected-app notification routing + general Qorbaa fallback, and simplified family-wide announcements (`R7.4`/Decision 4, subject to `E4`).
- Optional module visibility hiding in branded UI (`SA2`: UI navigation only, no duplicate API authorization).
- Admin setup, live preview, draft/publish, audit/rollback, basic KSA-resident PostgreSQL aggregate analytics (`R8.4`/`R13.9`/Decision 6), and manual entitlement activation/suspension/reactivation.

### Deferred (Preserved in Long-Term Vision)
Automated billing/payments · Customer-owned custom domains & domain procurement (`SA4`) · Public family websites · Dedicated native Apple/Google apps (`SA9`) · SMS OTP (`SA6`).

---

## 2. Five Complete Customer Journeys to Design (After Approval)

1. **New Founder Acquisition (Pre-Account → Family App):** Reuse `#154` (`JoinFlow` search → create/access account & verify founder role → create family/tribe → initial tree via GEDCOM/Excel/manual/existing image assistance without making file import mandatory → tree/import review). Present the commercial experience as three simple steps (**١. أنشئ شجرتك ← ٢. خصص تطبيقك ← ٣. ادعُ عائلتك**), converging directly onto the shared app customization/preview/publish and branded invite/QR services. General Qorbaa onboarding stays available with zero mandatory family-app setup.
2. **Existing Family Admin Activation:** Authorized admin for an existing eligible family, branch, or tribe activates and publishes an app from Family Settings without recreating the family, reimporting members, or migrating data — **converging on the exact same configuration, preview, publication, and management services** as Journey 1.
3. **New Member Invitation & Onboarding (Install-First / Push-First):** WhatsApp branded preview (sanitized static branding only) → system browser handoff → adaptive install CTA (Android native prompt / iPhone Add-to-Home-Screen steps) → first standalone launch → explain notification benefit + request OS permission & create local subscription (`SA1`) → existing sign-in/join/invite verification (`#154`) → eligibility check (`MF6`) → authenticated push binding + diagnostic welcome → family-focused tree/home.
4. **Existing Member Install & Account Reuse:** Existing Qorbaa member opens branded invite/app → installs branded PWA → signs in via secure central handoff / existing Google or Email account (zero duplicate account) → if eligible, sets `selected_app_id`, binds local push subscription, and opens fixed-brand view while retaining all existing authorized secondary-family navigation (`MF2`).
5. **Exceptions, Recovery & Lifecycle:**
   - *Ineligible / secondary-family invite (`MF6.4`):* Discard local branded bind, preserve original invite/joining opportunity, guide smoothly to member's eligible app or general Qorbaa.
   - *Mandatory push exceptions (`SA8`):* Unsupported OS/browser (audited pass), Safari tab not yet installed (guide install), OS Deny (Arabic settings recovery + retry, general Qorbaa unaffected), provider failure (audited temporary pass).
   - *Later OS permission revocation (`SA8`):* Never revoke membership; stop delivery silently and offer gentle recovery banner.
   - *App suspension/rename (`R3.3`/`R8.6`):* Preserve family data & general Qorbaa access; show clear non-destructive notice and redirect/recovery link.

---

## 3. Existing Components & Services to Reuse (Verified at `0398c8f7`)

| Domain | Reuse Directly / Adapt Lightly (Exact Paths) | Do NOT Rebuild |
|---|---|---|
| **Routing & Shell** | `apps/web/src/Root.tsx`, `apps/web/src/frame/AppFrame.tsx`, `apps/web/src/App.tsx`, `packages/tokens` | No new router rewrite needed on managed subdomains; no custom theme engine. |
| **PWA & Push Client** | `apps/web/public/manifest.webmanifest` (serve dynamically per host), `apps/web/public/sw.js` (brand-aware icon/title), `apps/web/src/frame/InstallNudge.tsx`, `apps/web/src/notifications/push.ts` | Keep `/api/` network-only (`SA7`); keep capability detection in `push.ts`. |
| **Onboarding & Invites (`#154`)** | `apps/web/src/join/JoinFlow.tsx`, `TribePicker.tsx`, `apps/web/src/invite/InviteFlow.tsx`, `apps/web/src/imports/ImportScreen.tsx`, `services/api/src/join/*`, `services/api/src/invites/*`, `services/api/src/imports/*` | Preserve personal `/i/:token` and family `/f/:slug` verification, expiry, and attempt limits. |
| **QR Generation** | `qrcode` (`apps/web/src/pages/Pages.tsx`, `apps/web/src/tree/PrintTree.tsx`) | Reuse existing library for downloadable branded invite/promo QR (`R6.5`). |
| **Auth & Handoff** | `services/api/src/identity/session.ts`, `auth.controller.ts`, `migrations/057_android_google_handoff.sql` | Reuse host-only cookies, Google/Email/recovery, and one-time ticket pattern. |
| **Eligibility & Governance** | `services/api/migrations/001_identity_and_tree.sql` (`kin_group`, `membership`, `person`, `relation`), `services/api/src/persons/admin-scope.ts`, `apps/web/src/governance/FamilySetup.tsx`, `Governance.tsx` | Do NOT use `persons.ts` `lineageGroup()` (unsafe `LIMIT 1`) or `relatives.service.ts` `paternal()` (`D-217` male-only). |
| **Notifications & Analytics** | `services/api/src/push/push.controller.ts`, `push.service.ts`, `migrations/013_push.sql` (`device`, `notification_pref`, `push_outbox`, `adoption()`) | Keep unified `inbox_item`, shared category prefs, content-free payloads, and `endpoint` uniqueness. |

---

## 4. Technical Constraints Directly Affecting UX

1. **iOS Safari 16.4+ Push Requires Home-Screen Install First:** Web Push does not exist in an iOS browser tab. UX must clearly distinguish *"Add to Home Screen first, then turn on notifications"* from unsupported older devices.
2. **WhatsApp In-App Browser Cannot Install PWAs or Run Google OAuth Reliably:** UX must detect `isInAppBrowser()` (already in `apps/web/src/auth/api.ts`) and present a clear 1-step Arabic instruction to open in Safari (iOS) or Chrome (Android).
3. **No Guaranteed Silent Handoff Across iOS Browser → Installed PWA:** LocalStorage does not cross from Safari to the installed Home-Screen PWA (cookies copy only at initial install on Safari 17.2+). UX must support a clean fallback ("Reopen invite link" or short-lived resume code) without losing the invite or burning a single-use token.
4. **No Silent OS Permission or Automatic Re-Prompt:** OS push permission can only be triggered from an explicit user tap, and a Denial is final in the browser (UX must show OS settings instructions, never loop prompts).
5. **Fixed Brand Identity (`MF2`):** Once inside a family app, branding stays fixed to the selected paternal entity — no global family-switcher or dynamic rebranding when browsing secondary relatives' trees/content.
6. **Welcome Push Is Diagnostic Only (`SA1`):** Never show a blocking spinner waiting for the welcome notification to arrive.
7. **Two-Device / Uncorrelated Endpoint Reality (`MF3`):** Do not promise zero duplicate alerts if the same user installs both general Qorbaa and a branded app on an unlinked browser context.

---

## 5. Verified Feasibility Evidence & Unresolved Items

### Feasibility Evidence (To Be Populated After Gate #219 & Experiments E1–E4)
- `E1` (Subdomain PWA install, isolation & cross-origin session handoff): **Pending authorization**
- `E2` (WhatsApp invite continuity + local push & authenticated bind): **Pending authorization**
- `E3` (`kin_group` / `fakhdh` / `tribe` eligibility & admin-scope audit): **Pending authorization**
- `E4` (`push_outbox` routing & 10k burst protection): **Pending authorization**

### Resolved vs. Pending Items Before UX Finalization
- **Resolved by Owner Decisions 1–6 (2026-12-09):** `E1`–`E4` conditional authorization after `#219`/`PR #222` merge; 6-case `SA8` Mandatory exception policy; `SA5` central timing (`D-130`/`D-191`); `R7.4` simplified announcements provisionally in R1 (subject to `E4`); `family`/`fakhdh`/`tribe` readiness gate & legitimate multi-eligibility member choice; PostgreSQL aggregate analytics.
- **Pending Empirical Evidence (`E1`–`E4`) & Final Approval:** Subdomain vs path confirmation (`E1`), WhatsApp/local-push handoff edge cases (`E2`), `fakhdh`/`tribe` R1 vs phased activation (`E3`), `R7.4` concurrency viability (`E4`), independent architecture review, and owner approval of final architecture & R1 scope.

---

## 6. Non-Negotiable Security & Data-Integrity Guardrails for UX & Dev

- **Server-Side Authorization Everywhere:** Subdomain/branding is presentation input only; every API endpoint enforces existing Qorbaa resource permissions and `#152` governance.
- **Zero Private Data Before Auth:** Branded OpenGraph/WhatsApp previews (`GET`/`HEAD`) return static sanitized `family_app` metadata only — never `invitee_display_name`, private tree nodes, or tokens, and never mutate invite state.
- **Shell-Only Offline (`SA7`):** Never cache `/api/*` responses or private member records in `CacheStorage` or `localStorage`.
- **Host-Only Cookies:** Never set `Domain=.qorbaa.com`; enforce exact origin allowlists and single-use proof-bound tickets on cross-origin handoff (`RFC 9700`).
- **Content-Free Push (`D-055` / `D-041`):** Push payloads carry only generic text (`«لديك إشعار جديد»`) + receiving app title/icon; all core data and R1 aggregate analytics stay in KSA.
- **Endpoint Integrity:** Never reassign a push `endpoint` already bound to another account; clear/revoke bindings on logout, app change (`MF6.6`), or eligibility loss (`MF6.5`).
