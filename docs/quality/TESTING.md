# Testing

## 1. Prototype test suites (`tests/`)

The test commands are listed in `AGENTS.md` §5. This file explains what each suite does and how far its results can be trusted.

| Suite | Script | What it proves | Limits |
|---|---|---|---|
| Logic | `statetest.js` | Every screen's logic runs. Every handler is pressed two levels deep. Every template hole resolves. | Runs in Node. Doesn't render. |
| Links | `audit.py` | No broken links, dead buttons or unlisted screens. | Static analysis. Flags "unreachable" for screens reached only via data links (Reconnect). |
| Layout | `overflow.js` | Content fits each screen's fixed height (no clipped bottom). | Checks the initial state only. |
| Clicks | `clicktest.js` | Real Playwright clicks on every link, button and input. Second-level controls revealed by a click are clicked too. | Uses the simplified renderer `runtime_live.js`. |
| Journeys | `scenarios.js` | 51 end-to-end user journeys: typing, clicking, checking what the user sees, and checking links. | Simplified renderer. |
| Accessibility | `a11y.js` | axe-core 4.10.2, WCAG 2.1 A/AA. Touch targets under 24 px. Text under 12 px. | Automated checks only; no screen-reader session. |
| GED check tool | `gedcheck.js` | `tools/gedcom-check` on a synthetic file: counts shown, errors found, no names shown, no network requests, pseudonymised copy hides names and keeps structure. | Synthetic fixture only. |
| Real runtime | `realtest.js` | Boot, layout, clicks and journeys on the **actual Design runtime** (`dc-runtime.js`) with real fonts. | Needs the runtime file (below). |

### Running the real-runtime suite
1. Get `artifact-type/dc-runtime.js` from the published Design artifact. In a Claude session, read it with the Artifact tool. The file is not committed here, because its licence belongs to the Design artifact type.
2. Copy `prototype/project/*.dc.html` into a folder, then save the runtime there as `support.js`.
3. Copy the fontsource folders into `<folder>/fonts/`, then serve the folder with `python3 -m http.server 8765`.
4. Run `node realtest.js <folder> all`. You can also pass `boot`, `click` or `journeys`; after `click` you may list screen files to limit the run.

## 2. Latest results (prototype v27, 2026-11-12)

| Suite | Result |
|---|---|
| Logic | 30/30 files |
| Links | 0 broken, 0 dead, 0 unlisted |
| Layout | No overflow |
| Journeys, simplified renderer | 51/51, 0 page errors |
| Journeys, real runtime | 51/51 |
| Real runtime boot and layout | 29/29 screens, no errors, no clipping, no side overflow |
| Real runtime clicks (changed screens) | 76 controls, 0 flagged |
| Accessibility | 0 axe violations on all screens |

### Family apps R1 interactive prototype (PR #236, approved under D-267)
- **Suite:** `prototype/family-apps-r1/tests/walk.cjs`, Playwright on Chromium.
- **Coverage:** 61 scenarios. They cover the journeys, light, dark and phone widths (320/390/430), and negative cases.
- **Failure rules:** the run fails on any page or console error, and on an empty run.
- **Final result:** 61/61 PASS, exit 0, on build `index-hx418tAc.js`. Commits 26602bc and later on `prototype/white-label-r1`.
- **Limits:** this is a simulation in Chromium, not real devices or the real API. It is UX evidence only, not evidence that the product works (D-267). Product acceptance tests come from the test factory (#238 / PR #239).

## 3. Not verifiable here (state this in every report)
- Opening WhatsApp on a phone. The `wa.me` format matches WhatsApp's official documentation, but the network blocks wa.me in the test environment.
- Behaviour on physical phones and screen readers (VoiceOver, TalkBack).
- Clipboard behaviour inside the claude.ai Design frame, which depends on browser permission.
- Any backend behaviour. The prototype has none: no persistence, no SMS, no push, no bank.

## 4. Production testing strategy (summary)
See `docs/architecture/SOLUTION-ARCHITECTURE.md` §7 and `docs/architecture/VALIDATION-PLAN.md`. Highlights:

- **Spikes first:** kinship (A), tree rendering (B) and the iPhone PWA journey (C), each with pass/fail criteria and a results file.
- **Policy test matrix:** data type × audience × relation state (confirmed, unconfirmed, disputed, pending, blocked). It is the merge gate for any change touching visibility.
- **Kinship reference set:** at least 200 hand-verified cases, 100 % correct, including multiple relations, divorce and milk kinship.
- **Mahram rule-table tests:** every row, including `needs_confirmation`, once the owner approves the definition.
- **No stale permissions:** randomised edit sequences with a permission check after each.
- **Log scrubbing test:** no personal data in anything sent to operations agents.
- **Calendar pins:** 1 Jumada II 1448 = 2026-11-11; 1 Rajab 1448 = 2026-12-10.
- **Import reconciliation:** a dry run, then a 100 % count and relation match, and a tested rollback.
- **E2E journeys:** Playwright on the PWA for the MVP v3 journeys (UX-SPEC §8 and §2 column «MVP v3.0»); deferred screens are not ported; axe on every screen.
- **Built so far:** personal invitation steps 1–3: 7 API tests on a real PostgreSQL in CI, 5 web flow tests.
- **Synthetic data only** in development, CI and spikes (D-057).

## 5. MVP v3.0 acceptance tests (merge gates for each feature)

Each line is a test to write with the feature; synthetic data only. IDs refer to `SPEC.md`.

| Area | Test |
|---|---|
| Invitations (FR-002, 094) | Expired, used, declined and locked links refused; a link never reveals the stored father's name; bulk invitations capped at 50 a day; a deceased person cannot be invited; nothing private before verification. |
| Sign-in (FR-004, D-084, D-088) | Google `sub` unique; email verified before use; wrong passwords rate-limited; reset link single use and ≤ 1 h; a second account cannot take the same person; recovery link + father's name restores access; signing in never changes verification. |
| Claim (FR-008, D-071) | «هذا أنا» on a record attaches one account to one record after confirmations; a claim on a record with an account is refused; no tree is merged. |
| Tree and kinship (FR-010–014, 026) | Kinship reference set (paternal, maternal, marriage, divorce, milk, multiple paths, M4 with and without a shared child) 100 %; a wrong parent link reverted restores the graph exactly; sensitive edits grant nothing while pending. |
| Family moderator (FR-095, D-070, D-085) | The family's creator is moderator first; hand-over and super-admin change leave exactly one active moderator; the moderator can hide and restore reported content with a reason; he cannot approve or block ordinary tree edits; he cannot confirm a sensitive lineage change on his own; every action audited. |
| Lineage card (FR-024, D-075) | A path with any unconfirmed, disputed or pending link cannot be shared or copied; a skipped generation is impossible. |
| Feed and occasions (FR-030–034, 097) | Audience enforced on feed, links, comments and notifications; news about a person waits for consent; an occasion has a date and place and no RSVP; the WhatsApp text equals the preview and leaks nothing beyond the audience. |
| Relative's page (FR-040) | Private notes are invisible to everyone else (including admins) and never appear in search, shares or notifications; call and WhatsApp appear only when the phone audience allows. |
| Privacy (FR-070, 076–078, 099) | Policy matrix: data type × audience × relation state × block; the women-only audience is never offered to men; search hides what the viewer may not see; unregistered persons show name, father and position only. |
| Deceased page (FR-098) | Entries are attributed; an objection hides an entry until reviewed. |
| Ihsan (FR-060–065, D-073, D-082) | With the fund not `enabled`, every Ihsan endpoint returns nothing and the tab is hidden; a referral is unreadable until the subject consents; withdrawal deletes the narrative; each of the four donor-visibility options is honoured, and with «لا يظهر لأحد» the treasurer's screens and exports show only the anonymous code; opening the hidden link needs two people and is audited; no endpoint accepts card or bank credentials. |
| Notifications (FR-035, 036, 100) | Push payloads carry no personal data; category switches stop pushes but not the inbox; permission re-checked on open. |
| GEDCOM import (FR-093) | Fixtures G1–G14 of `docs/product/GEDCOM-IMPORT.md` §6. |
| Data rights (FR-075) | A data request from feedback reaches the admin console and is logged with its deadline. |

## 6. Product-wide regression entry point

Start with the [requirements traceability matrix](REQUIREMENTS-TRACEABILITY.md), its [scenario catalogue](REGRESSION-SCENARIOS.md) and the [pinned baseline and gap report](BASELINE-219.md). [#219](https://github.com/agenticfactory15/qorbaa/issues/219) is the owner-approved source for this policy. Existing CI, release, visibility and security gates remain in force.

### Select verification before implementation

1. Identify the requirement, decision and scenario IDs and the applicable candidate release, platform and flags. Record the behavior added, changed or removed, including any newly accepted deferred scope.
2. Trace reach through shared authorization, identity/session state, API contracts, data writes and reads, migrations, queues, provider boundaries, caches and flags. Start with the dependency table below and verify the actual call and data paths. A changed filename alone is insufficient.
3. Form a union of targeted cases, impacted dependency cases, the applicable product smoke and any mandatory gate cases. Escalate when the impact cannot be bounded or a full-regression trigger applies. Document the scenario IDs selected and explain exclusions, dependencies, and unresolved risks.
4. Run the union once per verified commit, environment and configuration. Label each result with all satisfied levels. Record command, exact commit and merge/head where relevant, UTC time, OS/browser/device, fixture and flag profile, duration, result and evidence location. Reuse evidence only when those inputs and covered assertions match and independence or gate requirements allow it.
5. Distinguish `passed`, `failed`, `skipped`, `blocked` and `not run` per selected case. Record blockers and residual risk. Unknown implementation is an audit action. Material gate exceptions require explicit owner approval with rationale, scope, compensating checks and expiry or recheck condition.

| Level | When to select | Expected evidence |
|---|---|---|
| 1 Targeted | Every behavior change | Detailed positive, negative, boundary, error/retry and role cases for changed behaviors. Prefer low-level deterministic assertions when they cover the contract. |
| 2 Impact-based | Shared dependency or cross-module contract can change | Direct and indirect dependent features, such as authorization/visibility, notification fan-out, leaderboard aggregation, shared relationship graph, stored-data compatibility or an integration's error paths. |
| 3 Product-wide smoke | Behavior-changing PR and applicable release gate | One small representative scenario per major capability. Use the smoke checklist in the catalogue. Bounded unrelated domains get smoke only unless their own mandated gates apply. |
| 4 Full regression | Major release; significant shared architecture or infrastructure; broadly affecting identity, authorization or integrity; uncertain or unbounded impact; owner request | All applicable implemented scenarios plus changed/new candidate acceptance cases at the required depth. Keep protected gates, include manual/device/provider/operations cases where applicable, and list missing evidence explicitly. |

| Interface to trace | First downstream checks |
|---|---|
| Session, account recovery, identity and membership | Join and invites, own/other account boundaries, tree and search views, content, games, fund operations, push/inbox, cache, logout, expiry and revocation. |
| Genealogy, relationship status and family policy | Tree, imports/exports, privacy/mahram, relative finder, audiences, moderation, gather targeting, family statistics, restoration of prior facts. |
| Stored state, feature gates and migration | Old and new records, flags off/on, version interoperability, pending/retry/rollback, operator evidence and public entry points. |
| Publish, notification and sharing | Feed visibility, moderation and withdrawal, inbox state, consented delivery, off-by-policy behavior, link/preview/cache access, declined or inactive subscription. |
| Shared UI, date or score calculation | RTL/accessibility layout, device entry/back, game timing/boundaries, leaderboard time windows and dependent challenge paths. |

**Example — isolated game scoring.** Exercise FR-101 formula, completion threshold, retry/idempotence, stored-history and ranking cases in the catalogue. Include affected leaderboard and challenge/notification cases if score changes their inputs or delivery. Run representative tree, publishing and fund smoke where applicable. Omit detailed unrelated post audience, copy and device variants because the score does not feed those paths. Keep always-run CI gates.

**Example — shared authorization.** Treat changes to global identity, session, membership or access guards as a full run when broad impact exists. Include cross-family and stale/revoked session cases, invite expiry/recovery, pending governance effects, direct-link and export privacy, role separation and negative fund access, cached/offline access and notification recipient/permission checks. An unavailable device or provider stays blocked and visible at the gate.

**Cost.** Preserve inexpensive broad unit/API/integration CI coverage. Share deterministic synthetic fixtures safely, isolate databases per suite, and parallelize independent jobs only when resources allow. Prefer contract coverage over duplicate browser assertions, keeping real cross-layer, device and provider checks where the integration is the risk. Estimate relative effort before selection and record measured duration/resource use afterward. Do not skip critical checks for cost.

### Commands and fixture safety

- Application unit/API/integration. Use Node 22, the pinned pnpm workspace version, `pnpm install --frozen-lockfile`, then the package builds and `pnpm test` in [Foundation](../../.github/workflows/foundation.yml). For targeted CI-equivalent API tests use the API workspace with `pnpm --filter @qurba/api exec vitest run test/<file>.test.ts`. Provide a fresh disposable PostgreSQL 16 `TEST_DATABASE_URL` on loopback following Foundation. For web use `pnpm --filter @qurba/web exec vitest run src/__tests__/<file>.test.tsx` or the actual extension from the catalogue.
- Real synthetic full-app browser gates. Follow [acceptance README](../../ops/acceptance/README.md) for isolated loopback API/web, unique disposable `gov_e2e` databases, Playwright/Chromium and output directories. Use `node --test ops/acceptance/*.test.cjs` for the report contracts, then `node ops/acceptance/e2e-run.cjs integrated` and `node ops/acceptance/e2e-run.cjs founder` as required by [release acceptance](../../.github/workflows/release-acceptance.yml). The hosted gate determines applicability and requires both evidence reports where applicable. A smoke subset never substitutes for it.
- Prototype commands are in §§1–3 and [AGENTS.md](../../AGENTS.md#5-tests-run-from-tests). Prototype-only tests verify reference experience; they cannot certify persistence, authorization, provider integration or release behavior.
- Operations checks. Use the isolated fixture procedures in [Backup and Restore](../operations/BACKUP-AND-RESTORE.md) and Foundation. Run Python/Docker checks against a disposable fixture, using a local Docker socket for the ACL restore case. Never run maintenance scripts against a live service for regression. An isolated ACL rehearsal and evidence of an off-host restore, recovery point and recovery time are distinct.
- Physical/manual/provider. Use the synthetic checklist in the [catalogue](REGRESSION-SCENARIOS.md#manual-and-cross-platform-scenarios). Start with candidate build identity, device/OS, installation state and test roles. Verify clean/upgrade/re-entry, denied permission and revocation, browser fallback and app-link handoff where applicable. Keep providers disabled unless a specifically authorized test environment can be isolated. Keep public artifacts free of account, family and invitation secrets.

### Promote accepted features

Approved future, deferred and inactive-gated requirements live in the canonical specification with scenario references or explicit gaps. Exclude their unbuilt/inactive behavior from the current execution set. Verify safe disablement where a gate exists. For partial requirements select the implemented slices and retain the gap for the remainder. Candidate-release acceptance adds newly committed requirements, even when the previous main kept them out. After acceptance, record the implementation evidence and exact commit and promote the applicable scenarios. Keep approval, release applicability, implementation, coverage and execution outcome independent.

Every behavior-changing change updates the affected canonical requirement/decision links and scenario mappings in the same PR. Keep exact executable source references in the catalogue and evidence with the PR or release, using the matrix rather than rewriting the requirement or copying test steps. The independent reviewer challenges scope, dependencies, negative cases, operational limits and uncovered risks before acceptance. Follow the PR template for the evidence and selection record.

### Maintaining the index

Keep [SPEC](../product/SPEC.md) and the decision log authoritative for behavior and approval. Keep the exact assertion, fixture and expected result in the test source. The scenario catalogue is the one maintained case-to-requirement/component mapping. Its RTM back-links are a view. Retain stable case and clause IDs when files move. Link important boundary clauses to exact representative evidence, without pasting assertions or keeping an additional full cross-matrix.

For a changed test, list the declarations in the changed files, compare the exact file/name pairs with the catalogue, and edit only affected rows and clause witnesses. A static check can use the workspace's existing TypeScript parser for JS/TS declarations and small text extractors for Python/manual and existing dynamic browser gates. Extract IDs and local links from Markdown, then check uniqueness, requirement/parent validity, reverse edges, relocated references, and file existence at the pinned revision. Enumerate parameterized fixtures separately from declaration counts. [P1 follow-up F-01](https://github.com/agenticfactory15/qorbaa/issues/229) tracks a small pilot for stable scenario IDs, generated indexes and counts, and static link validation with existing tooling. Running product scenarios is a separate action.
