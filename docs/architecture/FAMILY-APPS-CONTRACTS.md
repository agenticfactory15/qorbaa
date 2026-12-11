# Family apps R1 + #234: shared contracts, access model (GAP-R5), ownership and migration registry

- **Status:** binding under D-273 (2026-12-10).
- **Date:** 2026-12-10.
- **Baseline:** `main` 53e21ed (migrations up to `062`).
- **Scope:** every package of [FAMILY-APPS-R1-TECH-PLAN.md](FAMILY-APPS-R1-TECH-PLAN.md).
- **Rules:**
  - A package that depends on a contract starts only after the contract and its acceptance tests are approved.
  - A contract has **one owner**. Other packages consume it and do not modify it. A change goes back to the owner.
- **Evidence:** a code trace of all 33 files that use `component_id`, `componentOf` or `connected`, with key claims grep-verified:
  - `person_link` excludes only `limited_family_link` (049:8);
  - `policy.allowed()` opens with `kin.connected` (`policy.service.ts:24`);
  - `COMPONENT_REFS` (`graph.ts:9`).

## C0. Access model and family isolation (GAP-R5, #223, FB-AC01)

### C0.1 Findings
- **Components merge families.** `component_id` is a connected set over every confirmed parent, current-spouse and milk edge (`kinship/graph.ts`). A marriage across families therefore merges both families into one component. No lineage test applies.
- **About 70 call sites use "same component" as an access rule:**
  - about 20 inline `p.component_id = (select …)` SQL sites;
  - about 25 `connected` calls;
  - several `me.comp` equality checks.
- **What leaks to a non-lineage relative** (daughter's child, spouse, in-law, maternal half-sibling, milk):
  - the full tree and search (`tree.service`);
  - feed candidates (`feed.service:147`);
  - leaderboards and digests (`games`);
  - gatherings;
  - direct help;
  - the fund lookup (`ihsan.service:101`);
  - messages with the `verified` audience;
  - timeline shares;
  - the family log;
  - city and birthday lists;
  - the import anchor (`imports.service:316`);
  - report intake;
  - a group moderator's reach, widened to the whole component (`moderation.service:192–420`);
  - the privacy rule itself: `lineage` and `verified` fields are open to the whole component (`policy.service:24`).
- **Already lineage-aware:**
  - `treasurer.service` (requires `lineageGroup`);
  - `games.service:398`;
  - `pages.service` member lists (`basis='lineage'`);
  - `edit-restriction.ts`;
  - `admin-scope.ts`.
- **A partial mechanism exists:**
  - `relation.limited_family_link` (049), `person_family_link` (050) and `family_link_suggestion` (052) keep a *new* cross-family link from merging components.
  - `limitedRelatives()` builds a two-component engine that exposes only `kin.close` relatives.
  - It applies only to links created as limited. Existing ordinary edges still merge.

### C0.2 Six distinct questions, six predicates (no predicate answers another's question)
| Predicate | Question | Source of truth | Used for |
|---|---|---|---|
| `kinship(a, b)` | How are these two related? | `kin_graph` engine (component) | Titles, degree, paths. **Never an access rule by itself.** |
| `seePerson(viewer, p, field)` | May the viewer see this person or field? | `policy.allowed()` with its first line changed to `inScope(viewer, p)`, then the audience, blocks and women's default (D-101) unchanged | Tree, search, person pages, lists, match results |
| `inScope(viewer, p)` | Is p within the viewer's relatives scope? | `sameLineageFamily(viewer, p) OR kin.close(viewer, p)` (D-047), plus `limitedRelatives` bridges | All person reads |
| `lineageMember(viewer, family)` | Is the viewer a verified lineage member of this family? | `membership` with `basis='lineage'`, active | Family services, app eligibility |
| `familyService(viewer, family, resource)` | May the viewer use this family's service item? | Lineage members: by the item's audience. Non-lineage close relatives: only items authored by someone `inScope` **and** with audience `close` or narrower. Never fund admin, decisions or the full tree (FB-AC01) | Feed, games, gatherings, direct help, timeline, messages |
| `adminOf(viewer, family, power)` | Admin or financial right? | `roles` scoped to the lineage family (`family_moderator`, treasurer and similar) | Moderation, governance, fund, imports into the family, app console |
| `appEligible(viewer, app)` | May the viewer use this family app? | ADR-5 recursive CTE over the active lineage membership | Family origin entry, push binding |

### C0.3 Mechanism alternatives (Q6, decided D-275: B adopted)
| | **A. Split components at non-lineage edges** (extend `limited_family_link` to all such edges, existing ones included, by data migration) | **B. Central predicates (recommended)** (an `AccessService` with the C0.2 predicates plus SQL fragments; components stay a kinship-only unit) |
|---|---|---|
| **Change** | Graph data: recompute every component; backfill the `COMPONENT_REFS` tables | Code: about 70 call sites move to the predicates; a `family_id` column is added to family-service rows (post, gathering, direct help, timeline share), backfilled from the author's lineage family, so lists filter in SQL |
| **Data risk** | High. It mutates existing relations and components. The in-law and milk kinship across a cut needs two-component engines everywhere. `admin-scope`, `NO_FAMILY_SQL` and `edit-restriction` ("attached = same component") break | Low. Additive columns. No graph mutation. Reversible by code |
| **Maintenance** | Every new feature must know about cut edges | One place to read and test. New services call the predicates |
| **Cost** | High, and hard to stage | Medium. Staged by resource class (below). Each stage is testable |
| **Existing users** | Changed by the data migration | Covered automatically (the rules are evaluated at read time). Affected users get the calm explanation (GAP-R5) |

**Recommendation: B.** It is the owner-approved outcome without mutating genealogy data, it reuses `limitedRelatives`, `lineageGroup`, `roles` and `policy.allowed`, and it gives #223 one matrix to verify. Because A and B differ materially in data risk and cost, **Q6 goes to the owner**. Until then, no package changes access code. Work that does not touch access continues (WP8, the contract drafts, the WP2 preview/save split).

**Implementation Status (`D-275`, `D-286` / `U-5`, 2026-12-11 — Complete):**
1. **Stage 1 (`#250`, `067`)**: `AccessService` (`C0.2` predicates + SQL fragments `IN_LINEAGE_FAMILY_SQL`, `SAME_LINEAGE_FAMILY_SQL`) and additive `family_id` on `post`, `gathering`, `direct_help`, `timeline_share`.
2. **Stages 2–5 & `U-5(c)` (`072`, integrated R1)**: added nullable `family_id` + unambiguous active-lineage backfill on `need_request` & `content_report` (plus nullable `gathering.component_id`); migrated all 12 protected modules (`feed`, `messages`, `gatherings`, `ihsan`, `games`, `timeline`, `policy`, `moderation`, `catalog`, `changes`, `relatives`, `family-apps`) to `AccessService` / `family_id` / `group_id` with an automated zero-`component_id`/`componentOf` static guardrail (`test/u5-gap-r5-complete.test.ts`); added `ATTACHED_FAMILY_PERSONS_SQL` & `kinNodes` without splitting graph components; consolidated E3 in `FamilyAppsService` (`eligibility()` & `announce()`) onto `AccessService.appEligible` / `appEligibleAccountsForGroup`.
3. **`U-5(a)` & `U-5(b)` (`D-284`, `D-285`)**: suppressed hidden living women in `same_name` and `add-options` (`hidden: 0`, hidden `personId` removed from API/UI); enforced `presence.ts` (`seesWoman`, `hiddenFrom`) across disconnected cross-family women while preserving bridged cross-family kinship.

## C1. Matching (people and families)
- **One matcher per question; no fourth matcher:**
  - person in a family or relative circle: `persons/relative-match.ts` (`matchRelative`);
  - family by name and tribe: `join.service` `families()`/`match()`;
  - duplicates inside an import file: `imports/duplicates.ts` and `choices.ts`.
- **Shared parts** (extracted from the current code, owned by WP2): name normalisation and `family_key`, and the result type `MatchResult = { kind: 'none' | 'one' | 'ambiguous'; person?; next?; scope: 'same_family' | 'other_family' | 'limited' }`.
- **Results are filtered by `seePerson` / `hiddenFrom` (`U-5(a)`, `D-284`).** Protected living records never leak via exact/ambiguous matches, `same_name`, `add-options.hidden` counts, or family matching (`matchRelative` omits `personId` for limited links and `add()` skips `same_name` for hidden women).
- **Single E3 source of truth (`U-5(c)`, `D-286`):** `FamilyAppsService` delegates app & announcement eligibility to `AccessService.appEligible` / `appEligibleAccountsForGroup`.

## C2. Add relatives: preview never writes; save only after confirmation (owner: WP2)
- **Today:** `RelativesService.add()` runs the validations and `matchRelative` **inside the write transaction** (`relatives.service.ts:545–600`). In search mode with no match it proceeds to create the record.
- **Contract:**
  1. **Resolve phase.** Extract `resolveAdd(actor, target, input)`: all validations, the target's allowed relations, the existing relatives of that category (`seePerson`-filtered) and the match, with **no writes**. It runs in a read-only transaction. The same function is used by preview and by save.
  2. **`POST /persons/:id/relatives/preview`** returns:
     - an outcome code (C8);
     - the relation shown in words;
     - the effect on the network;
     - whether approval is needed;
     - a `fingerprint` (hash of the input + the target's graph version + the match id).
  3. **`POST /persons/:id/relatives` (save)** requires `confirm: true` and the `fingerprint`. It re-runs `resolveAdd` in the write transaction, re-checks permissions, the graph version and the match, and refuses `stale_preview` if anything changed. Then:
     - it writes directly; or
     - it registers through `GovernanceService.gate()`; or
     - it creates a limited link, never a copy (F3-08).
  4. **Bulk:** `POST /persons/:id/relatives/batch` previews every row, then saves per row on confirm with GAP-R4 split outcomes:
     - saved;
     - `gov_request`;
     - kept for review;
     - dependent held when a prerequisite row is not saved.

     Each row is atomic, with no duplicate across rows (in-batch de-duplication by C1).
- **Shared callers:** `profile.addKin()` and every entry point (tree slot, card, «أقاربي», kinship, completion, setup) call the same contract.
- **Life status:** `unknown` is the default when not given (already supported, `relatives.service.ts:478`).
- **Spouse's children:** selected explicitly (`opts.children`), never pre-linked (F3-09).

## C3. Creating and linking records (owner: WP2; WP1 consumes)
- **Create:** `add()` for one relative; `imports/write.ts` for a batch; `join.start()` for a new family. No other insert path for `person`/`relation`.
- **Link to an existing record:**
  - an identity link (import `same`, confirmed by the member);
  - a limited cross-family link (049/050);
  - `sameAs` merge of duplicates: never automatic (D-042), never in bulk (F1-03).
- Every create or link is in one change set, attributed, and revertible (D-042, #224).

## C4. Identity verification (owner: WP3; updated `U-7` / `D-287`)
- Reuse `invites.verify()` (personal), the `join` claim, questions and votes (D-153, GAP-R1/R2/R3), and the 057 hashed-ticket pattern for SSO (ADR-2).
- Empty confirmation waves (0 eligible askee candidates) advance immediately from wave 1 to wave 2, and immediately refer empty wave 2 to `expired_unlinked` for moderator assistance (`U-7`), while non-empty waves preserve the 7-day TTL and 2-wave limit.
- Family-link claims keep `'أحد أفراد العائلة'` when inviter relation is unknown or protected by privacy, revealing the actual relation only when known and permitted.
- Family governance exposes `flexible` (1), `balanced` (2), `conservative` (moderator), and `custom` (1..3); an `info_incorrect` objection triggers review and is never overridden by extra positive votes.
- No second challenge store.
- Switching origin never carries or skips verification (F4-06).

## C5. Governance and approvals (owner: governance module; unchanged)

**First family-app draft (WP5/WP6):** an authorized `GET /api/family-apps/:groupId/draft` before creation returns HTTP 200 with `Content-Type: application/json` and the literal JSON body `null`, not an empty HTTP body. The read creates no application or alias. Unauthenticated/non-moderator requests remain 401/403. Clients must not turn malformed successful responses into a draft object. The existing founder browser gate now covers empty console → wizard → first save/publish → console reload against the real backend; `wp5-family-apps.test.ts` verifies the wire contract and authorization boundaries.
- Every approval-needed write is registered with `GovernanceService.register(op, fn)` and called through `gate()`.
- New ops: `relatives.addBatchRow`, `imports.decision` (if a family rule requires it), `familyApp.publish`, `familyApp.rename` (pre-lock only).

## C6. Completion and reminders (owner: WP4)
- **Derived, never stored:**
  - relations recorded or inferred (kinship engine);
  - who joined (`person.account_id`);
  - the effect of an added, edited, approved or reverted relation;
  - the 13 items and their approved weights (`profile.completion`);
  - the join ratio (separate from the percent).
- **Stored (only these):**
  - (a) the user's confirmation that a category is complete or «ليس لدي». This is refused while a confirmed relative exists in that category, and invalidated automatically when one is added later.
  - (b) the reminder state: closed or reopened, with a timestamp.
- **Rules:**
  - Closing a reminder never changes the data or the join facts.
  - Dismissing a reminder never implies category completion (`ProfileService.completion` counts `items.filter(i => i.state !== 'none')`, keeping closed items in `applies`, `D-288`).
  - A reminder disappears when its goal is met (derived), whatever its stored state.
  - The indicator is for reminding, never for rating the user.
- **Storage:** the smallest sustainable choice, decided in WP4. Extend the existing prefs if they fit (a)+(b) cleanly; otherwise one small table.

## C7. Family app address lock (owner: WP6; WP5 provides signals)
- **Before the first install:** an authorised family member, including the moderator, can change `subdomain_label`.
- **After the first install:** locked for good. Uninstalling, rolling back, changing identity or republishing never unlock it. The label is not part of the revision snapshot.
- **Lock signals (any one):**
  - install accepted;
  - `appinstalled`;
  - a standalone launch;
  - a `device.app_id` binding;
  - an SSO handoff into the origin.
- **iOS uncertainty (Q5, decided D-274: recommendation adopted):** «Add to Home Screen» on iOS can leave no server trace.
  - **Recommendation:** also lock at the **first exposure to members**: the first invite generated, or the first visit by a non-admin account to the family origin. Before that, only admins have used the origin, so changes stay safe.
  - The alternative (lock only on positive signals) leaves a real risk of breaking installed iOS icons.
- **No circumvention:** aliases or redirects never stand in for a changed address after the lock. Labels changed before the lock stay reserved under the existing link policy, with no new redirect period assumed.

## C8. Common outcomes and errors (owner: WP2 for the type; each module keeps its codes)
- **Outcome codes:** `will_create`, `will_link_existing`, `will_link_other_family` (limited), `needs_approval`, `ask_more_names`, `possible_family_not_person` (F3-10), `already_linked`, `not_allowed`, `stale_preview`.
- The existing error codes stay valid (`relative_ask_name`, `relative_match_found`, `relative_match_missing`, `same_name`, `father_exists`, `anchor_required`, `anchor_invalid`, …). New codes are added; existing ones are never renamed.
- The UI texts come from the approved prototype copy.

## R1 remediation contracts (#256)

- **D-280 / #224.** A committed import requires a fresh rollback preview fingerprint. The same plan is revalidated inside the write transaction. Later links retain their actual records and relationship IDs; ambiguous transfers are retained for authorized review. The preview returns imported references for ambiguous cases without disclosing the matched person's identity.
- **D-284 / D-285 / F3-11.** Exact and ambiguous results depend only on visible matches. Apply presence rules across families using existing confirmed bridges when they authorize the name. Hidden matches do not consume the result limit.
- **R1 scope deferral approved by the owner, PR #256.** First-time cross-family linking that requires access to a protected identity awaits an authorized review workflow in the next release. For an addition identifying another family, the server requires an authorized matching record and never creates a local copy. An unavailable protected match and an absent match receive the same refusal. Existing confirmed cross-family relations, authorized visible matches, and family-only references remain supported. Independent acceptance of these boundaries is required before release.
- **MF3 / D-286.** Queue announcements by a durable event reference and recheck publication and E3 on dispatch. Prefer the selected eligible receiving app; the general subscription is the fallback when branded binding is absent or terminally gone. Use the receiving app's identity and same-origin Inbox. Subscription renewal derives its binding from the registered request origin.
- **FR-120 / FR-121 / FR-122.** Keep Google state on the central origin. Family tickets are single-use, origin-bound and tied to a host-only browser proof. Linking also requires the initiating active account session. Regular SSO reuses the ticket endpoints. Invitation return routes accept only existing internal invite paths.
- **D-274 / D-281.** Persist exposure before handing out a branded invitation URL or serving the identity to a signed-in member. An eligible device binding, standalone launch or completed SSO locks the address.
- **U-8.** Each Web build ships a cache version derived from its shell and entry assets. Only that worker's caches are searched. The manifest and family API responses stay network-only.

## R. Migration registry and ownership
Numbers are assigned here, in order, against the latest `main` **at the start of each package**. A number is re-checked before its PR. Additive only. No migration is applied to production without separate authorisation (D-273).

| Slot | Content | Owner package | Depends on |
|---|---|---|---|
| 063 (taken) | Import decision log, draft expiry, `import_deferred` (PR #244) | WP1 | C1, C3 |
| 064 (taken) | `import_decision.reason` (PR #245) | WP1 | 063 |
| 065 (taken) | Lineage claim states, waves, policy thresholds (PR #246) | WP3 | — |
| 066 (taken) | Completion confirmations + reminder state (C6, PR #249) | WP4 | C6 |
| 067 (taken) | `family_id` on family-service rows + backfill (`AccessService` Stage 1, D-275, PR #250) | WP0-access | none (D-275) |
| 068 (taken) | `family_app`, `family_app_revision`, `family_app_alias` (+ lock fields, PR #251) | WP5 | — |
| 069 (taken) | `sso_handoff_ticket` (PR #251) | WP5 | — |
| 070 (taken) | `account.selected_app_id`, `device.app_id`, push lane, `onboarding_push_exception` (PR #251) | WP5 | — |
| 071 (taken) | `family_announcement` (WP7) + `family_app_daily_metric` (WP9 consumes), authored by WP7 (PR #253) | WP7 | WP5 |
| 072 (taken) | `family_id` on `need_request` & `content_report` + unambiguous active-lineage backfill; nullable `gathering.component_id` (`U-5(c)`, `D-286`) | WP0-access | 067 |
| 073 (taken) | Immutable app label after address lock; legacy post component default trigger | R1 integration | 068, 072 |
| 074 (taken) | Announcement outbox reference and session-bound push subscriptions; retire uncorrelated pending announcements | R1 remediation, #256 | 070, 071 |
| 075 (taken) | Source origin, browser intent and return path for the central Google handoff | R1 remediation, #256 | 057, 069 |

**Shared file ownership:**
- `relatives.service.ts`, `relative-match.ts`, `AddRelativeSheet`: WP2.
- `imports/*`, `ImportScreen`: WP1.
- `policy/*` and the new `access/*`: WP0-access.
- `join/*`, `invites/*`, `JoinFlow`, `InviteFlow`: WP3.
- `profile/*`, `needs.ts`, `KinSection`: WP4.
- `tokens.json` and the checker: WP6.
- `App.tsx` landing: WP8.

Packages run one at a time on a shared file. Parallel work is allowed only on disjoint files.
