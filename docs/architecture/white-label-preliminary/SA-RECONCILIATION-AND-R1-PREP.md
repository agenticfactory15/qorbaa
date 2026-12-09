# Independent Family Applications — SA1–SA9 Reconciliation, R1 Scope Evaluation & Feasibility Plan

**Status:** Pre-Gate Preparation (Documentation Only) · **Date:** 2026-12-09  
**Baseline:** `main` at `0398c8f7` · **Inputs:** `#218 v1.3` (`SA1–SA9`), `#219` / `PR #222` (`c1c5f7f`), `#220` / `PR #221` (`79b32b9`), `#154`, `#152`  
**Active Gates:** `#219` baseline acceptance is **PENDING**; separate experiment authorization is **PENDING**. No experiments executed, no UX prototype created, no final architecture/R1 approved, no production code written.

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

### Target Cohesive Data Model (Minimal Delta on `main`)
No separate database, deploy, SSO stack, or push broker. All new state fits in **one cohesive schema domain** plus **two narrow columns** on existing tables:
- `family_app` (`id` immutable UUID, `kin_group_id` FK, `subdomain_label` immutable/reserved, `status`: `draft|published|suspended|retired`, `co_branded` bool, `mandatory_push` bool default `true`, typed branding JSONB for all 9 `R2.2` fields, `hidden_modules` text[], `entitlement_plan`, `entitlement_expires_at`, `published_revision_id`, audit timestamps).
- `family_app_revision` (immutable snapshots for preview, audit, and safe rollback — `R8.8`).
- `family_app_alias` (reserved/historical subdomain slugs for safe rename redirects — `R3.3`).
- `account.selected_app_id` (nullable FK to `family_app.id` — `MF1/MF6`).
- `device.app_id` (nullable FK to `family_app.id`, null = general Qorbaa — `SA1/MF3`).

---

## 2. Evaluation of Proposed Release 1 Scope & Necessary Adjustments

The proposed Release 1 scope is well-bounded and aligned with `SA1–SA9`. All 5 proposed deferrals (automated billing/payments, custom domains & procurement, public family websites, native Apple/Google apps, SMS OTP) are cleanly decoupled and preserved in the long-term architecture.

Only **five genuinely necessary adjustments/clarifications** are recommended before locking R1:

1. **Branch (`fakhdh`) & Tribe (`tribe`) Admin-Scope Parity (R1.2 / MF5–MF6):**
   - *Code evidence (`0398c8f7`):* `kin_group.kind` supports `'tribe' | 'fakhdh' | 'family'`, but `services/api/src/persons/admin-scope.ts` (`requireAdminFamily`) and `services/api/src/join/family.ts` currently restrict operations to `kind = 'family'`.
   - *Adjustment:* Keep `family_app.kin_group_id` polymorphic in schema, and run `E3` first. If `fakhdh`/`tribe` admin roles are not yet populated/governed under `#152`, either (a) include bounded `fakhdh`/`tribe` admin authorization in R1, or (b) activate `family` first in R1 and enable `fakhdh`/`tribe` immediately once their `#152` admin scope is verified.
2. **Non-Blocking Integration with `#154` Founder Onboarding (3-Step Commercial Experience):**
   - *Evidence:* `#154` is `OPEN` and splits into Priority 1 (`JoinFlow`, `ImportScreen`, post-import invite CTA) and Priority 2 (`FamilySetup` governance wizard, `TreePhoto` async admin workflow).
   - *Adjustment:* Do **not** make R1 depend on `#154` Priority 2 (`TreePhoto`), and never make file import mandatory where manual creation or deferred import is permitted. Frame the founder commercial flow as three simple steps (**١. أنشئ شجرتك ← ٢. خصص تطبيقك ← ٣. ادعُ عائلتك**) by attaching the optional family-app setup card after tree review / import success and in Family Settings (`FamilySetup`). Both New Founder and Existing Family Admin journeys **converge on the exact same** app configuration, preview, publication, and management services. General Qorbaa onboarding remains available without mandatory family-app setup.
3. **All 9 `R2.2` Branding Fields in One Typed Config:**
   - *Adjustment:* Proposed R1 names "name, logo, colors and installation identity" plus branded invitations/QR. Storing all 9 `R2.2` fields (including auto-generated icon fallback `R2.3`, slogan, default cover, sign-in/install copy) with sensible defaults in the same single `family_app` config avoids schema churn later at near-zero extra cost.
4. **R7.4 Family-Wide Announcements vs. Worker Concurrency:**
   - *Code evidence:* `push.service.ts` (`drainLocked`) sends sequentially under one advisory lock.
   - *Adjustment:* If R1 includes family-wide announcements (`R7.4`), bounded concurrency + a reserved ordinary-notification lane in `push.service.ts` (validated by `E4`) is **mandatory in R1**. If `R7.4` announcements are deferred out of R1, only `device.app_id` routing/fallback + revocation cleanup is needed in R1.
5. **KSA-Resident Aggregate Analytics (`R8.4` / `R13.9`):**
   - *Adjustment:* Serve R1 admin aggregate analytics directly from Postgres (extending `push.service.ts` `adoption()`), avoiding PostHog's EU default endpoint until a separate `D-041` processor review is completed.

### Proposed 4-Case Technical Exception Matrix for SA8 (Owner Sign-Off Required)
| Device / User State in Mandatory Mode | Exception Allowed? | Required Behavior |
|---|---|---|
| Genuinely unsupported OS/browser (e.g., iOS <16.4, no `PushManager`) | **Yes (audited)** | Complete onboarding; record `exception_reason = 'unsupported'`. |
| Supported iPhone in Safari browser tab (not yet added to Home Screen) | **No** | Guide Add-to-Home-Screen first; allow exception only if user confirms technical/accessibility barrier. |
| Supported device where user clicks **Deny** on OS prompt | **No** | Explain requirement + Arabic OS settings recovery + retry. Preserve independently authorized general Qorbaa access. |
| Push provider / network failure after bounded retry (e.g., 2 retries) | **Yes (audited)** | Complete onboarding with `exception_reason = 'provider_error'`; gently prompt binding on next launch. |

---

## 3. Minimum Technical Feasibility Experiments (Design Only — Do NOT Execute Yet)

Prerequisite: **Gate `#219` acceptance + separate owner experiment authorization**. All experiments run in an isolated non-production environment using synthetic data only.

| Exp | Required Areas Covered | Minimal Isolated Setup | Measurable Pass Criteria | Measurable Fail Criteria & Decision |
|---|---|---|---|---|
| **E1** | 1. Managed subdomain vs URL-path<br>2. Android & iPhone PWA install<br>3. Manifest, SW, cache & notification isolation<br>4. Cross-origin session continuity | Non-prod `root` + `fam1.root` (Caddy wildcard TLS) serving real SPA shell, `manifest.webmanifest`, `sw.js`, and adapted `057_android_google_handoff` one-time browser ticket exchange. Automated security/Playwright suite + 1 Android + 1 iPhone. | • Side-by-side install of general Qorbaa + `fam1` with distinct icons, names, and standalone launch on both OSes.<br>• Zero bleed across `CacheStorage`, SW registration, `Notification.permission`, `PushManager`, and `setAppBadge()`.<br>• General Qorbaa survives install/update/uninstall with 0 regressions.<br>• Ticket exchange sets host-only `HttpOnly; SameSite=Lax; Secure` cookie (0 `Domain=.` cookies), rejects replay/expired/wrong-origin (`400`/`403`), ≤2 redirects. | Any unrecoverable cookie/session loss, origin bleed, scope escape, or iOS standalone failure → run targeted path-adapter comparison before Stage B finalization. |
| **E2** | 5. WhatsApp invite continuity<br>6. Device-local push + authenticated binding (`SA1`/`SA8`) | Synthetic `/i/:token` and `/f/:slug` links shared via WhatsApp on 1 Android + 1 iPhone (~10–15 scripted runs: fresh/installed, eligible/ineligible, Mandatory/Optional, denied, locked). | • `GET`/`HEAD` WhatsApp/OG preview returns static sanitized branding only (0 `invitee_display_name`, 0 token consumption).<br>• Install-first → standalone launch preserves invite context (or clean 1-tap reopen on iOS) with 0 duplicate accounts and 0 premature single-use token burn.<br>• Local `PushManager.subscribe()` survives verified sign-in without OS re-prompt; authenticated bind succeeds **only** when account + paternal eligibility pass (0 unauthorized binds).<br>• Delayed/missing diagnostic welcome never blocks onboarding completion. | OS permission re-prompt after sign-in, lost subscription across auth redirect, or any unauthorized/cross-account bind → redesign handoff/binding seam. |
| **E3** | 7. Eligibility from existing genealogy & membership | Read-only SQL + synthetic fixture suite against `kin_group`, `membership`, `person`, `relation`, `admin-scope.ts` (families, `fakhdh`, `tribe`, archived/merged, multi-lineage, cycles, men & women, spouses, corrections). | • 100% deterministic paternal eligibility; all ambiguous/disputed/multi-lineage/archived cases fall back cleanly to general Qorbaa.<br>• Verified whether `fakhdh`/`tribe` rows & `#152` admin scopes are actionable or must be gated behind `family`-first R1. | Unresolvable branch/lineage ambiguity → lock R1 eligibility strictly to verified active `family` lineage until data governance closes `fakhdh`/`tribe`. |
| **E4** | 8. Notification routing, performance & protection of ordinary notifications | Disposable Postgres + deterministic mocked sender (`50/200/500 ms` + `410`/`429`/timeout + mid-batch crash) comparing serial vs bounded concurrency (`4`, `8`, `12`) with reserved ordinary lane under 10,000-send burst + 2 ordinary events/sec. | • Selected branded app preferred; general fallback only on absent branded binding or terminal `410` (never ambiguous timeout); revoked/logged-out endpoints get 0 sends.<br>• At 200 ms: ordinary queue-age **p95 ≤ 60 s** during 10k burst; burst drains in **≤ 10 min**; 0 DB pool starvation; crash recovery leaves 0 stuck rows. | Ordinary `p95 > 60 s` or DB pool starvation → tighten announcement fill rate / increase reserved ordinary budget before raising concurrency. |

---

## 4. Physical-Device Verification Plan (Minimizing Owner Involvement)

To respect owner time and minimize agent credit burn:
1. **90% Automated First (Zero Owner Time):** Agents run `E3`, `E4`, and all automated API/security/negative/Playwright tests for `E1` and `E2` before requesting any device check.
2. **One Single 15-Minute Owner Device Session:** Only checks impossible to emulate (iOS Safari Add-to-Home-Screen, iOS Web Push delivery, real WhatsApp in-app browser handoff on iPhone + Android) are bundled into **one pre-scripted 15-minute session**:
   - **Required devices:** 1 iPhone (iOS 16.4+) + 1 Android phone (Chrome), both with WhatsApp installed.
   - **Prepared kit:** 6 pre-generated synthetic invite links (personal/family × eligible/ineligible × Mandatory/Optional) + a 1-page Pass/Fail checklist (~12 checkboxes). No staging setup or log inspection required from the owner.

---

## 5. Progress Checkpoint

- [x] Reconciled `PR #221` (`79b32b9`) against approved `#218 v1.3` (`SA1–SA9` / `D-253`–`D-261`).
- [x] Evaluated proposed Release 1 scope + `#154` onboarding integration and identified 5 targeted adjustments.
- [x] Defined minimum feasibility experiments (`E1`–`E4`) covering all 8 required areas with measurable pass/fail criteria and a 15-minute minimal-owner device plan.
- [x] Prepared concise handover document for Claude (`CLAUDE-UX-HANDOVER.md`).
- [ ] **GATE 1 (Blocked — Owner):** Accept & merge `#219` / `PR #222` baseline.
- [ ] **GATE 2 (Blocked — Owner):** Authorize execution of non-production experiments `E1`–`E4` + confirm R1 scope adjustments & SA8 exception table.
- [ ] **Stage B (Pending Gates 1 & 2):** Execute `E1`–`E4`, record empirical evidence in `CLAUDE-UX-HANDOVER.md`, obtain independent review + owner approval of final architecture & R1 scope, then hand off to Claude for UX & prototyping.
