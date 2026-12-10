# Handover: Family apps R1 and #234 (as of 2026-12-10)

This is the full state of the D-273 package programme, written so that another model can continue it with nothing but this file and the repository. Read `AGENTS.md` and `CLAUDE.md` first; their rules are binding. `docs/HANDOFF.md` is the general project handover, and this file is the detail for this programme.

## 1. Rules you must keep

These are the owner's standing rules, and they are binding:
- **Language:** reply to the owner in Arabic, unless he writes in English.
- **Approval:** no merge, deploy, production migration or server change without the owner's explicit approval (D-225, D-273). Never touch `main` directly.
- **Data:** synthetic data only (D-057). Never put personal data or real secrets in tools, docs or tests. Never ask for keys or passwords in chat.
- **DECISIONS.md:** append rows only, and never edit an old row. The table has 6 columns: ID | Date | Decision | Why | Source | Status.
- **Acceptance tests first** (D-273):
  - An author independent of the implementer writes the acceptance tests, and they are committed before implementation.
  - The implementer must not edit them. A real test defect is fixed in its own commit, with the intent unchanged, and documented in the PR.
  - An independent review happens before the PR is opened.
  - Never weaken a test, and never count a skipped test as passed.
- **Reuse first** (D-268): extend existing services and components, and never build parallel ones.
- **Escalate to the owner only for:** ambiguity, duplication, architectural change, a privacy, governance or permissions change, removing a function, or materially different alternatives. Use AskUserQuestion with a recommended option.
- **Do not touch:**
  - the quality factory: #238, #239 and #243 belong to Antigravity;
  - the prototype: PR #236 is frozen;
  - the Android PR stacks: #193–#217 are another work stream.
- **Testing claims:** never claim real-device testing from a Chromium run. Never claim to have run a check you did not run. Never claim credit savings you did not measure.
- **Credit economy** (owner, 2026-12-10):
  - Use cheap models (sonnet) for inventory and acceptance-test writing, and the strong model for implementation and privacy/security reviews.
  - Run the full API suite only once per package, by the coordinator; agents run only the related test files.
  - Keep agent reports short (≤250 words), and keep reviews limited to the changed files.

## 2. Where things stand

| PR | Branch | Content | Evidence | State |
|---|---|---|---|---|
| #240 | `docs/family-apps-r1-plan` | Decisions D-267..D-279, tech plan, contracts, reuse matrix, owner decision doc, this handover | docs only | Open; awaiting owner approval |
| #241 | `feat/wp8-landing` | WP8 landing carousel «ما تقدمه قُربى» | web 371/371; Chromium 320/390 light and dark; independent review fixed | Open; awaiting approval |
| #242 | `feat/wp2-add-relatives` | WP2: add relatives with preview, review then confirm; HMAC fingerprint; batch | API 461/461; web 366/366; review blocker fixed | Open; awaiting approval |
| #244 | `feat/wp1-import` | WP1 server: decision log, paged rows, plan hash, draft expiry, protected rollback report (migration 063) | API 472/472, 0 skipped; review 5 should-fix fixed | Open; awaiting approval |
| #245 | `feat/wp1-import-ui` → base `feat/wp1-import` | WP1 UI: bulk decisions with preview, undo, side-by-side comparison, defer with reason, truthful result, expiry (migration 064) | API 478/478; web 371/371; review blocker and 5 should-fix fixed | Open; stacked on #244 |
| #246 | `feat/wp3-join` | WP3 server: pending lineage claims, waves, thresholds, pending scope, same-name family, invite check (migration 065) | API 479/479 incl. W3-01..W3-26; web 356/356; review 3 blockers fixed | Open; awaiting approval |

**Merge order when approved:** #240 → #241 → #242 → #244 → #245 → #246.
- After each merge, rebase the next branch on `main` and re-run its suites.
- #242 and #246 both touch `relatives.service.ts` and `test/helpers.ts`. #244 and #242 both touch `test/helpers.ts`. Expect small conflicts.

**Before any production deploy:**
- take a database backup;
- migrations 063, 064 and 065 are additive, but each still needs the owner's separate authorisation.

**Waiting on the owner (raised, not yet answered):**
- **#244, undo of an import:** a link between a kept person and an existing person is now moved onto that person's own record, instead of being deleted. If the same link already exists there, the import's copy is deleted. This is an interpretation of D-152; the owner may ask for deletion instead.

## 3. Local set-up

- **Worktrees:** they live under `/home/user/qorbaa/.claude/worktrees/` (`fa-docs`, `wp8`, `wp2`, `wp1`, `wp1ui`, `wp3`, `wp3ui`).
  - A new session may not have them. Recreate one with `git worktree add -b <branch> .claude/worktrees/<name> origin/<base>`.
  - Then symlink `node_modules`, `services/api/node_modules` and `apps/web/node_modules` from the main checkout, plus each `packages/*/node_modules` and `packages/*/dist`.
  - These paths are excluded in `.git/info/exclude`.
- **PostgreSQL 16:** start it with `pg_ctlcluster 16 main start`. Role `qtest`/`qtest`, database `qorbaa_test`; the database name must end in `_test`.
- **API, from `services/api`:**
  - tests: `TEST_DATABASE_URL=postgres://qtest:qtest@localhost:5432/qorbaa_test node ../../node_modules/vitest/vitest.mjs run [files]`. The full suite takes about 7–8 minutes. Never run two suites at once, because they share the database.
  - types: `../../node_modules/.bin/tsc --noEmit -p .`
- **Web, from `apps/web`:**
  - tests: `node ../../node_modules/vitest/vitest.mjs run`
  - types: `../../node_modules/.bin/tsc -p tsconfig.json --noEmit`
  - design-system check: `node scripts/check-design-system.mjs`
- **GitHub:** `gh api` REST only, because GraphQL and the `gh pr` commands are refused.
  - Create a PR with `gh api repos/agenticfactory15/qorbaa/pulls -f title=… -f head=… -f base=… -F body=@file`.
  - Follow the repository's PR template headings.
- **Commit trailer:** end commits with:
  ```
  Co-Authored-By: <model> <noreply@anthropic.com>
  Claude-Session: <session url>
  ```
- **PR body:** end it with the Claude Code generated line and the session URL.

## 4. Migration registry

`docs/architecture/FAMILY-APPS-CONTRACTS.md` §R holds the registry.
- **Taken:**
  - 063 WP1 (#244);
  - 064 WP1 UI (#245);
  - 065 WP3 (#246).
- **Next free number:** 066. Re-check against `main` and the open PRs before you use it.
- **Stale numbers in the tech plan:** `FAMILY-APPS-R1-TECH-PLAN.md` §"Data" lists 063–068 for WP5 and WP7. Those numbers are not valid any more. The plan itself says numbers come from the registry, so WP5 and WP7 take the next free numbers.

## 5. What is left, in order

### 5.1 WP3 UI slice (next)
- **Branch:** `feat/wp3-join-ui` already exists. It is stacked on `feat/wp3-join`, has no commits of its own and is not pushed. Worktree: `wp3ui`.
- **Step 1, acceptance tests (sonnet, independent author):** `apps/web/src/__tests__/JoinVerification.test.tsx`. An earlier author was stopped before writing anything. The brief is to cover:
  - the D-276 same-name chooser: list the families, then «انضم» sends `familyRef`, and «عائلتي غيرها» sends `differentFamily:true`;
  - the pending screen: «علاقتك بالعائلة تحت التأكيد», the wave and its Umm al-Qura expiry date, what the user can do meanwhile (spouse and children only, D-272), and never who answered;
  - the `expired_unlinked` and `disputed` messages: no blame, contact the moderator, and the app never decides lineage;
  - the askee side: «نعم أعرفه» / «لا أعرفه» / «المعلومات غير صحيحة» → `yes` / `dont_know` / `info_incorrect`; a 409 `ask_expired` shows «انتهت مدة هذا الطلب»; `inviteContext.inviterRelation` is shown as text with no inviter name;
  - the invite fallback: the button «اطلب تأكيد أقاربك» calls `relatives-confirm`, and the check question follows `checkWith` (grandfather / mother / father, D-279);
  - the moderator queues: «طلبات متنازع عليها» and «طلبات لم تُؤكَّد», where a masked woman appears as «كريمة» with her relation only;
  - the add-relative sheet while a claim is pending: it offers only husband, wife, son and daughter, and explains a 403 `pending_scope`.
- **The API contract:** the ASSUME header of `services/api/test/join-verification.test.ts` and `docs/product/JOIN-VERIFICATION.md` (both on #246).
- **Step 2:** implementation (opus), then an independent review (opus, privacy-focused), then a PR with base `feat/wp3-join`.
- **Also open in WP3:**
  - a settings field for the custom threshold N (`family_policy.rules.claim_lineage.required`, 1–3);
  - the plan says a dedicated security review comes before WP3/WP4 merge (SSO, per-host manifest, upload). That is mostly WP5, but confirm it with the owner before merging #246.

### 5.2 WP4: My relatives, completion, reminders (F5-03…F5-06, contract C6, D-271)
- **Base to extend, with no new page (D-271):** the existing relation-grouped «أقارب» list (`KinSection` in `TreeScreen.tsx`, `GET /kin/:id`).
- **Reminders:**
  - they hide on their own once met, and can be closed and reopened;
  - «لا توجد تذكيرات متبقية» is never shown while one is active;
  - the join ratio is independent of the percent;
  - there is no diagnostic or playground control (F5-02).
- **Migration:** only for what cannot be derived, i.e. the closed/reopened state and the «اكتملت / ليس لدي» confirmations (C6). Use the next free slot.

### 5.3 WP0-access (D-275)
- A central `AccessService` answering six predicates:
  - visibility;
  - kinship;
  - verified lineage;
  - family-service access;
  - admin/financial rights;
  - app eligibility.
- It also provides SQL fragments.
- About 70 "same component" call sites move to it, in tested stages. Family-service rows get `family_id` and a backfill.
- **No component splitting.** This is architecture-sensitive, so keep each stage small with full regression.

### 5.4 WP5: Platform for family apps (ADR-1/2/3)
- **Scope:**
  - host resolution;
  - a per-host manifest with PNG 192/512/maskable icons;
  - SSO handoff ticket, single-use;
  - host-only cookies and an origin allowlist;
  - the eligibility CTE;
  - the `VAPID_SUBJECT` fix.
- **Address lock (D-274):** the address locks at the first install signal OR at the first exposure to members (first invite or first non-admin visit).
- **Ops:** wildcard TLS and DNS are server changes. Build them behind a flag. Do not change the server without a coordinated window and the owner's authorisation.

### 5.5 WP6: App customization and publish (F2-01…F2-07)
- Theme token layer (D-270): 8 themes that pass contrast in light and dark; custom colours either produce a palette that passes, or are refused with a reason.
- Wizard, with the preview next to publish.
- Revisions and rollback, audited.
- The label is immutable after the first install.
- No subscription text.

### 5.6 WP7: Invites, install and push in the branded app
- Branded `/i` and `/f` links; install-first.
- Device-local subscribe and bind.
- The announcements lane.
- A revoked push keeps membership and shows the re-enable path.
- **Physical devices:** these need real Android and iOS devices on staging, and cannot be claimed from a simulator.

### 5.7 WP9: Analytics, entitlement, launch readiness
- Daily metric counters.
- Manual entitlement.
- The FINAL-ARCH §5 physical-device checklist on staging.
- Full product regression (Testing §6).

## 6. Known gaps and risks carried forward

- **WP2 (#242):**
  - `same_name` returns `personId` for a hidden person. This predates the PR and needs the owner via #223.
  - An ambiguous match can count a hidden person.
  - `hiddenFrom` does not cover other families.
  - The outcomes `needs_approval` and `possible_family_not_person` are not emitted.
  - The review panel has not been checked visually at 320 px.
- **WP1 (#244 / #245):**
  - 100k-row performance was not measured; the fixes came from reading the code.
  - «اعرض المزيد» server paging is effectively unused, because plan lists are complete.
  - N3 (keeping the status region mounted) conflicts with acceptance test U1.
- **WP3 (#246):**
  - A wave that asks nobody still waits its 7 days, as acceptance test W3-17 requires.
  - For a family link, `inviterRelation` is the fixed text «أحد أفراد العائلة», as W3-18 requires a string.
  - `sameAs` and `setFacts` are not limited while a claim is pending, because they add no lineage.
- **Not checked anywhere in this programme:** screen-reader output, and real devices.

## 7. Agent efficiency so far (tokens reported by the tools; credit not measured)

| Role | Model | Approx. tokens |
|---|---|---|
| Acceptance-test authors (WP2, WP2 UI, WP1, WP1 UI, WP3 ×2) | sonnet | 108k–243k each |
| Implementers (WP1, WP1 UI, WP3, including fix rounds) | opus | 129k–352k per round |
| Independent reviews (WP2, WP1, WP1 UI, WP3, WP8) | opus/sonnet | 106k–156k each |
| Inventories (WP1, WP3) | sonnet | 123k–132k |
