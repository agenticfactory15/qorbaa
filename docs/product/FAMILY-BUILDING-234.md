# Family Building, Acquisition, Verification, Relative Addition & Imports (#234)

**Status:** Canonical Requirements Reconciliation, Requirements Testing & Impact Analysis — **6 Open Requirement Gaps Pending Owner Decision (Do Not Auto-Decide)**  
**Date:** 2026-12-09 · **Baseline:** `main` at `f847960f` (`D-262` preserved)  
**Authority:** Owner-approved `#234` (27 decisions: `A01–A11`, `B01–B02`, `C01–C04`, `D01–D10` → `D-263`–`D-266` in `DECISIONS.md`).  
**Cross-References:** `#154` (onboarding), `#164`/`#165` (`docs/ux/add-relative-service`), `#152` (governance), `#218`/`#219`/`#220` (`D-262` family-branded apps).

---

## 1. Reconciliation with Existing Decisions & Requirements

**Architecture Impact Check (`D-262`):** Zero material conflict with `D-262`. Keeping non-lineage relatives in their own personal/paternal `component_id` connected via `limited_family_link` (`A01`, `B01`) strengthens `D-262` and `MF6` without modifying managed subdomains, `sso_handoff_ticket`, `family_app*`, `SA1`, or `E4`.

| `#234` Group | New Global ID | Existing Decisions / FRs Amended or Clarified | Reconciliation Summary |
|---|---|---|---|
| **A01–A11** (Join, Verify, Permissions) | **D-263** | `D-046`, `D-047`, `D-050`, `D-052`, `D-153`, `D-171–D-174`; `FR-002`, `FR-004`, `FR-006`, `FR-008`, `FR-019`, `FR-076`, `FR-094`, `FR-116–135` | Non-lineage relatives get cross-family `D-047` access (≤4th degree blood + approved in-law/milk + privacy/blocks) on the **server across all resources**, never lineage membership, full tree, fund, admin, or inviting family's branded app. Shared verification rule (`A04`) replaces father-only assumption (`checkNames`). Pending lineage confirmation uses 3-relative fan-out (`A07–A09`), subject to `GAP-R1`/`GAP-R2`. |
| **B01–B02** (Personal Tree & Acquisition) | **D-264** | `FR-006`, `FR-019`, `#154`, `#218`/`D-262` | Unaffiliated users start with an automatic small personal scope (no formal family or admin role). Contextual, dismissible dual CTAs («أنشئ شجرة عائلتك في قربى» / «أنشئ تطبيقًا مستقلًا باسم عائلتك») alongside «تصفح أقاربي الآن» without weakening privacy or adding marketing spam. |
| **C01–C04** (Relative Addition) | **D-265** | `D-169`, `D-171`, `FR-013`, `#164`, `#165`, `#152` | Reuses `#164`/`#165` 9-relation design (`TreeActions.tsx`, `RelativeFamilyMatch.tsx`, `MilkMotherChoice.tsx`). Adds direct empty-slot entry, 1-screen simple flow, bulk children/siblings (`C03`, subject to `GAP-R4`), and deterministic rule-based completion prompts (`C04`, no paid AI, no hidden-record leaks; voice deferred). |
| **D01–D10** (GEDCOM & Excel) | **D-266** | `D-077`, `D-079`, `D-193`, `FR-093`, `#154`, `#224` | Single existing engine (`imports.service.ts`). 3-step fast path + expandable advanced options; safe defaults; deferred ambiguous items with cascade impact preview; `A01` classification for non-lineage relatives; server-side draft resume (`GAP-R6`); paginated/searchable preview removing 500/50 silent caps (`D07`); atomic server-revalidated commit (`D08`); truthful counts + primary family-invite CTA + family-app opportunity (`D09–D10`). |

---

## 2. Static Requirements Testing (Decision Tables, State Transitions & Security)

### 2.1 Invitation & Join Decision Table (`A01–A04`, `A07–A11`, `B01`)
| Invite / Entry | Existing Record Found? | Verified Answer Available (`A04`)? | Lineage Status | Outcome (Preserving 1 Account & 1 Person) |
|---|---|---|---|---|
| Personal `/i/:token` (Lineage member) | Yes (target record) | Yes (father/mother/sibling/spouse/etc.) | Active paternal lineage in Family F | Verify → attach single account → route to Family F app (if eligible) or general Qorbaa. |
| Personal `/i/:token` (Non-lineage relative) | Yes (limited link) | Yes (confirmed relation, never leaked/pre-entered) | None or Family F ≠ Inviting M | Verify → general Qorbaa (or own Family F app); **only** `D-047` cross-family access to M; personal scope (`B01`). |
| Personal `/i/:token` (Missing answer) | Yes | **No valid stored answer** | Any | **Never dead-end (`A04`):** route to qualified relative confirmation (`A07–A08`); zero private access until confirmed. |
| Family `/f/:slug` or Search | Yes (exact match) | Yes (non-entered confirmed relative) | Lineage in M | Verify → attach single account → route to M app or general Qorbaa. |
| Family `/f/:slug` or Search | **No**, but full paternal chain matches father/grandfather | Yes (unentered known relative) | Pending new lineage link | Join **general Qorbaa** (`B01` personal scope allowed per `A10`); show **«علاقتك بالعائلة تحت التأكيد»**; send confirmation to up to 3 eligible relatives (`A07–A08`). Zero M permissions/app eligibility until confirmed. |
| Family `/f/:slug` or Search | No match / ambiguous | N/A | Unknown | Do **not** reject or create duplicate (`A11`); guide to search own family or start personal tree/family in general Qorbaa. |

### 2.2 Lineage Confirmation State Machine (`A07–A10`)
`unclaimed` → `pending_confirm` (sent to ≤3 eligible relatives; user may add own spouse/children in personal scope per `A10`, zero family permissions) →
- **First valid positive confirmation** (when no active objection) → `confirmed` (atomic lock closes remaining pending requests; links lineage without duplicating/auto-merging personal records; recalculates dynamic permissions `A06` & branded app eligibility `MF6`).
- **«لا أعرفه»** → stays `pending_confirm` (non-blocking; may escalate to next eligible wave without spam — see `GAP-R2`).
- **«المعلومات غير صحيحة»** → `disputed` (halts linking until resolved via governance; **account & personal scope preserved** per `A09`).
- **Expiry / no response** → `expired_unlinked` (account preserved; user may retry or request moderator review — see `GAP-R2`).

### 2.3 Security & Governance Risk Audit
- **Name-guessing & existence disclosure (`A03`/`A04`):** Public `/f/:slug` verification must never reveal which relations exist before identity proof, must keep strict attempt caps (3 attempts + rate limits), and must not expose protected female names to unverified strangers (`GAP-R3`).
- **Cross-family privilege escalation (`A01`/`A06`):** Enforced strictly on the server across **all 25+ API services** — never rely on UI hiding or `component_id` sharing.
- **Unqualified confirmer & response race (`A07`–`A09`):** Server re-verifies confirmer eligibility (`D-047` + verified account + not blocked) inside a `FOR UPDATE` transaction so concurrent confirms/disputes are serialized cleanly (`GAP-R1`, `GAP-R2`).
- **Import integrity (`D06`–`D08`):** Drafts stored server-side only (zero private data in `localStorage`/`IndexedDB`); commit re-validates plan hash, permissions, and `#152` governance atomically so stale previews cannot corrupt live data.

---

## 3. Surfaced Gaps — Separated by Category (No Unapproved Auto-Decisions)

### A. Material Requirement Gaps Requiring Owner Decision
| ID | Priority | Scenario & Impact | Reference | Options & Recommendation |
|---|---|---|---|---|
| **GAP-R1** | **P0** (Before dev; affects UX wait copy) | `A07`/`A08` states **1 positive confirmation** (from 3 sent) suffices for new lineage confirmation, while `#152` `balanced` mode uses `TWO_RELATIVES` and `conservative` uses `MODERATOR_APPROVAL` (`001` defaults `required_yes = 2`). | `A07`, `A08`, `#152`, `D-050` | **Opt A (Rec):** `A07` 1-of-3 applies in `flexible` families; `balanced` uses 2-of-3 and `conservative` routes to moderator per `#152`. **Opt B:** `A07` 1-of-3 overrides `#152` for joining confirmations globally (explicit `#152` amendment). |
| **GAP-R2** | **P0** (Before dev; affects UX states) | Concurrency, expiry & re-send rules for 3-relative confirmation: late «المعلومات غير صحيحة» after 1st confirm; all 3 unresponsive/«لا أعرفه»; wave cap & TTL. | `A08`, `A09`, `D-050` | **Opt A (Rec):** Atomic first confirm closes pending invites; late objection opens standard post-join dispute (pauses branded app eligibility, keeps account); 7-day TTL/wave, max 2 waves (6 relatives) then moderator fallback. **Opt B:** Hold confirmation for 24h objection window (adds friction). |
| **GAP-R3** | **P1** (Before UX lock) | `A04` allows mother/sister/wife names in verification questions; asking an unverified `/f/:slug` stranger for a protected female name risks privacy/existence leakage. | `A04`, `D-060`, `D-101`, `FR-006` | **Opt A (Rec):** Restrict female-name verification questions to personal `/i/:token` (inviter-known) or male-mahram contexts; on public `/f/:slug`, if only protected female names exist, route to 1-of-3 relative confirmation. **Opt B:** Allow any confirmed relation on `/f/:slug` with generic prompt. |
| **GAP-R4** | **P1** (Before UX lock) | `C03` bulk add (e.g., 5 children): 3 clean, 1 ambiguous match, 1 requires `#152` review. Should clean records save immediately or block the whole batch? | `C03`, `#152`, `#164` | **Opt A (Rec):** Split-outcome save after explicit preview (clean rows save immediately, review rows queue `gov_request`, ambiguous rows stay selectable — each row atomic). **Opt B:** All-or-nothing batch (higher frustration). |
| **GAP-R5** | **P1** (Before dev rollout) | `A06` dynamic enforcement of `A01` on **existing** non-lineage relatives currently sharing `component_id` will reduce their visibility from full family component to `D-047` (≤4th degree + no fund/admin). | `A01`, `A06`, `D-047` | **Opt A (Rec):** Apply uniformly to existing & new non-lineage relatives via reversible migration preserving all relations/accounts, with a calm Arabic explanation + «أنشئ شجرة عائلتك». **Opt B:** New additions only (breaks `A06` parity). |
| **GAP-R6** | **P2** (Before dev) | `D06` server-side import draft & deferred-item retention TTL (privacy minimization under `D-041`). | `D06`, `D-041` | **Opt A (Rec):** 14-day auto-purge TTL for uncommitted raw files/drafts + manual delete button; committed `import_batch` audit summary retained. **Opt B:** 30-day TTL. |

### B. Existing Code Bugs (Tracked for Dev — Not Requirement Gaps)
1. `services/api/src/invites/invites.service.ts` (L135–166): `checkNames()` returns `[]` for male records without a linked father or `ancestor_names[1]`, causing unavoidable 3-attempt lockout (`A04`).
2. `services/api/src/kinship/graph.ts` + **25 resource services** (`feed`, `ihsan`, `direct-help`, `treasurer`, `gatherings`, `games`, `messages`, `city`, `history`, `pages`, `timeline`, `tree`, `policy`, `catalog`, `changes`, `moderation`, `admin-scope`, `invite-send`): Rely on `component_id` without enforcing `limited_family_link` / `membership` separation for non-lineage relatives (`A01`/`A06`).
3. `services/api/src/imports/imports.service.ts` (L301/336/341/513/521): Hard `.slice(0, 500)` / `2000` / `3000` caps hide records without pagination/search (`D07`).
4. `services/api/src/persons/persons.ts` (L117): `lineageGroup()` uses `LIMIT 1` without `status = 'active'` or `merged_into is null`.

### C. Test Gaps (Tracked for Dev/QA)
Missing automated suites for: cross-resource `A01` negative authorization across all 25 API services; 3-relative confirmation race/dispute/expiry (`A08`–`A09`); `C03` bulk partial-save & `#152` review; `D04`/`D07`/`D08` deferred cascade, pagination, and stale-plan rejection.

---

## 4. Selective Codebase Impact & Reuse Matrix (`f847960f`)

| Domain & Verified Files | Action | Specific Impact (All Affected Resources — Not Tree Only) |
|---|---|---|
| **Kinship, Graph & Permissions** (`kinship/graph.ts`, `kinship.service.ts`, `persons/limited-relatives.ts`, `policy/policy.service.ts`, + 25 resource services: `feed`, `ihsan/*`, `gatherings`, `games`, `messages`, `relatives/*`, `timeline`, `tree`, `catalog`, `moderation`, `admin-scope`) | **Modify** | Keep non-lineage relatives in their own personal/paternal `component_id` linked via `limited_family_link = true` (`A01`/`B01`). Audit all 25 `component_id` queries so fund, feed, gatherings, admin, and full tree enforce lineage/scope while `limited-relatives` + `D-047` serve authorized close-relative data dynamically (`A06`). |
| **Verification, Invites & Join** (`invites/invites.service.ts`, `join/join.service.ts`, `changes/changes.service.ts`, `persons/cross-family-join.ts`) | **Modify** | Replace father-only `checkNames()` with shared `A04` verifier; implement `A03` unmatched-record-with-paternal-chain flow («علاقتك بالعائلة تحت التأكيد»); implement `A07`–`A10` 3-relative confirmation & dispute states. Reuse `announceJoin`/`D-171` anti-duplication. |
| **Personal Scope & Onboarding** (`apps/web/src/join/JoinFlow.tsx`, `invite/InviteFlow.tsx`, `governance/FamilySetup.tsx`, `#154`) | **Reuse + Extend** | Reuse `#154` search/create/import/invite flows; add `B01` automatic personal tree shell and `B02`/`D10` contextual dual CTAs without forcing formal family creation. |
| **Relative Addition (`#164`/`#165`)** (`apps/web/src/tree/TreeActions.tsx`, `RelativeFamilyMatch.tsx`, `MilkMotherChoice.tsx`, `services/api/src/persons/relatives.service.ts`, `relative-match.ts`) | **Reuse + Extend** | Reuse all 9 relation flows & preserved `docs/ux/add-relative-service` design. Add direct empty-slot entry (`C01`), 1-screen simple mode (`C02`), bulk children/siblings (`C03`), and deterministic completion hints (`C04`). |
| **GEDCOM & Excel Imports** (`services/api/src/imports/imports.service.ts`, `choices.ts`, `duplicates.ts`, `write.ts`, `apps/web/src/imports/ImportScreen.tsx`) | **Reuse + Modify** | Keep single engine. Add 3-step default fast path (`D01–D03`), deferred-item cascade preview (`D04`), `A01` non-lineage classification (`D05`), server-side draft table (`D06`), paginated/searchable preview removing 500/50 caps (`D07`), and plan-hash staleness guard on commit (`D08`). |

---

## 5. Traceable Acceptance Criteria (`FB-AC01`–`FB-AC16`)

- **FB-AC01 (`A01`/`A06`):** Non-lineage relative (child of daughter, spouse, maternal half-sibling, in-law, milk) receives `D-047` close-relative visibility only; server denies family fund, admin, decisions, full tree, and inviting family's branded app across all 25 API services (for both new and existing users).
- **FB-AC02 (`A01`/`A05`/`B01`):** Unaffiliated relative starts in personal scope (no formal family/admin role), can add/invite own relatives within personal scope, and keeps all verified relations intact when later creating/joining their paternal family.
- **FB-AC03 (`A03`/`A11`):** Personal/family invite never grants membership by itself; verified user routes to eligible paternal app or general Qorbaa with single account/person; unmatched user is guided to search/create own family without rejection or duplicate record.
- **FB-AC04 (`A04`):** Verification never asks an unanswerable question, never asks pre-entered/invite-disclosed data, respects privacy & 3-attempt limits, and falls back to qualified relative confirmation when no valid stored answer exists.
- **FB-AC05 (`A03`/`A07`–`A10`):** Unrecorded person matching paternal chain enters general Qorbaa («علاقتك بالعائلة تحت التأكيد»), sends confirmation to ≤3 eligible relatives, first valid positive confirm resolves & closes others atomically, «لا أعرفه» does not block, «المعلومات غير صحيحة» opens dispute without deleting account, and personal-scope additions survive confirmation without duplication.
- **FB-AC06 (`B02`/`D10`):** Welcome screen shows actual authorized relative count, contextual dismissible dual CTAs («أنشئ شجرة عائلتك» / «أنشئ تطبيقًا مستقلًا») + «تصفح أقاربي الآن», disappearing once achieved, zero marketing spam.
- **FB-AC07 (`C01`/`C02`):** Direct empty-slot addition + general 9-relation «أضف قريبًا» reusing `#164`/`#165`; 1-screen simple path, no unverified parenthood/sibling assumptions, inputs preserved on back, preview never writes, deceased/ineligible cannot be invited.
- **FB-AC08 (`C03`/`C04`):** Bulk children/siblings addition applies matching, permissions & `#152` governance per row with clear preview; rule-based completion suggestions leak zero hidden records and use no paid AI.
- **FB-AC09 (`D01`–`D05`):** Single import engine 3-step fast path + advanced drawer; explicit «هذا أنا» confirmation; safe defaults; deferred ambiguous items show cascade impact and remain resumable; non-lineage relatives classified per `A01` without auto-creating formal families.
- **FB-AC10 (`D06`–`D09`):** Server-side draft save/resume (zero private browser storage); paginated/searchable review with no hidden 500/50 caps; stale/changed plan blocked before atomic commit; truthful success counts + primary family-invite CTA (no auto-send, no misleading pending-as-member copy).
