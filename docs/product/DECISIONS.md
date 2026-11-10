# Decision Log — قُربى (Qurba)

This file has the **highest authority** in the repository. When any other document, the prototype or code disagrees with a decision recorded here, this file wins. Change a decision only by adding a new entry that supersedes the old one (never edit history silently). Every entry names who decided and when.

Status values: **Active** · **Superseded by D-xxx** · **Proposed** (not yet confirmed by the product owner).

"Owner" means the product owner (the requester, building the new version of his father's family-tree app). "Review" means a decision the agent team made during quality review that the owner accepted by not objecting; these are marked so they can be challenged.

| ID | Date | Decision | Why | Source | Status |
|---|---|---|---|---|---|
| D-001 | 2026-11 | The product's purpose is to **spread صلة الرحم (maintaining kinship ties) for everyone**, not to document genealogy. | Owner's stated goal when submitting the original SILA spec. | Owner | Active |
| D-002 | 2026-11 | Success is measured by **calls, visits and help the user initiates**, never by time in app. | A kinship app that maximises screen time defeats its purpose. | Review, accepted | Active |
| D-003 | 2026-11 | The app is the **new version of the owner's father's existing family-tree app**, designed fresh (not constrained by the old UI), and must later import the existing tree data safely. | Owner wants to present it to his father as the next version. | Owner | Active |
| D-004 | 2026-11 | Product name: **«قُربى» (Qurba; repo `qorbaa`)**, replacing the working name SILA/صِلَة. Chosen after checking which candidate name was least used by existing apps. | Distinctive, Quranic resonance (ذوي القربى), not taken. | Owner asked for research; accepted | Active |
| D-005 | 2026-11 | **The circle (دائرتي)** covers relatives from every side: parents, siblings, paternal and maternal uncles/aunts, in-laws (أصهار), spouses' relatives, and milk kinship (رضاع). | Traditional tree apps follow one patrilineal line; real ties are wider. | Owner | Active |
| D-006 | 2026-11 | Visual style: **warm and calm**. | Matches the subject and the older audience. | Owner | Active |
| D-007 | 2026-11 | The start screen shows a **Quran verse (النساء: ١) and a hadith on صلة الرحم**, and the promise «سأكون لك خير معين في صلة رحمك». | Owner request. | Owner | Active |
| D-008 | 2026-11 | The home screen is a **Twitter-like timeline** with category tabs (all, news, events, ihsan, silah, general) and a **scope selector**: kinship degree N, the family, the tribe, or "mahrams and women only". | Owner request; news must not drown like WhatsApp groups. | Owner | Active |
| D-009 | 2026-11 | **Congratulations and condolences collect under the post**; the app explains why this beats a WhatsApp group. The app **works with WhatsApp, not against it**: sharing uses `wa.me` links with prefilled text; no WhatsApp Business API automation. | Families live in WhatsApp; competing with it fails. | Owner + Review | Active |
| D-010 | 2026-11 | When publishing, the user picks the **audience and sees how many people it will reach**. | Owner request; privacy and intent. | Owner | Active |
| D-011 | 2026-11 | "Who to connect with today" suggestions must be **general and creative**, not only phone calls (e.g. a youth football match, a girls' meetup, visiting a 4th-degree cousin in hospital). Private suggestions show **no likes/comments**. | Owner request; review found a private suggestion that looked like a public post. | Owner + Review | Active |
| D-012 | 2026-11 | The original **"Eid plan" is dropped** (impractical) and replaced by a **صلة calendar (روزنامة الصلة)** on the **Umm al-Qura** calendar with Hijri/Gregorian toggle and RSVP. | Owner judged the Eid plan impractical. Umm al-Qura: 1 Jumada II 1448 = Wed 11 Nov 2026. | Owner | Active |
| D-013 | 2026-11 | The **person page** shows an image, bio, latest posts, news about them, relationship memory and a reminder frequency (weekly / every two weeks / monthly / none) counted from the last logged contact. **Deceased relatives** get a وفاء page with «محاسن موتاكم» entries **attributed to their writer**. | Owner request. | Owner | Active |
| D-014 | 2026-11 | People are shown with **illustrative avatars, not real photos**, in the prototype. | Owner request. | Owner | Active |
| D-015 | 2026-11 | **Women's photos are not hidden or blurred.** Women's privacy instead means: **only her mahrams and women can see her account and contact her** (default), and she chooses how her name appears to non-mahrams (name / kunya / "daughter of"). | Owner correction to an earlier "hide photo" proposal. | Owner | Active |
| D-016 | 2026-11 | The **large tree** has generation indicators (▲ above, ▼ children), zoom buttons, show/hide females, a list view (for small screens and screen readers), search, and **add-a-relative from any node** with relation type including **رضاع**, followed by an invitation. | Owner request (big trees). | Owner | Active |
| D-017 | 2026-11 | The **family/tribe page** is a knowledge page governed **like Wikipedia**: every edit has a reason and a source, edits can be reverted, conflicts are resolved by choosing a value **with a mandatory reason, without deleting the other narration**. It shows lineage to the furthest ancestor and statistics (total, alive, deceased, male, female, registered, cities). | Owner request. | Owner | Active |
| D-018 | 2026-11 | Tribe context: **قبيلة بني خالد, فخذ آل جناح**; example sibling families السياري، الغفيص، العريفي. A **tribe tree** shows fukhudh and families. The app **never ranks tribes or families and never takes a side** on disputed lineage; it shows narrations side by side with sources. | Owner data; social risk of lineage disputes. | Owner + Review | Active |
| D-019 | 2026-11 | **Elders** list above a chosen age (70/80/90+) with their relation; a **voluntary visit rota without blame or counting**; a **weekly question** to grandparents answered by voice; a **simple mode** with large buttons. | Owner request + spec §12.1. | Owner | Active |
| D-020 | 2026-11 | **Travel**: find relatives in a city I visit (e.g. Homs) and an opt-in, time-limited (2 h) **"around me now"** at gatherings. Location is never stored. | Owner request. | Owner | Active |
| D-021 | 2026-11 | **Ihsan (الإحسان)** covers debt and hardship, bills (e.g. electricity), orphan sponsorship, services and empowerment. **Not tuition** (public education is free). | Owner correction. | Owner | Active |
| D-022 | 2026-11 | Money flows **only through a licensed family fund (صندوق الأسرة)**, never person-to-person through the app. The treasurer (أمين الصندوق) is notified of each contribution. Contributors choose name visibility (show to case owner / treasurer only / anonymous). The donor can message the case owner **anonymously**. | Owner correction: funds go via the family fund, not a third-party charity. | Owner | Active |
| D-023 | 2026-11 | Regulatory constraints on the fund (from the summarised NCNP family-fund rules; **verify against the official text before launch**): the fund may **not be named after a family or tribe** (use the triple name of a living person, e.g. «صندوق عبدالله بن محمد الدخيل العائلي»); **zakat is kept in a separate account**; an **audited annual report** is required. | Review research. | Review, accepted | Active — needs legal verification |
| D-024 | 2026-11 | **Request help / refer a relative** is confidential, consent-based, can be withdrawn (with a confirmation step), and nothing is published on the timeline. | Spec §9.4–9.5; restored in review. | Spec + Review | Active |
| D-025 | 2026-11 | **Notifications are few on purpose**, with quiet hours and hiding sensitive news (illness, condolence) on the lock screen. | Spec §14.2. | Spec | Active |
| D-026 | 2026-11 | **No gamification**: no points, streaks or rankings of who connects more. | Spec §14.3; avoids riya' and guilt. | Spec | Active |
| D-027 | 2026-11 | **No fake features, no false claims**: every visible control either works or is removed; copy never promises what does not exist (e.g. drag/pinch on the tree, audio playback). The app never claims to read calls or messages. | Owner instruction for all rounds. | Owner | Active |
| D-028 | 2026-11 | **AI is not a feature in itself**; it is used only where it solves a real problem better than a simple alternative. | Owner instruction (innovation round). | Owner | Active |
| D-029 | 2026-11 | Innovation round winners: **(1) «قبل أن تصله» visit/call brief** — built; **(2) shareable lineage card** — built; **(3) mahram calculator** — built as guidance only. Runners-up kept for later: kinship-title naming, two-witness relation verification. | Scored 19/18/17 of 20. | Owner asked; accepted | Active |
| D-030 | 2026-11 | The **lineage card** is generated from confirmed tree links only; a link with **two narrations is shown dotted and cannot be shared or copied** until resolved. Generations may not be skipped. | Avoid spreading unverified lineage. | Review | Active |
| D-031 | 2026-11 | The **mahram calculator** is labelled «للاسترشاد»; it must be **reviewed by a qualified Sharia scholar before production**; a woman's privacy is set from it **only with her consent**; **milk kinship counts only after she (or her mother) confirms it**; each row has «صحّح» which sends a note to the tree owner and changes nothing directly. | Religious ruling risk; privacy risk. | Review | Active |
| D-032 | 2026-11 | **Sensitive notes (health, finances) are never included in shared text** (e.g. the visit brief shared with a companion). | QA found the brief leaked a health note. | Review | Active |
| D-033 | 2026-11 | **All sample names, news, numbers and statistics are illustrative** and must be labelled so wherever they could be mistaken for real data (especially tribe/family statistics). | QA found unlabelled invented tribe statistics. | Review | Active |
| D-034 | 2026-11 | **Change-safety protocol** for every round of work (preserve the reference version, inventory first, partial edits, backups before irreversible changes, regression after each phase, explicit "could not test", final checklist). Codified in `AGENTS.md`. | Owner instruction. | Owner | Active |
| D-035 | 2026-11 | Prototype UX is **mobile-first, 390 px wide**, Arabic RTL, touch targets ≥ 24 px (44 px preferred), WCAG 2.1 AA. | Audience includes elders. | Review | Active |
| D-036 | 2026-11 | Data must be hosted **inside Saudi Arabia** unless a lawful PDPL transfer basis is documented; tribal origin, health and location are PDPL **sensitive data**. | PDPL. See `docs/architecture/SOLUTION-ARCHITECTURE.md`. | Review | Proposed |
| D-037 | 2026-11 | The production stack is a **TypeScript monorepo**: React Native (Expo) mobile app, Next.js web console, Node.js modular-monolith API, PostgreSQL. | See ADR-0001. | Review | Proposed |

## Superseded or deferred items from the original SILA specification

The original specification is kept for traceability at `assets/reference/SILA-original-spec-SUPERSEDED.md`. Where it disagrees with this log, this log wins.

| Original item | Outcome |
|---|---|
| Name SILA / صِلَة | Replaced by قُربى (D-004) |
| Eid plan | Dropped, replaced by روزنامة الصلة (D-012) |
| Option to hide or blur women's photos | Rejected (D-015) |
| AI assistant (مساعد صِلَة, §13) | Deferred; only where it solves a real problem (D-028) |
| In-app messaging and communities (§7.4–7.5) | Deferred; WhatsApp remains the chat channel (D-009). Only anonymous Ihsan messaging is in scope (D-022) |
| Empowerment directory, jobs, mentorship, family businesses (§10) | Deferred; "تمكين" exists as an Ihsan category only |
| Family memory archive and legacy messages (§11) | Partly covered by the weekly elder question and وفاء pages; archive deferred |
| Care after bereavement (§12.2) | Partly covered by وفاء page; deferred |
| Reconciliation (§12.3) | Kept as «خطوة نحو الوصل» |
| Travel (§12.4) | Kept (D-020) |
