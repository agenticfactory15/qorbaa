# SILA (صِلَة) --- Product, UX & UI Design Specification

**Document type:** AI-agent-ready UX/UI product brief\
**Version:** 1.0\
**Date:** 10 November 2026\
**Product name:** صِلَة \| SILA\
**Primary language:** Arabic (RTL)\
**Secondary working language:** English\
**Design approach:** Mobile-first, responsive, accessible, culturally
appropriate\
**Status:** Consolidated design brief. Items marked **\[CONFIRM\]**
require product-owner approval.

------------------------------------------------------------------------

## 0. Instructions to the UX Agent

You are the lead Product Designer and UX Architect for **SILA (صِلَة)**.
Your task is to produce a coherent, production-oriented UX/UI design
system and a comprehensive set of wireframes and high-fidelity screens
for the product described in this document.

### Required outputs

1.  Product information architecture and navigation model.
2.  User roles and permissions matrix.
3.  Core user journeys and task flows.
4.  Screen inventory with screen purpose, key components, states, and
    navigation.
5.  Low-fidelity wireframes for all priority flows.
6.  High-fidelity mobile UI for the approved core screens, using Arabic
    RTL content.
7.  Responsive behavior for tablet and desktop where appropriate.
8.  Reusable component library and design tokens.
9.  Empty, loading, error, success, permission-denied,
    privacy-restricted, and offline states.
10. Clickable prototype connecting the main journeys.
11. Design annotations explaining important business rules, privacy
    rules, and edge cases.
12. A list of unresolved product decisions; do not silently invent
    answers.

### Design principles

-   Design a real product, not a marketing-only concept.
-   Do not reduce SILA to a family-tree app. It is a kinship, social,
    and family mutual-support platform whose central purpose is **صلة
    الرحم والإحسان**.
-   The family tree, social network, opportunities engine, and
    mutual-support features must work together.
-   Do not omit social networking, messaging, family communities,
    events, family history, or the aid/empowerment features.
-   Use actual Arabic UI labels and realistic Arabic sample content. All
    screens must be RTL by default.
-   The app must support multiple families and tribes. Do not assume a
    single tribe or a single family.
-   Do not treat tribe/family membership as proof of a biological
    relationship.
-   Do not invent legal, religious, genealogy, or identity verification
    claims.
-   Do not expose sensitive beneficiary identity in public or
    donor-facing screens.
-   Do not gamify worship, assign spiritual scores, or rank users by
    religiosity or kinship performance.
-   Do not create a screen that implies the app monitors private calls,
    WhatsApp messages, or user behavior outside the app.
-   Distinguish clearly between a suggested action, an action initiated,
    and an action completed.
-   All sensitive events and personal details must be consent-based and
    privacy-controlled.
-   Use progressive disclosure for complex genealogy information; avoid
    overwhelming first-time users.

### Design deliverable quality

The result should be detailed enough that an engineering team can
implement it without having to infer major flows. Annotate interaction
behavior, validation, permissions, data dependencies, and edge cases.
Use a consistent design language across all modules.

------------------------------------------------------------------------

## 1. Product Vision

### 1.1 One-line definition

**SILA helps people discover their relatives, strengthen family
relationships, maintain kinship ties, support relatives with dignity,
and preserve family heritage.**

### 1.2 Product promise

**قرابة تعرفها، ورحم تصلها، وأجر ترجوه من الله**

### 1.3 Core purpose

SILA should help a user move through this progression:

1.  **Know:** Understand who their relatives are and how they are
    related.
2.  **Discover:** Find relatives and family branches they may not know
    well.
3.  **Connect:** Communicate, meet, and participate in family life.
4.  **Care:** Notice appropriate opportunities to check in, visit,
    congratulate, comfort, or help.
5.  **Support:** Enable discreet assistance, professional opportunities,
    and family empowerment.
6.  **Preserve:** Record family memories, stories, and heritage for
    future generations.

The product should not claim to measure the user's religious merit,
intention, or actual fulfillment of kinship duties.

### 1.4 Product positioning

SILA combines six connected pillars:

1.  **شجرة القرابة** --- Interactive kinship tree and relationship
    discovery.
2.  **فرص الصلة** --- Actionable opportunities to connect and care.
3.  **باب الإحسان** --- Dignified, privacy-preserving family assistance.
4.  **مجتمع العائلة** --- Social feed, messaging, groups, events, and
    family communities.
5.  **التمكين العائلي** --- Skills, jobs, mentorship, projects, and
    family commerce.
6.  **ذاكرة العائلة** --- Stories, photos, documents, oral history, and
    heritage.

These are not isolated mini-apps. They should share identity,
relationship context, privacy settings, and navigation.

------------------------------------------------------------------------

## 2. Target Users and Personas

Design for different ages, digital literacy levels, family structures,
and privacy expectations.

### Persona A --- The family-tree creator

-   Creates a family tree and enters known relatives.
-   Adds parents, spouses, children, siblings, and extended relatives.
-   Invites specific people to claim or confirm their own records.
-   Needs clear relationship paths and tools to correct errors.

### Persona B --- The everyday relative

-   Wants to know who relatives are and stay connected.
-   Uses the social feed, family events, messages, and reminders.
-   May not be interested in genealogy details.

### Persona C --- The family organizer

-   Organizes gatherings, visits, sports events, and collective
    initiatives.
-   Needs invitations, attendance responses, task assignment, and
    announcements.

### Persona D --- The discreet donor/supporter

-   Wants to help a relative without embarrassing them.
-   Needs trustworthy, verified, anonymous or pseudonymous case
    summaries.
-   Must not see beneficiary identity unless explicitly authorized and
    appropriate.

### Persona E --- The person requesting help

-   May need financial help, employment, training, advice, or practical
    support.
-   Needs dignity, confidentiality, informed consent, and the ability to
    decline help.
-   Must not be publicly labeled as needy or have assistance recorded on
    their public profile.

### Persona F --- The skilled relative / mentor

-   Offers career advice, training, referrals, professional services, or
    mentorship.
-   Needs a simple way to publish availability and respond to requests.

### Persona G --- The elder / family historian

-   Shares memories, oral history, photos, and family knowledge.
-   Needs accessible interfaces, large text options, voice recording,
    and assisted participation.

### Persona H --- Family/tribe knowledge editor

-   Maintains shared information about a tribe, family, branch, or
    lineage.
-   Needs contribution review, sources, corrections, version history,
    and dispute handling.

### Persona I --- Trusted charity / assistance administrator

-   Verifies needs and coordinates assistance.
-   Needs strict role-based access to beneficiary identity and
    verification documents.
-   Must not expose sensitive data to general family administrators or
    donors.

------------------------------------------------------------------------

## 3. Product Scope and Information Architecture

### 3.1 Proposed primary navigation

**\[CONFIRM\]** Proposed mobile bottom navigation:

1.  **الرئيسية** --- Personalized home and family feed.
2.  **الشجرة** --- Interactive tree and kinship search.
3.  **فرص الصلة** --- Opportunities and reminders.
4.  **الإحسان** --- Discreet assistance and empowerment.
5.  **حسابي** --- Profile, settings, saved items, and personal activity.

A persistent global search should be available from the header. Messages
and notifications should have clear, persistent entry points. Family
communities and memories can be accessed through the home/community area
and family pages.

Do not make all six pillars competing bottom-navigation items. Use a
clear hierarchy and contextual entry points.

### 3.2 Sitemap

-   Onboarding
    -   Welcome / product purpose
    -   Sign up / sign in
    -   Phone/email verification
    -   Profile basics
    -   Privacy preferences
    -   Create a family tree / join by invitation / explore
    -   Family and tribe selection (optional; not proof of lineage)
    -   Guided first action
-   Home
    -   Family feed
    -   Feed filters
    -   Post composer
    -   Post details, comments, reactions, save, share
    -   Family/community shortcuts
    -   Notifications
    -   Messages
-   Tree
    -   My trees
    -   Tree canvas
    -   Person card
    -   Person profile
    -   Add/edit person
    -   Add relationship
    -   Relationship path explorer
    -   Find a relative
    -   Link another tree
    -   Relationship verification requests
    -   Person invitation
    -   Tree privacy and permissions
    -   Data conflict / duplicate review
-   Family and tribe knowledge
    -   Tribe page
    -   Family page
    -   Branch/sub-clan page
    -   Shared information
    -   Sources and references
    -   Propose edit
    -   Review queue
    -   Version history
    -   Dispute / correction
-   Opportunities (فرص الصلة)
    -   All opportunities
    -   Categories and filters
    -   Opportunity detail
    -   Suggested action flow
    -   Personal reminders
    -   Personal activity record
    -   Family initiatives
    -   Create initiative
    -   Initiative detail / tasks / participants
-   Discreet assistance (باب الإحسان)
    -   Assistance home
    -   Anonymous need cases
    -   Case details (donor view)
    -   Contribute / pledge / coordinate support
    -   Refer a case privately
    -   Request assistance
    -   Beneficiary consent and preferences
    -   Trusted reviewer / case verification
    -   Disbursement coordination
    -   Empowerment opportunities
    -   Family support fund (subject to regulatory approval)
    -   Impact reporting (aggregated, privacy-safe)
-   Family community
    -   Feed
    -   Family groups
    -   Tribe/family/branch communities
    -   Direct messages
    -   Group messages
    -   Events and invitations
    -   Attendance and event coordination
    -   Family marketplace / family businesses
-   Empowerment
    -   Skills and expertise directory
    -   Mentorship
    -   Job opportunities / referrals
    -   Training
    -   Projects and services
    -   Request help
    -   Offer help
-   Family memory
    -   Family archive
    -   Photos and albums
    -   Audio stories
    -   Documents and family trees
    -   Oral history prompts
    -   Permissions and contributors
-   Profile and settings
    -   Personal profile
    -   Connected tree records
    -   Privacy controls
    -   Notification preferences
    -   Reminder schedules
    -   Block / mute / report
    -   Data access and deletion
    -   Accessibility
    -   Language
    -   Help and support
    -   Admin tools (role-dependent)

------------------------------------------------------------------------

## 4. Onboarding and Account Linking

### 4.1 First-run experience

Explain SILA in plain Arabic, emphasizing: - Discover your relatives. -
Stay connected. - Find opportunities to help. - Preserve family stories.

Avoid implying that a user must disclose their full family tree to use
the app.

### 4.2 Entry paths

Provide three clear paths: 1. **إنشاء شجرتي** --- Create a
personal/family tree. 2. **الانضمام بدعوة** --- Join through an
invitation to a specific person record. 3. **استكشاف صِلَة** --- Explore
public/shared family information without claiming membership.

### 4.3 Account versus person record

Keep these concepts separate: - A **user account** is a login
identity. - A **person record** is an individual node in a family
tree. - A person record may exist without an account. - A user may
request to link their account to a specific person record. - A user
account must not automatically merge with a person record based only on
a name match.

### 4.4 Invitation flow

A person inviting a relative must select the exact person node from the
visible tree. The invitation is personalized and tied to that record.

Flow: 1. Open the tree. 2. Select the exact person node. 3. Choose
**دعوة هذا الشخص**. 4. Review the selected name and relationship path.
5. Choose invitation channel (share link / WhatsApp / copy link; actual
integrations depend on implementation). 6. Invitee opens a personalized
invitation showing who invited them and which record they are being
invited to claim or confirm. 7. Invitee verifies account ownership using
an appropriate verification method. 8. Invitee reviews the person record
and requests to link, correct, or reject the association. 9. Tree
owner/admin receives a request and approves or resolves it according to
permissions. 10. Record the decision and audit trail.

Important: - A link alone does not prove identity. - Do not allow a user
to take over another person's record without verification and
appropriate approval. - Provide a dispute and correction route. - A user
may decline an invitation. - Avoid exposing private details in the
invitation preview.

------------------------------------------------------------------------

## 5. Kinship Tree and Relationship Engine

This is a foundational differentiator and must be designed as a real,
explorable tree, not merely a list or a relationship dropdown.

### 5.1 Core requirements

-   Each user can create their own tree.
-   Trees can be linked to other trees.
-   Support relatives from all relevant directions:
    -   Father's side.
    -   Mother's side.
    -   Spouse's side.
    -   In-laws and affinity relationships.
    -   Multiple paths to the same person.
-   Support people with and without user accounts.
-   Support uncertain, disputed, and unverified relationships.
-   Show the path used to derive a relationship.
-   Allow the user to inspect the actual names along the path.
-   Do not show only a label such as "ابن عم" without the path.
-   A family/tribe selection is not proof of a direct relationship.
-   Do not force a single lineage where sources or family accounts
    differ.

### 5.2 Tree visualization

Design: - Expand/collapse branches. - Pan and zoom. - Search within the
tree. - Focus on a selected person. - Navigate to parents, siblings,
children, spouses, and connected branches. - Switch between compact and
detailed views. - Provide an accessible list alternative for screen
readers and small screens. - Show relationship type visually
(biological, marital/affinity, adoptive/guardian if supported and
carefully labeled, unknown/claimed). - Distinguish confirmed from
unverified or disputed links. - Avoid visual clutter when a person has
many descendants or multiple marriages.

### 5.3 Add a person

Minimum fields should be configurable and privacy-aware: - Full name. -
Optional alternative name. - Gender (only if needed for relationship
logic and user chooses to provide it). - Parent links. - Spouse link(s),
where appropriate. - Approximate birth/death information (optional). -
Notes (private or shared based on permissions). - Data source /
contributor. - Verification state. - Visibility setting.

Do not require sensitive details such as national ID, exact birth date,
phone number, or address to create a basic tree node.

### 5.4 Relationship path explorer

Example data: - Grandfather: عبدالله - His sons: سعد and خالد - سعد's
son: محمد - خالد's son: أحمد

The app should derive that محمد and أحمد are paternal cousins and show
the complete path through عبدالله. The UI should display: - "أحمد ابن
عمك" - "مسار القرابة: أنت/محمد ← سعد ← عبدالله ← خالد ← أحمد" (adapt
direction and labels to the viewing user) - A visual highlighted path on
the tree. - Relationship type and confidence/verification status. -
Other possible paths if the same people are related in more than one
way.

### 5.5 Relationship claim and verification

When a user claims a relationship to someone: 1. Select the relevant
person in the tree. 2. Select the relationship path by navigating and
choosing the exact intermediate people. 3. Submit the claim with
optional explanation/source. 4. Notify authorized tree owner(s) or
relevant account holder(s). 5. Allow confirm, reject, request
clarification, or report conflict. 6. Preserve history and show status.

Do not allow a free-text "I am his cousin" claim to become a verified
relationship by itself.

### 5.6 Tree linking

Design a guided flow to connect two trees: - Select a person in Tree
A. - Select the matching person in Tree B. - Compare known
parents/relationships. - Show conflicts and missing data. - Ask
authorized parties to confirm. - Link without destructive merge. - Keep
source attribution and history. - Provide unlink/dispute process.

### 5.7 Data integrity

-   No automatic merges based only on similar names.
-   Use duplicate suggestions for human review.
-   Keep relationship sources and contributors.
-   Keep a version history.
-   Support conflicting family narratives.
-   Never label uncertain genealogy as official or legally verified.
-   Make clear that SILA is a family knowledge and relationship tool,
    not an official civil registry.

------------------------------------------------------------------------

## 6. Shared Tribe, Family, and Branch Knowledge

### 6.1 Knowledge hierarchy

Support: - Tribe - Family - Sub-family / branch / clan - Further
branches where applicable

The hierarchy may be different in different communities. Avoid
hardcoding one universal lineage structure.

### 6.2 Shared knowledge pages

Each page can include: - Name and alternate spellings. - Overview and
history. - Branches / families under the entity. - Locations
historically associated (optional and carefully sourced). - Important
figures (only with appropriate public/private treatment). - Documents,
references, and oral histories. - Community contributions. - Related
family trees.

The creator may propose that a family belongs to a tribe, but this must
be treated as a community knowledge claim requiring review/confirmation,
not as an automatic fact.

### 6.3 Governance

-   Contributors can suggest edits.
-   Editors/reviewers can approve, reject, or request sources.
-   Show sources and contributor attribution.
-   Version history and rollback.
-   Dispute and correction process.
-   Do not allow harassment or lineage superiority claims.
-   Apply moderation rules against defamation, tribal insults, hate, and
    privacy violations.

------------------------------------------------------------------------

## 7. Social Network and Family Community

Social networking is a core product pillar, not a later optional add-on.

### 7.1 Feed

Support: - Text posts. - Photos. - Videos. - Links. - Event
announcements. - Family memories. - Optional opportunity/initiative
posts.

Interactions: - Like/reaction. - Comment and reply. - Share/repost
subject to privacy. - Save/bookmark. - Report. - Hide/mute. -
Follow/unfollow.

### 7.2 Feed filters

Provide contextual filters such as: - الكل - أقاربي - عائلتي - جهة
الأب - جهة الأم - أقارب الزوج/الزوجة (if relevant) - القبيلة / الفرع
(where user has access) - أتابعهم

The app must not imply that all members of a tribe or family are direct
relatives. Explain the scope of each filter.

### 7.3 Post audience and privacy

Audience options should be understandable: - Public (only if the product
supports public profiles/posts). - Followers. - My relatives (with
relationship scope). - Selected family/branch. - Selected people. - Only
me.

The author must see a clear audience label before publishing. Do not
expose a person's private tree details through a shared post unless
authorized.

### 7.4 Messaging

Design: - One-to-one messages. - Group messages. - Message requests and
spam controls. - Block and report. - Privacy controls for who can
message. - Optional share-to-WhatsApp or phone actions where user
chooses. - Clear separation between internal SILA messaging and external
messaging.

Do not claim that SILA can read or detect WhatsApp messages or phone
calls.

### 7.5 Communities

-   Tribe/family/branch spaces.
-   Community posts and announcements.
-   Membership request and approval.
-   Moderators and admins.
-   Community rules.
-   Events and initiatives.

### 7.6 Events

-   Create event.
-   Date/time/location or online link.
-   Invite selected relatives/branches.
-   RSVP: going / maybe / not going.
-   Optional guest count.
-   Reminders.
-   Organizer updates.
-   Accessibility and privacy settings.
-   Event photos after the event, with appropriate consent.

------------------------------------------------------------------------

## 8. Opportunities Engine --- فرص الصلة

### 8.1 Purpose

A recommendation engine that turns appropriate family context into a
practical, optional action. It should not merely show information; it
should help the user act.

Suggested section title: **فرص الصلة --- لا تفوّت فرصة للإحسان إلى
أقاربك**

### 8.2 Opportunity categories

#### A. Life events and occasions

-   Marriage: congratulate, attend, send a gift, offer help.
-   Graduation/success: congratulate, offer career guidance, connect to
    a job opportunity.
-   New baby: congratulate, visit, send a gift.
-   Illness/surgery: call, visit, coordinate a visit, offer practical
    support.
-   Death: offer condolences, attend, check on the family later.
-   New home: congratulate, visit.
-   New job/promotion: congratulate and offer support.
-   Return from travel: welcome and arrange a visit.
-   Recovery: congratulate and check in.
-   Hajj/Umrah: congratulate and welcome back.
-   New business: congratulate, visit, buy, or share with permission.

#### B. Regular check-ins

-   Parents.
-   Grandparents.
-   Uncles/aunts.
-   Maternal relatives.
-   Relatives in other cities.
-   Newly discovered relatives.
-   Relatives the user explicitly chooses to remember.

Allow personal frequency settings: daily, weekly, every two weeks,
monthly, custom, or none.

#### C. Visits and gatherings

-   Family gathering.
-   Branch gathering.
-   Visit an elder.
-   Visit a relative in the same city.
-   Arrange a meal.
-   Youth football/sports gathering.
-   Family trip or outdoor gathering.
-   Welcome a relative visiting the user's city.

#### D. Assistance and care

-   Discreet financial need.
-   Employment support.
-   Training or education.
-   Professional advice.
-   Housing/repair need.
-   Emergency support.
-   Support for an older person, coordinated respectfully.
-   Help for a person with a disability, only with their consent and
    preferences.

#### E. Reconciliation and reconnection

-   A relative the user wants to reconnect with.
-   A long period without a recorded check-in (phrase as "لم تسجل
    تواصلاً" rather than claiming the app knows no contact occurred).
-   Newly discovered relatives.
-   Families/branches that want to meet.
-   A relative who moved to another city.
-   A relationship where a mutually agreed mediator may help.

#### F. Career and empowerment

-   Job seeker.
-   Experienced relative offering mentorship.
-   Student needing guidance.
-   New business needing advice.
-   Relative with a skill who can teach others.
-   Training or internship opportunity.
-   Business partnership or referral.

#### G. Intergenerational connection

-   Introduce children to relatives.
-   Record a grandparent's stories.
-   Bring elders and younger relatives together.
-   Document family history.
-   Share old photos with consent.

#### H. Emotional and social support

-   Check in after bereavement.
-   Support someone during exams or stressful life events.
-   Welcome someone returning from treatment/travel.
-   Celebrate an achievement.
-   Offer companionship without labeling or diagnosing the person.

#### I. Collective family initiatives

-   Monthly gathering.
-   Elders' visit program.
-   Family job-support initiative.
-   Discreet mutual-support fund (subject to legal requirements).
-   Annual family event.
-   Family archive project.
-   Youth activities.
-   Ramadan iftar or seasonal gathering.

#### J. Seasonal opportunities

-   Ramadan.
-   Eid.
-   Summer holidays.
-   School year start.
-   Hajj season.
-   Winter.
-   Other culturally relevant occasions.

### 8.3 Opportunity card structure

Every card should include: 1. Opportunity title. 2. Why it is suggested.
3. Relative/person or group, only if visibility is permitted. 4.
Relationship path, if appropriate. 5. Timing/urgency. 6. Suggested
actions. 7. Privacy/context label where relevant. 8. Actions: **بادر**,
**تأجيل**, **إخفاء**, **إعداد تذكير**. 9. Optional private record of
action.

Examples: - "بارك لابن خالتك تخرّجه" - "هل ترغب في زيارة عمك هذا
الأسبوع؟" - "هناك لقاء عائلي يوم الجمعة" - "يمكنك مساعدة قريب يبحث عن
عمل" - "توجد حالة احتياج مستورة يمكن المساهمة فيها"

### 8.4 Recommendation logic and consent

Allowed data sources: - User's tree and relationship paths. - Events
explicitly shared with the user or relevant family. -
Opportunities/initiatives published with permission. - User-selected
reminder preferences. - Public/shared family knowledge that the user is
authorized to view.

Prohibited: - Monitoring calls, messages, WhatsApp, or external
activity. - Inferring illness, death, poverty, pregnancy, or other
sensitive events from private data. - Revealing hidden beneficiary
identities. - Repeatedly pressuring users with reminders. - Suggesting
contact where the person has blocked the user or opted out. - Treating
no recorded activity as proof of no real-world contact.

### 8.5 Priority and frequency

Suggested urgency classes: - Urgent: consented
emergency/illness/death-related opportunities. - High: marriage, birth,
graduation, major events. - Ongoing: user-selected recurring
check-ins. - Social: gatherings and visits. - Empowerment: jobs,
training, business. - Enrichment: family memories and intergenerational
activities.

Limit daily suggestions. Provide "why am I seeing this?" and preference
controls.

### 8.6 Private action log

A user may optionally record: - Planned. - Started. - Completed
(self-reported). - Snoozed. - Dismissed.

Do not present the log as proof of religious fulfillment or as a score.
Do not expose it to relatives unless the user explicitly chooses to
share.

------------------------------------------------------------------------

## 9. Discreet Assistance --- باب الإحسان

### 9.1 Core principle

**نُظهر الحاجة ونُخفي صاحبها، ونُيسّر الإحسان ونحفظ الكرامة.**

This module must be designed around beneficiary dignity, privacy,
informed consent, and secure handling of sensitive information.

### 9.2 Main capabilities

-   Request assistance privately.
-   Refer a possible case privately to a trusted reviewer.
-   Review and verify a case.
-   Publish a de-identified case summary.
-   Allow supporters to contribute or pledge support through an approved
    mechanism.
-   Coordinate non-cash assistance.
-   Offer employment, training, mentorship, supplies, and projects.
-   Report aggregate impact without identifying beneficiaries.
-   Allow beneficiary to decline or withdraw.

### 9.3 Anonymous need case --- donor view

Show only what is necessary: - Pseudonymous case ID (e.g., CASE-1048). -
General need category. - Short, dignity-preserving summary. - Amount or
type of support needed. - Verification status and what it means. -
Progress amount/status if permitted. - Available support methods. - No
name, photo, phone, exact address, precise workplace, or identifying
family details.

Avoid combinations of details that could indirectly identify the person
(small neighborhood, unusual job, exact number/ages of children, rare
circumstances).

### 9.4 Request assistance flow

1.  User selects **طلب مساعدة بسرية**.
2.  Choose type: urgent need, essential expense, education, employment,
    training, housing/repair, project, professional advice, other.
3.  Explain need in a private form.
4.  Choose whether identity can be shared with a designated trusted
    reviewer.
5.  Review privacy explanation and consent.
6.  Submit securely.
7.  Receive status updates.
8.  Communicate with reviewer through a protected channel.
9.  Accept, decline, or withdraw assistance.

Do not require public thanks, public photos, or disclosure of the
beneficiary's identity.

### 9.5 Private referral flow

A relative can privately flag a potential need to the trusted reviewer.
The app must not create a public case or contact the person in an
embarrassing way. The reviewer follows a respectful verification and
consent process.

### 9.6 Trusted reviewer / أمين الإحسان

A trusted reviewer role should: - Access beneficiary identity only when
authorized. - Verify need and supporting information. - Create the
de-identified donor-facing summary. - Set access and retention limits. -
Record review decisions. - Avoid conflicts of interest. - Use more than
one reviewer or separation of duties for sensitive/high-value cases
where appropriate.

### 9.7 Role-based access model

-   **Supporter:** de-identified case summary, amount/type of need,
    verification status, contribution status.
-   **Trusted reviewer:** beneficiary identity and relevant need
    information, according to authorization.
-   **Disbursement operator:** only the information needed to execute
    approved support.
-   **Beneficiary:** their own case, consent, status, and choices.
-   **Family administrator:** aggregate reports only; no identity by
    default.
-   **Platform administrator:** tightly controlled operational access,
    audited.

### 9.8 Data architecture annotations for UX

Design interfaces consistent with these conceptual data domains: - Needs
/ Cases. - Beneficiary Identity (separate from case summary). -
Verification. - Contributions / Pledges. - Disbursements. - Consent. -
Access Audit.

Security expectations to annotate: - RBAC (role-based access control). -
Field-level encryption for sensitive identity fields. - Data
minimization. - Audit logging. - Pseudonymous case IDs. - Separate
storage/access paths for identity and donor-facing case data. -
Retention and deletion policy. - No beneficiary identity in public feed
or tree profile.

### 9.9 Family support fund

A family fund or recurring contribution feature may be useful, but
**\[CONFIRM / LEGAL GATE\]** collecting, holding, pooling, or
distributing money in Saudi Arabia may require licensed entities and
regulatory review. Design an integration-ready experience but do not
imply SILA itself is authorized to collect donations. Support an
approved licensed partner or a non-cash coordination model.

### 9.10 Non-cash support and empowerment

Prioritize: - Supplier-paid equipment. - Training/course enrollment. -
Employment referrals. - Mentorship. - Educational support. -
Professional services. - Business enablement. - Home maintenance
coordination.

Do not assume all beneficiaries want the same form of help. Let them
choose or decline.

### 9.11 Impact reporting

Show only privacy-safe aggregate impact, such as: - Cases supported. -
Training opportunities completed. - Equipment delivered. - Employment
connections made. - Initiatives completed.

Do not publish case-level stories or identifiable testimonials without
explicit, revocable consent.

------------------------------------------------------------------------

## 10. Family Empowerment --- التمكين العائلي

### 10.1 Family skills and expertise directory

Members may voluntarily list: - Profession / field. - Skills. -
Mentorship availability. - Training they can offer. - Services. - Career
advice. - Time availability. - Preferred contact method.

Privacy controls must let members choose who can view their information.

### 10.2 Jobs and referrals

-   Job seeker can create a private or selectively shared profile.
-   A relative can offer a role or referral.
-   CV sharing requires explicit consent.
-   Employers/referrers see only approved information.
-   Track application/referral status privately.
-   Do not expose job-seeker status to the general family feed by
    default.

### 10.3 Mentorship and education

-   Request a mentor.
-   Offer mentoring.
-   Match by field/experience/preferences.
-   Schedule a session.
-   Provide optional feedback.
-   Protect minors with appropriate guardian and safety controls.

### 10.4 Family businesses --- من خير أهلنا

A directory/marketplace for family-owned projects and services: -
Business profile. - Products/services. - Location or delivery area
(optional). - Contact / order path. - Ratings/reviews with moderation. -
Share with relatives. - Promotions with frequency limits.

Do not make the social feed an uncontrolled advertising channel.
Business owners control what is public.

------------------------------------------------------------------------

## 11. Family Memory --- ذاكرة العائلة

### 11.1 Archive

-   Family albums.
-   Photos and videos.
-   Audio stories.
-   Documents and scanned family trees.
-   Oral histories.
-   Important events and timelines.
-   Historical locations and migration stories.
-   Family crafts and professions.

### 11.2 Oral history / "اسأل جدك"

Provide guided prompts such as: - كيف كانت حياتكم في الماضي؟ - ما الذكرى
التي لا تنساها؟ - من الشخص الذي تعلمت منه أكثر؟ - ما قصة انتقال
العائلة؟ - ما النصيحة التي تريد أن تبقى للأحفاد؟

Support audio recording, transcription (if available), editing,
contributor attribution, and consent.

### 11.3 Privacy and rights

-   The uploader selects audience and permissions.
-   People shown in photos should have appropriate consent/controls.
-   Sensitive documents are private by default.
-   Provide takedown/report and correction flows.
-   Clearly distinguish oral family accounts from verified documentary
    sources.

### 11.4 Legacy messages

Optional messages, voice recordings, or advice from elders. Do not
design this as an automatic posthumous publishing mechanism. Any future
release rules require explicit setup and legal/ethical review.

------------------------------------------------------------------------

## 12. Family Care and Special Experiences

### 12.1 برّ كبارنا

A dedicated experience to coordinate voluntary care: - Family elder list
(only with consent and visibility controls). - Visit/phone check-in
rota. - Practical help tasks. - Appointment accompaniment coordination
(without exposing health data broadly). - Family story recording. -
Grandchildren introduction. - Reminders and task assignment.

Avoid shaming, surveillance, or public scoring of family members.

### 12.2 رعاية الأثر --- care for families after bereavement

-   Private, consent-based reminders to check on the bereaved family.
-   Visit coordination.
-   Educational/professional support for children if requested.
-   Connection to relatives of the deceased.
-   Memory archive with consent.
-   Discreet support case where appropriate.

Do not infer death or publish bereavement information without authorized
confirmation.

### 12.3 خطوة نحو الصلح

-   Optional reconnection guidance.
-   Respectful message templates.
-   Consent-based mediator invitation.
-   Gradual contact options.
-   Clear block / no-contact / safety boundaries.

Never pressure a user to contact someone who may have harmed them.
Safety and autonomy override reconciliation goals.

### 12.4 صِلَة في سفرك

When a user voluntarily indicates a destination or trip: - Show
relatives in that city only where location visibility is enabled. -
Offer to arrange a visit or gathering. - Invite selected relatives. - Do
not expose precise live location. - No background location tracking
required.

------------------------------------------------------------------------

## 13. AI Assistant --- مساعد صِلَة

### 13.1 Role

An assistant that helps users understand relationships and plan
appropriate family actions, not an autonomous agent that contacts people
without consent.

### 13.2 Example prompts

-   من أقاربي من جهة أمي؟
-   ما صلة القرابة بيني وبين فلان؟ اعرض المسار.
-   من أقاربي الذين أتاحوا ظهور مدينتهم؟
-   اقترح لقاءً يجمع أقاربي من فرع والدي.
-   كيف أساعد قريباً يبحث عن عمل؟
-   اكتب رسالة تهنئة لابن خالتي بتخرجه.
-   ساعدني في تنظيم زيارة لأعمامي.
-   لخّص لي تاريخ هذه العائلة من المعلومات الموثقة المتاحة.

### 13.3 Guardrails

-   Only use data the user is authorized to access.
-   Show the relationship path and uncertainty.
-   Cite internal family sources where possible.
-   Do not fabricate lineage or relationships.
-   Do not infer sensitive circumstances.
-   Ask before sending messages, creating events, or changing records.
-   Clearly distinguish AI-generated suggestions from verified family
    data.

------------------------------------------------------------------------

## 14. Notifications, Reminders, and Personal Activity

### 14.1 Notification categories

-   Tree invitations and relationship requests.
-   Family posts and comments.
-   Messages.
-   Events and RSVP updates.
-   Opportunities.
-   User-selected reminders.
-   Assistance case updates (restricted).
-   Family initiative updates.

### 14.2 Controls

-   Per-category on/off.
-   Quiet hours.
-   Frequency.
-   Digest mode.
-   Snooze.
-   Do not expose sensitive notification content on lock screens by
    default.
-   Avoid repeated or guilt-inducing language.

### 14.3 Personal activity record

Optional private record of actions: - Planned. - Started. - Completed
(self-reported). - Snoozed. - Dismissed.

Never create a public "صلة الرحم score", spiritual score, leaderboard,
or ranking.

------------------------------------------------------------------------

## 15. Privacy, Safety, Trust, and Moderation

Privacy and dignity are product foundations, not settings added at the
end.

### 15.1 Privacy by design

-   Private by default for sensitive person data.
-   Granular audience controls.
-   Separate user account from person record.
-   Separate beneficiary identity from donor-facing case data.
-   Minimal required data.
-   Explain why each permission is needed.
-   Clear consent and withdrawal.
-   No exposure of precise location by default.
-   No unauthorized tree scraping or bulk export.
-   Provide data correction and deletion routes, subject to legitimate
    retention requirements.

### 15.2 Relationship privacy

A tree creator must not automatically gain unlimited rights to publish
sensitive information about living people. Design visibility controls
and consent/claim flows.

### 15.3 Safety controls

-   Block.
-   Mute.
-   Restrict messages.
-   Report content/user.
-   Report false relationship claim.
-   Report impersonation.
-   Report privacy violation.
-   Moderator review.
-   Appeals where appropriate.

### 15.4 Moderation

Address: - Harassment and family disputes. - Tribal insults and
superiority claims. - Defamation. - Doxxing and exposure of personal
information. - False genealogy claims. - Scams and fraudulent aid
requests. - Exploitative fundraising. - Unauthorized images/documents.

### 15.5 Religious sensitivity

The app may be inspired by Islamic values of kinship and benevolence,
but: - Do not quantify reward. - Do not rank piety. - Do not label users
as قطع رحم. - Do not imply that app activity is a complete measure of
real-world relationships. - Religious guidance or fatwas should be
reviewed by qualified specialists. - Respect safety boundaries and the
rights of people who choose not to engage.

------------------------------------------------------------------------

## 16. Design System and Visual Direction

### 16.1 Brand feeling

SILA should feel: - Warm. - Trustworthy. - Respectful. - Human. -
Calm. - Modern. - Family-oriented without feeling old-fashioned. -
Culturally relevant to Arabic-speaking users.

Avoid: - Excessive decorative Islamic motifs. - A childish or gamified
appearance. - Dense genealogy diagrams as the default home screen. -
Financial charity aesthetics that expose beneficiaries. - Competitive
dashboards and leaderboards.

### 16.2 Visual design proposal

**\[CONFIRM\]** Proposed starting direction: - Warm neutral
backgrounds. - Deep teal/green as a trust and connection accent. - Muted
gold/sand as a heritage accent. - High-contrast text. - Rounded but
restrained cards. - Clear iconography. - Generous spacing. -
Arabic-first typography with excellent legibility. - Use a modern Arabic
typeface such as IBM Plex Sans Arabic, Noto Sans Arabic, or a comparable
licensed font.

The agent may propose a refined palette, but must preserve contrast and
accessibility.

### 16.3 RTL and localization

-   Arabic RTL as the default.
-   Correct Arabic punctuation and numeral behavior.
-   Mirror directional navigation icons where appropriate.
-   Do not mirror universal icons such as play or media symbols without
    reason.
-   Support English LTR as a future/localization-ready option.
-   Dates should support Hijri and Gregorian display where useful;
    **\[CONFIRM\]** default calendar preference.
-   Use Saudi-appropriate language, but avoid overly local slang in core
    UI.

### 16.4 Accessibility

-   Dynamic text sizing.
-   Screen-reader labels.
-   High contrast.
-   Large touch targets.
-   Keyboard navigation for web.
-   Tree list alternative.
-   Do not rely on color alone for verification states.
-   Simple mode for elders where practical.

------------------------------------------------------------------------

## 17. Core User Journeys to Prototype

The UX agent must produce end-to-end clickable flows for at least the
following scenarios.

### Journey 1 --- New user creates a tree

1.  Welcome.
2.  Sign up.
3.  Privacy introduction.
4.  Create tree.
5.  Add self.
6.  Add parents.
7.  Add grandparents or skip.
8.  Add spouse/children if relevant.
9.  View tree.
10. Invite a specific relative.
11. See suggested next steps.

Success: user has a usable initial tree without being forced to provide
excessive data.

### Journey 2 --- Invite a specific relative from the tree

1.  Open tree.
2.  Select a person node.
3.  View relationship path.
4.  Select invite.
5.  Choose share channel.
6.  Invitee opens personalized link.
7.  Verify account.
8.  Review person record.
9.  Request link / correction / decline.
10. Owner approves or resolves.

Success: exact record is targeted; no generic unbound invitation.

### Journey 3 --- Discover how two people are related

1.  Search for a person.
2.  Open person result.
3.  Select "كيف يرتبط بي؟"
4.  Show all known relationship paths.
5.  Highlight selected path on tree.
6.  Explain uncertainty or disputed links.
7.  Offer appropriate contact action if permitted.

Success: full path is visible, not just a label.

### Journey 4 --- Use family social feed

1.  Open home.
2.  Select feed filter (relatives / father's side / mother's side /
    family).
3.  Open a post.
4.  React/comment/save.
5.  Create a post.
6.  Select audience.
7.  Preview audience and publish.
8.  Manage comment/report/privacy.

Success: user understands who can see each post.

### Journey 5 --- Respond to a graduation opportunity

1.  Open فرص الصلة.
2.  See "بارك لابن خالتك تخرّجه".
3.  Inspect relationship path.
4.  Choose congratulate / offer career support / arrange visit.
5.  Draft/edit message.
6.  Send only after confirmation or open chosen external channel.
7.  Optionally record action privately.
8.  Set follow-up reminder.

Success: clear difference between suggested, initiated, and
self-reported completed actions.

### Journey 6 --- Coordinate elder care

1.  Open برّ كبارنا.
2.  Select elder.
3.  View permitted preferences and schedule.
4.  Choose visit/call/practical help.
5.  Select available family members.
6.  Assign voluntary task.
7.  Confirm schedule.
8.  Send reminders.
9.  Record completion optionally.

Success: coordination without surveillance or guilt.

### Journey 7 --- Request discreet assistance

1.  Open باب الإحسان.
2.  Choose request assistance privately.
3.  Select need category.
4.  Enter minimum necessary details.
5.  Select identity-sharing permissions.
6.  Review consent.
7.  Submit.
8.  See private status.
9.  Communicate with trusted reviewer.
10. Accept/decline support.

Success: beneficiary identity never appears in public feed or donor
screens.

### Journey 8 --- Support an anonymous case

1.  Open anonymous cases.
2.  Filter by need category.
3.  Open de-identified case.
4.  Review verification explanation.
5.  Choose permitted support method.
6.  Confirm contribution/pledge via approved channel.
7.  Receive privacy-safe status.
8.  View aggregate impact.

Success: donor can help without discovering identity.

### Journey 9 --- Refer a possible need privately

1.  Open private referral.
2.  Select or identify relative through permitted flow.
3.  Describe concern minimally.
4.  Submit to trusted reviewer only.
5.  See confirmation and privacy explanation.
6.  Reviewer handles respectful consent/verification.

Success: no public case or unsolicited embarrassing contact.

### Journey 10 --- Offer a job or mentorship

1.  Open التمكين العائلي.
2.  Browse a private job-seeker request or skills directory.
3.  View consented profile details.
4.  Offer referral/mentorship/training.
5.  Exchange contact details only with permission.
6.  Track privately.

Success: practical empowerment without public exposure of job-seeker
status.

### Journey 11 --- Organize a family gathering

1.  Open family community.
2.  Create event.
3.  Select audience/branch/people.
4.  Set date, location, description.
5.  Invite.
6.  Track RSVPs.
7.  Assign optional tasks.
8.  Send updates.
9.  Share approved memories after event.

Success: event coordination is easy and privacy-aware.

### Journey 12 --- Preserve a grandparent's story

1.  Open ذاكرة العائلة.
2.  Choose "اسأل جدك".
3.  Select a prompt.
4.  Record audio.
5.  Add title/context.
6.  Select audience and permissions.
7.  Submit for archive.
8.  Optionally transcribe/edit.
9.  Link story to family timeline with consent.

Success: elders can contribute simply and retain control over sharing.

### Journey 13 --- Travel and reconnect

1.  User voluntarily selects a destination city.
2.  App shows relatives who opted to share city-level presence.
3.  User selects a relative or group.
4.  View relationship path.
5.  Propose visit or gathering.
6.  Invite and coordinate.

Success: no live tracking or disclosure of exact addresses.

### Journey 14 --- Reconnect after estrangement

1.  User opens خطوة نحو الصلح.
2.  Selects relative only if appropriate.
3.  Chooses a low-pressure action.
4.  Reviews suggested message.
5.  Optionally requests a mutually acceptable mediator.
6.  Sends only after confirmation.
7.  Respects decline/no-contact/block.

Success: no coercion and no assumption that reconciliation is always
safe.

------------------------------------------------------------------------

## 18. Screen Inventory and Required Screen Details

For every screen, specify: - Screen name and ID. - User role. - Entry
point. - Primary goal. - Main components. - Primary and secondary
actions. - Data needed. - Permissions. - Validation. -
Loading/empty/error states. - Success feedback. - Next destinations. -
Accessibility notes.

### P0 --- Must design in first complete prototype

1.  Welcome / onboarding.
2.  Sign in / verification.
3.  Create tree.
4.  Tree canvas.
5.  Person details card.
6.  Add/edit person.
7.  Relationship path explorer.
8.  Invite a selected person.
9.  Invitation claim/verification.
10. Home feed.
11. Feed filter.
12. Post composer and audience selector.
13. Post details/comments.
14. Opportunities list and filters.
15. Opportunity details/action.
16. Personal reminder setup.
17. Discreet assistance landing page.
18. Anonymous case detail (donor).
19. Private assistance request (beneficiary).
20. Trusted reviewer case view.
21. Family event creation and RSVP.
22. Profile and privacy settings.
23. Notifications and messages.

### P1 --- Include in extended design set

24. Tribe/family/branch knowledge page.
25. Contribution review and version history.
26. Tree linking.
27. Relationship claim review.
28. Brّ كبارنا dashboard and rota.
29. Family initiative creation and detail.
30. Skills directory.
31. Job/mentorship offer.
32. Family business profile/directory.
33. Family archive and album.
34. Oral history recording.
35. Bereavement care flow.
36. Reconciliation guidance.
37. Travel-based relative discovery.
38. AI assistant.
39. Moderator/admin tools.
40. Accessibility/simple mode.

------------------------------------------------------------------------

## 19. Component Library Requirements

Build reusable components for: - Bottom navigation. - Global
header/search. - Person avatar and person card. - Relationship path
breadcrumb. - Tree node and branch connector. - Verification/status
chip. - Privacy/audience selector. - Feed post card. - Comment/reaction
bar. - Opportunity card. - Reminder selector. - Event card and RSVP
control. - Anonymous need card. - Verification explanation panel. -
Contribution/support action panel. - Initiative card and task row. -
Skill/mentor card. - Business card. - Memory/story card. - Audio
recorder. - Consent confirmation panel. - Empty state. - Error state. -
Loading skeleton. - Report/block action sheet. - Confirmation dialog. -
Toast/snackbar. - Filter chips and bottom sheets.

Use consistent states and avoid creating visually different controls for
the same action in different modules.

------------------------------------------------------------------------

## 20. Data Concepts the UX Must Respect

This is not a full technical schema, but the UI should reflect these
distinct concepts:

-   User Account
-   Person Record
-   Family Tree
-   Person Relationship
-   Relationship Claim
-   Relationship Source
-   Tribe / Family / Branch Knowledge Entity
-   Community Membership
-   Post / Comment / Reaction
-   Direct Message / Group
-   Event / RSVP
-   Opportunity
-   Personal Reminder
-   Personal Action Log
-   Assistance Case
-   Beneficiary Identity
-   Verification Record
-   Consent Record
-   Contribution / Pledge
-   Disbursement
-   Skill / Expertise
-   Job / Mentorship Offer
-   Family Business
-   Family Memory / Media / Document
-   Initiative / Task
-   Moderation Report
-   Audit Log

Important separation: - User account ≠ person record. - Tribe/family
membership ≠ verified direct kinship. - A relationship claim ≠ confirmed
relationship. - A suggested opportunity ≠ verified event. - A click on
"call" ≠ a completed call. - A donor-facing case ≠ beneficiary
identity. - A family memory ≠ verified historical fact. - A
user-selected reminder ≠ evidence of actual contact.

------------------------------------------------------------------------

## 21. Empty, Error, and Edge States

Design explicit states for: - User has no tree. - Tree has only the user
node. - No relatives found. - Relationship path is incomplete. -
Multiple relationship paths exist. - Relationship is disputed. -
Invitation expired. - Invitation declined. - Person record already
linked to another account. - Tree link conflict. - No posts in feed. -
No opportunities available. - Opportunity expired or withdrawn. - Event
cancelled. - User is not authorized to see a person/case. - Anonymous
case fully funded or closed. - Assistance request requires more
information. - Beneficiary withdraws consent. - Reviewer rejects or
needs clarification. - No mentor/job opportunities. - No memories yet. -
Upload/recording failed. - Network offline. - User is blocked or has
opted out of contact. - Content reported/under review.

Error copy should be respectful, non-accusatory, and actionable.

------------------------------------------------------------------------

## 22. Product Metrics --- Without Spiritual Scoring

Do not create a piety score, kinship score, leaderboard, or public
ranking.

Potential product health metrics: - Trees created and successfully
linked. - Relationship paths successfully resolved/confirmed. -
Invitations accepted and linked. - Family gatherings created and
attended (aggregate). - Opportunities opened and actions voluntarily
self-reported. - User-selected reminders configured. - Mentorship/job
connections initiated. - Assistance cases handled through approved
workflows. - Non-cash support delivered. - Family memory contributions
with consent. - Retention and user-reported usefulness.

All metrics must be privacy-safe and should not be used to shame
individuals.

------------------------------------------------------------------------

## 23. MVP vs Later Releases

The UX agent should design the overall product coherently, but clearly
label implementation phases.

### MVP --- Core foundation

-   Account and profile.
-   Create personal/family tree.
-   Add people and core relationships.
-   Visible interactive tree.
-   Relationship path explorer.
-   Specific-person invitations and account linking.
-   Basic tree linking and conflict handling.
-   Privacy and permissions.
-   Basic social feed and family filters (social is a core pillar; do
    not omit it from product architecture).
-   Basic opportunities and user-selected reminders.
-   Basic discreet assistance coordination, with money handled only
    through an approved licensed partner or compliant arrangement.
-   Basic family events and invitations.

### V1 --- Community and empowerment

-   Rich feed and interactions.
-   Direct/group messaging.
-   Family/tribe/branch communities.
-   Events and gathering coordination.
-   Brّ كبارنا.
-   Family initiatives.
-   Skills directory and mentorship.
-   Jobs/referrals.
-   Family businesses.
-   Family archive and stories.
-   Enhanced opportunities engine.
-   Trusted reviewer workflows and privacy-safe impact reporting.

### V2 --- Intelligence and advanced knowledge

-   AI kinship assistant.
-   Advanced family-tree image/PDF import with human review.
-   Advanced duplicate/conflict detection.
-   Source-aware genealogy knowledge.
-   Oral history transcription and indexing.
-   Advanced travel-based opportunities.
-   Advanced recommendations.
-   GEDCOM import/export if product and privacy requirements support it.
-   More sophisticated family/tribe governance.

Do not postpone privacy, consent, auditability, or data-integrity
foundations to later phases.

------------------------------------------------------------------------

## 24. Acceptance Criteria for the UX Deliverable

The deliverable is acceptable only if:

1.  The product clearly communicates the six pillars and their
    relationship.
2.  Arabic RTL is used consistently in all primary screens.
3.  The tree is visibly interactive and navigable.
4.  A relationship can be inspected through actual named intermediate
    people.
5.  A user can invite a specific selected person record.
6.  Account identity and person record are distinct in the UI.
7.  Unverified/disputed relationships are visibly distinguished.
8.  Feed filters explain whether they represent direct relatives, family
    membership, or broader community.
9.  Post audience is clear before publishing.
10. Opportunities have actionable next steps and optional personal
    reminders.
11. The UI does not claim to monitor calls or external messages.
12. Beneficiary identity is never shown in donor-facing anonymous case
    screens.
13. Assistance request and reviewer flows use explicit consent.
14. Family support fund screens are marked subject to legal/partner
    approval.
15. No religious score, piety leaderboard, or kinship performance
    ranking exists.
16. Elder care is collaborative and non-shaming.
17. Reconciliation flows respect safety, boundaries, and refusal.
18. Family memory content has audience/consent controls.
19. Empty, error, loading, and restricted states are designed.
20. The prototype connects the major journeys end-to-end.
21. All unresolved assumptions are listed for product-owner review.

------------------------------------------------------------------------

## 25. Open Decisions --- Product Owner Confirmation Required

Do not silently decide these. Use reasonable provisional assumptions in
the prototype and mark them clearly.

### A. Platform

-   **\[CONFIRM\]** Is the first release mobile app only (iOS/Android),
    or should the design include a responsive web app from day one?
-   Provisional assumption: mobile-first, with responsive web behavior
    for family administration and larger tree exploration.

### B. Language

-   **\[CONFIRM\]** Arabic-only at launch, or Arabic and English?
-   Provisional assumption: Arabic-first, RTL; structure ready for
    English LTR.

### C. Social feed scope

-   **\[CONFIRM\]** Should the social network be limited to
    verified/approved family and tribe communities, or should there also
    be a broader public discovery layer?
-   Provisional assumption: private-by-default, with public content only
    where explicitly enabled.

### D. Family/tribe governance

-   **\[CONFIRM\]** Who approves shared tribe/family information and
    lineage claims: creator, family elders, appointed editors, or a
    community moderation process?
-   Provisional assumption: contributor/editor roles, sources, review
    queue, and dispute handling.

### E. Relationship verification

-   **\[CONFIRM\]** What level of verification is expected at launch:
    family-admin approval, confirmation by connected relatives, document
    evidence, or a combination?
-   Provisional assumption: relationship status labels and multi-party
    confirmation; no official/legal verification claim.

### F. Assistance model

-   **\[CONFIRM\]** Should SILA initially coordinate non-cash assistance
    only, or integrate with a licensed charity/platform for monetary
    donations?
-   Provisional assumption: non-cash coordination first; monetary
    collection/disbursement only via an approved licensed partner after
    legal review.

### G. Messaging

-   **\[CONFIRM\]** Should SILA include in-app messaging at launch,
    external WhatsApp/phone shortcuts, or both?
-   Provisional assumption: design both pathways, with in-app messaging
    as the controlled channel and external channels as user-initiated
    options.

### H. Calendar

-   **\[CONFIRM\]** Should Hijri or Gregorian calendar be the default,
    or should users choose?
-   Provisional assumption: user-selectable, with both supported for
    relevant dates.

### I. Visual identity

-   **\[CONFIRM\]** Is there an existing logo, brand identity, or
    preferred color palette?
-   Provisional assumption: create a proposed visual direction using
    warm neutrals, deep teal/green, and muted heritage accents.

### J. First prototype depth

-   **\[CONFIRM\]** Do you want all modules represented as wireframes,
    with high-fidelity UI focused on the core journeys, or high-fidelity
    UI for every screen?
-   Provisional assumption: complete low-fidelity coverage,
    high-fidelity P0 flows, and representative P1 screens.

------------------------------------------------------------------------

## 26. Final Instruction to the UX Agent

Before designing, summarize the product in your own words and
present: 1. Proposed information architecture. 2. Navigation model. 3.
User roles. 4. Core journeys. 5. Unresolved assumptions.

Then proceed to wireframes and UI using the provisional assumptions
above. Do not remove or simplify a product pillar without explicit
approval. If you believe a feature is too complex for the MVP, preserve
its place in the overall architecture and recommend a phased
implementation.

**The defining test for every feature is:** Does this help a person know
their relatives, connect with them, care for them, help them, reconcile
where safe, or preserve their shared heritage?

If not, challenge whether it belongs in SILA.
