# Requirements Evaluation

> **History (v2.1 evaluation).** Scope and phases here predate MVP v3.0 (D-069): the current scope is `docs/product/MVP-V3-SCOPE.md` and `SPEC.md` §11. Login is now Google sign-in (ADR-0021), so E-26 applies to Google sign-in in in-app browsers.

| | |
|---|---|
| Scope | `docs/product/SPEC.md` v2.0 (FR-001…FR-075, NFR-001…NFR-031, CR-001…CR-007) and `docs/product/DECISIONS.md` (D-001…D-037) |
| Method | Each requirement was checked for value, clarity, consistency, feasibility, testability and risk. Then a production architecture was stress-tested against them. |
| Date | 2026-11-11 · updated 2026-11-12 after the final decisions (§6) |

## 1. Verdict

The requirements are **strong on purpose and UX**. They are unusually explicit about privacy, dignity and honesty, and a working 26-screen prototype backs them. They are **not yet ready to build as one release**. Four things block a confident build:

1. **The core hypothesis is untested.** Nobody has yet shown that relatives return weekly and act (call, visit) because of the app. The whole product rests on this (D-002).
2. **Three areas need outside decisions before engineering:**
   - Sharia rules for the mahram engine (D-031).
   - The legal and regulatory setup of the family fund (D-023).
   - PDPL treatment of data about people who are not users (relatives in the tree who never joined).
3. **The data migration source is unknown.** The father's existing app is the first data source (D-003), but its format, size and quality are unknown.
4. **Scope is large.** There are about 70 functional requirements across 8 modules. A first release that tries all of them will be late and shallow.

The recommendation is a **phased plan** (Architecture §9): validate, then an MVP around tree, timeline, person page, brief and calendar, then knowledge and elders, and Ihsan last once the fund is licensed.

## 2. Scorecard by module

Scores run from 1 (weak) to 5 (strong).

| Module | Value | Clarity | Feasibility | Testability | Risk | Comment |
|---|---|---|---|---|---|---|
| Onboarding and invitations (FR-001–005) | 5 | 4 | 5 | 4 | Low | Clear. Needs the record-claim conflict rules (two people claiming one record). |
| Kinship tree (FR-010–018) | 5 | 3 | 4 | 4 | Medium | "Degree" is undefined. Multi-family duplicates are undefined. Import is unknown. |
| Knowledge and lineage (FR-020–025) | 4 | 4 | 4 | 4 | **High (social)** | Lineage disputes can split families. The governance UX is good; moderation staffing is unplanned. |
| Timeline and publishing (FR-030–035) | 5 | 4 | 5 | 5 | Medium | Consent for news about others needs a real flow, not a checkbox. |
| صلة features (FR-040–044) | 5 | 5 | 5 | 5 | Low | The strongest differentiator. Cheap to build: uses only data the user owns. |
| Calendar, elders, travel (FR-050–056) | 4 | 4 | 4 | 4 | Medium | GPS for "around me" is a sensitive-data liability. A simpler design is proposed (E-16). |
| Ihsan and fund (FR-060–065) | 5 | 3 | 3 | 3 | **High (legal and financial)** | Depends on a licensed fund, its bank, a two-signature process and audits. Out of engineering's control. |
| Privacy (FR-070–075) | 5 | 3 | 4 | 4 | **High (religious and legal)** | Mahram rules need a scholar-approved rule table. Defaults for women without accounts are undefined. |
| NFRs | 5 | 4 | 4 | 4 | Medium | Missing: target scale, retention periods, moderation SLA. |

## 3. Findings

**Severity:** **B** = blocks build of that module · **M** = must resolve before that module ships · **S** = should resolve.

| # | Finding | Affects | Sev. | Recommendation |
|---|---|---|---|---|
| E-01 | The retention/engagement hypothesis is unvalidated. | D-002, all | B (for scale-up) | Run a 4–6 week pilot (3–5 families, 15–20 people) on the MVP before building P2/P3. Measure logged contacts per active user per week and week-4 retention. |
| E-02 | About 70 FRs in one release is too much. | All | M | Phase per Architecture §9. MVP = FR-001–016, 030–035, 040–042, 044, 050, 070–075. |
| E-03 | "Kinship degree" (scope filter, reach counts) is undefined. | FR-030, FR-032 | M | Define it as the number of parent/child steps on the shortest blood path (siblings = 2, uncles = 3, first cousins = 4). In-laws and milk kin are separate scopes, not degrees. Record as a decision. |
| E-04 | The mahram engine has no authoritative rule table. Some cases need facts that should not be stored (e.g. whether a marriage was consummated, for step-daughters). | FR-072, D-031 | **B** for FR-072 | Ship a **versioned rule table** reviewed by a named scholar. Cover lineage (أصول، فروع، فروع الأبوين، أولاد الأجداد المباشرون), marriage (زوج الأم، ابن الزوج، أبو الزوج، زوج البنت) and milk equivalents with their conditions. Cases needing private facts return **"needs her confirmation"**, never an automatic yes. |
| E-05 | Visibility of women **without accounts** (records added by relatives) is undefined. | FR-070/071, D-015 | M | Default: shown to non-mahrams as "بنت فلان" with an illustrative avatar. Her full name and photo are visible to her mahrams and women. She can change this when she joins. Record as a decision. |
| E-06 | PDPL basis for processing data about **non-users** (people in the tree who never joined, the deceased, minors) is undefined. | FR-010, NFR-021 | **B** (legal) | Get legal advice. Likely approach: legitimate interest for basic genealogical facts, minimal fields for non-users, a claim/takedown path, no sensitive fields (health, tribe membership beyond the family page) for non-users. |
| E-07 | Consent for news about someone is a checkbox. | FR-031, CR-007 | M | The subject (or guardian) gets an approval request. The post is held until approved. Approval can be pre-granted per relative. |
| E-08 | Help requests reveal financial distress, the most sensitive data in the system. | FR-063 | M | Treasurer-only access, field encryption, an access audit, a retention limit (e.g. delete details 90 days after closure), and no inclusion in analytics. |
| E-09 | The fund's legal relationship to the app operator is undefined (controller / processor, who signs the data processing agreement). The NCNP rules were summarised, not verified. | FR-060–065, CR-001 | **B** for Ihsan | Get legal review. The fund is the controller of case data; the operator is its processor. Verify the official NCNP text. |
| E-10 | The same person appears in several family trees (a mother belongs to her father's family). Duplicates and merge rules are unspecified. | FR-010, FR-015 | M | Use **one global person graph** with **family spaces** for governance. Duplicates are linked by a consent-based "same person" claim, never merged destructively. |
| E-11 | The import source (father's app) is unknown. | FR-016, D-003 | **B** for MVP data | Obtain an export and schema now. Build the importer with a dry run, a reconciliation report and a rollback. |
| E-12 | Many acceptance criteria are summaries, not tests. | All | S | Convert each MVP FR into Given/When/Then. The prototype journeys in `tests/scenarios.js` are a starting point. |
| E-13 | Target scale is unstated. | NFR-003/010 | S | Assume year one: 20 family spaces, ≈ 25k person records, 5–10k accounts, 1k daily active. Design for 10× without re-architecture. |
| E-14 | Offline support for everything is costly. | NFR-004 | S | Scope offline to a read cache (person, brief, calendar) and a queued contact log. |
| E-15 | Elder voice answers need storage, the elder's consent and family-only access. | FR-053 | M (P3) | Store audio in KSA object storage with family-space access. Transcription is optional and opt-in. |
| E-16 | "Around me now" via GPS is sensitive location data. | FR-056, D-020 | M | **Use an event code instead of GPS.** The host shows a QR/code at the gathering; attendees who check in see their kinship with each other for 2 hours. No location collected at all. |
| E-17 | Arabic name search needs normalisation (ا/أ/إ/آ, ى/ي, ة/ه, diacritics, "عبد ال" spacing). | FR-012 | M | Normalise on write and query. Use trigram similarity for fuzzy matching. |
| E-18 | Historical dates are approximate and often Hijri (e.g. "نحو ١١٥٠هـ"). | FR-010/020 | M | The date model stores the calendar, precision (exact/year/approximate/range) and source. Never convert an approximate Hijri year to a fake exact Gregorian date. |
| E-19 | Moderation of lineage disputes and boasting has no owner or SLA. | FR-025 | M | Each family space names 2+ editors. Reports go to them first, then to an operator moderator within 72 h. |
| E-20 | Minors' accounts: age and guardianship are not verified. | FR-073 | M | Guardian-created accounts for under-18s, with restricted contact and audience by default. |
| E-21 | Photos: the prototype uses illustrative avatars (D-014), but production is unspecified. | D-014, D-015 | S | Production allows real photos. A woman's photo is visible exactly to the audience that can see her account; it is never blurred. Default to an illustrative avatar until she uploads one. Needs owner confirmation. |
| E-22 | Notification quiet hours need the user's time zone (relatives abroad). | FR-074 | S | Store an IANA time zone per account. Schedule on the server. |
| E-23 | The SMS sender ID needs an organisation with a CR and registration fees, and three-letter IDs need extra documents. | FR-004, CR-004 | M | Decide which legal entity operates the app (owner's company or the fund) before the MVP. |
| E-24 | Data residency: as of mid-2026 not every hyperscaler had a live KSA region. | NFR-021, D-036 | M | Choose a provider with a live in-Kingdom region (Architecture §6). |

## 4. Conflicts and how they resolve

| Apparent conflict | Resolution |
|---|---|
| "Don't hide women's photos" (D-015) vs "visible only to mahrams and women" (FR-070) | Not a conflict. Photos are shown in full **to whoever can see her account**. The audience is restricted; the image is not altered. |
| Tribe-wide timeline scope (FR-030) vs women's default privacy | A tribe-scope feed never includes posts whose audience excludes the viewer. Audience filtering happens on the server before ranking. |
| Lineage card sharing (FR-024) vs disputed narrations (FR-021) | Only confirmed links can be shared (D-030). |
| Brief shares with a companion (FR-042) vs "only you can see it" | Fixed: shared text excludes sensitive notes and the copy says so (D-032). |
| Gamification ban (D-026) vs success metric (D-002) | The metric is aggregate and internal. Users never see counts or rankings of their own or others' contacts. |

## 5. Open questions for the product owner (as of 2026-11-11; see §6 for answers)

1. **Migration:** can we get an export of the father's app (format, number of persons, fields, photos)? (E-11)
2. **Operator entity:** which legal entity runs the app, registers the SMS sender ID and signs agreements with the fund? (E-09, E-23)
3. **Scholar:** who reviews the mahram rule table and zakat wording? (E-04)
4. **Kinship degree:** do you accept the definition in E-03?
5. **Women without accounts:** do you accept the default in E-05?
6. **Photos in production:** real photos allowed, as in E-21?
7. **Pilot:** which 3–5 families would try the MVP first? (E-01)
8. **"Around me now":** do you accept the event-code design in E-16?

## 6. Update 2026-11-12: status after the final decisions

The owner closed the review rounds with decisions D-038 to D-058. The requirements are now **ready to build in phases**: the MVP scope is frozen (SPEC §10), the remaining technical unknowns have measurable spikes (`VALIDATION-PLAN.md`), and the foundation can start in parallel.

### 6.1 Findings: status

| # | Status | How |
|---|---|---|
| E-01 | Open (by design) | Pilot gate stays (Architecture §9) |
| E-02 | **Resolved** | MVP frozen (D-039, SPEC §10) |
| E-03 | **Resolved** | Degree definition adopted; close relatives = degree ≤ 4 plus in-law and milk rules (D-047) |
| E-04 | **Resolved** | Mahram definition approved by the owner, used for women's privacy only (D-060); consummation never stored |
| E-05 | **Resolved differently** | No special default for women; unregistered persons show minimal lineage only (D-046, D-050) |
| E-06 | Open (legal) | Policy written (D-050); legal review before real data |
| E-07 | Unchanged | News consent flow (FR-031) |
| E-08 | Deferred | Ihsan is P3 and hidden in the MVP (D-039) |
| E-09 | Deferred | P3 |
| E-10 | **Resolved** | Global person graph with reversible record links (D-042, ADR-0018) |
| E-11 | Partly resolved | Old app is a data source only (D-057); export still to obtain |
| E-12 | Open | Convert MVP FRs to Given/When/Then during phase 0 |
| E-13 | **Resolved** | Binding targets 10k and 100k persons (D-058) |
| E-14 | Unchanged | Offline read cache (NFR-004) |
| E-15 | Deferred | P3 |
| E-16 | Unchanged | Event code design (ADR-0009), P3 |
| E-17 | Unchanged | Arabic normalisation (§5.9) |
| E-18 | Unchanged | Date model |
| E-19 | **Resolved differently** | No editors: everyone edits with change sets, reverts and confirmations; reports go to the super admin (D-043, FR-026) |
| E-20 | **Retired** | Minors not treated differently (D-048) |
| E-21 | **Resolved** | Real photos allowed, never blurred; audience by the owner's setting (D-046) |
| E-22 | **Resolved** | IANA time zone per account (D-055) |
| E-23 | Mostly avoided | SMS only for recovery; sender ID needed only if SMS is used (D-051) |
| E-24 | **Resolved** | Economical KSA VM; residency as a project decision (D-041) |

### 6.2 New findings

| # | Finding | Sev. | Response |
|---|---|---|---|
| E-25 | On iPhone, a home-screen web app may not share its session with Safari or WhatsApp's in-app browser; invitees could be logged out after installing. | M | One-time hand-off code; tested in Spike C (C5). |
| E-26 | Passkeys may not work inside WhatsApp's in-app browser. | M | "Open in Safari" path; Spike C (C3). |
| E-27 | Public invitations can be abused to impersonate someone. | M | Two confirmations from close relatives, «ليس هو» pause, no private data before verification, rate limits (FR-006). |
| E-28 | Open editing invites vandalism and honest mistakes. | M | Change sets, reverts, sensitive edits pending until confirmed, bulk revert by the super admin (FR-026). |
| E-29 | Operations agents could leak personal data to AI services outside the Kingdom. | M | Metrics and scrubbed logs only, tested scrubbing, no database access (D-056, AGENT-OPS §3). |
| E-30 | One human owner is a single point of failure for operations. | S | Baseline automation without AI; name a backup technical person before the wider launch. |
| E-31 | Father's-name verification is weak on its own (names are known inside a family). | S | The link is personal and single-use, sent by a verified relative to a known contact; the inviter is told when the invitee joins and can report a wrong join, which is reversible. Stronger checks can be added for sensitive actions (D-051). |
| E-32 | "Mahrams and women only" has a different practical meaning for men. | S | **Resolved:** offered to women only (D-060). |

### 6.3 Open questions now

1. ~~Mahram definition~~ approved (D-060).
2. **Old app export:** a sample file or a description of its fields (D-057).
3. **Backup technical person** before the wider launch (D-056).
4. **Pilot families** for the MVP (E-01).
5. **Legal review** of the unregistered-persons policy (D-050).
