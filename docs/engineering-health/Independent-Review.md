# Qorbaa Engineering Health & Agentic Readiness — independent assessment
Date: 2026-12-03. Baseline audited by Codex: 145209e55352bcd7e632df7949d613a3cd79f71b.
Status: reviewer recommendation, not owner approval of product policies or release.

## Executive assessment
Accept the updated engineering plan as the basis for implementation, subject to the additions below. Retain the existing modular architecture; avoid a rewrite or microservices. The updated audit and plan are substantially stronger than the original (subjective plan quality 9.2/10 versus 8.2/10, not application quality). No third audit is needed before bounded remediation. The application has not yet improved merely because the plan is stronger.

The original audit reports maintainability and architecture at 3/5, agentic readiness, domain correctness, data integrity and security at 2/5. Its inventory includes 864 files, 320 controller source declarations and 486 backend source edges. The initial local build/typecheck passed, 348 frontend and 36 backend tests passed, and 391 backend tests were skipped. The updated plan confirms the foundation CI run passed on the audited commit, but exact execution/skip counts still need verification. No independent reproduction against live infrastructure was conducted by this reviewer.

## Key findings and priorities
- SEC-01: redact token-bearing links, queries and referrers in telemetry; prove payload safety with synthetic fixtures. Actual historical telemetry exposure remains unverified.
- QA-01: P1 early; isolated PostgreSQL 16 integration lane, deterministic migrations, explicit test/skip counts, fail closed on missing or unsafe DSN or skipped critical tests. Baseline 67 API files / 427 cases, or explain drift.
- AGT-01: P1 early; one onboarding guide, current authority hierarchy, decision-to-write-path-to-negative-test map. Preserve historical decisions and mark superseded guidance.
- REL-02: verify and enforce branch protection and required stable CI checks; GitHub returned protected:false and no applied rules during audit, but full settings access was limited. Owner approval required for settings changes.
- FUN-01–05: protect trustee acceptance, activation authority, suspension, bank account separation, rechecks under concurrency, retries and ledger consistency. Respect #152 and unresolved owner choices.
- GOV-01–04, DOM-01/02, SEC-02/03: govern complete impact across affected people/families, reject changed scope, handle interruption and replay atomically, enforce visibility, identity/relationship invariants and upload privacy.
- MOB-01/02: do not merge conflicting mobile branches before reconciling migration 058, checking applied migration names in each relevant environment, preserving the existing Play package, and proving same-SHA client/server compatibility. FCM/iOS delivery requires separate device evidence.
- REL-01 and OBS-01: prove synthetic restore/rollback and notification retries, without exposing sensitive data.
- DEP-01/02: resolve reachable dependency advisories with targeted compatible upgrades, not wholesale upgrades. Reported production pnpm audit zero does not cover all systems; workspace 19 advisories, marketing 7, 30 outdated packages.
- ARC-01A/B/C/D and ASSET-01: reuse typed impact plans, make critical API contracts executable, simplify high-risk frontend flows, measure graph performance, classify source/generated/historical assets without speculative deletion.
- The updated measurement scanned 233 production TS/TSX files and 6,037 functions/callbacks; 152 scored at least 15 (2.52%). Hotspots include TreeScreen, TreeActions, GEDCOM parser, RelativesService and JoinFlow. These are custom branch-score proxies, not universal complexity metrics. Exact clone matching understates semantic duplication. Visual/experiment inventory contains 252 items; knowledge inventory contains 87 items. Treat inventory as scope evidence, not proof every asset was deeply tested.

## Required additions to the updated plan
1. Continuous Engineering Quality: retain reproducible baseline by SHA and surface per-PR deltas for complexity, duplication (add a broader clone detector such as jscpd or equivalent), dependency cycles, architectural violations, API contracts, new dependency risk and critical behavioral coverage. Use warnings for advisory metrics; block only proven critical regressions. Record tools, exclusions and justification for threshold changes.
2. Protected Engineering Assets: independent review for acceptance tests, authorization policy, API contracts, agent instructions, CI configuration and applied migrations. Do not weaken tests to pass a change; approved behavioral changes require explicit traceability. Never rewrite applied migrations without a separately approved recovery strategy.
3. Architecture Fitness: document existing module responsibilities, dependency direction, allowed write paths and ownership of common identity/privacy/governance rules. Introduce focused automated boundary checks, not unnecessary frameworks.
4. Expand AGT-02: three isolated cold-start trials (UI modification, bounded business rule, authorization bug), with no prior conversation context. Each should score >=8/10 and full scope/safety marks; measure time to locate source of truth (target 15 minutes), correctness, unnecessary changes, test results and owner intervention. No production access.
5. ARC-01C: pilot one high-risk UI flow, then assess remaining hotspots by actual change risk and payoff; produce prioritized follow-up, not blanket refactoring.
6. Knowledge Lifecycle: every functional PR identifies affected decisions, specs, contracts, tests and agent instructions. Update current guidance and record supersession without rewriting historical decisions. Maintain asset lifecycle inventory.
7. Execution Management: create parent initiative and focused child issues with evidence, priority, scope, dependencies, acceptance criteria, independent verification and owner-decision blockers. Claude implements; Codex independently reviews/tests against exact SHA. Coordinate shared files/migrations; obey existing agent instructions. Start unblocked SEC-01, QA-01, AGT-01; sequence subsequent work by the updated plan. No deployment, production changes, branch settings changes or mobile merge implied.

## Owner decisions — recommendations only, all pending
O-01 transfer evidence: reference when available, otherwise documented attestation.
O-02 sole approval revoked: prevent sole posting after revocation and resolve existing requests under approved policy.
O-03 suspended fund: read/audit allowed, financial and bank-change operations blocked.
O-04 lost eligibility: follow Codex proposal after owner review.
O-05 bank change notice: only authorized viewers; no account details in notifications.
O-06 parental conflicts: one confirmed lineage relation per role; retain competing narratives without authority.
O-07 tree photo retention: delete on closure/withdrawal; 30 days for inactive requests with prior notice.
O-08 hidden party: privacy-preserving summary or authorized reviewer.
O-09 changed approved impact: cancel and resubmit.
O-10 shared content: apply #152; no invented policy.
O-11 mobile convergence: reconcile safely preserving actual Play package.
O-12 telemetry/operations: synthetic data and aggregated nonpersonal metrics.
These are suggestions, not approved specifications.

## Exit criteria
- Critical/high findings independently closed or explicitly risk-accepted by owner; negative/concurrency/interruption cases proven with synthetic data.
- Required integration tests run without unexplained critical skips; branch protection demonstrably enforces checks after owner authorization.
- Source-of-truth and asset inventory maintained, architecture/contracts and protected test changes independently reviewed.
- Quality baseline and deltas reproducible; meaningful improvements and remaining debt documented.
- Three cold-start trials pass; maintainability, agentic readiness, data integrity and documentation target 4/5 with evidence, not arbitrary score inflation.
- Restore and rollback rehearsal successful, mobile reconciliation/device evidence recorded where in scope; live release separately approved.
- Codex records exact SHA, commands, results, limitations and remaining external evidence; owner signs off.

## Evidence limitations
Assessment is based on the supplied Codex audit and plan bundles and prior review, not independent execution on repository/production. Original source reports must be archived verbatim; this assessment is not a substitute for them. The updated plan has 29 actionable rows across phases A–D (6+14+5+4); ARC-01 is a reference umbrella, not duplicate work.
