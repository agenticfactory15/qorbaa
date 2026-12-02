# GitHub issue drafts for Qorbaa

Drafts only. Search for existing work under #145, #147, #152 and #154 before creating issues. If an open issue already owns an invariant, add the corresponding acceptance criterion there instead of duplicating it. IDs reference the engineering audit at `145209e55352bcd7e632df7949d613a3cd79f71b`. Each section is a standalone copy-ready issue. Use only synthetic data in tests. Close as fixed only with evidence at the final merge SHA.

## [SEC-01] Analytics path redaction omits public bearer routes

**Category / priority / confidence / effort:** Credential privacy · P1 · Confirmed static data path, live ingestion unverified · S.  
**Evidence:** `apps/web/src/frame/analytics.ts:13–19,22–45,53–60`, `main.tsx:19–22`, `Root.tsx:42–55`. Tokens are masked for join/invite/reset, and family slugs are masked, but QR card `/c/` and guest challenge `/g/` survive path normalization, including applicable SDK URL properties. Identify with localStorage also needs reset-on-sign-out coverage.  
**Impact/prerequisites:** With telemetry enabled and the bearer URL visited, path data is eligible for capture; whoever has access to retained events could obtain a reusable card/guest URL. The record's own intended disclosure boundary still applies. No telemetry was contacted or observed.  
**Action/dependencies:** Parameterize every bearer route using an explicit route metadata/allowlist model, test URL/referrer variants and masked output, and handle identity reset on shared browser. Ask operator to verify historical exposure in aggregate only.  
**Test/acceptance:** Capture synthetic payloads in a fake sink for all public routes, query/hash/referrer and logout/login transitions. Exact tokens, raw slugs, account IDs and queries never appear.

## [FUN-01] Legacy admin create/enable skips mandatory nominee acceptance

**Category / priority / confidence / effort:** Financial authorization · P1 · Confirmed · M.  
**Evidence:** `services/api/src/ihsan/ihsan.controller.ts:74–79` mounts protected admin routes. `ihsan.service.ts:45–72` accepts a registered person and directly creates a treasurer assignment, without a nominee acceptance transition or explicit same-family check in that path; 76–85 enables via admin. D-221 and #152 §6 require acceptance and reserve activation for authorized treasurer. Existing `RolesService.requireAdmin` still requires session, role and step-up.  
**Impact / prerequisites:** A stepped-up platform administrator can use the legacy path to appoint without acceptance and enable; potential cross-family authority must be tested. Does not grant an anonymous caller or ordinary member power. No transfer is executed.  
**Action/dependencies:** Route authorized administrative initiation through nomination plus acceptance, remove or explicitly fence legacy activation per approved policy; retain legitimate historic roles and operator workflows.  
**Test/acceptance:** Neither old route nor UI grants finance without acceptance; target must belong to the authorized family. Treasurer activation and platform suspension continue to work. Include compatibility tests for old clients and valid existing roles.

## [FUN-02] Suspension not enforced at every financial finalization

**Category / priority / confidence / effort:** Financial authorization and suspension · P1 · Confirmed · M.  
**Evidence:** `fund-governance.service.ts:94–109,150–157,179–201,287–301` filters enabled status when selecting a fund for new work, but approve/record/decide of existing objects query role without requiring enabled state. Record locks fund row but selects a constant. `ihsan.service.ts:76–85` suspends without ending roles.  
**Impact / prerequisites:** A retained treasurer/reviewer with a previously opened request can still pass some authorization decisions after suspension. This weakens the supervisory control and allows unexpected ledger or bank-data updates.  
**Action/dependencies:** Enforce allowed fund state under the same lock as the mutation; define constructive cancel/reconcile behavior under suspension explicitly with owner. Align account and spend lock ordering.  
**Test/acceptance:** Suspend between request, second approval and record. No configured blocked transition changes ledger or IBAN and no notification claims it did. Test concurrent suspend/action, role changes and scoped independence.

## [FUN-03] Bank-account separation checked against current state only at request time

**Category / priority / confidence / effort:** Financial data integrity · P1 · Confirmed logic · M.  
**Evidence:** `fund-governance.service.ts:251–263,273–301` compares proposed IBAN against the other current purpose at creation. Independent approval locks only the change row and the apply step does not recheck the other account. Migration 060:51–66 limits one pending per purpose, not a common account across purposes.  
**Impact/prerequisites:** With eligible actors, two pending changes for different purposes can both pass request checks and later install the same IBAN. Violates D-223's separation of zakat and sadaqa.  
**Action/dependencies:** Revalidate under fund lock at final approval, compare both encrypted values via existing decryption helper, and prevent stale previous-value audit snapshots. Adopt FUN-02 lock order.  
**Test/acceptance:** Synthetic same destination across two pending purposes, both approval orders and concurrent approvals. At most one applies, eligible members see only approved data and event/audit metadata excludes IBAN.

## [FUN-04] Stale-approval reset is rolled back with the error

**Category / priority / confidence / effort:** Financial reliability · P2 · Confirmed · S.  
**Evidence:** `fund-governance.service.ts:189–194` updates approved request to pending then throws; `db/db.ts:13–25` rolls back on throw.  
**Impact/prerequisites:** When former approver/requester loses eligibility outside explicit succession, recording is safely blocked, but the request stays approved and may not be offered for reapproval.  
**Action/dependencies:** Persist a safe state transition and audit it, returning/throwing after commit as established by the client contract. Owner should confirm pending versus cancellation for lost requester.  
**Test/acceptance:** Revoke an approver role outside succession and inspect DB state after the attempted record; no ledger change; the request becomes visibly actionable under the approved recovery rule.

## [GOV-01] Incomplete effect sets on compound tree writes

**Category / priority / confidence / effort:** Authorization and integrity · P1 · Confirmed (code) · L.  
**Evidence:** `services/api/src/persons/relatives.service.ts:184–207,591–600,611–649,814–830`. Family connection chooses a destination family and optional matched person, but supplies only the source person to the gate. A compound spouse/parent addition gates only the selected node, then writes for an existing match, other parent, children and sometimes their membership. #152 §2 requires checking each affected party and family. Also, `linkMilkMother` deletes legacy pending edges at 707–712 before returning a pending governance result; the ordinary transaction wrapper commits a returned value.  
**Cause and impact:** Each caller supplies its own partial effect list; a write touching a second policy or restriction can be decided using only the first. A legacy edge can disappear before approval. Preconditions are an authenticated editor with an allowed starting node and another affected node or legacy milk edge. No production mutation observed.  
**Action / dependencies:** Compute intended changes from locked records before any mutation. Map every change to its parties and effective families, including #147; preserve D-228 classification. Requires domain planner reuse, not a replacement kinship engine.  
**Test and acceptance:** Two families with different policies and a restricted second person, spouse with selected children, existing match, optional other parent and milk legacy edge. Denied/pending results leave person, relation and membership unchanged. Authorized execution writes the full approved effect exactly once. Cover alternate endpoints.

## [GOV-03] Replay does not require equality with the approved effect scope

**Category / priority / confidence / effort:** Authorization and concurrency · P1 · Confirmed logic, runtime reachability of specific races requires fixtures · L.  
**Evidence:** `governance.service.ts:144–180,188–197,259–281` saves only families needing approval and keeps the highest-ranking rule per family. At replay it iterates recorded families and skips effects outside each family. It then returns without independently rejecting changed families or categories. It fetches graph, roles and policy through the pool, including when a caller supplied `inTx`. `pinVersion` rereads latest implicit policy while settings writers use a separate advisory lock.  
**Cause and impact:** The payload is replayed as commands rather than as a constrained approved effect. Added/changed scope, strong rules for multiple effects, or an implicit policy changing while submitting can diverge from what was reviewed. Preconditions are a pending request and scope, identity, role or policy change while it waits.  
**Action / dependencies:** In GOV-01's planner capture effect fingerprint plus version at submission; under consistent locking reject or refile changed effects, and recheck current eligibility without silently changing historical approval rules.  
**Test and acceptance:** Move/link the target across families while pending, remove approver role, change one direct policy and race first policy save against first request. Verify no new scope is written without review and the exact original policy version is retained.

## [SEC-02] Reviewer authorization is less restrictive than the approval list visibility

**Category / priority / confidence / effort:** Object authorization and privacy · P1 · Confirmed guard difference, actual data leak requires verification · M.  
**Evidence:** `governance.service.ts:240–246,275–299,361–383`. `toApprove` filters hidden first target after `mayVote`; direct `vote` uses `mayVote` and no equivalent name visibility filter. Response summaries originate from caller fields including names or excerpts in `relatives.service.ts:438,597–599` and `feed.service.ts:228`. Authenticated review scope is not equivalent to permission to see each person/field in a compound item.  
**Impact/prerequisites:** Requires an eligible reviewer under governance plus a hidden/private target or protected secondary subject; direct vote additionally requires access to a request identifier. Unverified if an inbox can disclose that identifier in the relevant scenario. No anonymous exposure demonstrated.  
**Action/dependencies:** Define per-field reviewer projection, reuse original object privacy and block scope on list/detail/action, generate notification only for currently eligible viewers, and validate privacy again at replay. Tie to GOV-01.  
**Test/acceptance:** Hidden woman and blocked subject as first and second affected parties, moderator and relative, across two families. No forbidden names, excerpts or actions through list, inbox, API or direct URL. Legitimate sanitized approval remains usable.

## [GOV-02] Governance execution can be stranded between commits

**Category / priority / confidence / effort:** Reliability and audit integrity · P1 · Confirmed (transaction separation) · L.  
**Evidence:** `governance.service.ts:285–327` sets and commits `executing`; a callback uses the original domain service and finalizes status via a separate pool query. Retry while executing returns without replay. No recovery path for that state was identified by references to `gov_request` across the API.  
**Cause and impact:** There is no durable boundary joining mutation, lifecycle state and resulting notice. Interruption before mutation strands a request; after domain commit it can report executing despite changed records. Prerequisite is a crash or DB/process failure during that window.  
**Action / dependencies:** Where feasible transact domain mutation, immutable execution receipt, request transition and notification outbox together, or use a resumable claim plus unique execution receipt. Depend on shared transaction integration and review executor handlers with non-DB side effects.  
**Test and acceptance:** Inject interruption after approval claim and after domain commit. On restart the request resolves to correct terminal state or safe retry, with one domain mutation, one audit receipt and one logical result notice. Document a read-only operator diagnostic.

## [DOM-01] Facts classification precedes the authoritative write lock

**Category / priority / confidence / effort:** Data integrity and account ownership · P1 · Confirmed ordering, adverse timing likely · M.  
**Evidence:** `services/api/src/persons/relatives.service.ts:384–406,413–455` loads rights and facts outside the transaction, evaluates transitions from that snapshot and only locks the person before writing. The returned current row supplies audit values but does not drive rights/category validation.  
**Cause/impact:** A concurrent claim or facts write can invalidate the classified transition, e.g. previously unknown status becoming known, or an unregistered person becoming account-owned before an edit arrives. Requires two overlapping actions against the same person. Nothing was reproduced against a live DB.  
**Action/dependencies:** Read canonical person/account state under lock before final authorization, classification and change recording. Apply same ordering to other mutations as demonstrated by directed tests.  
**Test/acceptance:** Barrier-driven two-client fixtures for competing status updates and registration during edit. Never apply ordinary rules to a sensitive actual transition or overwrite a newly registered person's protected fields.

## [REL-01] Release verification is split between current migration count and historic assumptions

**Category / priority / confidence / effort:** Release and recovery · P1 readiness gate · Confirmed static mismatch plus unverified operational recovery · M.  
**Evidence:** `mvp-upgrade.py:397–401,465–496,516–533` computes current contiguous count and compares restored migration count, but progress/summary still says 016. `health.controller.ts:16–24` only counts rows and doesn't compare expected filenames, despite comment. `docs/reports/152-readiness.md:70–101` documents image rollback and says rollback with production-like data was not rehearsed.  
**Impact/prerequisites:** A DB answering or a numeric count alone may hide mismatched inventory, and an old image can leave new approved operations stranded. No production failure established.  
**Action/dependencies:** Have candidate and independent release manifest verify exact applied migration list (or verified digest), report exact revision, and rehearse old-image compatibility with synthetic pending funds/requests and a restored backup under separate approval. Keep existing no-public-change/owner gates.  
**Test/acceptance:** Detect missing or unexpected migration names even when count matches. Produce dated synthetic restore/rollback evidence with in-flight states, old/new compatibility, RPO/RTO and rollback image pins. A pass does not rely on stale 016 text.

## [QA-01] Test skip and executable acceptance are easy to misread

**Category / priority / confidence / effort:** Test and delivery · P2 · Confirmed · M.  
**Evidence:** `services/api/test/helpers.ts:11–28` and `services/api/vitest.config.ts` use schema reset and skip if `TEST_DATABASE_URL` absent; name suffix is the guard. `foundation.yml` provides PostgreSQL in CI. `ops/acceptance/README.md:6–15` hard-codes environment-specific dependency, DB and ports, plus advises source editing. `prototype-tests.yml:24` uses npm install despite tracked lock.  
**Impact:** Agents can report successful workspace runs with most persistence/authorization tests skipped. Test DSN suffix alone doesn't establish target isolation. Prior mobile screenshots and mocked API tests don't cover Caddy or physical devices.  
**Action/dependencies:** Add explicit no-DB and disposable DB lanes, reject nonlocal/non-CI DSNs before destructive fixtures, make acceptance runner configurable without edits, and use locked dependency install. Establish CI assertion of executed critical cases.  
**Test/acceptance:** Missing DB fails required integration lane while pure lane lists skip reason; isolated fixture proven before destructive tests. One documented command replays relevant mobile acceptance inside approved isolated infra. Existing test budgets tracked, no concealed skips.

## [SEC-03] Tree-photo privacy and edge limits do not align

**Category / priority / confidence / effort:** Privacy and release reliability · P2 · Confirmed static mismatch, runtime edge behavior not measured · M.  
**Evidence:** `help/tree-photo.ts:13–45,56–73,76–112` accepts an 8 MiB image and puts note in URL, checks signatures, restricts access and removes bytes on withdrawal/close. `ops/oracle/runtime/mvp/Caddyfile:13–38` only gives a special size to imports, and imposes 2 MB on generic API. `ops/acceptance/e2e-serve.cjs:5–12` forwards directly to API. No open-request photo aging in `maintenance.service.ts:26–63`; uploaded files may include metadata.  
**Impact/prerequisites:** Authenticated users with a photo between limits can be refused at deployed edge. URL notes can be exposed to logging where access/request logging is configured; raw tree images can remain open indefinitely until changed. No deployment logs or retained photos viewed.  
**Action/dependencies:** Use one documented limit and check edge parity, send notes in request content, define file retention/metadata treatment and keep authorised no-store reads.  
**Test/acceptance:** Native stack or equivalent edge test at size limit and one byte over; no note in loggable URL, no photo for unauthorized accounts, close/withdraw/expiry purge follows agreed policy and results reconcile.

## [GOV-04] Shared historical event can be removed by its author without governance

**Category / priority / confidence / effort:** Product correctness · P2 · Confirmed · M.  
**Evidence:** `services/api/src/relatives/history.service.ts:81–115,127–137` gates create/edit but removal checks author/moderator then updates directly. `relatives/pages.controller.ts:41–44` exposes the route. D-219 treats family events as shared content and reserves immediate personal withdrawal for personal content.  
**Cause/impact:** Legacy author removal survived adoption of governed create/edit. A family member who authored a shared event can remove it without required review in the stricter modes.  
**Action/dependencies:** Align destructive shared mutations with D-219 and document the product disposition of remaining edit/remove/revert routes, preserving protective moderation and personal withdrawal. Uses governance engine.  
**Test/acceptance:** Ordinary event author in balanced/conservative cannot remove published data directly; authorised approval or direct moderator action retains attribution/version. Personal withdrawal remains immediate.

## [DOM-02] Live parent graph constraints need a common invariant

**Category / priority / confidence / effort:** Tree integrity · P2 · Likely · L.  
**Evidence:** `relatives.service.ts:814–830` checks for existing mother before its write transaction. `persons/persons.ts:83–95` inserts edge and refreshes graph. Migration `001_identity_and_tree.sql:63–74` protects record-level endpoints and types. Catalog cycle migration `047_lineage_cycle_reachability.sql` addresses assertions rather than the live relation writes. No shared canonical one-parent-per-kind or cycle invariant was identified by the targeted inspection.  
**Impact/prerequisite:** Concurrent same-child writes or a later record merge may expose inconsistent ancestry. Legacy/disputed assertions may legitimately coexist, so raw-row uniqueness is unsafe as a blanket fix.  
**Action/dependencies:** First reconcile current domain semantics for canonical confirmed versus disputed links, then use one invariant at add/link/merge/import boundaries. Benchmark graph checks; do not change historical rows during initial PR.  
**Test/acceptance:** Two simultaneous mother selections, parent cycle/self-parent, disputed duplicate and import merge. Prove consistent confirmed graph and preservation of evidence.

## [ARC-01] Concentrated operations and implicit contracts slow safe edits

**Category / priority / confidence / effort:** Maintainability/performance · P3 · Confirmed structure, latency unmeasured · M.  
**Evidence:** §2 size/graph numbers, `governance.module.ts:1–9`, `governance.service.ts:31–37,348–383`, `kinship.service.ts:35–79` and `identity/sessions.service.ts:22–31`. Governance decisions and API frontend contracts depend on handwritten shared conventions, logic spread across callers, and guard duplication.  
**Impact:** Risk of false assumptions or costly repeated queries at scale, without evidence of a live slow path.  
**Action/dependencies:** As part of GOV-01 and QA-01, extract typed effect and decision contracts, test caller integration, then measure query counts and latency. Don't split third-party features or change Vue/React/Nest architecture.  
**Test/acceptance:** Mutation registry names are typed and contract tests pin outcomes, no increase in DB round-trip counts for existing baseline workflows, and synthetic benchmarks recorded before any performance patch.

## [AGT-01] Decision history is stronger than discoverability of current behavior

**Category / priority / confidence / effort:** Agentic readiness · P2 · Confirmed · S.  
**Evidence:** `AGENTS.md` §§0/2/5, `CLAUDE.md`, `docs/HANDOFF.md`, `docs/quality/TESTING.md`, `.github/pull_request_template.md`. Decision precedence is explicit, but the blanket “no points/rankings” wording needs to point to later games decisions and their allowed scope. Prototype baseline/real Design checks dominate rules and PR template; current production-quality coverage and owner approval are distributed.  
**Impact:** A new agent may apply an old blanket rule to current games or take a prototype pass as production proof. Handoff has chronological context but limited path/test ownership.  
**Action/dependencies:** Add a current engineer start index, domain impact matrix, and separate prototype/product gates. Annotate superseded wording without modifying decisions history. Obtain agreement on exceptional rules rather than inventing.  
**Test/acceptance:** Cold-start agent can locate latest rule, services, tests and approval boundary within 15 minutes in a clean checkout. PR template requires exact revision, touched paths, decision IDs and skipped checks.

## [OBS-01] Push worker treats transient errors as terminal and suppresses drain exceptions

**Category / priority / confidence / effort:** Reliability and observability · P2 · Confirmed · M.  
**Evidence:** `services/api/src/push/push.service.ts:59,122–153`. All unsuccessful non-gone sends are finalized failed, and scheduled drain rejects are swallowed. Device-level partial successes can be reported only as queue success. Advisory lock protects concurrent drain, not crash between external send and local acknowledgement.  
**Cause/impact:** Users can miss alerts during transient provider failures; operator visibility can be poor. Requires configured sender, devices and provider/DB failure. Inbox persistence is separate.  
**Action/dependencies:** Add capped transient retries with backoff, explicit terminal reasons, oldest queue age, and redacted logs/alerts. Keep payload generic; state at-least-once semantics and handle duplicates deliberately.  
**Test/acceptance:** Fake provider exercises timeout, 410, preference off, partial multi-device failure, crash/restart and disabled VAPID. Counters and alert threshold reflect actual queue state without sensitive payloads.

## [FUN-05] External transfer evidence and disabled single-mode policy

**Category / priority / confidence / effort:** Ledger controls · P2 · Confirmed behavior, required semantics need verification · M.  
**Evidence:** `fund-governance.service.ts:125–131,179–201`, migration 060:26–47. Transfer reference is optional and unique enforcement is per request, not real-world transfer. `singleAllowed()` gates mode at creation; historic single requests are processed by stored mode.  
**Impact/prerequisites:** Treasurer can record with no text proof and retries initiated as a separate request could represent the same transfer. This is a controls gap only if owner requires a unique reference or proof. Define how a previously approved single-mode request is treated after legal deployment permission is withdrawn.  
**Action/dependencies:** Ask the owner to define acceptable external reference/proof and mode-revocation transition. Avoid collecting banking artifacts without policy; keep single mode disabled until clearance.  
**Test/acceptance:** Document rule, enforce it at final record, and test retries, empty proof, duplicated reference if applicable, and disable flag behavior with previously submitted requests. Never claim that the app verifies or performs a bank transfer.
