# Architecture Decision Records

Short ADRs. Each one has a status, context, decision, alternatives and consequences. Statuses:

- **Proposed:** awaiting review.
- **Accepted:** reviewed and agreed.
- **Superseded:** replaced by a later ADR.

When an ADR is accepted, record it as a decision in `docs/product/DECISIONS.md`.

---

## ADR-0001 — TypeScript monorepo: Expo (React Native) + Next.js + NestJS + PostgreSQL
**Status:** Proposed (D-037)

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
**Status:** Proposed

**Context:** About 13 modules, one team, strong consistency needs (graph + policy).

**Decision:**
- One deployable API plus workers.
- Modules with explicit interfaces and owned tables.
- Architecture tests forbid cross-module table access.

**Alternatives:** Microservices. Rejected: operational cost, and distributed policy checks are error-prone.

**Consequences:** A module can be extracted later if one needs to scale independently (likely candidate: notify).

## ADR-0003 — Kinship graph in PostgreSQL with in-memory traversal
**Status:** Proposed

**Context:** Families have about 1–25k persons. Queries are paths, degrees, titles, audiences and mahram rules.

**Decision:**
- Store three typed edge kinds in Postgres. Everything else is derived.
- Traverse with BFS in the service over a per-component adjacency cache in Redis.
- Use recursive CTEs for audits and fallback.

**Alternatives:** A graph database (Neo4j). Rejected for now: a second datastore, a residency and hosting question, and it is unnecessary at this scale.

**Consequences:** Keep the edge count small and the derivation logic in `packages/kinship`, with exhaustive unit tests.

## ADR-0004 — Server-side policy engine + PostgreSQL RLS as defence in depth
**Status:** Proposed

**Context:** Women's and minors' visibility, help requests and private notes must never leak (NFR-020).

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
**Status:** Proposed (CR-002)

**Context:** Ihsan contributions go to a licensed family fund. Handling money would require payment licensing and extra regulation.

**Decision:**
- Contributors transfer from their bank to the fund's separate sadaqa or zakat IBAN, then upload a receipt.
- The treasurer matches contributions manually.
- Bank API matching comes later, only with bank and NCNP approval.

**Alternatives:** A payment gateway in the app. Rejected for now: regulatory and liability burden.

**Consequences:** Contribution states are `declared → matched / rejected`. The treasurer console is required.

## ADR-0006 — Host in a Saudi region; stay portable
**Status:** Proposed (D-036)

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
**Status:** Proposed (D-009)

**Decision:**
- Share with `https://wa.me/?text=<encoded>` (the documented click-to-chat format).
- Invitations carry an app universal link with a single-use token.
- No WhatsApp Business API automation.

**Consequences:**
- No cost, and no messaging on the user's behalf.
- The user chooses the recipient.
- The shared text must equal the preview (UX-SPEC §4).

## ADR-0008 — Phone OTP through a KSA SMS provider
**Status:** Proposed (FR-004, CR-004)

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

## ADR-0010 — Mahram guidance from a versioned, scholar-approved rule table
**Status:** Proposed (D-031)

**Decision:**
- Rules are data (`rule_id`, `basis`, `path pattern`, `conditions`, `output`) with a version and the approver's name.
- Unknowable facts yield `needs_confirmation`.
- Results are stored only with the woman's consent and recomputed when the rules or the graph change.

**Consequences:**
- The scholar's sign-off is a release gate for FR-072.
- An audit trail links each entry to its rule version.

## ADR-0011 — Envelope encryption for the most sensitive fields
**Status:** Proposed (NFR-022)

**Decision:**
- Private notes, help requests, receipts and fund IBANs are encrypted with per-tenant data keys wrapped by in-Kingdom KMS.
- Search never indexes these fields.

**Alternatives:** End-to-end encryption of private notes, so the server cannot read them. A good future option, but it complicates multi-device sync and recovery for elders. Revisit after the MVP.

**Consequences:** Key rotation runbook. Backups contain only ciphertext for these fields.
