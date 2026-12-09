# Qorbaa Independent Family Applications — Final Proposed Architecture, Feasibility Evidence & Release 1 Scope

**Status:** **APPROVED BY OWNER (2026-12-09 · `D-262`)** — Final Architecture, Data Model & Release 1 Scope Approved; **Authorized for Claude Interactive UX Prototyping** (Production Coding Remains Gated)  
**Date:** 2026-12-09 · **Canonical Baseline:** `main` at `71ed81eb` (`#219` / `PR #222` merged & closed) · **Approved Reference:** `444ea334`  
**Authoritative Inputs:** `#218 v1.3` (`D1–D13`, `MF1–MF6`, `SA1–SA9` → `D-231`–`D-261`, `FR-116`–`FR-135`), Owner Decisions 1–6 (2026-12-09), `#154`, `#152`, `STAGE-A-ASSESSMENT.md`, `SA-RECONCILIATION-AND-R1-PREP.md`.

---

## 1. Feasibility Verification Evidence (`E1`–`E4`)

Executed in isolated non-production GitHub Actions environments (`postgres:16`, `Node 22`, `pnpm 10.28.0`, Playwright Chromium) using synthetic data only.  
**Verifiable Runs:**
- `E1`, `E2`, `E4` + initial `E3`: [GitHub Actions Run `48364535958`](https://github.com/agenticfactory15/qorbaa/actions/runs/48364535958) (commit `abe65510`).
- **Hardened `E3 v2`** (mistaken lineage, unconfirmed paternal link, open `verification_case`, corrupt cycle rejection): [GitHub Actions Run `48367777411`](https://github.com/agenticfactory15/qorbaa/actions/runs/48367777411) (commit `a4983c62`; temporary spike Draft PR `#233` closed).

> **Evidence Classification (Strict Honesty):** The table below explicitly distinguishes **standalone spike servers** vs **actual Qorbaa migrations/services**, and **measured DB execution** vs **analytical arithmetic** vs **deterministic simulation** vs **pending physical-device checks**. `E1`–`E4` validate key architectural feasibility questions and do **not** claim complete end-to-end acceptance coverage where physical-device or live-service cases remain pending.

| Exp | Evidence Type & Environment | Verified Result | Architectural Conclusion & Remaining Gap |
|---|---|---|---|
| **E1** | **Standalone spike HTTP server** + automated **Playwright Chromium** (`localhost` vs `fam1.localhost`) — *not* full NestJS/Vite runtime | • Distinct manifests (`قُربى` vs `تطبيق آل مثال`), isolated `ServiceWorkerRegistration` & `CacheStorage` (`qurba-shell-v2` vs `qurba-fam1-shell-v1`), `/api/` never cached (`SA7`).<br>• Adapted `057` one-time ticket exchange: host-only `HttpOnly; SameSite=Lax` cookie (0 wildcard `Domain=.`), valid redeem `200`, wrong proof `403`, wrong origin `403`, replay `400`, expired `400`. | **Managed Subdomains (`{slug}.qorbaa.com`)** confirmed as leading architecture (zero rewrite of 184 root-relative routes). **Pending:** physical iPhone/Android install coexistence & live cross-origin SSO (§5). |
| **E2** | **Standalone spike HTTP server** + automated **Playwright Chromium** | • Branded `/i/:token` & `/f/:slug` `GET`/`HEAD` preview (`200`): static sanitized branding only (`leakedName: false`, `consumedOnGet: false`).<br>• `SA1` authenticated push binding: anonymous rejected (`401`), eligible bound (`200`), ineligible rejected (`403`), cross-account endpoint hijack rejected (`400`). | **Device-local push + authenticated binding (`SA1`)** confirmed as design pattern. **Pending:** physical iPhone/Android WhatsApp handoff, local push survival across auth, and real VAPID delivery (§5 live preview). |
| **E3 v2** | **Real PostgreSQL 16** running all **62 actual Qorbaa migrations** + synthetic fixtures (`48367777411`) | • Does **not** trust `membership.basis = 'lineage'` alone: rejected **mistaken lineage contradicting confirmed father's family** (`true`), **unconfirmed paternal link** (`true`), and **open `verification_case`** (`true`).<br>• **Corrupt `kin_group.parent_group_id` cycle:** query terminates **and** flags `hierarchy_corrupt = true`, excluding cyclic parent ancestors rather than returning them as valid apps (`true`).<br>• Verified male & female multi-eligibility (`["family","fakhdh","tribe"]`), spouse/ambiguous/archived exclusion, and `existingAdminScopeReadiness: { family: true, fakhdh: false, tribe: false }`. | **Phased Activation CONFIRMED (Decision 5):** Families launch in R1 using existing `#152` governance; `fakhdh`/`tribe` supported in schema and activated once `#152` moderator scope covers them. Kinship permissions, lineage membership, and branded app eligibility remain strictly separated with no new affiliation model. |
| **E4** | **Real PostgreSQL 16** (`push_outbox` + `device`) for DB timing + **analytical arithmetic / deterministic simulation** (`50/200/500 ms`) | • Routing/fallback rules verified (selected app preferred; general fallback only on absent binding or terminal `410`, never ambiguous timeout; logged-out = 0 sends).<br>• **Measured Postgres 16 DB cost (10,000 announcements + 120 ordinary, 21 batches):** claim `24–29 ms`, update `58–155 ms`, stuck rows `0`.<br>• **Analytical calculation (NOT measured p95):** `15.2 s` ordinary wait (`15 s` poll + `0.2 s` send) and `5.56 min` burst drain at initial tunable setting `c=8` (2 ordinary + 6 announcement slots, `200 ms` assumed latency). | **Dual-lane worker direction accepted provisionally for R1 (`R7.4`)** inside `push.service.ts` (no external broker). **`c=8` is an initial tunable configuration, not a fixed constant.** Live concurrent stress & crash-recovery tests are deferred to the **development verification gate** (do not block Claude UX). |

### 1.1 Deferred Owner-Review Note (Out of Current Scope — Does NOT Block Claude)
- **Maternal-Side Child Scenario (Excluded by Owner Instruction):** Earlier code-inspection notes on a son added from his mother's side (receiving `/i/:token` or `/f/:slug`, father registered vs unregistered, including the `invites.service.ts` L135–166 `checkNames()` observation) are preserved strictly as a **deferred owner-review note** (`4b576bd6`). No additional studies, tests, or business-rule changes are made here, and this case does **not** block Claude UX prototyping.

---

## 2. Final Recommended Architecture & Key Decisions (ADRs)

**Core Principle:** A family application is a **separately branded, installable entry point** to the existing Qorbaa platform — sharing one SPA build, one NestJS API, one KSA-hosted PostgreSQL database, one account/auth system, one genealogy graph, one `#152` governance model, and one unified inbox/push worker.

| ADR | Decision | Rationale & Guardrail |
|---|---|---|
| **ADR-1 · Origin & Edge** | Stable Qorbaa-managed subdomain (`{slug}.qorbaa.com`, immutable `family_app.id`, rename-safe via reserved aliases) via shared Caddy wildcard TLS (`*.qorbaa.com`). | Preserves all 184 root-relative SPA routes, isolates SW/cache/permissions/badges per origin, protects existing general Qorbaa (`E1`). |
| **ADR-2 · Cross-Origin Session** | Host-only `HttpOnly; SameSite=Lax; Secure` cookies per origin + dedicated `sso_handoff_ticket` (reusing the `057` challenge/hashed-ticket pattern for both Google & Email auth). | Zero wildcard `Domain=.qorbaa.com` cookies; exact origin allowlist; single-use hashed ticket with PKCE-style challenge (`E1`). |
| **ADR-3 · App Config & Lifecycle** | Single cohesive schema domain (`family_app`, `family_app_revision`, `family_app_alias`) + `account.selected_app_id` + `device.app_id`. | Covers all 9 `R2.2` branding fields with auto-generated defaults (`R2.3`), live preview, audit/rollback (`R8.8`), and manual entitlements without separate services. |
| **ADR-4 · Push & Announcements** | Device-local `PushManager.subscribe()` before signup → authenticated `POST /api/push/subscribe` after verified account + eligibility (`SA1`) → diagnostic welcome; dual-lane `c=8` worker in `push.service.ts` (`E4`). | Eliminates anonymous push endpoint & iOS background-echo failure; protects ordinary notifications during 10k bursts without a new broker; central timing stays on `D-130`/`D-191` (`SA5`). |
| **ADR-5 · Eligibility & Modules** | Deterministic recursive CTE on active `lineage` `membership` + `kin_group` (`E3`); optional modules hide branded UI entry points only (`SA2`). | Sex-neutral (`MF6.2`), preserves legitimate multi-eligibility choice (Decision 5), never weakens `#152` or server-side resource authorization. |
| **ADR-6 · Offline & Analytics** | Shell-only offline cache (`SA7` / `D-259`, `/api/` never cached); KSA-resident PostgreSQL aggregate analytics (Decision 6). | Zero private data in offline cache; zero external EU analytics transfer (`D-041`). |

### Finalized Minimal Data Model Delta (Updated After Independent Review)
1. **`family_app`:** `id uuid pk`, `kin_group_id uuid unique not null references kin_group(id)`, `subdomain_label text unique not null` (DNS-label `CHECK` + reserved blocklist: `www`, `api`, `app`, `admin`, `preview`, `staging`, `auth`, `mail`), `status text not null check (status in ('draft','published','suspended','retired'))`, `co_branded boolean not null default true`, `mandatory_push boolean not null default true`, `branding jsonb not null` (all 9 `R2.2` typed fields + defaults), `hidden_modules text[] not null default '{}'`, `entitlement_plan text not null default 'manual_r1'`, `entitlement_state text not null default 'active' check (entitlement_state in ('trial','active','grace','expired'))`, `entitlement_expires_at timestamptz`, `entitlement_grace_until timestamptz`, `published_revision_id uuid references family_app_revision(id)`, `created_by uuid references account(id)`, `created_at`, `updated_at`.
2. **`family_app_revision`:** `id uuid pk`, `app_id uuid not null references family_app(id)`, `version int not null`, `snapshot jsonb not null`, `author_account_id uuid references account(id)`, `created_at`, `UNIQUE (app_id, version)` (append-only for preview/audit/rollback).
3. **`family_app_alias`:** `label text pk`, `app_id uuid not null references family_app(id)`, `retired_at timestamptz` (holds both active `retired_at is null` and historical labels so one PK guarantees global uniqueness and safe rename redirects — `R3.3`).
4. **`sso_handoff_ticket`:** `ticket_hash text pk`, `challenge_hash text not null`, `account_id uuid not null references account(id) on delete cascade`, `target_origin text not null`, `expires_at timestamptz not null`, `consumed_at timestamptz` (generalizes `057` pattern for Google + Email cross-origin SSO).
5. **`family_announcement`:** `id uuid pk`, `app_id uuid not null references family_app(id)`, `author_account_id uuid not null references account(id)`, `recipient_count int not null`, `created_at` (audit + per-family rate-limit enforcement for `R7.4`, e.g., bounded daily/weekly cap).
6. **`onboarding_push_exception`:** `id uuid pk`, `account_id uuid not null references account(id)`, `app_id uuid not null references family_app(id)`, `reason text not null check (reason in ('unsupported','provider_error','accessibility_barrier'))`, `user_agent_family text`, `created_at`; index `(app_id, created_at)`.
7. **`family_app_daily_metric`:** `app_id uuid not null references family_app(id)`, `metric_date date not null`, `os_family text not null`, `metric_key text not null`, `count int not null default 0`, `PRIMARY KEY (app_id, metric_date, os_family, metric_key)` (zero-PII KSA PostgreSQL funnel counters for `R8.4` / `R13.9`: `invite_opened`, `install_prompt`, `first_launch`, `permission_granted`, `permission_denied`, `onboarding_completed`).
8. **Existing table deltas (3 columns + trigger/indexes):**
   - `account.selected_app_id uuid references family_app(id)`
   - `device.app_id uuid references family_app(id)` + index `(account_id, app_id)`
   - `push_outbox.lane text not null default 'ordinary' check (lane in ('ordinary','announcement'))` + partial index `(lane, created_at) WHERE state = 'queued'`; update `queue_push()` trigger (`013_push.sql`) so `kind = 'family_announcement'` sets `lane = 'announcement'`.

---

## 3. Bounded Release 1 Scope (Preserving Full Long-Term Vision)

### Included in Release 1
- **Entities:** Family applications active immediately; `fakhdh` & `tribe` architecturally supported in schema/eligibility and activated in a follow-up phase once `#152` scoped moderator assignment covers them (`E3` + Decision 5).
- **Admin & Founder Journeys:** New founder 3-step commercial experience (**١. أنشئ شجرتك ← ٢. خصص تطبيقك ← ٣. ادعُ عائلتك**) reusing `#154` (non-mandatory for general Qorbaa; not blocked on optional `TreePhoto`); existing family admin activation converging on the exact same config/preview/publish/management services.
- **Identity & PWA:** Stable managed subdomains (`*.qorbaa.com`), independently installable Android/iPhone PWAs, all 9 `R2.2` branding fields with auto-generated defaults (`R2.3`), co-branded/white-label toggle, shell-only offline (`SA7`).
- **Auth & Eligibility:** Shared Qorbaa account, existing Google/Email auth (`SA6`), cross-origin ticket SSO, verified sex-neutral paternal eligibility (`MF6`), legitimate multi-eligibility primary app selection, safe general Qorbaa fallback.
- **Invites & Push:** Branded personal (`/i/:token`) & family (`/f/:slug`) invites/QR codes, sanitized static WhatsApp previews, install-first & device-local push subscription (`SA1`), authenticated binding, Mandatory default / admin Optional + approved 6-case `SA8` exception policy, diagnostic welcome, unified inbox & shared prefs, central `D-130`/`D-191` timing (`SA5`), authorized routing + `410` fallback, simplified family-wide announcements (`R7.4` via dual-lane `c=8` worker).
- **Governance, Modules & Ops:** UI-only optional module hiding (`SA2`), preview/publish/audit/rollback, KSA PostgreSQL aggregate analytics (Decision 6), manual entitlement activation/suspension/reactivation.

### Deferred Beyond Release 1 (Preserved in Long-Term Vision)
Automated billing/payments · Customer-owned custom domains & domain procurement (`SA4`) · Public family websites · Dedicated native Apple/Google apps (`SA9`) · SMS OTP (`SA6`) · Self-service `fakhdh`/`tribe` moderator assignment (phased activation per `E3`).

---

## 4. Realistic Effort & Resource Estimates (No Unsupported Assumptions)

| Delivery Stream (R1 Bounded Scope) | Traditional Human Ref (Person-Weeks) | Agent-Assisted Notes & Non-Compressible Gates |
|---|---:|---|
| 1. Schema (`family_app*`, 3 columns, exception log) + Eligibility & Admin Services | 2–4 | High agent suitability; reuse `#152` & `roles.service.ts`. |
| 2. Edge/Subdomain Manifest, SW Isolation & Cross-Origin Ticket Handoff | 3–5 | Reuse `057` ticket pattern; requires strict security review (`RFC 9700`). |
| 3. Branding Config, Auto-Icon (`R2.3`), Admin Preview/Publish & `#154` 3-Step Entry | 3–5 | Reuse `@qurba/tokens`, `JoinFlow`, `ImportScreen`, `FamilySetup`. |
| 4. Branded Invites/QR, Install-First & `SA1`/`SA8` Push Binding + Exceptions | 3–5 | Reuse `InviteFlow`, `InstallNudge`, `push.ts`, `qrcode`. |
| 5. Push Routing, Dual-Lane `c=8` Worker (`R7.4`) & Postgres Aggregate Analytics | 2–4 | Reuse `push.service.ts` & `adoption()`. |
| 6. Security, Regression (`#219` baseline) & Physical iPhone/Android QA | 3–5 | **Non-compressible:** physical devices, WhatsApp versions, security audit. |
| **Release 1 Total** | **16–28 human pw** | Do **not** assume a fixed AI multiplier; track actual agent credit/human review cost during execution. |

---

## 5. Physical-Device Verification Results (2026-12-09 — Owner iPhone & Android Session)

Executed by the owner on physical **iPhone (iOS Safari Home-Screen PWA)** and **Android (Chrome)** against the isolated ephemeral HTTPS preview (now terminated cleanly; zero permanent infra created, synthetic data only).

### Verified Physical-Device Outcomes
- **iPhone (iOS 16.4+ Safari Home-Screen PWA) — CONFIRMED:** Standalone Home-Screen install, Service Worker registration, device-local `PushManager.subscribe()` before sign-in (`web.push.apple.com`), authenticated binding without OS re-prompt, AND **actual Web Push notification delivery to physical iPhone** succeeded.
- **Android (Chrome) — CONFIRMED:** Standalone WebAPK install and actual FCM Web Push delivery succeeded; multi-device account delivery confirmed (same account on iPhone + Android delivers to both devices as designed under `MF3`).

### Two Critical Production Requirements Discovered on Physical Hardware (Mandatory for R1)
1. **Valid `VAPID_SUBJECT` for Apple APNs (iOS):** Apple APNs returned `HTTP 403` when `VAPID_SUBJECT` ended in `.invalid` (while Android FCM accepted it); changing `VAPID_SUBJECT` to `mailto:support@qorbaa.com` immediately resolved iOS delivery. **R1 requirement:** Replace/override the `mailto:operator@invalid` fallback in `services/api/src/push/push.service.ts` (L22) with a real verified domain contact (`mailto:support@qorbaa.com`) across all staging/production environments.
2. **Badge-Free Android WebAPK (No Chrome Badge on Icon — Owner Requirement):** Android Chrome falls back to a Chrome-badged shortcut if `512x512` PNG is missing or if the user picks "Create shortcut" before `beforeinstallprompt` is ready. **R1 requirement:**
   - Every family app icon pipeline (`R2.3` uploaded or auto-generated) **MUST emit real PNG files** at `192x192` (`any`), `512x512` (`any`), and `512x512` (`maskable`) — never SVG-only.
   - Serve valid `manifest.webmanifest` (`display: "standalone"`) + active `sw.js` `fetch` handler before install so Chrome always mints a badge-free **WebAPK**.
   - UX (`InstallNudge` / install-first flow) must lead with the native `beforeinstallprompt` button and instruct Android users to choose **«تثبيت التطبيق»** (never «إنشاء اختصار»).

### Remaining Full Pre-Launch Physical-Device Acceptance Checklist (Run on Real Qorbaa Staging Before Launch)
- **Devices Needed:** 1 iPhone (iOS 16.4+, Safari + WhatsApp) + 1 Android phone (Chrome + WhatsApp).
- **Scenarios:** `L1` (Personal eligible Mandatory ON), `L2` (Family existing member SSO), `L3` (Ineligible handoff), `L4` (Optional skip), `L5` (Authorized deep link), `L6` (General Qorbaa coexistence).

| # | Physical Check (iPhone + Android) | Expected Pass Result | iOS | Android |
|---|---|---|---|---|
| 1 | Share `L1` in WhatsApp | Preview shows `تطبيق آل مثال` only; **no** personal invitee name. | [ ] | [ ] |
| 2 | Open `L1` inside WhatsApp browser | Detects in-app browser; shows clear 1-step Arabic guide to open in Safari/Chrome. | [ ] | [ ] |
| 3 | Install `L6` (general Qorbaa) + `L1` (`تطبيق آل مثال`) | Two distinct Home-Screen icons & names; each opens its own standalone identity. | [ ] | [ ] |
| 4 | First standalone launch of `L1` (Mandatory ON) | Explains benefit → OS prompt on user tap → local subscription succeeds before signup. | [ ] | [ ] |
| 5 | Complete signup/verify on `L1` | Binds push without OS re-prompt; diagnostic welcome arrives (or does not block if delayed). | [ ] | [ ] |
| 6 | Open `L2` as existing member | Cross-origin sign-in reuses existing account; zero duplicate account; secondary-family nav intact. | [ ] | [ ] |
| 7 | Open `L3` as ineligible recipient | No branded push bind; invite preserved; smooth guidance to eligible app or general Qorbaa. | [ ] | [ ] |
| 8 | Deny OS push on `L1` (Mandatory ON) vs skip on `L4` (Optional) | `L1` shows Arabic settings recovery + retry (general Qorbaa still works); `L4` skips cleanly. | [ ] | [ ] |
| 9 | Trigger 1 test notification to `fam1` + 1 to general | Correct receiving app name/icon; tap opens authorized `/inbox` inside the right installed app. | [ ] | [ ] |
| 10 | Disable OS permission later on existing member | Membership & access remain intact (`SA8`); recovery banner shown. | [ ] | [ ] |
| 11 | Toggle Airplane Mode (Offline) | App shell opens with clear Arabic offline notice; zero cached private family data (`SA7`). | [ ] | [ ] |

---

## 6. Readiness Phasing & Owner Decisions (Gate 4)

| Phase | Exact Items (Clear Boundary — No Unnecessary Blocking of Claude) |
|---|---|
| **1. Must Be Resolved BEFORE Claude Starts** | • Owner sign-off on Final Architecture & Bounded R1 Scope (§2–§3) and Handover to Claude (`CLAUDE-UX-HANDOVER.md`). *(Core iPhone Web Push & Android WebAPK physical verification completed in §5.)* |
| **2. Can Be Completed DURING UX Prototyping** | • Detailed Arabic copy, RTL mobile flows, empty/error states, and exact `accessibility_barrier` structured-reason UX copy.<br>• Owner review of the deferred maternal-side child note (§1.1 — out of current scope). |
| **3. Can Be Completed DURING Production Development** | • `E4` live concurrent stress testing, `c=8` tuning, crash/lease recovery, and full `#219` automated regression on real NestJS + PostgreSQL 16.<br>• Exact Caddy wildcard TLS staging configuration & `#154` Priority 1 integration. |
| **4. Must Be Verified BEFORE Production Launch** | • Full physical iPhone (iOS 16.4+) & Android (Chrome + WhatsApp) acceptance matrix (`AC02`–`AC04`, `AC07`, `AC15`–`AC20`) against actual Qorbaa staging.<br>• Real APNs/FCM delivery, security/penetration review, and KSA `D-041` verification. |

### Owner Decisions Required Now (Gate 4)
1. **Approve Final Proposed Architecture & Data Model** (§2), **Bounded Release 1 Scope** (§3), and the two physical-device production requirements in §5 (valid `VAPID_SUBJECT` + mandatory `192/512/maskable` PNGs for badge-free Android WebAPKs).
2. **Authorize Handover to Claude** (`CLAUDE-UX-HANDOVER.md`) to begin interactive UX prototyping immediately.
