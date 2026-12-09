# Independent Family Applications — SA1–SA9 Reconciliation, R1 Scope Evaluation & Feasibility Plan

**Status:** Pre-Gate Preparation (Documentation Only) · **Date:** 2026-12-09  
**Baseline:** `main` at `0398c8f7` · **Inputs:** `#218 v1.3` (`SA1–SA9`), Owner Decisions 1–6 (2026-12-09), `#219` / `PR #222` (`c1c5f7f`), `#220` / `PR #221` (`361e3b0`), `#154`, `#152`  
**Active Gates:** Gate 1 (`#219` acceptance & `PR #222` merge) is **PENDING** (verified on GitHub). `E1`–`E4` are **conditionally authorized** (Owner Decision 1) to execute immediately once `PR #222` is merged — no redundant experiment approval required. No experiments executed, no UX prototype created, no final architecture/R1 approved, no production code written.

---

## 1. Reconciliation of PR #221 (`79b32b9`) with Approved SA1–SA9

`PR #221` (`79b32b9`) was drafted prior to owner approval of `SA1–SA9` (recorded as `D-253`–`D-261` in `PR #222`). The table below closes each previously open decision in `PR #221 §4` and records the exact architectural delta.

| Approved ID (`#218` / `#219`) | Decision Summary | PR #221 (`79b32b9`) Reconciliation Delta |
|---|---|---|
| **SA1 (`D-253`)** | Device-local push subscription before registration; server binding only after authenticated account + paternal eligibility verification; diagnostic welcome only. | **Closes `P3`:** Removes anonymous provisional push endpoint, provisional Postgres table, installation-bound anonymous secret, background SW echo gate, and `+2–4 pw` sensitivity. Reuses authenticated `POST /api/push/subscribe` with `app_id` binding. |
| **SA2 (`D-254`)** | Optional module config hides branded UI entry points only; NOT a new API authorization layer. | **Closes `P7`:** Removes proposed per-app API guard layer for hidden modules. Existing `#152` governance, entitlements, and server-side resource authorization remain sole authorities. |
| **SA3 (`D-255`)** | Stable Qorbaa-managed subdomain (`{id}.qorbaa.com`) is the leading candidate, contingent on feasibility experiments; path-based retained only as evidence-based fallback. | **Confirms `P1`:** Locks managed subdomain as primary target for Experiment `E1`; path-based testing is triggered only if `E1` reveals a blocking subdomain failure. |
| **SA4 (`D-256`)** | Defer Qorbaa purchasing/registering domains on behalf of families; retain managed subdomains + optional customer-owned domains (deferred from R1). | **Closes `P8` procurement:** No registrar integration or custody workflow in architecture or R1. |
| **SA5 (`D-257`)** | One centrally maintained notification timing policy; no per-family timing overrides. | **Closes per-family part of `P4`:** Removes per-family quiet/frequency settings (`1–2 pw`). Only one central policy confirmation (`CONF-1`: reconciling `D-130`/`D-191`) remains. |
| **SA6 (`D-258`)** | Defer SMS OTP; reuse existing Google/Email auth initially. | **Closes `P5` SMS:** Zero SMS carrier integration or variable SMS cost in R1. |
| **SA7 (`D-259`)** | Offline mode caches app shell and safe non-private static assets only — never private family data (`NFR-004`). | **Confirms `sw.js` boundary:** Keeps `/api/` strictly network-only; eliminates offline private-data sync/encryption scope. |
| **SA8 (`D-260`)** | Mandatory push activation default (admin-configurable Optional); bounded auditable exceptions for genuine technical inability; never revoke existing membership on later OS permission withdrawal. | **Closes revocation part of `P3`:** Requires owner sign-off on the 4-case technical exception table (§2.5 below) before UX design. |
| **SA9 (`D-261`)** | Native apps are a selective, paid additional service; PWA remains standard. | **Confirms `P9`:** Native pipeline (`R10`) cleanly deferred from R1 while preserving shared-backend readiness. |

### Preliminary Cohesive Data Model (Minimal Delta on `main` — Finalize After E1–E4)
No separate database, deploy, SSO stack, or push broker. All new state fits in **one cohesive schema domain** plus **two narrow columns** on existing tables:
- `family_app` (`id` immutable UUID, `kin_group_id` FK, `subdomain_label` immutable/reserved, `status`: `draft|published|suspended|retired`, `co_branded` bool, `mandatory_push` bool default `true`, typed branding JSONB for all 9 `R2.2` fields, `hidden_modules` text[], `entitlement_plan`, `entitlement_expires_at`, `published_revision_id`, audit timestamps).
- `family_app_revision` (immutable snapshots for preview, audit, and safe rollback — `R8.8`).
- `family_app_alias` (reserved/historical subdomain slugs for safe rename redirects — `R3.3`).
- `account.selected_app_id` (nullable FK to `family_app.id` — `MF1/MF6`).
- `device.app_id` (nullable FK to `family_app.id`, null = general Qorbaa — `SA1/MF3`).

---

## 2. Owner-Approved Decisions 1–6 & Proposed Release 1 Evaluation

The proposed Release 1 scope and all 5 proposed deferrals (automated billing/payments, customer-owned custom domains & procurement, public family websites, native Apple/Google apps, SMS OTP) are preserved cleanly within the long-term vision. Owner Decisions 1–6 (2026-12-09) resolve the previously open R1 questions:

1. **Decision 1 — Conditional Experiment Authorization (`E1`–`E4`):** Authorized automatically once `#219` acceptance conditions are satisfied and `PR #222` is merged. Isolated non-production environments and synthetic data only.
2. **Decision 2 — Approved Mandatory Push Exception Rules (`SA8`):** Mandatory default for new branded apps (admin-configurable Optional). Welcome push is diagnostic only, never a completion prerequisite. Server-side binding occurs only after authenticated account + eligibility verification (`SA1`).

| Condition (Approved Decision 2) | Required Behavior |
|---|---|
| Genuinely unsupported OS or browser | Permit an auditable technical exception. |
| Supported iPhone not yet installed on Home Screen | Guide installation; this alone is **not** a technical exception. |
| User voluntarily denies permission on a supported device | Explain requirement + Arabic OS settings recovery; **not** automatically a technical exception. |
| Genuine technical or provider failure after bounded retries | Permit an auditable exception + subsequent recovery opportunities. |
| Genuine accessibility or technical installation barrier | Permit a bounded exception where justified (do not accept unsupported assertion as automatic proof). |
| Existing member later withdraws OS notification permission | Preserve membership & authorized access; stop invalid delivery + offer recovery guidance. |

3. **Decision 3 — Central Notification Timing Policy (`SA5`):** Reuse Qorbaa's existing approved timing policy in R1 reconciled with `D-130` (no quiet hours) and `D-191` (no 10-min interval). One centrally controlled policy; zero family-specific overrides, zero new quiet hours/throttling. Technical queue management and provider retry controls remain operational mechanisms.
4. **Decision 4 — Simplified Family-Wide Announcements (`R7.4`):** Provisionally **included in R1**, subject to `E4`. Reuse existing notification system (no separate campaign platform/broker unless evidence proves necessity). Protect ordinary notifications via bounded concurrency and reserved capacity; if `E4` shows disproportionate cost/complexity, present evidence and recommend alternative/deferral for owner approval (never silently remove).
5. **Decision 5 — Family, Branch (`الفخذ`) & Tribe (`القبيلة`) Applications (`R1.2` / `MF5–MF6`):** Architecture supports all three. **Families** are in R1; **branches and tribes** are in R1 if `E3` confirms existing data, `#152` governance, and admin-authorization readiness (no separate governance system invented just for R1 — else phased activation). **Critical Eligibility Rule:** Distinguish **legitimate multiple paternal eligibility** (member selects one eligible primary branded app; **do NOT redirect to general Qorbaa** merely because multiple valid choices exist) from genuinely ambiguous, disputed, or unverified affiliation (which uses general Qorbaa).
6. **Decision 6 — PostgreSQL Aggregate Analytics (`R8.4` / `R13.9`):** Use existing KSA-hosted PostgreSQL infrastructure (extending `push.service.ts` `adoption()`) for R1 aggregate analytics. No additional analytics platform or external data processor without demonstrated necessity and approval.

### Remaining R1 Integration Clarifications
- **Non-Blocking `#154` Founder Onboarding (3-Step Commercial Experience):** Frame founder flow as **١. أنشئ شجرتك ← ٢. خصص تطبيقك ← ٣. ادعُ عائلتك** without making file import mandatory or blocking R1 on unfinished optional image-assistance (`TreePhoto`). Both New Founder and Existing Admin journeys converge on the exact same app configuration, preview, publication, invitation, and management services. General Qorbaa onboarding stays available without mandatory app configuration.
- **All 9 `R2.2` Branding Fields with Sensible Defaults:** Store all 9 fields in one typed config with auto-generated defaults (`R2.3`) so admins can publish without manually filling every field, then customize anytime.

---

## 3. Minimum Technical Feasibility Experiments (Design Only — Do NOT Execute Yet)

Prerequisite: **Gate `#219` acceptance & `PR #222` merge** (experiments `E1`–`E4` are conditionally authorized by Owner Decision 1 immediately upon merge). All experiments run in an isolated non-production environment using synthetic data only.

| Exp | Required Areas Covered | Minimal Isolated Setup | Measurable Pass Criteria | Measurable Fail Criteria & Decision |
|---|---|---|---|---|
| **E1** | 1. Managed subdomain vs URL-path<br>2. Android & iPhone PWA install<br>3. Manifest, SW, cache & notification isolation<br>4. Cross-origin session continuity | Non-prod `root` + `fam1.root` (Caddy wildcard TLS) serving real SPA shell, `manifest.webmanifest`, `sw.js`, and adapted `057_android_google_handoff` one-time browser ticket exchange. Automated security/Playwright suite + 1 Android + 1 iPhone. | • Side-by-side install of general Qorbaa + `fam1` with distinct icons, names, and standalone launch on both OSes.<br>• Zero bleed across `CacheStorage`, SW registration, `Notification.permission`, `PushManager`, and `setAppBadge()`.<br>• General Qorbaa survives install/update/uninstall with 0 regressions.<br>• Ticket exchange sets host-only `HttpOnly; SameSite=Lax; Secure` cookie (0 `Domain=.` cookies), rejects replay/expired/wrong-origin (`400`/`403`), ≤2 redirects. | Any unrecoverable cookie/session loss, origin bleed, scope escape, or iOS standalone failure → run targeted path-adapter comparison before Stage B finalization. |
| **E2** | 5. WhatsApp invite continuity<br>6. Device-local push + authenticated binding (`SA1`/`SA8`) | Synthetic `/i/:token` and `/f/:slug` links shared via WhatsApp on 1 Android + 1 iPhone (~10–15 scripted runs: fresh/installed, eligible/ineligible, Mandatory/Optional, denied, locked). | • `GET`/`HEAD` WhatsApp/OG preview returns static sanitized branding only (0 `invitee_display_name`, 0 token consumption).<br>• Install-first → standalone launch preserves invite context (or clean 1-tap reopen on iOS) with 0 duplicate accounts and 0 premature single-use token burn.<br>• Local `PushManager.subscribe()` survives verified sign-in without OS re-prompt; authenticated bind succeeds **only** when account + paternal eligibility pass (0 unauthorized binds).<br>• Delayed/missing diagnostic welcome never blocks onboarding completion. | OS permission re-prompt after sign-in, lost subscription across auth redirect, or any unauthorized/cross-account bind → redesign handoff/binding seam. |
| **E3** | 7. Eligibility from existing genealogy & membership | Read-only SQL + synthetic fixture suite against `kin_group`, `membership`, `person`, `relation`, `admin-scope.ts` (families, `fakhdh`, `tribe`, archived/merged, legitimate multiple paternal choices vs ambiguous/disputed, cycles, men & women, spouses, corrections). | • 100% deterministic paternal eligibility; **legitimate multiple paternal eligibility allows member selection** (not forced to general Qorbaa), while genuinely ambiguous/disputed/unverified/archived cases fall back to general Qorbaa.<br>• Verified whether `fakhdh`/`tribe` rows & `#152` admin scopes are ready for R1 or require phased activation. | Unresolvable branch/tribe admin-auth gaps → keep architectural support and recommend phased activation for `fakhdh`/`tribe` while launching `family` in R1. |
| **E4** | 8. Notification routing, performance & protection of ordinary notifications | Disposable Postgres + deterministic mocked sender (`50/200/500 ms` + `410`/`429`/timeout + mid-batch crash) comparing serial vs bounded concurrency (`4`, `8`, `12`) with reserved ordinary lane under 10,000-send burst + 2 ordinary events/sec. | • Selected branded app preferred; general fallback only on absent branded binding or terminal `410` (never ambiguous timeout); revoked/logged-out endpoints get 0 sends.<br>• At 200 ms: ordinary queue-age **p95 ≤ 60 s** during 10k burst; burst drains in **≤ 10 min**; 0 DB pool starvation; crash recovery leaves 0 stuck rows.<br>• Report separately: internal queue perf, simulated provider behavior, actual provider acceptance, and actual device delivery. | Ordinary `p95 > 60 s` or DB pool starvation → tighten announcement fill rate / increase reserved ordinary budget before raising concurrency; if disproportionate complexity, present evidence for owner R7.4 decision. |

---

## 4. Physical-Device Verification Plan (Minimizing Owner Involvement)

To respect owner time and minimize agent credit burn:
1. **90% Automated First (Zero Owner Time):** Agents run `E3`, `E4`, and all automated API/security/negative/Playwright tests for `E1` and `E2` before requesting any device check.
2. **Coordinated Owner Device Session (~15 min target, not a cap that compromises completeness):** Only checks impossible to emulate (iOS Safari Add-to-Home-Screen, iOS Web Push delivery, real WhatsApp in-app browser handoff on iPhone + Android) are bundled into one pre-scripted session (with preconfigured synthetic accounts, ready-to-use invite links, expected results, and a concise Pass/Fail checklist). If additional device verification is genuinely required, explain why and minimize extra effort.

---

## 5. Progress Checkpoint

- [x] Reconciled `PR #221` against `#218 v1.3` (`SA1–SA9` / `D-253`–`D-261`) and Owner Decisions 1–6 (2026-12-09).
- [x] Evaluated proposed Release 1 scope + `#154` 3-step founder onboarding integration.
- [x] Defined minimum feasibility experiments (`E1`–`E4`) with measurable pass/fail criteria and minimal-owner physical-device plan.
- [x] Prepared gated draft handover for Claude (`CLAUDE-UX-HANDOVER.md`).
- [ ] **GATE 1 (Active Blocker — Verified `OPEN`):** `#219` acceptance & `PR #222` merge.
- [ ] **Phase 2 (Conditionally Authorized via Decision 1 — Starts Immediately After Gate 1):** Execute `E1`–`E4` in isolated non-production environments with synthetic data.
- [ ] **Phase 3 & 4 (Pending Phase 2 Evidence):** Finalize architecture, data model, and R1 scope → independent review → owner approval → finalize `CLAUDE-UX-HANDOVER.md` for Claude UX/prototyping.
