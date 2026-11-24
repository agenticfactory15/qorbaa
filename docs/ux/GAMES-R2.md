# Qurba Games, round 2 (issue #71, D-128)

Round 1 is `GAMES-R1.md`. This round adds round modes, a fair session, sound, a results screen whose numbers are kept apart, progress, mastery, achievements, a baseline and a personalised workout. No streaks (D-077).

## 1. Each game's round

| Game | Ability | Mode | Length | Score | Fixed maximum | How it adapts |
|---|---|---|---|---|---|---|
| ذاكرة المواقع `matrix` | memory | fixed trials | up to 12 trials in 90 seconds | points per square remembered | none (adaptive) | one more square after a full trial, one fewer after a miss (2–14) |
| تسلسل الأشكال `seq` | memory | survival | until two misses (at most 14 sequences) in 90 seconds | 25 × length per sequence | none | each sequence repeated grows by one shape |
| عين الصقر `eagle` | attention | fixed trials | up to 15 trials in 90 seconds | points rise as the display time shortens | none (adaptive) | display shortens after a right answer, lengthens a little after a wrong one |
| تحدي الألوان `color` | attention | time attack | 45 seconds of round time | 50 per right answer | none (open) | none: speed and accuracy |
| اكتشف النمط `pattern` | reasoning | progressive levels | up to 10 questions in 60 seconds | 100 + 20 × level | 1900 | each question one level harder |
| تدوير الأشكال `rotate` | reasoning | progressive levels | up to 16 questions in 90 seconds | 60 + up to 60 for speed | 1920 | harder angles after question 6 |

**Total time (#80, D-136).** Every round has one total time, counted on the same clock and shown in the round as a countdown (`role=timer`). When it ends, the round ends and an answer after it is not counted; the result says whether the round was finished, ran out of time or of tries. Rounds are stored with `rules = 2` (migration 035); only those count in scores, champions and challenges.

**Scores (#76, D-135).** The full score is the mean of the three abilities and exists only when all three have one. A «أسرة» is ranked with at least three players with a full score: 0.9 × the mean of its best three + 0.1 × participation (players this Umm al-Qura month ÷ 8 (D-167), at most 1) × 1000. On the champions page (and so for the «أسر») an ability has a score from its first round, as its board shows, so a player shown on all three ability boards has a full score there; «قدراتي» keeps three rounds per ability. A «أسرة» counts its lineage members and anyone without a lineage family whose father is in it (a linked person, or a forefather recorded without a membership); a member's own family is the one with most people in his tree. When no «أسرة» has a result, the page says that three of mine must play the three abilities this month and offers the challenge and invitation flows (owner's reports, 2026-11-24).

The mode and its rule are shown on each game's intro page («الجولة»), and the server keeps the same table (`services/api/src/games/scoring.ts`, `MODE`).

## 2. The session

- One clock: round time runs on `performance.now()` and stops while paused (`activeNow`, `setPaused` in `engines.ts`). Sleeping, the countdown, the 45 seconds and the stimuli all use it, so a pause never costs or gains time.
- Pause: the ⏸ button, the phone locking, another app or tab. The sheet offers «متابعة», «ابدأ من جديد» (not in a challenge) and «أنهِ دون احتساب»; the last two ask first.
- The race at the deadline: an answer carries the round time it was given at; one given after the deadline is not counted, even if its tap beats the timer.
- Answers are not taken while paused.
- HUD: progress or time left, the attempts left (`seq`), the level reached (`matrix`, `seq`), and the sound switch.

## 3. Fair challenges

A challenge is started on the server before its countdown (`POST /api/games/challenges/:id/start`, `POST /api/games/guest/:token/start`). Starting again more than 20 seconds later is refused (`409 challenge_started`), so a relative cannot look at the round, leave and play it again. The 20 seconds cover a reload or a lost connection at the start. A challenge has no «ابدأ من جديد».

## 4. The numbers of a round, kept apart

| Measure | What it is | Shown when |
|---|---|---|
| Accuracy | right answers ÷ answers (full trials ÷ trials in `matrix`, sequences repeated ÷ tried in `seq`) | the round counts answers |
| Share of the maximum | points ÷ the round's highest possible points | only `pattern` and `rotate`, whose maximum is fixed |
| Index 0–1000 | where the score falls among rounds of this game: a rank, never «a percentage». 740 is not «74%» | always |
| Percentile | the same rank in words («أفضل من نحو ٨١٪ من جولات هذه اللعبة») | only once the game has 200 rounds in Qurba; before that the index rests on a starting table and the screen says it is a first estimate |

## 5. Progress

- Against my best: the difference from my previous best; a first round is called the starting point.
- Trend: the last three rounds against the three before them (from six rounds; a change under 40 index points is «متقاربة»).
- Next goal: beat my best (or this score), or reach the next level.
- Mastery per game, from its index after three rounds: مبتدئ (0) · متمرّن (250) · متقن (500) · خبير (750).
- Achievements, for things done and never for days in a row: البداية · المستكشف (all six) · الصورة كاملة (three abilities measured) · المثابر (ten rounds in a game) · متقن · خبير · المنافس (won a challenge with a relative). They are shown in «قدراتي», and new ones on the results screen.

## 6. Baseline and workout

- Baseline: on the first visit, the hub offers «ابدأ التقدير الأولي»: today's workout, one game per ability, about five minutes. The page says the first estimate is approximate and sharpens with play.
- «تمرين اليوم»: one game per ability; the weakest ability first (abilities not yet measured count as weakest); in each ability the game played least recently. The hub says why it starts where it does.

## 7. Sound and motion

Short sine tones made in the browser (no files, no music): right, wrong, a tick in the last five seconds, a level reached, a personal best, the end of a round. Off by the switch in the pause sheet; the choice is kept on this device (`qurba.games.sound`). Audio starts only after the member's own tap. Reduced motion turns off the shake and the countdown animation (the countdown becomes «استعد»).

## 8. Tests

`apps/web/src/__tests__/GamesR2.test.tsx` (clock, paused answers, the deadline race, the pause sheet, a started challenge, the results measures); `services/api/test/games.test.ts` (one start per challenge, measures on submit); `services/api/test/scoring-r2.test.ts` (modes, accuracy, share, mastery, trend, achievements).

## 9. Not done in this round

Checks on a real Android phone and iPhone, and with a hardware keyboard and a screen reader on a device, are still to do by hand.
