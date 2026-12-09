# Handover to Claude — Independent Family Applications (UX Design, Interactive Prototyping & R1 Development)

**Status:** **APPROVED BY OWNER (2026-12-09 · `D-262`) — Authorized for Immediate Claude Interactive UX Prototyping** (Do Not Start Production Coding Before UX Prototype & Technical Plan Approval)  
**Date:** 2026-12-09 · **Canonical Baseline:** `main` at `71ed81eb` (`#219` / `PR #222` merged & closed) · **Decision Record:** `D-262` (`docs/product/DECISIONS.md`)  
**Authoritative Specifications (Reference Only — Do Not Re-Research):**
- **Final Proposed Architecture, Data Model, `E1`–`E4` Evidence & R1 Scope:** [`FINAL-ARCHITECTURE-AND-R1.md`](./FINAL-ARCHITECTURE-AND-R1.md) (Actions runs [`48364535958`](https://github.com/agenticfactory15/qorbaa/actions/runs/48364535958) & [`48367777411`](https://github.com/agenticfactory15/qorbaa/actions/runs/48367777411)).
- **Canonical Requirements & Decisions (`FR-116`–`FR-135`, `D-231`–`D-261` incl. `SA1–SA9`):** `docs/product/FAMILY-BRANDED-APPS.md` & `docs/product/DECISIONS.md`.
- **Family Building & Acquisition Addendum (`#234` · `D-263`–`D-266`):** [`CLAUDE-UX-HANDOVER-234.md`](./CLAUDE-UX-HANDOVER-234.md) (merge into the in-progress R1 interactive prototype without restarting).
- **Founder Onboarding & Import Journey:** `#154` (approved onboarding).
- **Family & Fund Governance:** `#152` (`docs/product/FAMILY-GOVERNANCE-152.md`, `docs/ux/FAMILY-GOVERNANCE-152-UX.md`).
- **Design System:** `packages/tokens` (`@qurba/tokens`, RTL Arabic, `IBM Plex Sans Arabic`, `Reem Kufi`, `Amiri`, `scripts/check-design-system.mjs`).

---

## 1. Approved Product Direction & Release 1 Boundary

**Core Principle:** An independent family application is a **separately branded, installable entry point** to Qorbaa — never a separate product, database, codebase, or authorization system.

### Release 1 — IN SCOPE
- **Eligible Entities:** Families active immediately in R1; branches (`الفخذ`) and tribes (`القبيلة`) supported in schema/eligibility from day 1 and activated in a follow-up phase once `#152` scoped moderator assignment covers them (`E3` + Decision 5).
- **Architecture:** Stable Qorbaa-managed subdomains (`{slug}.qorbaa.com`, immutable logical `family_app.id`) via shared Caddy wildcard TLS (`E1` automated pass; physical iOS/Android check in §5 of `FINAL-ARCHITECTURE-AND-R1.md`), shared SPA build & NestJS API, host-only cookies + dedicated `sso_handoff_ticket` cross-origin exchange.
- **Branding (`R2.2` / `R2.3`):** All 9 approved fields (name, short name, logo / auto-generated icon, primary/secondary colors, welcome slogan, install/loading screens, invite/WhatsApp preview, notification name/icon, sign-in screen, default family cover) with **sensible auto-generated defaults** so admins can publish immediately without filling every field, plus co-branded vs white-label toggle (preserving required operator/privacy disclosures).
- **PWA & Offline:** Independently installable on Android Chrome & iPhone Safari 16.4+; shell-only offline cache (`SA7`/`D-259`, never caches private family data).
- **Auth & Eligibility:** Shared Qorbaa account, existing Google/Email auth (`SA6`), verified sex-neutral paternal affiliation (`MF6`), legitimate multi-eligibility primary app selection (Decision 5), general Qorbaa fallback for ambiguous/disputed/unverified cases.
- **Invites & Push:** Branded personal (`/i/:token`) and family (`/f/:slug`) invites & downloadable QR codes; install-first & device-local push subscription before signup (`SA1`), authenticated binding after account + eligibility verification, Mandatory default (admin-configurable Optional) with approved 6-case `SA8` exception policy, diagnostic welcome push (never blocking), unified inbox & shared category prefs, central `D-130`/`D-191` timing (`SA5`), authorized routing + `410` general fallback, simplified family-wide announcements (`R7.4`, dual-lane `c=8` worker).
- **Admin, Modules & Ops:** Guided setup, live preview, draft/publish, audit/rollback, UI-only optional module hiding (`SA2`), KSA PostgreSQL aggregate analytics (Decision 6), manual entitlement activation, suspension & reactivation.

### Release 1 — OUT OF SCOPE (Deferred, Preserved in Long-Term Vision)
Automated billing & payment collection · Customer-owned custom domains & domain procurement (`SA4`) · Public family websites · Dedicated native Apple/Google store apps (`SA9`) · SMS OTP (`SA6`) · Self-service `fakhdh`/`tribe` moderator assignment (phased per `E3`).

---

## 2. Complete Customer Journeys & UX States to Prototype

### A. New Family Founder (Pre-Account → Published App → First Member Joins)
- **Commercial Feel (3 Simple Steps):** **١. أنشئ شجرتك ← ٢. خصص تطبيقك ← ٣. ادعُ عائلتك**.
- **Step 1 — Create Tree (Reuse `#154`):** Discover family-app offering → search existing families (prevent duplicates) → create/access account & establish founder role → create family & select/establish tribe → add members via GEDCOM, Excel, manual entry, or existing image assistance where available (**never force file import**; **do not block R1 on unfinished `TreePhoto`**) → review tree & import summary.
- **Step 2 — Customize & Publish:** Converges on the shared app setup wizard with pre-filled defaults (family name, auto-generated icon, colors, slogan, Mandatory push default, optional hidden modules) → live mobile preview → explicit Publish → instant managed subdomain ready.
- **Step 3 — Invite Family:** Branded family link (`/f/:slug`), personal invites (`/i/:token`), downloadable QR code, WhatsApp share sheet → first invited member joins.
- **General Qorbaa Option:** Founders who skip independent app creation continue seamlessly in general Qorbaa with zero friction.

### B. Existing Family Administrator
- Authorized family moderator opens existing Family Settings → activates independent family app without recreating the family, reimporting members, or migrating data.
- **Converges 100%** on the exact same configuration, live preview, publish, version rollback, announcement, analytics, and lifecycle services as Journey A.

### C. New Family Member (Invitation → Install → Push → Join)
- Receives branded WhatsApp invite (static sanitized preview: family app name/icon only, zero personal invitee name) → opens link → if inside WhatsApp in-app browser, clear 1-step Arabic guide to open in Safari/Chrome → adaptive install CTA (Android native prompt / iPhone Add-to-Home-Screen steps) → first standalone launch → explain notification benefit + tap to request OS permission & create local subscription (`SA1`) → existing sign-in/join/invite verification (`#154`) → verified paternal eligibility (`MF6`) → authenticated push binding + non-blocking diagnostic welcome → family-focused tree/home with fixed selected-app branding.

### D. Existing Qorbaa Member
- Installs branded PWA → signs in via secure cross-origin handoff / existing Google or Email account (zero duplicate account, zero data migration) → if eligible, binds `selected_app_id` & local push subscription → retains all existing authorized secondary-family navigation (`MF2`) and unified inbox (`MF3`).

### E. Multi-Eligibility, Exceptions, Lifecycle & Recovery
1. **Legitimate Multiple Paternal Eligibility (Decision 5) & App Switching (`MF6.6`):** When a member is legitimately eligible for more than one paternal app (e.g., family + future branch/tribe), let the member **choose 1 primary branded app** — **never** auto-redirect them to general Qorbaa merely because multiple valid choices exist. User-initiated change to another eligible paternal app (`MF6.6`) happens via normal onboarding on that app (no global switcher, no forced migration); signing in updates `selected_app_id` and revokes old branded push bindings.
2. **Ineligible / Secondary-Family Invites (`MF6.4` / `#154 §2`):** Discard local branded push bind, preserve original invite/joining opportunity, keep single `account`/`person` and full authorized secondary-family access, and guide cleanly to the member's eligible paternal app or general Qorbaa. *(Note: non-lineage relatives, identity verification, and general-invitation edge cases are under owner study and will be supplied separately once approved — do not invent new rules and do not treat this as a blocker to UX prototyping.)*
3. **Approved 6-Case Mandatory Push Exception Policy (`SA8` / Decision 2):**
   - *Genuinely unsupported OS/browser (e.g., iOS <16.4):* Auditable exception → complete onboarding.
   - *Supported iPhone in Safari tab (not installed):* **Not** an exception → guide Add-to-Home-Screen.
   - *Voluntary OS permission Deny on supported device:* **Not** automatically an exception → explain requirement + Arabic OS settings recovery + retry (independently authorized general Qorbaa stays usable).
   - *Genuine technical/provider failure after bounded retries:* Auditable exception + recovery prompt on next launch.
   - *Genuine accessibility/technical installation barrier:* Bounded justified exception via a **structured reason + audited confirmation step** (never a 1-tap unverified "Skip" button).
   - *Existing member later withdraws OS permission:* **Never revoke membership**; stop invalid delivery + show gentle recovery banner.
4. **App Management, Entitlements & Suspension (`R8.6` / `R9.4`):** Admin sees `trial` / `active` / `grace` / `expired` / `suspended` state (managed manually in R1), configuration revision history & safe rollback, zero-PII KSA PostgreSQL aggregate stats (`family_app_daily_metric` + `adoption()`: invite opens, installs/first launches, active push subscriptions, onboarding completion), and simplified family-wide announcement composer (`R7.4`, restricted to `family_moderator` with bounded rate limit). Suspension disables branded entry/delivery while **preserving all family data and authorized general Qorbaa access**, with clear non-destructive notice and one-tap link to general Qorbaa.
5. **General Qorbaa Fallback & Recovery:** Invalid/expired invites, interrupted install/auth, disputed/ambiguous affiliation, and app suspension all provide clear Arabic recovery paths to general Qorbaa without dead ends or data loss.

### F. R1 UX Scope Locks (Preventing Guesswork During Prototyping)
- **Protected Core vs. Optional UI-Hideable Modules (`R4.3` / `SA2`):**
  - *Protected Core (cannot be hidden):* Tree/Genealogy, Invitations, Profile/Account, Unified Inbox/Notifications, Privacy & `#152` Governance.
  - *Optional UI-Hideable Toggles (hides branded nav entry only; `#152` & API permissions unchanged):* Family News/Feed, Gatherings/Events, Games, Ihsan/Fund, Family History/Booklet, Statistics.
- **Subdomain Slug (`R3.3`):** Auto-generated from family name with availability check; admin may edit/rename in Settings while `family_app.id` stays immutable and old slugs stay reserved in `family_app_alias` for safe redirects (note cross-origin rename may require reinstall/re-consent).
- **Single R1 Auth Policy (`SA6`):** R1 reuses existing Google/Email auth with **no** auth-policy dropdown in Admin Settings (stronger multi-policy profiles & SMS OTP are deferred).
- **Simplified Announcements (`R7.4`):** Available to authorized `family_moderator` only, content-free push notification (`«لديك إشعار جديد»`) opening the announcement in unified inbox, with a bounded per-family send limit (e.g., max 1/day, audited in `family_announcement`).

---

## 3. Existing Components & Services to Reuse (Do NOT Redesign or Rebuild)

| Area | Reuse Directly / Extend Lightly | Avoid Duplicating |
|---|---|---|
| **Design System & Shell** | `packages/tokens` (`@qurba/tokens`), `apps/web/src/frame/AppFrame.tsx`, `apps/web/src/Root.tsx`, `apps/web/src/App.tsx` | Keep root-relative routing intact (subdomains need zero route rewrite); no custom theme editor. |
| **Onboarding & Invites (`#154`)** | `apps/web/src/join/JoinFlow.tsx`, `TribePicker.tsx`, `apps/web/src/invite/InviteFlow.tsx`, `apps/web/src/imports/ImportScreen.tsx`, `services/api/src/join/*`, `invites/*`, `imports/*` | Preserve personal `/i/:token` & family `/f/:slug` verification, attempt limits, expiry, and import rollback. |
| **Governance & Settings (`#152`)** | `apps/web/src/governance/FamilySetup.tsx`, `Governance.tsx`, `services/api/src/roles/roles.service.ts`, `persons/admin-scope.ts` | Reuse `#152` governance & `family_moderator` role; optional modules hide UI entry points only (`SA2`). |
| **PWA, Push & QR** | `apps/web/public/manifest.webmanifest`, `sw.js`, `InstallNudge.tsx`, `apps/web/src/notifications/push.ts`, `services/api/src/push/*`, `qrcode` (`Pages.tsx`, `PrintTree.tsx`) | Reuse `isInAppBrowser()`, capability detection, `endpoint` uniqueness, unified `inbox_item`, and `adoption()`. |
| **Auth & Handoff** | `services/api/src/identity/session.ts`, `auth.controller.ts`, `migrations/057_android_google_handoff.sql` | Reuse Google/Email/recovery and one-time ticket pattern; never use wildcard cookies. |
| **Eligibility** | Recursive CTE verified in `E3` (`membership` + `kin_group` + `relation`) | Never reuse `persons.ts` `lineageGroup()` (`LIMIT 1`) or `relatives.service.ts` `paternal()` (`D-217` male-only). |

---

## 4. Technical Constraints Directly Shaping UX

1. **iOS 16.4+ Push Requires Home-Screen Install First:** Show Add-to-Home-Screen guidance before the push activation screen on iPhone Safari tabs.
2. **WhatsApp In-App Browser Limitation:** Cannot install PWAs or run Google OAuth reliably — show a clean 1-step Arabic "Open in Safari / Chrome" screen when `isInAppBrowser()` is true.
3. **iOS Storage Isolation Fallback:** `localStorage` does not cross from Safari to the installed Home-Screen PWA (cookies copy only on initial install in Safari 17.2+). Always provide a clean 1-tap "Reopen invite link" recovery if standalone launch loses invite state — never burn a single-use token prematurely.
4. **Explicit Tap for OS Push Prompt:** Browsers require a user tap for `Notification.requestPermission()`, and Denial is permanent until changed in OS Settings (never auto-loop prompts).
5. **Fixed Branding (`MF2`):** Keep the installed app's branding fixed to the selected primary entity even when browsing secondary relatives' trees/content — no global family-switcher or dynamic rebranding.
6. **Diagnostic Welcome (`SA1`):** Never block onboarding waiting for the welcome notification to arrive.
7. **Uncorrelated Multi-Device Reality (`MF3`):** Do not promise zero duplicate alerts if the user installed both general Qorbaa and a branded app in unlinked browser contexts.
8. **Physical-Device Verified Constraints (Owner iPhone & Android Session, 2026-12-09):**
   - **Badge-Free Android WebAPK (Mandatory Owner Requirement — No Chrome Badge):** Every family app icon (uploaded or auto-generated `R2.3`) MUST produce real **PNG** files (`192x192`, `512x512`, `maskable 512x512` — never SVG-only) with active `sw.js` `fetch` handler. UX must lead with the native `beforeinstallprompt` install CTA and instruct Android users explicitly to tap **«تثبيت التطبيق»** (not «إنشاء اختصار»).
   - **Apple APNs `VAPID_SUBJECT`:** Staging/production MUST configure a real domain email (e.g. `mailto:support@qorbaa.com`, never `.invalid`) so iOS Web Push delivers cleanly (verified live on iPhone).
   - **Verification Phasing:** Core iOS Web Push + Android WebAPK + PG16 `E3 v2` (`48367777411`) + spike `E1`/`E2`/`E4` (`48364535958`) are verified; `E4` live concurrent stress/crash tuning runs during dev; full staging physical-device matrix runs before production launch.

---

## 5. Non-Negotiable Security, Privacy & Data-Integrity Invariants

- **Server-Side Authorization Everywhere:** Subdomain/branding is presentation input only; every API checks existing Qorbaa resource permissions and `#152` governance.
- **Zero Private Data Before Auth:** `GET`/`HEAD` invite previews return static sanitized `family_app` branding only — never `invitee_display_name`, private tree data, or tokens, and never mutate invite state.
- **Shell-Only Offline (`SA7` / `D-259`):** Never cache `/api/*` or private family records in `CacheStorage` or `localStorage`.
- **Host-Only Cookies & Proof-Bound Handoff:** Never set `Domain=.qorbaa.com`; enforce exact origin allowlists, single-use hashed tickets, and challenge verification (`RFC 9700`).
- **Content-Free Push & KSA Residency (`D-055` / `D-041`):** Push payloads carry generic text (`«لديك إشعار جديد»`) + receiving app identity only; all core data and R1 aggregate analytics remain in KSA PostgreSQL.
- **Endpoint Ownership & Revocation:** Never reassign an `endpoint` owned by another account; clear/revoke bindings on logout, primary app change (`MF6.6`), or eligibility loss (`MF6.5`).
