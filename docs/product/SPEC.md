# قُربى (Qurba) — Product Specification v2.0

| | |
|---|---|
| Status | Baseline for review · 2026-11-11 |
| Supersedes | SILA / صِلَة Product, UX & UI Design Specification (`assets/reference/SILA-original-spec-SUPERSEDED.md`) |
| Authority | `docs/product/DECISIONS.md` > this file > `docs/ux/UX-SPEC.md` > the prototype |
| Reference prototype | `prototype/` (Design artifact version 24; 26 screens) |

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
6. **Privacy and safety.** Women's and children's privacy is a foundation. Nobody sees or contacts them without permission.

### 1.4 Success metric
Calls, visits and help the user initiated and chose to log. Time in app is **not** a goal (D-002).

## 2. Principles (non-negotiable)

| ID | Principle |
|---|---|
| P-1 | **Action over browsing.** Every screen should lead to a real-world act of صلة, or support one. |
| P-2 | **Honest product.** No fake features, no claims the system cannot keep, and no surveillance of calls or messages (D-027). |
| P-3 | **Privacy by default.** The most protective setting is the default. Women's and minors' data is visible only to those allowed (D-015). |
| P-4 | **Dignity in help.** Need is shown, the needy are covered (نُظهر الحاجة ونستر صاحبها). Money moves only through the licensed fund (D-022). |
| P-5 | **No ranking, no blame.** No points, streaks or comparisons between people, families or tribes (D-018, D-026). |
| P-6 | **Sources over assertions.** Lineage and family knowledge carry sources. Disputes are shown, not resolved by the app (D-017). |
| P-7 | **Works with WhatsApp.** The app is not a chat replacement. It shares into WhatsApp and brings people back (D-009). |
| P-8 | **Elders first.** Every core flow must be usable by a 75-year-old, through simple mode, large targets and voice (D-019, D-035). |
| P-9 | **Religious care.** Rulings (mahram, zakat) are guidance reviewed by qualified people, applied only with consent (D-031). |

## 3. Users and roles

| Role | Description | Key permissions |
|---|---|---|
| Member | Any registered relative linked to a person record | View their circle per privacy rules; post; log contact; invite |
| Tree owner / editor (صاحب الشجرة) | Founded or administers a family tree | Approve claims and invitations; resolve conflicts |
| Knowledge editor (محرر) | Trusted editor of family/tribe pages | Edit with reason and source; review suggestions |
| Elder (كبير العائلة) | Older member, often in simple mode | Simplified UI; account may be managed by a child with consent |
| Guardian | Manages a minor's or elder's account with consent | Acts on behalf; audited |
| Fund treasurer (أمين الصندوق) | Officer of the licensed family fund | Sees cases and contributions; confirms transfers; reports |
| Fund reviewer | Second signatory for large cases | Co-approves disbursements |
| Moderator | Removes abuse, boasting, ta'n | Hide or remove content; review reports |

Personas from the original spec, A to I, remain valid as research background.

## 4. Information architecture

Bottom navigation (five items): **الرئيسية** (timeline) · **الروزنامة** (calendar) · **＋** (publish) · **الشجرة** (tree) · **الإحسان** (ihsan). Secondary screens are reached from these. The full screen inventory and navigation map are in `docs/ux/UX-SPEC.md`.

## 5. Functional requirements

### 5.1 Onboarding, identity and invitations

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-001 | Welcome with verse, hadith, the «خير معين» promise, «ابدأ» and «لديّ دعوة من قريب». | Both paths lead to the right screen. | ✅ Main | MVP |
| FR-002 | Invitations are **bound to a specific person record**. The invitee verifies their phone, then confirms the record, requests a correction or declines. | Verification needs a valid KSA mobile number (05xxxxxxxx) and an OTP. A correction needs text. A decline stores no data. | ◐ Invite (OTP simulated) | MVP |
| FR-003 | Linking an account to a record requires the **tree owner's approval**, logged in the edit log. | The link stays pending until approved. | ◐ copy only | MVP |
| FR-004 | Phone OTP login via a KSA SMS provider with a registered sender ID. | — | — | MVP |
| FR-005 | An account can be managed by a guardian with the owner's consent (elders, minors). | Consent is recorded and the guardian's actions are audited. | ◐ Privacy row | P2 |

### 5.2 Kinship tree and relationship engine

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-010 | Store persons and typed relations: biological parent, marriage (with dates), **milk mother**, and through them milk siblings. Living or deceased; gender. | The tree renders all types. Milk kinship is drawn dotted. | ✅ Tree, AddPerson | MVP |
| FR-011 | Show the kinship **path in names** between me and anyone (e.g. أنت ← الوالد ← الجد ← العم ← ابن العم), plus the relation title. | The path is correct for the paternal, maternal, in-law and milk sides. | ✅ static | MVP |
| FR-012 | Large-tree navigation: ▲/▼ generation indicators, zoom, show/hide females, list view grouped by generation, search with no-results state. | Works with 1,000+ persons. Search works in the list. | ✅ (zoom by buttons only) | MVP |
| FR-013 | Add a relative from any node: relation (father, mother, brother, sister, son, daughter, husband, wife), milk option (not for spouses), living or deceased, first name auto-completing the lineage name. Then invite via WhatsApp. | The typed name appears in the preview and the invitation text. A deceased person gets a وفاء page and no invitation. | ✅ AddPerson | MVP |
| FR-014 | Relationship claims (e.g. "he is my milk brother") need confirmation by the affected party or the tree owner. They are shown as pending until then. | Claim → confirm/decline → logged. | ✅ Notifications | MVP |
| FR-015 | Tree linking across families only with **both owners' consent**. Merges are never destructive. | — | — | P2 |
| FR-016 | Import of the **existing father's-app tree** and of GEDCOM files, with validation and a dry run (see architecture §8). | Counts and relations reconcile 100 % before go-live. | — | MVP |
| FR-017 | Kinship titles for distant relatives («عمّ أبيك»، «ابن خالة أمك») and "how to address him". | — | — | P2 |
| FR-018 | Two-witness verification: a relation counts as confirmed when two verified relatives (e.g. uncle and grandfather) attest to it. | — | — | P2 |

### 5.3 Family and tribe knowledge

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-020 | Family page: about, statistics (total, alive, deceased, male, female, registered, city distribution), lineage to the furthest ancestor with a source badge per link. | Statistics are computed from the tree, not typed in. | ✅ Clan (illustrative numbers) | P2 |
| FR-021 | Tribe page and tribe tree (tribe → fukhudh → families). Disputed lineage is shown as **narrations side by side** with sources. No ranking. | The app never asserts one narration. | ✅ Clan, TribeTree | P2 |
| FR-022 | Wikipedia-style governance: suggest an edit, edit log with reason and source, revert, follow a page, sources list. | Every change has a reason and an author. Revert works. | ✅ EditLog | P2 |
| FR-023 | Conflicts between two trees are resolved by choosing a value **with a mandatory reason**. The other value is kept as a narration. | Cannot submit without a reason. | ✅ EditLog | P2 |
| FR-024 | **Lineage card**: full name to a chosen ancestor, optional fakhdh and tribe, a source per name. It can be copied or shared to WhatsApp. **Disputed links are dotted and block sharing.** No skipped generations. | Disputed → share and copy hidden. Founder + disputed only. | ✅ LineageCard | P2 |
| FR-025 | Moderation removes ta'n (defamation) and boasting. Pages are "not an official document". | — | ◐ copy | P2 |

### 5.4 Timeline, news and publishing

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-030 | Timeline with tabs (all, news, events, ihsan, silah, general) and scope (degree N, family, tribe, mahrams and women only). | Likes and saves are keyed to the post, not its position. | ✅ Circle | MVP |
| FR-031 | Post types: tweet, news about a relative (graduation, birth, marriage, new job, illness and recovery, death), event. News about someone needs **their or their guardian's permission**; illness and death need family confirmation. | A consent checkbox is required for news. | ◐ checkbox only | MVP |
| FR-032 | Audience picker with **reach count**. The default for women is "mahrams and women". | The count updates with the audience. | ✅ NewNews | MVP |
| FR-033 | Congratulations under the news item, with quick-reply suggestions. The empty send button is disabled. | — | ✅ News | MVP |
| FR-034 | Share to WhatsApp with the **exact edited text**, and a preview of how it will look in the group. | The shared text equals the preview. | ✅ NewNews | MVP |
| FR-035 | Notifications screen: requests (claims, conflicts), RSVPs and reminders, with accept and decline in place. Few by design. | — | ✅ Notifications | MVP |

### 5.5 صلة (connecting) features

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-040 | Person page: avatar, relation path, bio, latest posts, news about them, call / WhatsApp / visit actions, **relationship memory** (private notes), reminder frequency counted from the last logged contact. | The next reminder date is computed. | ✅ Person | MVP |
| FR-041 | **Log contact** after a call or visit: type, note, "remind me to ask next time", and a suggestion to publish good news after asking permission. | Notes are private to the author. | ✅ ContactNote (note not persisted) | MVP |
| FR-042 | **«قبل أن تصله» brief** before a visit or call: a two-line summary, an opener, an "ask him about" checklist, household (respecting the daughters' privacy), best time, gift, cautions. Share with a companion **without health notes**. | Built only from the user's own notes and visible news. | ✅ Brief | MVP |
| FR-043 | **Reconnect (خطوة نحو الوصل)** with someone the user has drifted from: message (templates → WhatsApp), call (then log), or visit together with a sibling (WhatsApp to the sibling). A mediator acceptable to both sides. "Don't suggest again" with no reason asked, plus undo. Safety note. | Every level ends in a real action. | ✅ Reconnect | P2 |
| FR-044 | Suggestions «من تصل اليوم» are creative and varied. Private suggestions have no social actions. | — | ✅ Circle | MVP |

### 5.6 Calendar, elders and travel

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-050 | Umm al-Qura calendar with Hijri/Gregorian toggle, month navigation, day events and RSVP. | 1 Jumada II 1448 = Wed 11 Nov 2026 (29 days). 1 Rajab = 10 Dec 2026. | ✅ Eid (two months hard-coded) | MVP |
| FR-051 | Elders list filtered by age (70/80/90+) with relation, city and last contact. Age shown only with consent. | — | ✅ Elders | P2 |
| FR-052 | Voluntary visit rota for an elder, with no counting or blame. | — | ✅ Elders | P2 |
| FR-053 | Weekly question to an elder, sent to WhatsApp and answered by voice. Answers are kept in the family memory. | — | ◐ sending only; no recording or playback | P3 |
| FR-054 | **Simple mode**: four large actions, few choices, large text. | — | ✅ SimpleMode | P2 |
| FR-055 | Relatives in a city: search, those who opted to show their city, "invite them to one meeting". | — | ✅ Travel | P2 |
| FR-056 | "Around me now": opt-in, 2 h auto-off, visible only to relatives who also opted in. **No location stored.** | — | ◐ simulated | P3 |

### 5.7 Ihsan and the family fund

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
| FR-070 | Who sees my account: **mahrams and women only** (default for women) / confirmed relatives / the whole family. | Enforced on the server (NFR-020). | ✅ Privacy (UI) | MVP |
| FR-071 | How my name shows to non-mahrams: name / kunya / "daughter of …". | — | ✅ Privacy | MVP |
| FR-072 | **Mahram list computed from the tree** (lineage, milk, marriage) as guidance, with a reason and path per person. «صحّح» sends a note to the tree owner. Applied to privacy only with her consent. Milk kinship counts only after her confirmation. Scholar review before production. | — | ✅ Mahram | P2 |
| FR-073 | Minors under 18 can't be messaged from outside the family. Their posts default to first degree. | — | ◐ copy | MVP |
| FR-074 | Quiet hours. Sensitive news hidden on the lock screen. A weekly reminder of whom to connect with. | — | ✅ Privacy (UI) | MVP |
| FR-075 | Data rights: export my data, delete my account, withdraw consents (PDPL). | — | — | MVP |

## 6. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-001 | Arabic-first, full RTL. Arabic-Indic digits in UI copy. Hijri (Umm al-Qura) and Gregorian dates. |
| NFR-002 | Accessibility: WCAG 2.1 AA. Touch targets ≥ 24 px (44 px for primary actions). Screen-reader labels on icon buttons. A list alternative to the visual tree. Simple mode. |
| NFR-003 | Performance: home timeline interactive in < 2 s on a mid-range Android over 4G. The tree renders 1,000 nodes smoothly using virtualisation. |
| NFR-004 | Offline: the person page, the visit brief and the calendar are readable offline. Logging contact works offline and syncs later. |
| NFR-010 | Availability 99.5 % monthly for the API. No data loss beyond 5 minutes (RPO). Restore within 4 hours (RTO). |
| NFR-011 | Daily backups plus point-in-time recovery, kept off-site within KSA. A restore drill every month. |
| NFR-020 | **All visibility rules are enforced on the server.** The client never receives data the viewer is not allowed to see. |
| NFR-021 | PDPL compliance: lawful basis and consent records, purpose limitation, data-subject rights, 72-hour breach notification, registration on the National Data Governance Platform, data residency in KSA (D-036). |
| NFR-022 | Encryption in transit (TLS 1.2+) and at rest. Field-level encryption for private notes, help requests and health-related content. |
| NFR-023 | Audit log for privacy-relevant actions: viewing a case, approvals, guardian actions, edits. |
| NFR-030 | Every visible control works or is removed (P-2). Copy must not promise missing capabilities. |
| NFR-031 | Sample or illustrative data is labelled as such wherever it could be taken as real (D-033). |

## 7. Compliance and content rules

| ID | Rule |
|---|---|
| CR-001 | Family fund: licensed; named after a living person's triple name; zakat in a separate account; audited annual report. Verify against the official NCNP text (D-023). |
| CR-002 | No money handled by the app. Transfers go directly to the fund's bank account (avoids payment-service licensing). |
| CR-003 | PDPL: tribal origin, health and location are sensitive data. Data stays in KSA. A DPO is likely required if sensitive-data processing is a core activity. |
| CR-004 | SMS: a sender ID registered through a licensed KSA provider. Service sender IDs are not used for promotion. |
| CR-005 | Religious rulings (mahram, zakat eligibility) are reviewed by a qualified scholar before release and shown as guidance. |
| CR-006 | Lineage and tribe content shows sources and narrations. No defamation (ta'n) or boasting (tafakhur). Not an official genealogical document. |
| CR-007 | Publishing news about a person requires their (or their guardian's) permission. Death and illness need family confirmation. |

## 8. Out of scope (now)

General in-app chat and communities, an AI assistant, jobs and mentorship directories, family businesses, a family archive, legacy messages, OCR import of printed trees, bank API integration, and a desktop layout for members (the editor and treasurer console is web). See `DECISIONS.md` for the reasons.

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
