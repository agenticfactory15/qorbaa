# Claude UX Handover Addendum — Family Building & Acquisition (#234 · D-263–D-266)

**Status:** Ready to Merge into In-Progress R1 Interactive Prototype (6 Open Owner Decisions Flagged Below — Do NOT Invent Rules for Them)  
**Date:** 2026-12-09 · **Base Handover:** [`CLAUDE-UX-HANDOVER.md`](./CLAUDE-UX-HANDOVER.md) (`D-262` unchanged)  
**Canonical Reference:** [`docs/product/FAMILY-BUILDING-234.md`](../../product/FAMILY-BUILDING-234.md) · `#234` · `#154` · `#164`/`#165` (`docs/ux/add-relative-service`)

> **Integration Rule:** Extend your **existing R1 interactive Arabic RTL mobile-first prototype** — do **not** restart from scratch or alter approved `D-262` family-app flows. Use synthetic data only; no production backend coding.

---

## 1. What Claude Can Design & Integrate RIGHT NOW (Approved — Zero Blockers)

1. **Personal Tree & Dual Acquisition CTAs (`B01–B02`, `D10`):**
   - **Welcome after verification:** Show actual authorized relative count + 3 clear choices: **«أنشئ شجرة عائلتك في قربى»**, **«أنشئ تطبيقًا مستقلًا باسم عائلتك»** (flows into `#154` 3-step founder journey: ١. أنشئ شجرتك ← ٢. خصص تطبيقك ← ٣. ادعُ عائلتك), and **«تصفح أقاربي الآن»**.
   - **Personal tree view (`B01`):** Small personal scope with direct empty-slot add buttons; never label mother's/spouse's family tree as the user's own formal family; contextual, dismissible motivation cards that disappear once goal is met (no repeated popups or marketing pushes).
2. **Non-Lineage Relative Experience (`A01–A05`, `A11`):**
   - Clear badge/boundary showing authorized close relatives (`D-047`) without exposing inviting family's fund, admin console, full tree, or branded app.
   - Unmatched visitor (`A11`) gets a welcoming screen to search/create their own family in general Qorbaa (never a dead-end rejection).
   - Verification screen (`A04`) adapts dynamically to the available confirmed relation question (not hardcoded to father's name only) and gracefully shows "طلب تأكيد من قريب" when no stored question is available.
3. **Pending Lineage Confirmation State (`A03`, `A07–A10`):**
   - Banner **«علاقتك بالعائلة تحت التأكيد»** inside general Qorbaa while allowing the user to add/invite their own spouse & children in personal scope (`A10`).
   - Confirmer card for up to 3 eligible relatives with 3 explicit actions: **«نعم، أؤكد»**, **«لا أعرفه»** (non-blocking), and **«المعلومات غير صحيحة»** (dispute, preserves account).
4. **Facilitated Relative Addition (`C01–C04` — Reuse `#164`/`#165` Assets):**
   - Reuse `docs/ux/add-relative-service` + `TreeActions.tsx`, `RelativeFamilyMatch.tsx`, `MilkMotherChoice.tsx`, `InviteButton`.
   - Direct add from empty tree slots (`C01`) + general 9-relation entry; 1-screen simple flow (`C02`, preserving inputs on back, explicit preview-before-save, never invite deceased); bulk children/siblings table (`C03`, add/remove rows + preview); gentle rule-based missing-relation prompts (`C04`, no voice UI).
5. **Simplified 3-Step GEDCOM & Excel Import (`D01–D10` — Reuse `#154` & `ImportScreen.tsx`):**
   - 3-step fast path (**1. رفع وفحص ← 2. تحديد موقعك «هذا أنا» ← 3. مراجعة واعتماد**) with collapsed "خيارات متقدمة" (root/encoding only when needed).
   - Safe default summary categories (matched/kept, new connected, deferred ambiguous with cascade impact note, excluded invalid/disconnected, non-lineage per `A01`).
   - Search, filter & pagination across **all** rows (no hidden 500/50 caps `D07`); draft save/resume banner (`D06`); truthful success screen with exact counts + **primary CTA: «شارك دعوة العائلة»** + secondary «عرض الشجرة» + contextual family-app creation card (`D09–D10`).

---

## 2. Six Open Owner Decisions (Use Clear Placeholder States — Do NOT Invent Final Policy)

| Gap ID | What Remains Open for Owner | Placeholder Behavior in Prototype Until Owner Decides |
|---|---|---|
| **GAP-R1** | 1-of-3 confirmation (`A07`) vs `#152` `balanced` (2 relatives) / `conservative` (moderator). | Show `flexible` 1-of-3 as default state; keep status label generic («بانتظار تأكيد قريب مؤهّل»). |
| **GAP-R2** | Late «المعلومات غير صحيحة» after 1st confirm; wave TTL (7d) & max waves (2). | Prototype all 3 confirmer actions + «تحت المراجعة / نزاع» & «إعادة إرسال الطلب» states cleanly. |
| **GAP-R3** | Using protected female names in public `/f/:slug` verification (`A04`). | Prototype male/generic relation prompt on `/f/:slug` and fallback to relative confirmation. |
| **GAP-R4** | `C03` bulk add split-outcome save vs all-or-nothing when 1 row needs `#152` review. | Show per-row preview badges (مباشر / مراجعة / ملتبس) ready for either rule. |
| **GAP-R5** | Notice shown to existing non-lineage users when `A01`/`A06` scopes their access. | Include 1 optional calm info banner explaining preserved close-relative access + create own family. |
| **GAP-R6** | `D06` import draft retention TTL (14d vs 30d). | Show «مسودة محفوظة على الخادم» with «متابعة» and «حذف المسودة» (no hardcoded day count yet). |
