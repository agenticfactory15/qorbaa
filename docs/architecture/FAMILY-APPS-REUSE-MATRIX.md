# Family apps R1 + #234: reuse matrix (D-268)

- **Date:** 2026-12-10 · **Baseline:** `prototype/white-label-r1` after merging `main` 53e21ed.
- **Method:** a code and SQL inventory of `services/api` (migrations up to 062) and `apps/web/src`.
  - Key claims were checked by grep: anchor required at `imports.service.ts:405`; VAPID fallback at `push.service.ts:24`; 9 relations at `relatives.service.ts:25`; life `unknown` supported at `:391/:478`; `AddRelativeSheet` takes any node at `TreeActions.tsx:67`; «No ادمج الكل» at `ImportScreen.tsx:16`.
  - Items marked *unverified* must be confirmed at the start of their work package.
- **Legend:**
  - **R** reuse as is;
  - **E** extend the existing code;
  - **N** new, justified only where nothing exists;
  - **⚠** a duplication risk that needs the owner's decision (see the plan, §9).
- **Prototype:** the components come from `prototype/family-apps-r1/src` (DELIVERY.md §5). They are moved in as **visual components only**; the store, mock and panel are not.

## 1. Server (services/api)

| Capability | Existing (path · endpoint · table) | Action | What changes |
|---|---|---|---|
| Family search and create | `join/join.service.ts` `families()` :212, `tribes()` :256, `match()` :330, `start()` :639 · `GET /join/families`, `POST /join/start` · `kin_group`, 023 `family_names` | **E** | Return `exact` / `possible` tiers with a `why` (different tribe, spelling). Before `start()`, the client must show the review list (no duplicate before review). |
| Join, claim and lineage verification | `join` `beginClaim()` :352, `answerClaim()` :405, `status()` :699, `vote()` :730 · 008 `verification_ask/vote`, 041 `join_questions`, 021 `join_as_child` | **E** | #234 GAP-R1/R2 state machine (waves, `disputed`, `expired_unlinked`). Pending scope = spouse and children only (F4-01). Fallback to relatives' confirmation when there is no safe question (F4-04). |
| Accounts and auth | `identity/*` `sessions.service.ts` `create()` :15, `google.service.ts`; 057 `oauth_android_result` (hashed ticket + challenge) | **R** + **N** (thin) | New `sso_handoff_ticket` (ADR-2), copying the 057 shape and reusing `hashToken`/`newToken` and `SessionsService.create`. `oauth_android_result` is not changed. |
| Personal invites | `invites/invites.service.ts` `createPersonal()` :60, `verify()` :173, `notMe()` :229 · `invite` (001) | **E** | Branded origin in links. Keep the invite context through to general Qorbaa (F4-05). Confirm in WP4 that the approved reuse-until-sign-in rule still holds. *Unverified:* a resend currently closes the older link. |
| Family link `/f/:slug` | `join` `familyInvite()` :108, `saveFamilyInvite()` :128, `linkInfo()` :171 · 045 `invite_slug`, 046 invite page | **E** | Serve on `{slug}.qorbaa.com` (ADR-1). The slug is a candidate for `family_app.subdomain_label` but is **not** the same field (it can be renamed; the app label is locked after install). |
| Add relatives (any target) | `persons/relatives.service.ts` `add()` :471 (any `nodeId`), `access()` :342, `addOptions()` :726, `motherOptions()` :777, `childOptions()` :811, `linkMilkMother()` :687, `sameAs()` :845 · `relative-match.ts`, `limited-relatives.ts` · 024, 043, 049, 050, 052 | **E** | Add `existingFor(target, relation)` (the registered relatives of that category, filtered by `PolicyService.visible`). Make matching outcomes explicit, including a spouse in another tree via the limited link with no copy. Children of a spouse are explicit, never pre-linked (F3-09). |
| Bulk add relatives | none (single `add()` only) | **E** | `POST /persons/:id/relatives/batch` loops over `add()` with GAP-R4 split outcomes: save / gov_request / review / dependent-held. **Not** a second add path. |
| `profile.addKin()` :270 | a self-only slice of add | **E** (route to the shared add contract C2) | ⚠ Already a partial duplicate. New entry points must call `add()`, not `addKin`. |
| Kinship and relatives network | `kinship/kinship.service.ts` `relativesWithin()` :83, `graph.ts`; `relatives/pages.service.ts` `closeRelatives()` · `kin_graph` (004) | **R** | My-relatives data and the "effect on the network" come from here. The graph is not rebuilt. |
| Import (GEDCOM/Excel) | `imports/imports.service.ts` `preview()` :246, `plan()` :487, `commit()` :545, `rollback()` :623, `walk()` :179, `choices.ts`, `duplicates.ts`, `write.ts` · 005, 015, 033, 040 | **E** | Server-side category per row (ready / matched / review / dup / excluded / deferred) and reason. A bulk decision shape (`{scope: category\|filter\|ids, action}`) with server-side safety rules: no merge in bulk, and ambiguous rows are individual only. Dependents' effect is reported before confirm. Pre-commit decision log with undo. D07 caps (500/2000/3000) fixed. GAP-R6 14-day drafts. **No second pipeline.** |
| Governance and approvals | `governance/governance.service.ts` `gate()` :163, `register()` :56, `vote()` :406 · 058, 061, 062 | **R** | All approval-needed writes go through `gate()`. No new queue. |
| Privacy and visibility | `policy/policy.service.ts` `visible()` :61; `family-privacy.ts` (women default `mahrams_women`) · 006, 039, 044 | **R** | Every new read (existing-relatives list, match results, comparison rows) goes through `visible()`. Match text never reveals a protected record (F3-11). |
| Push, inbox and prefs | `push/push.service.ts` (`CATEGORIES`, `drain()`), 013 `device`, `push_outbox`, trigger `inbox_item_push`; `inbox.service.ts` | **E** | ADR-4 lane column, `device.app_id`, `VAPID_SUBJECT` fix (:24). New kinds are added to `CATEGORIES`. Writes go to `inbox_item`, never straight to `push_outbox` (the trigger already queues them). |
| Family announcements | none | **N** (approved ADR-4/R7.4) | `family_announcement` audit table plus an `inbox_item` kind. **Not** a feed post (feed stays news). |
| Profile, completion, join ratio | `profile/profile.service.ts` `completion()` :156, `setBirth/City/Phone`, `setAudience` · 003, 036, 042; joined flag in `pages.service.ts:182` | **E** | 13 relative items. «ليس لدي» blocked where confirmed relatives exist. The join ratio stays separate from the percent. |
| Reminders (dismiss and reopen) | none server-side; `maintenance.service.ts` `run()` is the job runner | **E** (small) | Persist closed reminders per account (small table or a jsonb on the account prefs; *decide in WP7*). Hide a reminder automatically once its goal is met. |
| Family settings and modules | `governance` family policy; `moderation` family tools | **E** | `family_app.hidden_modules` (UI-only, SA2) edited from the app console; governance stays in `/family-settings`. |
| Family app config, revisions, alias, metrics, push exceptions | none (confirmed absent) | **N** (approved ADR-3/6, D-262) | `family_app`, `family_app_revision`, `family_app_alias`, `family_app_daily_metric`, `onboarding_push_exception`, plus `account.selected_app_id`. One new module `family-apps/`. |
| Per-origin manifest and icons | static `apps/web/public/manifest.webmanifest`, `sw.js` | **E** | The server renders the manifest per host from `family_app.branding`. A PNG icon pipeline (192/512/maskable, never SVG-only). The general manifest is unchanged. |
| Eligibility (which app) | `kin_group`, `membership` | **N** (query only, ADR-5) | A recursive CTE over the active lineage membership. No new tables beyond the above. |

## 2. Web (apps/web)

| Area | Existing | Action | What changes |
|---|---|---|---|
| Public landing | `App.tsx` static `ul.feature-grid` (6 items), `PeopleCount` | **E** | Carousel (scroll-snap) with the six approved cards from the prototype (`landing.tsx`: Kinship uses the real `KinshipDetail`, Games, News). Copy changes F6-02. Small-phone news card F6-03. |
| Install nudge | `frame/InstallNudge.tsx` (home, after sign-in saved) | **E** | Export it for the branded landing and the invite flow. Lead with `beforeinstallprompt` and «تثبيت التطبيق». |
| Push permission | `notifications/push.ts`, `PushPrompts.tsx` (`PushAskSheet`, `PushSteps`) | **R** + **E** | The mandatory/optional policy and exception paths, and the revoked state («الإشعارات متوقفة»). |
| Search, create, join | `join/JoinFlow.tsx` (steps family … started), `JoinStatusView`, `TribePicker` | **E** | Exact vs possible lists with the reason, review before create, app vs general choice after the tree, pending scope, non-lineage options. ⚠ No new flow. |
| Invite landing | `invite/InviteFlow.tsx` (`/i/<token>`) | **E** | Branded welcome, tree count plus value bullets (no joined count), install primary, browser as a text link only when allowed, all outcome states. |
| Sign-in | `auth/AuthScreens.tsx` `ChooseSignIn`, `SignIn` | **R** | Plus an SSO handoff receiver route. |
| Add relatives | `tree/TreeActions.tsx` `AddRelativeSheet` (any node, `initial`), `MilkMotherChoice`, `RelativeFamilyMatch`, `MotherSheet`, `DuplicateSheet`, `InviteSheet` | **E** | Context chip «تضيف لـ…». Registered list per category. Progressive fields. Life «لا أعرف». Separate «شخص آخر». Match outcome texts. Relation shown before confirm. Explicit spouse-children links. Invite after add with an editable preview. ⚠ No second form. |
| Bulk add | `tree/BulkInvite.tsx` is bulk **invite** only | **E** | A multi-row mode inside `AddRelativeSheet` (children/siblings) calling the batch endpoint. |
| Entry points | tree card «أضف قريبًا» (`TreeScreen.tsx:292`), `ProfileCompletion` (self), `?fix=father` | **E** | Empty-slot add in the tree (*unverified* in `BranchView`), kinship card actions (`KinshipDetail`), my-relatives, completion, setup. All open `AddRelativeSheet` with the right `node`. |
| «أقاربي» (relatives by relation) | **Exists:** `KinSection` in `tree/TreeScreen.tsx:530`, grouped by relation (parents, spouses, children, siblings, grandparents, paternal uncles/aunts, maternal uncles/aunts, grandchildren, nieces/nephews, cousins, in-laws, milk), fed by `GET /kin/:id` (`TreeService.relativesOf`). Related lists: `FamilyPanel`, `SilaFive`/`Sila`, `CityRelatives`, `FamilyConnections` | **E** (D-271) | Keep the relation grouping as primary; side/in-law views are optional filters. Give it a direct route for the signed-in person. Add slots, invites and reminders on the same components. The other lists keep their contextual entry points but share the kinship engine and components. |
| Kinship | `tree/KinshipView.tsx` `KinshipBox`, `KinshipDetail` | **E** | Action row (add, invite) by permission. Copy F6-02. |
| Import | `imports/ImportScreen.tsx` (upload, `FindInFile`, `same/skip/keptNew`, `fillMode/newMode`, commit, rollback), `moderation/FoundingImport.tsx` | **E** | A categories bar with in-category search; a bulk action bar with a scope count and dependents preview; a comparison row (imported vs existing: similarities and differences); names instead of line numbers (line kept as a secondary detail); a pre-commit undo; the post-import next step (family invite primary). ⚠ No new import screen. |
| Completion and reminders | `profile/ProfileCompletion.tsx` (join ratio line already separate), `home/needs.ts` `loadNeeds()`, `CompletionRing` | **E** | 13 items, closable/reopenable reminders, personal-data models, expected effect. |
| Family settings and setup | `governance/Governance.tsx` `FamilySettingsPage`, `FamilySetup.tsx` | **E** | Split «التعريف بالعائلة» from «تنظيم حوكمة العائلة» (links to #152 settings). After setup, «ادخل إلى تطبيق عائلتكم» (F5-06). |
| App wizard, preview, publish, console | none | **N** (approved R1 scope) | Move the prototype visuals in: `wizard.tsx` (themes, logo modes, logo prompt, cover-where, message fields, lock path), `ui.tsx` (`AppIcon`, `NameMark`, `brandVars`, `contrast`), `console.tsx`. **Preview button next to Publish (F2-01).** Bind them to the `family-apps` API. |
| Shell and branding | `frame/AppFrame.tsx`, `BottomNav`, `frame/theme.ts` | **E** | Host-aware branding (name, icon, colours via CSS variables). Hidden modules hide entry points only. Admin entry from inside the app. |
| Tokens and theming | `design-system/tokens.json` → `packages/tokens` → `tokens.css`; `apps/web/scripts/check-design-system.mjs` blocks literal colours and a manifest that differs from the tokens | **E** (D-270) | Add a **family theme layer**: the 8 named themes as token sets in `tokens.json`; custom colours are runtime variables with derived support colours, contrast and dark mode. Approved in D-270. |
| Shared Sheet component | none (inline `div.sheet` everywhere) | **E** (opportunistic) | Extract only when a package touches several sheets. No big-bang refactor. |

## 3. Top duplication risks (watch in every review)
1. A second add-relative form or service next to `AddRelativeSheet` / `RelativesService.add`. `profile.addKin` is already a partial duplicate.
2. A fourth matcher. Matching lives in `relative-match.ts`, join `match()`, imports `duplicates.ts` and `sameAs`. Reuse `relative-match.ts` and the import duplicates, and do not add another.
3. A second family search, invite table, token scheme or approval queue.
4. A second import pipeline or review screen for bulk decisions.
5. Writing to `push_outbox` directly. The double send is caused by the `inbox_item` trigger.
6. Overlapping relatives lists: unify data and components per D-271, not pages.
7. A parallel theming layer, or literal colours outside the tokens (D-270).
8. Read paths that skip `PolicyService.visible()`.
