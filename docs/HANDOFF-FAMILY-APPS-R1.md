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
| Docs, decisions, plan, contracts, handover | #240 | `docs/family-apps-r1-plan` | see `git log -1` (this commit) | `main` | Open, awaiting owner |
| WP8 landing | #241 | `feat/wp8-landing` | `3cd83c608632` | `main` | Implemented |
| WP2 add relatives (C2) | #242 | `feat/wp2-add-relatives` | `6781ac004f80` | `main` | Implemented (part 1+2) |
| WP1 import, server | #244 | `feat/wp1-import` | `fa265757de70` | `main` | Implemented |
| WP1 import, UI | #245 | `feat/wp1-import-ui` | `4c13dca4f65e` | `feat/wp1-import` | Implemented (stacked) |
| WP3 join and verification, server | #246 | `feat/wp3-join` | `6b759b87257d` | `main` | Implemented |
| Base | — | `main` | `53e21ed0856d` | — | — |

**Other open items:**
- #236 prototype, `prototype/white-label-r1` `2add22deba2f`: frozen; approved via D-267.
- #237 UX handoff docs, `docs/ux-owner-handoff-2026-12-10` `66dfe6ea3db4`.
- #239 quality factory, `feat/238-quality-factory-r1` `74df92216e60`.

**Working tree:**
- Nothing is uncommitted or unpushed on any branch above.
- The empty local branch `feat/wp3-join-ui` was deleted; it had no commits.
- No temporary files are committed. Local worktrees (`.claude/worktrees/*`) and their symlinked `node_modules` are local only and excluded through `.git/info/exclude`.

**Merge order when the owner approves:** #240 → #241 → #242 → #244 → #245 → #246.
- After each merge, rebase the next branch onto `main` and re-run its suites.
- Expect conflicts in `services/api/test/helpers.ts` (#242, #244, #246) and `relatives.service.ts` (#242, #246).

**Migrations:**
- 063 (#244), 064 (#245) and 065 (#246) are additive.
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
| Migration registry and file ownership | `FAMILY-APPS-CONTRACTS.md` §R. Taken: 063, 064, 065. Next free: 066 (re-check against `main` and open PRs). |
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

---

## 4. Work packages

The recommended order (plan §6, D-273) is: WP8 → WP0 contracts → WP2 → WP1 → WP3 → WP4 → WP0-access, with WP5 able to start in parallel behind a flag → WP6/WP7 → WP9.

### Shared foundations

- **WP0 contracts: Approved design (done).**
  - C0–C8 and §R live in `FAMILY-APPS-CONTRACTS.md`, and the reuse matrix exists.
  - Remaining: keep §R current, adding each new migration number before its PR.
- **WP0-access (D-275, GAP-R5, #223): Approved design. No tests, no code.**
  - Scope: a central `AccessService` that answers six predicates:
    1. visibility;
    2. kinship;
    3. verified lineage;
    4. family-service access;
    5. admin/financial rights;
    6. app eligibility.
  - It also provides SQL fragments.
  - About 70 "same component" sites move to it in tested stages (inventory in C0).
  - An additive `family_id` goes on family-service rows, with a backfill.
  - No component splitting.
  - Reuse: `policy/*` (`policy.allowed`, `visible`, `blockedEither`), `hiddenFrom`, the kinship engine.
  - **Next:**
    1. sonnet: a deterministic inventory of the 70 sites (`grep` for component equality), tagged by predicate;
    2. an independent author writes the stage-1 acceptance tests (cross-family isolation, #223 evidence);
    3. implement stage 1 only.
  - Blocked by nothing. Touches privacy, so it needs an opus review.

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

### WP2 Unified add-relatives (#234 C, F3): parts 1+2 implemented (#242); part 3 not started. See §5 for the continuation detail.

### WP3 Join and verification (#234 A, F4): server implemented (#246); UI not started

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
- **Remaining:**
  - **UI slice:** the same-name chooser, the pending screen (wave and expiry), the expired and disputed messages, the askee answers (yes / dont_know / info_incorrect, `ask_expired`), the «اطلب تأكيد أقاربك» fallback, the moderator queues, and the pending-scope limits in the add sheet. The API contract is the ASSUME header of `join-verification.test.ts` plus `JOIN-VERIFICATION.md`.
  - A settings field for custom N (`family_policy.rules.claim_lineage.required`).
- **Known behaviour (accepted, but open to owner change):**
  - an empty wave still waits 7 days (W3-17);
  - for a family link, `inviterRelation` is the fixed «أحد أفراد العائلة» (W3-18);
  - `sameAs` and `setFacts` are not limited while pending.
- **Owner:**
  - merge;
  - the security-review gate (U-4).
- **Next, after WP2 part 3:** independent web acceptance tests (sonnet) on `feat/wp3-join-ui` from `feat/wp3-join`, then opus implementation, then opus privacy review.

### WP4 My relatives, completion, reminders (F5, C6, D-271): Approved design. No tests, no code.

- **Base:** extend the relation-grouped «أقارب» list (`KinSection` in `apps/web/src/tree/TreeScreen.tsx`, `GET /kin/:id`). No new page (D-271).
- **Rules:**
  - reminders hide when met and can be closed and reopened;
  - «لا توجد تذكيرات متبقية» never shows while one is active;
  - the join ratio is independent of the percent;
  - no diagnostic control (F5-02).
- **Migration:** only for the reminder state and the «اكتملت / ليس لدي» confirmations (C6), in the next free slot.
- **Reuse:** `services/api/src/profile/*`, `apps/web/src/home/needs.ts`, `KinSection` (in `apps/web/src/tree/TreeScreen.tsx`).
- **Depends on:** WP2, since the add flow is shared. Owner file rule: `profile/*` belongs to WP4.
- **Next:** after WP3 UI, starting with a sonnet inventory and independent tests.

### WP5 Platform for family apps (ADR-1/2/3): Approved design. Not started.

- **Scope:**
  - host resolution;
  - a per-host manifest with PNG 192/512/maskable icons; the general Qorbaa manifest stays unchanged;
  - an SSO handoff ticket (single-use, expiring; reuse the 057 hashed-ticket pattern and `SessionsService`);
  - host-only cookies and an origin allowlist;
  - the eligibility CTE;
  - the `VAPID_SUBJECT` fix;
  - the D-274 lock signals.
- **Blocked:** the operations part (wildcard TLS, DNS) needs a coordinated server window and owner authorisation (U-3). The code can proceed behind a flag.
- **Not verifiable here:** iOS behaviour (U-2).

### WP6 App customization and publish (F2, D-270, C7): Approved design. Not started.

- A theme layer in `design-system/tokens.json` → `packages/tokens`:
  - 8 themes that pass contrast in light and dark;
  - a custom colour either generates a passing palette or is refused with a reason.
- Wizard, with preview next to publish.
- Audited revisions and rollback.
- The label is immutable after the first install or exposure (D-274).
- No subscription text.
- **Depends on:** WP5.

### WP7 Invites, install and push in the branded app: Approved design. Not started.

- Branded `/i` and `/f`; install-first.
- Device-local subscribe and bind.
- The announcements lane, with its migration owned by WP7.
- A revoked push keeps membership.
- **Depends on:** WP5.
- **Needs:** physical Android and iOS devices on staging (U-2, U-3).

### WP8 Landing and marketing (F6): Implemented (#241)

- A carousel of six cards that pauses on focus, hover or touch (WCAG 2.2.2).
- Reduced motion is respected.
- Roving tabindex.
- **Remaining:** an axe check at 430 px, which the plan asks for but was not run.
- **Owner:** merge.

### WP9 Analytics, entitlement, launch readiness: Approved design. Not started.

- Daily metric counters (the `family_app_daily_metric` migration is authored by WP7).
- Manual entitlement.
- The FINAL-ARCH §5 physical checklist on staging.
- Full regression (TESTING §6).
- **Last in order.** It needs staging and devices.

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

## 6. Unresolved decisions (do not resolve them yourself; ask the owner)

| ID | Question | Status | Blocks | Can proceed independently |
|---|---|---|---|---|
| U-1 | **D-152 interpretation (#244).** On an import undo, a link between a kept person and an existing person is moved to the existing person's own record. If the same link already exists there, the import's copy is deleted. Before, it was deleted outright. Keep the move, or delete? | Raised to the owner; no answer | The merge of #244 | Everything else |
| U-2 | **iOS install evidence.** D-274 decides the policy: lock at an install signal OR at first exposure to members. Still open: which iOS signals are observable in practice (`appinstalled` is absent on iOS; standalone launch, SSO handoff). This cannot be verified without a physical iOS device on staging. | Policy decided; evidence open | WP5/WP6 sign-off, WP7 device acceptance | WP5/WP6 code behind a flag, using the first-exposure lock, which needs no iOS signal |
| U-3 | **Server/ops window for WP5.** Wildcard TLS, DNS, per-host routing and the `VAPID_SUBJECT` production change need owner authorisation and a coordinated window. | Not requested yet | Deploying WP5/WP7 | WP5 code and tests |
| U-4 | **Security-review gate.** Plan §"Security review": a dedicated review before WP3/WP4 merge (SSO, per-host manifest, upload). Does it apply to #246 now, or only once WP5 exists? | Not raised | The merge of #246 (possibly) | WP3 UI, WP4 |
| U-5 | **GAP-R5 residue (#223).** D-275 decides the mechanism (central AccessService plus `family_id`). Still open: (a) `same_name` returns `personId` for a hidden person (the WP2 sheet depends on it); (b) `hiddenFrom` does not span other families; (c) the stage order and which tables get `family_id` first. | Mechanism decided; details open | WP0-access stage 1 scope; WP2 F3-11 completion | WP2 part 3 apart from F3-11; WP3 UI |
| U-6 | **Production migrations 063–065 and deploy.** | Awaiting owner | Release | Nothing else |
| U-7 | **WP3 policy details** (raised in review, kept as the tests define them): an empty wave waits 7 days; the family-link inviter relation is the fixed «أحد أفراد العائلة»; who edits custom N, and from which screen. | Defaults in place | Nothing | Everything |
| U-8 | **API compatibility.** `POST /persons/:id/relatives` now requires `confirm` and a fingerprint (#242). An installed older web/Android client that saves without preview will get 400. Does an old Android shell (PR #193 stack) call this endpoint? Check before releasing #242; the owner may want a transition window. | Not raised | Release of #242 | Development |

---

## 7. Known defects and risks carried forward

- **Device and accessibility evidence:**
  - Nothing has been tested on a physical device.
  - Screen readers have not been checked.
  - WP2's review panel and WP1's new screens have not been checked visually at 320 px.
- **Performance:** WP1 has not been measured at 100k rows.
- **Merge conflicts:** expected between the stacked and parallel branches (§1).
- **Doc numbering:** `FAMILY-APPS-R1-TECH-PLAN.md` §"Data" still shows the old migration numbers 063–068 for WP5/WP7. §R is authoritative.

## 8. Agent efficiency so far (tokens reported by the tools; credit not measured)

| Role | Model | Approx. tokens per run |
|---|---|---|
| Acceptance-test authors | sonnet | 108k–243k |
| Implementers (including fix rounds) | opus | 129k–352k |
| Independent reviews | opus/sonnet | 106k–156k |
| Inventories | sonnet | 123k–132k |

Lesson: double full-suite runs (agent plus coordinator) and broad reviews were the main avoidable cost. §0 item 3 prevents them.
