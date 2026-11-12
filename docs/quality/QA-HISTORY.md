# QA History of the Prototype

What each review round found and fixed, so future agents don't reintroduce old defects. Newest first.

## Round 7: owner's notes (2026-11-12), artifact v27
- Separate name fields with «أضف جدّاً أعلى» (Visitor, mother, wife); birth year (هـ/م) with validation; «لتزداد صلتك بأخوالك وأنسابك» replaces the wife question, with a maternal-uncle suggestion when the mother is deceased; private completion indicator on Invite and Grow; «تصفّح الشجرة كاملة» suggestion; tree markers and legend; new privacy screen (equal for men and women, per-type audiences, block).
- Six journeys added (51 total). Real runtime: 51/51.

## Round 6: joining and growth journeys (2026-11-12), artifact v25
- **Added** `InviteSend`, `Visitor` and `Grow`; **rewrote** `Invite` to the personal-invitation journey (D-052, D-053). «ابدأ» on the welcome screen now opens the visitor journey; «ادعُ أحمد» on the tree opens `InviteSend`; the home timeline has one growth suggestion.
- **Found while testing:** an empty-message guard button was flagged as dead (now explains itself); Playwright refuses to click `aria-disabled` buttons, so guard buttons that must react use an explanatory label instead; the international number displayed backwards in RTL (now wrapped in `<bdi dir="ltr">`).
- **Watch for:** `fill('')` does not fire the change handler in the simplified renderer; use a space when testing an emptied field.
- 15 journeys added (45 total), all green on both renderers.

## Round 5: repository set-up (2026-11-11)
- **Lineage card skipped generations.** The "include disputed link" option appended «بن حمد» after any chosen generation. For example, it produced «عبدالرحمن بن عبدالله بن محمد بن حمد», skipping two ancestors. Now the disputed link applies only when the card goes to the founder, and the option explains this. A test was added: "LineageCard: لا قفز بين الأجيال". Published as artifact v24.
- Added `prototype/viewer.html`, a standalone browser viewer with working navigation, so reviewers don't need Claude.

## Round 4: independent PM/QA review (2026-11-10), artifact v21–v22
18 defects fixed:

- **Dead buttons:**
  - Reconnect's call and visit steps did nothing.
  - On the tree, «سعد» could not be tapped because a decorative gradient covered it.
- **Copy that promised missing features:**
  - The tree said "drag and pinch".
  - The notifications had a «استمع» button but no audio.
- **Text that didn't match what was shared:**
  - NewNews shared the original text instead of the user's edited text.
  - AddPerson ignored the typed name.
  - `[رابط الخبر]` and `[رابط الدعوة]` placeholders were sent to WhatsApp.
- **Missing validation:**
  - The invite flow accepted an empty phone number and code.
  - A correction request could be sent empty.
  - A help request could be submitted empty.
  - Withdrawing a help request had no confirmation.
- **Privacy:**
  - The visit brief shared a health note.
  - Milk kinship counted as mahram based on her brother's word.
- **Layout and data:**
  - The Ihsan category «تمكين» was clipped off-screen.
  - The Travel country label overflowed with real fonts (found only on the real runtime).
  - A great-uncle had the same name as the deceased grandfather.
  - Invented tribe statistics were not labelled as illustrative.
- **Accessibility:**
  - The tree area had role `img` but contained buttons.
  - 10 touch targets were under 24 px.
  - Empty send buttons gave no feedback.

## Round 3: preservation and new screens (2026-11-10), artifact v20
- Added LineageCard and Mahram.
- Five screens had their last content clipped: Circle, Ihsan, Notifications, Wafa, Clan. Their heights were raised.
- Storage audit: there is no persistence anywhere. All state is in memory per screen.

## Round 2: innovation (2026-11-10)
- Five competitors compared: FamilySearch, MyHeritage, Geni, صلة (Sharjah) and شجرة العائلة (AKS).
- 15 ideas were scored. The top three were the brief, the lineage card and the mahram calculator. The brief was built.

## Round 1: expert review (2026-11-10)
The prototype grew from 17 to 23 screens.

- **Fixed:**
  - 14 buttons that didn't work.
  - Self-links.
  - The calendar started on the wrong weekday.
  - The fund was named after the family.
  - Likes were keyed to list position.
- **Restored:** reconnect, the elders' visit rota and confidential help requests.
