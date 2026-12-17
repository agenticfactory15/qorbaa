# قُربى (Qurba) — Product Specification v3.0

Use this document and its linked domain specifications for approved requirements. Start verification in [Testing](../quality/TESTING.md#6-product-wide-regression-entry-point) and the [requirements traceability matrix](../quality/REQUIREMENTS-TRACEABILITY.md). Decision history remains in [DECISIONS.md](DECISIONS.md). Old MVP tables and prototype status describe their period. Use the pinned matrix for main, gate status and release-candidate applicability.

| | |
|---|---|
| Status | v3.0 · 2026-11-12 · MVP scope v3.0 (D-069 to D-081, [MVP-V3-SCOPE.md](MVP-V3-SCOPE.md)); the phase of every requirement below follows it. v2.1's frozen list is kept as history in §10. |
| Supersedes | SILA / صِلَة Product, UX & UI Design Specification (`assets/reference/SILA-original-spec-SUPERSEDED.md`) |
| Authority | `docs/product/DECISIONS.md` > `docs/product/MVP-V3-SCOPE.md` (scope) > this file > `docs/ux/UX-SPEC.md` > the prototype |
| Reference prototype | `prototype/` (Design artifact version 27; 29 screens). It predates v3.0: it still shows deferred features; differences are listed in `docs/ux/UX-SPEC.md` §10 and §11. |

Requirement IDs (FR-, NFR-, CR-) are stable. Never renumber; retire an ID by marking it *Retired* and pointing to its replacement.

**Columns used in the requirement tables**

- **Prototype** shows how far the reference prototype goes:
  - ✅ works in the prototype.
  - ◐ partial or simulated.
  - — not in the prototype.
- **Phase** follows MVP v3.0 (`MVP-V3-SCOPE.md`; delivery gates in `docs/architecture/SOLUTION-ARCHITECTURE.md` §9):
  - **MVP**: the first release. **MVP (gated)**: in the MVP but switched on only after its legal gate (Ihsan and the fund).
  - **Deferred**: not in the MVP; no screen, button or copy for it (P-2). The row stays as the design for later.
  - IDs FR-093 and above were added in v3.0.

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
Calls, visits and help the user initiates. Time in app is **not** a goal (D-002). In MVP v3 this is measured in aggregate by taps on «اتصل» and «واتساب», accepted invitations and congratulations, never per person (D-081).

## 2. Principles (non-negotiable)

| ID | Principle |
|---|---|
| P-1 | **Action over browsing.** Every screen should lead to a real-world act of صلة, or support one. |
| P-2 | **Honest product.** No fake features, no claims the system cannot keep, and no surveillance of calls or messages (D-027). |
| P-3 | **Privacy by choice, equal for all.** Lineage is visible to verified relatives; personal information follows its owner's setting; phone and city default to verified relatives and can be changed (D-046, D-059); anyone can be blocked silently. |
| P-4 | **Dignity in help.** Need is shown, the needy are covered (نُظهر الحاجة ونستر صاحبها). Money moves only through the licensed fund (D-022). |
| P-5 | **No ranking, no blame.** No points, streaks or comparisons between people, families or tribes (D-018, D-026). |
| P-6 | **Sources over assertions.** Lineage and family knowledge carry sources. Disputes are shown, not resolved by the app (D-017). |
| P-7 | **Works with WhatsApp.** The app is not a chat replacement. It shares into WhatsApp and brings people back (D-009). |
| P-8 | **Elders first.** Every core flow must be usable by a 75-year-old: large targets, plain words, few steps, WCAG 2.1 AA (D-035). A separate simple mode and voice are deferred (D-076). |
| P-9 | **Religious care.** Rulings (mahram, zakat) are guidance. The mahram definition is approved by the owner and used for women's privacy only; permanent in-law mahram status survives divorce (D-031, D-044, D-060, D-078). |
| P-10 | **Grow the tree together.** The app keeps guiding people to invite, add and complete their relatives, warmly and without scores (D-053). |

## 3. Users and roles

| Role | Description | Key permissions |
|---|---|---|
| Member | Any registered person whose account is linked to a person record. **Everyone can edit** (D-043, D-070). | View per privacy rules; post; invite; add and correct relatives and family knowledge (sensitive edits need confirmations, FR-026); import a GEDCOM branch (FR-093) |
| Verified member | A member whose place in the tree is verified (FR-002, FR-006) | Sees the lineage and the data relatives share with "verified relatives"; can confirm others |
| Elder (كبير العائلة) | Older member | Same app; listed in the elders list (FR-051). Simple mode and account delegation are deferred (FR-054, FR-005) |
| Family content moderator (مشرف العائلة) | One or more per family, with no maximum (D-070, D-299, D-304, FR-095) | Handles reports; hides violating posts and comments; reviews sensitive lineage corrections with the confirmers; asks the super admin to suspend. **Does not gate** ordinary tree edits |
| Fund treasurer (أمين الصندوق) | Officer of the licensed family fund (MVP, gated) | Sees cases and contributions (donor names only where the donor allows, D-082); records and matches external transfers; status updates; legally required records (D-073) |
| Fund reviewer | Second signatory where the fund's rules or the law require it | Co-approves disbursements; a dedicated screen is deferred, the record is mandatory (D-073) |
| Super admin | Qurba's operator. **Separate interface** (FR-090) | Handles reports and abuse, reverts vandalism, manages roles; every action audited |
| Future roles | More family role tiers, pre-publication approval. **Deferred**; the role model allows them (FR-091) | — |

Personas from the original spec, A to I, remain valid as research background.

## 4. Information architecture

Bottom navigation in MVP v3: **الرئيسية** (family news) · **الشجرة** (tree) · **＋** (publish) · **الإحسان** (only after its legal gate; until then three items). There is no calendar tab and no «من أصل اليوم؟» (D-076). Family and tribe pages, elders, a relative's page and settings are reached from context. The screen inventory is in `docs/ux/UX-SPEC.md`.

## 5. Functional requirements

### 5.1 Onboarding, identity and invitations

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-001 | Welcome retains the verse and hadith (D-007). The public landing page offers account creation and sign-in and instructs invited relatives to open their existing link, under the later approved #68 landing revision. | The controls reach the approved entry points; invitations lead to their own verification. | ✅ Main | Current |
| FR-002 | **Personal invitation** (D-052, amended by D-263 / [FAMILY-BUILDING-234.md](FAMILY-BUILDING-234.md)). The inviter adds or picks a person, then sends a WhatsApp message carrying **the invitee's name, the inviter's name and a personal single-use link**. Opening it shows a welcome **in the inviter's name** («دعاك … حرصًا على دوام الصلة») and Qurba's main benefits, then the invitee's name and family. He enters **his father's name** to verify. On a match he is verified and linked to the record. Then optional profile completion (FR-007). | Wrong father's name: a gentle retry (3 tries), then "ask {inviter} to check your record" with a WhatsApp link. A link already used or expired explains itself and offers to ask for a new one. The inviter is told when the invitee joins. "Not me" stores nothing and tells the inviter gently. | ◐ Invite (older flow: phone + OTP + owner approval) | MVP |
| FR-003 | *Retired 2026-11-12.* Tree-owner approval of claims is replaced by FR-002, FR-006 and FR-008 (D-043, D-052). | — | — | — |
| FR-004 | **Sign-in and account protection** (D-069, D-080, D-084). The personal link opens the first session after the father's-name check; before onboarding ends the member chooses **Google** or **email with password** (Apple deferred, D-088), used afterwards on new devices and for recovery (Google by its own recovery; email by «نسيت كلمة المرور»). Email addresses are verified by a link; passwords hashed with Argon2id and rate-limited. Sessions are listed with «إنهاء». Phone numbers in **E.164** are contact data, not a login. **Not in MVP:** passkeys, SMS OTP; WhatsApp OTP designed in, not enabled (D-051). Until he saves a sign-in, any relative may invite him again and the invitation reopens the same account; once saved, recovery is only through his own email or Google (D-092; the relative's recovery link was removed). Signing in never verifies lineage. | Both methods work in Safari, Chrome and the installed PWA; inside WhatsApp's in-app browser they work or offer «افتح في المتصفح» (Spike C). A verified phone alone never unlocks private data. | — | MVP |
| FR-005 | A relative can help an elder use the account, with the elder's consent. | Consent is recorded and actions are audited. | ◐ Privacy row | Deferred (D-069: elder-account delegation) |
| FR-006 | **Public invitation and account creation** (D-153, amended by D-263/D-264 / [FAMILY-BUILDING-234.md](FAMILY-BUILDING-234.md)). The applicant selects the family and tribe, then enters their name. When their record is found, or only their father is found, ask for the first name of a relative in the confirmed tree. That relative does not need an account. Exclude the father and grandfathers. Give two attempts per relation and ask about up to three different relations. A correct answer verifies the claim and attaches the account to the matched record or adds the applicant under their father. Under a family invitation, a correct answer for a matched member offers their saved sign-in methods or reopens their existing account if none was saved (D-168). | Check names and count attempts on the server. Opening the verification questions has no request quota. Reopening an active request preserves its remaining answer attempts and expiration. If no eligible question is available or all attempts fail, suggest requesting a personal invitation and show the first name and relationship of an active relative when privacy permits. With no match, the applicant can start a separate tree. | ✅ Web | MVP |
| FR-007 | **Profile completion after verification** (D-064): birth year, country and city selected from the catalog (D-155), phone, then «لتزداد صلتك بأخوالك وأنسابك»: mother and wife (if the mother is deceased, suggest a maternal uncle or the maternal uncles' tree), milk siblings, notifications. Each item shows its audience. **Every step can be skipped.** It ends with the private completion indicator (FR-009) and the suggestion to browse the whole tree, add who is missing, update who has passed away and invite who has not joined. | Skipping leaves defaults in place (D-046, D-059). | ✅ Invite | MVP |
| FR-008 | **«هذا أنا»**: claim an existing person record (D-071, amended by D-263 / [FAMILY-BUILDING-234.md](FAMILY-BUILDING-234.md)), plus **correction** and **objection** requests (D-050). The claim attaches the account to that record only; it never merges two trees. | A claim goes through FR-006 family questions. A claimed record cannot be taken over. Legacy cases keep their original review path. | — | MVP |
| FR-009 | **Tree-growth guidance** (D-053, `UX-SPEC.md` §8.3): context-aware suggestions to invite relatives, add missing family members, update data, mark the deceased, write «محاسن موتاكم», add spouse and milk siblings, and **suggested relatives who have not joined** with «ادعُه». Includes the **private completion indicator** (D-063): own profile plus invitations of 1st, 2nd and 3rd degree relatives, counted when they join. | One suggestion a day, dismissible, «لا تقترح هذا مجددًا»; the percentage is visible only to the user and never compared; no points or rankings; counts toward the notification limits. | — | MVP |
| FR-094 | **Invite from any person in the tree, and bulk invitations** (MVP v3 §2). From any unjoined relative: «ادعُه». Bulk: choose up to 20 unjoined relatives, then send each personal message through WhatsApp one by one (the app never sends messages itself). | Family links match lineage members. A personally invited affinal relative can use the same account to verify into or create their own tree. Each personal link is single use; a relative already invited has a pending link that can be resent; at most 50 invitations per inviter per day; deceased persons cannot be invited; an invitation-status dashboard is deferred. | ◐ InviteSend (single) | MVP |

### 5.2 Kinship tree and relationship engine

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-010 | Store persons and typed relations: biological parent, **marriage with events and dates (contract, end, reason)**, **nursing** (milk mother, period), and through them milk siblings. Living or deceased; gender. Each relation keeps sources and a status: confirmed / unconfirmed / disputed. Divorce never removes permanent in-law mahram status (D-044). | The tree renders all types. Milk kinship is drawn dotted. | ✅ Tree, AddPerson | MVP |
| FR-011 | Show a compact relationship line on the tree person card and keep the full kinship explanation in the «صلة القرابة» page (formerly «الطريق إليه/إليها»): the relation in words, the two blood lines side by side under the shared ancestor with the generations on each side, or the steps in names when the way runs through a marriage. Tapping the card's relation box opens that page; the ancestor's name inside the box is not a separate link. For distant blood relatives the line shows the common ancestor's name when visible and counts generations from the viewer (D-170, owner's note 2026-11-24). | The path is correct for the paternal, maternal, in-law and milk sides. Test the exact fifth-generation label, the ancestor shortcut, and a masked ancestor. | ✅ static | MVP |
| FR-012 | **Tree navigation** (D-068). On phones a **one-person focus view**: sticky nasab line (each name climbs), grandfather, father among his siblings, the person (relation, marker, counts, mother and wife links that open their families, «صلة القرابة»), siblings, children; every relation title in this view is the viewer's own relation to that person, whoever is in focus (owner's note 2026-11-24); bar رجوع · إليّ · ابحث. A woman’s tree record remains visible. Viewers outside her chosen name audience see «كريمة» in place of her name (D-154). On tablets and computers a **drawn tree** (layout separate from renderer, D-054) and a **list view** by generation. Search by name (and «فلان بن فلان») with no-results state. | Spike B criteria for the drawn tree; the focus view never needs pan or zoom; the list and drawing show the same tree records and counts, with names masked according to the viewer. | ✅ (older zoom design; focus view in the trial artifact) | MVP |
| FR-013 | Smart family and name matching (D-169, extended by D-265 / [FAMILY-BUILDING-234.md](FAMILY-BUILDING-234.md)) when adding a relative from any node: relation (father, mother, brother, sister, son, daughter, husband, wife), milk option (not for spouses), living or deceased, first name auto-completing the lineage name. Then invite via WhatsApp. | Test paternal inference, optional family choice, progressive matches, no-match save, later linking, and linking a previously added relative from «عدّل البيانات». A deceased person gets a وفاء page and no invitation. | ✅ AddPerson | MVP |
| FR-014 | Relationship claims (e.g. "he is my milk brother") need confirmation by the affected person (or, if unregistered, by close verified relatives, FR-026). They stay pending, and grant no access, until then (D-045). Recording a milk mother from the profile or tree takes effect on save (D-158). | Claim → confirm/decline → logged. | ✅ Notifications | MVP |
| FR-015 | Full tree/identity merges follow D-042. Individual cross-family relationship links in the add-relative flow follow D-169. A unique, explicitly chosen match can be recorded immediately, without another person’s approval. | The verified components stay separate. A separate view shows only D-047 close relatives, honours name privacy and blocking, and permits the creator to undo the relationship. | In development | D-169 restricted relationship links |
| FR-016 | Import of the **lineage data of the father's old app** (data source only; no users or app migration, D-057): export, quality report, cleaning, trial import with reconciliation and rollback, through the GEDCOM pipeline of FR-093. Legacy IDs are kept. | Counts and relations reconcile 100 % before go-live. | — | MVP |
| FR-093 | **GEDCOM (.ged) import** (D-077, D-079, D-266; [GEDCOM-IMPORT.md](GEDCOM-IMPORT.md), [FAMILY-BUILDING-234.md](FAMILY-BUILDING-234.md)): GEDCOM 5.5.1/5.5 (7.0 core tags), UTF-8/UTF-16 (Windows-1256 on confirmation); dry-run **preview** of counts, problems, unsupported data and possible duplicates; paternal **and** maternal parent links and marriages; one anchor person mapped to the existing tree; **no automatic merge**; atomic commit as one change set; whole-batch **rollback**; only lineage facts imported, never contact details or notes. **Export is covered by FR-106** (D-195). | Fixtures G1–G14 in `GEDCOM-IMPORT.md` §6 pass. | — | MVP |
| FR-017 | Kinship titles for distant relatives («عمّ أبيك»، «ابن خالة أمك») and "how to address him". | — | — | Deferred (distant titles; near titles and «قريبك من الدرجة …» are MVP) |
| FR-018 | *Retired 2026-11-12.* Blanket two-witness verification is replaced by proportionate verification (D-051) and the public-invitation checks (FR-006, D-153). | — | — | — |
| FR-027 | **Person fields** (D-062). Identity: first name, family name, optional kunya and nickname (لقب). Lineage: father, mother and ancestors as relations, plus stored ancestor names for imported records whose ancestors are not yet persons. Life: gender, life status (alive / deceased / unknown), birth and death dates (calendar, precision; a year is enough), optional birthplace. Contact and profile: city, phone, **one profile photo** (D-087, own audience), short bio, optional occupation. Meta: source per fact, added by, verification status, registered (derived). A generation-based **birth-year estimate** is used only to prompt (elders list, «حيّ أم متوفى؟») and is never shown as a fact. | Every field except names and gender is optional. | ◐ Invite, AddPerson | MVP |
| FR-028 | **Tree markers** (D-065): registered, not yet joined, deceased, in the tree and the list view, with a legend. | — | ✅ Tree | MVP |
| FR-029 | **Separate name fields** (D-061): first name, father, grandfather, «أضف جدّاً أعلى», family name. | — | ✅ Visitor, Invite | MVP |
| FR-019 | **Global person graph** (D-042): one logical person, several family memberships; tribe, fakhdh and family are a classification separate from biological edges; imported records stay separate until explicitly linked. | A person can appear in his father's and his mother's family without duplication. | — | MVP |

In the tree’s person editor, «العلاقات العائلية» opens the add-relative and mother-selection flows when applicable. Under D-171, any member with full edit access may link a relative without active lineage membership to an existing family, including records added by someone else or imported. Selecting the family is sufficient. Matching an existing person is optional and affects the restricted close-relatives view only. Record and allow undo of the family reference under D-042.

The one-person tree view places eligible close relatives from linked families into the usual positions around the person (D-174). The mother and spouses appear inside the card, father and paternal uncles and aunts above, and siblings and children below. Maternal uncles and aunts are not placed in this view; they stay in «أقارب» (owner's note 2026-11-24). A remote person uses the same layout with viewer-authorized entries. Branch, print and search keep their existing scopes.

The «أقارب» sheet combines children, siblings, paternal uncles and aunts, and maternal uncles and aunts into four corresponding groups. In-laws include the spouse's parents and siblings and spouses of one's siblings and children. Test a woman’s own children, the Arabic title for a husband’s daughter from another marriage, deduplication of linked records, and a blocked or out-of-scope relative.

### 5.3 Family and tribe knowledge

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-020 | **Family and fakhdh pages**: about, statistics computed from the tree (total, alive, deceased, men, women, registered, cities), lineage to the furthest ancestor with a source per link. Verified members edit the text; every edit keeps its author, reason and source internally and can be reverted by the moderator or super admin. | Statistics are computed, not typed. A user-facing edit history is deferred (FR-022). | ✅ Clan (illustrative numbers) | MVP |
| FR-021 | **Tribe page and tribe tree** (tribe → fukhudh → families). A disputed link is shown as disputed with its sources; no ranking. Side-by-side narration management is deferred (FR-023). | The app never asserts one narration; disputed links never count as confirmed. | ✅ Clan, TribeTree | MVP |
| FR-022 | Wikipedia-style governance: suggest an edit, edit log with reason and source, revert, follow a page, sources list. | Every change has a reason and an author. Revert works. | ✅ EditLog | Deferred (user-facing governance; internal provenance and revert are MVP, FR-026) |
| FR-023 | Conflicts between two trees are resolved by choosing a value **with a mandatory reason**. The other value is kept as a narration. | Cannot submit without a reason. | ✅ EditLog | Deferred (advanced dispute management) |
| FR-024 | **Lineage card** (D-030, D-075): full name to a chosen ancestor, optional fakhdh and tribe, a source per name; copy or share to WhatsApp. **Built only from confirmed links with no skipped generation**; any unconfirmed, disputed or pending link blocks sharing and copying. The family name and the tribe stand out on the card. Its QR code and shared link open a public, read-only card at `/c/<token>` without sign-in: only the names of the father line, the family and the tribe; a woman's own name only when she shared the card herself (otherwise «كريمة»); recomputed on every read, so an unconfirmed or disputed link, a block, a lost relation or a suspended sharer closes it (owner's note 2026-11-24). | Disputed or unconfirmed → share and copy hidden, with the reason. | ✅ LineageCard | MVP |
| FR-025 | **Moderation** of knowledge pages and posts: ta'n (defamation) and boasting are removed by the family moderator or the super admin. Pages say «ليست وثيقة رسمية». Reports go to the family moderator, then the super admin (FR-095, FR-090). | Removed content is hidden, not deleted, and audited. | ◐ copy | MVP |
| FR-026 | **Open editing with safeguards** (D-043). Any verified member edits. Every change has a reason (and a source for lineage), is logged and revertible. **Sensitive edits** (changing a parent link, linking families or records, marking someone deceased, editing another family's lineage) are applied as *pending* and need confirmation by the affected person if registered, otherwise by **two close verified relatives** of the affected person; until then they grant nothing. The family moderator reviews sensitive lineage corrections that are reported or disputed (D-070, D-075) but never approves ordinary edits. | Revert restores exactly. Pending edits are visible as pending. | ◐ EditLog | MVP |

### 5.4 Timeline, news and publishing

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-030 | **Relatives’ news feed** «أخبار أقاربي» (D-175): verified relatives may appear in the default view subject to post privacy, including eligible relatives outside the viewer’s lineage family. Filters: tabs all · news · occasions · ihsan (when enabled) · general; scope by degree, family, tribe, and «المحارم والنساء» for women. Likes/reactions and saves keyed by post. | Likes and saves are keyed to the post, not its position. No silah tab (D-076). | ✅ Circle (older tabs) | MVP |
| FR-031 | **Post types:** text post, news about a relative (graduation, birth, marriage, new job, illness and recovery, death) and family occasion (FR-097). News about someone needs **their or their guardian's permission**; illness and death need family confirmation. **Images in posts are deferred.** | A consent step is required for news about a person. | ◐ checkbox only | MVP |
| FR-032 | Audience picker with **reach count**. The default is the author's photos-and-news audience (default: all verified relatives, D-046), the same for men and women. | The count updates with the audience. Blocked people are never counted or reached. | ✅ NewNews | MVP |
| FR-033 | Congratulations under the news item, with quick-reply suggestions. The empty send button is disabled. | — | ✅ News | MVP |
| FR-034 | Share to WhatsApp with the **exact edited text**, and a preview of how it will look in the group. | The shared text equals the preview. | ✅ NewNews | MVP |
| FR-035 | **In-app notification inbox, the primary channel** (D-055): invitations and joins, confirmation requests (claims, pending edits, profile corrections), important family news, comments and reactions, aid-request updates. Accept and decline in place. Few by design; no duplicates; per-category preferences (FR-100). Permission re-checked on open. | No RSVP or reminder items (D-076). | ✅ Notifications | MVP |
| FR-036 | **Web Push** for timely alerts where supported, with the iPhone condition (add to home screen) explained in context. Payloads carry no personal data. Sent at any hour: no quiet hours (D-130); no rate window: each alert is sent when it happens (D-191). | Spike C criteria. | — | MVP |
| FR-097 | **Family occasion as a post** (D-074): a news post with a date (Hijri or Gregorian), a place and an audience, shareable to WhatsApp. No invitations, RSVP, reminders or calendar. | The WhatsApp text equals the preview and reveals nothing beyond the post's audience. | ◐ NewNews (event) | MVP |
| FR-100 | **Notification preferences by category** (invitations and joins, family news, comments and reactions, corrections, aid requests): inbox always; push on or off per category. | Turning a category off stops its push, never security notices. | — | MVP |
| FR-101 | **Qurba Games** (D-113 to D-117): six short games in three abilities (memory, attention, reasoning), Peak/Lumosity-style scoring, today's workout without streaks, asynchronous challenges with the same seeded round, a WhatsApp guest round that leads to the personal invitation, monthly champions (Umm al-Qura in Riyadh, highest and most improved, opt-in, D-167), branches and age bands; results seen only by the audience the player chooses (women: mahrams and women by default), blocks both ways. | Scores never leave the games; no streak or daily reminder; a hidden champion shows as hidden; a guest sees only the challenger's first name and score. | `prototype/games-r1` | Post-MVP R1 |

### 5.5 صلة (connecting) features

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-040 | **Relative's page**: name and nasab, relation path (FR-011), basic fields per privacy, spouse, children, mother and maternal relatives, latest posts and news about them, **«اتصل» and «واتساب»** (shown only when his phone audience includes the viewer), and **relationship memory**: private notes only the author can read (D-032). | Notes are never shared, searched or shown to anyone else, including admins. No reminder frequency, contact log or visit brief (D-076). | ✅ Person (older version) | MVP |
| FR-041 | **Log contact** after a call or visit: type, note, "remind me to ask next time", and a suggestion to publish good news after asking permission. | Notes are private to the author. | ✅ ContactNote (note not persisted) | Deferred (D-076) |
| FR-042 | **«قبل أن تصله» brief** before a visit or call: a two-line summary, an opener, an "ask him about" checklist, household (respecting each person's privacy settings), best time, gift, cautions. Share with a companion **without sensitive notes** and without anything hidden from the companion (D-046). | Built only from the user's own notes and data the viewer may see; shared text only from shareable data. | ✅ Brief | Deferred (D-076) |
| FR-043 | **Reconnect (خطوة نحو الوصل)** with someone the user has drifted from: message (templates → WhatsApp), call (then log), or visit together with a sibling (WhatsApp to the sibling). A mediator acceptable to both sides. "Don't suggest again" with no reason asked, plus undo. Safety note. | Every level ends in a real action. | ✅ Reconnect | Deferred |
| FR-044 | **«من أصل اليوم؟»** is prominent at the top of the home screen (D-038). Suggestions are creative and varied. Private suggestions have no social actions. | — | ✅ Circle | Deferred (D-076; supersedes D-038 for the MVP) |

### 5.6 Calendar, elders and travel

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-050 | Umm al-Qura calendar with Hijri/Gregorian toggle, month navigation, day events and RSVP. | 1 Jumada II 1448 = Wed 11 Nov 2026 (29 days). 1 Rajab = 10 Dec 2026. | ✅ Eid (two months hard-coded) | Deferred (D-076) |
| FR-051 | **Elders list** filtered by age (70/80/90+) with relation and city (per privacy), using the birth year or, when missing, the generation estimate (D-062). Age shown only with consent. | No last-contact column (contact log deferred). | ✅ Elders | MVP |
| FR-052 | Voluntary visit rota for an elder, with no counting or blame. | — | ✅ Elders | Deferred (D-076) |
| FR-053 | Weekly question to an elder, sent to WhatsApp and answered by voice. Answers are kept in the family memory. | — | ◐ sending only; no recording or playback | Deferred (D-076) |
| FR-054 | **Simple mode**: four large actions, few choices, large text. | — | ✅ SimpleMode | Deferred (D-076) |
| FR-055 | Relatives in a city: search, those who opted to show their city, "invite them to one meeting". | — | ✅ Travel | Later approved under D-118 §6; see FR-102 for gatherings. |
| FR-056 | "Around me now": opt-in, 2 h auto-off, visible only to relatives who also opted in. **No location stored.** | — | ◐ simulated | Deferred (D-076) |
| FR-098 | **Deceased person's page** (وفاء): name, nasab, dates if known, and **written virtues and memories** («محاسن موتاكم») by verified relatives, each with its author; correction and objection by relatives; the moderator hides violations. Photos and audio are deferred. | Entries are attributed; an objection hides the entry until reviewed. | ✅ Wafa | MVP |

### 5.7 Ihsan and the family fund

Ihsan is **in MVP v3 but gated** (D-069, D-073): the tab and every contribution action stay hidden until the fund's licence and the legal review are confirmed. No money ever moves through Qurba (D-022, CR-002). A donor may hide his name even from the treasurer (D-082); the bank statement still shows the sender to the fund.

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-060 | **Family needs board** of anonymised cases (debt and hardship, bills, orphan sponsorship, services, empowerment; no tuition) with status. | No identifying details in cases. Impact reports are deferred. | ✅ Ihsan | MVP (gated) |
| FR-061 | **Contribute by external transfer** to the licensed fund's account (sadaqa; zakat only where the fund holds a separate zakat account as required). The contributor records amount and transfer reference. **Donor name visibility** (D-082): «يظهر اسمي» / «للمستفيد فقط» / «لأمين الصندوق فقط» / «لا يظهر لأحد، ولا لأمين الصندوق» (the treasurer then sees only an anonymous reference code). The screen says that the bank transfer itself shows the sender's name to the fund's bank. | No in-app payment. The hidden link is opened only on a formal legal request, by two people, audited. Receipt upload and a zakat/sadaqah explainer screen are deferred. | ✅ IhsanGive (older visibility levels) | MVP (gated) |
| FR-062 | **Confidential messages** between the case owner and a helper, relayed without names or numbers. | Identities never shown to the other side; the treasurer can read for safety, audited. | ✅ IhsanGive | MVP (gated) |
| FR-063 | **Request help** for oneself, or **refer** a relative, confidentially. Requires category, the amount needed (the requester states it; the treasurer opens the anonymised case with it and may change it only with a reason the requester sees; owner 2026-11-24), description and consent. Withdrawal needs a confirmation step and deletes the details. Status timeline. | An empty request is blocked. Withdrawal is confirmed. | ✅ RequestHelp | MVP (gated) |
| FR-064 | **Minimal treasurer console** (D-073): verify a case, record and match external transfers, update request status, keep the legally required records (separate zakat ledger where applicable, approvals, audit). Dual-approval screens, advanced and impact reports are deferred, but any approval the law or the fund's rules require is still recorded. | Every read of a case is audited. | — | MVP (gated) |
| FR-065 | The fund's registered name, entered as the fund's actual name («أدخل الاسم النظامي الفعلي للصندوق»); any name is accepted (owner 2026-11-24 lifts D-023's triple-name rule for family funds). No licence number is entered or shown (owner 2026-11-24; D-100). | — | ✅ | MVP |

### 5.8 Privacy and settings

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-070 | **Profile audience** (D-046): all my verified relatives (**default**) / my close relatives (D-047) / only me, for everyone; plus **mahrams and women only for women** (never shown to men, D-060). It never hides the basic lineage chain. | Enforced on the server (NFR-020), including search, notifications, statistics and caches. | ◐ Privacy (older options) | MVP |
| FR-071 | *Retired 2026-11-12.* Name forms for non-mahrams are replaced by D-046: the name and lineage chain are visible to verified relatives. | — | — | — |
| FR-072 | **Mahram list computed from the tree** (lineage, milk, marriage) as guidance for women, with a reason and path per person, using the approved definition (D-060). «صحّح» sends a correction request. Milk kinship counts only after her confirmation. | — | ✅ Mahram | Deferred (the screen); the rule table is MVP for FR-070 (D-060, D-078) |
| FR-073 | *Retired 2026-11-12.* Minors are not treated differently (D-048). | — | — | — |
| FR-074 | Sensitive news (illness, condolence) hidden on the lock screen. No quiet hours (D-130). **Deferred:** the weekly reminder. | — | ✅ Privacy (UI) | MVP (lock screen, defaults) |
| FR-075 | **Data rights** (PDPL): access, correction, deletion (a limited lineage node may remain, D-050) and consent withdrawal through an **operational process** (a request from settings or the feedback form, handled by the super admin within the legal time). Self-service export and delete screens are deferred. | Every request is logged and answered within the legal time. | — | MVP (process) |
| FR-076 | **Silent block** for everyone: the blocked person is not told, stops seeing my personal data, posts and activity, cannot message me, and is excluded from reach counts and suggestions in both directions. Lineage links are not removed. | Block and unblock audited. | — | MVP |
| FR-077 | **Separate audiences per data type** (D-046, D-147, D-154, D-160): the profile, photos and news, messaging, phone, city and women's tree-name visibility use the individual's saved choice or the family's default for that gender. Without a configured or unambiguous family, the platform defaults to verified relatives for men and mahrams and women for women. Access gates and existing content audiences remain in force. | Policy tests cover family isolation, inherited values and individual overrides. | ✅ Web | MVP |
| FR-078 | **Unregistered and deceased persons** (D-050): unregistered living persons show only name, father's name and position; no photo, phone or details. Verified relatives may add written virtues and memories of the deceased (FR-098), with objection and correction; photos are deferred. | Legal review of the policy before real data. | — | MVP |
| FR-099 | **Search people** by name (and «فلان بن فلان») and by city, filtered by the viewer's permissions before ranking (blocks, city audience, unregistered-person rules). | Search never reveals a hidden person or field (NFR-020). | ◐ Tree, Travel | MVP |

### 5.9 Administration and operations

| ID | Requirement | Acceptance (summary) | Prototype | Phase |
|---|---|---|---|---|
| FR-090 | **Platform admin console** (super admin), separate from the member app: reports escalated by family moderators, revert vandalism, suspend accounts, manage roles, review paused verifications (FR-006), data-rights requests (FR-075), large imports (FR-093), and family maintenance (D-165): edit the biography, search people within a family, correct ordinary facts, reset a linked account for re-registration, or remove an unregistered record with no child links. People and moderators are shown by the four-part name and open a details view with these actions plus moderator and account suspension; each family card manages its family app (console link, suspend or resume, entitlement state) (D-307). Step-up authentication; every action audited. | — | — | MVP |
| FR-091 | **Extensible role model:** roles are data (role, scope, granted by, dates). MVP roles: super admin, **family content moderator** (scope: one family), **fund treasurer** and **fund reviewer** (scope: one fund, active when Ihsan is enabled). Deferred: more family tiers. | Adding a role needs no schema change. | — | MVP |
| FR-092 | **Agent-assisted operations** per `docs/operations/AGENT-OPS.md` (D-056). | Failure drills pass before launch. | — | MVP |
| FR-095 | **Family content moderator** (D-070, D-085): at first the member who created the family in Qurba; any moderator can add another verified member of the family (no maximum, D-299, D-304), remove a co-moderator or step down, never leaving the family without one, and the super admin can add or remove moderators (a family vote is deferred). Any one moderator decides what waits for «the moderator»; the first decision wins. He handles reports, hides violating posts, comments and knowledge text, reviews reported sensitive lineage corrections with the confirmers, and asks the super admin to suspend abusive accounts. Apply the later, scoped tree and content approval rules in FR-103 and FR-104 where configured. | Every action audited and reversible by the super admin; one or more active moderators per family, with no maximum (D-299, D-304). | — | MVP |
| FR-096 | **Feedback and problem report** from inside the app, with optional screenshot, to the platform admin console. | No personal data of others is attached automatically. | — | MVP |


### 5.10 Configurable family and fund governance (#152)

The [approved implementation specification](FAMILY-GOVERNANCE-152.md) defines the policy matrices, exceptions, privacy and release gates across FR-012/013/026, FR-030/031, FR-060–065 and the governance and moderation requirements. See D-216–D-225, [technical handoff and acceptance](../architecture/FAMILY-GOVERNANCE-152-DESIGN.md) and the [mobile journey concept](../ux/FAMILY-GOVERNANCE-152-UX.md). The approved scope is a phased extension, with owner acceptance before production release.


### 5.11 Requirements approved after the MVP scope snapshots

Use the linked decisions and issues for scope and acceptance details. The pinned RTM reports implementation, coverage and open questions by ID.

| ID | Capability | Decision or approval | Approved scope and context |
|---|---|---|---|
| FR-102 | Gatherings and targeting | D-118 §2 / [#30](https://github.com/agenticfactory15/qorbaa/issues/30) | Existing scoped gathering, polling and organizer lifecycle follows D-118. Broader #30 family engagement remains backlog. |
| FR-103 | Tree governance, life status and compound writes | D-216–D-218, D-225–D-228 / [#152](https://github.com/agenticfactory15/qorbaa/issues/152) / [#175](https://github.com/agenticfactory15/qorbaa/issues/175) | Use approved presets, per-scope approval, safe compound requests and protected existing-family behavior. For mixed-family approval, apply D-252 and FR-103.b. See Family Governance §§1–3 and §8. |
| FR-104 | Content, biographies, lineage and direct-help governance | D-219, D-220, D-227 / [#152](https://github.com/agenticfactory15/qorbaa/issues/152) / [#32](https://github.com/agenticfactory15/qorbaa/issues/32) | Apply approved content categories, moderator policy, ownership and withdrawal; follow Family Governance §4. |
| FR-105 | Fund governance and continuity | D-221–D-225 / [#152](https://github.com/agenticfactory15/qorbaa/issues/152) / [#31](https://github.com/agenticfactory15/qorbaa/issues/31) | Use approved independent fund policies, verification, approval, disbursements, protected bank changes and succession; see Family Governance §§6–8. |
| FR-106 | Spreadsheet imports, export and batch recovery | D-137, D-144, D-152, D-193–D-196, D-213 (2026-12-01), D-214 / [#81](https://github.com/agenticfactory15/qorbaa/issues/81) / [#82](https://github.com/agenticfactory15/qorbaa/issues/82) | GEDCOM/Excel share preview/rollback; export only authorized content. For later edits, D-152 supersedes D-137's absolute undo refusal with mandatory impact confirmation and protected-record exceptions. |
| FR-107 | Family edit visibility and abuse controls | D-211, D-212 / [#145](https://github.com/agenticfactory15/qorbaa/issues/145) / [#147](https://github.com/agenticfactory15/qorbaa/issues/147) / [#210](https://github.com/agenticfactory15/qorbaa/issues/210) | Only executed changes appear in family scope, with current privacy. Scoped reports and edit restrictions preserve account and unrelated rights. |
| FR-108 | Founding and verification handoff | D-148, D-159, D-214, D-225 / [#154](https://github.com/agenticfactory15/qorbaa/issues/154) / [#177](https://github.com/agenticfactory15/qorbaa/issues/177) | Founders create a tree and retain an invitation after import. Returning members get guidance based on proven saved sign-in and eligible invitation/session recovery. |
| FR-109 | Add-relative journey redesign | D-169 (existing flow) / [#164](https://github.com/agenticfactory15/qorbaa/issues/164) / [#165](https://github.com/agenticfactory15/qorbaa/issues/165) | Design evidence for a consolidated relationship-driven entry point. Delivery and rollout scope remain gated; current FR-013 continues. |
| FR-110 | Contribution recognition with consent | Owner-approved [#93](https://github.com/agenticfactory15/qorbaa/issues/93) decisions 1–10 | Future approved scope. Recognition uses the consent and privacy constraints in #93 and private contribution eligibility. Link candidate proof without counting it in main. |
| FR-111 | General Qorbaa store distribution and account handoff | D-230 / [#110](https://github.com/agenticfactory15/qorbaa/issues/110) / [#149](https://github.com/agenticfactory15/qorbaa/pull/149) | Shared Capacitor web experience, Android first and iOS next as approved in #110, and secure one-time Android Google return where applicable. Track store-candidate setup/evidence separately from main. |
| FR-112 | General Android initial notification permission | Owner-approved [#212](https://github.com/agenticfactory15/qorbaa/issues/212) | Request the Android 13+ system permission on the first eligible foreground launch before sign-in, with device re-entry, consent and safe account isolation validated for the candidate. |
| FR-113 | Named and anonymous direct messages | D-189, D-190, D-192, D-205, D-209 | Enforce person-level visibility, blocks and rate limits, separate named/anonymous conversations and use the unified top-bar inbox. |
| FR-114 | Family support, history and statistics tools | D-138–D-143 / [#83](https://github.com/agenticfactory15/qorbaa/issues/83)–[#88](https://github.com/agenticfactory15/qorbaa/issues/88) | Link descendant/family exploration, attributed biography, statistics, My Edits, optional WhatsApp, booklet and scoped moderator counts to their original decisions. |
| FR-115 | Tree photo assistance | D-159 / [#154](https://github.com/agenticfactory15/qorbaa/issues/154) / [#157](https://github.com/agenticfactory15/qorbaa/pull/157) | Offer documented founder/import assistance under existing scoped admin roles and file privacy/retention rules. |

### 5.12 Family-branded Qorbaa applications (approved future scope)

[Family-branded Qorbaa applications](FAMILY-BRANDED-APPS.md) is the modular specification for FR-116–FR-135, with the stable decision crosswalk (`D-231`–`D-250` and `D-253`–`D-261` / `SA1`–`SA9`) and owner approval evidence for #218 v1.3. All groups are retained in traceability and excluded from the current execution baseline for unbuilt branded behavior. Existing general-Qorbaa primitives remain in their current requirements and regression where applicable. [#220](https://github.com/agenticfactory15/qorbaa/issues/220) may assess preliminary feasibility. The owner must accept #219 before final architecture or R1 scope is proposed.

### 5.13 Approved scope recovered from historical sources

| ID | Capability | Controlling decision or approval | Scope |
|---|---|---|---|
| FR-136 | Scoped tree printing | D-118 §3, D-123, D-207; PRs #58, #69, #144 | Print only viewer-authorized people and names, preserving masking. Offer the approved drawn tree, chart and generation list, printable paper/orientation and legibility warning. Follow the later drawing revision. |
| FR-137 | Privacy-protecting adoption and activity measurement | D-081, D-098, D-103; PRs #24, #173; #161–#163 remain proposals where applicable | Count approved actions as aggregate signals, not completed calls or engagement scores. Send allowlisted named events only with reduced context and keyed pseudonymous identity when configured. No member toggle, automatic capture, recordings or raw identifiers. |
| FR-138 | Controlled research-catalogue ingestion and publication | D-107, D-108, D-111, D-166; PRs #33, #37, #42, #116 | Restrict each historical ingestion to its reviewed source and authorized cohort. Preserve source evidence, disputes, prior decisions and member data. Review/approval does not convert research entities to member trees. Public visibility follows the approved catalogue rules. |
| FR-139 | Public invitation and welcome aggregates | D-162–D-164, D-199; PRs #113, #123, #143 | Use the approved non-identifying platform total on welcome and invitation pages, cached and hidden below threshold. Family invitations show only authorized aggregate fields and a separately approved biography revision. Omit known-alive and registered rows on the public family invitation; retain the recorded death count. |
| FR-140 | Direct bill assistance and receipt confirmation | D-120, D-123, D-124 and owner notes in PRs #57, #69; #31 | Share with eligible relatives and reveal the bill number to the helper only. Keep requester identity private unless chosen and support partial amounts and requester confirmation, with remaining balance visible as approved. Track the corresponding assistance notification without moving money through Qorbaa. |

See [the acceptance clauses](../quality/REQUIREMENTS-TRACEABILITY.md#testable-clauses-for-compound-requirements) for exact source decisions and verifiable sub-rules under each stable requirement ID.

## 6. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-001 | Arabic-first, full RTL. Arabic-Indic digits in UI copy. Hijri (Umm al-Qura) and Gregorian dates. |
| NFR-002 | Accessibility: WCAG 2.1 AA. Touch targets ≥ 24 px (44 px for primary actions). Screen-reader labels on icon buttons. A list alternative to the drawn tree. Baseline accessibility on every core flow (simple mode is deferred). |
| NFR-003 | Performance: home timeline interactive in < 2 s on a mid-range Android over 4G. Tree and kinship targets are the Spike A and B criteria, **binding at 10,000 and 100,000 persons** (D-058). |
| NFR-004 | Offline (PWA service worker; updated by D-259 / SA7): the app shell and safe non-private static assets open offline with a clear «غير متصل» state, and **private family/API data is never cached offline**. Writing needs a connection. *(D-259 / SA7 supersedes the earlier clause to cache previously viewed relative pages and tree positions offline.)* |
| NFR-010 | Availability 99.5 % monthly for the API. No data loss beyond 5 minutes (RPO). Restore within 4 hours (RTO). |
| NFR-011 | Daily backups plus point-in-time recovery, kept in a separate location within KSA. A restore drill every month. |
| NFR-020 | **All visibility rules are enforced on the server.** The client never receives data the viewer is not allowed to see. |
| NFR-021 | PDPL compliance: lawful basis and consent records, purpose limitation, data-subject rights, breach notification to SDAIA within 72 hours where the regulation requires it, registration on the National Data Governance Platform. Core data and backups hosted in KSA as a project decision; any external processing reviewed (D-041). |
| NFR-022 | Encryption in transit (TLS 1.2+) and at rest. Field-level encryption for private notes, help requests, donor visibility choices and health-related content. Uploaded GEDCOM files are encrypted and deleted 30 days after commit or rollback (FR-093). |
| NFR-023 | Audit log for privacy-relevant actions: viewing a case, approvals, confirmations, links and reverts, blocks, role changes, super-admin actions, edits. |
| NFR-024 | **No personal data reaches AI services.** Operations agents see metrics and scrubbed logs only; scrubbing is tested (D-056). Development and tests use synthetic or pseudonymised data (D-057). |
| NFR-025 | Operations run without AI for the basics: monitoring, restarts and backups keep working if every AI service is down (D-056). |
| NFR-026 | Low running cost is a design goal: one economical in-KSA server at the start, no paid services without a recorded decision (D-041, D-051). |
| NFR-030 | Every visible control works or is removed (P-2). Copy must not promise missing capabilities. |
| NFR-031 | Sample or illustrative data is labelled as such wherever it could be taken as real (D-033). |

## 7. Compliance and content rules

| ID | Rule |
|---|---|
| CR-001 | Family fund: a private family fund (D-100); any registered name, no licence number (owner 2026-11-24); zakat in a separate account; audited annual report (D-023). |
| CR-002 | No money handled by the app. Transfers go directly to the fund's bank account (avoids payment-service licensing). |
| CR-003 | PDPL: tribal origin, health and location may be sensitive data. Core data stays in KSA (D-041). A DPO may be required if sensitive-data processing is a core activity; confirm with legal review. |
| CR-004 | SMS is not used in MVP v3 (D-080). If added later: a sender ID registered through a licensed KSA provider; service sender IDs are not used for promotion. |
| CR-005 | Religious rulings are shown as guidance. The mahram definition is approved by the owner (D-060, D-078); zakat wording is reviewed before Ihsan is enabled. |
| CR-006 | Lineage and tribe content shows sources and narrations. No defamation (ta'n) or boasting (tafakhur). Not an official genealogical document. |
| CR-007 | Publishing news about a person requires their (or their guardian's) permission. Death and illness need family confirmation. |

## 8. Out of scope (now)

General in-app chat and communities, an AI assistant, jobs and mentorship directories, family businesses, a family archive, legacy messages, OCR import of printed trees, bank API integration, WhatsApp OTP (designed in, not enabled), native store apps (Capacitor later), English, GEDCOM export, and every row marked **Deferred** above (MVP v3, D-076). See `DECISIONS.md` for the reasons.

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
| الأقارب المقرّبون | Close relatives: up to the 4th degree, plus the in-law and milk rules of D-047. Used for: the «أقاربي المقرّبون» audience option, who may confirm sensitive edits and claims for an unregistered person (FR-014, FR-026), and which unjoined relatives growth guidance suggests first (FR-009) |

## 10. MVP scope v2.1 (history; superseded by D-069)

*Kept for traceability. The current scope is §11 and `MVP-V3-SCOPE.md`; the Phase column above already follows it.*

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

## 11. MVP scope v3.0 (D-069 to D-081)

The binding scope matrix, the six conflict resolutions and the delivery gates are in [MVP-V3-SCOPE.md](MVP-V3-SCOPE.md). This table maps it to requirement IDs.

| Area | In the MVP | Requirements | Deferred |
|---|---|---|---|
| Onboarding and identity | Welcome, personal invitation with the father's name, public invitation with family questions, «هذا أنا» claim, sign-in with Google or email and password with recovery (Apple deferred), profile completion with skip, separate name fields | FR-001, 002, 004, 006–008, 029 | Passkeys, paid SMS, elder delegation (FR-005), invitation dashboard |
| Growth | Guidance, private completion, suggested unjoined relatives, invite from any node, bulk invitations | FR-009, 094 | Shared-tree discovery |
| Tree and kinship | Global person graph, typed relations (paternal, maternal, marriage, milk) with status, named path, focus view on phones and drawn tree on larger screens, list and search, add a relative, confirmations, open editing with safeguards, legacy import and **GEDCOM import** | FR-010–014, 016, 019, 026–028, 093 | Full tree merges (FR-015; restricted links follow D-169), distant titles (FR-017), GEDCOM export |
| Family and tribe | Family, fakhdh and tribe pages, tribe tree, confirmed lineage card, moderation | FR-020, 021, 024, 025 | User-facing edit history (FR-022), narration management (FR-023) |
| News and occasions | Text feed, news with consent, audience with reach, comments and reactions, WhatsApp share, occasion as a dated post | FR-030–034, 097 | Images, RSVP, calendar (FR-050), digests |
| Notifications | Inbox, Web Push, category preferences, lock-screen safety | FR-035, 036, 074, 100 | Quiet-hours screen, weekly reminder |
| Relatives | Relative's page with call, WhatsApp and private notes; elders list; deceased page with written virtues | FR-040, 051, 098 | Contact log, reminders, brief, reconnect, «من أصل اليوم؟», rota, weekly question, simple mode, travel (FR-041–044, 052–056) |
| Privacy | Profile audience (mahrams-and-women for women only), per-type audiences, silent block, data-rights process, unregistered and deceased rules, permission-filtered search | FR-070, 075–078, 099 | Mahram guidance screen (FR-072), «view as» preview, self-service export/delete |
| Ihsan and fund (gated) | Needs board, request or refer with consent, confidential messages, external transfers to the licensed fund, donor visibility, minimal treasurer console | FR-060–065 | Receipt upload, dual-approval screen, campaigns, reports, non-financial help |
| Administration | Platform admin console, role model, family content moderator, feedback, agent-assisted operations | FR-090–092, 095, 096 | More family role tiers, analytics dashboard |

Implementation order follows the delivery gates A–D (`SOLUTION-ARCHITECTURE.md` §9). Legal gates: the fund licence and legal review before any contribution; the legal review of unregistered persons before real data.
