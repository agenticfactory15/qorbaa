# Solution Architecture: قُربى (Qurba)

| | |
|---|---|
| Status | v2.1 · 2026-11-12. **Accepted** where the owner decided (D-038 to D-058); kinship storage, precomputation and the final tree renderer stay **Proposed until the spikes** (`VALIDATION-PLAN.md`). |
| Inputs | `docs/product/SPEC.md` v2.1 · `docs/product/DECISIONS.md` · `docs/architecture/REQUIREMENTS-EVALUATION.md` · `docs/reviews/` |
| Related | `DATA-MODEL.md` · `ADRS.md` · `VALIDATION-PLAN.md` · `docs/operations/AGENT-OPS.md` |

## 1. Architecture drivers

1. **Privacy enforced on the server.** Every person-scoped read passes the policy layer, including search, notifications, photos, statistics and caches (NFR-020, D-046).
2. **A correct kinship graph** with reversible identity links, typed relations with status and sources, and marriage and nursing events (D-042, D-044, D-045).
3. **Growth from WhatsApp.** A link opens the app instantly with no install; the invitee journeys and growth guidance are first-class (D-040, D-052, D-053).
4. **Low running cost.** One economical server in KSA at the start; no paid services without a decision (D-041, NFR-026).
5. **Agent-assisted development and operations** with a single human owner: simple stack, one language, strong tests, automation that works without AI (D-056).
6. **Saudi compliance.** PDPL, core data in KSA, external processing reviewed (D-041).
7. **Elders and weak networks.** Fast first paint, offline reading, simple mode.
8. **Change safety.** Every migration and import is backed up, reversible and reconciled (D-034).

## 2. System context

```mermaid
flowchart TB
  member([Member / relative<br/>phone browser or home-screen PWA]) -->|HTTPS| Q[(قُربى platform<br/>in KSA)]
  visitor([Invitee from a WhatsApp link]) -->|personal or public link| Q
  admin([Super admin]) -->|separate admin app| Q
  Q -->|Web Push, payloads without personal data| PUSH[Browser push services<br/>Apple · Google · Mozilla]
  Q -. SMS OTP, recovery only .-> SMS[KSA SMS provider]
  member -->|wa.me share| WA[WhatsApp on the user's phone]
  WA -->|invitation link| visitor
  Q -->|metrics and scrubbed logs only| AGENTS[Operations agents<br/>see AGENT-OPS.md]
  Q -. one-time import .-> OLD[Old app's lineage export]
```

Browser push services are outside the Kingdom; payloads therefore carry no personal content (§5.11, D-041). Agents never receive personal data (D-056).

## 3. Containers

```mermaid
flowchart LR
  subgraph Clients
    PWA[Member PWA<br/>React · Vite · TypeScript<br/>service worker · IndexedDB cache]
    ADM[Admin app<br/>React · Vite<br/>super admin only]
  end
  subgraph KSA server
    API[API<br/>NestJS modular monolith]
    WRK[Workers<br/>same codebase · Postgres-backed queue]
    DB[(PostgreSQL 16<br/>pg_trgm · row-level security)]
    OBJ[(Object storage<br/>photos)]
    MON[Baseline ops<br/>health checks · restarts · backups<br/>no AI]
  end
  BK[(Backups<br/>separate KSA location)]
  PWA -->|HTTPS| API
  ADM -->|HTTPS + step-up| API
  API --> DB
  API --> OBJ
  WRK --> DB
  WRK -->|Web Push| PUSH[Push services]
  DB -->|WAL + daily base backup| BK
  OBJ --> BK
  MON --> API
  MON --> DB
```

| Container | Technology | Notes |
|---|---|---|
| Member PWA | React, Vite, TypeScript; service worker; Web App Manifest | Opens from a WhatsApp link with no install. RTL, Arabic-Indic digits, `Intl` Umm al-Qura. Offline read cache in IndexedDB and a queued contact log (NFR-004). Wrappable later with **Capacitor** (D-040): keep native-sensitive code (push, share, files, auth) behind small adapters. |
| Admin app | React, Vite | Super admin only (FR-090). Separate build and route, step-up authentication, every action audited. |
| API | Node.js LTS, NestJS, Zod validation, OpenAPI-generated client | Modular monolith (ADR-0002). Each module owns its tables. |
| Workers | Same codebase; a PostgreSQL-backed job queue (e.g. pg-boss or Graphile Worker) | Reminders, inbox fan-out, Web Push, growth suggestions, imports, audience recomputation. **No Redis at the start** (D-040); add it only if measurements require. |
| Database | PostgreSQL 16 on the server at first; a managed database assessed before public launch (D-041) | The kinship graph lives here. RLS is defence in depth behind the policy layer. |
| Object storage | Disk or in-Kingdom S3-compatible storage | Private, served through short-lived signed URLs. EXIF stripped. |
| Baseline ops | OS service manager or container restart policies, health checks, uptime probe, backup jobs | Works with every AI service down (NFR-025). |

**Repository layout (proposed):** a pnpm monorepo with `apps/web` (member PWA), `apps/admin`, `services/api`, and `packages/{domain,kinship,policy,tree-layout,tree-render,ui,i18n}`. `packages/kinship` and `packages/tree-render` contain only interfaces and tests until Spikes A and B are approved (D-058).

## 4. Modules (inside the API)

```mermaid
flowchart TB
  ID[identity<br/>accounts · credentials · sessions · devices]
  VER[verification<br/>invites · cases · votes]
  KG[kinship<br/>persons · records · links · relations · events · groups]
  POL[policy<br/>audiences · blocks · verification state · mahram sets]
  CHG[changes<br/>change sets · confirmations · reverts]
  GRW[growth<br/>suggestion rules · caps]
  FEED[feed<br/>posts · news consent · reactions]
  SIL[silah<br/>contact log · notes · reminders · brief]
  CAL[calendar<br/>occasions · RSVP · Umm al-Qura]
  NOT[notify<br/>inbox · Web Push · quiet hours]
  ADMIN[admin<br/>roles · reports · suspensions]
  AUD[audit]
  IMP[import<br/>old app · GEDCOM · dry run · reconcile]
  ID --> VER --> KG
  KG --> POL
  CHG --> KG
  POL --> FEED
  POL --> SIL
  POL --> CAL
  POL --> GRW
  KG --> GRW
  GRW --> NOT
  FEED --> NOT
  SIL --> NOT
  CAL --> NOT
  VER --> NOT
  CHG --> NOT
  IMP --> KG
  ADMIN --> AUD
  POL --> AUD
  CHG --> AUD
```

Later modules: `knowledge` (P2), `elders` (P2), `ihsan` (P3). **Rule:** every read of person-scoped data goes through `policy`. Modules never query another module's tables to decide visibility themselves.

## 5. Key designs

### 5.1 Kinship engine (details in `DATA-MODEL.md` §3)
- **Four layers** (D-045): lineage; relations and paths (in-law and milk included, several relations per pair); mahram rulings (versioned, approved table, D-060); privacy and permissions.
- **Identity:** relations point at `person_record`s; records point at a logical `person`. Linking or unlinking two records changes only that pointer and is logged in `identity_link`, so a wrong link is undone exactly (D-042).
- **Status:** only `confirmed` edges grant anything; `unconfirmed` and `disputed` edges are displayed as such.
- **Titles:** a rule table maps path signatures to Arabic titles, e.g. `F,B` → «عمّك», `F,F,B` → «عمّ أبيك», `M,Z,S` → «ابن خالتك» (FR-017).
- **Invalidation:** a graph version per connected component, bumped in the same transaction as any edge or link change; derived results from an older version are never served (DATA-MODEL §3.5).
- **Computation strategy: Proposed until Spike A.** Candidates: (a) recursive CTEs in PostgreSQL only; (b) an in-process adjacency cache per component in the API, keyed by graph version; (c) a precomputed ancestor closure table. Start with the simplest that meets the Spike A criteria.

### 5.2 Privacy and visibility (ADR-0004)
- Each person has per-type audiences (profile, photos and news, messaging, phone, city), each one of `verified` / `close` / `mahrams_women` / `self` (D-046). Defaults are equal for men and women.
- The **basic lineage** (name, father, position) is visible to verified relatives regardless of these settings; it is never hidden by a setting, only by objection or legal limits (D-050).
- `policy.canView(viewer, object, field)` runs **in the API before serialisation**. Feeds, search, reach counts, statistics, notification text and caches are all filtered by it, so nothing leaks through counts or snippets.
- **Blocks** apply in both directions on top of every audience (FR-076).
- **Unconfirmed or disputed** relations, pending change sets and `needs_confirmation` mahram rows never grant access.
- **Defence in depth:** PostgreSQL RLS with `app.viewer_id` on sensitive tables.

### 5.3 Invitations, verification and login (FR-002, FR-004, FR-006)

**Personal invitation**

```mermaid
sequenceDiagram
  actor Inviter
  participant PWA
  participant API
  participant WA as WhatsApp
  actor Invitee
  Inviter->>PWA: pick or add a person → «ادعُه»
  PWA->>API: POST /invites {recordId, inviteeName}
  API-->>PWA: personal link (single use, 14 days)
  PWA->>WA: wa.me/?text=greeting + names + link
  Invitee->>PWA: opens link (often inside WhatsApp's in-app browser)
  PWA->>API: GET /invites/:token → welcome (inviter's name, invitee's name, family)
  Invitee->>API: father's name
  alt matches (normalised)
    API->>API: create account + session, link to the person, case = verified
    API-->>Inviter: inbox «انضم …»
    API-->>Invitee: verified → profile completion (skippable) → passkey offer → push offer
  else no match (max 3)
    API-->>Invitee: retry, then «اطلب من … مراجعة بياناتك»
  else not me
    API-->>Inviter: gentle note, nothing stored about the visitor
  end
```

**Public invitation:** the visitor types family and tribe → name matching against verified records (normalised, trigram) → a `verification_case` sends inbox requests to up to ten closest verified relatives of the matched position → two `yes` votes verify; one `not_him` pauses it for the super admin; expiry after 14 days. With no match he creates his own tree (FR-006).

**Login (Proposed until Spike C):** the personal link starts the first session; the user is then offered a **passkey** (free) to protect the account and add devices. A phone in E.164 is optional and used for recovery (SMS OTP only when justified). **Known iPhone issue to test:** an installed home-screen web app may not share the session with Safari or with WhatsApp's in-app browser, and passkeys may not work inside in-app browsers. The design therefore includes a **one-time hand-off code** that moves a session into the installed app. WhatsApp OTP is designed in, not enabled (D-051).

**Account safety:** a phone number registered again by a new owner revokes old phone credentials (recycling); sessions are listed with «إنهاء»; a verified phone alone never unlocks private data.

### 5.4 Publishing news about someone (FR-031, E-07)
A draft about person X is held as `pending_subject_consent`. X (if registered) gets an approval request; illness and death also need a family confirmer. Once approved, the post is fanned out to the audience. The WhatsApp share uses the exact approved text (FR-034).

### 5.5 صلة features (cheap, private, high value)
- The contact log and private notes belong to the author and are field-encrypted. No one else can read them, not even the super admin.
- **Brief (FR-042)** is computed on the device from cached data: the user's own notes and the visible news about X. It works offline. The share text is built from an allow-list of fields that excludes notes tagged `sensitive` (health, finance) (D-032).
- **Reminders:** `next_due = last_contact_at + frequency`, scheduled by a worker and respecting quiet hours in the user's time zone.

### 5.6 Calendar
- Occasions are stored as instants plus a `calendar` and `precision` (E-18).
- Display uses `Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura')` in the browser, with a server-side table to cover sighting adjustments announced officially.
- A regression test pins **1 Jumada II 1448 = 11 Nov 2026** and **1 Rajab 1448 = 10 Dec 2026**.

### 5.7 Ihsan and the family fund (ADR-0005; P3, hidden in the MVP)
- **No payment processing.** The contributor transfers from their own bank to the fund's sadaqa or zakat IBAN. In the app they record the amount, visibility level and receipt.
- **Treasurer console:**
  - Verify the case.
  - Match contributions to bank statements (manual first; bank API later with bank and NCNP approval).
  - Two-signature disbursement above a threshold.
  - Keep a separate zakat ledger.
  - Export the annual report for the auditor.
- **Help requests:** the case data is encrypted, visible to the treasurer (and the second reviewer for large cases), audited on every read, and its details are purged 90 days after closure (E-08). The donor and case owner exchange anonymous messages through a relay with no identities.

### 5.8 "Around me now" without location (E-16, ADR-0009)
The host opens an occasion and shows a short code or QR. Attendees check in, and for 2 hours each sees their kinship path with the others who checked in. No GPS or Bluetooth is used, and nothing location-based is stored.

### 5.9 Search
Arabic normalisation is applied on write: ا/أ/إ/آ→ا, ى→ي, ة→ه, diacritics and tatweel removed, «عبد ال» joined. Matching uses `pg_trgm` similarity. Results are filtered by `policy` (including blocks) before ranking, so search never reveals hidden people or fields.

### 5.10 Import from the father's old app (FR-016, D-057)
The old app is a **data source only**: no users, sessions or notifications are migrated.
1. The owner has a **GEDCOM (.ged) export**. He runs `tools/gedcom-check` in his own browser: it reports counts and quality issues only, and can produce a pseudonymised copy for tests. The real file goes only to the KSA server, encrypted and checksummed, never into AI tools.
2. **Inspect** the format and quality: persons, relations, orphans, cycles, duplicate names under the same parents, impossible dates, missing genders.
3. **Map** to the model in a staging schema; keep `legacy_id` on every `person_record`.
4. **Fix** issues in the mapping or with the family, never by hand in production.
5. **Trial import** into staging, tagged with an `import_batch_id`. Reconciliation report: counts and relations match 100 %.
6. **Import** in one transaction per batch; **rollback** deletes by `import_batch_id` and is tested first.
7. Anything that runs through external AI tools uses a **synthetic or pseudonymised copy** with the same tree shape (D-057).

### 5.11 Notifications (D-055)
- **Inbox first:** every notification is an `inbox_item` (dedupe key, read state). Opening one re-checks permissions.
- **Web Push:** subscriptions per device; the payload is a generic text («لديك تنبيه جديد في قُربى») plus an opaque id; the app fetches details after opening. On iPhone, push works only after the PWA is added to the home screen (iOS 16.4+); the app explains this in context, never as a blocker.
- **Scheduling:** reminders, occasions and digests run in workers in the user's IANA time zone, outside quiet hours, with per-user caps and no duplicates.
- **Calendar:** an optional `.ics` download for occasions.

### 5.12 Tree rendering (D-054)
- `tree-layout` computes positions for a **window** of the graph (focus person ± N generations, expanded branches) and returns plain boxes and lines. It knows nothing about drawing.
- `tree-render` is an interface with a first **HTML/SVG implementation**: text stays real DOM text (correct Arabic shaping, selectable, accessible). Branches load on demand; off-screen nodes are not in the DOM.
- A **Canvas/WebGL (PixiJS) implementation** is built only if Spike B shows SVG failing its criteria; Arabic labels would then be drawn by a DOM overlay or pre-shaped text and must pass the same visual checks.
- The **list view** reads the same layout window and is the accessible alternative.

### 5.13 Open editing with safeguards (D-043, FR-026)
- Every edit is a `change_set` with a reason (and a source for lineage).
- **Normal edits** apply at once and can be reverted by anyone verified; the revert is itself a change set.
- **Sensitive edits** (parent links, linking records or families, marking someone deceased, editing another family's lineage) are stored `pending`, shown as pending, and grant nothing until confirmed by the affected person (if registered) or by **two close verified relatives** of the affected person.
- Rate limits per account; the super admin can revert a user's recent changes in bulk and suspend accounts.
- Editing never includes publishing someone else's photos, phone or private news (D-043).

### 5.14 Growth guidance (D-053)
- Rules in `growth` scan the user's neighbourhood of the graph (gaps such as parents without recorded siblings, unregistered close relatives, deceased without «محاسن»), rank them by closeness and usefulness, and create at most **one suggestion a day**, respecting dismissals and «لا تقترح هذا مجددًا».
- Event hooks create next-step suggestions after actions (add → invite, join → welcome, birth news → add to the tree).
- Rules are pure functions over the policy-filtered graph, unit-tested, and never reveal hidden data in their text.
- Metrics are internal and aggregate only.

## 6. Hosting, residency and security

### 6.1 Region and starting setup (D-041)
- Core data and backups stay **inside the Kingdom** as a project decision. Any processing outside (push services, AI tools, messaging providers) is reviewed against the applicable regulations before use.
- **Start:** one economical VM in a Saudi region (e.g. Oracle Cloud Riyadh or Jeddah, which offer low-cost Ampere A1 compute; Google Cloud Dammam is the managed alternative; verify availability and prices before contracting). API, workers, PostgreSQL and storage run on it with Docker Compose.
- **Backups:** continuous WAL archiving plus a daily base backup (e.g. pgBackRest) to object storage in a **second KSA location**, encrypted; a restore test every month (`docs/operations/BACKUP-AND-RESTORE.md`).
- **Before public launch:** assess a managed PostgreSQL and a second instance against the availability target and the budget.
- **Free-tier warning:** free compute can be reclaimed when idle or be unavailable ("out of capacity"); production must not depend on it.

**Cost scenarios** (planning estimates from review 3, not quotes; servers, database, basic storage, backups and monitoring; excluding development, SMS and VAT):

| Scenario | Users | Monthly |
|---|---|---|
| Family trial | 100–500 | SAR 100–300 |
| First launch | 1,000–5,000 | SAR 300–900 |
| Wider use | 10,000–50,000 | SAR 1,000–3,500 |

Variable costs avoided by design: no SMS at sign-up (personal link + passkey), no paid push provider (Web Push), no paid AI per user.

### 6.2 PDPL controls (NFR-021)
- Register on the **National Data Governance Platform**.
- Decide with legal review whether a **DPO** is required.
- Keep a **record of processing activities**; consent records with versioned notices and withdrawal.
- Data-subject rights: export, correct, delete (a limited lineage node may remain, D-050).
- **Breach runbook:** notify SDAIA within **72 hours where the regulation requires it** (when the breach may harm data subjects), and notify affected people.
- Minimal data for non-users (D-050); the policy for unregistered persons gets legal review before real data.
- Retention schedules to be confirmed with legal.

### 6.3 Security
- Passkeys preferred; OTP rate limits per number, IP and device; device-bound sessions; recovery paths tested.
- TLS everywhere; encryption at rest; field encryption for private notes (and later help requests and receipts); secrets in a secret store, **never readable by agents** (D-056).
- Images: EXIF stripped, signed URLs only.
- Admin app: step-up authentication, every action audited.
- OWASP ASVS L2 baseline; penetration test before public launch.

## 7. Quality, delivery and operations

| Area | Plan |
|---|---|
| Environments | `dev` and CI use **synthetic data only**; `staging` uses a pseudonymised import rehearsal; real personal data exists only in `prod` (D-057). |
| CI | Lint, type-check, unit tests (kinship reference set, mahram table, calendar), API contract tests, **policy test matrix**, Playwright e2e on the PWA (journeys ported from `tests/scenarios.js`), axe accessibility. |
| Policy test matrix | For each data type × audience × relation state (confirmed, unconfirmed, disputed, blocked, pending), assert who can and cannot see. Required to merge. |
| Release | Feature flags per module; staged rollout per family. |
| Observability | Structured logs **without personal data**, metrics (latency, errors, queue depth, backup age). Product metrics are aggregate (D-002). |
| Operations | Baseline automation without AI, plus agent-assisted diagnosis and fixes: `docs/operations/AGENT-OPS.md`. |
| Backups and DR | `docs/operations/BACKUP-AND-RESTORE.md`. |

## 8. Requirement coverage

| Requirement area | Covered by |
|---|---|
| FR-001–009 | identity, verification, growth, §5.3, §5.14 |
| FR-010–019, FR-026 | kinship, changes, §5.1, §5.10, §5.12, §5.13 |
| FR-020–025 | knowledge (P2) |
| FR-030–036 | feed, notify, §5.4, §5.11 |
| FR-040–044 | silah, §5.5 |
| FR-050–056 | calendar §5.6, elders (P2), §5.8 |
| FR-060–065 | ihsan (P3), §5.7 |
| FR-070–078 | policy §5.2, identity |
| FR-090–092 | admin, `AGENT-OPS.md` |
| NFR-001–004 | PWA design, offline cache |
| NFR-010–011, NFR-024–026 | §6, §7, `AGENT-OPS.md` |
| NFR-020–023 | §5.2, §6 |
| CR-001–007 | §5.7, §6.2, legal review |

## 9. Delivery roadmap

| Phase | Scope | Exit criteria |
|---|---|---|
| **0. Validate + foundation** (in parallel, ≈ 4–6 weeks) | Spikes A, B and C (`VALIDATION-PLAN.md`). Foundation that does not depend on them: monorepo, CI, PWA shell with RTL and design tokens, identity and sessions, invitation links, policy-layer skeleton with its test matrix, inbox, admin shell, baseline ops and backups on the KSA server. Get the old app's export. Legal review of the unregistered-persons policy. | Spike results recorded and approved; the dependent decisions (kinship storage, renderer, login) moved from Proposed to Active. |
| **1. MVP** (frozen scope, SPEC §10) | Invitee journeys, growth guidance, global person graph with confirmations, tree and list, import, timeline with «من أصل اليوم؟», news with consent, person page, contact log and reminders, brief, calendar, inbox and Web Push, privacy settings and block, super admin, agent-assisted ops. | Import reconciled 100 %. Policy matrix green. Failure drills passed. Pilot families live. |
| **Pilot** (4–6 weeks) | Measure logged contacts per active user per week, week-4 retention, invitations accepted, verified members. | Go / adjust / stop recorded. |
| **2. Knowledge and care** | Family and tribe pages, lineage card, kinship titles, mahram guidance screen, elders and rota, simple mode, reconnect, travel, cross-tree linking. | — |
| **3. Ihsan** | Fund, cases, contributions, treasurer role, reports. | Licensed fund; legal review. |
| Later | Capacitor store apps, WhatsApp OTP, bank matching, AI features only where justified (D-028). | — |

## 10. Top risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| People don't return | Medium | High | «من أصل اليوم؟» prominent, brief and reminders, pilot gate. |
| Invitees drop off on iPhone (in-app browser, install, push) | High | High | Spike C; the app works fully without install; hand-off code; push is optional. |
| Vandalism or mistakes under open editing | Medium | High | Change sets, reverts, sensitive edits pending until confirmed, rate limits, super-admin bulk revert. |
| Public-invite impersonation | Medium | High | Two confirmations from close relatives, «ليس هو» pause, claimant never sees who was asked, no private data before verification. |
| Wrong record link corrupts relations | Medium | High | No automatic merges; reversible `identity_link`; reconciliation tests. |
| Personal data reaches AI services | Low | High | Agents see metrics and scrubbed logs only; scrubbing tests; synthetic data in dev. |
| Single human owner unavailable | Medium | High | Baseline ops without AI; runbooks; name a backup technical person before wider launch (D-056). |
| Economical single server fails | Medium | Medium | Off-site KSA backups, monthly restore test, documented rebuild; managed DB before public launch. |
| Wrong mahram output | Low | Severe | Owner-approved versioned table (D-060), women only, `needs_confirmation` for unknowable facts. |
| PDPL issues with unregistered persons | Medium | High | Minimal data, objection path, legal review before real data. |
| Lineage disputes split families | Medium | High | Narrations side by side, sources, no ranking. |


---

## 11. MVP v3.0 architecture/delivery override (2026-11-12)

The roadmap in §9 and old P2/P3 labels are superseded for release planning by [MVP-V3-SCOPE.md](../product/MVP-V3-SCOPE.md) and D-069–076. Retain React/Vite/TypeScript PWA, NestJS, PostgreSQL, modular monolith, KSA data/backup hosting, permission checks and spikes A/B/C.

**Delivery gates:** (A) identity/claims, graph, legacy import, policy, focus-tree; (B) family/tribe pages, confirmed lineage cards, feed, text events, elders/deceased; (C) Ihsan case and confidential messaging, licensed-fund external transfers, treasurer with financial audit and compliance gate; (D) moderation, notifications, operations, pilot. Fund transfers cannot be enabled without legal/regulatory confirmation; no direct in-app collection. Add family-content-moderator authorization distinct from member edits, platform super-admin and treasurer. Protect aid-case identity and donor visibility at API, search, event, push and audit boundaries.

**Removed MVP dependencies:** 'من أصل اليوم؟', visit brief, contact log/reminders, calendar/RSVP, photo galleries, travel/proximity and advanced genealogy dispute workflow. Preserve minimum accessibility and data rights mechanisms even when optional UX is deferred. Update per-module estimates and implementation tickets against the v3 matrix before coding.
