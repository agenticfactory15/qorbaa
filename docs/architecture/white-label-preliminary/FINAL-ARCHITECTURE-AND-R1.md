# Qorbaa Independent Family Applications — Final Proposed Architecture, Feasibility Evidence & Release 1 Scope

**Status:** Final Proposed Architecture & Release 1 Scope — **Awaiting Owner Approval (Gate 4) Before Claude UX Prototyping**  
**Date:** 2026-12-09 · **Canonical Baseline:** `main` at `71ed81eb` (`#219` / `PR #222` merged & closed)  
**Authoritative Inputs:** `#218 v1.3` (`D1–D13`, `MF1–MF6`, `SA1–SA9` → `D-231`–`D-261`, `FR-116`–`FR-135`), Owner Decisions 1–6 (2026-12-09), `#154`, `#152`, `STAGE-A-ASSESSMENT.md`, `SA-RECONCILIATION-AND-R1-PREP.md`.

---

## 1. Feasibility Verification Evidence (`E1`–`E4`)

Executed in an isolated non-production GitHub Actions environment (`postgres:16`, `Node 22`, `pnpm 10.28.0`, Playwright Chromium) using synthetic data only against all **62 actual Qorbaa SQL migrations**.  
**Verifiable Run:** [GitHub Actions Run `48364535958`](https://github.com/agenticfactory15/qorbaa/actions/runs/48364535958) (commit `abe65510`, temporary spike Draft PR `#233` closed after collection).

| Exp | Method & Environment | Verified Evidence | Architectural Decision Settled |
|---|---|---|---|
| **E1** | Automated **Playwright Chromium** (`localhost` vs `fam1.localhost`) + HTTP API | • Distinct manifests (`قُربى` vs `تطبيق آل مثال`), 100% isolated `ServiceWorkerRegistration` & `CacheStorage` (`qurba-shell-v2` vs `qurba-fam1-shell-v1`), `/api/` never cached (`rootApiCached: false`, `SA7`).<br>• Adapted `057_android_google_handoff` one-time ticket exchange: host-only `HttpOnly; SameSite=Lax` cookie (0 wildcard `Domain=.`), valid redeem `200`, wrong proof `403`, wrong origin `403`, replay `400`, expired `400`. | **Managed Subdomains (`{label}.qorbaa.com`) CONFIRMED** as leading architecture. Zero rewrite of 184 root-relative SPA routes; zero cache/permission collision with general Qorbaa. *(Physical iOS/Android install & Safari coexistence check remains — see §5.)* |
| **E2** | Automated **Playwright Chromium** + HTTP API | • Branded `/i/:token` & `/f/:slug` `GET`/`HEAD` preview (`200`): static sanitized branding only (`leakedName: false`, `consumedOnGet: false`).<br>• `SA1` authenticated push binding: anonymous rejected (`401`), eligible bound (`200`), ineligible rejected (`403`), cross-account endpoint hijack rejected (`400`). | **Device-local push + authenticated binding (`SA1`) CONFIRMED.** No anonymous push endpoint or provisional table. *(Physical iOS/Android check remains — see §5.)* |
| **E3** | Real **PostgreSQL 16** with all **62 actual migrations** + synthetic fixtures | • `maleMultiEligible` & `femaleMultiEligible` both returned `["family","fakhdh","tribe"]` (sex-neutral `MF6.2` + legitimate multi-choice Decision 5).<br>• `spouseExcluded: true`, `ambiguousFallbackGeneral: true`, `disputedFallbackGeneral: true`, `archivedExcluded: true` (also confirmed DB trigger `Membership requires an active group`), `cycleGuardSafe: true`, `correctionInvalidates: true`.<br>• `existingAdminScopeReadiness`: **`family: true`**, **`fakhdh: false`**, **`tribe: false`** (`admin-scope.ts` & `roles.service.ts` restrict self-service moderator scope to `kind = 'family'`). | **Phased Activation CONFIRMED (Decision 5):** Schema supports `family`/`fakhdh`/`tribe` from day 1; **Families launch immediately in R1**; **`fakhdh`/`tribe` activate in a follow-up phase** once `#152` scoped moderator assignment covers them (zero duplicate governance system). |
| **E4** | Real **PostgreSQL 16** (`push_outbox` + `device`) + deterministic simulated provider (`50/200/500 ms`) | • Routing & fallback verified: selected branded app preferred; general fallback ONLY on absent branded binding or terminal `410 Gone` (never ambiguous timeout); revoked/logged-out = 0 sends.<br>• **Measured Postgres 16 DB cost (10,000 announcements + 120 ordinary):** 21 batches of 500, total DB claim `24–29 ms`, total DB update `58–155 ms`, stuck rows `0`.<br>• **Simulated provider drain at 200 ms:** serial `33.33 min`; dual-lane `c=8` (2 ordinary + 6 announcement slots) = **`5.56 min` (PASS ≤10 min)** with ordinary **`p95 = 15.2 s` (PASS ≤60 s)**; at 50 ms = `1.39 min`; at 500 ms = `13.89 min` (ordinary still `15.5 s`). | **Simplified Announcements (`R7.4`) CONFIRMED for R1** inside existing `push.service.ts` worker using **dual-lane scheduling + `c=8` bounded concurrency** (no external broker). *Note: simulated latency ≠ live APNs/FCM throughput or phone delivery.* |

### Explicit Verification Boundary
- **Verified (Automated/Real DB/Chromium):** Manifest/SW/cache isolation, cross-origin ticket security, WhatsApp preview privacy, authenticated push binding/ownership, 62-migration PostgreSQL eligibility/admin-scope, maternal-side child 4-layer code verification (§1.1), and dual-lane Postgres outbox performance.
- **Not Yet Verified on Physical Hardware (Required Before Production Launch — §5):** iOS 16.4+ Safari manual Add-to-Home-Screen coexistence, real iOS Web Push delivery, Android Chrome install prompt coexistence, and live WhatsApp in-app browser handoff on iPhone + Android.

### 1.1 Maternal-Side Child Verification (E2/E3 Edge Case — Code-Verified on `71ed81eb`)
Verified directly against `relatives.service.ts` (L641–645), `invites.service.ts` (L121, L135–166), `join.service.ts` (L150–159, L267–297), and `cross-family-join.ts` for a **son added from his mother's side** (mother is a lineage member of Family M):

| Scenario (Son Added via Mother in Family M) | 1. Identity Verification | 2. Kinship & Permissions | 3. Lineage Membership (`membership`) | 4. Branded App Eligibility (`MF6`) | Single Account & Record |
|---|---|---|---|---|---|
| **Personal `/i/:token` + Father in Family F** | **Works:** `fatherNames()` finds confirmed male `PARENT_OF` (father's given name). | `PARENT_OF` to mother & father; full authorized maternal + paternal access preserved. | `basis = 'lineage'` in **Family F** only (never Family M; `relatives.service.ts` L643). | Eligible **only** for **Family F's app** (ineligible for Family M's app → `MF6.4` handoff). | Single `account` + single `person`; `announceJoin` / `D-171` prevents duplicates. |
| **Personal `/i/:token` + Father Unregistered** | **CODE CONFLICT (see §6 #3):** If no male `PARENT_OF` AND `ancestor_names[1]` is empty, `checkNames()` returns `[]` for `gender = 'm'` → all 3 attempts fail! Works only if `ancestor_names[1]` was entered. | `PARENT_OF` to mother; full authorized maternal-family tree/content access preserved. | **None** (no `lineage` membership in Family M). | Eligible for **no branded app yet** → **general Qorbaa** (`MF6.3`); `canStartFamily: true` preserved. | Single `account` + single `person`; no duplicate created when later starting/joining father's family. |
| **Mother's Family `/f/:slug` + Father in Family F or Unregistered** | **No match by design (`#154 §2`):** `publicLink('family:slug')` sets `components = []` and searches **only** `membership.basis = 'lineage'` in Family M (and walks male parents only). | Preserved once joined via `/i/:token` or father's tree. | Never given `lineage` membership in Family M. | Ineligible for Family M's app; eligible for Family F's app (if father in F) or general Qorbaa. | UX must guide non-matching maternal relative to request a **personal invite `/i/:token`** (never create a duplicate record). |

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

## 5. Coordinated Physical-Device Verification Kit (~15 Min Target)

**Prerequisites (Zero Permanent Infra / Zero Paid Services):** Run against an ephemeral staging/preview URL (`preview.qorbaa.com` + `fam1.preview.qorbaa.com` via existing Caddy wildcard TLS, or a temporary tunnel) with synthetic accounts & data only. Never use production data.

- **Devices Needed:** 1 iPhone (iOS 16.4+, Safari + WhatsApp) + 1 Android phone (Chrome + WhatsApp).
- **Pre-Seeded Synthetic Kit (6 Ready Links):**
  1. `L1` — Personal invite (`/i/syn-eligible-1`) for new eligible member (Mandatory push ON).
  2. `L2` — Family invite (`/f/syn-fam1`) for existing Qorbaa member (tests cross-origin SSO + zero duplicate account).
  3. `L3` — Personal invite (`/i/syn-ineligible-1`) for secondary-family/spouse recipient (tests ineligible handoff preserving invite).
  4. `L4` — Family invite (`/f/syn-fam1-opt`) with Mandatory push OFF (tests Optional skip).
  5. `L5` — Deep link to family post (`/posts/syn-1`) (tests authorized open + permission check).
  6. `L6` — General Qorbaa (`https://preview.qorbaa.com`) (tests side-by-side install & zero regression).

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

## 6. Material Risks & Remaining Decisions for Owner Approval

- **Risks:** (1) iOS storage isolation between Safari and Home-Screen PWA may require 1-tap invite reopen on older iOS versions (designed as clean fallback); (2) Real APNs/FCM latency under large bursts may exceed 200 ms (monitor queue age in staging); (3) Uncorrelated browser contexts on the same phone may show two alerts (accepted under `MF3`, no fingerprinting).
- **Decisions Needed from Owner (Gate 4 — Before Claude Starts UX):**
  1. **Approve Final Proposed Architecture & Data Model** (§2) and **Bounded Release 1 Scope** (§3), including phased activation of `fakhdh`/`tribe` (`E3` + Decision 5) and dual-lane `c=8` worker for simplified `R7.4` announcements (`E4`).
  2. **Authorize Handover to Claude** (`CLAUDE-UX-HANDOVER.md`) to begin interactive UX prototyping (and confirm when to run the 15-minute physical-device verification session in §5 — during staging/before production launch).
  3. **Resolve Code Conflict Found in Maternal-Side Child Personal Invite (`invites.service.ts` L135–166):** When a son (`gender = 'm'`) is added under his mother with no linked father record and empty `ancestor_names[1]`, `checkNames()` returns `[]` and personal invite verification always fails (unlike women who fall back to `husbandNames`). Choose:
     - **Option A (Recommended):** Require father's first name (`ancestor_names[1]`) when issuing a personal invite for an unlinked child, OR allow mother's first name (`checkWith: 'mother'`) as fallback verification when no father/ancestor name exists.
     - **Option B:** Keep current `invites.service.ts` unchanged and enforce entering father's name before personal invite creation.
