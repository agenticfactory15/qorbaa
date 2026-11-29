# ألعاب قُربى (Qurba Games) R1: UX design proposal

| | |
|---|---|
| Status | **Approved 2026-11-15 (D-113 to D-117) and built** (`services/api/src/games`, `apps/web/src/games`, migration 022). Sections 1 and 10 below are the original proposal; the owner's answers are in §0 and in the decision log. |
| Prototype | `prototype/games-r1/index.html` (built from `src.html` by `build.mjs`). One self-contained page; all six games are playable; data is invented and kept in memory only. |
| Reads with | `AGENTS.md`, `docs/product/DECISIONS.md`, `SPEC.md`, `UX-SPEC.md`, `design-system/` |
| Blocking | None. The conflicts in §1 were settled by D-113. |

## 0. The owner's answers (2026-11-15) and what was built

| Question (§10) | Answer | Decision | Built |
|---|---|---|---|
| 1. Exception to D-026 / D-038 | Full exception inside the games, «لأنها منافسة في الخير» | D-113 | Scores, abilities, champions, branches and generations exist **only inside the games**; still no streaks and no daily obligation |
| 2. Formulas | Champions: highest score **and** most improved. Branches: a formula, explained | D-116 | Weekly (Friday 00:00 Riyadh); most improved needs ≥ 3 earlier rounds; branch score `0.7 × mean of the top-5 weekly indices + 0.3 × participation × 1000`, from 3 players, explained in «كيف تُحسب؟» |
| 3. Generations | Age bands | D-116 | الناشئة < 18, الشباب 18–39, الكهول 40–59, الأجداد 60+, from a shared birth year only |
| 4. Navigation | Visible as a tab | D-115 | Bottom bar الرئيسية · الشجرة · انشر · الألعاب · الإحسان; «حسابي» moved to the top bar; a home card for a waiting challenge or the first invitation |
| 5. Ability method | Reverse-engineer Peak / Lumosity | D-114 | Round score → index 0–1000 (population percentile after 200 rounds of a game, a normal starting table before); game index = mean of the best 3 of the last 5; ability = mean of its games after 3 rounds; age-band comparison when the band has ≥ 20 players |
| 6–12 | As recommended; no special treatment for elders or children | D-117 | Results: men verified relatives, women mahrams and women; champions opt-in asked once; guest link 7 days, one round, imported on joining; one inbox item per challenge or congratulation (once a week per pair); category «الألعاب»; game tokens approved |

For a registered recipient, save the challenge and deliver one Qurba inbox notification. Show confirmation and a primary action back to «التحديات». Offer WhatsApp as an optional extra with a preview of the exact message. For a recipient who has not joined, show the guest WhatsApp link as the primary way to share (D-117).

The challenge picker searches eligible relatives by first name, first and father's names, or kinship title. The server matches before applying the result limit, so searching can find relatives outside the initial list. Name visibility, blocks and the recipient's challenge setting still apply.

## 1. Conflicts that need an owner decision first (original proposal, settled by D-113)

| Decision | What it says | Where the games conflict | What this design does to limit it |
|---|---|---|---|
| **D-026** | No gamification: no points, streaks or rankings of who connects more. | Games have scores, persistent ability ratings, weekly champions and challenges. | **No streaks** and no daily obligation anywhere. Scores and ratings exist **only inside the games**, never about صلة, giving, religion, lineage or app use. Champions show **one name per game**, never a full ranked list of people. |
| **D-038** | Final set before coding; «no points, competitions or ranking (D-026)» stays in force. | Family Champions and challenges are competitions. | Competition is opt-in («أظهر اسمي»), friendly (challenges end in «هنّئه» or «اتصل به»), and confined to the games. |
| D-002 | Success = calls, visits, help; never time in app. | Games add screen time. | Sessions are short (≈ 5 min), there is no reminder or streak, and every result screen points outward: challenge a relative, congratulate, call. The metric to watch is relative-to-relative actions (challenges, congratulations, calls after a challenge), not minutes played. |
| D-018 | The app never ranks tribes or families. | «الأسر» (subfamily) comparison. | Shown as **participation and a shared total**, labelled «تصميم مبدئي»; the formula is left to the owner. Option for the owner: drop the subfamily view entirely. |

**Proposed wording for the new decision (for the owner to accept, change or reject):** «ألعاب قُربى مستثناة من D-026 داخل مجال الألعاب فقط: نتائج وقدرات وأبطال أسبوعيون وتحديات بين الأقارب، دون أيام متتالية أو التزام يومي، ودون أي ترتيب للقرابة أو العبادة أو العطاء أو التواصل أو العائلات والقبائل خارج نتائج الألعاب، ومع خصوصية النتائج كإعدادات قُربى نفسها.»

## 2. Design principles

1. **Individual achievement opens a door to a relative.** Every results screen offers «تحدَّ قريبًا بهذه الجولة»; every win or loss offers «هنّئه» or «اتصل به».
2. **Across generations by default.** Relative pickers list «من جيل غير جيلك» first; the champions show one name per game, so a grandfather and a grandson appear side by side.
3. **A way in for relatives who have not joined.** A challenge to an unjoined relative goes by WhatsApp; he plays the same round **without an account**, then sees the existing personal invitation (UX-SPEC §8.1).
4. **No pressure.** No streaks, no daily goal, no countdown to tomorrow, one notification per challenge and no reminders.
5. **Same app.** No new accounts or profiles; Qorbaa's design tokens, nav, privacy audiences and blocks apply unchanged.
6. **Established mechanics only.** The six games use well-known task designs (below); no new rules were invented.

## 3. Where the games live in Qorbaa

| Place | Entry | Notes |
|---|---|---|
| Home (news feed) | A card at the top: first visit «جرّب الألعاب»; a waiting challenge «فهد تحدّاك…»; otherwise a quiet card. «الألعاب» button in the app bar. | No new bottom-nav tab in R1 (§10, question 4). |
| Feed posts | A member may share a best result as a post (opt-in, normal audiences); the champion of the week may share his title. Posts carry «هنّئه» and «تحدَّه». | Nothing is posted automatically. |
| Family page | «أبطال العائلة هذا الأسبوع» section (two to six names) and «كم لعب من العائلة ومن كم جيل». | |
| Relative's page | «تحدَّه في لعبة»; «ألعابه» (his best results if his audience allows, otherwise «نتائج ألعابه خاصة»); the challenges between you. | |
| Tree | From the person card «⋯»: «تحدَّه في لعبة». **No scores, badges or ranks in the tree:** kinship is not a competition. | |
| Inbox | One item per incoming challenge, per congratulation. | Uses the existing inbox and Web Push categories (a new category «الألعاب» the member can switch off). |
| Privacy | «خصوصية نتائجي»: who sees my results and abilities; «أظهر اسمي في أبطال العائلة»; «استقبل التحديات من أقاربي». | |

## 4. Screen inventory

| # | Screen | Purpose | States shown in the prototype |
|---|---|---|---|
| G1 | **Games Hub** (`hub`) | Start a short session, see challenges, abilities, the six games and the week's champions | First visit (how it works, first game suggested); returning; **incomplete round**; **offline**; the six games remain playable while member results load. A slow or failed load offers retry. |
| G2 | **Game introduction** (`intro`) | Goal, ability, duration, three-step how-to, timed or not | First time: «تدرّب أولًا» is primary; returning: «ابدأ» is primary; from a challenge: the challenger's score |
| G3 | **Tutorial** (`play`, mode tutorial) | Two or three easy guided trials with coach notes; never scored | Pause, quit back to the intro, «تدرّب مرة أخرى» |
| G4 | **Gameplay** ×6 (`play`) | The games (§5) with one shared pattern (§6) | Countdown, pause sheet, quit = incomplete, feedback right/wrong |
| G5 | **Results** (`results`) | Score, what it means, comparison with your own earlier rounds, ability effect, the family's best this week, next actions | New best; **first round (no comparison yet)**; **ability not yet computed**; first champions opt-in question; offline (saved locally) |
| G6 | **My Abilities** (`abilities`) | Three abilities on the brand's three rings; trend; games per ability | **Insufficient data** per ability («العب جولتين أخريين…»); who can see them |
| G7 | **Family Champions** (`champions`) | This week: one champion per game with «هنّئه»; subfamilies; generations | **Privacy-restricted** rows («اختار ألا تظهر نتيجته لك»); not opted-in; loading; **error with retry**; offline; subfamily and generation views marked as pending decisions |
| G8 | **Challenge a Relative** (`challengePick` → `challengeGame` → play → `challengeSend`) | Choose a relative (other generations first), a game, play your round, send | Search, no match; joined (inbox + optional WhatsApp); **unjoined** (WhatsApp, preview of what he sees) |
| G9 | **Challenge result** (`compare`) | Both scores on the same round; «هنّئه», «ردّ بتحدٍّ جديد», «اتصل به» | Win, loss, tie; call only when his phone is shared with you |
| G10 | **Guest round** (`guest`) | What an unjoined relative sees from WhatsApp: the challenge, the round, the comparison, then «قبول الدعوة» into the existing invitation | Shows only the challenger's first name and score |
| G11 | **Privacy of results** (`privacy`) | Audience of results and abilities, champions opt-in, receiving challenges | Women's fourth option «المحارم والنساء», the default for them (D-101) |
| — | Context screens (simplified) | Home, family page, relative's page, tree | Show the entry points only |

## 5. The six games (interaction specs)

All rounds are seeded: a challenge replays exactly the same trials for both relatives. Each game produces a **native score** (shown to people) and an **index 0–100** (used only for abilities; the mapping below is a proposal, §10).

| Game | Ability | Established mechanic | Round | Adaptivity | Native score shown | Index (proposed) |
|---|---|---|---|---|---|---|
| **ذاكرة المواقع** Memory Matrix | Memory | Visuo-spatial recall grid (Lumosity Memory Matrix) | 12 trials; tiles lit 1.2 s (tutorial 1.8 s) | All correct → +1 tile; any wrong tap ends the trial, reveals the missed tiles, −1 tile (min 3). Grid 3×3 → 6×6 as tiles grow | Tiles recalled; best level completed | (best level − 2) / 10 |
| **تسلسل الأشكال** Sequence Recall | Memory | Simon / Corsi span with four labelled shapes | Starts at 3; two lives | Correct → +1; wrong → lose a life, new sequence of the same length | Longest sequence | (span − 2) / 8 |
| **عين الصقر** Eagle Eye | Attention | Useful-field-of-view task (Eagle Eye / Birdwatching): centre identification + peripheral localisation, then a mask | 15 trials; display starts 450 ms (tutorial 900 ms); distractors from trial 4 | Both right → −40 ms (min 100); wrong → +40 ms (max 800) | Correct of 15; fastest correct display | from fastest display, 500 → 20, 100 → 100 |
| **تحدي الألوان** Color Challenge | Attention | Colour–word match (Stroop / Color Match) | 45 s; yes/no; ← → keys | Fixed | Correct answers; accuracy | (correct − 5) / 35 × 80 + 20 |
| **اكتشف النمط** Pattern Detective | Reasoning | Series completion (what comes next), 4 options | 10 items, untimed, ordered by difficulty (alternation, counting, rotation, size, 3-cycles, combined rules) | Fixed ladder | Correct of 10; time | correct × 10 |
| **تدوير الأشكال** Shape Rotation | Reasoning | Mental rotation, same vs mirror (Shepard–Metzler with pentominoes) | 16 trials; 90°/180°/270°, then 60°/120°/240° | Angle set widens after trial 6 | Correct of 16; mean answer time | correct / 16 |

Notes per game:
- **Memory Matrix:** order of taps never matters; correct taps show a tick, wrong a cross (never colour alone).
- **Sequence Recall:** shapes carry names under them and are announced to screen readers as they light, so the game does not depend on colour or sight of motion alone.
- **Eagle Eye:** the two centre letters are «ب» and «ت» (same shape, different dots), an Arabic-native version of the centre task.
- **Color Challenge:** depends on telling three colours apart; it uses a proposed CVD-checked trio on a card that stays light in both themes (§9). Players who cannot tell colours apart can skip it; their attention ability then comes from Eagle Eye only.
- **Pattern Detective:** each cell has a text description for screen readers («٣ مثلث مفرّغ»).

## 6. One gameplay pattern for all six

- **Before:** intro → optional tutorial → «٣، ٢، ١» (reduced motion: «استعد» only).
- **During:** top bar = ✕ (pause), game name, progress (trials) or a gold time bar (timed game), counter; the board in the middle; large answer buttons at the bottom (≥ 64 px for yes/no).
- **Feedback:** a short pill «صحيح» / «ليس هذا» plus tick or cross; a light shake on errors (off with reduced motion); every feedback is also announced (`aria-live`). No sound by default.
- **Pause:** ✕ pauses timers and flashes; sheet «متابعة» / «أنهِ الجولة». Quitting = the round does not count; the hub then shows «لم تكتمل جولتك» with «العب من جديد» / «تجاهل»; a short session keeps its progress.
- **After:** results (G5). Nothing is posted or sent without a tap.
- **Offline:** games play offline; results are stored on the device and sent later; challenges and champions say they need a connection.

## 7. Social layer

- **Challenges are asynchronous** (no live play in R1): you play, then send; he plays the same seeded round any time within 7 days (proposed). One inbox notification, **no reminders**. Results: both scores, then «هنّئه», «ردّ بتحدٍّ جديد», «اتصل به».
- **Unjoined relatives:** WhatsApp message with a link (text editable, keeps the link). The guest round needs no account; the guest sees only the challenger's first name and score; nothing about the guest is stored unless he joins through the existing personal invitation. This uses the tree's invitation, so a challenge is a friendly first step into Qorbaa.
- **Congratulations** («هنّئه») send one inbox item; once per person per week.
- **Champions:** one name per game per week, only among those who opted in and whose results the viewer may see; reset every Friday (proposed). No full lists, no «you are 7th».
- **Short session:** three games, one per ability, about five minutes, whenever the member wants; it never expires or counts days.

## 8. Privacy (unchanged Qorbaa rules applied to games)

- Results and abilities follow a new per-member audience «من يرى نتائج ألعابي؟» with Qorbaa's existing values: أقاربي الموثقون · أقاربي المقرّبون · المحارم والنساء (women only) · أنا فقط. **Women default to «المحارم والنساء»** (consistent with D-101); men's default is a pending decision (§10).
- Blocks hide everything both ways (D-046). Unregistered persons have no results.
- Champions are opt-in («أظهر اسمي»), asked once on the first results screen, changeable later.
- A champion the viewer may not see appears as a locked row («اختار ألا تظهر نتيجته لك»), never with his name.
- Nothing from the games appears in the tree, lineage cards, the family statistics or kinship titles.
- Analytics follow D-098/D-103 (no personal data).

## 9. Components and design-system notes

**Reusable components (in the prototype):** game card (art, name, best), ability dot and rings, session strip, challenge row, relative chip (joined / unjoined dashed), game HUD (pause, title, progress or time bar, counter), coach bubble, feedback pill, countdown overlay, pause sheet, answer pair (نعم/لا, نفس الشكل/معكوس), results hero (big number + meaning), own-history bars, versus panel, champion row with «هنّئه», locked privacy row, info and offline banners, skeletons, share sheet with audience, WhatsApp preview bubble.

**Design system:** everything uses `packages/tokens` (colours, fonts, radii, spacing). Two **proposed additions** need approval:
1. **Game colours** for Color Challenge: red, blue and amber chosen to stay distinguishable for common colour-vision deficiencies, on a card fixed to the light surface in both themes (`--g-red`, `--g-blue`, `--g-yellow`, `--g-card`).
2. **Ability colours = the logo's three rings** (memory = primary inner ring, attention = kin middle ring, reasoning = gold outer ring). `kin` is today «logo only»; using it for the attention ring extends its use.

**Accessibility states:** WCAG 2.1 AA targets (≥ 48 px, answer buttons ≥ 64 px), RTL, Arabic-Indic digits, labels on every grid cell and option, live announcements, keyboard for yes/no games, reduced motion respected, colour never the only signal, untimed games say so on the intro; axe reports 0 violations on the hub, abilities, champions, challenge and privacy screens.

## 10. Unresolved product decisions (original list; all answered, see §0)

1. **The exception to D-026 and D-038** (§1). Nothing here can be built before it.
2. **Leaderboard formulas** for champions and for subfamilies (best score, average of top N, participation-weighted…), and whether subfamily comparison exists at all (D-018).
3. **Generation grouping:** by age bands or by generation in the tree; how unknown birth years are handled.
4. **Navigation:** games reached from Home and pages only (as designed) or a fourth bottom tab.
5. **Ability rating method:** the index mappings in §5, how many recent rounds count, decay, and whether to show 0–100.
6. **Default audience of results for men** (verified relatives vs close relatives vs only me) and whether the champions opt-in defaults to on.
7. **Elder accommodations:** whether a «وقت أطول» setting (longer display, no timer) is allowed, given that it changes comparability with others.
8. **Children:** earlier owner answer says minors are not treated differently; confirm this for public champions.
9. **Guest play limits:** how many guest rounds per link, link lifetime (proposed 7 days), and whether a guest's result is kept if he joins.
10. **Notifications:** a new inbox/push category «الألعاب», and the weekly «أبطال العائلة» summary post (proposed: only if the champion chooses to share).
11. **Design tokens:** approve the game colour trio and the use of `kin` for the attention ring (§9).
12. **Content of game art and names:** final Arabic names are as requested; confirm «عين الصقر» letters ب/ت and the shape set.

## 11. Prototype

- Open `prototype/games-r1/index.html` (rebuild with `node prototype/games-r1/build.mjs` after `pnpm --filter @qurba/tokens build`).
- The **review panel** jumps to any screen, switches first visit / returning, and turns on offline, loading, champions error, privacy-restricted results and an incomplete round. «العب مباشرة» opens any game.
- Checked in a phone-size browser: all six games played to the end in tutorial and scored modes; no horizontal overflow; axe 0 violations on the main screens. Fonts fall back to system fonts where Google Fonts are unreachable.
- Separate from `prototype/project/` (the Design artifact) on purpose: this is a proposal, not the reference prototype.
