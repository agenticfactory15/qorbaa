# قُربى — UX Specification v2.1

The UX source of truth is the **reference prototype** in `prototype/project`: Design artifact version 27, 29 screens and one shared avatar component.

- To browse it without Claude, open `prototype/viewer.html` in a browser.
- Full-height screenshots of every screen are in `assets/screens/`.
- A phone-sized walkthrough is in `assets/qurba-concept-v22.pdf` (39 pages).

Product rules come from `docs/product/SPEC.md` and `docs/product/DECISIONS.md`. When this file and the prototype disagree, raise it. Do not silently "fix" either.

**v2.1 (2026-11-12):** adds the onboarding and growth journeys (§8), the privacy settings (§9), and the list of places where prototype v24 predates the final decisions (§10). In those places this file wins.

---

## 1. Navigation

### 1.1 Primary navigation

The bottom bar holds five items, right to left:

1. **الرئيسية** → timeline (Circle)
2. **الروزنامة** → calendar (Eid)
3. **＋** → publish (NewNews)
4. **الشجرة** → tree (Tree)
5. **الإحسان** → ihsan (Ihsan)

The bar appears on Circle, Person, Tree, Eid and Ihsan. Other screens use a back chevron in the top right (RTL).

**MVP:** the Ihsan item is hidden, leaving four items (D-039). It returns when Ihsan launches.

### 1.2 Navigation map

```mermaid
flowchart RL
  Main[١ الترحيب] --> Visitor[٢ب زائر جديد]
  Main --> Invite[٢ المدعو]
  Invite --> Circle[٣ الرئيسية]
  Invite --> Grow[٢ج نمِّ شجرتك]
  Invite --> Visitor
  Visitor --> Circle
  Visitor --> Grow
  Tree --> InviteSend[٢أ ادعُ قريبك]
  InviteSend --> Invite
  Tree --> Grow
  Circle --> Grow
  Grow --> InviteSend
  Grow --> AddPerson
  Grow --> Wafa
  Circle --> Notifications[٤ التنبيهات]
  Circle --> News[٥ الخبر]
  Circle --> Person[٦ صفحة القريب]
  Circle --> Reconnect[٩ خطوة نحو الوصل]
  Circle --> Travel[١٩ أقاربي في مدينة]
  Circle --> Wafa[١٥ صفحة متوفى]
  Circle --> Privacy[٢٣ الخصوصية]
  Notifications --> Brief
  Notifications --> EditLog
  Notifications --> Elders
  Person --> Brief[٦أ قبل أن تصله]
  Person --> ContactNote[٧ بعد التواصل]
  Brief --> ContactNote
  ContactNote --> NewNews[٨ نشر جديد]
  Reconnect --> ContactNote
  Tree[١٠ الشجرة] --> AddPerson[١١ إضافة قريب]
  Tree --> Clan[١٢ العائلة والقبيلة]
  Tree --> Invite
  Tree --> TribeTree[١٤ شجرة القبيلة]
  Clan --> LineageCard[١٢أ بطاقة نسبك]
  Clan --> EditLog[١٣ سجل التعديلات]
  Clan --> TribeTree
  LineageCard --> EditLog
  Eid[١٦ الروزنامة] --> Elders[١٧ كبار العائلة]
  Elders --> SimpleMode[١٨ الوضع الميسّر]
  Ihsan[٢٠ الإحسان] --> IhsanGive[٢١ المساهمة]
  Ihsan --> RequestHelp[٢٢ طلب عون]
  Privacy --> Mahram[٢٣أ محارمي]
  Privacy --> SimpleMode
```

The prototype has no broken links. Every screen is reachable from الترحيب. خطوة نحو الوصل is reached from a card inside the timeline data.

## 2. Screen inventory

| # | Screen (file) | Purpose | Key interactions | Requirements |
|---|---|---|---|---|
| ١ | الترحيب (`Main`) | Verse, hadith, promise; entry paths | ابدأ · لديّ دعوة | FR-001 |
| ٢أ | ادعُ قريبك (`InviteSend`) | Inviter side of the personal invitation | Message tone (warm / short / for elders); editable text equals the WhatsApp preview; honest note that the real app appends the personal link; what happens next; link to the invitee's view | FR-002 |
| ٢ | المدعو (`Invite`) | Personal invitation (§8.1) | Welcome in the inviter's name and four benefits → «لنبدأ» → his name and family → father's name (3 tries, then «اطلب المراجعة» via WhatsApp) or «لست أحمد» → verified with path to the inviter → six optional questions with «تخطَّ» (birth year هـ/م, city, E.164 phone with country code, «لتزداد صلتك بأخوالك وأنسابك»: mother and wife in separate name fields with a maternal-uncle suggestion if the mother is deceased, milk siblings, iPhone notifications), each with its audience → private completion indicator → «خطوتك الأولى»: invite siblings → «تصفّح الشجرة كاملة» | FR-002, 004, 007, 009, 029 |
| ٢ب | زائر جديد (`Visitor`) | Public invitation (§8.2) | Family and tribe → separate name fields with «أضف جدّاً أعلى» → «سألنا عشرة من أقرب أقاربك», progress «أكّد ١ من ٢», and the relative's question (try answering yes / don't know / not him) → verified, paused for review, or start your own tree | FR-006 |
| ٢ج | نمِّ شجرتك (`Grow`) | Growth guidance (§8.3) | Private completion of profile and of 1st/2nd/3rd-degree invitations; a pending confirmation; ten suggestion types (invite, complete a branch, ask an elder, alive or deceased, browse the whole tree, وفاء, city, milk and spouse, new baby, share in the family group) each with its action and «لا تقترح هذا مجدداً» + undo; weekly «جديد شجرتك»; the rules | FR-009 |
| ٣ | الرئيسية (`Circle`) | Twitter-like timeline | Six tabs; scope (degree/family/tribe/women); like and save keyed per post; silah suggestion cards without social actions; bell with count | FR-030/044 |
| ٤ | التنبيهات (`Notifications`) | Few, actionable notifications | Filters; confirm or decline a milk-kinship claim; RSVP; links to brief, conflict, elder question | FR-035 |
| ٥ | الخبر (`News`) | One news item and its congratulations | Quick replies; type and send (disabled when empty); "why here, not WhatsApp" | FR-033 |
| ٦ | صفحة القريب (`Person`) | Relative's page | Call / WhatsApp / visit → log; brief entry; reminder frequency → next date; relationship memory | FR-040 |
| ٦أ | قبل أن تصله (`Brief`) | Visit/call brief | Visit/call toggle; ask-about checklist; household (daughters' names hidden); share without health notes; log after | FR-042 |
| ٧ | بعد التواصل (`ContactNote`) | Log a contact (bottom sheet) | Kind; private note; "remind me to ask"; publish good news after permission | FR-041 |
| ٨ | نشر جديد (`NewNews`) | Publish tweet / news / event | Type; subject; audience with reach count; consent checkbox; edited text shared to WhatsApp; group preview | FR-031/032/034 |
| ٩ | خطوة نحو الوصل (`Reconnect`) | Reconnect gently | Message templates → WhatsApp; call → log; visit with brother → WhatsApp to him; mediator; stop suggesting + undo | FR-043 |
| ١٠ | الشجرة (`Tree`) | One-person focus view on phones (D-068); full drawn tree on tablets and computers | Nasab line; grandfather; father among his siblings; the person (relation, marker, counts, mother and wife links to their families, «الطريق إليه»); siblings strip; children list; bar رجوع · إليّ · ابحث; «النساء» switch; markers and legend (D-065); + add; invite; «ما الذي ينقص فرعك؟» | FR-012, 028 |
| ١١ | إضافة قريب (`AddPerson`) | Add and invite | Relation grid; milk toggle (not for spouses); typed name → full name, preview and invitation; living/deceased | FR-013 |
| ١٢ | العائلة والقبيلة (`Clan`) | Knowledge page | Family/tribe tabs; statistics (labelled illustrative); cities; lineage with source badges; lineage card link | FR-020/021 |
| ١٢أ | بطاقة نسبك (`LineageCard`) | Shareable lineage | To grandfather / 5 generations / founder; fakhdh & tribe toggle; disputed link (founder only) blocks sharing; copy with failure message | FR-024 |
| ١٣ | سجل التعديلات (`EditLog`) | Governance | Log with reasons and restore; sources; review: conflict needs a reason; suggestion ask/reject | FR-022/023 |
| ١٤ | شجرة القبيلة (`TribeTree`) | Tribe → fukhudh → families | Expand/collapse; search with no-results; only own family is a link | FR-021 |
| ١٥ | صفحة متوفى (`Wafa`) | Honour the deceased | «محاسن موتاكم» entries with author; write (disabled when empty); "his loved ones" | FR-013 |
| ١٦ | روزنامة الصلة (`Eid`) | Umm al-Qura calendar | Hijri/Gregorian; Jumada II ↔ Rajab 1448; day selection; RSVP | FR-050 |
| ١٧ | كبار العائلة (`Elders`) | Elders and visit rota | Age filter; rota volunteer/cancel; weekly question → WhatsApp; simple-mode preview | FR-051–053 |
| ١٨ | الوضع الميسّر (`SimpleMode`) | Elder UI | Four large actions; call screen; record screen | FR-054 |
| ١٩ | أقاربي في مدينة (`Travel`) | Travel / around me | City search (Homs, Jeddah, Buraydah) with no-results; around-me opt-in | FR-055/056 |
| ٢٠ | الإحسان (`Ihsan`) | Case board | Categories (wrap to two rows); cases; aggregated impact; request / refer | FR-060 |
| ٢١ | المساهمة (`IhsanGive`) | Contribute via fund | Sadaqa/zakat accounts; amount; name visibility; copy IBAN; attach receipt; confirm; anonymous chat | FR-061/062 |
| ٢٢ | طلب عون (`RequestHelp`) | Request / refer confidentially | Category; text required (≥ 10 chars); identity visibility; consent; status; withdraw with confirmation | FR-063 |
| ٢٣ | الخصوصية (`Privacy`) | Privacy, equal for men and women | Woman / man example toggle; lineage-always-visible note; profile audience (4 options for a woman, 3 for a man); per-type audiences (photos and news, messaging, phone, city, birth year); mahram link (women only); silent block with undo; elder account, simple mode, lock screen, weekly reminder, quiet hours | FR-070, 074, 076, 077 |
| ٢٣أ | محارمي (`Mahram`) | Mahram guidance | Mahram / non-mahram tabs with reason and path; confirm milk kinship; «صحّح»; apply to privacy | FR-072 |
| — | `Avatar` | Illustrative avatar component | kinds: man, shemagh, elder, youth, boy, woman, girl, grandma, sepia | D-014 |

## 3. Visual language

**The brand's source of truth is now the design system** in `design-system/` (copy of the claude.ai Design System artifact «قُربى», D-066, D-067): `tokens.json` (light and dark), `README.md` (brand book), `logos/`, and `components/` references. The tables below describe the prototype; where they differ, the design system wins. The wordmark stays Reem Kufi; the welcome-screen mark becomes the «دوائر القُربى» logo and the tagline «صِل رحمك يصلك ربك» (D-067), to be applied in the next prototype round.

### 3.1 Colour tokens (as used in the prototype)

| Token | Hex | Use |
|---|---|---|
| `teal-700` (primary) | `#1C5953` | Primary buttons, active states, links |
| `teal-900` | `#123E3A` | Link hover |
| `teal-100` | `#E1ECE8` | Secondary buttons, selected chips |
| `teal-200` | `#C9DAD4` | Outlined button borders |
| `gold-700` | `#7A5A1E` | Highlights, hadith text, badges for disputes |
| `gold-600` | `#8A6420` | Milk-kinship dotted lines |
| `gold-400` | `#C49A4A` | Logo ring, dashed milk nodes |
| `gold-100` | `#F4EBD8` | Notice backgrounds |
| `ink` | `#1E2622` | Body text |
| `muted` | `#5C6661` | Secondary text (meets AA on the backgrounds below) |
| `paper` | `#F7F2E9` | Screen background |
| `card` | `#FFFCF6` | Cards |
| `line` | `#E8DFD0` / `#E4DACA` | Borders and dividers |
| `sand` | `#EDE5D6` | Segmented control track |
| `danger` | `#8A4B3F` / `#9A3B1F` | Withdraw, validation errors |

### 3.2 Typography

| Family | Use |
|---|---|
| **IBM Plex Sans Arabic** (400/500/600/700) | All UI text |
| **Amiri** (400/700) | Verses, hadith, knowledge-page headings, the lineage card |
| **Reem Kufi** (500/700) | The قُربى wordmark only |

Minimum sizes are 12 px for body text, 11 px for metadata and 14 px for primary actions. Simple mode uses 20 px or more.

### 3.3 Shape and spacing
- Cards use a 18 px radius and buttons a 12–14 px radius.
- Screens have 16–20 px side padding and the frame is 390 px wide.

### 3.4 Kinship line styles (tree and lineage)

| Line | Meaning |
|---|---|
| Solid teal, 3 px | The kinship path to the selected person |
| Solid sand, 2 px | Lineage |
| Dotted gold | Milk kinship |
| Dashed grey | Unconfirmed |
| Dotted gold underline on a name | A disputed narration |

## 4. Components and interaction rules

| Component | Rules |
|---|---|
| Bottom nav | Five items. Active item in teal with `aria-current`. The + item is a filled square. |
| Segmented control | `aria-pressed` or `role=tab` with `aria-selected`. Selected item on a card-coloured pill. |
| Chip | Minimum height 36 px. Wraps to new rows; **never clip chips off-screen**. |
| Switch | `role=switch`, `aria-checked`, 48×28 px or larger, label next to it. |
| Guarded action | A button whose precondition is missing either shows the reason as its label ("اكتب المبلغ أولاً") or is marked `aria-disabled="true"` and dimmed. It never silently does nothing. |
| Destructive action | Needs a confirmation step with an obvious "تراجع" (e.g. withdrawing a help request). |
| WhatsApp share | `https://wa.me/?text=<encoded>` with `target=_blank rel=noopener`. **The shared text must equal the visible preview.** No placeholders like `[رابط]` in shared text. No sensitive notes. |
| Clipboard | Wrapped in try/catch, with explicit success ("✓ نُسخ") and failure text. |
| Forms | Validate before success: phone in E.164 with a country picker (Saudi Arabia preselected; a local `05…` number is converted to `+9665…`; Arabic digits accepted), OTP digits, free text ≥ 5–10 chars. Errors use `role=alert`. Every optional step has a visible «تخطَّ». |
| Overlays | Decorative gradients and shapes have `pointer-events: none` and `aria-hidden`. They must not block taps. |
| Lists vs canvas | Any visual-only structure (tree) has a list alternative. |

## 5. Content and copy rules

1. **Arabic, warm, short.** Address the user in the second person. Use Arabic-Indic digits.
2. **Honest.** Describe only what works. No "drag to pan" unless it pans. No "listen" without audio (D-027).
3. **No blame, no counting.** Nothing like "you haven't visited in 90 days, shame". Say "لم تسجّل تواصلاً معها منذ مدة".
4. **Discretion.** Never show who requested help. Show each person's data only as their privacy settings allow.
5. **Religious text.** Quote verses and hadith exactly, with their reference (سورة النساء: ١، متفق عليه، رواه البخاري).
6. **Illustrative data.** Label sample statistics as "أرقام توضيحية" (D-033).
7. **Rulings are guidance.** The mahram list and zakat eligibility say «للاسترشاد» and point to a qualified person (D-031).

## 6. Accessibility checklist (every screen)

- [ ] axe-core WCAG 2.1 A/AA reports 0 violations (`npm run test:a11y`).
- [ ] Touch targets ≥ 24 px. Primary actions ≥ 44 px.
- [ ] Icon-only buttons have `aria-label`.
- [ ] Content fits the frame: no clipping at the bottom, no horizontal overflow (`npm run test:layout`).
- [ ] RTL order is correct and the back chevron points right.
- [ ] Simple-mode equivalent exists for core elder actions.

## 7. Screen gallery

| | | |
|---|---|---|
| ![الترحيب](../../assets/screens/Main.jpg) | ![الرئيسية](../../assets/screens/Circle.jpg) | ![صفحة القريب](../../assets/screens/Person.jpg) |
| ![قبل أن تصله](../../assets/screens/Brief.jpg) | ![الشجرة](../../assets/screens/Tree.jpg) | ![بطاقة نسبك](../../assets/screens/LineageCard.jpg) |
| ![الإحسان](../../assets/screens/Ihsan.jpg) | ![الخصوصية](../../assets/screens/Privacy.jpg) | ![محارمي](../../assets/screens/Mahram.jpg) |

All screenshots are in `assets/screens/`, including `InviteSend`, `Invite`, `Visitor` and `Grow`.

## 8. Onboarding and growth journeys (D-052, D-053)

### 8.1 Personal invitation (FR-002)

The inviter picks a person in the tree (or adds one) and taps «ادعُه». WhatsApp opens with this text, which the inviter can edit (the shared text equals the preview):

> السلام عليكم يا **{اسم المدعو}**، أدعوك إلى «قُربى» لنبقى على صلة ونعرف أخبار العائلة أولًا بأول. هذا رابطك الخاص: {رابط} — **{اسم الداعي}**

| Step | Screen | What the invitee sees and does | Notes |
|---|---|---|---|
| 1 | الترحيب بالدعوة | «أهلًا **{اسم المدعو}**. دعاك **{اسم الداعي}** إلى قُربى حرصًا منه على دوام الصلة بينكم.» Three short benefits with icons: أخبار العائلة في مكان واحد · من تصل اليوم وكيف · شجرتك من جهة أبيك وأمك. Button «لنبدأ». | Inviter's avatar if he shares his photo with verified relatives. No login yet. |
| 2 | هذا أنت؟ | «**{الاسم}** من عائلة **{العائلة}**». One field: «اكتب اسم والدك للتحقق». Buttons «تحقّق» · «لست أنا». | Name matching is normalised (أ/ا، ة/ه، «عبد ال»). |
| 3a | تم التحقق | «تم التحقق بنجاح. مرحبًا بك في شجرة {العائلة}.» The tree opens on his position with his path to the inviter highlighted. | The inviter gets an inbox note «انضم {الاسم}». |
| 3b | لم يتطابق | «الاسم لا يطابق ما في الشجرة.» Retry (up to 3), then «اطلب من {الداعي} مراجعة بياناتك» (WhatsApp link). | Never reveals the stored father's name. |
| 3c | لست أنا | «شكرًا، أبلغنا {الداعي} بلطف.» Offers the public journey (8.2). | Stores nothing about him. |
| 4 | أكمل بياناتك | One question per card, each with «تخطَّ»: سنة ميلادك (هـ أو م) · مدينتك · رقم جوالك · «لتزداد صلتك بأخوالك وأنسابك»: والدتك وزوجتك (separate name fields; if the mother is deceased: «أضف أحد أخوالك أو ابدأ شجرة أخوالك») · إخوتك من الرضاع · التنبيهات على الآيفون. Each card shows its audience and lets him change it. | Defaults per D-046 and D-059. Wording per D-064: never «أعطنا بيانات زوجتك». |
| 5 | الخطوة الأولى | **Private completion indicator** («اكتمال ملفك ٪»، «لا يراه غيرك»): his own data, then invitations of the 1st, 2nd and 3rd degree (counted when they join). Unregistered close relatives with «ادعُه». Then: «نقترح عليك تصفح الشجرة كاملة: أضف من تراه مفقوداً، وغيّر حالة من تعرف وفاته، وادعُ من لم يسجّل». | D-063, D-064. The start of the growth loop (8.3). |

### 8.2 Public invitation: a friend or visitor (FR-006)

| Step | What happens |
|---|---|
| 1 | «أنشئ عائلتك»: he types the family and the tribe (optional fakhdh). |
| 2 | If a matching family exists: «قد تكون عائلة **{العائلة}** موجودة في قُربى. اكتب اسمك لنبحث عن مكانك.» **Separate fields** (D-061): الاسم الأول · اسم الأب · اسم الجد · «أضف جدّاً أعلى» · العائلة (prefilled). |
| 3 | **Match found:** «وجدنا مكانًا محتملًا لك. سنسأل بعض أقاربك إن كانوا يعرفونك.» Qurba sends up to **ten** verified relatives closest to that position an inbox request: «هل تعرف **محمد بن عبدالله بن سعد**؟ يقول إنه ابن عبدالله.» with «نعم، أعرفه» · «لا أعرفه» · «ليس هو». **Two "نعم" verify him.** One «ليس هو» pauses the claim for the super admin. He sees only progress («أكّد ١ من ٢»), never who was asked. |
| 4 | **No match, or not yet verified:** «ابدأ شجرتك الآن، ويمكن ربطها بشجرة العائلة لاحقًا عندما تنمو الشجرتان.» He builds his own tree; when it later overlaps an existing one, both sides get a «قد تكونان من شجرة واحدة» link proposal (FR-015, reversible). |

While waiting, he can already use his own tree and invite his own relatives. Nothing from the matched family's private data is shown until he is verified.

### 8.3 Growing the tree: guidance (FR-009)

The goal is that every member, every week, does one small thing that makes the tree richer: an invitation, a name, a date, a memory. Guidance is **specific, kind and one at a time**. There are **no points, badges, streaks or leaderboards** (D-026) and no blame; suggestions count toward the notification limits (D-025). A **completion percentage** exists only privately for the user (D-063): his profile, then invitations of the 1st, 2nd and 3rd degree, counted when the invitee joins.

**Where guidance appears**

| Place | Form |
|---|---|
| Home, below «من أصل اليوم؟» | One «شجرتك» card per day at most, dismissible, «لا تقترح هذا مجددًا» |
| Tree | Markers for registered / not yet joined / deceased with a legend (D-065); soft dashed «＋» placeholders where the graph shows a gap; a «ما الذي ينقص فرعك؟» link |
| Person page | A short «ساعدنا نعرفه أكثر» row for missing facts (city, alive or deceased, spouse) |
| After an action | The natural next step: after adding a person → «ادعُه الآن»; after someone joins → tell the inviter and suggest «رحّب به»; after birth or marriage news → «أضف المولود / الزوجة إلى الشجرة» |

**Suggestion catalogue (MVP)**

| Trigger in the graph | Suggestion (copy) | Action |
|---|---|---|
| Unregistered close relative with a phone known to the user | «أخوك خالد لم ينضم بعد. ادعُه برسالة قصيرة.» | Personal invitation (8.1) |
| Parent with no recorded siblings | «هل تعرف إخوة والدك؟ أضفهم ليكتمل فرعكم.» | Add relative, prefilled relation |
| Grandparent with missing children or names | «كبار العائلة يعرفون ما لا نعرفه. اسأل عمّك عن أسماء إخوة جدك.» | Generates a WhatsApp question to a chosen elder; the answer is typed in later by anyone |
| Very old person (birth year, or the generation estimate, > 95 years ago) not marked deceased | «هل ما زال {الاسم} حيًّا؟» | Quick confirm: حيّ / متوفى / لا أعرف (sensitive edit rules apply, FR-026) |
| Deceased person with no «محاسن موتاكم» | «اذكر شيئًا تتذكره من محاسن {الاسم}.» | Opens the وفاء page writer |
| Missing city for a close relative | «ساعد أقاربك في السفر: أين يسكن {الاسم}؟» | Ask him by WhatsApp; he enters it himself (it then follows his city setting) |
| User without spouse or milk relations recorded | «هل لك إخوة من الرضاع؟ أضفهم لتظهر صلتهم في شجرتك.» (asked once) | Add relative with the milk toggle |
| A verification request waiting for the user | «{الاسم} ينتظر تأكيدك أنه ابن {الأب}.» | Confirm in place |
| A new member joined through the user | «انضم {الاسم} بدعوتك. شكرًا لك على الصلة.» | Open his page |

**Shareable invitations into family WhatsApp groups.** «شارك شجرة العائلة»: a WhatsApp text with the family name, the number of names already in the tree and a **public invitation link** («شجرة آل {العائلة} في قُربى فيها {عدد} اسمًا. ابحث عن اسمك وأكمل فرعك.»). It contains no personal data.

**Weekly «جديد شجرتك».** Part of the single weekly reminder (FR-074): who joined, names added in your branch, verifications waiting for you. Nothing comparative.

**Internal measurement only** (never shown to users): invitations sent and accepted, verified members, persons added per week, and the share of suggestions acted on. Used to improve the catalogue.

## 9. Privacy settings (D-046, D-047)

One screen, «خصوصيتي», the same for men and women:

| Setting | Options | Default |
|---|---|---|
| من يرى ملفي الشخصي؟ | جميع أقاربي الموثقين · أقاربي المقرّبون · المحارم والنساء فقط (**women only**, D-060) · أنا فقط | جميع أقاربي الموثقين |
| من يرى صوري وأخباري؟ | the same four | جميع أقاربي الموثقين |
| من يراسلني؟ | the same four | جميع أقاربي الموثقين |
| رقم جوالي | the same options | جميع أقاربي الموثقين (D-059) |
| مدينتي | the same options | جميع أقاربي الموثقين (D-059) |
| المحظورون | list with «إلغاء الحظر» | — |

A note under the first setting: «اسمك وموضعك في شجرة النسب يظهران لأقاربك الموثقين دائمًا، فالشجرة لا تنقطع.» Each option shows a live count («يراه الآن ٢٣٤ قريبًا»). «حظر» lives on every person page under «⋯»: «لن يُبلَّغ، ولن يرى ملفك أو أخبارك، وتبقى صلة النسب في الشجرة كما هي.»

## 10. Where the prototype predates the final decisions

Version 25 added the invitation, visitor and growth journeys (§8), and version 27 the owner's notes (separate name fields, birth year, mother and wife framing, private completion, tree markers) and the new privacy screen, so these are no longer listed here.

The prototype stays the UX reference for layout, tone and interaction. In the places below, the decisions win and the prototype will be updated in a later round (with the artifact and viewer kept in sync).

| Screen | Prototype v24 shows | Decision now |
|---|---|---|
| `Mahram` | Applying the list to "mahrams and women only" | Definition approved (D-060), women only; guidance screen is P2 |
| `Circle` | Scope option «محارمي والنساء فقط» labelled «خيار للمستخدمات» | The «المحارم والنساء» audience exists only for women (D-060); default all verified relatives |
| `Brief` | Household line mentions «وبنتان» | Household shows only what each person shares with the viewer (D-046) |
| `Clan`, `TribeTree`, `EditLog`, `Mahram` | Editors and «صاحب الشجرة» approving | Everyone edits; sensitive edits confirmed by relatives (D-043, FR-026) |
| Bottom bar | Ihsan tab | Hidden in the MVP (D-039) |
| `Circle` | «من تصل اليوم» suggestions inside the timeline | «من أصل اليوم؟» prominent at the top (D-038) |
| `Tree` | Zoomable tree with ± and ▲/▼ | One-person focus view on phones (D-068); reference: the trial artifact «شجرة قُربى للجوال» and `spikes/tree-render/focus/` |


---

## 11. MVP v3.0 navigation and screen delta (2026-11-12)

The v2.1 navigation inventory and prototype gallery above are **historical for the v3 release** where they conflict with [the owner-approved scope](../product/MVP-V3-SCOPE.md). Implement only functional controls for included features (D-027).

- Home: family news text feed, comments/reactions, WhatsApp share, audience picker. Remove 'من أصل اليوم؟' and contact logging/brief/reminder controls.
- Primary navigation: home, tree, publish, Ihsan (only after licensing gate). Remove calendar tab; do not expose Ihsan financial actions until compliance clearance. Family/tribe and elder/deceased pages via contextual navigation.
- Events: dated/location post, no RSVP, invitation or separate calendar screens.
- Onboarding: Google login, WhatsApp invite with father name, public claim, 'هذا أنا', bulk invitations and optional profile completion. No passkey screen.
- Profile: private relationship notes and call/WhatsApp; no photo album, advanced bio or account delegation. Phone/city default to verified relatives with editable audience. Do not hide lawful account-rights request route merely because export/delete self-service screens are deferred.
- Family moderator: reports and content removal, not mandatory pre-approval or general edit monopoly.
- Elders: list; deceased: attributed text virtues/memories. No separate simple-mode/voice archive.
- Ihsan: confidential case, consent-based referral, discreet messaging, external licensed-fund contribution and treasurer screens, with nonfunctional actions hidden until clearance.
- Preserve D-068 mobile one-person tree focus and full tree for larger devices; update prototype/screenshots in a separate reviewed design change.


### MVP v3.0 amendment: GEDCOM import (D-077)

Add an **Import GEDCOM (.ged)** action in the tree import journey: choose file → parse/validate → preview people/families/maternal links, duplicates and unsupported records → confirm import → results/errors and rollback path. Do not auto-merge duplicate names or independent trees. GEDCOM export stays absent from MVP.
