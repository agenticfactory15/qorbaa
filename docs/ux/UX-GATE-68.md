# UX release gate #68: item by item (2026-11-18)

Re-scoped by the owner on 2026-11-18 as a gate for the current release (D-145). Each item: **works** (built earlier and checked again), **fixed**, **improved** (in this release), or **excluded** (by a later decision). Evidence: the tests named, and the phone checks at 360 and 390 px with synthetic data (`docs/quality/` screenshots of the release run). Nothing here changes permissions, lineage, privacy or game rules.

| # | Item | Outcome | Where / evidence |
|---|---|---|---|
| 1, 2 | Account recovery | **Works, honestly gated.** «نسيت كلمة المرور» appears only when the server reports a mail service (`GET /api/auth/methods`); otherwise the screen says recovery by email is not enabled and offers only real ways in (Google if configured). Recovery link request, use and expiry: `services/api/test/recovery.test.ts`. External dependency: the mail provider (not enabled without the owner's approval) | `auth/AuthScreens.tsx` |
| 3 | Going back in joining without losing input or duplicating lineage | Works (D-123) | `join/JoinFlow.tsx`, `join.test.ts` |
| 4, 5, 6, 20, 21 | Finding the family and joining | Works: edit names and search again, tribe shown for each family, a new family only when none fits, each step says what happens next | `JoinFlow.tsx`, web `Join*.test.tsx` |
| 7, 8 | Required and optional fields; only enabled sign-in ways | Works | `AuthScreens.tsx` (methods) |
| 10 | Loading, network failure, retry | Works on the main actions (feed, timeline, fund, imports): busy state, one request at a time, failure says nothing changed | earlier PRs, `ImportScreen.test.tsx` |
| 11 | Privacy saving | Works: saved on the tap, result shown beside the setting (D-123 (5)) | `privacy/` |
| 12, 13 | Gathering form | **Improved:** the short form first; the poll and now the narrowing by city, men or women and age are folded («تضييق الدعوة»), opened when already set. Title error at the field with focus (13, works) | `gatherings/Gatherings.tsx`, `Gatherings.test.tsx` |
| 14, 27 | Home and tour | Works: home redesigned by D-124/D-125; six-step tour, skippable and replayable (D-123 (3)) | `frame/Tour.tsx` |
| 15, 16 | News time; WhatsApp share text | Works | `feed/` |
| 17, 29 | Privacy rows | Works (D-123 (5)) | `privacy/` |
| 18 | Unsent writing | Works: leaving with unsent text asks first; nothing stored on the device (D-123 (4)) | `frame/useLeaveGuard.ts` |
| 19 | Secondary text, contrast, 200% text | Works; rechecked on the new screens of this release at 200% text | design-system check, phone run |
| 22, 23 | Ancestor field labels; «لا أعرف قبيلتها» vs «ليست لها قبيلة» | Works | `JoinFlow.tsx` |
| 24, 28 | Button names, reasons beside fields, news icons | Works | earlier PRs |
| 26 | «النساء» is a display filter | Works | tree |
| 30 | Family fund vs direct help | Works: Ihsan redesign approved and built (D-124) | `ihsan/` |
| 31, 32 | Games start first, stats under «المزيد», pause icon | Works (D-123 (6)); the total time per game is new in D-136 (owner's #80) | `games/` |
| 36 | Consistent sizes, no horizontal overflow | Checked on every new screen of this release at 360/390 px | phone run |
| 37 | Public page | Works | `auth/` welcome |
| 9, 33, 34 | Tree navigation and toolbar | In #83 (D-138): descendants view, fold/open branches, «أقاربه» | `TreeKin.test.tsx` |
| 25 | Far kinship in words | Works (D-123 (2)); no engine change | — |

## New screens of this release, checked on a phone

«تعديلاتي» (#86), moderation counts (#88), «أقاربه» and the descendants tree (#83), the biography card (#84), family numbers (#85), WhatsApp links and the booklet (#87), Excel import (#82), game timer (#80) and scores (#76). Secondary content sits behind «المزيد», «تفاصيل» or a folded section; each page keeps one main action.

## Limits

- Real phones (iOS Safari, Android Chrome) are still to be tried by the owner; the checks here are a headless browser at phone sizes.
- Email recovery stays off until a mail provider is approved.
