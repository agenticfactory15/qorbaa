# Family apps R1 and #234: engineering handover (frozen 2026-12-10)

You reach this file from **`docs/HANDOFF.md` → "START HERE"**, which is the single entry point. This file holds the programme detail. Load only the section your task needs; §0 is the only part everyone reads.

Status words in this file:
- **Implemented**: code is in an open PR, tested and independently reviewed, but not merged.
- **Approved design**: decided and documented, with no code.
- **Tests prepared**: acceptance tests are committed, but the feature is not built.
- **Proposed**: my recommendation, with no owner approval.

Nothing in this programme has been merged or deployed.

---

## 0. Mandatory minimum (read first, about 2 minutes)

1. **Binding rules:** `AGENTS.md`, then `CLAUDE.md`. The essentials:
   - Reply to the owner in Arabic unless he writes in English.
   - No merge, deploy, production migration or server change without the owner's explicit approval (D-225, D-273).
   - Synthetic data only (D-057). No secrets in docs, tests or chat.
   - `docs/product/DECISIONS.md` is append-only. Its table has 6 columns: ID | Date | Decision | Why | Source | Status.
   - Acceptance tests first (D-273):
     - an independent author writes them and commits them before implementation;
     - the implementer never edits them;
     - a real test defect is fixed in its own commit with the intent unchanged and documented in the PR;
     - an independent review comes before the PR;
     - no weakened tests, and no skipped test counted as passed.
   - Reuse first (D-268): no parallel services or components without owner approval, and existing functionality is preserved.
   - Never claim device evidence from a Chromium or simulator run, never claim a check you did not run, and never claim credit savings you did not measure.
2. **Do not touch:**
   - `main`;
   - the quality factory (#238, PR #239, PR #243; owner Antigravity);
   - the frozen prototype (PR #236);
   - the Android PR stacks (#193–#217).
3. **Credit economy (owner, 2026-12-10):**
   - sonnet for inventory and acceptance-test writing; opus for implementation and privacy/security review;
   - the full API suite once per package, by the coordinator;
   - agent reports of 250 words or fewer;
   - reviews limited to the changed files;
   - sequential work rather than parallel.
4. **Your first assignment:** §5.

---

## 1. State of record (verified 2026-12-10 with `git rev-parse origin/<branch>`)

| Package | PR | Branch | Head SHA | Base | Status |
|---|---|---|---|---|---|
| Docs, decisions, plan, contracts, handover | #240 | `docs/family-apps-r1-plan` | `f1beeac01f95` | `main` | Open, awaiting owner |
| WP8 landing | #241 | `feat/wp8-landing` | `3cd83c608632` | `main` | Implemented |
| WP2 add relatives (C2, part 1+2) | #242 | `feat/wp2-add-relatives` | `6781ac004f80` | `main` | Implemented |
| WP2 add relatives (part 3) | #248 | `feat/wp2-part3` | `2b58b62c246c` | `feat/wp2-add-relatives` | Implemented (stacked) |
| WP4 relatives completion & reminders | #249 | `feat/wp4-relatives-completion` | `db083f89b1bb` | `feat/wp2-part3` | Implemented (stacked) |
| WP1 import, server | #244 | `feat/wp1-import` | `fa265757de70` | `main` | Implemented |
| WP1 import, UI | #245 | `feat/wp1-import-ui` | `4c13dca4f65e` | `feat/wp1-import` | Implemented (stacked) |
| WP3 join and verification, server | #246 | `feat/wp3-join` | `6b759b87257d` | `main` | Implemented |
| WP3 join and verification, UI | #247 | `feat/wp3-join-ui` | `100cfea8611e` | `feat/wp3-join` | Implemented (stacked) |
| WP0-access Stage 1 (`AccessService`, `067`) | #250 | `feat/wp0-access-stage1` | `28468fc2e4b2` | `main` | Implemented (Stage 1) |
| WP5 platform for family apps (`068–070`) | #251 | `feat/wp5-family-apps-platform` | `f2239da46309` | `main` | Implemented (flagged) |
| WP6 app customization & console | #252 | `feat/wp6-family-apps-ui` | `85e799375947` | `feat/wp5-family-apps-platform` | Implemented (stacked) |
| WP7 branded invites, SA8 & dual-lane push (`071`) | #253 | `feat/wp7-branded-invites-push` | `2b0a14c2377a` | `feat/wp6-family-apps-ui` | Implemented (stacked) |
| WP9 analytics & manual entitlement | #254 | `feat/wp9-analytics-entitlement` | `17ed905f1dff` | `feat/wp7-branded-invites-push` | Implemented (stacked) |
| Base | — | `main` | `53e21ed0856d` | — | — |

**Other open items:**
- #236 prototype, `prototype/white-label-r1` `2add22deba2f`: frozen; approved via D-267.
- #237 UX handoff docs, `docs/ux-owner-handoff-2026-12-10` `66dfe6ea3db4`.
- #239 quality factory, `feat/238-quality-factory-r1` `74df92216e60`.

**Working tree:**
- Nothing is uncommitted or unpushed on any branch above.
- The empty local branch `feat/wp3-join-ui` was deleted; it had no commits.
- No temporary files are committed. Local worktrees (`.claude/worktrees/*`) and their symlinked `node_modules` are local only and excluded through `.git/info/exclude`.

**Merge order when the owner approves:** `#240` (+ handover-status PR) → `#241` → `#242` → `#248` → `#249` → `#244` → `#245` → `#246` → `#247` → `#250` → `#251` → `#252` → `#253` → `#254`.
- After each merge, rebase the next branch onto `main` and re-run its suites.
- Expect conflicts in `services/api/test/helpers.ts` (`#242`, `#244`, `#246`, `#248`) and `relatives.service.ts` (`#242`, `#246`).

**Migrations:**
- `063` (`#244`), `064` (`#245`), `065` (`#246`), `066` (`#249`), `067` (`#250`), `068–070` (`#251`), and `071` (`#253`) are additive.
- Applying them to production needs a backup first and separate owner authorisation.

---

## 2. Where the authority lives (references, not copies)

All paths are on branch `docs/family-apps-r1-plan` until #240 merges.

| Topic | Authoritative source |
|---|---|
| Owner decisions | `docs/product/DECISIONS.md`. For this programme: D-267..D-279 (last rows). Older decisions that still bind: D-046 privacy choice, D-101 women's visibility, D-152 import undo, D-153 verification, D-057 synthetic data, D-100 money, D-225 release. |
| Arabic owner summary | `docs/product/FAMILY-APPS-OWNER-DECISIONS-AR.md` |
| Approved UX (final requirements F1–F6, with IDs) | `docs/product/FAMILY-APPS-UX-APPROVAL-236.md` |
| Approved prototype (visual reference only, not production evidence) | PR #236, `prototype/family-apps-r1/` on `prototype/white-label-r1` |
| UX handoff copy, acceptance and Arabic texts | PR #237, `docs/ux/owner-handoff-2026-12-10/` (ACCEPTANCE-CRITERIA.md, ARABIC-COPY.md, UX-REQUIREMENTS.md, OWNER-DECISIONS.md) |
| #234 decision table and state machine | `docs/product/FAMILY-BUILDING-234.md` §3.1, §3.2 (GAP-R1..R6, FB-AC) |
| Technical plan and work packages | `docs/architecture/FAMILY-APPS-R1-TECH-PLAN.md`: §6 packages table, §7 acceptance per package, §8 risks. Its migration numbers in §"Data" are superseded by the registry below. |
| Shared contracts C0–C8 | `docs/architecture/FAMILY-APPS-CONTRACTS.md`: C0 access/GAP-R5, C1 matching, C2 add relatives, C3 create/link, C4 verification, C5 governance, C6 completion and reminders, C7 address lock, C8 outcomes and errors |
| Migration registry and file ownership | `FAMILY-APPS-CONTRACTS.md` §R. Taken: 063–071. Next free: 072 (re-check against `main` and open PRs). |
| Reuse matrix | `docs/architecture/FAMILY-APPS-REUSE-MATRIX.md` |
| Testing method and regression entry point | `docs/quality/TESTING.md` §6; `docs/quality/REGRESSION-SCENARIOS.md`; `docs/quality/REQUIREMENTS-TRACEABILITY.md` |
| Test factory (independent track) | #238 / PR #239: `docs/quality/QUALITY-FACTORY-238.md`, `tools/trace/verify.mjs` (on its branch). Consume it, do not duplicate it. |
| Product docs per package | WP1 `docs/product/GEDCOM-IMPORT.md` §8 (on #244/#245); WP3 `docs/product/JOIN-VERIFICATION.md` (on #246) |
| Related issues | #234 family building (open), #223 cross-family authorization P0 (open), #237 UX handoff, #238 quality factory |

---

## 3. Test environment (reproducible; verified in this session)

- **PostgreSQL:** 16 (16.15 on Ubuntu 24.04), cluster `16 main` on port 5432.
  - Start it with `pg_ctlcluster 16 main start` (as root). After a container restart, you may see "Removed stale pid file", which is harmless.
- **Isolated synthetic test database:** create it once.
  ```
  su postgres -c "psql -c \"create role qtest login password 'qtest' superuser\""
  su postgres -c "createdb -O qtest qorbaa_test"
  ```
  - The test helper refuses any database whose name does not end in `_test`.
  - It wipes and migrates the database itself (`services/api/test/helpers.ts`: `resetDb`, `migrate`).
  - Never point it at a real database.
- **Coordination with the quality factory:**
  - Use your own database (e.g. `qorbaa_wp_test`); never share an active test database with the factory track. Its E2E runs use `QORBAA_E2E_DATABASE_URL`, kept separate from `TEST_DATABASE_URL` (see `QUALITY-FACTORY-238.md`).
  - Never run two API suites against the same database at once, because each test wipes it.
- **Install:**
  - In a fresh checkout: `pnpm install` at the root (pnpm workspace).
  - In an extra git worktree: symlink `node_modules`, `services/api/node_modules`, `apps/web/node_modules`, and each `packages/*/node_modules` and `packages/*/dist` from the main checkout, and add them to `.git/info/exclude`.
- **API** (from `services/api`):
  - Tests: `TEST_DATABASE_URL=postgres://qtest:qtest@localhost:5432/qorbaa_test node ../../node_modules/vitest/vitest.mjs run [test/<file>.ts …]`. The full suite takes about 7–8 minutes.
  - Types: `../../node_modules/.bin/tsc --noEmit -p .`
- **Web** (from `apps/web`):
  - Tests: `node ../../node_modules/vitest/vitest.mjs run`
  - Types: `../../node_modules/.bin/tsc -p tsconfig.json --noEmit`
  - Design system: `node scripts/check-design-system.mjs`
- **Prototype journeys** (only if the prototype changes, which is frozen): `cd tests && npm test`.
- **Environment variable names (no values):**
  - Tests: `TEST_DATABASE_URL`.
  - Server: `DATABASE_URL`, `NOTES_KEY`, `WEB_ORIGIN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ANALYTICS_SALT`, `POSTHOG_KEY`, `POSTHOG_HOST`, `PUSH_EXTRA_HOSTS`, `PUSH_WORKER`, `MAINTENANCE_WORKER`, `HOST`, `PORT`, `NODE_ENV`.
  - WP2 derives its preview-fingerprint HMAC key from `NOTES_KEY`. In development or tests without it, it uses a per-process random key.
- **GitHub:**
  - Use `gh api` REST only; GraphQL and `gh pr` are refused here.
  - Create a PR with `gh api repos/agenticfactory15/qorbaa/pulls -f title=… -f head=… -f base=… -F body=@file`, and follow `.github/pull_request_template.md`.
- **Limitations:**
  - No physical devices, and no iOS.
  - Chromium (Playwright) only, which is never device evidence.
  - No staging access.
  - No screen-reader check was done.

**Evidence of record** (each run in this session by the coordinator, local PG16, 0 skipped):

| Branch @ SHA | API | Web | Other |
|---|---|---|---|
| `feat/wp8-landing` @ `3cd83c6` | — | 371/371 | tsc ok; design ok; Chromium 320/390 light and dark: no overflow, no errors |
| `feat/wp2-add-relatives` @ `be5b7e3` (API) / `6781ac0` (web) | 461/461 | 366/366 | tsc ok; design ok |
| `feat/wp1-import` @ `fa26575` | 472/472 (69 files) | 358/358 | tsc ok; design ok |
| `feat/wp1-import-ui` @ `4c13dca` | 478/478 (71 files) | 371/371 | tsc ok; design ok |
| `feat/wp3-join` @ `6b759b8` | 479/479 (70 files) | 356/356 (at `02fb59a`; `6b759b8` is API-only) | API tsc ok |
| `feat/wp3-join-ui` @ `100cfea` (`#247`) | — | 56/57 files (`JoinClaimUI` 6/6, `Feed` 9/9 isolated `--localstorage-file`) | Web tsc ok; changed-file token scan clean; sole failure: Windows backslash path in untouched `StoreShell.test.tsx:38` |
| `feat/wp2-part3` @ `2b58b62` (`#248`) | 466/468 (68/70 files; `relatives-part3` 7/7) | 380/381 (57/58 files incl. isolated `Feed` 9/9; `AddRelativePart3` 7/7) | API & Web tsc ok; token scan clean; Windows-only failures: `StoreShell.test.tsx:38` + 1ms PG/JS clock race in `join.test.ts:48` (28/28 rerun) & `relatives.test.ts:306` |
| `feat/wp4-relatives-completion` @ `db083f8` (`#249`) | 472/473 (70/71 files) | 377/378 (58/59 files) | API & Web tsc ok; Windows-only failures: `StoreShell.test.tsx:38` & 1ms clock race `relatives.test.ts:306` |
| `feat/wp0-access-stage1` @ `28468fc` (`#250`) | 456/456 (69/69 files; `wp0-access-matrix` 8/8) | — | API tsc ok; 0 failed, 0 skipped (PG 16.8 `qorbaa_wp0_test`); `WP0-ACCESS-INVENTORY.md` (228 sites / 36 files) |
| `feat/wp5-family-apps-platform` @ `f2239da` (`#251`) | 463/463 (69/69 files; `wp5-family-apps` 15/15) | — | API tsc ok; 0 failed, 0 skipped (PG 16.8 `qorbaa_wp5_test`) |
| `feat/wp6-family-apps-ui` @ `85e7993` (`#252`) | `wp5-family-apps` 15/15 (API tsc ok) | 366/367 (56/57 files `--no-file-parallelism`; `AppCustomizationWP6` 11/11, `Feed` 9/9) | `@qurba/tokens` 4/4 pass; token scan clean; sole failure: Windows `StoreShell.test.tsx:38` |
| `feat/wp7-branded-invites-push` @ `2b0a14c` (`#253`) | 472/473 (69/70 files; `wp7-announcements-push` 10/10) | 372/373 (57/58 files `--no-file-parallelism`; `BrandedOnboardingWP7` 6/6) | API & Web tsc ok; token scan clean; Windows-only failures: `StoreShell.test.tsx:38` & 1ms clock race `relatives.test.ts:307` |
| `feat/wp9-analytics-entitlement` @ `17ed905` (`#254`) | 480/480 (71/71 files; `wp9-analytics-entitlement` 7/7) | 375/376 (58/59 files `--no-file-parallelism`; `AnalyticsEntitlementWP9` 3/3) | API & Web tsc ok; token scan clean; 0 API failures, 0 skipped; sole Web failure: Windows `StoreShell.test.tsx:38` |

---

## 4. Work packages

The recommended order (plan §6, D-273) is: WP8 → WP0 contracts → WP2 → WP1 → WP3 → WP4 → WP0-access, with WP5 able to start in parallel behind a flag → WP6/WP7 → WP9.

### Shared foundations

- **WP0 contracts: Approved design (done).**
  - C0–C8 and §R live in `FAMILY-APPS-CONTRACTS.md`, and the reuse matrix exists.
  - Remaining: keep §R current, adding each new migration number before its PR.
- **WP0-access (D-275, D-286, GAP-R5, #223): Complete Stages 1–5 & E3 Consolidated (`067`, `072`).**
  - **Done (Stage 1 `#250` + `U-5` Integrated R1):** central `AccessService` (`C0.2` predicates + `appEligible` / `appEligibleAccountsForGroup` + `activeLineageFamilyId/Ids` + `inLineageGroup` + `kinNodes`), additive `family_id` columns + unambiguous backfills (`067`, `072`), E3 consolidation in `FamilyAppsService`, `U-5(a)` protected-identity suppression (`same_name` & `add-options` zero-leak), `U-5(b)` cross-family `presence.ts` (`seesWoman` / `hiddenFrom`), and Stages 2–5 migration across all 12 protected modules (`feed`, `messages`, `gatherings`, `ihsan`, `games`, `timeline`, `policy`, `moderation`, `catalog`, `changes`, `relatives`, `family-apps`) enforced by an automated zero-component static guardrail in `services/api/test/u5-gap-r5-complete.test.ts`. See [WP0-ACCESS-INVENTORY.md](architecture/WP0-ACCESS-INVENTORY.md).

### WP1 Import decisions (#234 D, F1): Implemented (#244 server, #245 UI)

- **Done:**
  - server-side decision log (append-only);
  - add / skip / leave_out / same / defer, with bulk preview, and undo before commit;
  - paged rows with true totals; plan hash (D08);
  - draft expiry after 14 days (GAP-R6);
  - truthful result (created / linked / deferred);
  - protected rollback report.
  - UI: bulk bar with preview, «قراراتك» with undo, row identity with years, side-by-side «هو نفسه», defer with reason, expiry and re-upload.
- **Privacy:**
  - a hidden woman appears as «كريمة» in candidates;
  - a block is not revealed;
  - years follow the profile-audience policy.
- **Tests:**
  - `services/api/test/import-decisions.test.ts`: 21, independent;
  - `import-review.test.ts`: 3;
  - `import-decisions-ui.test.ts`: 5;
  - `apps/web/src/__tests__/ImportDecisions.test.tsx`: 11, independent;
  - `ImportReviewFollowups.test.tsx`: 2.
- **Remaining:**
  - measure a 100k-row file (performance fixes so far are from code reading);
  - server paging for «اعرض المزيد» is effectively unused (plan lists are complete);
  - N3, keeping the status region mounted, conflicts with acceptance test U1.
- **Owner approval:**
  - merge;
  - the D-152 interpretation (see §6, item U-1).
- **Next:** none until owner review.

### WP2 Unified add-relatives (#234 C, F3): Implemented (parts 1+2 #242, part 3 #248)

- **Done in #248:** `profile.addKin` preview/confirm flow, target-filtered options (`F3-02`) and visible existing relatives (`F3-04`), progressive details & `possible_family_not_person` (`F3-05`, `F3-10`, `C8`), batch UI with split outcomes & `!hiddenFromYou` invite, pre-classification `hiddenFrom` filtering (`F3-11` partial). `relatives-part3.test.ts` `7/7`, `AddRelativePart3.test.tsx` `7/7`.
- **Remaining:** owner decision on `U-5(a)` (`same_name.personId`) and `U-5(b)` (cross-family `hiddenFrom`), plus API compatibility check `U-8`.

### WP3 Join and verification (#234 A, F4): Implemented (#246 server, #247 UI)

- **Done:**
  - claim-child → `pending_confirm`;
  - waves of 3 or fewer, 7-day TTL, at most 2 waves → `expired_unlinked`;
  - `info_incorrect` → `disputed` (never resolved by the app);
  - policy thresholds: flexible 1, balanced 2, conservative moderator-only (D-277), custom 1..3;
  - askees exclude blocks and respect a woman's name audience (D-278);
  - pending scope (D-272), including the profile paths;
  - a same-name family chooser at `join/start`, 409 with public fields (D-276);
  - the invite check never asks what the invite disclosed (D-279);
  - relatives-confirm fallback; match tiers;
  - moderator queues; `sweepClaims` in maintenance; migration 065.
- **Tests:**
  - `services/api/test/join-verification.test.ts`: W3-01..26, independent;
  - `join-verification-review.test.ts`: 5.
- **Done (UI, #247):** `JoinClaimUI.test.tsx` (`6/6`), same-name chooser, pending wave/expiry screen, expired/disputed copy, askee yes/`dont_know`/`info_incorrect`/`ask_expired` answers, «اطلب تأكيد أقاربك» fallback, moderator queues, pending-scope limits in `AddRelativeSheet`, and custom threshold `required` setting in `Governance.tsx`.
- **Known behaviour (accepted, but open to owner change):**
  - an empty wave still waits 7 days (W3-17);
  - for a family link, `inviterRelation` is the fixed «أحد أفراد العائلة» (W3-18);
  - `sameAs` and `setFacts` are not limited while pending.
- **Owner:**
  - merge (`#246`, `#247`);
  - confirm `U-4` & `U-7`.

### WP4 My relatives, completion, reminders (F5, C6, D-271): Implemented (#249)

- **Done (#249):** migration `066` (13-item completion confirmations & dismissible/reopenable reminders), `ProfileService` & `/relatives` route extending relation-grouped `KinSection` on `TreeScreen` without duplicating pages (`D-271`), accurate independent join ratio, zero diagnostic toggles (`F5-02`). Web `58/59` (`377/378`), API `70/71` (`472/473`).

### WP5 Platform for family apps (ADR-1/2/3): Implemented behind flag (#251)

- **Done (#251):** migrations `068–070`, `FamilyAppsModule`/`Service` host resolution, per-host manifest & PNG 192/512/maskable icons, SHA-256 SSO handoff tickets + PKCE + brute-force lockout, host-only cookies & strict origin allowlist, `E3` lineage eligibility CTE, `VAPID_SUBJECT` validation, and D-274 lock signals. `wp5-family-apps.test.ts` (`15/15`), full API `463/463`, all 14 review findings resolved.
- **Blocked:** wildcard TLS/DNS/Caddy ops & `VAPID_SUBJECT` env config (`U-3`), and physical iOS install/signal verification (`U-2`).

### WP6 App customization and publish (F2, D-270, C7): Implemented (#252)

- **Done (#252):** `@qurba/tokens` `familyThemes` (8 light/dark WCAG presets + dynamic custom `4.5:1` theme generator), `AppWizard` + 6-tab live preview + publish flow, `AppConsole` with immutable revisions & rollback, `BaderSheet` UI-only optional module hiding (`SA2`), and `Governance` link. `@qurba/tokens` `4/4`, `AppCustomizationWP6.test.tsx` (`11/11`), full Web `366/367`, all 11 review findings resolved.

### WP7 Invites, install and push in the branded app: Implemented (#253)

- **Done (#253):** migration `071` (`family_announcement`, `family_app_daily_metric`), branded `/i` & `/f` onboarding, pre-auth device-local `enableDeviceLocalPush()` + post-auth `bindPendingPush(appId)` with `isEligibleForApp`, `SA8` onboarding exceptions (`unsupported`, `provider_error`, `accessibility_barrier`), `AppConsole` announcement composer, `InboxService` re-validation, and dual-lane `ordinary`-first `c=8` `PushService.drain()`. `wp7-announcements-push.test.ts` (`10/10`), `BrandedOnboardingWP7.test.tsx` (`6/6`), all 10 review findings resolved.
- **Needs:** physical Android and iOS device checklist (`U-2`) on staging (`U-3`).

### WP8 Landing and marketing (F6): Implemented (#241)

- A carousel of six cards that pauses on focus, hover or touch (WCAG 2.2.2).
- Reduced motion is respected.
- Roving tabindex.
- **Remaining:** an axe check at 430 px, which the plan asks for but was not run.
- **Owner:** merge.

### WP9 Analytics, entitlement, launch readiness: Code implemented (#254); staging & device checks pending

- **Done (#254):** zero-PII daily metric counter (`POST /api/family-apps/:id/metric`), moderator 30-day aggregate analytics with `< 5` small-cell suppression (`GET /api/family-apps/:groupId/analytics`), stepped-up `super_admin` manual entitlement (`PUT /api/admin/family-apps/:appId/entitlement`), and `AppConsole` overview stats + suspended/retired/expired general Qorbaa continuity messaging with zero billing copy. `wp9-analytics-entitlement.test.ts` (`7/7`), `AnalyticsEntitlementWP9.test.tsx` (`3/3`), full API `480/480` (`0` failed, `0` skipped), full Web `375/376`, all 7 review findings resolved.
- **Remaining:** `FINAL-ARCH §5` physical device checklist (`U-2`) and full regression (`TESTING §6`) on staging once `U-3` ops window runs.

---

## 5. Recommended first assignment: WP2 part 3 (finish unified add-relatives)

### 5.1 What exists (do not re-investigate)

- **Branch and PR:** `feat/wp2-add-relatives` @ `6781ac004f80`, PR #242, base `main` @ `53e21ed`.
- **Commits:**
  - `e558c78`: tests;
  - `909bd8a`: API;
  - `be5b7e3`: review fixes;
  - `6781ac0`: UI.
- **Baseline:** API 461/461 at `be5b7e3`, web 366/366 at `6781ac0`.
- **Acceptance tests:** `services/api/test/relatives-preview.test.ts`, 13 tests by an independent author. All pass.
  - **C2-01:** preview never writes (new son, match in another family, no-match search).
  - **C2-01b:** preview says approval is needed, without writing.
  - **C2-02:** a save without `confirm:true` or without a fingerprint is refused.
  - **C2-03:** a valid save creates exactly one person and the relation.
  - **C2-04:** `stale_preview` after a graph change.
  - **C2-05:** a fingerprint from a different input is refused.
  - **C2-06:** permission is checked at preview and at save.
  - **C2-07:** a protected woman is reported to a non-mahram as no match.
  - **C2-08:** life status defaults to unknown; `alive:false` means deceased.
  - **C2-09:** the spouse's children are explicit only.
  - **C2-10:** batch per-row outcomes, held dependents, in-batch duplicates collapsed.
  - **C2-10b:** batch under a family rule gives `gov_request` for the gated rows only.
  - **C2-11:** the old guards are kept.
  - **Web:** `apps/web/src/__tests__/AddRelativeReview.test.tsx`, 10 tests (R1–R8), independent.
- **The contract as built** (C2 in the contracts doc, plus these implementation decisions, which are recorded here for the first time):
  - **Preview:** `POST /persons/:id/relatives/preview` runs `RelativesService.add(..., {dry:true})` in `readOnlyTx` (`db.ts`, which always rolls back). `FOR UPDATE` locks are skipped and `relative_match_found` is suppressed.
    - It returns `{outcome, kind, relationText, existing, limited, needsApproval, fingerprint}`, or `{reason}` carrying the original error body.
    - The outcomes emitted are `will_create`, `will_link_existing` and `will_link_other_family`.
  - **Fingerprint:** an HMAC (key from `NOTES_KEY`) in two parts:
    - head = sign(account, node, stable input, a snapshot of the close graph including ended marriages);
    - tail = sign(head, existing, limited, needsApproval).
    - A head mismatch is refused as `stale_preview` **before any matching runs**. This closes a rate-limit bypass found in review. The fingerprint deliberately replaces the contract's "graph version".
  - **Save:** `POST /persons/:id/relatives` (`AddRelativesFlow.save`) requires `confirm:true` plus the fingerprint. It re-runs everything in the write transaction.
  - **Batch:** `POST /persons/:id/relatives/batch` returns per-row status `saved` / `gov_request` / `review` / `held` / `refused`.
    - A dependent row may not use `match:'link'` (→ `review` with `preview_required`).
    - `relative_match_found` and `relative_ask_name` → `review`.
  - **Governance:** `GovernanceService.plan()` / `wouldGate()` were extracted from `gate()`, so preview can report the need for approval without registering anything.
  - **Privacy:** `matchRelative` turns `one` into `none` when `hiddenFrom` hides the match (C1). `same_name` keeps `personId`, because the approved sheet needs it; that is the known gap in §6, item U-5.
  - **Tests:** the helper `addRelative(agent, cookie, path, body)` in `services/api/test/helpers.ts` previews, then saves with confirm. All 74 old direct call sites in 21 test files were migrated to it.
  - **Web:** `apps/web/src/tree/api.ts` has `previewRelative`, `prepareRelative` and `saveRelative`. The `AddRelativeSheet` in `TreeActions.tsx` has a review step («راجع الصلة قبل الحفظ», «أكّد الإضافة» / «أكّد الربط», «عدّل البيانات»). The old «اربط بالسجل الموجود» prompt is now unreachable but has not been removed.
- **Reuse; do not duplicate:**
  - `RelativesService.add` and `relative-match.ts` (C1);
  - `limited-relatives.ts` (049/050 limited links);
  - `GovernanceService`;
  - `AddRelativeSheet` and `InviteSheet` (in `apps/web/src/tree/TreeActions.tsx`), `MilkMotherChoice.tsx`, `RelativeFamilyMatch.tsx` (in `apps/web/src/tree/`);
  - `hiddenFrom` and `policy.*`.

### 5.2 What is left in WP2 (F3 rows in `FAMILY-APPS-UX-APPROVAL-236.md` §٣; plan §7 WP2)

| F3 | State after #242 |
|---|---|
| F3-01 one service for any allowed person; F3-03 every entry point opens the right person | **Open.** `profile.addKin` (`services/api/src/profile/profile.service.ts`) and the other entry points (card, «أقاربي», kinship, completion, setup) still bypass preview/confirm. C2 "shared callers" requires them all to use it. |
| F3-02 options built from the target's relations | Open |
| F3-04 show the existing relatives of the category | Open: preview returns the matched record, not the category list |
| F3-05 progressive form | Open |
| F3-06 life «لا أعرف» | Done (C2-08) |
| F3-07 / F3-09 no assumed parent; explicit spouse children | Done for spouse children (C2-09). The rest has not been checked. |
| F3-08 spouse in another tree → limited link, no copy | Done (`will_link_other_family`, with a review note) |
| F3-10 a possible family is not the person | Open: `possible_family_not_person` is not emitted |
| F3-11 no leak of protected records | Partial: exact match is done (C2-07). Gaps: an ambiguous match can count a hidden person; `hiddenFrom` does not cover other families; `same_name.personId` (U-5). |
| F3-12 existing special paths kept (milk, maternal uncle after the mother's death) | Regression green; no new test |
| F3-13 the added person shows normally | Existing behaviour; no new test |
| Batch UI | Open: the batch endpoint exists with no screen |
| `needs_approval` outcome code | Open: `needsApproval` is a flag, and the code is not emitted |
| Invite after add | Open |

### 5.3 Exact next steps (sequential)

1. **Branch:** `feat/wp2-part3` from `origin/feat/wp2-add-relatives`, stacked on #242. Add a worktree (§3).
2. **Inventory (sonnet, at most 30 minutes, deterministic):**
   - `grep` every caller that creates a relative (`addKin`, `relatives/add`, `POST .*relatives`, `AddRelativeSheet` openers);
   - list which go through `AddRelativesFlow`.
   - Output is a table only; record it in this file's §5.2.
3. **Independent acceptance tests (sonnet; the author must not implement):**
   - API: `services/api/test/relatives-part3.test.ts`, covering F3-01/03 (profile.addKin and the other entry points through preview/confirm), F3-04 (existing list), F3-10, `needs_approval`, and the F3-11 gaps.
   - Web: the target-based options, the progressive form, and the batch screen.
   - Use an ASSUME header; every test must fail for missing features.
4. **Escalate before implementing** if the tests need the hidden-person `same_name` change. That is owner territory (#223, U-5).
5. **Implementation (opus):**
   - Migrate `profile.addKin` to the flow, keeping its governance registration `profile.addKin`.
   - Migrate the existing tests through the `addRelative` helper pattern, with no weakening.
   - Remove the unreachable «اربط بالسجل الموجود» prompt only after showing that nothing reaches it (preserve function).
6. **Review:** independent opus review of the changed files, privacy first.
7. **Full suite and PR:** the coordinator runs the full API suite once, then opens the PR with base `feat/wp2-add-relatives`, using the template and evidence.

**Reading sequence for this task:**
1. §0 and §5 of this file;
2. C1, C2, C3 and C8 in `FAMILY-APPS-CONTRACTS.md`;
3. F3 in `FAMILY-APPS-UX-APPROVAL-236.md` §٣;
4. `relatives-preview.test.ts`;
5. `add-flow.service.ts`;
6. `relatives.service.ts` from `add()` onward;
7. `profile.service.ts` `addKin`.

Load nothing else unless needed.

---

## 6. Owner decisions U-1..U-8 & Superseded Acceptance Test Adjustments

All eight questions (`U-1..U-8`) were decided by the owner on 2026-12-11 (`D-280..D-288`):

| ID | Owner Decision (`D-280..D-288`) | Engineering Disposition on `integration/family-apps-r1` | Remaining Gate |
|---|---|---|---|
| U-1 | Safe selective import rollback (`D-280`) | Implemented `POST /api/imports/:id/rollback/preview`, SHA-256 fingerprint revalidation (`409 stale_rollback_preview`), selective transfer & ambiguous audit referral | None (automated verification passed) |
| U-2 | Permanent address lock (`D-274`) & device gate (`D-281`) | Preserved `D-274`; no browser evidence claimed as physical device | Physical iOS/Android test on staging |
| U-3 | Minimal executable infra plan (`D-282`) | Authored [FAMILY-APPS-INFRA-PLAN.md](operations/FAMILY-APPS-INFRA-PLAN.md); linked from `DEPLOYMENT-REQUIREMENTS.md` | Owner staging & prod cutover execution |
| U-4 | Integrated R1 security review (`D-283`) | Independent `research` review (`origin/main..HEAD`) across all 8 security domains completed; all **HIGH-1..2** and **MEDIUM-1..5** findings remediated (`scope-check.ts`, `PushService`/`InboxService` unified E3, `handover`/catalog/feed/comment/spouses fixes, `redeemHandoff` `app_ineligible`, migration `073` subdomain DB lock + server-side `first_exposed_at`, `u5-gap-r5-complete.test.ts` 13/13) | Codex independent verification & sign-off |
| U-5 | Protected identity + cross-family privacy + GAP-R5 (`D-284..D-286`) | `U-5(a)` zero-leak `same_name`/`add-options`; `U-5(b)` `presence.ts` cross-family protection; `U-5(c)` migration `072` & 13-dir `AccessService`/`scope-check` + E3 consolidation | None (automated verification passed) |
| U-6 | Integrated release candidate (`D-283`) | Consolidated `#240..#255` + `063–073` on `integration/family-apps-r1` (`main` untouched) | Owner merge & production deploy authorization |
| U-7 | Immediate empty waves & custom N (`D-287`) | Empty wave 1 -> wave 2 -> `expired_unlinked` immediately; `'أحد أفراد العائلة'` fallback; `Governance.tsx` custom `1..3` | None (automated verification passed) |
| U-8 | PWA update only + review fixes (`D-288`) | Hardened `sw.js` & fixed `pwa-update.ts` (`ignoreInitialClaim` + 10s guard window); verified SW `v3->v4` update in Chromium with session cookie preservation; removed fixed `10/60m` quota; fixed WP4 reminder completion | None (physical iOS/Android tracked under U-2) |

### Integrated verification evidence (2026-12-11, isolated PostgreSQL 16.8 & headless Chromium)

- **DB upgrade (`001–062 -> 063–073`):** Passed (`62` baseline + `11` upgrade migrations `063–073`, `preservedPersons: 8`, `preservedRelations: 7`, zero graph mutation, unambiguous `family_id` backfills, all `9` new tables verified).
- **100k GEDCOM benchmark (`@qurba/gedcom` `big(100_000)`, `10,568,935` bytes on PG 16.8):** `genMs: 93`, `impMs: 14700` (`read: 1.66s`, `write: 12.206s`, `reconcile: 0.801s`), `100,000` persons / `99,999` parentLinks written, `kinBuildMs: 513`, `relLookupMs: 0.92`, `searchMs: 5.33` (`30` hits).
- **Real-browser Chromium (`apps/web/dist` + live NestJS API, NOT physical iOS/Android per U-2):**
  - Unauthenticated WP8 `/` across `430px`, `390px`, `320px` (light & dark, 6 runs): `dir=rtl`, zero horizontal overflow (`scrollWidth === clientWidth`), `0` `axe-core` WCAG 2.1 AA violations (`critical`/`serious`/`total`), `0` JS errors, `0` HTTP 5xx.
  - Authenticated live invite-verify -> `/tree`, `/relatives`, `/feed` (`390px` & `320px`, 6 runs): `dir=rtl`, zero horizontal overflow, `0` `axe-core` violations, `0` JS errors, `0` HTTP 5xx.
  - PWA `U-8` SW update (`qurba-shell-v3 -> qurba-shell-v4`): initial-claim guard fixed in `pwa-update.ts`, `text/html` fallback rejected under `/assets/`, `/api/` never cached, session cookie preserved (`200` on `/api/auth/me`) across single reload.

### Superseded test adjustments (per D-273 transparency rule)

| Test File | Adjustment Made | Owner Decision / Justification |
|---|---|---|
| `services/api/test/wp4-relatives-reminders.test.ts:142-153` | Updated assertion so closing a reminder never excludes the item from `applies` in completion | Owner review correction (`D-288`): dismissing a reminder must not imply category completion |
| `services/api/test/join-verification.test.ts` (`W3-02/03/06/17/21`) & `join-verification-review.test.ts` | Updated `add()` calls to preview+confirm `addRelative()`, empty-wave test (`W3-17`) to assert immediate advance to `expired_unlinked`, and `previewKin` pending-scope & `'أحد أفراد العائلة'` assertions | WP2 C2 preview/confirm contract + Owner `U-7` (`D-287`) immediate empty-wave progression & generic wording |
| `services/api/test/owner-notes-tree.test.ts:53` | Replaced `hidden > 0` assertion in `add-options` with `hidden === 0` and `mother === null` | Owner `U-5(a)` (`D-284`): never expose hidden living woman IDs or hidden counts |
| `services/api/test/wp0-access-matrix.test.ts:30-35` | Updated `joinPerson()` helper to supply grandfather `'سعد'` when `checkWith === 'grandfather'` | WP3 `D-279` (`join.service` never asks what the invite disclosed) |
| `services/api/test/cross-family.test.ts:164,166,171` | Excluded family-wide `'verified'` post from cross-family close relatives (`fahd`, `abdullah`), keeping `'close'` and `'mahrams_women'` and intra-family `'verified'` (`cousinCookie`) | Owner `FB-AC01` / `D-275` / `U-5(c)` (`D-286`): `'verified'` never crosses family boundaries |
| `apps/web/src/__tests__/TextIntegrity.test.ts:85` | Updated SW cache version check from `qurba-shell-v2` to `qurba-shell-v3` | Owner `U-8` (`D-288`): SW cache version bump for stale-shell eviction |

---

## 7. Known defects and risks carried forward

- **Device and accessibility evidence:**
  - Nothing has been tested on a physical iOS or Android device yet (`U-2` remains a release gate for real Home Screen installation, Web Push delivery, and non-Chrome icon rendering).
  - Screen readers (VoiceOver / TalkBack) have not been tested manually (`axe-core` WCAG 2.1 AA automated checks passed on Chromium at `320px–430px` with `0` violations).
- **Performance:** 100k GEDCOM import (`14.7s` total) and synthetic migration upgrade (`001–062 -> 063–073`) passed on isolated PostgreSQL 16.8; multi-family concurrent announcement load/recovery remains gated for staging (`D-281`).
- **Low-priority hardening notes (non-blocking from U-4 review):** optional cross-family `sameFamilyMatch=false` match existence count (`relative-match.ts`), `POST /api/family-apps/:id/metric` unauthenticated rate-limited IP counter (small-cell `< 5` protected), reverse-proxy CSP + `X-Forwarded-Host` overwrite (specified in [FAMILY-APPS-INFRA-PLAN.md](operations/FAMILY-APPS-INFRA-PLAN.md)).
- **Doc numbering:** `FAMILY-APPS-R1-TECH-PLAN.md` §"Data" still shows the old migration numbers 063–068 for WP5/WP7; `063–073` on `integration/family-apps-r1` is authoritative.

## 8. Agent efficiency so far (tokens reported by the tools; credit not measured)

| Role | Model | Approx. tokens per run |
|---|---|---|
| Acceptance-test authors | sonnet | 108k–243k |
| Implementers (including fix rounds) | opus | 129k–352k |
| Independent reviews | opus/sonnet | 106k–156k |
| Inventories | sonnet | 123k–132k |

Lesson: double full-suite runs (agent plus coordinator) and broad reviews were the main avoidable cost. §0 item 3 prevents them.
