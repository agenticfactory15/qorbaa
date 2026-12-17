# Claude UX Handover Addendum — Family Building & Acquisition (#234 · D-263–D-266)

**Status:** **FINALIZED & APPROVED BY OWNER (2026-12-09)** — All 27 Decisions (`A01–D10`) and 6 Gap Decisions (`GAP-R1`–`GAP-R6`) Resolved; **Ready for Immediate Integration into In-Progress R1 Interactive Prototype**  
**Date:** 2026-12-09 · **Base Handover:** [`CLAUDE-UX-HANDOVER.md`](./CLAUDE-UX-HANDOVER.md) (`D-262` unchanged)  
**Canonical Reference:** [`docs/product/FAMILY-BUILDING-234.md`](../../product/FAMILY-BUILDING-234.md) · `#234` · `#154` · `#164`/`#165` (`docs/ux/add-relative-service`)

> **Integration Rule:** Extend your **existing R1 interactive Arabic RTL mobile-first prototype** — do **not** restart from scratch or alter approved `D-262` family-app flows. Use synthetic data only; no production backend coding.

---

## 1. Finalized Journeys & UX States to Integrate (Zero Open Product Decisions)

### 1.1 Personal Tree & Dual Contextual Acquisition (`B01–B02`, `D10`)
- **Welcome after verification:** Display actual authorized relative count + 3 clear choices: **«أنشئ شجرة عائلتك في قربى»**, **«أنشئ تطبيقًا مستقلًا باسم عائلتك»** (flows into `#154` 3-step founder journey: ١. أنشئ شجرتك ← ٢. خصص تطبيقك ← ٣. ادعُ عائلتك), and **«تصفح أقاربي الآن»**.
- **Personal tree shell (`B01`):** Unaffiliated users start automatically in a small personal scope with direct empty-slot add buttons; **never** display mother's/spouse's family tree as their own formal family; contextual, dismissible motivation cards disappear once goal is met (no repeated popups or marketing notifications).
- **Existing non-lineage user transition notice (`GAP-R5`):** Calm in-app explanation of preserved close-relative scope (`D-047`) + contextual CTA to create their own family tree or independent app.

### 1.2 Non-Lineage Relatives & Shared Verification (`A01–A05`, `A11`, `GAP-R3`)
- **`/f/:slug` Existing Non-Lineage Relative (Amended `D-169`):** If a non-lineage relative already recorded in the family tree (daughter's child, spouse, etc.) opens `/f/:slug`, **match and verify them directly — do NOT treat them as missing or require a new personal invite**. Bind to their single account/person, route to general Qorbaa (or own eligible paternal app), preserve authorized relations, grant **zero** inviting-family lineage membership/fund/admin/app eligibility, and show the family/app creation CTA.
- **Shared Verification Screen (`A04` + `GAP-R3`):**
  - Accepts **both men's and women's names** on both `/i/:token` and `/f/:slug` via free-text input (never display the name, partial hint, or revealing options; never ask unanswerable or pre-entered/invite-disclosed data; never expose sensitive/unauthorized relations).
  - Preserve exact per-path attempt limits: **Personal `/i/:token`:** 10 attempts (`D-303`, was 3); **Family `/f/:slug` & search (`D-153`):** up to 3 different relation questions × 2 attempts each.
  - When no safe stored question exists, transition smoothly to qualified relative confirmation.
- **Unmatched / Ambiguous Visitor (`A11`):** Welcoming recovery screen to search or start their own family in general Qorbaa (never a dead-end rejection or duplicate record).

### 1.3 New Lineage Claim & 2-Wave Confirmation Lifecycle (`A03`, `A07–A10`, `GAP-R1`, `GAP-R2`)
- **Applicant view (`pending_confirm`):** Enters **general Qorbaa** immediately with banner **«علاقتك بالعائلة تحت التأكيد»**, zero family permissions/app eligibility, and full ability to add/invite own spouse & children in personal scope (`A10`).
- **Governance-aligned thresholds (`GAP-R1`):** Flexible (`مرنة`) = **1 of 3**; Balanced (`متوازنة`) = **2 of 3**; Conservative (`محافظة`) = **authorized moderator**; Custom (`مخصصة`) = family rule. *(Distinct from verified members' direct relative addition in Flexible mode, which remains immediate per `#152`.)*
- **Confirmer card (`GAP-R2`):** Sent to ≤3 closest eligible relatives (7-day TTL, max 2 waves, then moderator assistance within `#152` authority). Three actions: **«نعم، أؤكد»** (immediate atomic resolution upon meeting threshold, closing remaining requests), **«لا أعرفه»** (non-blocking), and **«المعلومات غير صحيحة»** (pre-confirm halts linking; post-confirm opens standard `#152` dispute without auto-revoking membership/app eligibility). Account & personal scope preserved in all states.

### 1.4 Facilitated Individual & Bulk Relative Addition (`C01–C04`, `GAP-R4` — Reuse `#164`/`#165`)
- Reuse `docs/ux/add-relative-service` + `TreeActions.tsx`, `RelativeFamilyMatch.tsx`, `MilkMotherChoice.tsx`, `InviteButton`.
- Direct empty-slot entry (`C01`) + general 9-relation entry; 1-screen simple flow (`C02`, inputs preserved on back, preview never writes, never invite deceased/ineligible).
- **Bulk children/siblings (`C03` + `GAP-R4`):** Add/remove rows + explicit preview with **split-outcome save**: independent clean rows save immediately, approval rows queue `gov_request`, ambiguous rows stay for review/deferral, dependent rows on unapproved prerequisites are withheld; show truthful per-row results.
- Deterministic missing-relation hints (`C04`, no paid AI, zero hidden-record leaks; voice excluded).

### 1.5 Simplified 3-Step GEDCOM & Excel Import (`D01–D10`, `GAP-R6` — Reuse `#154` & `ImportScreen.tsx`)
- 3-step fast path (**1. رفع وفحص ← 2. تحديد موقعك «هذا أنا» ← 3. مراجعة واعتماد**) + collapsed "خيارات متقدمة" (root/encoding only when needed).
- Safe defaults + deferred ambiguous items with descendant cascade impact preview + `A01` non-lineage classification (zero auto-created formal families).
- **Server-side drafts (`D06` + `GAP-R6`):** Show «مسودة محفوظة على الخادم (تُحفظ لمدة 14 يومًا)» with «متابعة» and «حذف المسودة» (zero private browser storage; committed deferred items & rollback records remain intact after raw-file purge).
- Full search, filter & pagination across **all** rows (no hidden 500/50 caps `D07`); stale-plan reload guard (`D08`); truthful success counts + **primary CTA «شارك دعوة العائلة»** + secondary «عرض الشجرة» + family-app creation card (`D09–D10`).
