# F-01 Agent-First Quality Engineering Evidence (#229 / PR #231)

Concise evidence artifact for the 15-section Agent-First Quality Engineering and Factory Effectiveness directive. All tables reflect actual deterministic runs; no skipped, blocked, or unexecuted checks are reported as passed.

## 1. Initial Capability Assessment (§2)

| Area | Prior State | Action Taken in PR #231 |
| --- | --- | --- |
| Startup context (F1.2a) | 65,120 B (63.59 KB) mandatory startup load | Reduced to 15,212 B (14.86 KB, `-76.6%`); historical handoff archived (`docs/archive/HANDOFF-2026-12.md`) |
| Mechanical traceability (F1.1) | 1,030 `#L` anchors, duplicated RTM/catalogue counts | Replaced with `docs/quality/trace-map.json` + `tools/trace/trace.mjs` (0 `#L` anchors, 0 test renames, 0 errors) |
| Unified regression selection (§3) | `--req` and `--changed` operated separately | Unified `selectUnified()` in `tools/trace/verify.mjs` + 8-scenario deterministic benchmark (`tools/trace/benchmark.test.mjs`) |
| Verification evidence integrity (§4) | `describe.skipIf(!TEST_DATABASE_URL)` could exit 0 silently; no commit/dirty/0-test guards | Fail-closed `blocked` status in `runVerificationPlan()` without `TEST_DATABASE_URL`; `trace.mjs report` flags `0` tests, skipped/blocked, stale commit, dirty worktree, unmapped reqs |
| Bounded reverse traceability (§5) | Forward-only from `#219` baseline | Audited 238 routes across 6 highest-risk domains + 62 SQL migrations; classified gaps below |
| Adequacy & fault injection (§6) | Counts only; no behavioral fault probe | Audited 9 test suites + executed 6 controlled faults (3 pure detected, 3 PG16-gated honestly marked environment-blocked) |
| Factory & runtime checks (§7–§8) | Unvalidated against historical defects | Verified selector on 3 historical defects (`#172`, `#175`, `#178`); catalogued existing `ops/acceptance/` Playwright harness |
| Role-based GitHub protections (F1.3) | Excluded by owner directive | **Not modified** (no credential, permission, CODEOWNERS, or branch-protection changes) |

## 2. Unified Regression Selector Benchmark (§3)

Deterministic suite: `tools/trace/benchmark.test.mjs` (all 8 scenarios + 2 evidence-integrity assertions, executed via `node --test`).

| # | Scenario | Inputs | Expected Escalation / Selection | Actual Result |
| --- | --- | --- | --- | --- |
| 1 | Mandatory field when adding relative | `--req FR-013 --files apps/web/src/tree/AddRelative.tsx` | Combined req + file tests + `genealogy-and-kinship`, deduplicated | PASS |
| 2 | Cosmetic UI change | `--files apps/web/src/styles/theme.css` | Targeted/low-risk only (no unnecessary full API/DB suite) | PASS |
| 3 | Women's name privacy | `--req FR-076 --files services/api/src/policy/privacy.controller.ts` | `policy-and-privacy` + `family-privacy.test.ts` + `policy.test.ts` + smoke | PASS |
| 4 | GEDCOM import & rollback | `--req FR-103 --files packages/gedcom/src/index.ts` | `imports-and-gedcom` + `@qurba/gedcom` + `imports.test.ts` | PASS |
| 5 | Auth & invitation authorization | `--req FR-004 --files services/api/src/invites/invites.service.ts` | `identity-auth-and-invites` + `auth`/`invites`/`join`/`policy` + integrated & founder E2E | PASS |
| 6 | Financial approval | `--req FR-083 --files services/api/src/ihsan/fund-governance.service.ts` | `financial-ihsan-and-fund` + `fund-governance`/`ihsan`/`policy` + integrated E2E | PASS |
| 7 | DB migration / shared dependency | `--files services/api/migrations/062_example.sql` | `migrations-and-db` / full applicable regression | PASS |
| 8 | Unknown-impact change | `--files unknown-dir/new-module.ts` | Conservative escalation to full applicable regression | PASS |

## 3. Bounded Reverse Traceability — 6 Highest-Risk Domains (§5)

Scanned 238 HTTP routes (`Identity & Invites: 39`, `Privacy & Policy: 23`, `Genealogy & Kinship: 68`, `Governance & Roles: 41`, `Imports & Rollback: 17`, `Financial / Ihsan: 50`) and 62 SQL migrations (`13` triggers, `26` unique indexes/constraints, `239` `CHECK` constraints, `33` `ON DELETE CASCADE`).

| Classification | Findings (Evidence) | Disposition / Ticket |
| --- | --- | --- |
| Previously approved (`DECISIONS.md`), partial `SPEC.md` clause | `FUND_SINGLE_APPROVAL` (`D-222`, `fund-governance.service.ts:26`); `POST /admin/disclosures{,/:id/approve}` (`moderation.controller.ts:74-75`); `GET /public/cards/:token` (`D-118`); `POST /auth/google/android/*` (`D-252`) | Keep approved provenance; guard `FUND_SINGLE_APPROVAL` in deployment checks (`#226`); Android physical E2E tracked in `#227` |
| Implemented & tested, missing explicit `SPEC.md` requirement clause (not auto-approved) | `PUT /admin/families/:id/privacy-defaults`; `POST /invites/:token/not-me`; `GET/POST /persons/limited-relatives/*`; `POST /persons/:id/leave-family`; `POST /moderation/handover`; `POST /fund/account-changes*` | Surface to owner before adding canonical `FR` clauses; do not auto-approve code as spec |
| Approved behavior with insufficient automated coverage | `family-privacy.test.ts` has 1 test and **0 negative (`401`/`403`/`404`) assertions**; `packages/gedcom/test/write.test.ts` has 1 test / 0 negative cases; physical device & offline SW gaps | Tracked in existing `#223`, `#224`, `#225`, `#226`, `#227`, `#228` (no duplicate tickets created) |
| Internal implementation details (no product requirement needed) | `POST /metrics/tap`, `GET /sources`, `GET /persons/:id/{add-options,child-options,mother-options,father-check,merge-mode,removal}`, `GET /profile/locations/{countries,cities}` | Excluded from canonical `SPEC.md` |

## 4. Behavioral Adequacy & Controlled Fault Injection (§6)

### Assertion-Depth Sample (9 Critical Suites)

| Test Suite | Tests | `expect()` | Negative Status / Throw | DB Queries | `skipIf(!TEST_DATABASE_URL)` | Adequacy Note |
| --- | ---: | ---: | ---: | ---: | :---: | --- |
| `services/api/test/cross-family.test.ts` | 10 | 93 | 10 | 8 | Yes | Strong positive/negative/DB persistence |
| `services/api/test/fund-governance.test.ts` | 7 | 54 | 12 | 7 | Yes | Strong auth/approval negative checks |
| `services/api/test/imports.test.ts` | 20 | 107 | 7 | 35 | Yes | Strong rollback & DB verification |
| `services/api/test/invites.test.ts` | 12 | 50 | 4 | 24 | Yes | Solid token lifecycle; expand negative auth in `#225` |
| `services/api/test/governance.test.ts` | 12 | 107 | 12 | 6 | Yes | Strong state-guard coverage |
| `services/api/test/family-privacy.test.ts` | 1 | 24 | **0** | 7 | Yes | **Gap:** add negative unauthorized assertions (`#223`/`#225`) |
| `packages/kinship/test/kinship.test.ts` | 8 | 19 | 0 | 0 | No | Covers 202-pair reference logic; add cycle/invalid-edge negative test |
| `packages/gedcom/test/write.test.ts` | 1 | 7 | 0 | 0 | No | Paired with `gedcom.test.ts` (13 tests) |
| `packages/arabic/test/arabic.test.ts` | 6 | 26 | 1 | 0 | No | Solid normalization & E.164 coverage |

### 6 Controlled Fault Injections (Isolated Temporary Worktree, Restored & Removed)

| ID | Target & Invariant | Environment | Selector Output | Outcome |
| --- | --- | --- | --- | --- |
| `F-INJ-1` | `packages/kinship/src/index.ts` — allow unconfirmed parent edges (`D-045`/`D-060`) | Pure Node / Vitest | `@qurba/kinship` | **DETECTED** (`3 failed / 8 tests`, exit 1) |
| `F-INJ-2` | `packages/gedcom/src/index.ts` — bypass `ANSEL` refusal (`FR-093`/G5) | Pure Node / Vitest | `@qurba/gedcom` | **DETECTED** (`1 failed / 13 tests`, exit 1) |
| `F-INJ-3` | `packages/arabic/src/index.ts` — break `familyKey()` `ال`/`آل` unification | Pure Node / Vitest | `@qurba/arabic` | **DETECTED** (`1 failed / 6 tests`, exit 1) |
| `F-INJ-4` | `services/api/src/governance/governance.service.ts` — sensitive-change guard (`FR-093`) | Local (no PG16) | `governance-and-roles` (3 cmds) | **INCONCLUSIVE (env-blocked)**; `--run` failed closed (`failed_or_blocked`, no false pass) |
| `F-INJ-5` | `services/api/src/ihsan/fund-governance.service.ts` — dual-approval bypass (`FR-083`/`D-222`) | Local (no PG16) | `financial-ihsan-and-fund` (3 cmds) | **INCONCLUSIVE (env-blocked)**; `--run` failed closed (`failed_or_blocked`, no false pass) |
| `F-INJ-6` | `services/api/src/imports/imports.service.ts` — rollback protected records (`FR-103`) | Local (no PG16) | `imports-and-gedcom` (4 cmds) | **INCONCLUSIVE (env-blocked)**; `--run` failed closed (`failed_or_blocked`, no false pass) |

## 5. Historical Defect Factory Evaluation (§7) & Runtime Capability (§8)

### Historical Defect Identification (3 Real Qorbaa Commits)

| Defect | Commit | Changed Production Files | Triggered Risk Rule | Selected Verification |
| --- | --- | --- | --- | --- |
| `#172` Stale fund approval reset | `4b9e9e4` | `FundGovernance.tsx`, `fund-governance.service.ts` | `financial-ihsan-and-fund` | `fund-governance`, `ihsan`, `policy` + `e2e-run integrated` + `trace:check` |
| `#175` Defensive governance state | `5e5bd90` | `governance.service.ts` | `governance-and-roles` | `changes-family`, `edit-restrictions`, `governance-state-175`, `policy` + `e2e-run integrated` + `trace:check` |
| `#178` Closed personal invite claim | `4730a85` | `InviteFlow.tsx` | `identity-auth-and-invites` | `auth`, `invites`, `join`, `policy`, `recovery` + `e2e-run integrated & founder` + `trace:check` |

*Limitation disclosed:* Commits `#172`, `#175`, `#178` already exist in repository history; this lightweight check validates deterministic selection/risk identification (3/3 accurate) without running an expensive blind repair replay.

### Runtime Verification Capability (§8)
- Existing infrastructure in `ops/acceptance/` (`e2e-run.cjs`, `e2e-journeys.cjs`, `e2e-founder-154.cjs`, `e2e-gate.cjs`, `release-result.cjs`) already runs disposable PG16 + Playwright browser journeys (`integrated` & `founder`), capturing console/page errors, HTTP responses, Arabic RTL behavior, and structured release evidence.
- **Policy:** Reuse `ops/acceptance/` directly; do not build a duplicate browser framework; never equate headless Playwright runs with physical Android/iOS installation, push, or offline SW verification (`#227`, `#228`).

## 6. Permanent Lightweight Workflow & Cost Policy (§9–§11)
- **Before implementation:** Load only relevant `SPEC.md` domain section + `verify.mjs --req <ID>` plan; derive independent acceptance criteria for consequential changes.
- **During implementation:** Add behavioral tests (fail-before-fix where practical); never weaken approved assertions without independent review.
- **After implementation:** Run `pnpm verify -- --req <ID> --changed --run`; treat `blocked`/unexecuted DB checks as non-passing; record commit SHA and scope.
- **Remediation hierarchy:** Mechanical prevention (types/constraints/CI) → executable regression test → `SPEC.md` clarification → global agent instructions last.
- **Cost & risk discipline:** Deterministic scripts handle discovery, traceability, and selection; single agent by default for low-risk work; independent evaluator required for high-risk/security/governance/financial/import changes.
