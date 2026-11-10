# قُربى — UX Specification v2.0

The UX source of truth is the **reference prototype** in `prototype/project`: Design artifact version 24, 26 screens and one shared avatar component.

- To browse it without Claude, open `prototype/viewer.html` in a browser.
- Full-height screenshots of every screen are in `assets/screens/`.
- A phone-sized walkthrough is in `assets/qurba-concept-v22.pdf` (39 pages).

Product rules come from `docs/product/SPEC.md` and `docs/product/DECISIONS.md`. When this file and the prototype disagree, raise it. Do not silently "fix" either.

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

### 1.2 Navigation map

```mermaid
flowchart RL
  Main[١ الترحيب] --> Circle[٣ الرئيسية]
  Main --> Invite[٢ قبول دعوة]
  Invite --> Circle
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
| ٢ | قبول دعوة (`Invite`) | Invitation bound to a record | Phone (05xxxxxxxx) → 4-digit OTP → this is me / needs correction (text required) / not me; reset | FR-002/003 |
| ٣ | الرئيسية (`Circle`) | Twitter-like timeline | Six tabs; scope (degree/family/tribe/women); like and save keyed per post; silah suggestion cards without social actions; bell with count | FR-030/044 |
| ٤ | التنبيهات (`Notifications`) | Few, actionable notifications | Filters; confirm or decline a milk-kinship claim; RSVP; links to brief, conflict, elder question | FR-035 |
| ٥ | الخبر (`News`) | One news item and its congratulations | Quick replies; type and send (disabled when empty); "why here, not WhatsApp" | FR-033 |
| ٦ | صفحة القريب (`Person`) | Relative's page | Call / WhatsApp / visit → log; brief entry; reminder frequency → next date; relationship memory | FR-040 |
| ٦أ | قبل أن تصله (`Brief`) | Visit/call brief | Visit/call toggle; ask-about checklist; household (daughters' names hidden); share without health notes; log after | FR-042 |
| ٧ | بعد التواصل (`ContactNote`) | Log a contact (bottom sheet) | Kind; private note; "remind me to ask"; publish good news after permission | FR-041 |
| ٨ | نشر جديد (`NewNews`) | Publish tweet / news / event | Type; subject; audience with reach count; consent checkbox; edited text shared to WhatsApp; group preview | FR-031/032/034 |
| ٩ | خطوة نحو الوصل (`Reconnect`) | Reconnect gently | Message templates → WhatsApp; call → log; visit with brother → WhatsApp to him; mediator; stop suggesting + undo | FR-043 |
| ١٠ | الشجرة (`Tree`) | Large tree | Tree/list; zoom ±; show/hide females; search (switches to list, no-results state); ▲/▼; + add; invite | FR-012 |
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
| ٢٣ | الخصوصية (`Privacy`) | Women's privacy and settings | Who sees me; name form; mahram list link; quiet hours; lock-screen hiding | FR-070–074 |
| ٢٣أ | محارمي (`Mahram`) | Mahram guidance | Mahram / non-mahram tabs with reason and path; confirm milk kinship; «صحّح»; apply to privacy | FR-072 |
| — | `Avatar` | Illustrative avatar component | kinds: man, shemagh, elder, youth, boy, woman, girl, grandma, sepia | D-014 |

## 3. Visual language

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
| Forms | Validate before success: phone `^05\d{8}$` (Arabic digits accepted), OTP 4 digits, free text ≥ 5–10 chars. Errors use `role=alert`. |
| Overlays | Decorative gradients and shapes have `pointer-events: none` and `aria-hidden`. They must not block taps. |
| Lists vs canvas | Any visual-only structure (tree) has a list alternative. |

## 5. Content and copy rules

1. **Arabic, warm, short.** Address the user in the second person. Use Arabic-Indic digits.
2. **Honest.** Describe only what works. No "drag to pan" unless it pans. No "listen" without audio (D-027).
3. **No blame, no counting.** Nothing like "you haven't visited in 90 days, shame". Say "لم تسجّل تواصلاً معها منذ مدة".
4. **Discretion.** Never show who requested help. Show daughters' names only per their privacy choice.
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

All 26 screenshots are in `assets/screens/`.
