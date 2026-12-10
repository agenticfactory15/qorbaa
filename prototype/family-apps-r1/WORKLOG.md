# Family apps R1 — interactive UX prototype: work log (resume from here)

**Branch:** `prototype/white-label-r1` (from `main` f847960, D-262). **Scope:** UX prototype only; no production code, no backend.
**Sources read:** `docs/architecture/white-label-preliminary/CLAUDE-UX-HANDOVER.md` (whole), `FAMILY-BRANDED-APPS.md` §2, §8, §15, SA1–SA9 table.
Not re-read: architecture/feasibility studies (done by Antigravity; not repeated).

## Approach (decided)
- A separate Vite app in this folder that **renders the real web screens** from `apps/web/src`:
  - Reused: JoinFlow, InviteFlow, ImportScreen, TreePhoto, FamilySettings, FamilyInviteOption, ChooseSignIn, TreeScreen, BottomNav, LogoMark, Icon, tokens and app.css.
  - Data: an in-memory mock API (`src/mock`) with the synthetic family «آل الوادي» (D-057).
  - Links: real links are caught by a click interceptor and routed inside the prototype.
- **New UI only where R1 adds it:**
  - The founder's offer and the three-step frame.
  - The app setup wizard and live preview (shared by journeys A and B).
  - Publish, the invite kit, the branded invite landing, install guidance, notification activation, eligibility outcomes, the branded shell and the admin console.
- **Branding:** done by overriding the token variables (`--primary`, …) on the device. Real screens take the family colours with no change.
- **Device simulation:** everything that depends on the operating system is labelled «محاكاة»: browser and WhatsApp chrome, the home screen, the install sheet, the permission dialog and the notification banner.
- **The control panel** is separate from the product UI. It holds the journeys, personas, device, policy and exception toggles, and reset.
- **State:** in memory, plus the URL hash for the journey. No `localStorage`, no network.
- **Build:** apps/web's own Vite (`npx vite build --config ../../prototype/family-apps-r1/vite.config.ts` from `apps/web`). No new dependencies.

## Progress
- [x] Scaffold, mock API, device and panel
- [x] Journey A (founder) · [x] B (existing admin) · [x] C (new member) · [x] D (existing member) · [x] F (admin console) · [x] E (exceptions)
- [x] Tests: `tests/walk.cjs` (Playwright, 19 scenarios) — all PASS on the last run; typecheck clean (`tsc -p tsconfig.json`)
- [ ] Publish link · [ ] PR · [ ] Delivery notes (guide, matrix, open decisions)

## Files
- `src/store.ts` state and journeys · `src/mock.ts` in-memory API · `src/device.tsx` phone, OS sheets, banner, home screen
- `src/shell.tsx` real screens inside the device, branded header, hidden modules · `src/Proto.tsx` launcher, panel, screen map
- `src/founder.tsx` A/B offer, stepper, file step, published, invite kit · `src/wizard.tsx` customization and live preview
- `src/member.tsx` C/D/E member screens · `src/console.tsx` F admin console · `tests/walk.cjs` walkthrough

## Known gaps (prototype)
- Reused real screens keep Qorbaa wording in places (e.g. «احفظ دخولك… لتفتح قُربى», «دعاك عبدالرحمن إلى قُربى»). In the
  white-label mode the family name should replace it; noted for the technical plan, not changed in apps/web.
- Analytics and invite counts in the console are illustrative and marked «أرقام تجريبية».

## Open product questions (collect; ask once at delivery)
1. Is «هوية العائلة وحدها» (no «بدعم قُربى») tied to the subscription plan in R1, or available to every family?
2. Slug change after publish: keep the old address as a permanent redirect (assumed), or for a limited time?
3. Announcements: one per day per family (assumed) — confirm the limit and who may send (moderators only, assumed).
4. Notification exceptions: should the admin see counts only (assumed) or also who, with the member's consent?
5. Subscription grace period length (prototype shows 7 days as an example).


## 2026-12-10 · Completion to the owner's UX package (PR #237)
- New: `landing.tsx` (U01), `relatives.tsx` (U06), `completion.tsx` (U08/U09). Rewritten: `founder.tsx` (U02/U07, publish, invite),
  `member.tsx` (U03/U04), `wizard.tsx` (U05, address lock), `console.tsx` (U05 manage), `Proto.tsx` (screens, scenarios panel),
  `store.ts` (intents, conditions, completion rule, history, localStorage resume). `mock.ts`: auth/me follows the state.
- Test: build, serve dist on :5181, `node tests/walk.cjs` → 46/46, exit 0. It fails on pageerror/console.error, exit 1 on failure.
- Gaps (◐) are listed in `DELIVERY.md`. Resume: start from the owner's review of the prototype.

## 2026-12-10 · Integrated UX round (owner directive for PR #236)
- All 12 directive sections implemented in `src/` (see DELIVERY.md §1–§3).
- Tests: `tests/walk.cjs` 61/61 PASS, exit 0, on the final build (index-hx418tAc.js / index-C8XM83Yb.css). The suite fails on an empty run. Typecheck is clean.
- Bugs the tests caught and that were fixed: import undo restored dependents to «review»; an unhandled clipboard rejection; the «عدّل البيانات» stack loop; logo name contrast. Also made the orbit pills readable in dark mode and at 320px.
- Published as artifact v5: https://claude.ai/artifact/DHSnCa8EdEw6spBd2eUcs7
