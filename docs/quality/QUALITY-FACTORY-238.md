# Qorbaa Quality Factory & Comprehensive Regression Validation (#238)

## Independent review — successor to the 74df922 evidence

The original results below are historical for Antigravity's exact head. This section governs interpretation of the successor factory. Report actual commands, exact candidate, and outcomes in the follow-up PR. Product-package acceptance remains the responsibility of the independent test author and owner on each package PR.

| Finding on `74df922` | Factory correction | Independent boundary |
|---|---|---|
| A partial JSON with one green assertion, a caller-supplied SHA, or a dirty override could pass the strict gate. | Strict gate accepts only a factory v3 receipt, recomputes the required plan from the trusted exact base and clean checkout, matches full SHA, scope/plan, runtime configuration and each command, and verifies recorded runner evidence. | The checked-out code and CI/job producing the receipt must be trusted; local JSON is not a signed attestation. Independent or manual approval is never implied. |
| First textual pnpm summary hid further workspaces, and E2E did not have to produce evidence from the factory's perspective. | Workspaces run individually with structured reporter evidence. Named test files and catalogue assertions are matched. Browser suites must produce fresh, exact summaries; integrated additionally matches all 26 names. | An unmatched, skipped, blocked, unsupported, or absent result fails the automated gate. Physical-device, real providers and manual approval are separate. |
| Removing an ID from `criticalRequirements` removed the protection; some planned contracts were absent. | Every canonical requirement must have a functional link or explicit gap. The existing map now links #234/#236/#237 and [#240](https://github.com/agenticfactory15/qorbaa/pull/240), C0–C8, F1–F6 (including subclauses), WP1–WP9 and D-267–D-275. | Candidate branches #241/#242 and the #236 mock have no runtime credit on the factory tree. D-274 and D-275 settle Q5/Q6. SA5 timing details, grace terms and future package test assertions remain open. |
| Directory whitelist missed access-sensitive code, and HTTP/SQL counts masked missing assertions. | Scan all API controllers anywhere under API source and inventories of component/access consumers. Each security cell has named scenario IDs, outcome boundaries and linked gaps. | Inventory is a change detector, not proof of coverage. PERM-01–07 still have open scope, including #223, #225, #224 and #228. C0 visibility, kinship, verified lineage, service access, admin/finance and app eligibility must be reviewed separately. |
| PG runner trusted DSN text and interpreted any failure as a detection. | Refuse inherited DSNs. Provision a unique loopback PG16 cluster with a random role/database, verify SQL version and cluster identity before execution. Require the same named suite on baseline/mutant/restored and the expected failing assertion/signature. Verify committed file bytes restored and stop the owned cluster. | F-INJ-6 uses the existing founding test plus the shared undo code to probe paternal ancestor retention; ordinary import `kept > 0` and aid/fund preservation remain #224. A compile, transport or database setup failure is inconclusive. |
| Test-generation language overclaimed independence, and running the test rewrote its own evidence. | Pairwise compares against the committed artifact and fails on drift. Match known factor tuples to existing IDs. Kinship filtered-input test is behavioral invariance using the same engine. | Cycle termination is not server-side cycle prevention. HO-01–03 exercise sibling helpers and selection only (WP3/WP5/WP7); FORB-01–04 are generator constraints (C0, WP3/WP7), not direct authorization tests. Pair reduction is not measured savings. |

### Operating procedure using the current CI and acceptance flow

1. Use the exact trusted PR base from the GitHub event and a clean candidate checkout. Run `pnpm trace:check` and `pnpm matrix:check` on requirement/test deltas. Add an assertion to the single map or record a linked gap. Generate reports explicitly and review their diff. F1.3, protected workflows and branch rules are unchanged.
2. Preview impact with `pnpm verify --changed <40-character-base-SHA>`. Set a non-secret `QORBAA_VERIFY_PROFILE` for the actual runner/settings, then execute `pnpm verify --changed <same-base> --run --out <fresh-external-path>`. Add `--full` to both execution and validation where required. Keep configured test fixtures disposable and distinct: `TEST_DATABASE_URL` for API tests, `QORBAA_E2E_DATABASE_URL` and `QORBAA_E2E_FOUNDER_DATABASE_URL` for two separate fresh `gov_e2e` databases. Preserve the isolation checks in existing acceptance commands.
3. Run `pnpm trace:gate --results <receipt> --base <same-base> --expected-config <profile>` under the same runner configuration. Reject missing/blocked/skipped evidence and missing base. An exact-head diagnostic with manually supplied changed files can guide development, but is not the PR integrity gate. Shared access/identity/import/data changes or uncertain impact must escalate according to the existing plan and review rules.
4. Keep the branch's current GitHub jobs mandatory. A later opt-in change to an existing scoped foundation job can attach clean candidate evidence and invoke the gate under its vetted fixture configuration. It should start with trace/matrix checks for affected paths, reuse existing suites rather than rerunning them, and retain current browser/provider gates. Protected workflow, branch policy or F1.3 changes require owner approval. Record independent adequacy, physical/device/provider or other manual acceptance separately.
5. Claude's WP acceptance authors should add stable existing requirement or clause IDs to independently authored tests, keep negative and persisted-state assertions through API changes, update the single map as tests land and share receipt conventions. Continue packages that already satisfy their gates. Each testing session uses its own PG cluster/database and never reuses active sessions or connections from another agent.

For the four isolated mutation probes, from a clean dedicated worktree provide `QORBAA_PG16_BIN` (absolute directory of trusted PG16 binaries) and run `node tools/trace/pilots/pg16-fault-injection.mjs --out <fresh-external-path>`. Unset inherited DB URLs. Install locked workspace dependencies and build shared dependencies first. The receipt contains no connection credentials. Review the exact named failure and restoration rather than the command exit alone.

**Pinned `main` baseline:** `53e21ed0` (includes merged `#232` fail-closed CI, `#222`/`#219` canonical baseline, `#221`/`#220` architecture, `#235`/`#234` family-building decisions `D-263`–`D-266` & `FB-AC01`–`FB-AC16`).
**Reused prior artifact:** Closed unmerged PR `#231` at exact head `2158eda45fece8937a1218c35af986ea86171052` (no rejection rationale was recorded in GitHub; selectively ported `tools/trace/*` and `docs/quality/trace-map.json` onto current `main`, preserving `AGENTS.md`, `CLAUDE.md`, workflows, and `CODEOWNERS` untouched).
**Read-only UX snapshots:** PR `#237` draft owner UX package (`66dfe6ea3db49b6090bce5811cfb1af0ef93a940`, `UX01`–`UX37`), PR `#236` Claude interactive prototype (**latest snapshot `94d16518c02374542279b2188e7f26fb50ebcd47`**, updated `2026-12-10T06:10:08Z`, synthetic HTML only — not production evidence; Claude's branch untouched).

---

## 1. Unified Traceability Delta: `#234` (`FB-AC01`–`FB-AC16`) & `#237` (`UX01`–`UX37`)

Single authoritative mapping: `docs/quality/trace-map.json` (`136` canonical requirements, `158` clauses = `105` baseline + `16` `#234` `FB-AC01`–`FB-AC16` + `37` `#237` `UX01`–`UX37`, `1,055` mapped scenarios across `160` files, `0` `#L` anchors, `0` errors, `0` warnings; skipped-test & critical-requirement link-deletion guards active). Clause-level coverage is generated into `docs/quality/TRACEABILITY-GENERATED.md`, and the generatable permission matrix into `docs/quality/PERMISSION-MATRIX-GENERATED.md` (`14/14` live sensitive controllers monitored via `pnpm matrix:check`).

| `#234` / `#237` Scope | Canonical Mapping & Supersessions | Current Code / Test Status | Execution / Adequacy State | Gap / Ticket |
| --- | --- | --- | --- | --- |
| `FB-AC01` (`D-263`, `A01`/`A06`/`GAP-R5`), `UX12` | Clarifies `D-047`, `FR-076`, `FR-094`, `FR-116`–`135` | Partial (`cross-family.test.ts`, `policy.test.ts`); 25+ `component_id` services not yet enforcing R1 non-lineage boundary | `planned_r1_unimplemented` + PG16 required | `#223` (P0) + R1 tech plan (`GAP-R5`) |
| `FB-AC02`–`FB-AC04` (`D-263`/`D-264`), `UX10`–`UX12` | **Supersedes `D-169` final sentence**; clarifies `FR-006`, `FR-008`, `FR-019` | Partial (`join.test.ts`, `invites.test.ts`); `/f/:slug` existing non-lineage lookup & personal scope not yet implemented | `planned_r1_unimplemented` | New R1 acceptance suite (pre-impl) |
| `FB-AC05` (`D-263`, `A04`/`GAP-R3`), `UX10` | **Amends `D-052`, `D-153`**; clarifies `FR-002`, `FR-004`, `FR-076` | Partial (`invites.test.ts`, `join.test.ts`); `checkNames()` empty-return bug & men/women free-text verifier pending | `planned_r1_unimplemented` | `#223` / R1 auth acceptance |
| `FB-AC06`–`FB-AC08` (`D-263`, `GAP-R1`/`GAP-R2`), `UX13` | **Amends `D-052`, `D-153`**; aligns with `#152` governance | Model-verified in `property.pilot.test.mjs`; server 2-wave/7d TTL/atomic-lock not yet implemented | `planned_r1_unimplemented` | New R1 governance-claim suite |
| `FB-AC09` (`D-264`, `B02`/`D10`), `UX01`–`UX04`, `UX14` | Clarifies `FR-006`, `#154`, `#218`/`D-262` | Founder journey tested (`e2e-founder-154.cjs`); R1 dual CTAs & branded welcome pending | `planned_r1_unimplemented` | R1 browser acceptance |
| `FB-AC10`–`FB-AC12` (`D-265`, `C01`–`C04`/`GAP-R4`), `UX20`–`UX25` | Clarifies `D-169`, `D-171`, `FR-013`, `#164`/`#165` | 9 relations partially covered (`relatives.test.ts`); split-outcome bulk (`GAP-R4`) model-verified in `property.pilot.test.mjs`, server unimplemented | `planned_r1_unimplemented` | R1 relatives acceptance |
| `FB-AC13`–`FB-AC16` (`D-266`, `D01`–`D10`/`GAP-R6`), `UX26`–`UX30` | Clarifies `D-077`, `D-079`, `FR-093`, `FR-106` | Core GEDCOM/Excel tested (`imports.test.ts`, `founding.test.ts`, `@qurba/gedcom`); 14d draft TTL, >500 pagination, plan-hash commit guard pending | `planned_r1_unimplemented` | `#224` (P0) + R1 import suite |
| `#237` `U05` (`UX15`–`UX19`: Branded App, Address Lock, Console, Announcements) | Maps to `FR-116`–`FR-135`, `D-253`–`D-262` | Architecture `E1`–`E4` feasibility only; production `family_app*` & address lock unimplemented | `planned_r1_unimplemented` | `#227` (device/push) + R1 app suite |
| `#237` `U08`–`U09` (`UX31`–`UX35`: 13-Item Completion, Reminders, Setup) | Extends `FR-013`, `#154` (proposed `FR-141` if canonicalized) | Weighting/zero-denominator model-verified in `property.pilot.test.mjs`; server/UI unimplemented | `planned_r1_unimplemented` | Owner confirmation for canonical ID |
| `#232` CI Fail-Closed Gate (`ops/acceptance/foundation-scope.test.cjs`) | Internal CI/safety invariant (`NFR-020` support) | 7/7 tests mapped (`SC-FSCOPE01`–`07`), live-verified & fault-injected (`F-INJ-7`) | `passed` (local Node) | Closed in `#232` |

---

## 2. Critical Permission Matrix (§3A — Full Security Cells, Never Pairwise-Substituted)

Proves `hide UI != deny API`. Every cell requires server-side enforcement + negative status (`401`/`403`/`404`) + persistent DB verification.

| Actor × Verification State | Family / App Surface | Resource / Action | Access Surfaces | Expected Server Outcome | Current Evidence & Uncovered Cells |
| --- | --- | --- | --- | --- | --- |
| Unauthenticated visitor | General or Branded App | Private person/profile/tree/export/API | API, direct link, search, cache | `401`/`403`; preview leaks 0 private names/small counts; SW caches shell only (`D-259`) | `policy.test.ts` (API); **Gap:** SW offline cache & preview leak matrix (`#223`, `#228`) |
| Non-lineage relative (`A01` — daughter's child, spouse, maternal sibling, in-law, milk) | Inviting Family M / Branded App M | M's full tree, fund, admin, decisions, branded app home, announcements | API (25+ services), direct link, UI, search, export, notification | `403` on M lineage/fund/admin/app; ONLY `D-047` (≤4th degree + approved in-law/milk + privacy/blocks) allowed | `cross-family.test.ts` (10 tests, 10 neg); **Gap:** 25+ `component_id` services + branded app denial (`#223`, `FB-AC01`) |
| Pending lineage claimant (`pending_confirm` / `disputed` / `expired_unlinked`) | Inviting Family M / Branded App M | M family resources, app eligibility, personal scope additions (`A10`) | API, UI, push binding | `403` on M lineage/app; personal scope spouse/children allowed (`A10`); `SA1` push not bound to M | **Uncovered (R1 unimplemented):** `FB-AC06`–`FB-AC08` |
| Blocked / restricted / revoked member or demoted moderator | Own or Former Family | Stale UI mutation, cached link, pending governance vote, export | API, direct link, stale UI, notification | `403` immediately after scope loss/restart; stale UI cannot commit; push unsubscribed | `edit-restrictions.test.ts`, `governance-state-175.test.ts`; **Gap:** compound revocation + restart + stale UI (`#223`) |
| Non-mahram / outside-audience viewer | Same or Cross-Family | Women's names, phone, birth, photo, family privacy defaults | API, search, export, share card, verification question (`GAP-R3`) | Redacted/denied per `D-047`/`D-060`; free-text verification never leaks hints/names | `policy.test.ts`; **Gap:** `family-privacy.test.ts` has **0 negative (`401`/`403`/`404`) assertions** (`#223`/`#225`) |
| Treasurer / Moderator / Super Admin | Family Fund (`Ihsan`) | Disbursement approval (`dual` vs `FUND_SINGLE_APPROVAL`), IBAN change, step-up reauth, fund off-profile | API, export, ledger, stale UI | Dual approval enforced unless deployment permits `single` (`D-222`); step-up required; off-profile safely disabled | `fund-governance.test.ts` (7 tests, 12 neg); **Gap:** off/dual/single deployment matrix & export redaction (`#225`) |
| Ordinary member vs Moderator | Import & Rollback | `POST /imports/:id/commit`, `rollback` with `kept > 0` protected records | API, draft storage | Non-owner/unauthorized `403`; stale plan hash rejected; rollback preserves protected aid/fund/modified records | `imports.test.ts`, `founding.test.ts`; **Gap:** ordinary import `kept > 0` + protected aid/fund references (`#224`) |

---

## 3. Empirical Pilots & Verification Results (§3B–§3E, §6.3)

### 3.1 Selector Benchmarks (10/10 PASS — `tools/trace/benchmark.test.mjs`)
- Preserved all 8 `#231` benchmarks + 2 evidence-integrity checks, and added **Benchmark 9** (`FB-AC01` + `policy.service.ts`) and **Benchmark 10** (`FB-AC15,FB-AC16` multi-req union + `imports.service.ts` single deduplicated Vitest invocation).

### 3.2 Controlled Fault Injection (§3B — 8 Faults: 5 Pure Detected, 3 PG16-Blocked)

| ID | Target & Invariant | Runner / Environment | Outcome | Wall Time |
| --- | --- | --- | --- | ---: |
| `F-INJ-1` *(reused #231)* | `packages/kinship/src/index.ts` — allow unconfirmed parent edges (`D-045`) | Vitest (`@qurba/kinship`) | **DETECTED** (`3/8` failed) | ~2.1 s |
| `F-INJ-2` *(reused #231)* | `packages/gedcom/src/index.ts` — bypass `ANSEL` refusal (`FR-093`/G5) | Vitest (`@qurba/gedcom`) | **DETECTED** (`1/13` failed) | ~2.0 s |
| `F-INJ-3` *(reused #231)* | `packages/arabic/src/index.ts` — break `familyKey()` `ال`/`آل` unification | Vitest (`@qurba/arabic`) | **DETECTED** (`1/6` failed) | ~0.6 s |
| `F-INJ-4` | `services/api/src/governance/governance.service.ts` — governance guard | Local Windows (no PG16/Docker) | **INCONCLUSIVE (env-blocked)**; `verify.mjs --run` failed closed (`blocked`, no false pass) | — |
| `F-INJ-5` | `services/api/src/ihsan/fund-governance.service.ts` — dual-approval bypass | Local Windows (no PG16/Docker) | **INCONCLUSIVE (env-blocked)**; `verify.mjs --run` failed closed (`blocked`, no false pass) | — |
| `F-INJ-6` | `services/api/src/imports/imports.service.ts` — rollback protected records | Local Windows (no PG16/Docker) | **INCONCLUSIVE (env-blocked)**; `verify.mjs --run` failed closed (`blocked`, no false pass) | — |
| `F-INJ-7` *(new #238)* | `ops/acceptance/foundation-scope.cjs` — bypass `lineage-deployment` fail-closed gate | `node --test` | **DETECTED** (exit 1) | `565 ms` |
| `F-INJ-8` *(new #238)* | `packages/kinship/src/index.ts` — ended marriage still connects families (`D-060`) | Vitest (`@qurba/kinship`) | **DETECTED** (`1/8` failed) | `2,153 ms` |

*Environment Blocker Disclosed:* Local Windows environment has no PostgreSQL (`postgres`/`initdb`/`pg_ctl`) and no container runtime (`docker`/`podman`). `F-INJ-4/5/6` remain explicitly blocked locally and MUST be executed against disposable PG16 in CI or a PG16-equipped runner before R1 release.

### 3.3 Property-Based / Model-Based Tests (§3C / Axis 5)
Strictly separated into **Real Product Code Execution** vs **Reference Contract Models**:
- **Real Product Engine Tests (executing Qorbaa production code):**
  - `packages/kinship/test/kinship.property.test.ts` (Vitest, `seed=20261210`): **200 seeded randomized family graphs** executed directly against `Kinship` (`packages/kinship/src/index.ts`) vs confirmed-only oracle + cycle termination + exact boundary mahram/ended-marriage checks (`10/10` `@qurba/kinship` tests PASS in `2.54 s`).
  - `tools/trace/pilots/property.pilot.test.mjs` (`Property 1`): **300 seeded trials** directly against `@qurba/arabic` (`normalizeName`, `familyKey`, `sameName`, `toE164`).
- **Reference Contract Models (behavioral specs for upcoming R1 — NOT product execution proof):**
  - `tools/trace/pilots/property.pilot.test.mjs` (`Properties 2–5`, `seed=20261210`): genealogy cycle model (150 trials), `#234` `GAP-R1`/`GAP-R2` claim state machine (200 trials), `#237` `U08` 13-item completion score with exact-value & zero-denominator boundaries (`0%`, `63%`, `100%`, `null`, 150 trials), `#234` `GAP-R4` split-outcome bulk idempotence (100 trials).

### 3.4 Constrained Pairwise / Combinatorial Pilot (§3D / Axis 6 — `tools/trace/pilots/pairwise.pilot.test.mjs`)
- **Persisted artifact:** `docs/quality/pairwise-cases.json` (`PW-01`–`PW-31` + `HO-01`–`HO-03` + `FORB-01`–`FORB-04`, each with stable IDs, linked requirement IDs, and expected behavior).
- **Independent verifier:** `verifyPairwiseCoverageIndependent()` (separate from generator) proves **100% of `437` valid 2-way pairs** covered with `0` forbidden leaks.
- **Executable proof:** Critical tuples (`HO-01`–`HO-03`) executed directly against `@qurba/arabic` and `tools/trace/verify.mjs` (`selectUnified`), proving generated cases are executable rather than passive JSON.
- **Boundary:** Compression (`64,800 → 31 + 3 = 34`) is NOT claimed as measured runtime cost savings until timed end-to-end; never substitutes for `PERMISSION-MATRIX-GENERATED.md` or physical devices (`#227`/`#228`).

### 3.5 Mandatory False-Green Prevention & PG16 Fault Runner (Axes 1, 4, 7)
- `tools/trace/verify.mjs`: rejects empty plans (`empty_verification_plan`), separates `TEST_DATABASE_URL` (API) from `QORBAA_E2E_DATABASE_URL` (E2E) with URI validation, parses actual `node:test`/`vitest` counts (`0` executed, skipped, or unparseable output fails closed even on exit `0`).
- `tools/trace/trace.mjs gate` (`pnpm trace:gate -- --results <json>`): exits non-zero (`1`) on missing/stale commit, dirty worktree, config/scope mismatch, `0` executed tests, skipped/failed assertions.
- `tools/trace/pilots/pg16-fault-injection.mjs`: reusable disposable-PG16 runner for `F-INJ-4/5/6/9` (baseline pass → mutate → expected fail → restore → post-restore pass; refuses production URLs; exits `2` / `INCONCLUSIVE_ENV_BLOCKED` locally without PG16).
- `tools/trace/hardening.test.mjs`: deterministic negative tests proving all false-green guards, critical-requirement link-deletion failure, unregistered sensitive controller detection, and deduplication integrity.

### 3.5 Historical Defect Detection (§3E — Separating Selection from Detection)
- **Prior selection-only check (`#231`):** 3/3 accurate selector routing on `#172` (`4b9e9e4`), `#175` (`5e5bd90`), `#178` (`4730a85`) — does NOT prove runtime detection without PG16.
- **New fail-before / pass-after detection probes (`#238`):**
  - `HIST-E1` (`packages/arabic/src/index.ts` — reverting `+9660` E.164 normalization fix): **FAILED before fix (`1/6` failed), PASSED after fix** (`1,626 ms`).
  - `HIST-E2` (`packages/gedcom/src/index.ts` — reverting G4 Windows-1256 `needsConfirmation: true` guard): **FAILED before fix (`1/13` failed), PASSED after fix** (`3,480 ms`).

---

## 4. R1-Specific Integrated Acceptance Inventory (§4 — Proposed Pre-Implementation Contracts)

All 9 cross-service sequences mapped to `#234`/`#237` + canonical suites. Items marked `proposed_unimplemented` must be converted into independent acceptance tests **before** R1 production coding begins.

| # | Cross-Service Sequence | `#234`/`#237` Ref | Preconditions & Actor | Observable Assertion + Negative/Boundary/Retry | Required Method & Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Founder → import/anchor/approval → customization/publish → invite/install/verify → account/first use | `U02`/`U05`/`U07`, `UX02`–`04`, `UX15`–`17` | New founder (no account) vs existing non-admin member | Intent preserved across auth; non-authorized member gets `403` on app customize; existing family reused without duplication; no auto-send | API-DB + Playwright (`e2e-founder-154` extension) — `proposed_unimplemented` |
| 2 | Non-lineage relative (`A01`) → personal scope → invite/claim → permissions → revoke/correct | `FB-AC01`–`08`, `UX12`–`13` | Daughter's child / spouse / maternal sibling + pending claimant | `D-047` enforced across 25+ APIs; 0 inviting-family app/fund/admin/full-tree access; 2-wave 7d TTL, atomic close, pre-confirm dispute halts, post-confirm dispute keeps membership | API-DB + Playwright — `proposed_unimplemented` |
| 3 | Identity single account/person, cross-origin `sso_handoff_ticket`, invite privacy preview | `A03`/`A04`, `D-262`, `UX09`–`11` | Returning account + expired/replayed/wrong-origin ticket + invitee | Ticket single-use, origin-bound, TTL-enforced; preview never consumes token or leaks private name; logout/account switch isolates session | API-DB + Playwright — `proposed_unimplemented` |
| 4 | Branded app address pre-install edit → first-install immutable lock → alias preservation | `U05`, `UX16`, `D-255` | Family admin + first install (Android/iOS) + uninstall | Editable pre-install with warning; immutable after first install even after uninstall; uncertain iOS proof fails conservatively; old aliases remain valid, no reassignment without policy | API-DB + Physical Device (`#227`) — `proposed_unimplemented` (iOS proof needs tech decision) |
| 5 | Install/push (`SA1`/`SA8`), offline shell-only cache, dual-lane announcements, grace/suspend | `U03`/`U05`, `UX06`–`08`, `UX18`–`19`, `D-259` | Android/iOS/WhatsApp user + admin announcement burst + suspended app | Pre-auth local sub binds only after verified eligibility; generic lockscreen; 0 private offline cache; ordinary notifications not starved by announcement burst; suspend retains data, blocks app access | API-DB + Worker + Physical Device (`#227`/`#228`) — `proposed_unimplemented` (`SA5` timing & grace unresolved) |
| 6 | Unified GEDCOM/Excel import: all rows, encoding, no auto-merge, stale plan hash, 14d draft, rollback | `FB-AC13`–`16`, `UX26`–`30`, `#224` | Founder/moderator uploading >500 rows, ANSI/ANSEL, duplicates | Zero 500/50 truncation; stale plan hash rejected `409`; atomic commit; 14d server draft separate from committed deferred & rollback; `kept > 0` rollback preserves protected aid/fund records; G1–G14 | Unit (`@qurba/gedcom`) + API-DB — Partial existing + `proposed_unimplemented` |
| 7 | Add relatives (9 relations), explicit parent choice, preview no-write, split-outcome bulk (`GAP-R4`) | `FB-AC10`–`12`, `UX20`–`25` | Verified member adding single & bulk mixed-gender children/siblings | Preview performs 0 DB writes; bulk saves clean rows, queues approval rows, withholds dependent rows on unapproved parent, idempotent retry; blocks inviting deceased/ineligible | API-DB + Playwright — Partial existing + `proposed_unimplemented` |
| 8 | 13-item equal-weight completion (`1/0.5/0/excluded`), reminders, truthful join stats | `U08`–`U09`, `UX31`–`35` | Member with partial/closed/zero-applicable categories | Single child never completes multi-member category; close/reopen excludes without fabricating facts; invite/life reminders separate from 13-item score; server refresh after import/approval/revocation; zero denominator safe | API-DB + Playwright — `proposed_unimplemented` |
| 9 | Existing unaffected services (news, tree/print, privacy, games, gatherings, messages, fund, moderation, recovery) | `UX37`, `#219` baseline | Existing family members, moderators, treasurers | Full existing smoke + applicable regression green; fund off-profile safe disablement verified; physical RTL/a11y, 10k/100k scale, real restore RPO/RTO distinct | Existing API-DB + `ops/acceptance/` + `#225`–`#228` — `existing_regression` |

---

## 5. Existing Gap Backlog & Owner Decisions Ledger (§5)

No duplicate tickets created; all existing `#223`–`#230` issues preserved with exact uncovered cells:

| Ticket | Priority | Reusable Evidence Credited | Exact Uncovered Cells | Release Blocking? | Dependencies |
| --- | --- | --- | --- | --- | --- |
| `#223` | **P0** | `cross-family.test.ts`, `policy.test.ts`, `governance-state-175.test.ts` | 25+ `component_id` services for `A01`/`FB-AC01`; `family-privacy.test.ts` 0 negative assertions; compound revocation + stale UI + restart | **Blocking** for R1 / any auth/privacy release | PG16 + `GAP-R5` tech mechanism |
| `#224` | **P0** | `imports.test.ts`, `founding.test.ts`, `@qurba/gedcom` (14 tests) | Ordinary import rollback `kept > 0` with protected aid/fund records; remaining G1–G14 cells; >500 pagination & stale plan hash | **Blocking** for R1 / import release | PG16 |
| `#225` | **P0** | `fund-governance.test.ts` (7 tests, 12 neg), `ihsan.test.ts` | Effective off / default-dual / `FUND_SINGLE_APPROVAL` deployment matrix; export redaction; stale UI & succession | **Blocking** for fund-enabled release (off-profile disablement check for R1) | PG16 + deployment env guard |
| `#226` | **P1** | `recovery.test.ts`, `ops/acceptance/release-result.cjs` | Named compliance/SRE owners, real backup restore RPO/RTO drill, freshness/expiry of exceptions | **Blocking** for production launch (non-blocking for pre-release R1 dev) | Ops / SRE owner |
| `#227` | **P1** | Playwright `integrated`/`founder`, `E1`–`E4` feasibility | Physical Android/iOS install, WhatsApp handoff, live FCM/APNs push, iOS install-lock proof, account isolation on real device | **Blocking** for native/PWA mobile release | Physical devices + live providers |
| `#228` | **P1** | `MessagesRtl.test.ts`, `TextIntegrity.test.ts`, `@qurba/gedcom` 100k (`1.8 s`) | Physical RTL & assistive screen-reader pass; 10k/100k live tree UI runtime measurements | **Blocking** for high-impact RTL/scale release | Physical devices + large fixture |
| `#229` | **P1** | `tools/trace/*`, `trace-map.json`, `benchmark.test.mjs`, pilots | PG16 execution of `F-INJ-4/5/6` in CI; optional future F1.2a startup-context rollout (separate approval) | Non-blocking for R1 coding once PR merged | Disposable PG16 runner |
| `#230` | **P2** | `#219` baseline | Reconcile legacy `#93`, `FR-016`, `#164` historical evidence | Non-blocking | Low priority hygiene |

**Decisions requiring explicit Owner approval (do not invent policy):**
1. **`SA5` exact notification timing defaults & precedence** (unresolved from `#218 v1.3`).
2. **Branded-app suspension grace period duration** (deferred; must remain configurable, not hardcoded).
3. **iOS first-install address-lock proof policy** (conservative lock behavior when iOS cannot prove first install deterministically).
4. **`GAP-R5` technical enforcement mechanism** (policy filtering vs `component_id` boundary vs reversible migration across 25+ services — to be chosen in technical implementation plan).
5. **6 implemented & tested endpoints lacking explicit standalone `FR` clauses in `SPEC.md`** (`privacy-defaults`, `invites/:token/not-me`, `persons/limited-relatives*`, `persons/:id/leave-family`, `moderation/handover`, `fund/account-changes*`) — confirm whether to add to `SPEC.md` or keep covered under parent decisions.
6. **Optional separate authorization** to apply `F1.2a` startup-context reduction (`AGENTS.md`/`CLAUDE.md`/`HANDOFF.md`, previously measured at `-76.6%`: `65,120 B → 15,212 B`) — intentionally NOT modified in this PR per `#238` §6.1.

---

## 6. Release Verification Plan, Independent Acceptance-Test-First Workflow & Cost Metrics (§6.3–§6.4)

### 6.1 Four-Level Release Verification Plan
- **Level 1 — Targeted:** `pnpm verify -- --req <IDs> --changed --run` (exact requirement + changed-file tests, deduplicated).
- **Level 2 — Impact-based:** Deterministic high-risk trigger rules (`policy-and-privacy`, `identity-auth-and-invites`, `governance-and-roles`, `financial-ihsan-and-fund`, `imports-and-gedcom`, `genealogy-and-kinship`, `service-worker-and-notifications`).
- **Level 3 — Product-wide smoke:** `e2e-run.cjs integrated` + `e2e-run.cjs founder` + `trace:check` + `ops/acceptance` contract tests.
- **Level 4 — Full applicable regression:** Mandatory on migrations, shared config/CI, unknown paths, or major R1/shared-auth/data changes; plus explicit manual/device gates (`MAN-POL`, `MAN-FUND`, `MAN-RESTORE`, `DEV-PWA`, `#227`, `#228`).

### 6.2 Independent Acceptance-Test-First Workflow (Without F1.3)
1. **Before implementation:** Independent evaluator agrees executable acceptance tests from `SPEC.md` / `FAMILY-BUILDING-234.md` / §4 inventory (positive + negative + persisted DB state).
2. **During implementation:** Implementer writes product code + unit tests; **may NOT weaken, skip, or delete agreed acceptance assertions** without explicit independent review (`trace:check` flags deleted, unmapped, or `.skip` declarations).
3. **Before merge/release:** Run unified selector with disposable PG16 (`TEST_DATABASE_URL` set); record commit SHA, dirty status, and structured results; zero unresolved applicable P0s; no skipped/blocked check counted as pass.

### 6.3 Four-Tier Readiness Model & Daily Low-Cost Factory Workflow (Axis 8)
| Readiness Tier | Current Status | Explicit Boundary |
| --- | --- | --- |
| **1. Factory Tooling Readiness** | **READY (for independent review)** | `trace:check`, `trace:gate`, `matrix:check`, `verify --run`, benchmarks, real-engine property tests, and executable pairwise suite all green & fail-closed. |
| **2. Acceptance Contracts Readiness** | **READY (for R1 pre-implementation)** | `#234` `FB-AC01`–`16`, `#237` `UX01`–`37`, `PERM-01`–`07`, and §4 9 cross-service sequences mapped; unresolved policy items explicitly flagged for Owner. |
| **3. Test Execution Readiness** | **PARTIAL (PG16 & devices required)** | Pure packages & factory tooling run locally (`~3 s`); 73 API-DB tests & `F-INJ-4/5/6/9` require disposable PG16 (`TEST_DATABASE_URL`); Playwright E2E requires `QORBAA_E2E_DATABASE_URL`. |
| **4. Product Release Readiness** | **NOT READY (gated by P0/P1)** | Approving factory tooling NEVER closes product gaps (`#223`–`#228`) or R1 unimplemented features. |

**Daily low-cost operating sequence:**
1. Before coding: `pnpm verify -- --req <IDs> --changed --plan` (deterministic scope, 0 LLM reasoning).
2. During coding: run only the selected package/file tests; never modify agreed acceptance tests without independent review.
3. Before PR: `pnpm trace:check`, `pnpm matrix:check`, `pnpm verify -- --req <IDs> --changed --run`, then `pnpm trace:gate -- --results <json> --expected-config <cfg>`.
4. **Sustainable agent-context reduction proposal (NOT applied in this PR):** Archive historical `docs/HANDOFF.md` entries to `docs/archive/` and keep startup instructions as a compact index (`<15 KB`, previously measured `-76.6%` from `65,120 B → 15,212 B`), retrieving domain specs on demand — requires separate Owner authorization.
