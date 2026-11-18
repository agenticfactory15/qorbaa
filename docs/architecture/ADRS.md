# Architecture Decision Records

Short ADRs. Each one has a status, context, decision, alternatives and consequences. Statuses:

- **Proposed:** awaiting review.
- **Accepted:** reviewed and agreed.
- **Superseded:** replaced by a later ADR.

When an ADR is accepted, record it as a decision in `docs/product/DECISIONS.md`.

---

## ADR-0001 — TypeScript monorepo: Expo (React Native) + Next.js + NestJS + PostgreSQL
**Status:** Superseded by ADR-0012 (D-040)

**Context:** We need iOS and Android apps, a web console for editors and treasurers, and an API. The team is small and agent-assisted. Arabic RTL and accessibility are essential.

**Decision:** Use one TypeScript monorepo (pnpm workspaces):
- `apps/mobile` (Expo)
- `apps/console` (Next.js)
- `services/api` (NestJS)
- `packages/{domain,kinship,policy,ui-tokens,i18n}` (shared)

**Alternatives:**
- **Flutter + Dart backend:** excellent RTL and UI control, but a second language and no code shared with the web console.
- **Native Swift/Kotlin:** two codebases, too costly.
- **Firebase-only backend:** fast to start, but harder residency guarantees in KSA and weak fit for server-side policy over a graph.

**Consequences:**
- Shared types and kinship/policy code across the API, workers and the client cache.
- Expo needs care for RTL edge cases and performance on low-end Android with large trees (use list virtualisation and a canvas renderer for the tree).

## ADR-0002 — Modular monolith, not microservices
**Status:** Accepted (D-040)

**Context:** About 13 modules, one team, strong consistency needs (graph + policy).

**Decision:**
- One deployable API plus workers.
- Modules with explicit interfaces and owned tables.
- Architecture tests forbid cross-module table access.

**Alternatives:** Microservices. Rejected: operational cost, and distributed policy checks are error-prone.

**Consequences:** A module can be extracted later if one needs to scale independently (likely candidate: notify).

## ADR-0003 — Kinship graph in PostgreSQL with in-memory traversal
**Status:** Superseded by ADR-0013 (no Redis; strategy decided by Spike A)

**Context:** Families have about 1–25k persons. Queries are paths, degrees, titles, audiences and mahram rules.

**Decision:**
- Store three typed edge kinds in Postgres. Everything else is derived.
- Traverse with BFS in the service over a per-component adjacency cache in Redis.
- Use recursive CTEs for audits and fallback.

**Alternatives:** A graph database (Neo4j). Rejected for now: a second datastore, a residency and hosting question, and it is unnecessary at this scale.

**Consequences:** Keep the edge count small and the derivation logic in `packages/kinship`, with exhaustive unit tests.

## ADR-0004 — Server-side policy engine + PostgreSQL RLS as defence in depth
**Status:** Accepted (D-046)

**Context:** Personal data audiences, blocks, help requests and private notes must never leak (NFR-020).

**Decision:**
- All reads pass through `policy.canView` before serialisation.
- Feeds are filtered before ranking and pagination.
- RLS policies on sensitive tables use `app.viewer_id`.
- A policy test matrix is required in CI.

**Alternatives:** Client-side filtering. Rejected: leaks by design.

**Consequences:**
- Feeds need a materialised `audience_member` table for performance.
- Every new object type must declare its audience.

## ADR-0005 — No payments inside the app
**Status:** Accepted (D-022, CR-002)

**Context:** Ihsan contributions go to a licensed family fund. Handling money would require payment licensing and extra regulation.

**Decision:**
- Contributors transfer from their bank to the fund's separate sadaqa or zakat IBAN, then upload a receipt.
- The treasurer matches contributions manually.
- Bank API matching comes later, only with bank and NCNP approval.

**Alternatives:** A payment gateway in the app. Rejected for now: regulatory and liability burden.

**Consequences:** Contribution states are `declared → matched / rejected`. The treasurer console is required.

## ADR-0006 — Host in a Saudi region; stay portable
**Status:** Superseded by ADR-0014 (D-041)

**Context:**
- PDPL residency and sensitive data.
- Provider status as of July 2026 (verify):
  - Google Cloud Dammam: operating.
  - Oracle Jeddah: live since 2020.
  - Oracle Riyadh: live since 2024.
  - Azure Saudi Arabia East: targeted for Q4 2026.
  - AWS Saudi region: targeted for 2026.

**Decision:**
- Prefer Google Cloud Dammam (Cloud Run, Cloud SQL Postgres, Cloud Storage, Memorystore, KMS), if every service is confirmed in-region.
- Otherwise use Oracle Riyadh or Jeddah.
- Containers and Postgres only, no proprietary databases.

**Consequences:** Infrastructure as code (Terraform). Moving providers means redeploying, not rewriting.

## ADR-0007 — WhatsApp via `wa.me` links and universal links only
**Status:** Accepted (D-009). With the PWA, "universal links" are ordinary HTTPS links.

**Decision:**
- Share with `https://wa.me/?text=<encoded>` (the documented click-to-chat format).
- Invitations carry an app universal link with a single-use token.
- No WhatsApp Business API automation.

**Consequences:**
- No cost, and no messaging on the user's behalf.
- The user chooses the recipient.
- The shared text must equal the preview (UX-SPEC §4).

## ADR-0008 — Phone OTP through a KSA SMS provider
**Status:** Superseded by ADR-0015 (SMS kept for recovery only)

**Decision:**
- Use a licensed KSA aggregator (e.g. Unifonic or Taqnyat) with a registered service sender ID.
- The operating entity provides the commercial registration (CR) and delegation letter.
- Rate-limit by phone, IP and device.

**Consequences:**
- Sender-ID registration costs about SAR 299 a year (Unifonic) and must be done before the pilot.
- Three-letter IDs need extra documents.

## ADR-0009 — "Around me now" by event check-in code, not location
**Status:** Proposed (E-16)

**Decision:**
- The host opens a check-in for an occasion, showing a QR or a short code.
- Attendees see their kinship with the others who checked in, for 2 hours.

**Alternatives:** GPS or Bluetooth proximity. Rejected: sensitive location data under PDPL, battery use and permissions.

**Consequences:** Only works at hosted gatherings. That is exactly the stated use case (D-020).

## ADR-0010 — Mahram guidance from a versioned, approved rule table
**Status:** Accepted; the table is approved by the owner and used for women's privacy only (D-060)

**Decision:**
- Rules are data (`rule_id`, `basis`, `path pattern`, `conditions`, `output`) with a version and the approver's name.
- Unknowable facts yield `needs_confirmation`.
- Results are stored only with the woman's consent and recomputed when the rules or the graph change.

**Consequences:**
- The approved definition (`DATA-MODEL.md` §3.4) feeds the women-only "mahrams and women only" audience and FR-072.
- An audit trail links each entry to its rule version.

## ADR-0011 — Envelope encryption for the most sensitive fields
**Status:** Proposed (NFR-022)

**Decision:**
- Private notes, help requests, receipts and fund IBANs are encrypted with per-tenant data keys wrapped by in-Kingdom KMS.
- Search never indexes these fields.

**Alternatives:** End-to-end encryption of private notes, so the server cannot read them. A good future option, but it complicates multi-device sync and recovery for elders. Revisit after the MVP.

**Consequences:** Key rotation runbook. Backups contain only ciphertext for these fields.

---

## ADR-0012 — PWA-first: React + Vite + TypeScript, NestJS, PostgreSQL
**Status:** Accepted (D-040)

**Context:** Growth comes from WhatsApp links; every install step loses invitees. Cost must stay low. Store apps may be needed later.

**Decision:**
- Member app: a PWA with React, Vite and TypeScript (`apps/web`); a separate admin app (`apps/admin`).
- API: NestJS modular monolith (`services/api`); PostgreSQL 16.
- No Next.js and no Redis at the start.
- Keep device-sensitive code (push, share, files, auth) behind adapters so **Capacitor** can wrap the app later without rewriting its core.

**Alternatives:** React Native with Expo (ADR-0001): store install required, two release pipelines. Next.js: server rendering is not needed for a logged-in family app.

**Consequences:** iPhone push needs the home-screen install (iOS 16.4+), so the inbox is the primary channel (ADR-0020). Spike C tests the iPhone journey.

## ADR-0013 — Kinship computation strategy
**Status:** Accepted: option (a), recursive queries + component id + graph version (D-083, Spike A results)

**Context:** Paths, multiple relations, close relatives, audiences and mahram sets over 10k–100k persons, with strict invalidation.

**Options to measure:** (a) recursive CTEs only; (b) in-process adjacency cache per connected component keyed by graph version; (c) an ancestor closure table maintained on write.

**Decision rule:** choose the simplest option that passes every Spike A criterion; keep the engine behind `packages/kinship` interfaces so the choice can change.

**Implementation (migration 004, `packages/kinship`, `services/api/src/kinship`):** "verified relative" is the component id lookup in SQL (option a), refreshed by a recursive query in the same transaction as every relation change, with the component's graph version bumped. Titles, relation lists, degree, close relatives, mahram and the path in names are computed by the `packages/kinship` engine over the one family component, cached per component and graph version (as Spike A measured the full relation list: in process). No closure table, no Redis.

## ADR-0014 — Economical start inside the Kingdom
**Status:** Accepted (D-041)

**Decision:** one VM in a Saudi region running API, workers, PostgreSQL and storage with Docker Compose; encrypted WAL and daily backups to a second KSA location; monthly restore tests. Assess a managed PostgreSQL before public launch. Containers and plain PostgreSQL keep the provider portable.

**Consequences:** we own patching and monitoring (ADR-0019). A single server is a single point of failure; RTO depends on a tested rebuild runbook.

## ADR-0015 — Low-cost login: personal link, passkeys, optional phone
**Status:** Superseded by ADR-0021 (MVP v3, D-069, D-080); the personal link and hand-off code carry over

**Decision (candidate):**
- The personal invitation link starts the first session after the father's-name check.
- Offer a **passkey** to protect the account and add devices.
- Phone in E.164 is optional, used for recovery; SMS OTP only when justified.
- A one-time **hand-off code** moves a session into the installed PWA if storage is not shared.
- WhatsApp OTP: interface designed, not enabled.

**Risks to test:** passkeys inside WhatsApp's in-app browser; session loss between Safari and the home-screen app; recovery for elders without passkeys.

## ADR-0016 — Tree layout separated from rendering; SVG first
**Status:** Accepted for the separation; renderer choice Proposed until Spike B (D-054). Applies to tablets and computers; phones use the focus view (D-068)

**Decision:** `packages/tree-layout` computes a window of boxes and lines; `packages/tree-render` defines the renderer interface with an HTML/SVG implementation first. A Canvas/WebGL renderer is added only if Spike B requires it. The list view reads the same layout window.

## ADR-0017 — Job queue in PostgreSQL
**Status:** Accepted (D-040)

**Decision:** use a PostgreSQL-backed queue (e.g. pg-boss or Graphile Worker) for reminders, push, imports and recomputation. Add Redis only if measurements show the database cannot carry the load.

## ADR-0018 — Records and persons: reversible identity links
**Status:** Accepted (D-042)

**Decision:** relations attach to `person_record`s; each record points at a logical `person`; linking and unlinking change only that pointer and are logged in `identity_link` with actor, reason and time. No automatic merges. Imported records keep their `legacy_id`.

**Consequences:** queries resolve records to persons through the current pointer; the kinship engine's graph version bumps on every link change.

## ADR-0019 — Agent-assisted operations with a non-AI baseline
**Status:** Accepted (D-056)

**Decision:** baseline monitoring, restarts and backups run as ordinary services. AI agents receive metrics and scrubbed logs, open issues and pull requests, and may run only allow-listed safe actions. No access to the user database or production secrets. Human approval for destructive or data-affecting actions. Details: `docs/operations/AGENT-OPS.md`.

## ADR-0020 — In-app inbox first, Web Push second
**Status:** Accepted (D-055)

**Decision:** every notification is an inbox item; Web Push delivers a content-free alert that opens the inbox item after a permission check. Caps and dedupe are enforced in workers. (Quiet hours were removed by D-130.)

## ADR-0021 — Sign-in with Google or email after family verification (Apple later)
**Status:** Accepted (D-069, D-080, D-084, D-088); the in-app-browser behaviour is measured in Spike C

**Context:** MVP v3 makes Google sign-in the default, without paid SMS or passkeys. Login must stay separate from lineage verification (D-051).

**Decision:**
- The personal invitation link opens the first session after the father's-name check (as built).
- Before onboarding ends the member chooses **Google** (OpenID Connect, authorization code with PKCE, server-side; only the `sub` is stored) or **email with password** (verified by link, Argon2id, rate limits, reset by email).
- New devices and the installed PWA sign in with that method; sessions are listed and can be ended.
- Inside WhatsApp's in-app browser, if a provider refuses, show «افتح في المتصفح» with steps.
- ~~Last fallback: a verified relative issues a recovery link~~ removed by D-092: until a sign-in is saved a new personal invitation reopens the same account; after that, recovery is through the member's own email or Google only.
- Passkeys, phone OTP and WhatsApp OTP stay designed in, not enabled.

**Implementation (migration `002_sign_in.sql`, `services/api/src/identity`):** a Google account or an email address never creates an account; accounts come only from the family check, so an unlinked Google account is told «غير مرتبط». Google uses scope `openid` only (just `sub`), state bound to the browser by cookie, nonce and audience checked; the ID token comes straight from Google's token endpoint over TLS (OIDC Core §3.1.3.7 (6)). Passwords: 8 to 128 characters, no composition rules, Argon2id (m = 19 MiB, t = 2, p = 1). Rate limits in PostgreSQL: 5 failed sign-ins per address and 30 per IP per 15 minutes, 3 mails per address and 10 per IP per hour. Wrong password and unknown address get the same answer; «نسيت كلمة المرور» always gets the same answer and sends only to a verified address. Mail sits behind an adapter: **until a provider is chosen nothing is sent**, the API reports `mail: false`, and the app hides «نسيت كلمة المرور» and says the confirmation link was not sent. The app shows only the methods `GET /api/auth/methods` reports as working (D-027).

**Consequences:** dependencies on Google sign-in and a transactional email sender (Apple, with its yearly developer fee, is deferred by D-088); password storage and reset add attack surface (rate limits, breach-safe hashing, no password hints). Providers receive only the sign-in itself, no family data (PDPL review lists them as processors).
