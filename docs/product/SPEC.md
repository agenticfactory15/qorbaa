# قُربى (Qurba) — Product Specification v2.1

| | |
|---|---|
| Status | v2.1 · 2026-11-12 · updated with the final decisions D-038 to D-058 · MVP scope frozen (§10) |
| Supersedes | SILA / صِلَة Product, UX & UI Design Specification (`assets/reference/SILA-original-spec-SUPERSEDED.md`) |
| Authority | `docs/product/DECISIONS.md` > this file > `docs/ux/UX-SPEC.md` > the prototype |
| Reference prototype | `prototype/` (Design artifact version 24; 26 screens). It predates v2.1; differences are listed in `docs/ux/UX-SPEC.md` §10. |

Requirement IDs (FR-, NFR-, CR-) are stable. Never renumber; retire an ID by marking it *Retired* and pointing to its replacement.

**Columns used in the requirement tables**

- **Prototype** shows how far the reference prototype goes:
  - ✅ works in the prototype.
  - ◐ partial or simulated.
  - — not in the prototype.
- **Phase** is the proposed delivery phase (see `docs/architecture/SOLUTION-ARCHITECTURE.md` §9):
  - **MVP**: the first release.
  - **P2** and **P3**: later phases.
  - **Later**: deferred.

---

## 1. Vision

### 1.1 One line
قُربى helps every member of a family **know their relatives from every side and act on that knowledge**: a call, a visit, a congratulation or discreet help, today.

### 1.2 From → to
Traditional family-tree apps answer «من أقاربي؟» (who are my relatives?) and are opened once out of curiosity. WhatsApp groups are used daily, but good news and condolences drown in chatter. قُربى answers «من أصل اليوم، وكيف؟» (whom do I connect with today, and how?).

| | Tree apps | WhatsApp group | قُربى |
|---|---|---|---|
| Goal | Know the lineage | Group chat | Actual صلة |
| Scope | One patrilineal line | One family per group | My circle from every side |
| Use | Once, out of curiosity | Daily but noisy | Recurring and purposeful |
| News | None | Lost in chatter | Timeline, congratulations under the post |
| Relationship | Names on branches | A crowd | Context and memory per relative |
| Help | None | Embarrassing, public | Discreet, via the family fund |
| Outcome | "I learned" | "I read" | "I called and visited" |

### 1.3 Goals
1. **معرفة الرحم.** Every member knows relatives on the father's side, the mother's side, in-laws and milk kin, with the kinship path in names.
2. **News in one place.** Glad tidings, occasions and condolences arrive in order, not buried in groups.
3. **From news to action.** Every item can become a call, a visit or a congratulation, and the app suggests ways to connect.
4. **Discreet ihsan.** A relative in need is helped with dignity and discretion, through the family fund and its treasurer.
5. **Memory and loyalty.** The lives and virtues of those who have passed are kept, and their loved ones are visited.
6. **Privacy and safety.** Everyone, man or woman, decides who sees their personal information and who can contact them. The lineage itself stays visible to verified relatives (D-046).

### 1.4 Success metric
Calls, visits and help the user initiated and chose to log. Time in app is **not** a goal (D-002).

## 2. Principles (non-negotiable)

| ID | Principle |
|---|---|
| P-1 | **Action over browsing.** Every screen should lead to a real-world act of صلة, or support one. |
| P-2 | **Honest product.** No fake features, no claims the system cannot keep, and no surveillance of calls or messages (D-027). |
| P-3 | **Privacy by choice, equal for all.** Lineage is visible to verified relatives; personal information follows its owner's setting; phone and city are hidden by default; anyone can be blocked silently (D-046). |
| P-4 | **Dignity in help.** Need is shown, the needy are covered (نُظهر الحاجة ونستر صاحبها). Money moves only through the licensed fund (D-022). |
| P-5 | **No ranking, no blame.** No points, streaks or comparisons between people, families or tribes (D-018, D-026). |
| P-6 | **Sources over assertions.** Lineage and family knowledge carry sources. Disputes are shown, not resolved by the app (D-017). |
| P-7 | **Works with WhatsApp.** The app is not a chat replacement. It shares into WhatsApp and brings people back (D-009). |
| P-8 | **Elders first.** Every core flow must be usable by a 75-year-old, through simple mode, large targets and voice (D-019, D-035). |
| P-9 | **Religious care.** Rulings (mahram, zakat) are guidance. The mahram definition is approved by the owner and used for women's privacy only; permanent in-law mahram status survives divorce (D-031, D-044, D-060). |
| P-10 | **Grow the tree together.** The app keeps guiding people to invite, add and complete their relatives, warmly and without scores (D-053). |

## 3. Users and roles

| Role | Description | Key permissions |
|---|---|---|
| Member | Any registered person whose account is linked to a person record. **Everyone can edit** (D-043). | View per privacy rules; post; log contact; invite; add and correct relatives and family knowledge (sensitive edits need confirmations, FR-026) |
| Verified member | A member whose place in the tree is verified (FR-002, FR-006) | Sees the lineage and the data relatives share with "verified relatives"; can confirm others |
| Elder (كبير العائلة) | Older member, often in simple mode | Simplified UI; a relative can help with consent (FR-005) |
| Fund treasurer (أمين الصندوق) | Officer of the licensed family fund (P3) | Sees cases and contributions; confirms transfers; reports |
| Fund reviewer | Second signatory for large cases (P3) | Co-approves disbursements |
| Super admin | Qurba's operator. **Separate interface** (FR-090) | Handles reports and abuse, reverts vandalism, manages roles; every action audited |
| Future roles | Editors, moderators, etc. **Not active now**; the role model must allow them (FR-091) | — |

Personas from the original spec, A to I, remain valid as research background.

## 4. Information architecture

Bottom navigation in the MVP (four items): **الرئيسية** (timeline, with «من أصل اليوم؟» at the top) · **الروزنامة** (calendar) · **＋** (publish) · **الشجرة** (tree). **الإحسان** returns as a fifth item when Ihsan launches (D-039 and SPEC §10). Secondary screens are reached from these. The full screen inventory and navigation map are in `docs/ux/UX-SPEC.md`.

## 5. Functional requirements

### 5.1 Onboarding, identity and invitations

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-001 | Welcome with verse, hadith, the «خير معين» promise, «ابدأ» and «لديّ دعوة من قريب». | Both paths lead to the right screen. | ✅ Main | MVP |
| FR-002 | **Personal invitation** (D-052). The inviter adds or picks a person, then sends a WhatsApp message carrying **the invitee's name, the inviter's name and a personal single-use link**. Opening it shows a welcome **in the inviter's name** («دعاك … حرصًا على دوام الصلة») and Qurba's main benefits, then the invitee's name and family. He enters **his father's name** to verify. On a match he is verified and linked to the record. Then optional profile completion (FR-007). | Wrong father's name: a gentle retry (3 tries), then "ask {inviter} to check your record" with a WhatsApp link. A link already used or expired explains itself and offers to ask for a new one. The inviter is told when the invitee joins. "Not me" stores nothing and tells the inviter gently. | ◐ Invite (older flow: phone + OTP + owner approval) | MVP |
| FR-003 | *Retired 2026-11-12.* Tree-owner approval of claims is replaced by FR-002, FR-006 and FR-008 (D-043, D-052). | — | — | — |
| FR-004 | Login and account protection. Phone numbers in **E.164**, international numbers accepted. Lowest-cost methods first (the personal link starts the session; a passkey is offered to protect the account and add devices). SMS OTP for recovery or where justified. **WhatsApp OTP designed in, not enabled** (D-051). Phone recycling, device change and recovery are handled. A verified phone alone never unlocks private data. | Method confirmed by Spike C. | — | MVP |
| FR-005 | A relative can help an elder use the account, with the elder's consent. | Consent is recorded and actions are audited. | ◐ Privacy row | P2 |
| FR-006 | **Public invitation** (friend or visitor, D-052). «أنشئ عائلتك»: he types his family and tribe. If they may already exist, he enters his **full name up to the family** to be matched. On a match, Qurba asks **up to ten of the closest verified relatives** of the matched position «هل تعرف فلانًا؟». **Two confirmations verify him.** With no match he builds his own tree, which can be linked later (FR-015). | The claimant never sees the list of relatives asked. One "ليس هو" answer pauses the claim for super-admin review. Requests expire after 14 days; he can retry once. Rate limits per device and name. | — | MVP |
| FR-007 | **Profile completion after verification** (D-064): birth year, city, phone, then «لتزداد صلتك بأخوالك وأنسابك»: mother and wife (if the mother is deceased, suggest a maternal uncle or the maternal uncles' tree), milk siblings, notifications. Each item shows its audience. **Every step can be skipped.** It ends with the private completion indicator (FR-009) and the suggestion to browse the whole tree, add who is missing, update who has passed away and invite who has not joined. | Skipping leaves defaults in place (D-046, D-059). | ✅ Invite | MVP |
| FR-008 | **«هذا أنا»** on an unregistered person's record, plus **correction** and **objection** requests (D-050). | A claim on a record goes through FR-006-style confirmations. | — | MVP |
| FR-009 | **Tree-growth guidance** (D-053, `UX-SPEC.md` §8.3): context-aware suggestions to invite relatives, add missing family members, update data, mark the deceased, write «محاسن موتاكم», add spouse and milk siblings. Includes the **private completion indicator** (D-063): own profile plus invitations of 1st, 2nd and 3rd degree relatives, counted when they join. | One suggestion a day, dismissible, «لا تقترح هذا مجددًا»; the percentage is visible only to the user and never compared; no points or rankings; counts toward the notification limits. | — | MVP |

### 5.2 Kinship tree and relationship engine

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-010 | Store persons and typed relations: biological parent, **marriage with events and dates (contract, end, reason)**, **nursing** (milk mother, period), and through them milk siblings. Living or deceased; gender. Each relation keeps sources and a status: confirmed / unconfirmed / disputed. Divorce never removes permanent in-law mahram status (D-044). | The tree renders all types. Milk kinship is drawn dotted. | ✅ Tree, AddPerson | MVP |
| FR-011 | Show the kinship **path in names** between me and anyone (e.g. أنت ← الوالد ← الجد ← العم ← ابن العم), plus the relation title. | The path is correct for the paternal, maternal, in-law and milk sides. | ✅ static | MVP |
| FR-012 | Large-tree navigation: ▲/▼ generation indicators, zoom, pan, show/hide females, branches loaded on demand, list view grouped by generation, search with no-results state. The layout engine is separate from the renderer (D-054). | Spike B criteria (`VALIDATION-PLAN.md`). Search works in the list. | ✅ (zoom by buttons only) | MVP |
| FR-013 | Add a relative from any node: relation (father, mother, brother, sister, son, daughter, husband, wife), milk option (not for spouses), living or deceased, first name auto-completing the lineage name. Then invite via WhatsApp. | The typed name appears in the preview and the invitation text. A deceased person gets a وفاء page and no invitation. | ✅ AddPerson | MVP |
| FR-014 | Relationship claims (e.g. "he is my milk brother") need confirmation by the affected person (or, if unregistered, by close verified relatives, FR-026). They stay pending, and grant no access, until then (D-045). | Claim → confirm/decline → logged. | ✅ Notifications | MVP |
| FR-015 | Linking trees and records across families: never automatic; an explicit link with confirmations, recorded with who, when and why, and **reversible without data loss** (D-042). | Undo a link restores both trees exactly. | — | P2 (record linking for FR-006 matches is MVP) |
| FR-016 | Import of the **lineage data of the father's old app** (data source only; no users or app migration, D-057), and later GEDCOM files: export, quality report, cleaning, trial import with reconciliation and rollback. Legacy IDs are kept. | Counts and relations reconcile 100 % before go-live. | — | MVP |
| FR-017 | Kinship titles for distant relatives («عمّ أبيك»، «ابن خالة أمك») and "how to address him". | — | — | P2 |
| FR-018 | *Retired 2026-11-12.* Blanket two-witness verification is replaced by proportionate verification (D-051) and the public-invitation confirmations (FR-006). | — | — | — |
| FR-027 | **Person fields** (D-062). Identity: first name, family name, optional kunya and nickname (لقب). Lineage: father, mother and ancestors as relations, plus stored ancestor names for imported records whose ancestors are not yet persons. Life: gender, life status (alive / deceased / unknown), birth and death dates (calendar, precision; a year is enough), optional birthplace. Contact and profile: city, phone, photo, short bio, optional occupation. Meta: source per fact, added by, verification status, registered (derived). A generation-based **birth-year estimate** is used only to prompt (elders list, «حيّ أم متوفى؟») and is never shown as a fact. | Every field except names and gender is optional. | ◐ Invite, AddPerson | MVP |
| FR-028 | **Tree markers** (D-065): registered, not yet joined, deceased, in the tree and the list view, with a legend. | — | ✅ Tree | MVP |
| FR-029 | **Separate name fields** (D-061): first name, father, grandfather, «أضف جدّاً أعلى», family name. | — | ✅ Visitor, Invite | MVP |
| FR-019 | **Global person graph** (D-042): one logical person, several family memberships; tribe, fakhdh and family are a classification separate from biological edges; imported records stay separate until explicitly linked. | A person can appear in his father's and his mother's family without duplication. | — | MVP |

### 5.3 Family and tribe knowledge

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-020 | Family page: about, statistics (total, alive, deceased, male, female, registered, city distribution), lineage to the furthest ancestor with a source badge per link. | Statistics are computed from the tree, not typed in. | ✅ Clan (illustrative numbers) | P2 |
| FR-021 | Tribe page and tribe tree (tribe → fukhudh → families). Disputed lineage is shown as **narrations side by side** with sources. No ranking. | The app never asserts one narration. | ✅ Clan, TribeTree | P2 |
| FR-022 | Wikipedia-style governance: suggest an edit, edit log with reason and source, revert, follow a page, sources list. | Every change has a reason and an author. Revert works. | ✅ EditLog | P2 |
| FR-023 | Conflicts between two trees are resolved by choosing a value **with a mandatory reason**. The other value is kept as a narration. | Cannot submit without a reason. | ✅ EditLog | P2 |
| FR-024 | **Lineage card**: full name to a chosen ancestor, optional fakhdh and tribe, a source per name. It can be copied or shared to WhatsApp. **Disputed links are dotted and block sharing.** No skipped generations. | Disputed → share and copy hidden. Founder + disputed only. | ✅ LineageCard | P2 |
| FR-025 | Moderation removes ta'n (defamation) and boasting. Pages are "not an official document". Reports go to the super admin (FR-090). | — | ◐ copy | P2 |
| FR-026 | **Open editing with safeguards** (D-043). Any verified member edits. Every change has a reason (and a source for lineage), is logged and revertible. **Sensitive edits** (changing a parent link, linking families or records, marking someone deceased, editing another family's lineage) are applied as *pending* and need confirmation by the affected person if registered, otherwise by **two close verified relatives** of the affected person; until then they grant nothing. | Revert restores exactly. Pending edits are visible as pending. | ◐ EditLog | MVP (tree) · P2 (knowledge pages) |

### 5.4 Timeline, news and publishing

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-030 | Timeline with tabs (all, news, events, ihsan, silah, general) and scope (degree N, family, tribe, mahrams and women only). | Likes and saves are keyed to the post, not its position. | ✅ Circle | MVP |
| FR-031 | Post types: tweet, news about a relative (graduation, birth, marriage, new job, illness and recovery, death), event. News about someone needs **their or their guardian's permission**; illness and death need family confirmation. | A consent checkbox is required for news. | ◐ checkbox only | MVP |
| FR-032 | Audience picker with **reach count**. The default is the author's photos-and-news audience (default: all verified relatives, D-046), the same for men and women. | The count updates with the audience. Blocked people are never counted or reached. | ✅ NewNews | MVP |
| FR-033 | Congratulations under the news item, with quick-reply suggestions. The empty send button is disabled. | — | ✅ News | MVP |
| FR-034 | Share to WhatsApp with the **exact edited text**, and a preview of how it will look in the group. | The shared text equals the preview. | ✅ NewNews | MVP |
| FR-035 | **In-app notification inbox, the primary channel** (D-055): requests (claims, confirmations, pending edits), RSVPs, reminders, news, occasions and relation changes, with accept and decline in place. Few by design; no duplicates. Permission re-checked on open. | — | ✅ Notifications | MVP |
| FR-036 | **Web Push** for timely alerts, with the iPhone condition (add to home screen) explained in context. Payloads carry no personal data. Quiet hours and time zone respected. A phone-calendar entry is optional. | Spike C criteria. | — | MVP |

### 5.5 صلة (connecting) features

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-040 | Person page: avatar, relation path, bio, latest posts, news about them, call / WhatsApp / visit actions, **relationship memory** (private notes), reminder frequency counted from the last logged contact. | The next reminder date is computed. | ✅ Person | MVP |
| FR-041 | **Log contact** after a call or visit: type, note, "remind me to ask next time", and a suggestion to publish good news after asking permission. | Notes are private to the author. | ✅ ContactNote (note not persisted) | MVP |
| FR-042 | **«قبل أن تصله» brief** before a visit or call: a two-line summary, an opener, an "ask him about" checklist, household (respecting each person's privacy settings), best time, gift, cautions. Share with a companion **without sensitive notes** and without anything hidden from the companion (D-046). | Built only from the user's own notes and data the viewer may see; shared text only from shareable data. | ✅ Brief | MVP |
| FR-043 | **Reconnect (خطوة نحو الوصل)** with someone the user has drifted from: message (templates → WhatsApp), call (then log), or visit together with a sibling (WhatsApp to the sibling). A mediator acceptable to both sides. "Don't suggest again" with no reason asked, plus undo. Safety note. | Every level ends in a real action. | ✅ Reconnect | P2 |
| FR-044 | **«من أصل اليوم؟»** is prominent at the top of the home screen (D-038). Suggestions are creative and varied. Private suggestions have no social actions. | — | ✅ Circle | MVP |

### 5.6 Calendar, elders and travel

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-050 | Umm al-Qura calendar with Hijri/Gregorian toggle, month navigation, day events and RSVP. | 1 Jumada II 1448 = Wed 11 Nov 2026 (29 days). 1 Rajab = 10 Dec 2026. | ✅ Eid (two months hard-coded) | MVP |
| FR-051 | Elders list filtered by age (70/80/90+) with relation, city and last contact, using the birth year or, when missing, the generation estimate (D-062). Age shown only with consent. | — | ✅ Elders | P2 |
| FR-052 | Voluntary visit rota for an elder, with no counting or blame. | — | ✅ Elders | P2 |
| FR-053 | Weekly question to an elder, sent to WhatsApp and answered by voice. Answers are kept in the family memory. | — | ◐ sending only; no recording or playback | P3 |
| FR-054 | **Simple mode**: four large actions, few choices, large text. | — | ✅ SimpleMode | P2 |
| FR-055 | Relatives in a city: search, those who opted to show their city, "invite them to one meeting". | — | ✅ Travel | P2 |
| FR-056 | "Around me now": opt-in, 2 h auto-off, visible only to relatives who also opted in. **No location stored.** | — | ◐ simulated | P3 |

### 5.7 Ihsan and the family fund

The Ihsan tab is **hidden in the MVP** until the feature and its regulatory requirements are ready (D-039). The data model keeps room for it (FR-091 roles).

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-060 | Ihsan board of **anonymised cases** in these categories: debt and hardship, bills, orphan sponsorship, services, empowerment. No tuition. Aggregated yearly impact, with no names. | No identifying details in cases. | ✅ Ihsan | P3 |
| FR-061 | Contribute: sadaqa or zakat, each to a **separate fund account** (IBAN). Amount presets or custom. Name visibility in three levels. Copy the IBAN. Attach the transfer receipt. The treasurer is notified. | No in-app payment. Transfer outside the app, receipt inside. | ✅ IhsanGive (IBANs are placeholders) | P3 |
| FR-062 | Anonymous message thread between donor and case owner, with no names or numbers. | — | ✅ IhsanGive | P3 |
| FR-063 | **Request help** for oneself, or **refer** a relative, confidentially. Requires category, description and consent. Withdrawal needs a confirmation step and deletes the details. Status timeline. | An empty request is blocked. Withdrawal is confirmed. | ✅ RequestHelp | P3 |
| FR-064 | Treasurer console: case verification, matching contributions to bank transfers, two-signature disbursement for large cases, separate zakat ledger, audited annual report export. | — | — | P3 |
| FR-065 | Fund naming and licensing per NCNP rules (D-023). The fund's licence number is shown. | — | ◐ placeholders | P3 |

### 5.8 Privacy and settings

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-070 | **Profile audience** (D-046): all my verified relatives (**default**) / my close relatives (D-047) / only me, for everyone; plus **mahrams and women only for women** (never shown to men, D-060). It never hides the basic lineage chain. | Enforced on the server (NFR-020), including search, notifications, statistics and caches. | ◐ Privacy (older options) | MVP |
| FR-071 | *Retired 2026-11-12.* Name forms for non-mahrams are replaced by D-046: the name and lineage chain are visible to verified relatives. | — | — | — |
| FR-072 | **Mahram list computed from the tree** (lineage, milk, marriage) as guidance for women, with a reason and path per person, using the approved definition (D-060). «صحّح» sends a correction request. Milk kinship counts only after her confirmation. | — | ✅ Mahram | P2 (the rule table itself is needed earlier for FR-070's third option) |
| FR-073 | *Retired 2026-11-12.* Minors are not treated differently (D-048). | — | — | — |
| FR-074 | Quiet hours. Sensitive news hidden on the lock screen. A weekly reminder of whom to connect with. | — | ✅ Privacy (UI) | MVP |
| FR-075 | Data rights: export my data, delete my account (a limited lineage node may remain, D-050), withdraw consents (PDPL). | — | — | MVP |
| FR-076 | **Silent block** for everyone: the blocked person is not told, stops seeing my personal data, posts and activity, cannot message me, and is excluded from reach counts and suggestions in both directions. Lineage links are not removed. | Block and unblock audited. | — | MVP |
| FR-077 | **Separate audiences per data type** (D-046, D-059): photos and news, messaging, phone and city all default to **all verified relatives**; each can be changed at any time. | Policy test matrix covers each type. | — | MVP |
| FR-078 | **Unregistered and deceased persons** (D-050): unregistered living persons show only name, father's name and position; no photo, phone or details. Verified relatives may add the deceased's biography and photos, with objection and correction. | Legal review of the policy before real data. | — | MVP |

### 5.9 Administration and operations

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-090 | **Super-admin interface**, separate from the member app: reports and abuse, revert vandalism, suspend accounts, manage roles, review paused verifications (FR-006). Step-up authentication; every action audited. | — | — | MVP |
| FR-091 | **Extensible role model:** roles are data (role, scope, granted by, dates). MVP roles: super admin. P3: fund treasurer and fund reviewer. Future: editors, moderators. | Adding a role needs no schema change. | — | MVP (model) |
| FR-092 | **Agent-assisted operations** per `docs/operations/AGENT-OPS.md` (D-056). | Failure drills pass before launch. | — | MVP |

## 6. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-001 | Arabic-first, full RTL. Arabic-Indic digits in UI copy. Hijri (Umm al-Qura) and Gregorian dates. |
| NFR-002 | Accessibility: WCAG 2.1 AA. Touch targets ≥ 24 px (44 px for primary actions). Screen-reader labels on icon buttons. A list alternative to the visual tree. Simple mode. |
| NFR-003 | Performance: home timeline interactive in < 2 s on a mid-range Android over 4G. Tree and kinship targets are the Spike A and B criteria, **binding at 10,000 and 100,000 persons** (D-058). |
| NFR-004 | Offline (PWA service worker): the person page, the visit brief and the calendar are readable offline. Logging contact works offline and syncs later. |
| NFR-010 | Availability 99.5 % monthly for the API. No data loss beyond 5 minutes (RPO). Restore within 4 hours (RTO). |
| NFR-011 | Daily backups plus point-in-time recovery, kept in a separate location within KSA. A restore drill every month. |
| NFR-020 | **All visibility rules are enforced on the server.** The client never receives data the viewer is not allowed to see. |
| NFR-021 | PDPL compliance: lawful basis and consent records, purpose limitation, data-subject rights, breach notification to SDAIA within 72 hours where the regulation requires it, registration on the National Data Governance Platform. Core data and backups hosted in KSA as a project decision; any external processing reviewed (D-041). |
| NFR-022 | Encryption in transit (TLS 1.2+) and at rest. Field-level encryption for private notes, help requests and health-related content. |
| NFR-023 | Audit log for privacy-relevant actions: viewing a case, approvals, confirmations, links and reverts, blocks, role changes, super-admin actions, edits. |
| NFR-024 | **No personal data reaches AI services.** Operations agents see metrics and scrubbed logs only; scrubbing is tested (D-056). Development and tests use synthetic or pseudonymised data (D-057). |
| NFR-025 | Operations run without AI for the basics: monitoring, restarts and backups keep working if every AI service is down (D-056). |
| NFR-026 | Low running cost is a design goal: one economical in-KSA server at the start, no paid services without a recorded decision (D-041, D-051). |
| NFR-030 | Every visible control works or is removed (P-2). Copy must not promise missing capabilities. |
| NFR-031 | Sample or illustrative data is labelled as such wherever it could be taken as real (D-033). |

## 7. Compliance and content rules

| ID | Rule |
|---|---|
| CR-001 | Family fund: licensed; named after a living person's triple name; zakat in a separate account; audited annual report. Verify against the official NCNP text (D-023). |
| CR-002 | No money handled by the app. Transfers go directly to the fund's bank account (avoids payment-service licensing). |
| CR-003 | PDPL: tribal origin, health and location may be sensitive data. Core data stays in KSA (D-041). A DPO may be required if sensitive-data processing is a core activity; confirm with legal review. |
| CR-004 | SMS (when used): a sender ID registered through a licensed KSA provider. Service sender IDs are not used for promotion. |
| CR-005 | Religious rulings are shown as guidance. The mahram definition is approved by the owner (D-060); zakat wording is reviewed before Ihsan launches. |
| CR-006 | Lineage and tribe content shows sources and narrations. No defamation (ta'n) or boasting (tafakhur). Not an official genealogical document. |
| CR-007 | Publishing news about a person requires their (or their guardian's) permission. Death and illness need family confirmation. |

## 8. Out of scope (now)

General in-app chat and communities, an AI assistant, jobs and mentorship directories, family businesses, a family archive, legacy messages, OCR import of printed trees, bank API integration, WhatsApp OTP (designed in, not enabled), and native store apps (Capacitor later). See `DECISIONS.md` for the reasons.

## 9. Glossary

| Term | Meaning |
|---|---|
| صلة الرحم | Maintaining ties of kinship (an Islamic obligation) |
| دائرتي | "My circle": all relatives from every side |
| رضاع | Milk kinship (nursing relation creating mahram status) |
| مصاهرة / أصهار | Kinship by marriage / in-laws |
| محرم / محارم | Relatives a woman may not marry, who may see her without hijab |
| فخذ / فخوذ | Sub-tribe (clan branch) |
| صندوق الأسرة / الصندوق العائلي | Licensed family fund (non-profit) |
| أمين الصندوق | Fund treasurer |
| الإحسان | Charity / benevolence |
| وفاء | Loyalty; here, pages honouring deceased relatives |
| محاسن موتاكم | "Mention the virtues of your dead" (hadith) |
| NCNP | National Center for Non-Profit Sector (المركز الوطني لتنمية القطاع غير الربحي) |
| PDPL | Saudi Personal Data Protection Law |
| موثّق (verified) | A person whose place in the tree is confirmed by the verification rules (FR-002, FR-006) |
| الأقارب المقرّبون | Close relatives: up to the 4th degree, plus the in-law and milk rules of D-047 |

## 10. MVP scope (frozen, D-039)

Nothing is added to this list except to fix a security problem or a basic functional problem. Everything else goes to "later".

| Area | In the MVP | Requirements |
|---|---|---|
| Onboarding and identity | Welcome, personal invitation, public invitation, profile completion with skip, «هذا أنا», low-cost login with recovery, separate name fields | FR-001, 002, 004, 006–008, 029 |
| Growth | Tree-growth guidance | FR-009 |
| Tree and kinship | Global person graph, person fields, typed relations with events and status, path in names, large tree with list view and markers, add a relative, confirmations, open editing with safeguards, import of the old app's lineage (GEDCOM) | FR-010–014, 016, 019, 026–028 |
| Timeline | Timeline with «من أصل اليوم؟», posts and news with consent, audience and reach, congratulations, WhatsApp share | FR-030–034, 044 |
| Notifications | In-app inbox, Web Push | FR-035, 036 |
| صلة | Person page, contact log and reminders, «قبل أن تصله» | FR-040–042 |
| Calendar | Umm al-Qura calendar with RSVP | FR-050 |
| Privacy | Profile audience (the mahrams-and-women option for women only), per-type audiences, silent block, quiet hours, data rights, unregistered and deceased rules | FR-070, 074–078 |
| Administration | Super-admin interface, role model, agent-assisted operations | FR-090–092 |

**Later phases:** family and tribe knowledge pages and lineage card (P2), kinship titles (P2), mahram guidance screen (P2), reconnect (P2), elders, rota and simple mode (P2), travel (P2), "around me now" (P3), Ihsan and the fund (P3), WhatsApp OTP and store apps (later).


---

## 11. MVP v3.0 supersession (owner approved 2026-11-12)

**Status: v3.0 scope override.** The frozen v2.1 MVP list in §10 and any earlier FR phase cells are historical and **not the current release plan**. The owner explicitly replaced them through D-069–D-076. The complete authoritative include/defer matrix, six conflict resolutions, safety gates and acceptance requirements are in [MVP-V3-SCOPE.md](MVP-V3-SCOPE.md). Keep existing FR IDs and underlying correctness/privacy requirements; do not implement a deferred feature merely because its old row says MVP.

Key changes: include family/tribe knowledge and shareable confirmed lineage cards, elders list, text-only memorials, and consent-based Ihsan/fund features subject to licensing. Exclude contact logging, reminders, 'من أصل اليوم؟', visit brief, calendar, RSVP, photo posts, advanced genealogy dispute UI, cross-tree merging, native apps and GEDCOM export. Google login replaces passkey-first as MVP default; WhatsApp personal invites + father's name remain family verification. Family moderator handles content, while all verified relatives may edit the tree with sensitive-edit safeguards. Financial obligations and privacy/data rights remain mandatory irrespective of omitted self-service UI.


### MVP v3.0 amendment: GEDCOM import (D-077)

GEDCOM (.ged) import is **in MVP**, alongside legacy father-tree import. Specify supported GEDCOM versions/tags, validate and preview records and relationships, flag duplicate candidates, import only after confirmation, retain provenance, rollback on failure, and test Arabic names/maternal branches. **GEDCOM export is still deferred.** See `MVP-V3-SCOPE.md`.
