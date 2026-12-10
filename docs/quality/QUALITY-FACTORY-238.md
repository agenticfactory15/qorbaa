# Qorbaa Quality Factory & Comprehensive Regression Validation (#238)

**Pinned `main` baseline:** `53e21ed0` (includes merged `#232` fail-closed CI, `#222`/`#219` canonical baseline, `#221`/`#220` architecture, `#235`/`#234` family-building decisions `D-263`–`D-266` & `FB-AC01`–`FB-AC16`).
**Reused prior artifact:** Closed unmerged PR `#231` at exact head `2158eda45fece8937a1218c35af986ea86171052` (no rejection rationale was recorded in GitHub; selectively ported `tools/trace/*` and `docs/quality/trace-map.json` onto current `main`, preserving `AGENTS.md`, `CLAUDE.md`, workflows, and `CODEOWNERS` untouched).
**Read-only UX snapshots:** PR `#237` draft owner UX package (`66dfe6ea3db49b6090bce5811cfb1af0ef93a940`, `UX01`–`UX37`), PR `#236` Claude interactive prototype (`97c4faa262ed1318df06032cb085588e55a4a284`, synthetic HTML only — not production evidence).

---

## 1. Unified Traceability Delta: `#234` (`FB-AC01`–`FB-AC16`) & `#237` (`UX01`–`UX37`)

Single authoritative mapping: `docs/quality/trace-map.json` (`136` canonical requirements, `121` clauses = `105` baseline + `16` `#234` `FB-AC01`–`FB-AC16`, `1,046` mapped scenarios across `158` files, `0` `#L` anchors, `0` errors, `0` warnings, skipped-test detection active).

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

### 3.3 Property-Based / Model-Based Pilot (§3C — `tools/trace/pilots/property.pilot.test.mjs`)
- **Seed:** `20261210` (deterministic Mulberry32 PRNG + array counterexample shrinker, 0 external deps).
- **Executed:** **5 invariant suites / 900 randomized trials** (`@qurba/arabic` 300 trials, genealogy cycle/unconfirmed-edge model 150 trials, `#234` `GAP-R1`/`GAP-R2` claim state machine 200 trials, `#237` `U08` 13-item completion model 150 trials, `#234` `GAP-R4` split-outcome bulk idempotence 100 trials) → **5/5 PASS in `11.6 ms`**.
- **Value proven:** Caught an oracle edge case on the first run (`mode=conservative` receiving a stray `confirm` after `moderator_approve`), demonstrating real state-machine invariant value at negligible cost.

### 3.4 Constrained Pairwise / Combinatorial Pilot (§3D — `tools/trace/pilots/pairwise.pilot.test.mjs`)
- **Scope:** 9 R1 factors (`deviceBrowser`, `appSurface`, `role`, `inviteType`, `accountState`, `pushPolicy`, `treeSize`, `network`, `entitlement`) with 4 domain forbidden-combination constraints.
- **Metrics:** Naive Cartesian = **`64,800`** combinations → **`437`** valid 2-way pairs covered 100% by **`31` constrained pairwise cases** (**`2,090x` compression**) + **`3` mandatory 3+ way critical tuples (`HO-01`–`HO-03`)** = **`34` total cases** generated & validated in **`20.7 ms`**.
- **Boundary:** Pairwise compresses non-security configuration matrices; it NEVER substitutes for §2 full critical security cells or `#227`/`#228` physical-device/provider checks.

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

### 6.3 Measured Factory Execution Cost (Actual Local Runs)
- `pnpm trace:check` (158 files, 1,046 scenarios): **`~0.4 s`**, 0 external deps.
- Full quality-factory deterministic suite (`trace.test.mjs` + `verify.test.mjs` + `benchmark.test.mjs` + `property.pilot.test.mjs` + `pairwise.pilot.test.mjs` + `foundation-scope.test.cjs` — **36 tests**): **`~3.0 s`** wall time.
- Pure package fault-injection & detection probes (`@qurba/kinship`, `@qurba/gedcom`, `@qurba/arabic`, `foundation-scope`): **`0.6 s`–`3.5 s`** per fault.
- Startup context measurement (existing `main` vs `#231` F1.2a proposal): `65,120 B` current default vs `15,212 B` proposed (`-76.6%` context bytes; exact LLM token counts not directly exposed by tool harness and therefore not fabricated).
