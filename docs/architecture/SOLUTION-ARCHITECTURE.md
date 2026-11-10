# Solution Architecture: قُربى (Qurba)

| | |
|---|---|
| Status | Proposed, for review · 2026-11-11 |
| Inputs | `docs/product/SPEC.md` v2.0 · `docs/product/DECISIONS.md` · `docs/architecture/REQUIREMENTS-EVALUATION.md` |
| Related | `DATA-MODEL.md` (entities and kinship engine) · `ADRS.md` (decisions with alternatives) |

## 1. Architecture drivers

The decisions in this design are driven, in order, by:

1. **Privacy enforced on the server.** Women's, minors' and help-request data must never reach a client that may not see it (NFR-020, D-015).
2. **A correct kinship graph.** Every feature reads it: paths, degrees, mahram guidance, audiences, statistics (FR-010–018, FR-072).
3. **Saudi compliance.**
   - PDPL: sensitive data, residency and consent (NFR-021).
   - NCNP family-fund rules (CR-001).
   - CST sender-ID rules (CR-004).
   - No money in the app (CR-002).
4. **A small team and agent-assisted development.** One language, a modular monolith, and strong tests.
5. **Elders and weak networks.** Fast first paint, a small offline cache, and simple mode (NFR-003/004, P-8).
6. **Change safety.** Every migration is backed up, reversible and reconciled (D-034).

## 2. System context

```mermaid
flowchart TB
  member([Member / relative]) -->|iOS and Android app| Q[(قُربى platform)]
  elder([Elder, simple mode]) --> Q
  editor([Family editor / tree owner]) -->|web console| Q
  treasurer([Fund treasurer and reviewer]) -->|web console| Q
  Q -->|OTP SMS| SMS[KSA SMS provider<br/>registered sender ID]
  Q -->|push: data-free payloads| PUSH[APNs / FCM]
  Q -->|deep links + wa.me| WA[WhatsApp on the user's phone]
  treasurer -->|bank transfers outside the app| BANK[Fund bank accounts<br/>sadaqa and zakat]
  Q -. one-time import .-> OLD[Father's existing app data]
  member -->|bank transfer + receipt upload| BANK
```

The platform never holds or moves money (ADR-0005). WhatsApp is reached only through `wa.me` links and universal links back to the app (ADR-0007).

## 3. Containers

```mermaid
flowchart LR
  subgraph Clients
    APP[Mobile app<br/>React Native · Expo<br/>RTL · offline cache]
    WEB[Web console<br/>Next.js<br/>editors · treasurer · moderators]
  end
  subgraph KSA region
    API[API: Node.js modular monolith<br/>NestJS · REST + typed client]
    WRK[Workers<br/>reminders · notifications · imports · reports]
    DB[(PostgreSQL 16<br/>row-level security · pg_trgm)]
    Q[(Redis<br/>queues · cache · rate limits)]
    OBJ[(Object storage<br/>photos · receipts · audio)]
    KMS[Key management<br/>envelope encryption]
    LOG[Logs · metrics · audit store]
  end
  APP -->|HTTPS| API
  WEB -->|HTTPS| API
  API --> DB
  API --> Q
  API --> OBJ
  API --> KMS
  WRK --> DB
  WRK --> Q
  WRK -->|OTP| SMS[SMS provider]
  WRK -->|push| PUSH[APNs/FCM]
  API --> LOG
```

| Container | Technology (ADR-0001) | Notes |
|---|---|---|
| Mobile app | React Native with Expo, TypeScript | One codebase for iOS and Android. `I18nManager` forced RTL. `Intl` with the `islamic-umalqura` calendar. A SQLite cache for offline reads. Accessibility props mandatory (lint rule). |
| Web console | Next.js, TypeScript | Editors (knowledge, conflicts, imports), treasurer (cases, matching, disbursements, reports), moderators. Not for members in v1. |
| API | Node.js 22 LTS, NestJS, Zod validation, OpenAPI-generated client | A modular monolith (ADR-0002). Each module owns its tables; there are no cross-module joins outside defined read models. |
| Workers | Same codebase, BullMQ on Redis | Reminders, notification fan-out, import jobs, audience recomputation, report generation. |
| Database | Managed PostgreSQL 16 | The kinship graph lives here (ADR-0003). Row-level security is defence-in-depth behind the policy engine (ADR-0004). |
| Object storage | S3-compatible, in-Kingdom | Private buckets with signed URLs (5 min). Image derivatives. EXIF stripped (removes location). |
| Keys | Cloud KMS in-Kingdom | Envelope encryption for private notes, help requests and receipts (ADR-0011). |

## 4. Modules (inside the API)

```mermaid
flowchart TB
  ID[identity<br/>accounts · OTP · devices · guardians]
  KG[kinship<br/>persons · relations · claims · paths · degrees]
  POL[policy<br/>audiences · visibility · mahram sets · consents]
  KN[knowledge<br/>family/tribe pages · revisions · sources · narrations]
  FEED[feed<br/>posts · news consent · reactions · congratulations]
  SIL[silah<br/>contact log · private notes · reminders · brief · reconnect]
  CAL[calendar<br/>occasions · RSVP · Umm al-Qura]
  ELD[elders<br/>rota · weekly question · voice answers]
  IH[ihsan<br/>cases · contributions · receipts · disbursements · zakat ledger]
  NOT[notify<br/>push · quiet hours · lock-screen redaction]
  MOD[moderation<br/>reports · actions]
  AUD[audit<br/>append-only access and change log]
  IMP[import<br/>father's app · GEDCOM · dry run · reconcile]
  ID --> KG
  KG --> POL
  POL --> FEED
  POL --> KN
  POL --> SIL
  POL --> IH
  POL --> CAL
  POL --> ELD
  FEED --> NOT
  SIL --> NOT
  CAL --> NOT
  IH --> NOT
  KN --> MOD
  FEED --> MOD
  IMP --> KG
  IMP --> KN
  ID --> AUD
  POL --> AUD
  IH --> AUD
```

**Rule:** every read of person-scoped data goes through `policy`. Modules never query another module's tables to decide visibility themselves.

## 5. Key designs

### 5.1 Kinship engine (details in `DATA-MODEL.md` §3)
- **Storage.** Persons are nodes. Relations are typed edges: `PARENT_OF` (biological), `SPOUSE_OF` (with start/end), and `MILK_MOTHER_OF` (with evidence and confirmation state). Milk father and milk siblings are **derived**, never stored.
- **Paths.** Bidirectional BFS in the service over a cached adjacency list per connected component, held in Redis and invalidated on edge change. A family of 25k nodes fits comfortably in memory. Recursive CTEs serve as a fallback and for audits.
- **Degree.** The shortest blood path in parent/child steps (E-03). In-law and milk links are flagged scopes, not degrees.
- **Titles.** A rule table maps path signatures to Arabic titles. For example, `F,F,S` → «عمّ أبيك» and `M,Z,S` → «ابن خالة أمك» (FR-017).
- **Mahram guidance.** A **versioned, scholar-approved rule table** evaluated over paths. Unknowable facts produce `needs_confirmation`, never `true` (E-04, D-031). Results are stored only for women who consent, as `mahram_set` rows with the rule-table version.

### 5.2 Privacy and visibility (ADR-0004)
- Every person-scoped object carries an **audience**: `self`, `mahrams_and_women`, `confirmed_relatives`, `degree<=n`, `family_space`, `tribe`, or an explicit list.
- `policy.canView(viewer, object)` is evaluated **in the API before serialisation**. Feeds are filtered before ranking and pagination, so counts and reach numbers never leak hidden items.
- **Defence in depth:** PostgreSQL row-level security policies use a session variable `app.viewer_id` and precomputed `audience_members` for hot paths (feeds). A bug in a module query cannot return rows the viewer may not see.
- **Name rendering:** `policy.displayName(viewer, person)` returns the woman's chosen form (name / kunya / "بنت فلان") for non-mahrams. Women without accounts default to "بنت فلان" (E-05).
- **Push payloads carry no content:** "لديك تنبيه جديد", and the app fetches details after unlock. This satisfies lock-screen redaction (FR-074) and keeps sensitive text off third-party push infrastructure (PDPL).

### 5.3 Invitation and record linking (FR-002/003)

```mermaid
sequenceDiagram
  actor Inviter
  participant App
  participant API
  participant WA as WhatsApp
  actor Invitee
  actor Owner as Tree owner
  Inviter->>App: Add relative (or pick a node) → Invite
  App->>API: POST /invites {personId}
  API-->>App: invite token (single use, 14 days, bound to personId)
  App->>WA: wa.me/?text=… + universal link
  Invitee->>App: opens link → app / store
  App->>API: POST /auth/otp {phone 05xxxxxxxx}
  API->>Invitee: SMS OTP (registered sender ID)
  Invitee->>API: verify OTP + token
  API-->>Invitee: record preview (minimal fields only)
  alt This is me
    Invitee->>API: claim(personId)
    API->>Owner: approval request
    Owner->>API: approve → link account↔person, audit + revision
  else Needs correction
    Invitee->>API: correction text → owner review queue
  else Not me
    API->>API: discard verification data, notify owner gently
  end
```

### 5.4 Publishing news about someone (FR-031, E-07)
A draft about person X is held as `pending_subject_consent`. X (or the guardian) gets an approval request; illness and death also need a family confirmer. Once approved, the post is fanned out to the audience. The WhatsApp share uses the exact approved text (FR-034).

### 5.5 صلة features (cheap, private, high value)
- The contact log and private notes belong to the author and are field-encrypted. No one else can read them, not even editors.
- **Brief (FR-042)** is computed on the device from cached data: the user's own notes and the visible news about X. It works offline. The share text is built from an allow-list of fields that excludes notes tagged `sensitive` (health, finance) (D-032).
- **Reminders:** `next_due = last_contact_at + frequency`, scheduled by a worker and respecting quiet hours in the user's time zone.

### 5.6 Calendar
- Occasions are stored as instants plus a `calendar` and `precision` (E-18).
- Display uses `Intl.DateTimeFormat('ar-SA-u-ca-islamic-umalqura')`, with a server-side table to cover sighting adjustments announced officially.
- A regression test pins **1 Jumada II 1448 = 11 Nov 2026** and **1 Rajab 1448 = 10 Dec 2026**.

### 5.7 Ihsan and the family fund (ADR-0005)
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
Arabic normalisation is applied on write: ا/أ/إ/آ→ا, ى→ي, ة→ه, diacritics and tatweel removed, «عبد ال» joined. Matching uses `pg_trgm` similarity. Results are filtered by `policy` before ranking.

### 5.10 Import from the father's app (FR-016, E-11)
1. Take a **read-only snapshot** of the source. Checksum and store it encrypted.
2. **Map** source fields to the data model in a staging schema.
3. Run a **dry run**. The report covers: persons, relations, orphans, cycles (a person as their own ancestor), duplicate names under the same parents, impossible dates, and missing genders.
4. The owner reviews and fixes issues **in the source or the mapping**, never by hand in production.
5. **Import** inside one transaction per family space, tagged with an `import_batch_id`.
6. **Reconcile:** counts and spot-checks must match 100 %.
7. **Rollback** means deleting by `import_batch_id`. This is tested in staging before production.

The old app stays read-only until reconciliation is signed off (D-034).

## 6. Hosting, residency and security

### 6.1 Region

All production data stays in Saudi Arabia (D-036). Candidate providers, as reported in July 2026 (**verify before contracting**):
- **Google Cloud Dammam:** operating.
- **Oracle Cloud Jeddah:** live since 2020.
- **Oracle Cloud Riyadh:** live since 2024.
- **stc Cloud:** in-Kingdom data centres.
- **Microsoft Azure Saudi Arabia East:** targeted for Q4 2026.
- **AWS Saudi Arabia region:** committed, targeted for 2026.

**Recommendation:** use Google Cloud Dammam if Cloud Run, Cloud SQL for PostgreSQL, Cloud Storage, Memorystore and Cloud KMS are all confirmed available there. Otherwise use Oracle Riyadh with managed Kubernetes and PostgreSQL. Containers and Postgres keep the choice portable (ADR-0006).

### 6.2 PDPL controls (NFR-021)
- Register on the **National Data Governance Platform**.
- Appoint a **DPO**: likely required, because processing sensitive data (tribal origin, health, location) is core to the product.
- Keep a **record of processing activities**.
- Use **consent records** with versioned notices, plus withdrawal.
- Provide **data-subject rights** endpoints: export, correct, delete.
- Follow a **breach runbook** with notice to SDAIA within **72 hours**.
- Practise **data minimisation for non-users** (E-06).
- Set **retention schedules**: help-request details 90 days after closure; OTP logs 30 days; audit logs 5 years (to be confirmed with legal).

### 6.3 Security
- OTP rate limits per phone, IP and device. Refresh tokens are bound to the device. Account recovery requires a guardian or the tree owner.
- TLS 1.2+ everywhere. Data encrypted at rest. Envelope encryption for private notes, help requests and receipts. Secrets live in the provider's secret manager.
- Uploaded images have EXIF stripped and are served through signed URLs only.
- Admin actions (editor, treasurer, moderator) require 2-step verification on the web console. Every privileged read is audited.
- OWASP ASVS L2 as the baseline. Penetration test before the public launch.

## 7. Quality, delivery and operations

| Area | Plan |
|---|---|
| Environments | `dev` (synthetic data only) → `staging` (anonymised import rehearsal) → `prod`. Real personal data never leaves prod. |
| CI | Lint, type-check, unit tests (kinship rules, mahram table, calendar), API contract tests, **policy tests** (a matrix of viewer × object × audience), e2e flows ported from `tests/scenarios.js`, axe accessibility on web, Detox/Maestro on mobile. |
| Policy test matrix | For each audience type, assert who **can** and **cannot** see the object, including women's default, minors, help requests and the fund. Required to merge. |
| Release | Feature flags per module. Staged rollout per family space. |
| Observability | Structured logs without personal data. Metrics: p95 latency and error rate. Product metrics: aggregate logged contacts only (D-002). |
| Backups and DR | Daily snapshots plus point-in-time recovery (RPO ≤ 5 min), copied to a second in-Kingdom location. A monthly restore drill. RTO ≤ 4 h (NFR-010/011). See `docs/operations/BACKUP-AND-RESTORE.md`. |

## 8. Requirement coverage

| Requirement area | Covered by |
|---|---|
| FR-001–005 | identity, §5.3 |
| FR-010–018 | kinship, §5.1, import §5.10 |
| FR-020–025 | knowledge, moderation |
| FR-030–035 | feed, notify, §5.4 |
| FR-040–044 | silah, §5.5 |
| FR-050–056 | calendar §5.6, elders, §5.8 |
| FR-060–065 | ihsan, §5.7 |
| FR-070–075 | policy §5.2, identity |
| NFR-001–004 | mobile app design, offline cache |
| NFR-010–011 | §7 |
| NFR-020–023 | §5.2, §6 |
| NFR-030–031 | DoD in `AGENTS.md`, CI |
| CR-001–007 | §5.7, §6.2, the SMS provider, the scholar review |

## 9. Delivery roadmap

| Phase | Scope | Exit criteria |
|---|---|---|
| **0. Validate** (4–6 weeks) | Show the prototype to the father. Get the old-app export. Name the operator entity, the scholar and the pilot families. Legal review (PDPL, fund). | Open questions in the evaluation §5 answered. Decisions logged. |
| **1. MVP** (≈ 12–16 weeks) | Identity and invitations, the kinship engine and import, tree and list, timeline and news with consent, person page, contact log and reminders, **brief**, calendar, notifications, privacy settings (manual), data rights. | Import reconciled at 100 %. Policy matrix green. Pilot (3–5 families) live. |
| **Pilot** (4–6 weeks) | Measure logged contacts per active user per week and week-4 retention. Gather qualitative feedback. | Go / adjust / stop decision recorded. |
| **2. Knowledge and care** | Family and tribe pages with governance, lineage card, kinship titles, two-witness verification, elders and rota, simple mode, reconnect, travel, tree linking, **mahram guidance after scholar sign-off**. | Scholar sign-off documented. Moderation SLA met. |
| **3. Ihsan** | Cases, contributions with receipts, anonymous messaging, treasurer console, zakat ledger, reports, weekly-question audio. | Licensed fund contracted. Data processing agreement signed. Audit export accepted by the auditor. |
| Later | Bank API matching, OCR import of printed trees, a member web app, an AI assistant **only where justified** (D-028). | — |

**Team (indicative):**
- 1 tech lead / backend
- 1 mobile engineer
- 0.5 web (console)
- 0.5 designer
- 0.5 QA, plus agent assistance under `AGENTS.md`
- Part-time: legal / DPO, Sharia reviewer, family editors

**Running cost (order of magnitude, not a quote):** for the MVP scale in E-13, managed Postgres, containers, Redis, storage and logs fit a small four-figure SAR monthly budget. SMS OTPs are the main variable cost. The sender ID is about SAR 299 a year through Unifonic, before message fees.

## 10. Top risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| People don't return (hypothesis fails) | Medium | High | Pilot gate before P2/P3 (E-01). Focus the MVP on the brief and reminders. |
| Lineage disputes split families | Medium | High | Narrations side by side, sources, no ranking, editors and moderation SLA, "not an official document". |
| Wrong mahram output exposes a woman's account | Low | **Severe** | Scholar-approved rule table, consent required, `needs_confirmation` for unknowable cases, policy test matrix. |
| PDPL violation (non-users, sensitive data) | Medium | High | Legal review in phase 0, minimisation, KSA residency, DPO, audits. |
| Fund regulatory issues | Medium | High | Ihsan last. A licensed fund is the controller. No money handled by the app. |
| Bad import corrupts the tree | Medium | High | Snapshot, dry run, reconcile, batch rollback, old app read-only until sign-off. |
| Elders can't use it | Medium | Medium | Simple mode, large targets, voice, guardian assistance, usability test with 5 elders in the pilot. |
