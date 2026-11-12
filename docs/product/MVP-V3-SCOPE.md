# قُربى — MVP v3.0: Owner-approved implementation scope
Date: 2026-11-12 · Status: Approved product scope (D-069 to D-077; engineering details D-078 to D-081); implementation/legal gates remain · Supersedes v2.1 MVP phase assignments.

## Authority and interpretation
This document records the owner's eight-group review and six final conflict resolutions. It supersedes the *MVP inclusion/exclusion* in SPEC.md §10, prior phase labels, and earlier product choices where inconsistent. Existing security, correctness, privacy, accessibility, import safeguards and architecture validation gates remain. Never silently renumber FR IDs. A feature marked deferred is not a nonfunctional UI control. Source-of-truth decision log retains earlier entries for history.

## 1. Tree, lineage and tribe — INCLUDE
- Explore generations and navigate a large family tree, with mobile one-person focus view (D-068), tablet/desktop wider tree and list/search.
- Add and correct relatives and their relationships; confirm sensitive changes; show named kinship path.
- Mother, maternal uncles/aunts and their branches and ancestors are first-class, alongside paternal lineage; typed marriage/in-law and nursing/milk kin.
- Family, fakhdh and tribe knowledge pages; tribe→fakhdh→family hierarchy; shareable lineage card only across confirmed links without skipped generations.
- Import father's legacy tree data with trial import, reconciliation and rollback; one logical person graph, no automatic record merge.
DEFER: full independent-tree merging/linking; distant kinship titles; user-facing Wikipedia-style sources/edit-history governance; advanced disputed-narration management. KEEP internal provenance, reversible edits, statuses and source data essential to correctness. Disputed/unconfirmed lineage cannot be shared as confirmed.

## 2. Onboarding, invitations and tree growth — INCLUDE
- Personal single-use expiring WhatsApp invitation plus father's name for family-trust verification; welcome identifying inviter; public create/join journey with verification by close relatives.
- Google account login and secure device change/recovery, without mandatory paid SMS or optional passkey in MVP. Login authentication is not lineage verification. Owner's later answer: three methods, Google, Apple and email with password (D-084). How the personal link, sign-in and recovery fit together: D-080, D-084, ADR-0021.
- 'هذا أنا' claim for existing record; invite from any tree node; bulk invitations; suggested unjoined relatives; private tree-completion indicator; optional profile completion and first-use journey.
DEFER: shared-family/tree discovery, invitation-status dashboard, passkey.
Acceptance: no private access before verification; duplicate/expired links rejected; bulk invites respect consent and rate limits; claims cannot auto-merge independent trees.

## 3. Profiles and privacy — INCLUDE
- Name and lineage/path; basic person fields; spouse, children, mother and maternal relatives; call/WhatsApp actions; recent news/events; search by name/city respecting permissions.
- Basic lineage visible to all verified relatives without degree cap; separately configurable audience for each type of personal data; phone and city default visible to verified relatives, user-adjustable (D-059).
- Women-only 'mahrams and women' audience using owner-approved mahram rules (D-060, D-078) and confirmed links; silent blocking; edit own profile; add/correct relatives with safeguards; correction/objection; minimal unregistered living-person records; deceased person page.
DEFER: extended biography, personal/family photo albums, 'view as others' preview, user-facing account export/delete workflow, elder-account delegation.
NON-NEGOTIABLE: fulfill legally required data-subject rights through an operational process even without a self-service screen. Do not expose unregistered persons' contact details.

## 4. Silah and visits — INCLUDE ONLY
- Direct call and WhatsApp from relative's page.
- Private per-relationship memory/notes.
DEFER: contact logging, recurring reminders, 'من أصل اليوم؟', reconnect suggestions, visit brief, visit logging/scheduling, group visits, elder visit rota, recurring gatherings, personal occasion reminders, message templates, relatives by city, live proximity, personal silah goals.
Acceptance: no automated claims of having contacted someone; private notes never shared or indexed for others.

## 5. News, occasions — INCLUDE
- Family news feed, text posts, news about relatives with required consent, comments/congratulations, likes/reactions, WhatsApp sharing and per-post audience controls.
- Family occasion as a dated/place-tagged post, shareable via WhatsApp, WITHOUT invitations or RSVPs.
DEFER: post images, event invitations/RSVP, recurring events, occasion greetings, event albums, Hijri/Gregorian calendar and filters, event reminders, weekly digest, news/events search.
Acceptance: server-enforced audience on feeds, links, comments and notifications; no private data leaked in WhatsApp preview.

## 6. Elders and legacy — INCLUDE
- Elders list; deceased person page; attributed textual virtues/memories with correction/objection.
DEFER: elders simple mode as a distinct feature, elder assistance, suggested questions, voice recordings, prayers feature, photos/audio for deceased, family history, stories archive, ancestral places, historical documents, timeline and legacy search.
KEEP baseline accessibility across all core flows.

## 7. Ihsan and family fund — INCLUDE
- Family needs board; self-request for help; consent-based referral of relative in need; confidential contact between case owner and helper; contributions by external transfer to a properly authorized fund; donor name visibility preferences (public/beneficiary choice; authorized officers may access legally necessary records). Owner's later answer: a fourth option hides the name from the treasurer too (D-082).
- Family fund page, minimal treasurer console and request status tracking.
DEFER: nonfinancial help, volunteer directory, zakat-vs-sadaqah feature UI, upload receipt UI, fundraising campaigns, dual-approval UI, advanced financial/impact reports.
GATES: no unlicensed collection or disbursement. Validate NCNP/fund licensing and legal requirements before enabling contributions. Mandatory accounting, records, access controls, reporting, zakat separation or approvals required by law still apply even if advanced UX is deferred. Confidentiality does not imply anonymity to authorized compliance staff. No money flows directly through Qurba.

## 8. Administration, notifications, platform — INCLUDE
- One family content/report moderator (does not gate ordinary verified members' tree edits); reports; hide violating posts/comments; review sensitive lineage corrections; suspend abusive accounts.
- Alerts for invitation/join, important family news, comments/reactions, profile corrections, aid requests and notification-category preferences; in-app inbox and supported Web Push with safe payloads.
- Arabic RTL responsive PWA, add to home screen, central platform admin console, user feedback/problem report.
DEFER: multiple family role tiers, pre-publication approval, quiet-hours UI, periodic digest, native store apps, English, analytics dashboard, GEDCOM export.
KEEP platform super-admin and treasurer as distinct functional permissions; audit and abuse controls. Do not interpret 'one family moderator' as removing platform operator or treasurer roles.

## Six binding conflict resolutions
1. Family moderator handles content and reports; all verified members may edit tree with confirmations for sensitive changes.
2. Claiming a preexisting person record is allowed; merging independent trees is deferred.
3. Donor name hidden from audience/beneficiary by choice; authorized compliance access where needed.
4. Minimal treasurer UI plus legally required accounting, records and controls.
5. Occasion is a dated/location post, shared via WhatsApp, no RSVP or invitations.
6. Lineage cards with unconfirmed/disputed links cannot be shared; sensitive lineage changes reviewed.

## Delivery and acceptance gates
A. Identity + verification + graph + import + privacy + tree mobile/desktop; preserve spikes A/B/C and their acceptance criteria.
B. Family/tribe knowledge + lineage cards + profiles + news + occasions + deceased/elders.
C. Ihsan cases, consent, anonymous communication, licensed fund integration, treasurer and auditable contributions; financial launch conditional on legal review.
D. Admin, notification controls, RTL PWA, backup/restore, security, regression, pilot.
All access decisions enforced server-side including search, caching and notifications. Validate maternal/marriage/milk path fixtures; test rollback of wrong relationship; test invite claims, permissions, WhatsApp share and financial confidentiality. Existing KSA-hosting and agent access restrictions remain.

## Product UX impact
Home: news feed; tree; publish; Ihsan (when legally ready); profile and family knowledge from contextual navigation. No calendar tab, no 'من أصل اليوم؟' banner, no visit-log/brief controls. Existing prototype is historical reference, not a representation of v3.0 until revised.

## Traceability
This scope supersedes SPEC v2.1 §10 and its phase labels wherever inconsistent, including FR-040–042 contact/reminder/brief, FR-050 calendar, FR-020/021/024 knowledge, FR-051 elders, FR-060–065 Ihsan, and D-038/D-039 MVP assumptions. IDs remain unchanged. The per-FR phase and acceptance tables in SPEC v3.0 (§5 and §11) now follow this document; new IDs FR-093 to FR-100 cover GEDCOM import, invitations from any node and in bulk, the family moderator, feedback, occasion posts, the deceased page, permission-filtered search and notification preferences. Functional selections: 8 groups, 74 of 140 reviewed options; grouped options may overlap the same technical capability.

## Owner amendment — GEDCOM import included in MVP (2026-11-12)

**INCLUDE: GEDCOM import (.ged)** as an additional structured tree-import pathway, alongside legacy father-tree import. Support an explicitly documented subset of GEDCOM versions/tags, preserving source IDs and parent-child/spouse family links, including maternal branches. Provide a dry-run preview showing counts, unsupported fields, malformed records, conflicts and potential duplicates. Never auto-merge similarly named people or independent trees. Commit atomically after user confirmation with rollback on failure; keep import batch/provenance for traceability. Protect living-person data and enforce verified-family permissions. Provide acceptance fixtures for valid, malformed, duplicate, Arabic Unicode, missing-parent and multi-generation GEDCOM samples. **GEDCOM export remains deferred**; import is not an implicit export commitment. Existing v3 import requirements are extended, not replaced. Supported versions, encodings, tags, journey, privacy rules and fixtures: [GEDCOM-IMPORT.md](GEDCOM-IMPORT.md) (D-079).
