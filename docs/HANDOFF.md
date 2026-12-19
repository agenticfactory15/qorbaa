# Handoff: where the work stands (read this at the start of every new session)

## START HERE (entry point for every new session or agent)

1. **Rules:** read `AGENTS.md`, then `CLAUDE.md`. They are binding.
2. **Family apps R1 and #234** (active programme, frozen for handover on 2026-12-10): read **§0 of [`HANDOFF-FAMILY-APPS-R1.md`](HANDOFF-FAMILY-APPS-R1.md)**, then only the section for your task:
   - §1: state of record (PRs, branches, SHAs);
   - §2: where each authoritative document lives;
   - §3: test environment and evidence;
   - §4: status of every work package;
   - §5: the recommended first assignment (WP2 part 3);
   - §6: unresolved owner decisions.
3. **Product-wide regression and baseline:** [Testing §6](quality/TESTING.md#6-product-wide-regression-entry-point) and the 2026-12-09 section below.
4. **Older history:** the sections below; read them only when a task touches that area.

Summary: Integrated R1 release candidate is consolidated on branch `integration/family-apps-r1` (migrations `063–073`, covering `#240–#255` plus owner decisions `U-1..U-8`, `D-280..D-288`, complete `GAP-R5` / `#223` Stages 2–5, E3 consolidation, `U-4` security review & remediation, DB upgrade `001–062 -> 063–073`, 100k GEDCOM benchmark, Chromium Playwright/axe/`U-8` SW verification, and [FAMILY-APPS-INFRA-PLAN.md](operations/FAMILY-APPS-INFRA-PLAN.md)). Nothing is merged to `main` or deployed to production; remaining release gates are physical iOS/Android device verification (`U-2`), Codex verification (`U-4`), and owner-authorized merge/cutover (`U-3`, `U-6`).

## 2026-12-19 · Join limits, moderator fixes a hidden woman's links, more data-quality checks (D-314, D-315, #304, #305, branch `fix/join-limits`)

- Join: `LOOKUP_LIMIT` (200/h per connection) for `join/tribes`, `join/families` and the same-name check; `MATCH_LIMIT` 20→40/h. Test `join-limits.test.ts`. New message in `apps/web/src/join/api.ts`.
- #304: `RelationFixService` lists a hidden woman's link to a family moderator as «كريمة من العائلة» (`personId: ''`, `anonymous: true`) and lets him undo it. The old relation-fix case was adjusted with a D-273 comment.
- #305: new quality codes `two_fathers`, `mother_not_wife`, `no_mother`, `status_unknown_old`, `no_family` in `tree-data.service.ts` and `DataQuality.tsx`. Test 2b in `imports-quality-export.test.ts`.
- Not checked: a real phone, real data.

## 2026-12-19 · «علاقاته»: undo a wrong link, end a marriage (D-313, branch `feat/relation-fix`)

- Owner report: a son added to the wrong mother could not be corrected; only «حذف الشخص» existed. Every link kind lacked a correction.
- Server: `services/api/src/persons/relation-fix.service.ts`. Member routes `GET /api/persons/:id/relations`, `POST …/relations/:rel/remove` and `POST …/relations/:rel/end`; console routes under `/api/admin/families/:family/people/:person/relations`. `RelativesService.moderatedFamilyOf` is no longer private. New inbox kind `relation_fixed`.
- Web: `apps/web/src/tree/RelationsFix.tsx` in `FactsSheet` (member and console).
- Tests: `relation-fix.test.ts` (permissions, moderator, creator, marriage end, disputed, D-101 hidden woman, console) and `RelationsFixD313.test.tsx`.
- Behaviour to know: after a divorce the man no longer sees his ex-wife (D-101), so her link is out of his reach. A moderator who is her mahram, or the platform admin from the console, can still reach it.
- Not checked: the screens on a real phone.
## 2026-12-18 · App wizard names the family the admin chose (D-312, branch `fix/admin-wizard-family-name`)

- Owner report: «أنشئ تطبيق العائلة» from «العائلات» opened the wizard titled with «العائلة», not the chosen family. The app was already saved to the right family (the link carries `groupId`, and the server checks the platform admin against it); only the name was missing, because `GET /api/groups/:id` refuses a non-member.
- Fix: `GET /api/family-apps/:groupId/family` (same check as the draft), used by `AppWizard` as the fallback; the wizard shows «العائلة: …».
- Tests: `AdminWizardFamilyD312.test.tsx` (fails without the fix), `admin-people.test.ts` D-312 case (admin of a family he is not in: 200; member 403; signed out 401; bad id 404).
- Not checked: the live wizard in the owner's browser after deploy.

## 2026-12-18 · Error number, key flows in PostHog, notification sends visible (D-311, branch `claude/project-thread-xsyhax`, combined draft PR)

- **Owner's asks (2026-12-18):** messages arrive with no notification while his test notification works; all important events and problems should reach PostHog before customers do; each key service followed with a funnel; an error number customers can give him. Server steps go in their own PR, the rest in one.
- **Includes PR #281 (D-300) without its Dockerfile change** (merged into this branch; the release label is a separate PR). Close #281 once this merges (owner's yes).
- **Error number:** `services/api/src/observability/error-ref.ts` (`x-error-ref`, `error_ref` on every record); web `frame/error-ref.ts`, `frame/ErrorRefBar.tsx` (mounted in `main.tsx`), `error-capture.ts`/`analytics.ts` (server errors always; app errors only with our own frames).
- **Flows:** `observability/flows.ts` (route → flow/step), called from `request-log.ts`; the error word comes from `error-filter.ts` (`WorkContext.errorCode`). `analytics.ts` gained `trackSystem` and a test sink. Web `add_relative_step` in `TreeActions.tsx`.
- **Notifications:** `push.service.ts`: `tick()` (no overlap, stall warning, heartbeat, stuck-queue warning), send timeout 10 s, `push_outcome` per row, gone family-app devices = no device, `health()`, `testPath()`/`testPathResult()`; routes `admin/push/health`, `admin/push/test-path(/:id)`; web `moderation/PushHealth.tsx` in the «التنبيهات» tab. `adoption()` and `drain()` answers are unchanged (existing tests check their exact keys).
- **Tests:** `services/api/test/d311-error-ref-and-flows.test.ts` and `d311-push-worker.test.ts` (no database, never skip), `d311-push-path.test.ts` (database), `apps/web/src/__tests__/ErrorRefD311.test.tsx`. No local run (no `node_modules`); CI is the evidence.
- **Not verified:** the actual cause of the owner's missing message notifications. After deployment: the admin «التنبيهات» tab shows the reasons, and «جرّب مسار الرسائل على جهازي» shows whether the worker sends. Funnels, dashboard and the three alerts are created in PostHog after deployment with the owner's yes.

## 2026-12-17 · Admin families page: four-part names, person details, family app (D-310, branch `claude/project-thread-iuva5d`, built on `claude/project-thread-trrwdz`)

- Renumbered from D-307 to D-310 on 2026-12-18 when merging #296, which had already used D-307 (D-308 is #298, D-309 is #295).
- **Server:** new `moderation/admin-people.service.ts` (`AdminPeopleService`, in `ModerationModule`). `adminNameChains` walks the confirmed father line (up to the fifth ancestor) and continues with the last person's typed `ancestor_names`; the family name is `person_name.family`, else the active lineage family. `GET /api/admin/families` adds `fullName` to each moderator plus `app` (summary or null) and `appsEnabled`; the family search adds `fullName` to each row; new `GET /api/admin/families/:family/people/:person/details` (step-up, `requireAdminFamilyPerson`, audited `admin.person_view`). `moderation.service.ts` is untouched (decoration happens in the controller) to stay clear of PR #292.
- **Web (`moderation/FamilyMaintenance.tsx`):** names in the moderators list and the search are `link-btn` buttons opening `PersonDetailsPanel` (facts, account, moderator, actions: edit facts, add/end moderator, suspend/restore, reset, remove). New `FamilyAppAdmin` (console or wizard link, suspend/resume, entitlement select; reason ≥ 3 and confirmation) calling the existing `PUT /api/admin/family-apps/:appId/entitlement`. The old raw-id suspend form in `Moderation.tsx` stays.
- **Tests:** new `services/api/test/admin-people.test.ts` and `apps/web/src/__tests__/AdminPersonDetails.test.tsx`; `moderation.test.ts` search expectations gained `fullName`; one `Moderation.test.tsx` assertion now reads the row (`closest('p')`) because the name is a button.
- **Not verified:** not run locally (no `node_modules`, no Postgres); CI is the evidence. Merge after #294 and #296; #292 edits the same search tests and may need `fullName` added on rebase.
## 2026-12-18 · «جودة البيانات»: his own entries outside his tree told apart and editable (D-307, same branch and PR #296)

- **Server (`tree/tree-data.service.ts`):** the `not_connected` lines carry `nasab` (fathers he entered himself, up to three, then `person_name.ancestor_names`), `detail` (link to a person of his tree, family, import file) and `edit: true` for entries not joined; every issue now carries `gender`. The old `href: '/confirmations'` (never shown) is gone.
- **Facts (`persons/relatives.service.ts`, `persons/persons.ts`):** `factsAccess` falls back to `ownApartEntry` (only he entered it, not joined, not removed, not connected) when the usual access answers 404; `familyConnection`/`familyLeave` are not offered for such an entry. Saves still pass `gov.gate` (a stricter family policy refuses with `governance_scope`).
- **Web (`tree/DataQuality.tsx`):** «عدّل» opens `FactsSheet` on the page; «افتح الاستيراد» stays.
- **Tests:** `test/added-relatives-visible.test.ts` (D-307 case: nasab, link, a father entered by someone else never named, facts open and save for him, 404 for others); `apps/web/src/__tests__/ImportsQualityExport.test.tsx` (the list and the editor).
- **Not verified:** no local run (no install, no DB); CI is the evidence. Real data not seen.

## 2026-12-17 · People the member added stay visible; already-linked shows the person; admin search widened (D-306, branch `claude/project-thread-trrwdz`, built on `claude/project-thread-qlrhg0`)

- **Scope (`access/scope-check.ts`):** two new rules: a person whose `person_record.created_by` is the viewer's account, and a child whose mother is in the viewer's lineage family. `test/scope-check-equivalence.test.ts` oracle gained the mother rule; its fake pool answers no rows for the `created_by` query.
- **Cross-tree (`persons/limited-relatives.ts`):** a remote person the viewer created, or joined by a link his account created, is listed however far (title «قريب أضفته / قريبة أضفتها» when none); D-101 naming unchanged.
- **«مسجّلة من قبل» (`relatives.service.ts` `alreadyLinked`):** every `relative_already_linked` carries `personId` and `restricted` when the member may open that person; web `AddRelativeSheet` shows the person with «افتح بطاقته» (new `onOpen` prop, wired in `TreeScreen`).
- **Admin search (`moderation.service.ts`):** also people joined to a member by a confirmed parent/marriage link (limited links included) but kept in another family or tree: `outside`, `elsewhere`, `family`. `FamilyMaintenance` shows «من عائلة …» and no management buttons for them.
- **Tests:** new `services/api/test/added-relatives-visible.test.ts` (the owner's exact steps: daughter, two children, husband from the same family, new or already recorded in another tree; mother rule; creator rule; cross-tree creator; admin search). Updated `cross-family.test.ts` (already-linked body) and `moderation.test.ts` (a member's daughter in another family is now found, marked `elsewhere`).
- **Not verified:** the owner's own data (no database access), so which path hid his children is not confirmed; tests were not run locally (no `node_modules`, no Postgres here); CI is the evidence.
## 2026-12-18 · The family app as one path of three steps (D-308, branch `claude/project-thread-a9oer4`, stacked on D-309)

- Owner report: the founder screen after creating the family had many options; saving a sign-in by email led to «أكمل بياناتك» and nothing led back to publishing. Cause: the started screen's state lived only in memory, `ChooseSignIn` offered a primary «أكمل بياناتك», and linking Google always returned to `/account`.
- Built (draft PR, based on PR #295's branch `claude/project-thread-m7lo39`; merge #295 first, then this one):
  - `family-apps/FoundingSteps.tsx`: `AppStepsList`, `AppSteps` (sign-in saved in place, then publish as the one primary action; D-295 (1) order kept), `FoundingStartPage` at `/family-app/start`.
  - `family-apps/AppResumeBanner.tsx` on home, «حسابي» and `/profile/complete`, shown only when this device has the mark `qurba.appPending` and the server says the app is unpublished.
  - `ChooseSignIn` takes `onSaved` and `returnTo`; the API accepts `returnTo=/family-app/start` for `mode=link` only (`FOUNDING_RETURN_PATH`), re-checked at the callback.
  - Wizard: name and address first, blockers at their fields, unpublished edits kept in `localStorage` (`qurba.wizardEdits`, seven days) and offered back; publishing clears them and the mark. «مبروك» has an optional profile link.
  - PostHog: `founding_step` with `step` = `sign_in`, `sign_in_saved`, `publish`, `later`.
- Tests: `apps/web/src/__tests__/FoundingStepsD308.test.tsx` (new), `services/api/test/auth.test.ts` (link return to the founding steps, foreign addresses refused). The D-273 acceptance tests in `RecoveryFounder.test.tsx` are unedited.
- Not verified locally: dependencies are not installed in this session, so no test or typecheck was run here; CI runs them. Not checked on a real phone.

## 2026-12-17 · Sign-in opens the app, not «حسابي» (D-309, branch `claude/project-thread-m7lo39`)

- Renumbered from D-305 to D-309 on 2026-12-18 when merging main: #294 had already taken D-305 (D-306–D-308 are #296–#298).
- Owner report from his Android phone: after choosing his account in Google, Qorbaa showed «an email page» instead of signing him in. Cause: the Google callback always redirected a successful sign-in to `/account` (the sign-in-methods page: email, password, «أرسل رابط التأكيد من جديد» since D-301 turned mail on). PostHog showed his `/sign-in` → `/account` 23 seconds later on the same account. Not a Dec 16 regression in the redirect itself; the D-301 mail controls made the page read as an email page.
- Fix: `googleCallback` sends a signed-in member to `/` or to the `/i/…` or `/f/…` address the sign-in started from (new HttpOnly cookie `qurba_oauth_return`, path `/api/auth/google`, ten minutes, re-checked with `familyReturnPath` at the callback). `redeemFamily` signs in to `/` in the family app. The web password sign-in and the general-session handoff land on `/` too. Link mode and every error path are unchanged, except that a signed-out `not_linked`/`cancelled` keeps `returnTo` on `/sign-in`.
- Tests: `services/api/test/auth.test.ts` (sign-in → `/`; return to `/i/…`; foreign, protocol-relative and `/account` addresses refused, a forged return cookie refused; `not_linked` keeps `returnTo`), `r1-remediation-implementation.test.ts` (family-app sign-in with no invitation → `/`), `apps/web/src/__tests__/SignInLanding.test.tsx` (password sign-in → `/` or the invitation; the Google button carries `returnTo`), which fails without the fix.
- Not verified: the real Google round trip on a phone (needs production); production logs and the database were not available, so whether his session cookie was saved could only be inferred from PostHog.
## 2026-12-17 · Tree shows edits at once; adding a son under a known father (D-305, branch `claude/project-thread-qlrhg0`)

- **Tree not updating after an edit:** «ليست من هذه العائلة؟ غيّر العائلة» in `FactsSheet` saved the leave but never told `TreeScreen`; it now calls the new `onChanged`. `TreeScreen.load` keeps only the newest answer (a counter), and the person, «الجدد» and the drawn/list branch (`BranchView` `stamp`) are read again on `visibilitychange`/`pageshow` (quiet: no scroll, no error screen).
- **Family not in Qorbaa:** `RelativeFamilyMatch` takes `onSaveFamilyName`; when the search finds no family it offers «احفظ «…» اسمًا للعائلة», which saves `names.family` through the editor's normal `PUT /facts` (`submit(null, family)`).
- **Adding a son («له والد أو والدة مسجّلة» and «يطلب اسم الأب»):** the web never sends the known father's name for a son, so the server matched any same-named man in the family. `relatives.service.ts` now puts the known father's given name in `typed` when nothing was typed and the parents are known (child: the node and the other parent; sibling: the shared father and mother), and `matchRelative` takes `parents` and skips any candidate with another non-disputed parent of the same gender. Cross-family requests (D-293) now carry that father's name too.
- **Tests:** `services/api/test/relatives-known-parent.test.ts` (5, all fail on the old code, the first with the owner's exact error) and `apps/web/src/__tests__/TreeRefreshAfterEdit.test.tsx` (3, all fail on the old code).
- **Not verified:** the owner's own data (no database access); on a real phone, the refresh on return to the app.

## 2026-12-17 · No maximum on family moderators (D-304, branch `claude/project-thread-xypktr`)

- The owner removed the D-299 default of five moderators per family. `ModeratorsService` no longer has `MAX_MODERATORS` or the `moderators_full` refusal, and `GET /api/families/:id/moderators` no longer returns `max`. The web section «مشرفو العائلة» always offers the add search to a moderator and says only how many moderators there are; the admin confirmation no longer says «خمسة على الأكثر». No migration: the limit was never in the database.
- Unchanged: eligibility, «never the last», super-admin add/remove, audit, inbox notices, first decision wins.
- Found while doing this: `holders()` filters `starts <= now()`, and `now()` is the transaction's start time. Two adds at the same moment can each miss the other's new row even though the family row is locked. That is why the old test «two adds at four reach exactly five» sometimes got [200, 200]. With no maximum the only remaining effect is that adding the same member twice at the same moment may answer with a server error instead of `already_moderator`; the unique index still prevents a duplicate. Not changed here (owner asked to keep everything else as it is); a fix would be `statement_timestamp()` or locking before the transaction reads the clock.
- Tests: `services/api/test/multi-moderators.test.ts` (a sixth moderator is added; two adds at once past five both succeed), `apps/web/src/__tests__/FamilyModerators.test.tsx` (six moderators, the add search shown, no limit text). Not run locally (dependencies not installed in this session); CI runs both suites.

## 2026-12-17 · Personal invitation check: «الاسم الأول», a question on more than one word, ten tries (D-303, branch `claude/project-thread-bfimiv`)

- Field label «الاسم الأول لـ<relative> للتحقق» in `invite/InviteFlow.tsx` (qorbaa.com) and `member/MemberJourney.tsx` (family apps); still matches the deployment browser check (`/اسم.*والدك للتحقق/`).
- More than one word after `normalizeName` (so «عبد الله» is one) asks «نعم، هذا هو الاسم الأول» / «أعدّل الاسم» before anything is sent (`invite/firstName.ts`).
- `MAX_ATTEMPTS` 3 → 10 in `services/api/src/invites/invites.service.ts`; API tests updated; new web test `InviteFirstNameD303.test.tsx`.
- Public family link and name search (`join/JoinFlow.tsx`, family-app challenge in `MemberJourney.tsx`): the same one-word question (owner's yes, 2026-12-17); their tries (D-296) unchanged.
- Tests: not run locally (no dependencies installed in this session); CI on the PR is the evidence.
## 2026-12-17 · Name search without «بن» (owner's note, branch `claude/project-thread-9ef8aa`)

- **Owner:** searching needed «بن» between the names. Now «محمد عبدالله» and «محمد بن عبدالله» are the same search; «بن»، «بنت»، «ابن»، «ابنة» are dropped wherever they are typed. Extends D-068 («فهد بن سعد» still works); no new decision.
- **Shared rule:** `lineageMatches` and `splitLineageName` in `@qurba/arabic`. Each typed word begins the person's name, father, grandfather... in order («سل خا» finds «سلمان بن خالد»); words past the known lineage are not held against the match; the last words may be the family name.
- **Searches covered:**
  - Tree search `/api/tree/search` (tree screen, merge «هو نفسه», milk mother, print root, «ذكرى»): was broken without «بن»; now compares the whole lineage, not only the father.
  - Super admin family people search (`adminSearchFamily`): worked without «بن» but found nobody when «بن» was typed.
  - Import and founding file search (`fileMatcher`): «ابن» was not dropped and «عبد الله» typed in two words never matched.
  - Already fine, unchanged: messages recipients (first name only) and the games relatives search.
- **Copy:** the tree search placeholder and hint now show «فهد سعد».
- **Tests:** `packages/arabic` (new `lineageMatches` cases), `tree.test.ts`, `moderation.test.ts`, `imports.test.ts`. Run in CI; not run locally (dependencies not installed in this session).
## 2026-12-17 · Family link, notification retry and push delivery (D-302, branch `claude/project-thread-xsyhax`)

- **Install screen:** `Root.tsx` routes the bare family address to the journey for a mandatory family even when the device was welcomed; `MemberJourney.tsx` keeps a signed-in member in the browser on the install screen (mandatory families only). Optional families are unchanged.
- **Retry:** `PushDenied.retry` always calls `enableDeviceLocalPush` (which asks the permission); `PushRevoked` «فعّلتها» asks too. Mandatory push-denied: «كيف أفعّلها؟» first, general Qorbaa as a quiet link. `parts.tsx` `SettingsSteps` names Chrome's site settings on Android.
- **Delivery fault (server):** `PushService.subscribe` sets `account.selected_app_id` to the family app when it is empty. Before this, a member of one family app never had it set (only `ChooseApp` and the «اختر هذا التطبيق تطبيقًا أساسيًا» button set it), so `deliveryContext` returned no app and every family-app device was skipped as `no_device`. Existing members heal when the app next opens with permission granted (`syncPushRegistration` subscribes again).
- **Other Android browsers (Edge report, approved by the owner):** `isAndroidOtherBrowser()` in `push.ts`; `ChromeAdvice` in `parts.tsx` on the install, push-denied and push-fail screens; `SettingsSteps` has steps for another browser; the push-denied retry says «سمحتَ بالإشعارات، لكن تعذّر تسجيل جوالك…» when the permission was allowed but the subscription failed. PostHog showed both of the owner's attempts on 2026-12-17 came from Edge (EdgA/159).
- **Samsung Internet (owner report 2026-12-17 evening, approved):** `androidBrowser()` and `chromeIntentUrl()` in `push.ts`; the install line (`installHint`) and `InstallSteps` in `MemberJourney.tsx` name Samsung's ≡ menu at the bottom and Edge's ⋯ menu; `ChromeAdvice` adds «افتح الرابط في Chrome» (an Android intent link with the same address as fallback); `family_app_step` now carries `browser` and `install_prompt`. PostHog showed a Samsung Internet 31 phone reach the install screen at 18:56 Riyadh with nothing after. Not tried on a real Samsung or Edge phone: the menu names in their Arabic interfaces and the Chrome link are unverified. Tests: `MemberInstallSamsungD302.test.tsx`.
- **Tests:** `apps/web/src/__tests__/MemberInstallPushD302.test.tsx`, `services/api/test/d302-family-push-delivery.test.ts`. Not run locally (no `node_modules` in the session); CI runs both suites.
- **Not verified:** a real Android phone (install, removal, a blocked address in Chrome), and production data (how many members have an empty `selected_app_id`).
- **Remaining cases where no push is sent (by design or setup):** permission denied or blocked on the phone (no subscription exists); category turned off in «الإشعارات»; account not active; family app not published or its entitlement ended, or `FAMILY_APPS_ENABLED` off; announcement to a member no longer in the family; a member's own actions; messages from someone he blocked; session revoked or not seen for 90 days; the push service answered 404/410 (device removed; needs a new subscription); missing VAPID keys or `PUSH_WORKER` off.
## 2026-12-16 · Production errors and structured logs (D-300, branch `claude/project-thread-i2ekpy`, draft PR)

- Audit 2026-12-15 P3 items 1 and 5. API: `services/api/src/observability/` (one logger, scrubber, request id middleware with `x-request-id`, global exception filter, Nest log bridge, `runOperation` for background jobs). Web: `apps/web/src/frame/error-capture.ts`, installed from `main.tsx`, through `frame/analytics.ts`. Fields and what is sent: `docs/operations/POSTHOG.md` § Errors and logs.
- Tests (no database needed, never skip): `services/api/test/observability-{scrub,fields,lint}.test.ts`, `apps/web/src/__tests__/ErrorCapture.test.ts`. The test app in `test/helpers.ts` now applies the same filter and middleware as `main.ts`; all 99 API test files (661 tests) and 111 web test files pass on Linux with PostgreSQL 16.
- **Server step split out (2026-12-18, D-311):** the Dockerfile release label moved to its own PR; without it `release` reads `dev`. Recommended in PostHog: turn on «Discard client IP data».
- Not verified: delivery to PostHog Logs (OTLP JSON to `/i/v1/logs`) and how Error tracking groups the hand-built `$exception` events; both need the first production deploy.

## 2026-12-16 · Owner notes: family-app logo, join retry, family field, bar colour (branch `fix/owner-notes-1216`)

- **New logo not reaching the app (still old after reinstalling, while the in-app top bar showed the new one):**
  - Cause 1: an uploaded photo drawn as PNG went over the 500 KB limit, so the icon was dropped and the server served its generic icon. `drawBrandIcons` now falls back to JPEG on the app background colour, at falling quality. The server accepts and serves `data:image/jpeg` icons (`iconOfSize`, JPEG size from its SOF marker), and the manifest gives each icon's real type.
  - Cause 2: the icon address never changed, so caches kept the old picture. Every icon address now carries `?v=` from the stored icon and colours (`family-apps/icon-version.ts`, the same value in SQL and TypeScript). This covers the manifest, `by-host` (`iconVersion`, used for the page's `apple-touch-icon`), WhatsApp previews, the family invite message and push. `sw.js` accepts the versioned push icon.
  - Existing apps get the fix only when the moderator publishes the identity again from the wizard. An iPhone must remove the app and add it again. WhatsApp keeps previews of links it has already shown.
- **Join retry:** in the family app, a wrong name and then the right one still ended on «لم نجد مكانك», although the join had succeeded. A verified retry now clears the earlier miss. Test: `ParityMemberOutcome.test.tsx`, which fails without the fix.
- **Family field:** the edit form no longer shows «العائلة» for a person whose father is in the tree. The facts response carries `familyFromFather`.
- **Bar colour:** the family app's manifest `theme_color` is now the app's light top-bar colour (`surfaceColor`, computed by the wizard). Until the identity is published again it is the background colour.
- **Tests:**
  - Web suite: 783/783.
  - API, run locally: `wp5-family-apps`, `family-link-preview`, `r1-remediation-implementation`, and the ten files that call `/facts`.
  - The full API suite runs in CI.
- **Not verified:** a real phone install of a changed logo (Android and iPhone).

## 2026-12-16 · Verification and reset mails through SMTP (D-301, branch `claude/project-thread-jz4fyf`)

- `services/api/src/identity/mail.ts`: `SmtpMailSender` (nodemailer 10.6.6, TLS, 10–15 s limits), the two Arabic messages (`composeMail`, text and right-to-left HTML), and `smtpSettingsFromEnv`. `config/env.ts` refuses an incomplete or unknown mail setting in production.
- `passwords.service.ts`: «نسيت كلمة المرور» no longer waits for the provider (timing must not show that an address exists).
- Tests: `test/mail.test.ts` (no database; a local SMTP stand-in exercises the real client, the Arabic encoding and the refused and unreachable cases) and one case in `test/auth.test.ts`.
- **Not verified:** delivery through Resend itself (needs the owner's account and DNS), inbox placement in Gmail and Outlook, and the look of the mail on phones.
- **Owner's steps:** Resend account, domain `qorbaa.com` with its DNS records, an API key with sending access only, the six settings in `/opt/qurba/.deploy/pilot-secrets/integrations.env`, then deploy (`docs/operations/DEPLOYMENT-REQUIREMENTS.md`).
- When PR #281 (structured logs) merges, move the one `console.error` in `SmtpMailSender` to its logger.

## 2026-12-16 · Public join: two questions and «ليس هو» (D-296, D-295 item 28, branch `feat/ux-join-verify`)

- **Rule:** D-296 in DECISIONS. A public claim (link or name search) needs right answers to two questions of different relation kinds. Fewer than two kinds gives the personal invitation. A child's claim and `/i/` are unchanged.
- **Code:**
  - `join.service.ts`:
    - `QUESTION_KIND` and `requiredAnswers` choose the questions in `beginClaim`;
    - `answerClaim` steps through them;
    - `tellModerators`, `publicJoins` and `notHim` hold the after-join part;
  - `GET /api/claims/joined` and `POST /api/claims/:id/not-him` in the join controller;
  - the inbox kind `public_join`;
  - `apps/web/src/join/RecentJoins.tsx`, shown in «الموافقات» (`/approvals#joins`);
  - the question screens (`JoinFlow`, `MemberJourney`) say «إجابة صحيحة. بقي سؤال آخر…».
- **Migration** `080_join_two_questions.sql`: `join_challenge.passed`, kept across a re-opened challenge like `attempts`. The public case now records `family_id`, which the moderator check reads.
- **«ليس هو»:**
  - The person link is cleared and all the account's sessions end. The case becomes `rejected`, the action is audited (`claim.not_him`) and the notices are removed.
  - The person, records and tree are untouched. Content he posted meanwhile stays with the account.
  - Unknown case, another family's moderator or a non-moderator all get the same 404.
- **Tests:** `services/api/test/join-two-questions.test.ts`. Changed assertions in the join tests carry the D-296 comment.

## 2026-12-16 · UX batch 2: invite and join (D-295 items 20–27, branch `feat/ux-join`)

- The rules are in UX-SPEC §8.2 «Invite and join».
- **Where the code is:**
  - `member/WelcomeBody.tsx`: the family app's welcome body, now shared. It also holds the one-time «just joined» mark, set by `InviteFlow` and `JoinFlow` on verification and read by `Home` in `feed/Feed.tsx`. The mark is kept in memory once read because the frame remounts the page;
  - `home/SilaFive.tsx`: «ادعُه/ادعُها» and gendered page links;
  - `invite/InviteFlow.tsx`: `WaysOut`;
  - `join/JoinFlow.tsx`: the `/f/` title and the «ليس أنا» choices;
  - `auth/AuthScreens.tsx`: «لاحقًا» wording and the sign-out warning;
  - `member/MemberJourney.tsx`: the required-install wording;
  - `AppWizard.tsx`: `AppInviteKit` order.
- **API:** `/api/relatives/close` and `/api/elders` rows carry `gender` (the tree already shows each relative's gender). There is no migration.
- **Not done:** item 28 (public-link verification). The current behaviour was reported to the lead. It waits for the lead's OK before any change.
- **Verified:** with Chromium at 375×812 on the local stack, using seeded synthetic «الاصطناعي» and `/f/<slug>`: items 20–25. Items 26 and 27 by unit tests only (the family-app host is not served locally).

## 2026-12-16 · API tests refuse to run in CI without their database (audit finding C1)

- 88 of 97 API test files use `describe.skipIf(!testUrl)`. Without `TEST_DATABASE_URL` they skip themselves and the run still passes. `services/api/vitest.config.ts` now throws when `CI` is set and `TEST_DATABASE_URL` is missing, and prints a warning locally.
- Evidence: `CI=true` without the variable exits 1 with the message; locally it warns and skips. With a disposable PostgreSQL 16: `pnpm typecheck` passes, `pnpm test` passes (API 98 files / 665 tests, web 116 files, packages), `node --test ops/acceptance/*.test.cjs` 18/18.
- Context: the engineering audit of 2026-12-15 (owner's report). Its link-request finding was withdrawn: D-293 lets the verifier see the typed name.

## 2026-12-16 · Several moderators per family (D-295 (5), D-299, branch `feat/multi-moderators`)

- Migration `079_multi_moderators.sql` drops `one_moderator_per_family` and adds one active moderator role per account and family. `ModeratorsService` (`services/api/src/moderation/moderators.service.ts`) holds the rules: add a verified member of the family (max 5), remove a co-moderator, step down, never the last; the super admin adds and may remove the last. Each change locks the family row, is audited and tells those concerned in the inbox (`moderator_granted`, `moderator_removed`, `moderators_changed`).
- Endpoints: `GET/POST /api/families/:id/moderators`, `POST …/moderators/:person/remove`, `POST …/moderators/step-down`; `POST /api/moderation/handover` (add then step down; `familyId` when he moderates several); `POST /api/admin/moderators` now adds; `POST /api/admin/moderators/remove`; `GET /api/admin/families` returns `moderators[]` (and `moderator` for older clients).
- First decision wins: a moderator acting on a report that is no longer open gets `409 already_handled`, and report inbox items are cleared for everyone. Family and fund settings saves send `expectedVersion` and get `409 policy_changed` instead of overwriting another moderator. Governance votes and claims were already locked.
- Also fixed: the family-link revoke check counted ended moderator roles (`join.service.ts` now requires `ends is null`); the child-claim path ends only the copy family's moderation; the founder is audited (`moderator.founder`); co-moderators cannot restrict each other (`403 co_moderator`).
- Web: «مشرفو العائلة» section in `/family-settings` (`apps/web/src/governance/FamilyModerators.tsx`), the admin family card lists and ends moderators, plural wording in governance, fund settings and the family-app console and wizard.
- **Defaults pending owner confirmation** (D-299): max 5; a moderator may remove a co-moderator; D-212 unchanged; no restrictions between co-moderators.
- Tests: `services/api/test/multi-moderators.test.ts` (negative and concurrency), `apps/web/src/__tests__/FamilyModerators.test.tsx`. Full web suite: 112 files, 726 tests pass with `NODE_OPTIONS=--no-experimental-webstorage`; full API suite: 96 of 97 files pass locally (the known flaky parallel rate-limit test in `auth.test.ts`), and CI `foundation-full` passes. Local stack walk (8084/3104, database `uxd`): founder added a second moderator in the UI; the second approved/answered through the API; a report handled first by one showed «عالج مشرف آخر…» to the other; a stale settings save showed `policy_changed`; the founder stepped down.
- Not done: FamilySetup (founding checklist) and the import wording («لمشرفها») were left to the workers who own those files.

## 2026-12-16 · UX batch 1: founding and the family app (D-295, branch `feat/ux-founding`)

- Covers items 1–12 of the owner's study (founding and the family app). The rules are in UX-SPEC §8.2 «Founding a family».
- **Where the code is:**
  - `apps/web/src/family-apps/founding.ts`: the ready settings, the one-tap publication and the kept app intent;
  - `family-apps/AppNext.tsx`: whether the app is the next step;
  - `join/JoinFlow.tsx`: the after-creation screen, the single step indicator and the family-name check;
  - `AppWizard.tsx`: opens on «مبروك» with `?published=1`, and offers the invitation first when the tree has people;
  - `FamilySetup.tsx`, the end of `ImportScreen.tsx` and the TreeScreen banner condition.
- **API:** `readName` answers `family_name_invalid` when only the family part is wrong. There is no migration.
- **Kept intent:** the app intent is stored as an unpublished `family_app` draft. Drafts are never public. The draft holds its subdomain until it is published or changed.
  - It is made only for founders who came with `intent=app`.
- **Thresholds:**
  - «has people» means a tree with more than 3 persons (beyond self, father and grandfather);
  - the founder is the family's moderator (`canEditFamilySettings`).
- **Verified:** with Chromium at 375×812 on a local stack (PG16 and the built API with FAMILY_APPS_ENABLED=1):
  - the start button is in the first screen;
  - «الوادي2» is refused at the family step;
  - there is one step indicator;
  - the plain separate-tree wording shows;
  - «احفظ دخولك» comes before the app;
  - the intent is kept as a draft named «الوادي»;
  - the founder sees no banner;
  - the detour «ابدأ بنفسك» → tree → `/import` (no intent) → «التالي: تطبيق العائلة» works;
  - publishing from family setup and from the after-creation screen both land on «مبروك».
- **Not verified:**
  - a physical device;
  - `ops/acceptance/e2e-founder-154.cjs`, which needs the shared `gov_e2e` database (CI runs the reference).
- **Lesson:** `git stash` is shared by all worktrees of one repository. Two parallel sessions swapped their changes this way. Do not use stash when sessions run in parallel; commit WIP instead.

## 2026-12-16 · «عائلتي» hub, «كريمة» note and «أصهار العائلة» (D-295 items 6, 7, 4; D-298)

- Branches: `feat/ux-family-hub` (PR 1: hub, «كريمة» note, D-298) and `feat/ux-family-inlaws` stacked on it (PR 2: in-laws page). Both rebased on `main` after #274.
- Hub: `apps/web/src/tree/FamilyHub.tsx` replaces the old `FamilyPanel`; four groups (عن العائلة / الشجرة والتعديلات / الدعوة / الإدارة), import banner when `canImport` and the tree is almost empty (`person.alone` or ≤ 10 names). The tree's «⋯» menu is gone; its exports are one line under the groups. `/family` keeps only its references; «حسابي» → one link `/tree#family` (the hash tab already existed), gatherings, messages, and the import only when `canImport`.
- «كريمة» note: `apps/web/src/privacy/veiled.ts` (true to D-160: her choice, else her family default set by the super admin).
- In-laws: `GET /api/groups/:id/in-laws` (`services/api/src/relatives/in-laws.ts`), page `/family/:id/in-laws`. Rules in D-298; the non-strict variant for hidden daughters is the one built (owner may ask for the strict one). API tests: `services/api/test/in-laws.test.ts` (9 negative cases, JSON never carries hidden ids or names).
- Local check: database `uxc`, API 3103, proxy 8083, two invented families with cross marriages, viewers سلمان (no mahram), نورة (woman), فهد (mahram); screenshots in `docs/reports/295-family-hub/`.
- Local web vitest: run with `NODE_OPTIONS=--no-experimental-webstorage` on this machine (Node 26 web storage breaks jsdom); CI is the reference.

## 2026-12-15 · Native look, batch 5 (D-295 (8), branches `feat/ux-native-look` → `feat/ux-native-shell`)

- Audit at 375–390 px found 17 shell-level gaps; the lead approved two PRs. **PR A** (`feat/ux-native-look`, low risk): `public/launch.js` paints the first frame in the device's theme and the family's cached colours (`qurba.brand.vars`, written by `family-apps/branding.tsx`), and sets the status bar to the top bar's colour (`--surface`, also in family apps). The installed iPhone app draws under the status bar (`black-translucent`); `body` is pushed below it and sticky bars stop under it (`--safe-top` in `app.css`). Also: hover only for hover pointers, a focus ring in `--primary` (the old one was ~2:1 in all 8 themes), fields at least 16 px, no whole-page bounce when installed, sheets rise (none with reduced motion), a `.sheet.compact` bottom sheet that screens opt into, 44 px touch areas on touch screens, no long-press callout on rows, the family app's short name in the top bar, and the Arabic fonts preloaded. Screenshots: `docs/reports/295-native-look/`.
- **PR B** (`feat/ux-native-shell`, stacked on A): `index.html` draws the two bars before the bundle for a member signed in last time (`#boot`, `.boot-frame` from `launch.js`; `AppFrame` removes them). Pages beyond the first screens are chunks (`frame/lazyRoute.tsx`, preloaded when idle; first bundle 1.10 MB → 0.72 MB, gzip 307 → 208 kB); a stale chunk after a deploy reloads once. `SoftNav`: every same-origin link is in-app (opt out with `data-hard-nav`; pages with `useLeaveGuard` leave through the browser so it still asks); the back button first closes an open `aria-modal` sheet (via Escape); going back restores the scroll position; `goBack` uses the in-app depth and `softNavigate`; a signed-out session answer is asked again after a soft navigation. Locally run the web suite with `NODE_OPTIONS=--no-experimental-webstorage` (Node 26 hides jsdom's localStorage; that was the «fails locally» set).
- Follow-ups not done: item 4 (the tree's «رجوع/أنا/ابحث» bar stacked over the bottom nav: needs a top-bar actions slot that the TreeScreen owner adopts); cache-first navigations in `public/sw.js`; switching screens to `.sheet.compact`; the family-app manifest's `theme_color` is still the primary (API). The iPhone notch layout was checked in CSS only (Chromium has no safe-area emulation): check on a real iPhone, installed, in light and dark.
- Warning for parallel sessions: `git stash` is shared by all worktrees of this repo. Two sessions stashing at once swap their changes. Use a separate worktree for "before" builds.
## 2026-12-15 · UX batch 3: import review (D-295 items 13–15, branch `feat/ux-import-review`)

- Review page (`ImportScreen.tsx`, `ImportReview.tsx`): «من أنت في هذا الملف؟» first, then the summary sentence («سيُضاف N … ويُربط M …», no longer at the bottom), then the file's facts, in-file duplicates, stored decisions and the plan. GEDCOM codes («@I7@») are no longer shown; same-name pairs in the file are told apart by name (which carries father and grandfather) plus birth year, or «الأول / الثاني».
- The new-people list with «أجّل» on every row is folded under one line («N أسماء يمكن مراجعتها لاحقًا», via `count`); tapping it opens the rows as before. The root question is a plain question («هل جذر الملف (سليمان) هو عبدالله في شجرتكم؟ نعم / لا أعرف»; with several possible people each is an answer); «نعم» sets `rootPersonId` as the old list did. Changed assertions in `ImportScreen.test.tsx` and `RecoveryImportReview.test.tsx` carry the D-295 tag; new tests in `ImportReviewOrder.test.tsx`.
- Item 15: the done page already proposed a slug from the family name and checked it (one tap to create). The fix is in `packages/arabic`: «عائلة الوادي» is now proposed as «Alwadi», not «Aailh-alwadi». The transliteration has no short vowels («الحمدان» gives «Alhmdan»); the member can edit it.
- Verified on a local stack with a 151-person synthetic GEDCOM (duplicate names) in the built web app. Not verified: real phones; CI is the reference for jsdom files that fail locally.

## 2026-12-15 · UX program from the journey study (D-295, branch `feat/ux-batch0`)

- Owner walked study: five journeys plus the family app, by role, on a local synthetic stack at 375×812. The 40-item list and recommendations are in the conversation; D-295 records the rulings.
- Batch 0 (this branch): `apps/web/src/ui/count.ts` gives Arabic number agreement («٥ نتائج», «١٤٩ اسمًا», «اسم واحد»); applied to search, data quality, family stats, import and join. Funnel events (step names only): `join_step`, `invite_step`, `family_app_step`, `family_app_published`.
- Other batches run in their own sessions, branched from this one: founding + family app (1), invite/join (2), import review (3), native look (5), family hub (duplicate pages, in-laws page, item 30), several moderators.
- Locally, member-journey and wizard vitest files fail on this Windows machine with and without these changes (localStorage and canvas in jsdom); CI is the reference.
- Not done: the flaky auth test could not be identified from CI history; item 34 (mandatory notifications step did not show in the local installed-mode walk) needs a real phone.

## 2026-12-15 · /extracttree accuracy (PR #273, branch `feat/extracttree-endpoint`)

- The owner supplied three real family trees with GEDCOMs and ruled that they may be used (the families consented). The files stay outside the repository; no names from them go into code, tests or commits.
- Engine changes in `services/extracttree/qorbaa_v11_eval`: pale leaves and yellow father discs are detected; dark lettering is read; discs that dark text splits into pieces are regrown; names one dot or one same-shape letter away from the lexicon are snapped and flagged for review.
- Results against the GEDCOM, with the root entered (original engine -> now):
  - 470-person tree: name 40% -> 92%, name+father 10% -> 86%, full lineage 3% -> 76%, 45s -> 103s.
  - 1671-person tree (1602x2296 JPEG, ~6px text): name 18% -> 23%, name+father ~3.5% both; linking fails on its thin-branch design; ~11 minutes.
  - 144-person tree: unreadable at its compressed size (~3px text) for both.
- Open: a high-resolution print file of the 1671-person tree; branch tracing for thin-branch designs; speed on large trees.

## 2026-12-14 · Owner batch of 11 notes (D-294, branch `fix/owner-batch-1214`)

- #270 (D-293) is merged and deployed (run 49129473591). PR #271 (soft navigation for the top and bottom bars) awaits approval.
- The batch PR covers notes 1–11; see D-294. Existing family apps must be published again so the drawn icon (`iconPng`) replaces the generic PNG in app icons and WhatsApp previews (WhatsApp also caches old previews).
- Push: the device is now resynced after every sign-in on any host (it used to resync only on family-app hosts, so a revoked session left the device unreachable). **Not verified on a real device.**
- `auth.test.ts` "twenty parallel wrong passwords" timed out at 5s on this machine; it passes with a longer timeout and is unrelated to the batch.

## 2026-12-13 · Link requests between two families (D-293, branch `feat/family-link-request`, merged as #270)

- **D-293.** Adding a relative into another family's tree no longer links directly. The record is added in the asker's tree, and a `family_link_request` (migration 078) goes to the other side. The asker gets the same answer whether a match exists or is protected (D-101).
  - Who accepts: the person when registered; else the registered close relatives in that family (mahrams only, for a woman); else the family moderator.
  - Acceptance writes a family reference (`person_family_link`, D-171), so the restricted view applies. The asker can withdraw.
  - Code: `services/api/src/persons/family-link-requests.ts`, `add()` and `resolveEditedConnection`/`answerSuggestion` in `relatives.service.ts`. Screens: the add sheet, `RelativeFamilyMatch` (one step), `/tree/family-connections` (my requests) and `/confirmations` (to verify). Inbox kinds: `family_link_request`, `family_link_result`.
  - Known limit: a family with no registered relative of the person and no moderator has nobody to accept; the request waits.
- **Owner batch of 2026-12-13 (PR #269, `fix/owner-batch-1213`):** 18 items, covering:
  - the member journey;
  - add relative;
  - completion (9 items; uncles and aunts removed);
  - the relatives page;
  - previews with the family icon for `/i/`;
  - push binding for any signed-in member.
- **OPERATOR after #269 deploys:** the Caddyfile changed. Run `install.py` again, then redeploy.
- **Not verified on a device.** Chromium only.

## 2026-12-13 · Family app address is the invitation (PR #267, merged as 848c80b, deploy run 49049100686)

- **D-292.** The app address (`https://<app>.qorbaa.com/`) is the family's invitation. In a browser it starts the member journey; crawlers get the app name and icon from `GET /api/og/app` through the new Caddy route `@apppreview`.
  - A family with a published app never shows `/f/`. Families on general Qurba keep `/f/<name>`, and old `/f/` links keep opening.
  - Publishing makes sure the family has an internal link name. Migration 077 backfills it for apps already published.
- **Other fixes:**
  - the import pre-fills the founder from the profile (`ancestorNames`);
  - `/family-setup?intent=app` goes straight to the wizard;
  - the wizard's actions are docked;
  - the six landing slides are one fixed size;
  - add relative: first name, then father, then family; the button is «أضف»; and a plain message when the family is found but the person is not.
- **OPERATOR, done 2026-12-13:** `install.py` was run and the app redeployed (run 49055882989). WhatsApp previews of the app address show the app name and icon (verified with a WhatsApp user agent).
  - Then verify: `curl -A WhatsApp https://alkhald5555.qorbaa.com/` shows the app name and icon; `/api/family-apps/by-host` returns an inviteSlug.
- **Not verified on a device.** Chromium only.
- **Still open from #265:** device and WhatsApp checks, production logging, the relatives «اقتراح» and «أضفتهم مؤخرًا», and the import review tabs (owner's decision).
- **Local note:** the API test «twenty parallel wrong passwords» times out at 5s on the lead's machine; it passes in CI.

## 2026-12-12 · Prototype parity #265 (branch `integration/parity-265`, merged as 3dca9fa and deployed)

- #260 recovery (PR #261) is merged and deployed. This branch adds, on top of PR #264's publish-error fixes (refusal texts, 1mb JSON body, no logo sent in name mode):
  - P1, the relative's journey in a family app: `apps/web/src/member/` (invite → install → notifications → verify → outcome; R1–R7 lead rulings in #265). The API's by-host endpoint now also returns `inviteSlug`.
  - P2, the founder wizard: the preview keeps the settings, the logo section matches the prototype, and the invite kit shows after publishing.
  - P3, the landing and home: compact, no empty blocks.
  - P4, relatives: life review via `GET /api/persons/life-review`; the page reads the existing governance requests route (no alias).
  - P5, bringing the tree in: results, method, upload, anchor, review, draft, import-done and photo screens.
  - Fixes from the owner's reports:
    - the tribe field lost focus on each letter (title focus effect);
    - the admin family-member search hung (path enumeration replaced by a level walk in `ATTACHED_FAMILY_PERSONS_SQL` and `edit-restriction.ts`).
- Tests are D-273 (separate author). Results: web 691/691 serial, API 634/634, ops acceptance 18/18, rigs founder 5 and integrated 26.
  - The rigs need `QORBAA_E2E_CHROMIUM` set to the installed Chrome, because there is no Playwright browser download here.
- Gallery: `C:\qorbaa\evidence\gallery-265.html`. Screens are Chromium only, NOT device evidence.
- Open (#265): device and WhatsApp checks; production 4xx and access logging; the relatives «اقتراح» and «أضفتهم مؤخرًا»; the home announcements bar (awaiting the owner's screenshot); the import review keeps the production plan, not the prototype's category tabs (the owner decides).

## 2026-12-12 · Product recovery #260 (branch `recovery/r1-260`, merged as 4b21de6 and deployed)

This branch is one integrated recovery candidate. Nothing is merged or deployed.
- **Evidence:**
  - [ledger](quality/RECOVERY-260-INVENTORY.md), generated by `tools/recovery/ledger.mjs` from [statuses](quality/RECOVERY-260-STATUS.json);
  - [performance before/after](quality/RECOVERY-260-PERF.md).
- **Fixes:**
  - REC-01..19; REC-15 local add without the family name per the owner (D-289);
  - REC-06: the family-app journey walked in a real browser and compared screen by screen with the prototype ([parity](quality/RECOVERY-260-PARITY.md), `tools/recovery/walk-app.cjs`). Ten defects corrected; the two deviations were approved by the owner on 2026-12-12 and built: D-290 per-family WhatsApp preview (#262, crawler route in Caddy + `/api/og/f/:slug`), D-291 family-link revoke (stacked PR; migration 076 adds `family_invite_name.revoked_at`). Merge order: #261, then #262, then the revoke PR. #261 waits for an approving review from a second trusted account (owner agreed: keep branch protection);
  - the main bottleneck: the quadratic scope filter took about 24 s per tree call on a 10k tree, now about 80 ms.
- **Acceptance tests:** independent tests `Recovery*.test.tsx` and `services/api/test/recovery-relatives.test.ts` (D-273).
- **Real-browser suites (local PG16):** founder 5/5, including the strengthened first-create check in default motion, and integrated 26/26.
- **Tools:**
  - `tools/recovery/shots.cjs`: prototype vs app screenshots;
  - `tools/recovery/vt-probe.cjs`: page-transition errors;
  - `tools/recovery/bench-tree-db.cjs`: DB-backed timing.
- **Open:**
  - screen-by-screen parity for screens that need sign-in;
  - physical devices;
  - external providers;
  - owner question on REC-15 (offer a local entry without the family name?).

## R1 remediation on PR #256

P0 first-family-app creation: bare `null` from the draft controller became an empty HTTP 200 response, which the web client converted to `{}`. The proposed fix explicitly serializes JSON null, rejects malformed successful JSON, and shows console load errors instead of a false empty state. Regression coverage includes the real PostgreSQL/API wire contract and a real-browser first save/publish/console-reload journey within the existing synthetic founder gate. This fix is not a production deployment; no real family records are changed by its tests.

Deployment recovery for Oracle request `656c6617bd838c65568fce53`: the isolated browser API must trust its own proxy subnet; the browser import flow must obtain the current plan hash and rollback preview fingerprint. The original failure was before the production switch (live schema remained 062). The corrected real Chromium gate passed against the existing target ARM64 images on a disposable synthetic database; deployment-script tests passed 85/85 including the isolated PostgreSQL ACL restore. Final production disposition is recorded in the recovery PR, not inferred from these preflight results.

Recovery PR #258 also preserves the rollback API's `/healthz` healthcheck (web depends on `service_healthy`) and pins the operator-installed Origin CA certificate for direct loopback probes only; Cloudflare edge probes retain public CA verification. After all original gates passed on Oracle, the same accepted images were resumed without rebuilding: production target `478fb374cd0fee016e9c2ab1561a8f65a8ddcd99`, migrations 75, family flag enabled. Final sanitized verification is recorded in #258; no production family app was fabricated to claim a registered-family manifest result.

The implementation handover follows the independent rejection at `1ae91d7`. The remediation-specific implementation contracts and migration registry are in [Family Apps Contracts](architecture/FAMILY-APPS-CONTRACTS.md). The separate reviewer owns acceptance fixtures, traceability, permission coverage and final disposition. The server operator owns staging ingress and application rollback evidence under the [operations plan](operations/FAMILY-APPS-INFRA-PLAN.md).

## 2026-12-09 · Product baseline (#219)

Start at [Testing §6](quality/TESTING.md#6-product-wide-regression-entry-point). [The assessment](quality/BASELINE-219.md) pins main, lists open evidence and ownership, and links to canonical requirements, the RTM and scenario catalogue. [#220](https://github.com/agenticfactory15/qorbaa/issues/220) shares the inventory for preliminary architecture only. Final architecture/R1 remains subject to independent review and the owner's #219 gate.

| | |
|---|---|
| Updated | 2026-12-02: #152 phase 1 and #154 first priority merged, not deployed (see the first section). Earlier, 2026-11-25: owner's list of 2026-11-25 (D-199 to D-209), see §2m. Earlier, 2026-11-24: owner's list of 2026-11-24 and the messages return (D-176 to D-198, migrations 051–054): see §2k. Earlier: 2026-11-18 (night): owner's notes of 20:36 (D-146 to D-150, migrations 039–040, branch `work/notes-1118b`, PR open, not merged): see §2j. Person card built per his answers (D-151). Before that: release of #68, #76, #80–#88 deployed (§2i) |
| Owner | The product owner (Arabic speaker). **Reply to him in Arabic** unless he writes in English. He is not a programmer: explain choices in plain words, ask one question at a time, never ask for passwords. |
| Division of work | D-090: the owner does the server, infrastructure and secrets; Claude does the application, tests and `docs/operations/DEPLOYMENT-REQUIREMENTS.md`. No server changes without coordination; no merge or public release before the owner's final approval. |
| Rules | `AGENTS.md` (binding), `CLAUDE.md`. Decisions: `docs/product/DECISIONS.md` (highest authority). Scope: `docs/product/MVP-V3-SCOPE.md` + `SPEC.md` §11. |

A new session has **no memory of earlier conversations**. Everything that matters is in this repository: decisions in the log, requirements in the spec, and this page for the state of the work. Keep this page current at the end of every work session.


## 2026-12-10 · WP1 import decisions, server slice (branch `feat/wp1-import`, not merged, not deployed)

- Migration 063 (`import_decision` append-only, `import_deferred`, `import_batch.draft_expires_at`, state `expired`).
- `imports.service.ts`: one engine; stored decisions, paged rows, bulk preview, plan hash on commit, 14-day drafts,
  rollback report. `write.ts`: linked records leave no copy person; kept lines stay attached (D-152). See
  [GEDCOM-IMPORT §8](product/GEDCOM-IMPORT.md#8-import-decisions-server-slice-wp1-234-d07d08gap-r6-f1-01f1-10-2026-12-10).
- Web: the current screen sends `planHash` and re-plans on `plan_changed`. The WP1 UI slice (categories bar, bulk bar,
  comparison, undo list) is next.
- Acceptance file `services/api/test/import-decisions.test.ts`: 21 of 21 after the W1-04 harness fix (two supertest
  requests were built before being awaited).
- Review follow-ups: the commit uses one connection; decide/undo lock the batch; the plan hash covers the body choices
  (screen waits for the current hash); Maps/Sets and a batched candidate insert for large files; the undo does not
  duplicate a link already on the anchor's own record; purge-expired needs a member. Tests in
  `services/api/test/import-review.test.ts` and `ImportScreen.test.tsx`.

## #152 phase 1 and #154 first priority (2026-12-02, branch `work/gov152`, merged, NOT deployed)

Owner's instruction: merge, do not deploy; deployment only after he approves readiness (D-225). Phase report in Arabic:
[`docs/reports/152-154-phase1.md`](reports/152-154-phase1.md) (what was built, matrix coverage, real test results, risks).

- **Engine:** `services/api/src/governance/` (`policy.ts` templates and validation, `governance.service.ts` gate, requests,
  votes, execution). Migration 058 (`family_policy` append-only, `gov_request`, `gov_vote`). Tree writes call
  `gov.gate(...)` in `persons/relatives.service.ts` and `profile/profile.service.ts`; approved requests re-run the same
  method as the author inside an AsyncLocalStorage context (registered executors).
- **Web:** `apps/web/src/governance/` (`/family-settings`, `/requests`, `/approvals`, `/family-setup`, the
  «أُرسل للمراجعة» sheet in `AppFrame`). Tree client throws `gov_pending` when a save was sent for approval.
- **#154:** `join/JoinFlow.tsx` (named steps per path, founder start and source choice, invite tiles, «لست من هذه
  العائلة»), `invite/InviteFlow.tsx` (question on the welcome page), `tree/FamilyInviteOption.tsx` (share first; create
  in one step), `imports/ImportScreen.tsx` (plan as tiles).
- **Owner's points (report §4) approved 2026-12-02:** D-226 (alive → unknown is sensitive), D-227 (moderator may
  approve any pending request in his family), D-228 (family affiliation is a completion edit).
- **Phase 2, part 1 (merged, not deployed):** content through `gov.gateContent` (posts, memories, family page, events,
  chat links, gatherings, unregistered biographies; D-219/D-220); direct help publishing approved by the fund treasurer,
  else the moderator (category `direct_help`, the bill reference sealed in the request); import commit refused to a
  member when his family has an active moderator (`importRole` in `moderation/edit-restriction.ts`).
- **Phase 2 rest and phase 3 (merged, not deployed):** deferred import records and «لدي صورة للشجرة» (migration 059,
  `help/tree-photo.ts`); fund governance (migration 060, `ihsan/fund-governance.service.ts`, `ihsan/FundGovernance.tsx`):
  fund policy per family, moderator designation, spending as request → independent approval → record, bank account
  changes with re-authentication, succession. `FUND_SINGLE_APPROVAL=allowed` is the deployment gate for single approval.
- **Phase 4 (merged, not deployed):** real journeys on the running stack, 26/26 (`ops/acceptance/`,
  `docs/reports/152-acceptance/`). Readiness report with the behaviour changes, migration and rollback plan:
  [`docs/reports/152-readiness.md`](reports/152-readiness.md).
- **Waiting on the owner:** readiness approval before any deploy. Single approval stays locked
  (`FUND_SINGLE_APPROVAL` unset). Codex's independent review is still to come.

## #152 — Implementation handoff for Claude (2026-12-01)

The owner approved the technical study and final functional decisions for configurable family governance. Start with the [approved specification](product/FAMILY-GOVERNANCE-152.md), [impact study and Implementation Handoff](architecture/FAMILY-GOVERNANCE-152-DESIGN.md) and [mobile concept](ux/FAMILY-GOVERNANCE-152-UX.md). Decisions D-216–D-225 are in the product log. This delivery is documentation only. Present the phone journey concept for approval before implementing interfaces, report each phase in Arabic, and obtain release approval after integrated acceptance. Codex will review Claude’s implementation independently later.

## 1. Done

| Area | State | Where |
|---|---|---|
| Product | MVP v3.0 scope approved; decisions up to **D-117** (D-113 to D-117: Qurba Games) | `docs/product/` |
| Brand | Logo «دوائر القُربى», tagline «صِل رحمك يصلك ربك», tokens light and dark | `design-system/`, D-067 |
| Foundation | pnpm monorepo, TS strict, CI with PostgreSQL 16, PWA shell, tokens, Hijri calendar, Arabic name normalisation | `apps/web`, `services/api`, `packages/*` |
| Spike A (kinship) | Passed and **accepted** (D-083): PostgreSQL recursive queries + component id + graph version; reference set 202 pairs / 930 checks incl. M4 (D-078) | `spikes/kinship`, `docs/architecture/spikes/SPIKE-A-RESULTS.md` |
| Spike B (tree) | SVG measured in emulation; **phones use the one-person focus view** (D-068); trial page `spikes/tree-render/focus/` | `SPIKE-B-RESULTS.md` |
| Personal invitation, steps 1–3 | Built on PostgreSQL: welcome, father's-name check (3 tries, normalised), verified → account + session cookie + inbox note, «لست أنا», expiry, single use | `services/api/src/invites`, `apps/web/src/invite`, PR #16 |
| Profile photo (D-087) | Built: one photo up to 1 MB (JPEG/PNG/WebP checked by content, resized to 800 px in the browser), served only through the policy (photos-and-news audience, blocks; unregistered persons have none); same rules for men and women. Account page «صورتك»; shown on the tree card | `services/api/src/profile/photo.controller.ts`, `migrations/014_photo.sql`, `apps/web/src/photo` |
| Web Push and preferences (FR-036, FR-100, D-055) | Built: every inbox item queues a push (database trigger); the worker sends only «لديك إشعار جديد» (no names, nothing personal: push services are outside KSA), skips categories the member turned off (the inbox always receives), sends at any hour (quiet hours removed, D-130) with no rate window (D-191), drops expired subscriptions. `/notifications`: enable on this device (the iPhone home-screen condition explained), switches per category. Not live until VAPID keys are set (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`); delivery on real phones is Spike C | `services/api/src/push`, `migrations/013_push.sql`, `apps/web/public/sw.js`, `apps/web/src/notifications` |
| Moderation, admin console, feedback (FR-025, FR-090, FR-095, FR-096, FR-075) | Built: «إبلاغ» on posts, comments and the family text; the family moderator (first the family's creator, D-085; several since D-299, with no maximum since D-304) hides, dismisses or escalates reports and decides objected memories at `/moderation`; hidden content is never deleted and every action is audited. `/admin` (super admin, password step-up 15 min): escalated reports and families without a moderator (restore possible), families and moderators, suspend/restore accounts (ends sessions), paused claims (verify/reject), feedback and data-rights requests with answers in the inbox, funds (create, enable with licence, suspend), the two-person legal opening of a hidden donor (D-082), the audit log. `/feedback` with «طلب يتعلق ببياناتي» (also from «خصوصيتي»). Gap: the console lives in the member app (server-protected); a separate admin app is a later step | `services/api/src/moderation`, `migrations/012_moderation.sql`, `apps/web/src/moderation` |
| Ihsan and the family fund (FR-060–065, D-089) | Built after the owner's legal sign-off (D-089): roles as data (`role_assignment`), audit log, super admin with password step-up (15 min); the super admin creates a fund (triple name of a living person checked, never a family or tribe name; IBANs encrypted; zakat only in its own account; treasurer role) and enables it only with its NCNP licence number. Members: `/ihsan` (licence, accounts, anonymised needs board), help requests and referrals (`/ihsan/request`, `/ihsan/referrals`; encrypted; a registered relative consents before anyone reads; «لا» or withdrawal deletes the details; status timeline), contributions declared after the bank transfer with four name choices (D-082; hidden donors encrypted, the treasurer sees only a code), confidential messages without names or numbers. Treasurer `/fund`: requests (audited reads), open anonymised cases, match transfers, separate sadaqa/zakat ledgers, disbursements with an optional second approver. Narratives purged 90 days after closure by the hourly maintenance job | `services/api/src/ihsan`, `src/roles`, `migrations/011_roles_fund.sql`, `apps/web/src/ihsan`, `scripts/grant-super-admin.mjs` |
| Relatives pages (FR-040, FR-051, FR-098, FR-020, FR-024) | Built: «ملاحظاتي» private notes encrypted at field level (AES-256-GCM, `NOTES_KEY` required in production; author only, never shared); «وفاء» page for the deceased with attributed memories, an objection hides an entry until reviewed; «كبار العائلة» 70/80/90+ with age only through the person's profile audience (no generation estimate yet); «بطاقة النسب» from confirmed father links only, blocked with the reason when a link is unconfirmed or disputed; family page with computed statistics, founder, generations, about text whose every edit needs a reason (revisions kept). Not yet: moderator review of objections and revert (comes with moderation), the tribe tree view beyond the sub-family list | `services/api/src/relatives`, `migrations/010_relatives_pages.sql`, `apps/web/src/pages` |
| News feed, occasions, comments, inbox (FR-030–035, FR-097) | Built: home `/` is the feed for members (welcome screen otherwise) with tabs الكل · الأخبار · المناسبات · عام and the bottom nav الرئيسية · الشجرة · انشر. Posts: text, news about a relative (subtype; consent by the person, or a close relative for an unregistered person, illness or death; nobody to ask is a clear refusal), occasion (date هـ/م and place, no RSVP). Per-post audience with reach counts; server-side visibility through the policy, blocks both ways. Comments with quick replies, likes and saves keyed by post id, author-only WhatsApp share with the exact preview. Inbox `/inbox` (rendered on open, few by design, one comment notice per post per day), consents `/consents`. Scope filters: كل الأقارب · المقرّبون · عائلتي · المحارم والنساء (women only). Not yet: a tribe-wide scope | `services/api/src/feed`, `src/inbox`, `migrations/009_feed.sql`, `apps/web/src/feed` |
| Public invitation and «هذا أنا» (FR-006, FR-008) | Built: «شارك شجرة العائلة» (family link 30 days, text with family name and count only); `/join` and `/join/<token>`: name in separate fields, match says only one/many/none; a claim asks up to ten closest registered relatives in their inbox («هل تعرف فلانًا؟» on `/confirmations`), two «نعم» attach his account to that record only, one «ليس هو» pauses for the super admin, 14 days, one retry, rate-limited per device; he never sees who was asked. No match: he starts his own tree (he, father, grandfather, more ancestors, family, optional tribe). Gaps: while a claim waits he has no tree of his own yet; paused claims need the admin console; correction/objection requests come with moderation | `services/api/src/join`, `migrations/008_join.sql`, `apps/web/src/join` |
| Joining for good, re-invitation, sessions (D-092, FR-004) | Built: a member joins for good once he saves a sign-in (email or Google; optional). Until then any relative may invite him again and the invitation reopens the same account on the new device (old sessions end, inbox notice); a reminder shows on the home screen. Saved accounts recover only by email or Google; the relative's recovery link of D-080 is removed. «هذا الحساب ليس له» (relative's card, «⋯») goes to the super admin, who can detach the account. Sessions listed with «إنهاء» | `src/invites`, `src/persons/invite-send.service.ts`, `src/moderation`, `migrations/016_account_reports.sql`, `apps/web/src/auth/SaveSignInNudge.tsx`, `test/recovery.test.ts` |
| Privacy policy, relative's page, block (D-046, D-059, D-060, FR-076, D-081) | Built: `PolicyService` (layer 4, server-enforced): lineage to every verified relative; unregistered persons lineage only; personal fields by their owner's audience (verified, close, mahrams_women for women only with the approved mahram table, self); a block in either direction hides every personal field. Policy matrix tests (data type × audience × relation × block). Relative's details on the tree card with «اتصل»/«واتساب» when shared; «حظر» with confirmation, silent, audited. `/privacy` «خصوصيتي» with live reach counts and the blocked list. Taps counted per day in aggregate only. Not yet: «طلب يتعلق ببياناتي» row (comes with feedback, FR-096) | `services/api/src/policy`, `migrations/006_privacy.sql`, `apps/web/src/privacy` |
| Add relatives and invite from any node, bulk (FR-013, FR-094) | Built: «أضف قريبًا» on any person in the tree (father, mother, brother, sister, son, daughter, husband or wife, milk mother unconfirmed); a new person only, never changing an existing parent link (that is a correction). «ادعُه» on unjoined living relatives: personal single-use link, editable text that must keep the link, `wa.me` only; resend closes the older link. `/invite`: closest unjoined relatives first, up to 20, then one WhatsApp message each; 50 a day | `services/api/src/persons`, `apps/web/src/tree/TreeActions.tsx`, `BulkInvite.tsx` |
| GEDCOM import (FR-093) and confirmations (FR-026) | Built: `packages/gedcom` (decode UTF-8/UTF-16/Windows-1256, parse, analyse: counts, problems, adoption not nasab, contact data never read, duplicates), API `/api/imports` (preview → commit in one transaction → rollback with dependent-edit check; one running, three a day; same file never twice), pending identity links confirmed at `/confirmations` (the person if registered, else two close relatives; one «لا» rejects). Web `/import` from the tree's «⋯». Tests G1–G13; G14 analysis 1.6 s. **Founding import** (D-091): operator command `founding-cli` on the server: check → trial with 100 % reconciliation → commit → first invitation «إدارة قُربى» → rollback while nobody has joined; 100,000 people commit in about 11 s; runbook `docs/operations/FOUNDING-IMPORT.md`, tests `founding.test.ts`. Gaps in GEDCOM-IMPORT.md §7 (legacy app format, sources table) | `packages/gedcom`, `services/api/src/imports`, `src/changes`, `migrations/005_imports.sql`, `apps/web/src/imports` |
| Tree focus view (FR-012, D-068) | Built at `/tree` from the approved trial: nasab line, grandfather, father among his brothers, the person (title, path in names, mother and spouse links with families, counts), siblings, children; «النساء» toggle (hidden still counted); رجوع · إليّ · ابحث; search by name or «فلان بن فلان», closest first. Server returns only the viewer's verified relatives and only lineage data. Measured on 10,000 invented people: first screen 245 ms, then ~75 ms per tap; axe clean, no overflow. Larger screens (≥ 900 px) open on the drawn tree (Spike B layout ported, window of up to 600 people from four fathers up, cut branches shown «+N», measured 315–384 ms at 10k) with «القائمة» by generation as its text alternative; «شخص واحد · الشجرة · القائمة» switch everywhere | `services/api/src/tree`, `apps/web/src/tree`, `services/api/scripts/seed-large.mjs` |
| Kinship engine | Built: `packages/kinship` (TypeScript port of the Spike A reference engine, edges indexed once; passes the 202 pairs / 930 checks; path in names FR-011, blood path first). API: `person.component_id` + `kin_graph.version` updated in the same transaction as every relation (`src/kinship/graph.ts`), engine cached per component and version (`KinshipService`), `marriage_event` for ended marriages. The completion indicator now counts living 1st–3rd degree relatives who joined. Distant titles stay «قريبك من الدرجة n» (deferred by scope) | `packages/kinship`, `services/api/src/kinship`, `migrations/004_kinship.sql` |
| Profile completion (steps 4–5) | Built: birth year (هـ/م), city and phone with audiences (mahrams_women offered to women only), mother, maternal uncle if she is deceased, spouse, milk mother (unconfirmed), private completion indicator (own data only for now). Every edit writes a `change_set`. Not yet: the iPhone notifications card (needs Web Push) and invitations in the indicator (needs the kinship engine) | `services/api/src/profile`, `src/persons`, `migrations/003_profile.sql`, `apps/web/src/profile` |
| Sign-in after verification (step 3d) | Built: email and password (Argon2id, verify link 72 h, reset link 1 h to verified addresses only, reset ends other sessions, rate limits) and Google (OIDC + PKCE, `openid` scope, links only to a verified account, never creates one). Pages `/sign-in`, `/reset/…`, `/verify-email/…`, `/account`. Tests: API 22, web 16, plus a real-browser run (phone size, axe clean). **Not live yet:** Google needs the owner's OAuth client; mail needs a provider (until then nothing is sent and the app says so) | `services/api/src/identity`, `migrations/002_sign_in.sql`, `apps/web/src/auth`, ADR-0021 |

## 2. Next, in order

All MVP v3 features in `MVP-V3-SCOPE.md` now have a working first version (§1). What remains:

1. **PR #21 merged into `main`** (D-093; no deployment from the merge). **Next:** Codex upgrades the Oracle test server per `docs/operations/ORACLE-UPGRADE-MVP-V3.md` (backup, ARM64 build, migrations to 016, synthetic data, tests). Faults found there are fixed on `main` through new PRs. Real family data is approved (D-096): backups before every upgrade, and no real data in AI tools. Removing the server's protection still needs the owner's approval.
   - 2026-11-13, first real use: an import linked the owner to another person with the same three-part name. Fixed: «من أنت في هذا الملف؟» searches the whole file, shows the lineage up to the fifth father and the birth year, and warns when someone else shares the name, father and grandfather. `/import` now lists earlier imports so a wrong one can be undone. D-094: «هذا أنا» and the import ask for the 4th, 5th… name while several people share the names typed (the join screen's extra names were previously never sent). D-095: an import's anchor also links his fathers upwards and his mother while names agree, in one confirmation. D-097: similar names inside a file are judged by the full lineage and shown with it; «هو نفسه» suggestions need every shared name to agree.
   - 2026-11-13, owner's review of real use (D-099) and PostHog analytics (D-098): built on branch `ccr-6c715840-i5ltb0` (PR #24). Analytics stay off until `POSTHOG_KEY` / `VITE_POSTHOG_KEY` are set; the owner should confirm the PostHog region. Then D-100 (fund without licence), D-101 (women seen by mahrams and women by default), D-102 (tribe at family creation), D-103 (no analytics switch), D-104 (updating a relative's facts from the tree), D-106 (an import shows its plan before the commit — already in the tree, new, not connected, left out — asks «هو نفسه» only where the walk cannot decide, and lets the uploader search the file to see where each person went; numbered D-106 because Codex's research PR #28 holds D-105 and migration 018). The tree's nasab line links the family page and, once linked, the tribe page.
   - 2026-11-14: tribe catalog screens (D-107) over migration 018: `/tribes`, `/lineage/:id` (approved claims only, differing narrations side by side, open review by verified members with reasons kept, «في قُربى» link by a member of that family), API `services/api/src/catalog`. Synthetic catalog for tests and local runs: `services/api/src/dev/seed-catalog.ts`. The production catalog is empty until Codex loads the research data with the owner's approval. Owner-approved tickets 2026-11-14: #34 invite a friend inside each family box (PR #39), #32 timeline sharing with the author's consent (PR #40, migration 019), #31 enabling the existing family fund through its treasurer with three confirmations, the summary, added treasurers and direct help without the fund (migration 020). Codex brief for loading Bani Khalid (D-108): `docs/operations/CODEX-LINEAGE-LOAD-2026-11-14.md`. D-109 lets Claude read the owner's file only when he sends it himself. Import fixes from the owner's report: a cancelled import opened again says so (its staged file is gone; that showed names as `@I…@` and an empty search), and the «هو نفسه» list waits for the plan.
   - Deployment runs 3 and 4 (`deploy-qorbaa.yml`) failed on Oracle within a second (request ids `7fdf23fd01e3da402d012188`, `2838cfac8fb85ab72e6895ea`). The logs are private on the server; Codex has to read them. The site stays on `82a9f2e` until then.
2. **Things that need the owner** (§3): Google OAuth client, a mail provider, VAPID keys for Web Push, `NOTES_KEY`, the Oracle KSA server, real-phone testing (Spike C), each fund's licence number entered in `/admin`.
3. **Known gaps, by priority:**
   - Prototype round (UX-SPEC §10, §11): hide deferred screens, add the new MVP v3 screens, keep `prototype/project/` identical to the Design artifact (needs the owner's Design project).
   - The father's legacy app import (FR-016): needs his export; then reuse the GEDCOM pipeline.
   - Admin console as a separate app (it is server-protected today, inside the member app).
   - ~~Scheduled jobs~~: done 2026-11-13 (`src/maintenance`, hourly: help-request narratives 90 days after closure, import staging, ended sessions, rate events; `MAINTENANCE_WORKER=off` to stop on an instance).
   - Correction and objection requests about lineage (D-050) beyond memories: today through feedback and moderation.
   - Tribe-wide feed scope and the tribe tree page (FR-021) beyond the sub-family list.
   - Distant kinship titles stay «قريبك من الدرجة n» (FR-017 deferred).
4. Before real data: legal review of the unregistered-persons policy (D-050), backup and restore drill (`docs/operations/`), penetration test.

## 2o. Edit restrictions and reports on edits (ticket #147, branch `work/reports`, not merged; owner-approved design)

Migration **056**. (A) `edit_restriction`: append-only (a trigger forbids DELETE and any UPDATE except lifting once), one active row per member and family, written to `audit_log`; only an active `family_moderator` of family F imposes or lifts (`GET/POST /api/moderation/restrictions`, `POST .../:id/lift`); never exposed to the member, no notification. (B) One central check, `assertEditAllowed` in `services/api/src/moderation/edit-restriction.ts`: called in `changeSet()` for every change that takes effect at once (facts, profile birth and names, add relative, set and milk mother, family reference and leave, removal), in `recordRevert` (undo), in `sameAs` (both records, both branches), in the removal proposal, and for imports (commit, rollback, prune) as a bulk refusal. The families a write touches come from the data touched (lineage, else attached, plus the family holding a linked record); the strictest active restriction wins for an indivisible operation. Refusal is a generic 403 `{error:'not_allowed'}`. (C) The tree focus response carries `person.edit` (`full|own|none`) and `canImport`; the screens hide the buttons silently. (D) `content_report` accepts `object_type 'change'`, `report_kind` and `family_id`; routed to the event's family moderators; an event by one of them goes to the admin queue; shown to the moderator through `FamilyLogService.find`. Not covered: founding import (platform operator), admin console person edits (platform admin), the account-page «استيراد» link (no tree data there; the server still refuses).

## 2n. «التعديلات» in «عائلتي» (branch `work/changelog`, not merged; waits for the owner's review)

A read-only family timeline on top of `change_set`. Migration **055** adds `executed_at` and `family_id` (status alone does not prove execution: an import cancel marks a never-applied proposal «reverted», a moderator removal marks earlier removal requests «applied»). Every tree-UI write path records both in its own transaction (`changeSet()` for immediate edits, `apply()` for confirmed identity links and removals, the import, rollback, founding and prune paths for batches, `recordRevert()` for undo). Old rows are backfilled only with explicit evidence and one provable family (applied, normal sensitivity, single active family, or a moderator removal that names its family); identity links, imports, reverted and pending rows are never reconstructed. Read path: `GET /api/changes/family?family=&cursor=` (`services/api/src/changes/family-log.service.ts`): the family comes from the viewer's own membership, cursor on `(executed_at, id)`, the target, the editor, each value, the reason and the kinship are checked separately for the viewer at read time. Kinship is «صلة القرابة الحالية», computed now (four scopes, «صلة غير محددة» when unknown). UI: `apps/web/src/tree/FamilyChanges.tsx`, inside `FamilyPanel`. Not covered: the joining flows (`join.*`, `claim.*`) and `profile.declaration` are not tree edits; `imports/duplicates.ts` operator tools do not record a family. Screenshot: `docs/ux/changelog/family-changes.png`. Tests: `services/api/test/changes-family.test.ts`, `apps/web/src/__tests__/FamilyChanges.test.tsx`.

## 2m. Owner's list of 2026-11-25 (D-199 to D-209)

Done and deployed in two pull requests: #143 (tiers 1–2) and the tier 3 pull request.
- Small fixes:
  - messages read right to left;
  - the city field is a type-then-pick combobox;
  - no bookmarks on posts;
  - public pages show the total number of people;
  - no registered count on the family invitation;
  - words such as «أقاربك» are no longer split.
- Adding a relative: a father who is already known is not asked for.
- Moderator merge of duplicates.
- Invitations: when the father is not in the tree, the check asks for the husband's name.
- Deceased women are named to verified relatives.
- Far relatives appear in games and messages.
- The tree print is drawn as a tree (`docs/ux/print-tree/`).
- One card per person across families.
- «راسله» entry points.

Open:
- Messaging a cross-family (linked) relative.
- «رحّب به» for a relative who joined through another family.
- Showing a linked woman's grandfather-in-law in her nasab.

## 2l. Marketing film «الدم يجمعنا... وقُربى تقرّبنا» (2026-11-24)

An editable Remotion project is in `marketing/video` (README there). It is a 108 s vertical film narrated by ElevenLabs (voice «Mansour»), with no music. The phone shows real app screens, captured from `apps/web/dist` with invented data (`capture/cast.mjs`, D-057). Renders go to `out/` and `deliver/` and are not committed. `REPORT.md` lists what was shown and the gaps:
- No «اكتملت المساهمات» state in the app.
- Games rank branches inside one family, not family against family.

## 2k. Owner's list of 2026-11-24 (D-176 to D-198), migrations 051–054

Built by eight parallel parts plus the messages return, reviewed and integrated by the senior agent. Batch 1 (PR #141): games (F, D-176), editing and the other-parent questions (C, D-177/178), person card, public QR card, viewer-relative titles, «صلة القرابة» (A, D-179–182, migration 051). Batch 2: drawn tree horizontal/vertical (B), linked posts and cross-family join plus the two-family linking review (E, migration 052), Ihsan: fund name and no licence, requester's amount, treasurer addition shows the name and notifies (G, D-185–188, migration 053), imports keep married-in people in their own family, «جودة البيانات», GEDCOM/Excel export, admin import parity (D, D-193–196), messages with anonymous conversations kept separate from named ones, one inbox icon with tabs, no push throttle (J, D-189–192, migration 054), launch screen, transitions, labels that never break, Google's own button (H, D-197–198).

Open questions for the owner:
- Champions: a full score now counts one round per ability (F).
- «جميع الأقارب» posts reach linked in-laws; the server does not yet block an invitation to a linked record, and reach counts leave linked relatives out (E).
- Export shows hidden women as «كريمة»; is an admin import into an existing family wanted (D)?
- Anonymous conversations use the named audience; no «راسله» on the tree card yet; an anonymous block cannot be undone (J).
- Store release: personal or organisation developer account, lawyer review of privacy policy and terms, account deletion scope, Google Play or App Store first (Sign in with Apple, native push). Next polish: code splitting and in-app navigation (H).
- The profile wizard does not yet ask the other-parent questions (C); after sign-in from the public card there is no return to it (A).
- The server deploy kit's `browser.mjs` should be refreshed (Codex/owner) to the repository copy, which accepts the one-screen invitation.

## 2j. Owner's notes of 2026-11-18 20:36 (D-146 to D-150), branch `work/notes-1118b`

- Push: production never sent queued pushes (`PUSH_WORKER=off` in `ops/oracle/runtime/mvp-upgrade.py`); now `on`. **The owner must install the updated deploy kit** (`sudo python3 /opt/qurba/source/ops/oracle/server/install.py` after updating `/opt/qurba/source` to main) and deploy.
- «دخيل» shown as brother and great-grandfather: guard against merging an ancestor into a namesake descendant; CLI `inspect`, `unmerge`, `detach` (D-146). The owner runs `F inspect دخيل` on the server after the deploy and sends the output.
- Back button in the top bar; city in «عدّل البيانات»; women's defaults and kunya (D-147); invitation link as the way in without e-mail (D-148); import root pairing and choices (D-149).
- Person card (D-151) built after the owner's answers; prototype updated.
- **Waiting:** his approval to merge and deploy.

## 2i. Release of 2026-11-18 (D-135 to D-145), branch `work/release-1118`

- Games: full score only with all three abilities; families ranked on their best three plus participation (#76, D-135). A fixed total time per game with a countdown; rounds stored with `rules = 2` (#80, D-136, migration 035).
- Imports: undoing a whole import is refused once anything was done after it (#81, D-137); backup status for the admin (migration 038, `ops/oracle/runtime/backup/`: **not yet installed on the server**, the owner installs it per `BACKUP-AND-RESTORE.md` §3). Excel import with template and row-by-row problems (#82, D-144, `services/api/src/imports/table.ts`).
- Tree: descendants as a tree, folding branches, «أقاربه» (#83, D-138); biography with source links (#84, D-139, migration 036); family numbers (#85, D-140); «تعديلاتي» `/tree/edits` (#86, D-141); WhatsApp links and the family booklet (#87, D-142, migration 037); moderator counts (#88, D-143).
- UX gate #68: item-by-item record `docs/ux/UX-GATE-68.md` (D-145); gathering narrowing folded.
- Tests: API 256, web 166, journeys 51/51, design check; phone widths 360/390 at 100% and 200% text on the new screens, no horizontal overflow (headless browser, synthetic data).
- Still waiting on the owner: results of `F duplicates` / `merge` on the server, then re-importing the corrected file from «استيراد ملف»; real-phone checks; mail provider for email recovery.

## 2h. Copies of one person (D-133), 2026-11-18

- Run on the server: the prune kept 24 of 1,667 people of the import (`aldakheel_tree.ged`) and 21 added in the app; its list showed one wife several times (once per son), the cause of the owner's «wives» report.
- The app now asks before adding a namesake where the person would go (`same_name`, 409; the sheet offers «نعم، هي أمه» / «هو نفسه» / «شخص آخر بالاسم نفسه»).
- `founding-cli.js duplicates` (plan) then `--apply=<N>` merges the certain copies. Code `services/api/src/imports/duplicates.ts`, tests `test/duplicates.test.ts`.

## 2g. Pruning the imported tree (D-132), 2026-11-18, branch `work/tree-prune`

- The owner's first imported file was full of wrong names and links, and members had joined, so rollback was refused. `founding-cli.js batches` and `prune <batch>` (plan, with `--out=kept.csv`) then `prune <batch> --apply=<N>`. Code: `services/api/src/imports/prune.ts`; tests: `services/api/test/prune.test.ts` (including the corrected re-import from the app matching the kept people).
- **The owner runs it on the server** (D-090), after a verified backup, and reads the names there. The real file and names never come into AI tools (D-057).
- After it: he imports the corrected file from the app («استيراد ملف»), not with `commit`.
## 2f. Push: no quiet hours (D-130) and inviting members to turn it on (D-131), 2026-11-17 late night

- PR #74 (branch `work/push-no-quiet-hours`): pushes go out at any hour; preferences and the ten-minute limit unchanged.
- Branch `work/push-adoption` (built on #74): see `docs/ux/PUSH-ADOPTION.md`. New API: `POST /api/push/test`, `GET /api/admin/push` (counts only). No migration.
- Merged 2026-11-18 with the owner's go-ahead (deployed with the November 18 release).
- To check by hand: iPhone (Safari → home screen → enable → test notification), Android Chrome, a blocked browser.

## 2e. Games round 2 (#71), layout pass (#72), removal and import matches (2026-11-17 late night, branch `work/notes-1117b`)

- Decisions D-128 (games round 2) and D-129 (removal, import matches, layout). Migrations 032–034 (`DATA-MODEL.md` §11).
- **Removing a person** (`POST /api/persons/:id/remove`, change kind `remove_person`): only unregistered people without children; applied at once if I added all his records, otherwise confirmed like any sensitive change. Button «احذفه من الشجرة» on the tree card; confirmations card in `/confirmations`.
- **Import**: four or more agreeing names with one match on each side link without asking; every other match offers «هو نفسه · شخص جديد · لا تضفه».
- **«My wife is missing for one of my sons»**: the likely cause is a second copy of the father. The mother sheet now shows the father recorded for that child and warns when he looks like a copy of me (`GET /api/persons/:id/father-check`). **Waiting on the owner**: whether his case is this one or changing a mother already recorded; if the latter, add «غيّر الأم».
- **#72**: bars measured (`frame/useBarHeight.ts`) instead of fixed offsets; one type scale and 44px targets in `app.css`; Bader portal inside the app layer; tabs scroll or wrap; `docs/ux/COMPONENTS.md`. Checked at 360, 390, 430 and 200 px.
- **#71**: `docs/ux/GAMES-R2.md`. Round modes, one pausable clock, fair challenge start, sound, results with separate measures, progress, mastery, achievements, baseline, workout by weakest ability.
- Not done: checks on a real Android phone and iPhone, keyboard and screen reader on a device; conversations with the treasurer and the moderator (still from §2d).

## 2d. Tabs like Twitter/X, app density, Ihsan and conversations (2026-11-17 evening, branch `design/home-r2`)

- Decisions D-124 to D-127 (owner's answers on the prototype `prototype/home-ihsan-r1/`, artifact «رئيسية قُربى والإحسان» version 6).
- **Two tab bars** (D-125): the bottom bar between pages, a top bar inside a page with a count of what is new (`apps/web/src/frame/TopTabs.tsx`; «new» is remembered on the device only). Home «مجلس العائلة · يحتاجك · صِل رحمك» (`home/needs.ts`, `home/SilaFive.tsx`); «احفظ دخولك» is now the first line of «يحتاجك» instead of a banner. Tree «الشجرة · الجدد · عائلتي» (API `GET /api/tree/recent`). Games «العب · التحديات · الأبطال · قدراتي» with the champions strip first and the best beside me (`ranking` in `perAbility`). Ihsan «أساعد · أحتاج · رسائلي».
- **Conversations** (D-124, migration 031, `services/api/src/messages`): only inside a bill, a general need or a gathering; each side named only by choice; `/messages`, `/messages/:id`; inbox kind `message`. Not yet: conversations with the fund's treasurer (the fund's own confidential messages remain) and with the family moderator about a report.
- **General needs**: job, qard hasan, lift, other; no money recorded.
- **App density** (owner, 14:57): one density inside the frame (15px text, 22px titles, compact cards, action rows that never wrap), checked at 390 and 300 px.

## 2c. Owner's notes of 2026-11-17 and UX review #68 (branch `work/notes-1117`)

- Built (D-122, D-123): games by «أسر» in three levels with the full score first; tree print as a drawing (`apps/web/src/tree/artLayout.ts`); pinch zoom; the completion ring always shown; tribe pages summed from their families with duplicates merged on display; direct help: household from the tree, partial = declared counts as received, the helper may show his name to the person in need only (migration 029), no false «تغيّرت حالتها»; likes and comments on every timeline card (migration 030); «بادر» actions for memories, help and «صِل قريبًا» (`/sila`); gatherings by age band; welcome page with «حساب جديد» / «تسجيل الدخول» and the invitation note; joining shows the tribe of each matching family, asks for one more grandfather while several match, and allows a new family when none fits.
- #68 done here: 3, 4, 7, 8, 9, 10 (feed, timeline, fund), 11, 13, 15, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 29, 31, 32, 33, 34, 36, 37 (some in earlier PRs).
- **Waiting on the owner:** the home and Ihsan redesign (notes 14, 15, 24, 26; #68-14 and #68-30): prototype `prototype/home-ihsan-r1/` with four questions sent to him. Do not build it before his answers.
- Data not merged: the two «الدخيل» families under بني خالد are shown once; merging their records needs the owner.

## 2a. Next release (D-118 to D-121): merged and deployed (2026-11-17)

- The owner approved the release and its product choices, and added D-121 (names in the games open the person or family; messages name relatives by kinship), PR #65.
- First deploy (request `9f62fa786b780cac877c71e6`) failed in the server's pre-release browser check: the approved runtime's `browser.mjs` looks for the label «اكتب اسم والدك للتحقق», renamed by note 3. Nothing went live. Fixed in the app (PR #66: «اكتب اسم والدك للتحقق (الاسم الأول فقط)»); the repo copy of `browser.mjs` accepts both wordings once the runtime is reinstalled. **Lesson:** the server checks use the installed runtime, not the repo copy: keep visible labels they rely on (welcome heading «قُربى», «لنبدأ», the father's-name label, «تحقّق», «تم التحقق بنجاح»).
- Second deploy succeeded: commit `c51ee3c`, 28 migrations.
- Still to check on real phones: the tour, gatherings, PDF printing, WhatsApp texts.

### Build history of this release

- Scope `docs/product/NEXT-RELEASE-SCOPE-2026-11-16.md`; inventory, the owner's 28 notes and the status table with each package's acceptance tests: `docs/product/NEXT-RELEASE-INVENTORY.md` §3.
- PRs, stacked in this order (each based on the one before): #54 tree notes → #55 UX/«بادر»/D-119 → #56 games notes → #57 direct help (#31) → #58 tree PDF → #59 wiki → #60 family history → #61 gatherings (#30) → #62 relatives by city → #63 generations, branches and tree quality. Merge in that order (or merge #63 into main after approving all). Migrations 023–028.
- Not merged and not deployed: D-090 and the owner's instruction (no deployment or Oracle change without his approval). After merging, the deploy workflow `deploy-qorbaa.yml` (operation `deploy`) applies the migrations; take a backup first.
- Excluded by D-118 and not built: the eight deferred areas, recurring gatherings, reminders, call tracking, live location.

## 2b. Qurba Games R1 (built, merged and deployed 2026-11-15)

- Approved by the owner with a full exception to D-026/D-038 inside the games (D-113 to D-117); spec `docs/ux/GAMES-R1.md` §0, prototype `prototype/games-r1/` (artifact «ألعاب قُربى»).
- API `services/api/src/games` (scoring in `scoring.ts`, pure and tested), migration `022_games.sql`, inbox kinds `game_challenge`, `game_challenge_done`, `game_congrats`, push category `games`. Web `apps/web/src/games` (engines ported from the prototype, seeded so a challenge replays the same round), `styles/games.css` (gm- classes, tokens only). Routes `/games…` and the public guest round `/g/<token>`.
- Tests: API `test/games.test.ts` (13), web `Games.test.tsx` (5); a real-browser run on a synthetic family played a round, challenged a joined and an unjoined relative, played the challenge, compared, opened champions, branches, abilities and privacy, and took the guest from WhatsApp to the invitation; no overflow at 390 px.
- Watch after launch: the starting tables (`NORMS`) are estimates until each game has 200 rounds; then percentiles take over automatically. The branch formula is Claude's proposal and the owner may replace it.

## 3. Waiting on the owner

**Security decision:** taken (D-092, 2026-11-13) and built; see `docs/quality/SECURITY-REVIEW-2026-11-13.md`.


| Item | Why |
|---|---|
| Oracle Cloud account, home region **Saudi Arabia Central (Riyadh)** | Server for a real link test from his phone, and Spike C. Give him step-by-step instructions to create limited access; never ask for his password. |
| Google Cloud project with an OAuth client | Google sign-in is built and hidden until `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Redirect URI: `<APP_ORIGIN>/api/auth/google/callback`. Give him the steps; he pastes only the client id and secret into the server's secret store, not into chat. |
| An email sending provider | Chosen: Resend's free plan through SMTP (D-301). The owner creates the account, verifies `qorbaa.com` (DNS records) and puts the six mail settings in `integrations.env`. |
| GED tool report (counts only) from his father's app | Import planning. He runs `tools/gedcom-check` himself; the real file never enters AI tools. |
| Ten testers (three aged 60+) | Spike C. |
| Legal review | Fund: done (D-089); each fund still needs its licence number entered by the super admin. Unregistered-persons policy before real data. |

## 4. Working notes

- **Local database:** `bash spikes/kinship/db.sh start` (PostgreSQL 16 on port 54329, user `spike`, socket `/tmp`); create `qurba_dev` and `qurba_test`. API tests: `TEST_DATABASE_URL=postgres://spike@localhost:54329/qurba_test pnpm --filter @qurba/api test`. Demo link: `pnpm --filter @qurba/api seed:demo` (7 people) or `pnpm --filter @qurba/api seed:large` (10,000 invented people, prints an invitation and the father's name).
- **Before tests:** `pnpm --filter @qurba/tokens build && pnpm --filter @qurba/arabic build && pnpm --filter @qurba/kinship build && pnpm --filter @qurba/gedcom build`.
- **GitHub:** use the REST API through `gh api` (GraphQL is blocked in this environment). Branch, PR, wait for the `check` run, then merge. If `origin/main` is missing locally: `git fetch origin main` and rebase on `FETCH_HEAD`.
- **Design system:** every colour, font and radius from tokens; `apps/web` test fails otherwise.
- **Real names:** never commit real family data. The owner's persona for the private tree trial is passed to `spikes/tree-render/focus/build.mjs` as a file outside the repository.
- **Trial artifacts (claude.ai, private to the owner):** tree trial «شجرة قُربى للجوال»; prototype and design-system artifacts are listed in `CLAUDE.md` / `AGENTS.md` where relevant.
- **Sign-in settings:** `APP_ORIGIN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MAIL_TRANSPORT=dev-console` (development only: prints mailed links to the API console). Behind a reverse proxy, enable Express `trust proxy` so rate limits see the real IP (not set yet: no server exists).
- **Spike C watch point:** a WhatsApp in-app browser keeps its own cookies. Email and password work inside it; Google may refuse there, and «افتح في المتصفح» opens a browser without the first session (the invitation link is single use). The step 3d screen therefore recommends email and password inside in-app browsers. Measure this on real phones.
- **Prototype round pending:** hide deferred screens and add GEDCOM import, reports and moderation, feedback (UX-SPEC §10 and §11), keeping `prototype/project/` identical to the Design artifact.


## 2026-11-13 — Saudi lineage research engine (review branch)

Branch: `feat/saudi-lineage-research-engine`, draft [PR #28](https://github.com/agenticfactory15/qorbaa/pull/28), based on the specification branch of
PR #25. D-105 records the owner authorization and later factual-research instruction.
Migration 018 is additive: independent historical claims/evidence graph; live
persons, memberships, permissions and kinship are unchanged. No production action,
main merge or publication. Runbook: `tools/lineage-research/README.md`; source audit
and coverage: `data/lineage-research/SOURCE_AUDIT.md`, `COVERAGE_REPORT.json`.

Full digital ranges fetched/scanned: S01 924, S02 845 distinct displayed pages,
S04 11097, S07 176; S03 is one unpaginated HTML document. S05/S06 were inspected as
discovery/context only. Outputs include 377 Saudi family candidate records, not a
certified deduplicated corpus, and no approved real assertions. All original page
units retain manual-review work: OCR, continuations, exact entry types, edition
identity, aliases and cross-source matches still need review. This is a broad first
pass, not completion of the owner's historical census.

Real inputs, page snapshots, resumable state, CSV/JSONL and a PostgreSQL trial copy
are private under `/workspace/lineage-private/` in this task workspace; never commit
them as fixtures. The synthetic demo is reproducible with `demo.mjs`. Resume only
the existing state for further work, and inspect final report for test evidence and
remaining work. There is no automatic background job after this session ends.

### Research round 2: Khalid focus and import preparation (2026-11-13)

Read `data/lineage-research/KHALID_ROUND2_REPORT_AR.md` and
`docs/architecture/LINEAGE-IMPORT-DESIGN-AR.md` before using any previous export.
The old 28 Khalid candidate identifiers are excluded from a separate private review
cohort. It contains 104 Saudi Khalid affiliation/historical-association family source
records, one unresolved owner report, and one explicitly scoped homonym comparison
household. These are not unique certified families; zero public approvals.
Private directory: `/workspace/lineage-private/khalid-round2/`.
Do not combine old and new Khalid exports as independent families. The original
full-source state remains untouched for resumption. Migration 018 follows current
main's 017. D-105 replaces the research draft's provisional decision number, whose
verbatim history is retained in ADR-0022. No production/publication authorization.

### Deployment preparation (2026-11-14)

Read `docs/operations/LINEAGE-RELEASE.md`. The candidate deploys internal research
infrastructure only; production data import and public genealogy are excluded.
Offline checksummed packages use `tools/lineage-research/release.mjs`. The actual
017-to-018 application-runner rehearsal preserves every populated synthetic app
table through migration/import/withdrawal. The Oracle check image now needs Python;
refresh the root-owned deployment kit with its existing installer after final
approval and merge, before running the approved deployment workflow. A dedicated
CI job exercises that check image's missing Git/data and internal-db conditions.
Do not remove the test-database guard or claim corpus verification from deployment.

### D-108 production load path (2026-11-14)

Production loading of the approved Bani Khalid round-2 digest is now authorized
by the owner; see CODEX-LINEAGE-LOAD-2026-11-14.md. Implementation/runbook:
`tools/lineage-research/production.mjs` and
`docs/operations/D108-PRODUCTION-IMPORT.md`. Ordinary test-only connection guards
remain. The immutable old package must be verified at original commit 2efecf6;
newer app commits are not a reason to relax its verifier. D-108 projection keeps
all claims needs_review and all entities internal, preserves original statuses in
run detail, processes supported page transcriptions without claiming human review,
and leaves excerpts null. Actual production execution/backup and member screenshots
must be returned by authenticated server Codex/owner; workspace tests are not proof
of a production load. No production result has been recorded in this entry.

### D-110 local-backup amendment

For the D-108 import only, the owner removed the second-server/off-host backup
requirement. production.mjs accepts a fresh local restore/key-backup receipt without
`off_host_copy_verified` (also accepts a legacy false field). A verified local dump,
isolated restore and private local NOTES_KEY copy remain mandatory. Do not fabricate
an off-host attestation. The approved package digest and all import guards remain.
