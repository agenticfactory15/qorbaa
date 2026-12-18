# قُربى — UX Specification v3.0

The UX source of truth is the **reference prototype** in `prototype/project`: Design artifact version 27, 29 screens and one shared avatar component.

- To browse it without Claude, open `prototype/viewer.html` in a browser.
- Full-height screenshots of every screen are in `assets/screens/`.
- A phone-sized walkthrough is in `assets/qurba-concept-v22.pdf` (39 pages).

Product rules come from `docs/product/SPEC.md` and `docs/product/DECISIONS.md`. When this file and the prototype disagree, raise it. Do not silently "fix" either.

**v3.0 (2026-11-12):** follows MVP v3.0 (`../product/MVP-V3-SCOPE.md`, D-069 to D-081). The screen inventory (§2) says which screens are in the MVP, changed or deferred; the prototype still shows deferred screens and is a reference for layout and tone only. §8.4 adds the GEDCOM import journey. Where the prototype or older text disagrees, this file wins.

**v2.1 (2026-11-12):** added the onboarding and growth journeys (§8), the privacy settings (§9), and the list of prototype differences (§10).

---

## 1. Navigation

### 1.1 Primary navigation

**MVP v3.0** (D-069, D-076). The bottom bar, right to left:

1. **الرئيسية** → family news (Circle, text feed)
2. **الشجرة** → tree (Tree: focus view on phones, D-068)
3. **＋** → publish (NewNews: text post, news about a relative, occasion)
4. **الإحسان** → ihsan (Ihsan), **shown only after the fund's legal gate**; until then the bar has three items.

**Since D-115 (2026-11-15):** الرئيسية · الشجرة · ＋ انشر · **الألعاب** · الإحسان; «حسابي» is an icon in the top bar. Games screens: `docs/ux/GAMES-R1.md`.

There is no calendar tab. The bar appears on Circle, Tree, Person and Ihsan; other screens use a back chevron in the top right (RTL). Family and tribe pages, elders, the deceased page, notifications and settings are reached from context.

*Prototype (history):* five items including الروزنامة; it predates v3.0.

### 1.2 Navigation map

**MVP v3.0:**

```mermaid
flowchart RL
  Main[الترحيب] --> Invite[المدعو]
  Main --> Visitor[زائر جديد]
  Invite --> Circle[الرئيسية]
  Visitor --> Circle
  Circle --> News[الخبر]
  Circle --> Notifications[التنبيهات]
  Circle --> Person[صفحة القريب]
  Circle --> NewNews[نشر جديد]
  Tree[الشجرة] --> Person
  Tree --> AddPerson[إضافة قريب]
  Tree --> InviteSend[ادعُ قريبك]
  Tree --> Import[استيراد GEDCOM]
  Tree --> Clan[العائلة والقبيلة]
  Clan --> TribeTree[شجرة القبيلة]
  Clan --> LineageCard[بطاقة نسبك]
  Clan --> Elders[كبار العائلة]
  Person --> Wafa[صفحة متوفى]
  Circle --> Grow[نمِّ شجرتك]
  Circle --> Privacy[الخصوصية]
  Ihsan[الإحسان، بعد الترخيص] --> IhsanGive[المساهمة]
  Ihsan --> RequestHelp[طلب عون]
```

**Prototype v27 (history, includes deferred screens):**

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

| # | Screen (file) | Purpose | Key interactions | Requirements | MVP v3.0 |
|---|---|---|---|---|---|
| ١ | الترحيب (`Main`) | Verse, hadith, promise; entry paths | ابدأ · لديّ دعوة | FR-001 | MVP |
| ٢أ | ادعُ قريبك (`InviteSend`) | Inviter side of the personal invitation | Message tone (warm / short / for elders); editable text equals the WhatsApp preview; honest note that the real app appends the personal link; what happens next; link to the invitee's view | FR-002 | MVP (+ any node, bulk: FR-094) |
| ٢ | المدعو (`Invite`) | Personal invitation (§8.1) | Welcome in the inviter's name and four benefits → «لنبدأ» → his name and family → father's name (3 tries, then «اطلب المراجعة» via WhatsApp) or «لست أحمد» → verified with path to the inviter → six optional questions with «تخطَّ» (birth year هـ/م, city, E.164 phone with country code, «لتزداد صلتك بأخوالك وأنسابك»: mother and wife in separate name fields with a maternal-uncle suggestion if the mother is deceased, milk siblings, iPhone notifications), each with its audience → private completion indicator → «خطوتك الأولى»: invite siblings → «تصفّح الشجرة كاملة» | FR-002, 004, 007, 009, 029 | MVP (+ sign-in step: Google or email, D-084, D-088) |
| ٢ب | زائر جديد (`Visitor`) | Public invitation (§8.2) | Family and tribe → separate name fields with «أضف جدّاً أعلى» → «سألنا عشرة من أقرب أقاربك», progress «أكّد ١ من ٢», and the relative's question (try answering yes / don't know / not him) → verified, paused for review, or start your own tree | FR-006 | MVP (own tree; linking later deferred) |
| ٢ج | نمِّ شجرتك (`Grow`) | Growth guidance (§8.3) | Private completion of profile and of 1st/2nd/3rd-degree invitations; a pending confirmation; ten suggestion types (invite, complete a branch, ask an elder, alive or deceased, browse the whole tree, وفاء, city, milk and spouse, new baby, share in the family group) each with its action and «لا تقترح هذا مجدداً» + undo; weekly «جديد شجرتك»; the rules | FR-009 | MVP (weekly digest deferred) |
| ٣ | الرئيسية (`Circle`) | Twitter-like timeline «أخبار أقاربي» (D-175) | Six tabs; scope (degree/family/tribe/women); like and save keyed per post; silah suggestion cards without social actions; bell with count | FR-030/044 | Changed: text feed; no «من أصل اليوم؟», no silah tab |
| ٤ | التنبيهات (`Notifications`) | Few, actionable notifications | Filters; confirm or decline a milk-kinship claim; RSVP; links to brief, conflict, elder question | FR-035 | MVP (no RSVP or reminders) |
| ٥ | الخبر (`News`) | One news item and its congratulations | Quick replies; type and send (disabled when empty); "why here, not WhatsApp" | FR-033 | MVP |
| ٦ | صفحة القريب (`Person`) | Relative's page | Call / WhatsApp / visit → log; brief entry; reminder frequency → next date; relationship memory | FR-040 | Changed: call, WhatsApp, private notes; no log, brief or reminders |
| ٦أ | قبل أن تصله (`Brief`) | Visit/call brief | Visit/call toggle; ask-about checklist; household (daughters' names hidden); share without health notes; log after | FR-042 | Deferred |
| ٧ | بعد التواصل (`ContactNote`) | Log a contact (bottom sheet) | Kind; private note; "remind me to ask"; publish good news after permission | FR-041 | Deferred |
| ٨ | نشر جديد (`NewNews`) | Publish tweet / news / event | Type; subject; audience with reach count; consent checkbox; edited text shared to WhatsApp; group preview | FR-031/032/034 | Changed: no images; event = occasion post (FR-097) |
| ٩ | خطوة نحو الوصل (`Reconnect`) | Reconnect gently | Message templates → WhatsApp; call → log; visit with brother → WhatsApp to him; mediator; stop suggesting + undo | FR-043 | Deferred |
| ١٠ | الشجرة (`Tree`) | One-person focus view on phones (D-068); full drawn tree on tablets and computers | Nasab line; grandfather; father among his siblings; the person (relation, marker, counts, mother and wife links to their families, «الطريق إليه»); siblings strip; children list; bar رجوع · إليّ · ابحث; «كريمة» for masked names (D-154); markers and legend (D-065); + add; invite; «ما الذي ينقص فرعك؟» | FR-012, 028 | MVP (D-068) |
| ١١ | إضافة قريب (`AddPerson`) | Add and invite | Relation grid; milk toggle (not for spouses); typed name → full name, preview and invitation; living/deceased | FR-013 | MVP |
| ١٢ | العائلة والقبيلة (`Clan`) | Knowledge page | Family/tribe tabs; statistics (labelled illustrative); cities; lineage with source badges; lineage card link | FR-020/021 | MVP (FR-020/021) |
| ١٢أ | بطاقة نسبك (`LineageCard`) | Shareable lineage | To grandfather / 5 generations / founder; fakhdh & tribe toggle; disputed link (founder only) blocks sharing; copy with failure message | FR-024 | MVP (D-075) |
| ١٣ | سجل التعديلات (`EditLog`) | Governance | Log with reasons and restore; sources; review: conflict needs a reason; suggestion ask/reject | FR-022/023 | Deferred (user-facing) |
| ١٤ | شجرة القبيلة (`TribeTree`) | Tribe → fukhudh → families | Expand/collapse; search with no-results; only own family is a link | FR-021 | MVP |
| ١٥ | صفحة متوفى (`Wafa`) | Honour the deceased | «محاسن موتاكم» entries with author; write (disabled when empty); "his loved ones" | FR-013 | MVP (text only, FR-098) |
| ١٦ | روزنامة الصلة (`Eid`) | Umm al-Qura calendar | Hijri/Gregorian; Jumada II ↔ Rajab 1448; day selection; RSVP | FR-050 | Deferred |
| ١٧ | كبار العائلة (`Elders`) | Elders and visit rota | Age filter; rota volunteer/cancel; weekly question → WhatsApp; simple-mode preview | FR-051–053 | Changed: list only; rota and weekly question deferred |
| ١٨ | الوضع الميسّر (`SimpleMode`) | Elder UI | Four large actions; call screen; record screen | FR-054 | Deferred |
| ١٩ | أقاربي في مدينة (`Travel`) | Travel / around me | City search (Homs, Jeddah, Buraydah) with no-results; around-me opt-in | FR-055/056 | Deferred |
| ٢٠ | الإحسان (`Ihsan`) | Case board | Categories (wrap to two rows); cases; aggregated impact; request / refer | FR-060 | MVP, gated |
| ٢١ | المساهمة (`IhsanGive`) | Contribute via fund | Sadaqa/zakat accounts; amount; name visibility; copy IBAN; attach receipt; confirm; anonymous chat | FR-061/062 | MVP, gated (donor visibility per D-082; no receipt upload) |
| ٢٢ | طلب عون (`RequestHelp`) | Request / refer confidentially | Category; text required (≥ 10 chars); identity visibility; consent; status; withdraw with confirmation | FR-063 | MVP, gated |
| ٢٣ | الخصوصية (`Privacy`) | Privacy, equal for men and women | Woman / man example toggle; lineage-always-visible note; profile audience (4 options for a woman, 3 for a man); per-type audiences (photos and news, messaging, phone, city, birth year); mahram link (women only); silent block with undo; elder account, simple mode, lock screen, weekly reminder, quiet hours | FR-070, 074, 076, 077 | Changed: no simple mode, elder account, weekly reminder or quiet hours |
| ٢٣أ | محارمي (`Mahram`) | Mahram guidance | Mahram / non-mahram tabs with reason and path; confirm milk kinship; «صحّح»; apply to privacy | FR-072 | Deferred (screen) |
| — | `Avatar` | Illustrative avatar component | kinds: man, shemagh, elder, youth, boy, woman, girl, grandma, sepia | D-014 | Prototype only |
| new | استيراد ملف GEDCOM (no prototype yet) | Branch or founding import (§8.4) | Choose file → preview (counts, problems, unsupported data, possible duplicates) → anchor and duplicate decisions → confirm → result → undo | FR-093, 016 | MVP |
| new | الإبلاغ والإشراف (no prototype yet) | Report content; family moderator's queue | «أبلغ» on posts, comments, knowledge text and memories; moderator hides or restores with a reason; escalate to the super admin | FR-025, 095 | MVP |
| new | ملاحظاتك (no prototype yet) | Feedback and problem report; data-rights requests | Text, optional screenshot, category «طلب يتعلق ببياناتي» | FR-075, 096 | MVP |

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

Minimum sizes are 12 px for body text, 11 px for metadata and 14 px for primary actions. (Simple mode, 20 px or more, is deferred.)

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
| Bottom nav | Three items in MVP v3 (four when Ihsan is enabled). Active item in teal with `aria-current`. The + item is a filled square. |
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
| Labels and words (owner, 2026-11-24) | A word in a label never breaks in the middle and never runs into its neighbour. No `overflow-wrap: anywhere`, `word-break: break-all`, letter spacing or text-transform (they cut Arabic words and their joins). When the bottom bar's names do not fit (large system text), the icons stay and the names are read aloud only. Checked at 360/390 px at normal and doubled text (`TextIntegrity.test.ts`). |
| Launch and motion (owner, 2026-11-24) | The installed app opens on a launch screen made from the logo (iPhone launch images; a short ring animation on the first open of a session, none in a browser tab). Pages change with the browser's view transition (fade, 8 px rise; the top and bottom bars stay still); pressed controls sink slightly. With reduced motion nothing moves. Review: `docs/ux/APP-STORE-READINESS.md`. |
| Google sign-in | Google's own button (branding guidelines): white with a grey border, dark on the dark theme, the full-colour «G», and Google's Arabic label «تسجيل الدخول باستخدام Google» (sign-in page) or «المتابعة باستخدام Google» (saving a sign-in, linking). Its colours are Google's, the only exception to the token rule (`src/auth/GoogleButton.tsx`, `google-button.css`). |

## 5. Content and copy rules

1. **Arabic, warm, short.** Address the user in the second person. Use Arabic-Indic digits.
2. **Honest.** Describe only what works. No "drag to pan" unless it pans. No "listen" without audio (D-027).
3. **No blame, no counting.** Nothing like "you haven't visited in 90 days, shame". The app never claims that someone called or visited (D-081).
4. **Discretion.** Never show who requested help. Show each person's data only as their privacy settings allow.
5. **Religious text.** Quote verses and hadith exactly, with their reference (سورة النساء: ١، متفق عليه، رواه البخاري).
6. **Illustrative data.** Label sample statistics as "أرقام توضيحية" (D-033).
7. **Rulings are guidance.** The mahram list and zakat eligibility say «للاسترشاد» and point to a qualified person (D-031).

8. **Activity times.** «يحتاجك», the tree’s «الجدد», games’ «التحديات» and «الإشعارات» use the same time wording as «أخبار أقاربي», with the full date and time available on hover. Show the time of the listed activity, and leave untimed reminders such as saving sign-in without a timestamp.

## 6. Accessibility checklist (every screen)

- [ ] axe-core WCAG 2.1 A/AA reports 0 violations (`npm run test:a11y`).
- [ ] Touch targets ≥ 24 px. Primary actions ≥ 44 px.
- [ ] Icon-only buttons have `aria-label`.
- [ ] Content fits the frame: no clipping at the bottom, no horizontal overflow (`npm run test:layout`).
- [ ] RTL order is correct and the back chevron points right.
- [ ] Core flows pass the elder check: large targets, plain words, few steps (simple mode itself is deferred).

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
| 3a | تم التحقق | «تم التحقق بنجاح. مرحبًا بك في شجرة {العائلة}.» | The inviter gets an inbox note «انضم {الاسم}». Built (steps 1–3, PR #16). |
| 3d | احفظ دخولك | «اختر طريقة دخولك لتفتح قُربى من أي جهاز.» Two buttons: «المتابعة مع Google» · «البريد الإلكتروني وكلمة المرور» (Apple deferred, D-088) (email, password, then a verification link). Inside WhatsApp's in-app browser, if a provider refuses: «افتح في المتصفح» with the steps. | Optional for this flow under D-148 (supersedes the earlier D-080/D-084 requirement). Signing in never changes his verification. Built: step 3d, `/sign-in` (with «نسيت كلمة المرور» when mail works), `/reset/…`, `/verify-email/…`, `/account` (methods, link Google, «خروج من هذا الجهاز»). A sign-in opens the home screen or the invitation it started from, never `/account` (D-305). |
| 3b | لم يتطابق | «الاسم لا يطابق ما في الشجرة.» Retry (up to 3), then «اطلب من {الداعي} مراجعة بياناتك» (WhatsApp link). | Never reveals the stored father's name. |
| 3c | لست أنا | «شكرًا، أبلغنا {الداعي} بلطف.» Offers the public journey (8.2). | Stores nothing about him. |
| 4 | أكمل بياناتك | One question per card, each with «تخطَّ»: سنة ميلادك (هـ أو م) · مدينتك · رقم جوالك · «لتزداد صلتك بأخوالك وأنسابك»: والدتك وزوجتك (separate name fields; if the mother is deceased: «أضف أحد أخوالك أو ابدأ شجرة أخوالك») · إخوتك من الرضاع · التنبيهات على الآيفون. Each card shows its audience and lets him change it. | Defaults per D-046 and D-059. Wording per D-064: never «أعطنا بيانات زوجتك». Built at `/profile/complete` (migration 003): birth year, city, phone, mother (and a maternal uncle if she is deceased), spouse, milk mother (unconfirmed until she confirms). The iPhone notifications card waits for Web Push. |
| 5 | الخطوة الأولى (then the tree opens on his position with «الطريق إليه» to the inviter) | **Private completion indicator** («اكتمال ملفك ٪»، «لا يراه غيرك»): his own data, then invitations of the 1st, 2nd and 3rd degree (counted when they join). Unregistered close relatives with «ادعُه». Then: «نقترح عليك تصفح الشجرة كاملة: أضف من تراه مفقوداً، وغيّر حالة من تعرف وفاته، وادعُ من لم يسجّل». | D-063, D-064. The start of the growth loop (8.3). «تصفّح الشجرة» opens the built focus view (`/tree`). Built: the indicator counts his own data (birth, city, phone, mother); invitations of the 1st–3rd degree are added with the kinship engine. Spouse and milk kin are not counted (not everyone has them; no blame). |

**Returning by personal invitation (D-148, #177).** Saving a sign-in is optional. An invitee who joined through this link but did not save one can reopen the same membership using the link and the verification question. If the link can no longer be used, do not assert that the recipient joined or saved a sign-in. Offer sign-in conditionally for those who already saved a method, or a new invitation from the sender. Do not reopen an old closed link.

**Country and city (D-155).** Profile completion and «عدّل البيانات» use a country selector followed by city search. Start with «السعودية» for a new selection. Show the city and its region in each result. Save a result only when selected from the list. Show previously saved city text until it can be matched or the member chooses a replacement.

After joining, the profile summary and the member’s own tree card both show «عدّل بياناتك». Fields open with their saved values. The member edits birth year, city, phone, nickname and kunya. The city catalog and the current phone and city audiences are reused (D-156).

When adding a milk mother in the profile or tree, offer «اختر من الشجرة» and «أضف امرأة غير موجودة في الشجرة». Search uses the same name visibility as the tree. Explain that a missing blood relative is first added by her blood relationship and then selected. Save the milk-mother link immediately and display her in the tree card with the name permitted by her privacy setting (D-157, D-158).

### 8.2 Public invitation: a friend or visitor (FR-006)

Returning members are included in name matching through both public family search and family links.
Matching never reveals whether a place is registered or which sign-in methods it has. After a correct
family verification answer, show «لديك حساب في قُربى» and only the saved, non-revoked methods:
«المتابعة مع Google» for a linked Google credential and «ادخل بالبريد الإلكتروني وكلمة المرور» for
a password credential; show both when both are linked. This does not create another account or issue
a session for an account with saved credentials. Public name search without saved credentials asks
for a personal invitation rather than reopening the account (D-092). Preserve the existing family-link
reopening flow. Clear feedback from previous answers before submitting the next attempt so a conflict
is not shown alongside a stale «لم يتطابق الاسم» message.

| Step | What happens |
|---|---|
| 1 | «أنشئ عائلتك»: he types the family and the tribe (optional fakhdh). |
| 2 | If a matching family exists: «قد تكون عائلة **{العائلة}** موجودة في قُربى. اكتب اسمك لنبحث عن مكانك.» **Separate fields** (D-061): الاسم الأول · اسم الأب · اسم الجد · «أضف جدّاً أعلى» · العائلة (prefilled). |
| 3 | **A match or the applicant’s father is found.** Ask for a first name, e.g. «ما الاسم الأول لإحدى أخواتك؟». Names come from confirmed relations in the tree and may belong to people without a Qurba account. Give two attempts, then change the relation, up to three questions total. A correct answer opens the tree and the sign-in setup. |
| 4 | **Questions exhausted or unavailable.** «اطلب دعوة شخصية». Include the first name and relationship of an eligible active member when available, e.g. «تواصل مع ابن عمك محمد واطلب منه إرسال دعوة شخصية لك على قُربى». |
| 5 | **No match.** Let the applicant correct the search, request a personal invitation, or start a separate tree. |

**Founding a family (D-295, UX batch 1).**
- One step indicator with fixed names on every path: «العائلة · اسمك · التأكيد · البداية».
- The family name is letters and spaces only (example «مثل: آل سعد»). Digits or symbols are refused at the family step with their own message.
- The separate-tree note reads «تبقى شجرتك منفصلة، ويمكن ربطها لاحقًا بموافقتكم».
- After creation, in this order:
  - «احفظ دخولك», when the account has no sign-in method;
  - one primary «انشر تطبيق عائلتكم بالإعدادات الجاهزة». It saves and publishes the ready settings, as the wizard's «تأكيد النشر» does, and opens the wizard's «مبروك»;
  - «خصّصه أولًا», which opens the wizard;
  - a small «لاحقًا»;
  - the other ways as small links.
- A founder who came with `intent=app` keeps that intent with the family as an unpublished app draft. The import's last screen then offers «التالي: تطبيق العائلة» after any detour.
- D-308, the family app as one path of three steps («احفظ دخولك · انشر التطبيق · ادعُ أفراد العائلة»):
  - while the app's steps show, they replace the founding step indicator, so the screen has one indicator;
  - saving the sign-in happens in place. After the email is saved, a short note confirms it and the publish button becomes the one primary action. There is no «أكمل بياناتك» detour from this screen. Before the sign-in is saved, the publish button is still there, in the quiet style;
  - linking Google from these steps returns to `/family-app/start` (`?google=linked`), not to «حسابي»;
  - `/family-app/start` is the fixed page to come back to: the steps from where the founder stands, «ادعُ أفراد العائلة» once the app is published, and a short way to start for a member who is not a family moderator;
  - while the app is unpublished, home, «حسابي» and the profile-completion page show «أكمل نشر تطبيق عائلتكم» with a small «ليس الآن». Only a device that kept the founder's mark asks the server; the server decides;
  - «مبروك» offers «أكمل بياناتك الشخصية (اختياري)» as a small link, after the app's own next steps;
  - the wizard puts the name and the address first, shows each blocker under its field, and lists blockers by the publish button as links to the fields;
  - the wizard keeps unpublished edits on this device only (seven days). On the next visit it offers «استرجع تعديلاتي» or «تجاهلها»; nothing is applied without a tap and nothing is sent before «انشر». Publishing clears them.
- The app's default name is the family name alone.
- «مبروك» offers «ادعُ أفراد العائلة» first when the tree already has more than the founder's own line.
- The «بدأت شجرتك وحدك» banner is not shown to the family's moderator.
- The public home has one start button in the first screen.

**Invite and join (D-295, UX batch 2).**
- `/f/<slug>` opens with «حيّاك الله في عائلة {العائلة}» before the family's numbers.
- On «وجدنا مكانك», «ليس أنا» first offers «أضف اسم جدك لنبحث مرة أخرى» (or «أضف اسمًا أعلى…» once the grandfather is given). This returns to the name step with a hint. «ابدأ شجرتي» is the last, small choice.
- An invalid, expired or used invitation offers «ابحث عن عائلتك» (`/join`) and «الرئيسية».
- After verification, «لاحقًا» is followed by «إن اخترت «لاحقًا» يبقى حسابك على هذا الجهاز وحده…». In «حسابي», signing out of an account with no sign-in method first shows «لم تحفظ دخولك بعد» with «احفظ دخولك أولًا» (the email form on the page) and «اخرج على أي حال».
- A member just verified in general Qurba opens the home page once on the family app's welcome (`WelcomeBody`): «حيّاك الله يا …», the relatives count, «تصفح أقاربي الآن». The tour waits for a later visit and the notifications sheet for a day (CX-07). «أخبار العائلة» opens the feed.
- «صِل رحمك»: a relative who has not joined and shows no phone gets «ادعُه/ادعُها» (the WhatsApp personal invitation). The page link reads «صفحته/صفحتها».
- Family app with required install: «عائلتك تفضّل الانضمام من التطبيق لتصلك أخبارها.» The general-Qurba way is a visible secondary button, «المتابعة عبر قُربى العام».
- The app invitation kit: «دعوات شخصية لأقارب محددين» is the secondary button right after the WhatsApp one.
- Public claims (D-296): two questions about relatives of different kinds. After a right answer the screen says «إجابة صحيحة. بقي سؤال آخر عن قريب آخر.». The family's moderators see the join under «انضموا عبر رابط العائلة» in «الموافقات», with «ليس هو» and a confirmation step.

The prompts and validation reuse the existing form and RTL feedback components. The correct names stay on the server. The reference prototype predates D-153 and still demonstrates the former inbox-confirmation flow.

If the browser's signed-in account blocks a request to start verification, sign out that browser session and retry once with the same names and family link. For a session conflict after a question has opened, explain which session is involved and offer to sign out and restart the search with the original names.

#### Starting and importing a new family (D-159)

Without an invitation, search by family name and show matching family names, tribes and tree counts without personal data. An existing match goes to the existing name and relationship checks. «إنشاء عائلة جديدة» offers tribe suggestions, a new tribe name, or no known tribe. After creating the seed tree, offer Excel or GEDCOM member import, manual addition, and an import assistance request routed to the platform admin. Member import keeps the existing anchor and confirmation rules.

When there is no matching tree, show family and tribe names from approved lineage paths as suggestions (D-161). Selecting a suggestion proceeds to the applicant's name and then the new-tree confirmation with the chosen tribe. «إدخال بيانات العائلة يدويًا» opens the tribe step with the normal options.

Below personal invitations, offer «ادعُ العائلة برابط واحد» (D-162, D-163, D-164). Show an editable suggestion and «تحقق من توفر الاسم» before saving `/f/<name>`. The creator or platform admin can change the name later. Preserve earlier links and use the latest name for new shares. Show the family name, tribe and aggregate counts across its branches on the public page: total, men, women, recorded deaths and registered members. Follow this with the existing family-link verification. The link editor can preview and publish the current family biography revision or hide the published biography. Later edits to the members' biography are reviewed independently before display on the invitation. Show the first five rendered lines of the published biography and offer «المزيد» only if there is more text. «عرض أقل» collapses it again.

The admin's «العائلات» tab can preview and import a new named family using the same Excel and GEDCOM validation. An editable suggestion supplies the permanent short address. A successful commit shows the invitation covering the file's separate branches. The tree owner gives approval outside the application.

The platform admin can configure privacy defaults while importing a new family or from «افتراضيات الخصوصية» in the families list (D-160). The form separates men's and women's fields and explains that changes also reach existing records that inherit. In «خصوصيتي», the member can select «افتراضي العائلة» or save an individual audience. Existing privacy and consent gates apply.

In the stepped-up platform console (FR-090), search families by name or tribe. Edit a family's display name or change its tribe with a reason. Keep the group identifier and the existing invitation addresses when editing. Assign a moderator by selecting a registered person from the family search. To delete a family with or without members, enter its exact name and the reason. The action archives the family, stops its invitation links and removes its exclusive people from the live tree. People with another active family membership remain there. Accounts attached exclusively to archived people keep their credentials for use with the correct tree. Historical records and the previous memberships stay in the archive.

### 8.3 Growing the tree: guidance (FR-009)

The goal is that every member, every week, does one small thing that makes the tree richer: an invitation, a name, a date, a memory. Guidance is **specific, kind and one at a time**. There are **no points, badges, streaks or leaderboards** (D-026) and no blame; suggestions count toward the notification limits (D-025). A **completion percentage** exists only privately for the user (D-063): his profile, then invitations of the 1st, 2nd and 3rd degree, counted when the invitee joins.

**Where guidance appears**

| Place | Form |
|---|---|
| Home, at the top of the news feed | One «شجرتك» card per day at most, dismissible, «لا تقترح هذا مجددًا» |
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
| Missing city for a close relative | «أين يسكن {الاسم}؟ اسأله ليضيف مدينته.» | Ask him by WhatsApp; he enters it himself (it then follows his city setting) |
| User without spouse or milk relations recorded | «هل لك إخوة من الرضاع؟ أضفهم لتظهر صلتهم في شجرتك.» (asked once) | Add relative with the milk toggle |
| A verification request waiting for the user | «{الاسم} ينتظر تأكيدك أنه ابن {الأب}.» | Confirm in place |
| A new member joined through the user | «انضم {الاسم} بدعوتك. شكرًا لك على الصلة.» | Open his page |

**Shareable invitations into family WhatsApp groups.** «شارك شجرة العائلة» opens the permanent family invitation controls (D-163). The WhatsApp message contains the family name, its address and a prompt to look for the recipient's place in the tree.

Shared pages supply the generic Qurba preview image at an absolute HTTPS URL in the built HTML. Web Push supplies the Qurba app icon as PNG and a transparent monochrome logo for systems that render a notification badge.

In the drawn tree, «اطوِ الفروع» and «افتح الفروع» are visible alongside the zoom controls whenever the loaded tree has at least one branch. A branch can also be toggled from the control under its name. «القائمة» has no folding: it always lists everyone in the window (owner's note 2026-11-24).

**Drawn tree direction and style (owner's note 2026-11-24).** A two-way switch «اتجاه الرسم» (↓ عمودي · ← أفقي) sits first in the drawing's tools. «عمودي» (the default) puts each generation on a row under its fathers, the eldest on the right; «أفقي» puts each generation in a column to the left of its fathers, so the tree reads right to left, the eldest at the top. The choice is kept for the viewer on that device only (browser storage; without storage the drawing opens vertical). Both directions: a tinted band per generation named «الجيل الأول…» on its right (rows) or above it (columns); curved branches (a far son is reached by a line with rounded elbows along the gap between generations); person cards in the legend's states (registered: solid green-line border; not joined: dashed grey; deceased: gold border on sand), with a small state tab on top; the box widens to the longest name in the window and a still-longer name is drawn smaller, never cut. The line from the top of the window down to the person in view is drawn stronger with rings on its cards; pointing at or tabbing to another person draws his line instead. Drag with a mouse to move, pinch or the buttons to zoom. Every card is a keyboard button named with the person's lineage and title; the list stays the text alternative. Tokens only.

**Weekly «جديد شجرتك».** *Deferred in MVP v3* (digests are deferred); joins and waiting verifications arrive as inbox items.

**Internal measurement only** (never shown to users): invitations sent and accepted, verified members, persons added per week, the share of suggestions acted on, and taps on «اتصل» and «واتساب» (D-081). Aggregate only.

### 8.4 Importing a GEDCOM file (FR-093, D-077, D-079)

The rules are in [GEDCOM-IMPORT.md](../product/GEDCOM-IMPORT.md). Entry: «عائلتي» → «الإدارة» → «استيراد ملف شجرة», or first in «عائلتي» while the tree is almost empty (D-298); for a new family, from «ابدأ شجرتك».

| Step | What the member sees |
|---|---|
| 1 | «استورد شجرتك من ملف GEDCOM (‎.ged‎).» What is imported (names, parents from both sides, marriages, births and deaths, sources) and what is not (phones, addresses, notes, pictures). «اختر الملف». |
| 2 | «نقرأ الملف ونفحصه، ولن يُضاف شيء قبل موافقتك.» Progress. For a Windows-1256 file: «هل تقرأ هذه الأسماء صحيحة؟» with a sample and نعم / لا. |
| 3 | Preview: counts (أشخاص، عائلات، أجيال، روابط من جهة الأم…), problems with plain explanations, what will be skipped, possible duplicates. |
| 4 | «من أنت في هذا الملف؟» (or «من يربط هذا الملف بشجرتنا؟»): choose the anchor. For each possible duplicate: «شخص جديد» (default) or «هو نفسه»; a note that «هو نفسه» needs a relative's confirmation. No «ادمج الكل». |
| 5 | «استورد» with the totals repeated. On failure: «لم يُستورد شيء، والشجرة كما كانت.» |
| 6 | Result: added, waiting for confirmation, skipped. «تراجع عن هذا الاستيراد» with what it will undo. |

Built at `/import` (entry: «عائلتي», D-298), with `/confirmations` for the relatives who confirm (FR-026).

### Kinship on the tree card (FR-011, D-170)

Show one short relation line, such as «ابن عمك». Replace the generic distant blood title with «تلتقيان عند جدّك الخامس، [الاسم]» or the corresponding feminine form. The ordinal counts links from the viewer. From eleven links onward use «جدّك المشترك» or «جدّتك المشتركة» with the generation count. The ancestor's name is shown only when visible, and it is plain text: the whole box is one button that opens «صلة القرابة» (owner's note 2026-11-24). «صلة القرابة» (formerly «الطريق إليه/إليها») opens with the relation in large type and one sentence («تلتقيان عند إبراهيم، جدك لأبيك. بينك وبينه جيلان، وبين خالد وبينه جيلان.»), then the shared ancestor on top and the two lines below it side by side, one row per generation, the viewer and the person highlighted. A path through a marriage is listed step by step. Every title is the viewer's; masking as everywhere else.

### Adding a relative and continuing after a private invitation (D-169)

The add-relative form searches from the name entered by the user. For a father, a child with a recorded father selected, or a sibling who shares the father, derive the lineage group and go directly to the match. A child added from the mother's card with no known father, a maternal-only sibling, a mother, a spouse and a milk mother can specify a family. Offer the matching family, tribe and its published biography when available. Ask for the father, grandfather and later names as required. Only echo typed name parts in the matching prompt.

An explicit match saves the relationship without another person's approval. If the record cannot be found or distinguished, keep the local record so it can be matched later. The separate close-relatives view is limited to D-047, applies name privacy and block settings, excludes other private fields, and offers undo to the creator. A confirmed link across family components preserves the existing scopes for browsing a tree, news, messages and other member services. Ask independently whether a newly added mother is also the father's spouse.

Family URLs match active lineage members. From the private invitation success screen, a verified member without a lineage family can open «ابحث عن عائلتك أو ابدأ شجرتها». A verified match or a new tree keeps this account, its person record and its existing relationships. A new tree offers manual entry and the existing Excel/GEDCOM import.

| Regression scenario | Expected outcome |
|---|---|
| Add a father, a man's son or daughter, or a sibling who shares the recorded father | Inherit the paternal family when available and go directly to person matching. |
| Add a child from the mother's card | Inherit the selected father's known family. With no known paternal family, allow a family choice or leave it unknown. |
| Add a maternal-only sibling, mother, spouse or milk mother | Offer family lookup by typed name. Keep the mother/spouse choice independent and save recorded milk without an extra approval. |
| The typed name matches the current family or more than one other family | Ask whether the current family is intended and offer the other matches by name, tribe and published overview if available. |
| Two records match the same typed name parts | Ask for the next available name in order. A unique match offers the existing record. An unresolved match can save a local record. |
| The family or relative is missing | Keep the local relationship. Retry matching the existing addition after the family and person's record become available. |
| Edit any relative without a lineage family whose facts the viewer can edit | Show «اربط بشجرة العائلة», including a grandmother added by another member and imported people. After selecting the family, «اربط بالعائلة» works without any ancestor names or existing matching person. |
| Optionally match a person in the selected tree | Use the existing progressive name matching. A match adds only the restricted projected close relationships. Preserve every original relationship, even for children linked to only one parent. Show the chosen family in the editor and support change or undo. |
| Confirm a family only or confirm an existing-person match | Give distinct feedback. A family-only link saves the family name. For an existing-person match, offer «أقاربي عبر العائلات» to see confirmed and visible close relatives, including an eligible parent. |
| The restricted relatives list cannot load | Distinguish an expired session from an unavailable list and provide an inline retry for the read request. Disclose a failed undo separately. |
| Open a relative’s card in «شخص واحد» after a match | Place eligible close relatives in the usual layout around the viewed person. When visible, the father is above, mother and spouses inside, siblings and children below. Give each row its title relative to the viewed person. Tapping a remote person opens their restricted view in the same layout. «رجوع» returns to the original card. Keep the remote tree’s drawing, list, and editing controls out of the restricted card. |
| Open «أقارب» from a person’s card | Show expandable groups with counts. Combine sons and daughters, brothers and sisters, paternal uncles and aunts, and maternal uncles and aunts. In-laws include the spouse’s parents and siblings and spouses of one’s children and siblings. Include eligible linked relatives in these groups. An eligible maternal uncle from another family opens in the restricted one-person view. On failure show a retry in the sheet. |
| Link across different verified components | The close-relatives view includes D-047 relationships only and applies name masking and blocks. Ordinary tree browsing, phone and other private fields remain under their existing gates. Undo restores the previous link state. |
| Use a spouse's family URL or a private invitation | The family URL matches active lineage memberships. The private link verifies the invited record and allows a verified person without lineage membership to create or verify into a family on the same account. |

## 9. Privacy settings (D-046, D-047)

**Women’s names in the tree (D-154).** «من يرى اسمي في الشجرة؟» changes the name shown to each viewer. Verified relatives can browse the same tree card, relationships and counts. Relatives outside the chosen name audience see «كريمة», including in the drawn tree, list and kinship path. Personal fields follow their access rules. The reference prototype predates this decision and still has its former viewer-controlled switch.

One screen, «خصوصيتي», the same for men and women:

| Setting | Options | Default |
|---|---|---|
| من يرى اسمي في الشجرة؟ (للنساء) | المحارم والنساء · أقاربي المقرّبون · جميع أقاربي الموثّقين | المحارم والنساء |
| من يرى ملفي الشخصي؟ | جميع أقاربي الموثقين · أقاربي المقرّبون · المحارم والنساء فقط (**women only**, D-060) · أنا فقط | جميع أقاربي الموثقين |
| من يرى صوري وأخباري؟ | the same four | جميع أقاربي الموثقين |
| من يراسلني؟ | the same four | جميع أقاربي الموثقين |
| رقم جوالي | the same options | جميع أقاربي الموثقين (D-059) |
| مدينتي | the same options | جميع أقاربي الموثقين (D-059) |
| المحظورون | list with «إلغاء الحظر» | — |

Built at `/privacy` (with the policy in `services/api/src/policy`). Not in MVP v3 on this screen: simple mode, elder account, weekly reminder, quiet hours, «view as» preview (deferred). A row «طلب يتعلق ببياناتي» opens the data-rights request (FR-075).

A note under the first setting: «اسمك وموضعك في شجرة النسب يظهران لأقاربك الموثقين دائمًا، فالشجرة لا تنقطع.» Each option shows a live count («يراه الآن ٢٣٤ قريبًا»). «حظر» lives on every person page under «⋯»: «لن يُبلَّغ، ولن يرى ملفك أو أخبارك، وتبقى صلة النسب في الشجرة كما هي.»

## 10. Where the prototype predates the final decisions

Version 25 added the invitation, visitor and growth journeys (§8), and version 27 the owner's notes (separate name fields, birth year, mother and wife framing, private completion, tree markers) and the new privacy screen, so these are no longer listed here.

The prototype stays the UX reference for layout, tone and interaction. In the places below, the decisions win and the prototype will be updated in a later round (with the artifact and viewer kept in sync).

| Screen | Prototype v24 shows | Decision now |
|---|---|---|
| `Mahram` | Applying the list to "mahrams and women only" | Definition approved (D-060, D-078), women only; the guidance screen is deferred |
| `Circle` | Scope option «محارمي والنساء فقط» labelled «خيار للمستخدمات» | The «المحارم والنساء» audience exists only for women (D-060); default all verified relatives |
| `Brief` | Household line mentions «وبنتان» | Household shows only what each person shares with the viewer (D-046) |
| `Clan`, `TribeTree`, `EditLog`, `Mahram` | Editors and «صاحب الشجرة» approving | Everyone edits; sensitive edits confirmed by relatives (D-043, FR-026) |
| Bottom bar | Five items with الروزنامة and الإحسان | Three items; الإحسان only after its legal gate (MVP v3, §1.1) |
| `Circle` | «من تصل اليوم» suggestions inside the timeline | Removed in MVP v3 (D-076) |
| `Tree` | Zoomable tree with ± and ▲/▼ | One-person focus view on phones (D-068); reference: the trial artifact «شجرة قُربى للجوال» and `spikes/tree-render/focus/` |


| `Person`, `Brief`, `ContactNote`, `Reconnect`, `Eid`, `SimpleMode`, `Travel`, `EditLog` | Contact log, reminders, brief, calendar, simple mode, travel, user-facing edit log | Deferred in MVP v3 (§2 column «MVP v3.0»); the next prototype round hides them |
| `IhsanGive` | Three name-visibility levels; receipt upload | Four levels (D-082): public / beneficiary only / treasurer only / nobody, not even the treasurer, with the honest note about the bank statement; no receipt upload |
| `NewNews` | Images and an «event» type | Text only; occasion = dated, located post without RSVP (D-074) |
| `Invite` | Passkey offer at the end | Sign-in step: Google or email and password (D-084, D-088) |

## 11. MVP v3.0 summary for designers

- Only included features get controls; deferred features have no buttons or teasers (D-027, NFR-030).
- Home is the family news feed; the tree is the second tab; publish is the third; Ihsan appears only after its legal gate.
- The family moderator acts on reports; he never pre-approves posts or ordinary tree edits (D-070).
- Lineage cards come only from confirmed links (D-075); a blocked card says why.
- The next prototype round updates the screens in §10 and adds the three new screens of §2, keeping `prototype/project/` identical to the published Design artifact.

### D-111 — دليل العوائل والنبذ المرجعية

تعرض صفحة القبيلة في قربى، وكذلك صفحة القبيلة المرجعية، قسم «نبذة من المراجع»
بجملة عربية ومراجعها (المؤلف والجزء والصفحة)، وقائمة «العوائل في المراجع» لجميع
المستويات، مع بحث يشمل الأسماء البديلة وإظهار الموطن متى ثبت. القائمة مجزأة
للعرض مع «اعرض المزيد»؛ العدد عدد سجلات مرجعية، وقد يتكرر اسم العائلة باختلاف
الموطن أو الرواية. تظهر الروابط المختلف عليها بعلامة واضحة، والارتباط التاريخي
بعبارة «ارتباط تاريخي؛ ليس إثبات نسب». لا تُحذف الرواية لمجرد وجود رواية أخرى.

يبقى قسم «العوائل المسجلة في قربى» للعوائل ذات التسجيل الفعلي، وتبقى «نبذة
الأعضاء» مستقلة عن النبذة المرجعية. لا ينشئ عرض المرجع عائلة تشغيلية أو عضوية
ولا يغيّر شجرة أحد. الاعتماد الجماعي D-111 مسجل باسم المالك، وليس مراجعة بشرية
يدعيها المحرك. تبقى مراجعة العضو واعتراضه ورفضه متاحة، وتختفي الفقرة المعتمدة
إذا تغيرت حالة أي دليل تعتمد عليه. طلب الاعتماد لا يحسم الخلاف التاريخي.

