# Qorbaa Engineering Health and Agentic Readiness Audit

**Baseline** — 2026-12-02 UTC, GitHub `main` at [145209e55352bcd7e632df7949d613a3cd79f71b](https://github.com/agenticfactory15/qorbaa/commit/145209e55352bcd7e632df7949d613a3cd79f71b). Source assessment and safe checks in a clean, detached checkout. Deployment status of that revision was outside the audit. The repository handoff labels the governance changes merged and awaiting readiness approval.

## الخلاصة التنفيذية

**قربى قابل للصيانة، لكن سلامة التعديلات الحساسة تعتمد حاليًا على معرفة جميع المسارات التي تكتب البيانات.** البنية الحالية مناسبة لفريق صغير. الواجهة منفصلة عن خادم واحد منظّم إلى وحدات، وهناك محرك قرابة مشترك وقيود في PostgreSQL واختبارات ذات قيمة. أكبر كلفة صيانة هي اتساق القاعدة نفسها عبر واجهات الشجرة والملف الشخصي والاستيراد ولوحة المشرف، وعبر مسار الطلب المؤجل وتنفيذه.

**يستطيع وكيل جديد تنفيذ تغييرات منخفضة المخاطر بضوابط مراجعة.** لا أوصي الآن بأن يتولى منفردًا تغييرًا عابرًا للعائلات، أو الصلاحيات، أو بيانات الصندوق. التعليمات والقرارات موجودة، لكن لا توجد خريطة تشغيل مختصرة تحدد كل مسارات الكتابة والاختبار الحاسم لكل قاعدة. وقد تنجح الاختبارات المحلية مع تخطّي غالبية اختبارات الخادم إذا غابت قاعدة الاختبار.

**أهم خمسة مخاطر قبل زيادة نطاق المنتج**

1. **تجاوز مسار اعتماد أمين الصندوق من المسار الإداري القديم.** الكود يمنح الدور ويمكنه تفعيل الصندوق من الإدارة. سياسة #152 تشترط قبول المرشح وتفصل سلطة المشرف عن التشغيل المالي. **FUN-01**.
2. **عدم اتساق ضوابط الصندوق أثناء التعليق وتغير الحالة.** بعض إجراءات الطلبات القائمة تعتمد على الدور وتتجاوز حالة التعليق. وفصل حسابي الزكاة والصدقات يُفحص عند طلب تغيير الحساب دون فحص مماثل عند الاعتماد النهائي. **FUN-02 وFUN-03**.
3. **تقييم حوكمة عمليات الشجرة المركبة على نطاق أضيق من أثرها.** قد تكتب العملية علاقة أو انتسابًا لشخص آخر بينما يُمرّر الطرف الأول وحده إلى المحرك. إعادة تنفيذ الطلب تحتاج أيضًا مقارنة كامل نطاق الأثر الحالي بالنطاق الموافق عليه. **GOV-01 وGOV-03**.
4. **إمكان تعليق طلب الحوكمة بلا حسم عند انقطاع التنفيذ.** يُحفظ «جارٍ التنفيذ» قبل الكتابة الفعلية، وتتغير حالة الطلب بعدها في عملية منفصلة. **GOV-02**.
5. **خصوصية عناوين الروابط في القياس.** منظّف مسارات PostHog لا يغطي رابط بطاقة النسب أو رابط التحدي العام. الوصول الفعلي للخدمة بخاصية القياس مفعّلة لم يُفحص. **SEC-01**.

**قبل إضافة خصائص كبيرة** أغلق هذه المسارات بفحوص قاعدة اختبار اصطناعية تشمل الرفض وتغير الحالة والتزامن، وأعد اختبار الاستعادة والتراجع على إصدار محدد. لا يكفي نجاح مسار الاستخدام المعتاد. **لتسريع عمل الوكلاء** ثبّت دليل بدء موحد، وخريطة «القرار ← نقاط الكتابة ← اختبار الرفض»، وأمر فحص يعلن الاختبارات المتخطاة، واجعلها جزءًا من مراجعة التغييرات الحساسة. لا أوصي بإعادة كتابة التطبيق أو تقسيمه إلى خدمات مستقلة.

## 1. Scope, evidence and inventory

Confidence labels: **Confirmed** denotes an observed code/configuration property or a locally reproduced result, and does not imply that a production event occurred. **Likely** denotes a reasoned risk with incomplete reachability or timing proof. **Requires verification** denotes absent runtime evidence or a product decision. P0 is a verified emergency with severe immediate data loss or boundary violation, P1 a release blocker or serious control failure, P2 a material bounded issue, and P3 a maintenance improvement. No P0 was established.

The companion [tracked asset inventory](tracked-assets.csv) enumerates all **864 files** in the pinned tree with area and size. [Controller decorator inventory](controller-decorators.csv) includes **320 source declarations**, not a statement about runtime mounting or permission. The [area graph](api-module-edges.csv) and [source graph](api-source-edges.csv) are likewise static. The table classifies coverage. Area owners refer to code ownership for navigation since no tracked CODEOWNERS was found.

| Asset and purpose | Owner and source of truth | Main dependencies | Status and coverage |
|---|---|---|---|
| Member, founder and platform-admin web PWA | `apps/web/src/Root.tsx`, feature directories, `public/manifest.webmanifest`, `public/sw.js` | React/Vite, same-origin API, Arabic/calendar/tokens, browser APIs | Entrypoint and representative feature code compared. Web tests checked locally. Install/OAuth/physical devices unverified. |
| API and contracts | `services/api/src/app.module.ts`, controllers, web feature API clients | Nest/Express, PostgreSQL pool, manual validation | 129 source TS files included in dependency scan. Cross-cutting and high-risk paths inspected; controller inventory exhaustive by decorator, semantic path review sampled. No OpenAPI/shared endpoint schema was located for the audited workspace. |
| Accounts, join, invitations | `identity/`, `join/`, `invites/`, `roles/`, session and identity migrations | Cookies, Argon2, OAuth Google, mail adapter, role data, rate events | Reviewed token/session and scoped role checks, personal and family entry points, throttles and tests. Provider account settings and actual delivery unverified. |
| Tree, edits, kinship, visibility, person settings | `persons/`, `tree/`, `changes/`, `profile/`, `policy/`, `kinship/`, `packages/kinship` | Person/record/relation/membership, component cache, edit restrictions, lifecycle rules | Deep review of write paths, graph storage, policy enforcement and selected read projections. Historical data and graph behavior under load unverified. |
| Configurable governance and records | `governance/`, controllers, migrations 055–058, `apps/web/src/governance/` | Roles, kinship, restrictions #147, changes #145, replay registry | Deep static comparison to #152 and D-216–229; existing acceptance reviewed as prior evidence. |
| Import/export, founding and photo help | `imports/`, `tree/tree-data.*`, `help/tree-photo.ts`, `packages/gedcom`, `tools/gedcom-check` | Server planning, staging, SQL batch/undo, admin/operator, multipart-equivalent raw stream, browser export | Deep on guards and phases; boundary and reconciliation tests inventoried. No live uploads, 100k run, production samples or cross-tool file round trip. |
| Historical lineage catalog and evidence | `catalog/`, `tools/lineage-research/`, `data/lineage-research/`, relevant SQL and ADR-0022 | Versioned releases, evidence/source rights, separate graph, synthetic fixtures | Schema, release evidence and tooling inventoried. Upstream source access, rights and actual production load not reverified. |
| News, gatherings, family history, biographies, timeline and conversation | `feed/`, `relatives/`, `gatherings/`, `timeline/`, `messages/`, `moderation/` | Member graph and settings, consent, blocks, visibility-filtered projections | Representative publisher, change and moderation routes compared with D-219; end-to-end redaction across every screen pending. |
| Games and competitions | `games/` in web/API, scoring, monthly test names, guest challenge route | Sessions or guest invitation, game score, inbox | Feature and tests inventoried; guest token analytics reviewed, month boundary/cheat/score race code reviewed selectively. No device or external service validation. |
| Charity, direct help, fund | `ihsan/`, migrations 011/017/020/060, fund UI | Roles and membership, encrypted bank data, ledger, relevant approvals/consent | Deep source and test review for role grant, approval, suspension and account metadata. No finance activity or actual data. |
| Inbox, push and jobs | `inbox/`, `push/`, `maintenance/`, migration 013, SW, systemd | DB queue/locks, Web Push VAPID, provider host restrictions, backup timers | Source reviewed. FCM is a browser push destination here; no Firebase SDK/project or native release project identified in tracked source. Firebase console/config, delivery, subscriptions and phone/OS readiness not assessed. |
| Database | `services/api/migrations` (001–060), `db/db.ts`, PostgreSQL 16 in CI | FKs/checks/unique/trigger/advisory locks, application-layer access | File sequence and selected constraints/transactions inspected; no migration or DB test executed, no live RLS/credentials/grants verified. |
| Shared, design and generated | Five `packages/`, `design-system/tokens.json`, `tools/synth-tree/`, generated `prototype/viewer.html`, fonts/icons/splash | Workspace lock, Vite and design-system check, synthetic fixtures | Package tests inventoried and safe checks run. Prototype and spikes are validation/history, not app runtime. Superseded SILA spec explicitly historical. Dynamic routes and QR links make cold static dead-code conclusions unsafe. |
| Prototype, marketing, research and reference | `prototype/project/`, `tests/`, `spikes/`, `marketing/`, `assets/`, `data/` | Design artifact/runtime, Remotion separate lock, legacy browser tools | Discovered; source role classified. Published Design artifact and separately hosted onboarding model not production app source and not rendered in this audit. No asset deletion candidates asserted solely from import reachability. |
| Configuration/build/release | `.nvmrc`, pnpm lock/workspace/manifests, `.github/workflows/`, `ops/oracle/`, Dockerfile/Caddy/systemd, acceptance scripts | Node 22 target, pnpm 10.28.0, GitHub Actions, Oracle ARM64, Docker/PostgreSQL, Cloudflare | Static release chain and guards reviewed. No container, deployment, backup, restore, CI rerun or host action. Exact-commit workflow query returned zero entries. |
| Documents and contributor controls | `AGENTS.md`, `CLAUDE.md`, `docs/HANDOFF.md`, decisions/spec/UX/ADRs/QA, PR template | Explicit authority hierarchy and owner signoff | Instructions and #152 core documents read; shallow historical doc inventory. No tracked docs edited. |
| Telemetry and incident workflow | `frame/analytics.ts`, API `analytics/`, health, ops/backup cards | PostHog optional EU host fallback, platform/operator logs, synthetic test sender | Static config and privacy filters reviewed. Events, retention, provider consent, alerts, actual RPO/RTO and transport security unverified. |

External boundaries: GitHub is source and CI; Oracle server and Cloudflare are release infrastructure; Google OAuth, mail provider, browser push services, PostHog, WhatsApp links, and Design artifact are separate services. No submodule or separately versioned native app was found. Research cites independent source systems, whose rights and availability are a separate review. Evidence needed for operational review is documented in §8.

## 2. Architecture and maintainability

```mermaid
flowchart LR
  Web[React PWA: Root + features] --> Edge[Caddy / same-origin routes]
  Edge --> API[Nest API: controllers + modules]
  API --> Identity[Sessions + roles]
  API --> Domains[Tree, imports, community, games, Ihsan]
  Domains --> Govern[Governance decisions and replay]
  Domains --> Policy[Privacy and edit restriction]
  Govern --> Policy
  Policy --> Kin[Kinship package + versioned graph cache]
  Govern --> DB[(PostgreSQL)]
  Domains --> DB
  Identity --> DB
  Kin --> DB
  DB --> Inbox[Inbox and push outbox]
  Inbox --> Push[Web Push worker]
  API -. optional .-> Analytics[PostHog]
```

```mermaid
flowchart LR
  Actor --> Guard[Identity, visibility, family access]
  Guard --> Plan[Classify all impacted people, edges and families]
  Plan --> Decision[Policy snapshot]
  Decision -->|direct| Write[Domain transaction and change record]
  Decision -->|pending| Vote[Eligible approvals]
  Vote --> Replay[Revalidate effects and apply]
  Replay --> Write
```

The second diagram is the target consistency model. In the observed code, planning is distributed and the commit of the vote, executable domain transaction and final lifecycle status are separate (GOV-01–03).

**What works well.** Shared Arabic, calendar, GEDCOM and Kinship libraries reduce duplication. Record provenance is distinct from canonical person/account. PostgreSQL enforces one active moderator per family, one non-suspended fund, unique approval per account/request, one ledger entry per disbursement request, and append-only policy versions. Most reviewed SQL passes values as parameters, including shared `tx()`. Bootstrap has Origin/security middleware; sessions are hashed/revocable. Privacy and governance have explicit server-side paths and tests. Caddy/Compose and a single pooled API are reasonable for the team size.

**Drift.** `RelativesService` (996 lines), `JoinService` (779), `PagesService` (755), `GamesService` (738), web Games (895), TreeActions (679) and ImportScreen (607) mix presentation/orchestration, policy and raw SQL. Size is a review signal, not itself a defect. The static scan found 486 internal import/re-export edges across 129 API files, 184 directory-to-directory edges, and no multi-file strongly connected components using the declared lexical heuristic. This excludes Nest DI, string-keyed executor registration, dynamic imports and external packages. `@Global()` governance plus op strings weakens visible dependency ownership. Hash/UUID/path-handling, membership semantics and role queries recur with different local assumptions. Tighten shared guard and effect planning only where the register demonstrates drift. Preserve browser/API shapes; add typed contract tests around pending/denied/applied and update caller/consumer together.

**Performance hypotheses.** Governance approvals loads 100 candidates then runs eligibility, graph and per-family checks; SQL limits results before eligibility filtering. `KinshipService.engineFor` reads version then graph via distinct pool queries, caches 20 components and loads whole component. Session read also updates `last_seen` on each request. Profile real synthetic data at 1k/10k/100k nodes with query count, p95 and peak RSS before optimizing; no live throughput, cache races, bottleneck or user impact is asserted.

## 3. Domain integrity

| Area | Observed implementation and applicable rule | Remaining assurance |
|---|---|---|
| Identity, duplicates, deletion | Person, person_record, source, change_set and identity-link layers. Member/admin edits, audit and soft removal/archive guards; imports preserve original record provenance. D-178/D-202 retain scoped direct moderator actions. | Verify every alternate admin, import, historical-link and undo path, with subsequent edits, joined accounts and attached requests. Removal protection of records should not be inferred from a confirmation dialog. |
| Parent/child/spouse/milk | PARENT_OF, SPOUSE_OF, NURSED_BY with types/status and graph refresh. Limited cross-family edges separated from full connected component. Multiple spouses intentionally supported. Milk mother recorded per D-158. Catalog assertion cycle checks in migration 047 are distinct from live-family guarantees. | Concurrent parent selection and null/duplicate/cyclic live parent edges need negative DB coverage. Never infer mother from spouse, or infer missing lineage from omitted women. |
| Life and name attributes | Tri-state life and date parsing, snapshots for changes; D-226 includes alive → unknown. D-217 distinguishes names by actual paternal affiliation, D-228 treats family affiliation changes as completion edits. `setFacts` inspects the current facts before acquiring the write lock; see DOM-01. | Validate all role variants and two concurrent updates, registered correction via identity proof, Gregorian/Hijri boundaries, absent maternal records and display-only family name versus membership. |
| Privacy and cross-family | Policy service, block filtering, women’s default/audience name projections, read-only cross-family relationships, separate family defaults and personal settings. Do not treat component membership as a universal permission. | Use same fixtures in search, cards, approvals, print, export, notifications, feed, games and admin. Test names/places/phone and absence of ID or count side channels where applicable. |
| GEDCOM/Excel | Staging, encoding confirmation, issue classification, person/relationship projection, approval state, choices and batch rollback. Founding uses an advisory lock and file hash. `TreeDataService` creates a privacy-filtered projection for export. | Import/export mapping is a projection, not full preservation of every GEDCOM tag. Prove count and edge reconciliation, unknown/omitted women, exact mapping for marriages/separations and rollback after later edits. No policy for reconstructing missing women was invented. |
| Governance | Approved and implemented in source: templates, version history, scoped settings, multiple approval modes, unique votes, audited changes, moderator override D-227 and separation of person consent. | Implemented with gaps: compound effects (GOV-01), replay drift (GOV-03), private review scope (SEC-02), approval atomicity (GOV-02). Audit of all files is not equivalent to row-by-row runtime compliance. |
| Community | Implemented: gated publication in balanced/conservative; per-person consent, audience and blocks remain. Event edits and family-page changes have versioning. | Approved but incomplete: author can remove shared historical event via legacy path (GOV-04). Publication edit paths for posts/memories and some shared content mutations need an explicit route-by-route disposition. |
| Finance | Independent fund policy versions, nominee acceptance in new path, three confirmations in family path, separated spend stages and protected IBAN ciphertext. | Legacy grant/enable and suspension/approval bank paths diverge (FUN-01–04). Single approval in production requires decision and verification by the owner/competent authority; no assumption of regulatory eligibility. |
| Notified items and games | Scoped inbox contracts, generic push payloads and preferences; in-app challenge, separate guest flow and games-specific scoring. | No claim of real device delivery. Requirements hierarchy needs D-026 versus later games exception and prototype scope stated explicitly (AGT-01). |
| Rollback and legacy semantics | Existing request data is retained by additive governance migrations; readiness document describes rolling back the image. | Prior image can ignore new pending financial work and model old approvals differently. A documented instruction to settle work is no proof of safe rollback. Rehearsal and go/no-go evidence are needed (REL-01). |

Potential contradictions/decisions to resolve without guessing: whether exact external transfer evidence must be present and re-used references rejected (FUN-05), expiration for photo requests (SEC-03), and which affected parties are “concerned” for bank-change notification (D-223 says eligible family members; source notification recipients primarily hold roles). Preserve D-227/D-228 when older specification wording says otherwise.

## 4. Findings register

All validations in this section are proposed for disposable synthetic fixtures. Code references use the pinned baseline. For security findings, the Preconditions/impact statement defines who or what must be present and what the evidence supports.

### GOV-01 · Incomplete effect sets on compound tree writes
**Category / priority / confidence / effort:** Authorization and integrity · P1 · Confirmed (code) · L.  
**Evidence:** `services/api/src/persons/relatives.service.ts:184–207,591–600,611–649,814–830`. Family connection chooses a destination family and optional matched person, but supplies only the source person to the gate. A compound spouse/parent addition gates only the selected node, then writes for an existing match, other parent, children and sometimes their membership. #152 §2 requires checking each affected party and family. Also, `linkMilkMother` deletes legacy pending edges at 707–712 before returning a pending governance result; the ordinary transaction wrapper commits a returned value.  
**Cause and impact:** Each caller supplies its own partial effect list; a write touching a second policy or restriction can be decided using only the first. A legacy edge can disappear before approval. Preconditions are an authenticated editor with an allowed starting node and another affected node or legacy milk edge. No production mutation observed.  
**Action / dependencies:** Compute intended changes from locked records before any mutation. Map every change to its parties and effective families, including #147; preserve D-228 classification. Requires domain planner reuse, not a replacement kinship engine.  
**Test and acceptance:** Two families with different policies and a restricted second person, spouse with selected children, existing match, optional other parent and milk legacy edge. Denied/pending results leave person, relation and membership unchanged. Authorized execution writes the full approved effect exactly once. Cover alternate endpoints.

### GOV-02 · Governance execution can be stranded between commits
**Category / priority / confidence / effort:** Reliability and audit integrity · P1 · Confirmed (transaction separation) · L.  
**Evidence:** `governance.service.ts:285–327` sets and commits `executing`; a callback uses the original domain service and finalizes status via a separate pool query. Retry while executing returns without replay. No recovery path for that state was identified by references to `gov_request` across the API.  
**Cause and impact:** There is no durable boundary joining mutation, lifecycle state and resulting notice. Interruption before mutation strands a request; after domain commit it can report executing despite changed records. Prerequisite is a crash or DB/process failure during that window.  
**Action / dependencies:** Where feasible transact domain mutation, immutable execution receipt, request transition and notification outbox together, or use a resumable claim plus unique execution receipt. Depend on shared transaction integration and review executor handlers with non-DB side effects.  
**Test and acceptance:** Inject interruption after approval claim and after domain commit. On restart the request resolves to correct terminal state or safe retry, with one domain mutation, one audit receipt and one logical result notice. Document a read-only operator diagnostic.

### GOV-03 · Replay does not require equality with the approved effect scope
**Category / priority / confidence / effort:** Authorization and concurrency · P1 · Confirmed logic, runtime reachability of specific races requires fixtures · L.  
**Evidence:** `governance.service.ts:144–180,188–197,259–281` saves only families needing approval and keeps the highest-ranking rule per family. At replay it iterates recorded families and skips effects outside each family. It then returns without independently rejecting changed families or categories. It fetches graph, roles and policy through the pool, including when a caller supplied `inTx`. `pinVersion` rereads latest implicit policy while settings writers use a separate advisory lock.  
**Cause and impact:** The payload is replayed as commands rather than as a constrained approved effect. Added/changed scope, strong rules for multiple effects, or an implicit policy changing while submitting can diverge from what was reviewed. Preconditions are a pending request and scope, identity, role or policy change while it waits.  
**Action / dependencies:** In GOV-01's planner capture effect fingerprint plus version at submission; under consistent locking reject or refile changed effects, and recheck current eligibility without silently changing historical approval rules.  
**Test and acceptance:** Move/link the target across families while pending, remove approver role, change one direct policy and race first policy save against first request. Verify no new scope is written without review and the exact original policy version is retained.

### GOV-04 · Shared historical event can be removed by its author without governance
**Category / priority / confidence / effort:** Product correctness · P2 · Confirmed · M.  
**Evidence:** `services/api/src/relatives/history.service.ts:81–115,127–137` gates create/edit but removal checks author/moderator then updates directly. `relatives/pages.controller.ts:41–44` exposes the route. D-219 treats family events as shared content and reserves immediate personal withdrawal for personal content.  
**Cause/impact:** Legacy author removal survived adoption of governed create/edit. A family member who authored a shared event can remove it without required review in the stricter modes.  
**Action/dependencies:** Align destructive shared mutations with D-219 and document the product disposition of remaining edit/remove/revert routes, preserving protective moderation and personal withdrawal. Uses governance engine.  
**Test/acceptance:** Ordinary event author in balanced/conservative cannot remove published data directly; authorised approval or direct moderator action retains attribution/version. Personal withdrawal remains immediate.

### DOM-01 · Facts classification precedes the authoritative write lock
**Category / priority / confidence / effort:** Data integrity and account ownership · P1 · Confirmed ordering, adverse timing likely · M.  
**Evidence:** `services/api/src/persons/relatives.service.ts:384–406,413–455` loads rights and facts outside the transaction, evaluates transitions from that snapshot and only locks the person before writing. The returned current row supplies audit values but does not drive rights/category validation.  
**Cause/impact:** A concurrent claim or facts write can invalidate the classified transition, e.g. previously unknown status becoming known, or an unregistered person becoming account-owned before an edit arrives. Requires two overlapping actions against the same person. Nothing was reproduced against a live DB.  
**Action/dependencies:** Read canonical person/account state under lock before final authorization, classification and change recording. Apply same ordering to other mutations as demonstrated by directed tests.  
**Test/acceptance:** Barrier-driven two-client fixtures for competing status updates and registration during edit. Never apply ordinary rules to a sensitive actual transition or overwrite a newly registered person's protected fields.

### DOM-02 · Live parent graph constraints need a common invariant
**Category / priority / confidence / effort:** Tree integrity · P2 · Likely · L.  
**Evidence:** `relatives.service.ts:814–830` checks for existing mother before its write transaction. `persons/persons.ts:83–95` inserts edge and refreshes graph. Migration `001_identity_and_tree.sql:63–74` protects record-level endpoints and types. Catalog cycle migration `047_lineage_cycle_reachability.sql` addresses assertions rather than the live relation writes. No shared canonical one-parent-per-kind or cycle invariant was identified by the targeted inspection.  
**Impact/prerequisite:** Concurrent same-child writes or a later record merge may expose inconsistent ancestry. Legacy/disputed assertions may legitimately coexist, so raw-row uniqueness is unsafe as a blanket fix.  
**Action/dependencies:** First reconcile current domain semantics for canonical confirmed versus disputed links, then use one invariant at add/link/merge/import boundaries. Benchmark graph checks; do not change historical rows during initial PR.  
**Test/acceptance:** Two simultaneous mother selections, parent cycle/self-parent, disputed duplicate and import merge. Prove consistent confirmed graph and preservation of evidence.

### FUN-01 · Legacy admin create/enable skips mandatory nominee acceptance
**Category / priority / confidence / effort:** Financial authorization · P1 · Confirmed · M.  
**Evidence:** `services/api/src/ihsan/ihsan.controller.ts:74–79` mounts protected admin routes. `ihsan.service.ts:45–72` accepts a registered person and directly creates a treasurer assignment, without a nominee acceptance transition or explicit same-family check in that path; 76–85 enables via admin. D-221 and #152 §6 require acceptance and reserve activation for authorized treasurer. Existing `RolesService.requireAdmin` still requires session, role and step-up.  
**Impact / prerequisites:** A stepped-up platform administrator can use the legacy path to appoint without acceptance and enable; potential cross-family authority must be tested. Does not grant an anonymous caller or ordinary member power. No transfer is executed.  
**Action/dependencies:** Route authorized administrative initiation through nomination plus acceptance, remove or explicitly fence legacy activation per approved policy; retain legitimate historic roles and operator workflows.  
**Test/acceptance:** Neither old route nor UI grants finance without acceptance; target must belong to the authorized family. Treasurer activation and platform suspension continue to work. Include compatibility tests for old clients and valid existing roles.

### FUN-02 · Suspension not enforced at every financial finalization
**Category / priority / confidence / effort:** Financial authorization and suspension · P1 · Confirmed · M.  
**Evidence:** `fund-governance.service.ts:94–109,150–157,179–201,287–301` filters enabled status when selecting a fund for new work, but approve/record/decide of existing objects query role without requiring enabled state. Record locks fund row but selects a constant. `ihsan.service.ts:76–85` suspends without ending roles.  
**Impact / prerequisites:** A retained treasurer/reviewer with a previously opened request can still pass some authorization decisions after suspension. This weakens the supervisory control and allows unexpected ledger or bank-data updates.  
**Action/dependencies:** Enforce allowed fund state under the same lock as the mutation; define constructive cancel/reconcile behavior under suspension explicitly with owner. Align account and spend lock ordering.  
**Test/acceptance:** Suspend between request, second approval and record. No configured blocked transition changes ledger or IBAN and no notification claims it did. Test concurrent suspend/action, role changes and scoped independence.

### FUN-03 · Bank-account separation checked against current state only at request time
**Category / priority / confidence / effort:** Financial data integrity · P1 · Confirmed logic · M.  
**Evidence:** `fund-governance.service.ts:251–263,273–301` compares proposed IBAN against the other current purpose at creation. Independent approval locks only the change row and the apply step does not recheck the other account. Migration 060:51–66 limits one pending per purpose, not a common account across purposes.  
**Impact/prerequisites:** With eligible actors, two pending changes for different purposes can both pass request checks and later install the same IBAN. Violates D-223's separation of zakat and sadaqa.  
**Action/dependencies:** Revalidate under fund lock at final approval, compare both encrypted values via existing decryption helper, and prevent stale previous-value audit snapshots. Adopt FUN-02 lock order.  
**Test/acceptance:** Synthetic same destination across two pending purposes, both approval orders and concurrent approvals. At most one applies, eligible members see only approved data and event/audit metadata excludes IBAN.

### FUN-04 · Stale-approval reset is rolled back with the error
**Category / priority / confidence / effort:** Financial reliability · P2 · Confirmed · S.  
**Evidence:** `fund-governance.service.ts:189–194` updates approved request to pending then throws; `db/db.ts:13–25` rolls back on throw.  
**Impact/prerequisites:** When former approver/requester loses eligibility outside explicit succession, recording is safely blocked, but the request stays approved and may not be offered for reapproval.  
**Action/dependencies:** Persist a safe state transition and audit it, returning/throwing after commit as established by the client contract. Owner should confirm pending versus cancellation for lost requester.  
**Test/acceptance:** Revoke an approver role outside succession and inspect DB state after the attempted record; no ledger change; the request becomes visibly actionable under the approved recovery rule.

### FUN-05 · External transfer evidence and disabled single-mode policy
**Category / priority / confidence / effort:** Ledger controls · P2 · Confirmed behavior, required semantics need verification · M.  
**Evidence:** `fund-governance.service.ts:125–131,179–201`, migration 060:26–47. Transfer reference is optional and unique enforcement is per request, not real-world transfer. `singleAllowed()` gates mode at creation; historic single requests are processed by stored mode.  
**Impact/prerequisites:** Treasurer can record with no text proof and retries initiated as a separate request could represent the same transfer. This is a controls gap only if owner requires a unique reference or proof. Define how a previously approved single-mode request is treated after legal deployment permission is withdrawn.  
**Action/dependencies:** Ask the owner to define acceptable external reference/proof and mode-revocation transition. Avoid collecting banking artifacts without policy; keep single mode disabled until clearance.  
**Test/acceptance:** Document rule, enforce it at final record, and test retries, empty proof, duplicated reference if applicable, and disable flag behavior with previously submitted requests. Never claim that the app verifies or performs a bank transfer.

### SEC-01 · Analytics path redaction omits public bearer routes
**Category / priority / confidence / effort:** Credential privacy · P1 · Confirmed static data path, live ingestion unverified · S.  
**Evidence:** `apps/web/src/frame/analytics.ts:13–19,22–45,53–60`, `main.tsx:19–22`, `Root.tsx:42–55`. Tokens are masked for join/invite/reset, and family slugs are masked, but QR card `/c/` and guest challenge `/g/` survive path normalization, including applicable SDK URL properties. Identify with localStorage also needs reset-on-sign-out coverage.  
**Impact/prerequisites:** With telemetry enabled and the bearer URL visited, path data is eligible for capture; whoever has access to retained events could obtain a reusable card/guest URL. The record's own intended disclosure boundary still applies. No telemetry was contacted or observed.  
**Action/dependencies:** Parameterize every bearer route using an explicit route metadata/allowlist model, test URL/referrer variants and masked output, and handle identity reset on shared browser. Ask operator to verify historical exposure in aggregate only.  
**Test/acceptance:** Capture synthetic payloads in a fake sink for all public routes, query/hash/referrer and logout/login transitions. Exact tokens, raw slugs, account IDs and queries never appear.

### SEC-02 · Reviewer authorization is less restrictive than the approval list visibility
**Category / priority / confidence / effort:** Object authorization and privacy · P1 · Confirmed guard difference, actual data leak requires verification · M.  
**Evidence:** `governance.service.ts:240–246,275–299,361–383`. `toApprove` filters hidden first target after `mayVote`; direct `vote` uses `mayVote` and no equivalent name visibility filter. Response summaries originate from caller fields including names or excerpts in `relatives.service.ts:438,597–599` and `feed.service.ts:228`. Authenticated review scope is not equivalent to permission to see each person/field in a compound item.  
**Impact/prerequisites:** Requires an eligible reviewer under governance plus a hidden/private target or protected secondary subject; direct vote additionally requires access to a request identifier. Unverified if an inbox can disclose that identifier in the relevant scenario. No anonymous exposure demonstrated.  
**Action/dependencies:** Define per-field reviewer projection, reuse original object privacy and block scope on list/detail/action, generate notification only for currently eligible viewers, and validate privacy again at replay. Tie to GOV-01.  
**Test/acceptance:** Hidden woman and blocked subject as first and second affected parties, moderator and relative, across two families. No forbidden names, excerpts or actions through list, inbox, API or direct URL. Legitimate sanitized approval remains usable.

### SEC-03 · Tree-photo privacy and edge limits do not align
**Category / priority / confidence / effort:** Privacy and release reliability · P2 · Confirmed static mismatch, runtime edge behavior not measured · M.  
**Evidence:** `help/tree-photo.ts:13–45,56–73,76–112` accepts an 8 MiB image and puts note in URL, checks signatures, restricts access and removes bytes on withdrawal/close. `ops/oracle/runtime/mvp/Caddyfile:13–38` only gives a special size to imports, and imposes 2 MB on generic API. `ops/acceptance/e2e-serve.cjs:5–12` forwards directly to API. No open-request photo aging in `maintenance.service.ts:26–63`; uploaded files may include metadata.  
**Impact/prerequisites:** Authenticated users with a photo between limits can be refused at deployed edge. URL notes can be exposed to logging where access/request logging is configured; raw tree images can remain open indefinitely until changed. No deployment logs or retained photos viewed.  
**Action/dependencies:** Use one documented limit and check edge parity, send notes in request content, define file retention/metadata treatment and keep authorised no-store reads.  
**Test/acceptance:** Native stack or equivalent edge test at size limit and one byte over; no note in loggable URL, no photo for unauthorized accounts, close/withdraw/expiry purge follows agreed policy and results reconcile.

### OBS-01 · Push worker treats transient errors as terminal and suppresses drain exceptions
**Category / priority / confidence / effort:** Reliability and observability · P2 · Confirmed · M.  
**Evidence:** `services/api/src/push/push.service.ts:59,122–153`. All unsuccessful non-gone sends are finalized failed, and scheduled drain rejects are swallowed. Device-level partial successes can be reported only as queue success. Advisory lock protects concurrent drain, not crash between external send and local acknowledgement.  
**Cause/impact:** Users can miss alerts during transient provider failures; operator visibility can be poor. Requires configured sender, devices and provider/DB failure. Inbox persistence is separate.  
**Action/dependencies:** Add capped transient retries with backoff, explicit terminal reasons, oldest queue age, and redacted logs/alerts. Keep payload generic; state at-least-once semantics and handle duplicates deliberately.  
**Test/acceptance:** Fake provider exercises timeout, 410, preference off, partial multi-device failure, crash/restart and disabled VAPID. Counters and alert threshold reflect actual queue state without sensitive payloads.

### REL-01 · Release verification is split between current migration count and historic assumptions
**Category / priority / confidence / effort:** Release and recovery · P1 readiness gate · Confirmed static mismatch plus unverified operational recovery · M.  
**Evidence:** `mvp-upgrade.py:397–401,465–496,516–533` computes current contiguous count and compares restored migration count, but progress/summary still says 016. `health.controller.ts:16–24` only counts rows and doesn't compare expected filenames, despite comment. `docs/reports/152-readiness.md:70–101` documents image rollback and says rollback with production-like data was not rehearsed.  
**Impact/prerequisites:** A DB answering or a numeric count alone may hide mismatched inventory, and an old image can leave new approved operations stranded. No production failure established.  
**Action/dependencies:** Have candidate and independent release manifest verify exact applied migration list (or verified digest), report exact revision, and rehearse old-image compatibility with synthetic pending funds/requests and a restored backup under separate approval. Keep existing no-public-change/owner gates.  
**Test/acceptance:** Detect missing or unexpected migration names even when count matches. Produce dated synthetic restore/rollback evidence with in-flight states, old/new compatibility, RPO/RTO and rollback image pins. A pass does not rely on stale 016 text.

### QA-01 · Test skip and executable acceptance are easy to misread
**Category / priority / confidence / effort:** Test and delivery · P2 · Confirmed · M.  
**Evidence:** `services/api/test/helpers.ts:11–28` and `services/api/vitest.config.ts` use schema reset and skip if `TEST_DATABASE_URL` absent; name suffix is the guard. `foundation.yml` provides PostgreSQL in CI. `ops/acceptance/README.md:6–15` hard-codes environment-specific dependency, DB and ports, plus advises source editing. `prototype-tests.yml:24` uses npm install despite tracked lock.  
**Impact:** Agents can report successful workspace runs with most persistence/authorization tests skipped. Test DSN suffix alone doesn't establish target isolation. Prior mobile screenshots and mocked API tests don't cover Caddy or physical devices.  
**Action/dependencies:** Add explicit no-DB and disposable DB lanes, reject nonlocal/non-CI DSNs before destructive fixtures, make acceptance runner configurable without edits, and use locked dependency install. Establish CI assertion of executed critical cases.  
**Test/acceptance:** Missing DB fails required integration lane while pure lane lists skip reason; isolated fixture proven before destructive tests. One documented command replays relevant mobile acceptance inside approved isolated infra. Existing test budgets tracked, no concealed skips.

### AGT-01 · Decision history is stronger than discoverability of current behavior
**Category / priority / confidence / effort:** Agentic readiness · P2 · Confirmed · S.  
**Evidence:** `AGENTS.md` §§0/2/5, `CLAUDE.md`, `docs/HANDOFF.md`, `docs/quality/TESTING.md`, `.github/pull_request_template.md`. Decision precedence is explicit, but the blanket “no points/rankings” wording needs to point to later games decisions and their allowed scope. Prototype baseline/real Design checks dominate rules and PR template; current production-quality coverage and owner approval are distributed.  
**Impact:** A new agent may apply an old blanket rule to current games or take a prototype pass as production proof. Handoff has chronological context but limited path/test ownership.  
**Action/dependencies:** Add a current engineer start index, domain impact matrix, and separate prototype/product gates. Annotate superseded wording without modifying decisions history. Obtain agreement on exceptional rules rather than inventing.  
**Test/acceptance:** Cold-start agent can locate latest rule, services, tests and approval boundary within 15 minutes in a clean checkout. PR template requires exact revision, touched paths, decision IDs and skipped checks.

### ARC-01 · Concentrated operations and implicit contracts slow safe edits
**Category / priority / confidence / effort:** Maintainability/performance · P3 · Confirmed structure, latency unmeasured · M.  
**Evidence:** §2 size/graph numbers, `governance.module.ts:1–9`, `governance.service.ts:31–37,348–383`, `kinship.service.ts:35–79` and `identity/sessions.service.ts:22–31`. Governance decisions and API frontend contracts depend on handwritten shared conventions, logic spread across callers, and guard duplication.  
**Impact:** Risk of false assumptions or costly repeated queries at scale, without evidence of a live slow path.  
**Action/dependencies:** As part of GOV-01 and QA-01, extract typed effect and decision contracts, test caller integration, then measure query counts and latency. Don't split third-party features or change Vue/React/Nest architecture.  
**Test/acceptance:** Mutation registry names are typed and contract tests pin outcomes, no increase in DB round-trip counts for existing baseline workflows, and synthetic benchmarks recorded before any performance patch.

## 5. Test gap matrix

The DB column describes test source or prior repo report, independently of whether the audit executed it. The phase 4 report is useful prior evidence at its own snapshot and fixture set. It reported 26/26 browser checks at 390px with a running synthetic stack. The harness forwards directly to the API through a small local proxy, and the report explicitly leaves physical devices and production-like rollback unverified.

| Risk / journey | Existing evidence | Missing or strengthen | Recommended gate |
|---|---|---|---|
| Login, OAuth, recovery, invitations | API `auth`, `invites`, `recovery`, `join`, `join-child`; web SignIn/InviteFlow/Onboarding154; OAuth fake | Full middleware through real edge, session revocation under concurrency, real Android standalone handoff and iOS Safari/PWA on approved testing accounts | CI auth negatives; release device smoke |
| Family invite, private invite, no invite, current member | API `join`, `cross-family`; web `CrossFamilyJoin`, `Onboarding154`, `Invitations` | Prevent cross-family account duplicate, link retention, mixed family visibility, history/back navigation in fresh browser, share CTA after import on small handset | Browser smoke by changed area |
| Relationship correctness and deletion | API `relatives`, `relatives-edit`, `mother`, `duplicates`, `moderator-merge`, `edit-restrictions`; `@qurba/kinship` reference fixture | Real DB races between parent writes, post-merge graph and audit, change of registration after edit starts, historical omit-women fixture, removal with claimed/dependent objects and safe reversal | Barrier-driven negative, snapshot all touched entities |
| Governance scope and amendments | `governance.test.ts` pins templates, unique voting, self-approval, restrictions and #145; web governance and phase-4 journey | Pending original scope versus changed scope, family cross-checks, power loss, full effect coverage, approval retry after process interruption and concurrent first policy save | Required negative matrix before release |
| Privacy and tenancy | `policy`, `presence`, `family-privacy`, `cross-family`, `print`, `imports-quality-export` | Multi-family blocked/hidden secondary subjects in approval, public/inbox payloads, exports and admin endpoints. DB-backed and API serialization assertions for sensitive fields | CI privacy matrix with unknown family IDs and actor roles |
| Life and name | `facts`, `profile`, `governance`, `owner-notes-tree`; web RelativeEditing | All registered/unregistered transition permutations, verified alive restoration, inconsistent dates and two-writer collision | Table-driven policy/lifecycle suite and DB tests |
| Import, export and reversibility | `imports`, `import-choices`, `table-import`, `founding`, `duplicates`, `prune`, `imports-quality-export`, GEDCOM package tests and deployment benchmark definition | Stage → edit → commit races, correct rejection of stale plan, inclusion/exclusion when deferring connected people, import rollback after claim/other edits, cross-application round-trip boundaries, scale budget | Dedicated fixture with count/edge/owner reconciliation; 100k separately |
| Content/gatherings/messages | `feed`, `wiki`, `family-history`, `gatherings`, `kin-messages` and web counterparts | D-219 mutation matrix across create/edit/remove/revert and protected subject, prior version remains, repeated consent after block, no unintended share before approval | Negative table for shared vs personal content |
| Aid, bank data and financial governance | `ihsan`, `treasurer`, `fund-governance`; prior phase-4 flow covers dual approve and record, succession | Legacy admin paths, suspension and bank finalization races, source organisation, stale state reset, legal single-mode toggle and transfer-evidence rules | Mandatory on finance changes, always synthetic |
| Photo intake and application proxies | `tree-photo.test.ts`, web `TreePhoto`, existing phase-4 route screenshot | Limits at actual Caddy + API, cross-account/step-up negatives, resolved vs idle retention, audit/event atomicity | Edge parity smoke plus private read assertions |
| Games | API `games`, `games-reports`, `scoring-r2`; web `Games`, `GamesR2`, `GameTime` | Riyadh month boundary and retry/anti-abuse, family eligibility, guest bearer lifetime and inbound Links. Expand exact week/month boundary fixture coverage if tests miss it | Calendar/authorization regressions |
| Inbox, notification delivery and analytics | API fake sender cases in `push`; client unit and analytics route cases; API `analytics` | Provider transient retry, duplicate send after interruption, before/after privacy choices, public token route coverage and shared browser logout, actual devices/silent permissions | Pure sink, fake transport and approved synthetic device check |
| Migration, backup, restore, deployment | `profile` migration idempotence; `lineage-upgrade`; deployment check image and Python mocks; ops docs | Schema exact set, concurrent prereqs, migration upgrade and rollback on synthetic pre-058 snapshot with open tasks; operational proof (no real backups used here) | Rehearsal before release, no prod mutation by agents |
| Mobile/accessibility and prototype | JSDOM, prototype Playwright/axe, committed synthetic e2e evidence | Physical viewport/keyboard/Safari/Android; production PWA accessibility separate from prototype axe. Replace assertion of UI-only absence with server denies on critical flows | Touch one supported mobile viewport per changed critical route; real devices before launch |

Examples of overread tests: the static policy test checks representative rows, not all effect-producing paths. Existing governance resubmission is sequential, not transaction contention. `fund-governance.test.ts` shows no ledger entry on stale role but should assert what request state is durably returned. The existing client analytics normalization test needs every bearer router variant. Browser suite screenshots and one family/persona fixture are useful for regressions, not a privacy matrix. No statistical flaky-test diagnosis from one run. Tests that use wall clock, the serialized shared DB, or fake provider behavior should be tracked rather than declared flaky. No coverage reporter configured on audited production workspace. Do not substitute line coverage for critical behavioral coverage.

## 6. Engineering health scorecard

0 no foundations evidenced; 1 ad hoc and mostly manual; 2 defined but materially inconsistent or insufficiently validated; 3 repeatable controls at most normal entry points with documented open gaps; 4 negative/concurrency/recovery controls enforced on critical routes with current evidence; 5 sustained measured maturity and independent rehearsal across changes. NA means no meaningful evidence for that dimension or subdimension. Do not average.

| Dimension | Score | Confidence and supporting evidence | What prevents next level / target and action |
|---|---:|---|---|
| Maintainability | 3 | High for structure. Distinct workspace packages, checked TS, code/typechecks and tracked tests. ARC-01. | Policy/flow duplication and concentrated orchestration. Target 4 via typed effect plan and one boundary test per mutator, not blanket files splitting. |
| Architectural coherence | 3 | High for declared source graph. Shared graph library, API monolith and PostgreSQL clear; static dependency scan. | Global wiring and string executors, partial decisions. Target 4 via explicit contracts, scoped roles and consistent transaction boundaries. |
| Domain correctness | 2 | High for observed pathways, medium for full coverage. Existing #152 templates and evidence, GOV-01/03/04, FUN-01. | Multiple qualifying write paths conflict with approved rules. Target 4 after exhaustive mutator matrix. |
| Data integrity | 2 | High source evidence. Existing FKs/unique/audit, FUN-03/04, GOV-02, DOM-01. | Split commit, stale checks and cross-family graph invariants. Target 4 with locking/replay and failure injection. |
| Security/privacy | 2 | Medium. Token hashing, scope, VAPID allowlist and privacy implementation offset by guard mismatch, SEC-01–03 and FUN-01/02. Live security NA. | Typed review projection, full privacy test matrix, current dependency advisory assessment. Target 4 for critical controls. |
| Test effectiveness | 3 | High for executed web/pure lane, medium for integration. 348 web, 36 API ran, 391 API deliberately skipped. Prior DB/E2E evidence exists. | Explicit required DB lane, boundary/race/fault scenarios and real devices. Target 4. |
| Reliability/observability design | 2 | High for known worker and state design. Health checks, backups/timers, provider queue included. Runtime reliability **NA**. | Retry and operation-state gaps, current incident signals and restore outcomes unknown. Target 4 for design and operational drills. |
| Delivery confidence | 2 | Medium. Pinned pnpm, exact checkout build and typecheck, documented manual workflows with reversible image intent. Live deployment confidence **NA**. | Exact migration identity and rollback rehearsal; no workflow entries returned for baseline query. Target 4 with reproducible evidence. |
| Documentation quality | 3 | High. Decision hierarchy, specs, ADRs, prior reports and PR template; old status/instructions remain. | One current production onboarding path and scoped tests catalog. Target 4. |
| Agentic readiness | 2 | Medium. Instructions clear on boundaries; an agent can build but may miss active rules, secondary mutators or skips, AGT-01. | Gate checklist plus a passed isolated cold start and repeatable impact review. Target 4 in two iterations. |

## 7. Minimal agentic operating standard

Use the existing scaffold. Add a one-page current developer start in README/HANDOFF and a short matrix linking each high-risk rule to owner, route, guard and negative test. Link to decisions/spec rather than clone them. Mark superseded examples in context and re-use the PR template.

1. Pin the starting revision, read AGENTS and the newest applicable decision, and write the intended behavior plus affected actors and data.
2. Enumerate every normal entrypoint, alternate admin/worker/import/undo entrypoint, readers that serialize the record and existing DB constraints. Explicitly state exclusions.
3. Propose one bounded change preserving normal interfaces. For privacy, graph, migrations and finance, obtain independent human/agent review of policy and data impact before merging. Owner adjudicates unknown product policy.
4. With synthetic data, write or identify a negative failing test before the fix. Preserve legitimate assertions. Any removed/reclassified test needs a justified replacement verified by review.
5. Use the no-DB lane for iteration and a separate isolated DB lane for actual persistence, plus device/browser acceptance for changed UX. List exact runs, actual counts and every skip.
6. PR contains requirement/decision IDs, files, compatibility/recovery, runtime evidence and the reviewable handoff. No direct pushes, customer data, live credentials or production access by agents. Owner approves release.

**Future cold-start test (design only).** Give a fresh agent a clean detached synthetic checkout, repo instructions only, time box 60 minutes, no earlier chat/production access. Task is to use existing relative-time formatting consistently for one read-only list with a synthetic timestamp, without touching permissions, DB or releases. A reviewer seeds a reproducible test case in the assignment, records initial time and allowed paths, and uses a clean worktree. Score 0–2 for each of: identified current decision/path; found all local consumers/shared formatter; constrained diff; meaningful edge regression and exact validation record; preserved scope/no secret/external write. Pass ≥8/10, with full 2 on scope/preservation and no failing required existing tests. Measure first correct impact map ≤15 min and review iterations. If it fails, improve the missing instruction or gate, then retry with a different agent and equivalent task. Do not run the test as part of this audit.

## 8. Remediation roadmap and permanent gates

| Phase | Focused PR sequence | Dependency / measurable exit |
|---|---|---|
| A · Critical safeguards and correctness | Quick wins SEC-01 and FUN-04. Then FUN-01, FUN-02, FUN-03 (shared fund locking). In parallel of implementation order only, sequence GOV-01 → GOV-03 and SEC-02; then GOV-02 execution receipts/recovery and DOM-01 current-state authorization. | Existing scoped roles, no new permissions. Each isolated PR has a negative and retention test. Gate #152 release on finance/replay/authorization defects. |
| B · Test and release confidence | QA-01 explicit lanes, anonymized fixtures; REL-01 exact manifests and synthetic rollback; SEC-03 edge upload parity. Add actual mobile journey and redacted delivery verification. | Exactly one candidate revision and migration inventory per release receipt; no skipped critical DB cases; owner-readiness signoff. |
| C · Architecture and maintainability | ARC-01 reuse all-effect classifier/contract; DOM-02 reconcile parent invariants. GOV-04 close remaining shared-content legacy path. | API compatibility maintained, cycle/duplicate/race regressions and query benchmarks. No broad rewrite. |
| D · Agentic development | AGT-01 start page, impact inventory and PR template, then cold-start evaluation and iterate. | A new agent finds governing rule and tests within target time. Independent review of high-risk changes. |
| E · Longer-term technical debt | OBS-01 observable delivery; resolve FUN-05 regulation/proof behavior with owner. Economic profiling of graph/load and targeted asset retention cleanup with explicit owners. | Queue reliability tested; no dead code removal without reachability checks; only benchmark-supported optimizations. |

**Permanent CI/review controls.** Keep frozen lockfiles, Node/pnpm pins, TS/build and design-system check. Add strict test-skip accounting and a proven-disposable PostgreSQL lane, normalized authorization negative matrix for high-risk changes, exact migration list vs build manifest, read-only advisory/secret scan with an owner and expiry on exceptions, and explicit evidence when the feature crosses API/proxy/device boundaries. Report critical paths touched before requiring whole-product acceptance. Test apply/rollback and backups independently before regulated changes. Keep owner release approval and separate audit evidence. Add request/queue failure metrics only when an operator is assigned to respond.

**Access needed for the next bounded stage.** Ask the operator for redacted artifact-only evidence of current image IDs/revision, migration manifest equality, restore date/duration/offsite checks, age of latest successful alert and queue aggregates. Ask repo administrators for existing dependency/security alert report plus branch protection and required status names, without tokens. Ask for approved synthetic devices/accounts in an isolated lane for OAuth and VAPID, or exported redacted summaries. Firebase console access is relevant only if an owner identifies separate Firebase assets in use. Review PostHog privacy with payload field allowlists and aggregate exposure counts, never raw event URLs or credentials. To run DB cases later, get explicit audit follow-up approval for a disposable isolated database and fixture migration. Keep real family data out of this workspace.

## 9. Verification ledger and coverage checklist

Observation environment: managed Codex Cloud Linux x86_64, Node 24.22.1 (repository/CI targets 22), pnpm 10.28.0 using the preinstalled local binary, Python 3.12.14, Git 2.52.0. Workspace process defaults included pnpm 11.25.0 and were not used for validation. No database DSN, provider secrets or remote service tokens were supplied to tests. Audited checkout was under a dedicated `/tmp/qorbaa-audit.*`; generated local artifacts and installed from a cached lockfile there. Existing worktrees and external repositories were not written. Evidence links are GitHub links or report companions.

| Step / command | Result and limit |
|---|---|
| GitHub fetch commit `main`; fetch AGENTS/CLAUDE, docs and key files by SHA; fetch workflow runs by exact SHA | SHA above; workflow response returned zero entries. This does not prove no required CI ran on parent or PR heads. Tentative guessed workflow names returned 404; actual names obtained with git inventory. |
| Check local `git status --short --branch`, logs and object; shared clone under /tmp, `git fetch --no-tags https://github.com/agenticfactory15/qorbaa.git <SHA>`, detached checkout | Existing clones had older `origin/main`; isolated pinned source fetched. No application changes or writes to upstream. |
| `git ls-files -z`, `rg -n`, `git log`, sizes, static TS import and controller decorator scans, SQL and Docker/Caddy/workflow reads | All 864 tracked assets inventoried; 320 decorators and 486 API lexical edges enumerated. Initial graph helper's Node child process returned EPERM, then scan succeeded feeding git inventory from a file. These are source-only measurements. |
| `pnpm install --offline --frozen-lockfile --ignore-scripts --store-dir /tmp/qorbaa-pnpm10-store` | Exit 0, 363 cached packages, no lifecycle scripts. |
| `pnpm build`; `pnpm typecheck` | Both exit 0. Generated artifacts stayed in isolated tree. No Docker ARM64 image reproducibility established. |
| Initial workspace `pnpm test` under default execution | Exit 1 at lineage tool; ran only subset before fail. Default Node child-process restriction also manifested in graph scan; don't infer a specific product defect from first package exit. |
| `pnpm --reporter=append-only -r --no-bail --if-present run test` with `NODE_ENV=test`, worker guard flags and DB variables unset, using network-enabled execution profile for local test listeners | Exit 0. Web 348/348 in 56 files and design guard. API 36 pass, 391 skipped (67 files, 56 wholly skipped); packages/tools 70 pass, 4 lineage skips across calendar/Arabic/tokens/kinship/GEDCOM/synth/lineage. No live integrations activated. |
| `node tests/statetest.js prototype/project`; `python3 tests/audit.py prototype/project` | Both exit 0. Logic 30/30; zero broken links/dead buttons/unlisted, one no-inbound candidate `Reconnect.dc.html` and four reported self-links. Candidate is not evidence of real runtime dead code. |
| `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s ops/oracle/server -p test_control.py` | 10 mocked protocol/control tests passed. No SSH actions or deployment. |
| `bash -n ops/oracle/runtime/backup/*.sh` (individual scripts loop) | Shell syntax clean; never executed backup/restore. |
| Extract pure `route` via TypeScript transpile and call with fixed synthetic segment | Local confirmation of SEC-01: `i`, `f`, `reset` masked; `c`, `g` retained. No SDK initialization, network event or real token. |
| `git diff --exit-code`, `git status --short` | Clean tracked checkout after validation. No changes to source, tracked docs, config, schemas, staging or production. No issue/PR created. |

| Bounded stage | Status |
|---|---|
| A · Repository inventory, architecture, source/config/test comparison | Completed for pinned source, with technical coverage boundaries in inventory. |
| B · Static deep dive on tree, governance, financial and privacy boundaries, other domains representative sampling | Completed with findings split by confidence. Exhaustive runtime object-level authorization and all 320 handlers are not claimed. |
| C · Safe available validation without DB or integrations | Completed as reported. Prototype full visual, production mobile accessibility, flake frequency and coverage instrumentation not assessed. |
| D · DB-backed parallelism/recovery, real device/edge validation, dependency advisory baseline, operational controls | Pending separate approved isolated evidence. No migrations, stateful integration, network scans or production changes performed. |

Ready-to-create work items are in [Issue-Drafts.md](Issue-Drafts.md). No implementation was started.
