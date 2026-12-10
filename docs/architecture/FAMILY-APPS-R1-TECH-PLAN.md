# Family apps R1 + family building (#234): technical design and implementation plan

- **Status:** approved on conditions (D-270…D-273, 2026-12-10). The amendments are absorbed below.
- **Shared contracts, GAP-R5, ownership and migration registry:** [FAMILY-APPS-CONTRACTS.md](FAMILY-APPS-CONTRACTS.md). That document is binding for every package.
- **Date:** 2026-12-10.
- **Inputs (not repeated here):**
  - architecture: [FINAL-ARCHITECTURE-AND-R1.md](white-label-preliminary/FINAL-ARCHITECTURE-AND-R1.md) (D-262, ADR-1…6, data model delta);
  - family building: [FAMILY-BUILDING-234.md](../product/FAMILY-BUILDING-234.md) (D-263…D-266, FB-AC01–16);
  - approved UX: [FAMILY-APPS-UX-APPROVAL-236.md](../product/FAMILY-APPS-UX-APPROVAL-236.md) (D-267, F1–F6) and `prototype/family-apps-r1/DELIVERY.md` (UX01–37, access map §3);
  - reuse matrix: [FAMILY-APPS-REUSE-MATRIX.md](FAMILY-APPS-REUSE-MATRIX.md) (D-268).
- **Principle:** the existing product is extended. The only genuinely new server items are the ones the approved architecture already names: the `family_app*` tables, `sso_handoff_ticket`, `family_announcement`, metrics and push exceptions, plus the batch wrapper over `add()`. Everything else is an extension (see the matrix).

## 1. Affected components (summary)
| Layer | Affected |
|---|---|
| **API** | `join`, `invites`, `identity` (SSO), `persons/relatives`, `imports`, `profile`, `push`/`inbox`, `governance` (reuse `gate()`), `policy` (reuse `visible()`), new `family-apps` module, `maintenance` (reminders, metrics roll-up) |
| **DB** | additive migrations 063+ (§3); no destructive change |
| **Web** | `App.tsx`, `JoinFlow`, `InviteFlow`, `AuthScreens` (SSO receiver), `TreeActions`/`AddRelativeSheet`, `TreeScreen`, `KinshipView`, `ImportScreen`, `ProfileCompletion`, `home/needs.ts`, `Governance`/`FamilySetup`, `AppFrame`/`BottomNav`/`theme.ts`, `InstallNudge`, `PushPrompts`, new `/relatives`, new `family-app/*` (wizard, preview, publish, console) |
| **Design system** | `design-system/tokens.json` (family theme layer, Q1), `packages/tokens`, `apps/web/scripts/check-design-system.mjs` |
| **Edge and ops** | wildcard `*.qorbaa.com` TLS in Caddy, per-host manifest and icons, `VAPID_SUBJECT`. **Server changes are coordinated with the owner and are not started by us.** |

## 2. Journeys and services (how they connect)
1. **Founder.** Path: public landing → search (exact / possible) → [join existing \| review list → create] → tree (personal, import or manual) → choose **app** or **general Qorbaa** → wizard (ready preview → accept or customize) → preview + publish → invite → «ادخل إلى تطبيق عائلتكم».
   - Services: `join` → `imports` → `family-apps` → `invites` → `push`.
2. **Invitee.**
   - Path: `/i/:token` or `/f/:slug` on the family origin → value (tree count + bullets) → install-first → device push subscribe → sign in or SSO → verify (D-153 / GAP-R3) → eligibility → welcome → my relatives.
   - Out-of-scope cases go to general Qorbaa with the invite context kept (F4-05).
3. **Add relatives.** Any entry point (tree slot, person card, my relatives, kinship, completion, setup) opens `AddRelativeSheet(node=target)`. The flow is:
   - existing list;
   - minimal form;
   - match outcome;
   - relation shown;
   - confirm via `add()` or `gate()`;
   - effect on the network;
   - optional invite.
4. **Import.** Path: upload → anchor («هذا أنا», required for an existing family) → categories and decisions (single or bulk, with undo) → commit (one change set) → next step: family invite, or app/general choice → whole-import rollback.
5. **Admin.** Inside the app: console (stats, announcements, identity, modules, notifications, versions) → `/family-settings` for governance (#152).

**Invariants across all journeys:**
- switching origin or service never skips verification or permissions (F4-06);
- every read goes through `visible()`;
- every approval-needed write goes through `gate()`.

## 3. Data and API changes
**Migrations (additive, in order):**
1. **063 `family_app`, `family_app_revision`, `family_app_alias`:** exactly as in the final-architecture delta items 1–3.
   - Add `branding.theme` (a name or `custom`) and `branding.logo_mode` (`name` | `symbol` | `upload`). These are fields inside `branding`, not new columns.
   - Add the install lock: `family_app.first_install_at timestamptz` (*new, small*). Once set, `subdomain_label` is immutable.
2. **064 `sso_handoff_ticket`:** item 4 of the delta.
3. **065 push and devices:**
   - `account.selected_app_id`;
   - `device.app_id` + index;
   - `push_outbox.lane` + partial index;
   - `queue_push()` update;
   - `onboarding_push_exception`.
4. **066 `family_announcement`, `family_app_daily_metric` (owner: WP7 for announcements, WP9 for metrics; one migration authored by WP7).**
5. **067 #234 import support:**
   - `import_candidate.category` + `reason_code`;
   - `import_decision` (an append-only pre-commit log: id, batch, scope, action, affected ids, created_at, undone_at);
   - draft TTL (GAP-R6).
6. **068 reminders (owner: WP4):** only what cannot be derived: reminder closed/reopened state and the user's «اكتملت هذه الفئة / ليس لدي» confirmations (see contracts §C6). Whether this is a new table or an extension of the existing prefs is decided in WP4 by the smaller sustainable diff.
7. **Numbering (updated 2026-12-10):** the slot numbers in items 1–6 above are historical; 063–065 are now taken by WP1/WP3. Use the registry (contracts §R).
8. **Numbering:** migration numbers are not fixed here. They are taken from the central registry in the contracts document (§R) against the latest `main` at the time each package starts.

**API (new endpoints are additive; existing ones are extended without breaking):**

| Area | Endpoints |
|---|---|
| **family-apps (N)** | `GET/PUT /family-apps/:groupId/draft` · `POST …/preview` (returns a revision snapshot) · `POST …/publish` · `POST …/rollback/:version` · `GET …/revisions` · `POST …/logo` (upload → PNG pipeline) · `GET /family-apps/by-host` (public, branding only) · `GET /manifest.webmanifest` (host-aware) · `GET/POST …/announcements` · `GET …/metrics` |
| **SSO (N, thin)** | `POST /auth/handoff` (issuer origin) → `POST /auth/handoff/redeem` (target origin, ticket + proof) |
| **join (E)** | `GET /join/families` adds `tier` and `why` · claim state machine per GAP-R1/R2 · `GET /join/eligibility` (ADR-5) · `PUT /account/selected-app` |
| **relatives (E)** | `GET /persons/:id/existing?relation=` · match outcome codes on `POST /persons/:id/relatives` · `POST /persons/:id/relatives/batch` (GAP-R4) |
| **imports (E)** | `GET /imports/:id/people?category=&q=` · `POST /imports/:id/decisions` ({scope, action}; returns a count + dependents preview with `confirm=false`, or applies with `confirm=true`) · `POST /imports/:id/decisions/undo` · `GET /imports/:id/compare/:candidateId` (imported vs existing, `visible()`-filtered) |
| **profile and reminders (E)** | `completion()` with 13 items · `GET/PUT /reminders` |

## 4. Privacy, permissions and security
- **Access model (GAP-R5, D-273).** Visibility is only one of six distinct questions, each with its own predicate (contracts §C0):
  - visibility;
  - kinship;
  - verified lineage;
  - family-service access;
  - admin/financial rights;
  - app eligibility.
  
  `PolicyService.visible()` answers only the first.
- **Server-side visibility (NFR-020).**
  - The existing-relatives list, match results, the import comparison and family-app stats are all filtered by `PolicyService.visible()`.
  - The women's default audience (D-101/D-046) is unchanged.
  - Match text never confirms that a protected record exists (F3-11).
- **No automatic merge (D-042).**
  - Bulk merge is refused server-side.
  - An ambiguous row needs an individual decision (F1-03).
  - Every link records who, when and why, and can be reverted.
- **Governance.** Every approval-needed write goes through `GovernanceService.gate()`. Bulk add uses split outcomes (GAP-R4). Pending-lineage users can add only a spouse and children (F4-01; supersedes the broader A10 personal-scope additions where they conflict).
- **Cross-origin.**
  - Host-only cookies, with no `Domain=.qorbaa.com`.
  - An exact origin allowlist from `family_app_alias`.
  - Single-use hashed tickets with a challenge (ADR-2).
  - Rate limits reuse `identity/rate-limit.ts`.
- **Uploads.** The logo upload is size- and type-checked and re-encoded to PNG server-side; SVG is never served as the icon.
- **Data residency (D-041).** Analytics are KSA PostgreSQL counters with zero PII. No AI service receives personal data; the logo prompt is copied by the user, and Qorbaa makes no AI call (D-028).
- **Address lock (F2-06, D-273(4)).**
  - **Before the first install:** the address may be changed by an authorised family member, including the moderator.
  - **After the first install:** locked permanently. Uninstalling, rolling back to a revision, changing identity or republishing never unlocks it. `subdomain_label` is excluded from revision snapshots, so a rollback cannot restore an old label.
  - **Lock evidence:** any install or use signal locks it, whichever comes first: `beforeinstallprompt` accepted, `appinstalled`, the first standalone launch, the first `device.app_id` binding, or the first SSO handoff into the family origin.
  - **When no install can be proven:** the address is locked. Because a plain iOS «Add to Home Screen» can leave no server trace, the label is also locked at the **first publish to members**: the first invite generated or the first visit of an origin page by a non-admin. A label that has ever been reachable by members is treated as possibly installed. This is the conservative reading of the owner's rule (contracts §C7).
  - **No circumvention:** aliases or redirects never stand in for a changed address after the lock. Labels changed legitimately before the lock stay reserved in `family_app_alias` under the existing link policy, and no new redirect period is assumed.

- **Security review.** A dedicated security review comes before WP3/WP4 are merged: SSO, the per-host manifest and upload.

## 5. Migration and compatibility
- **Existing families:** no `family_app` row, so the behaviour is unchanged. An app is created only when an admin chooses it (founder or existing moderator).
- **Existing accounts:** `selected_app_id = null` means general Qorbaa. `device.app_id = null` means the general origin. Existing push subscriptions keep working.
- **General Qorbaa:** routes, manifest and service worker are untouched. The new manifest route serves only family hosts.
- **Import:** existing `import_batch` rows get `category = null` and are displayed as before. Rollback of old imports is unchanged.
- **Rollback of each migration:** the repository uses forward-only SQL migrations (no down scripts). The additive migrations are therefore designed to be inert when unused: new tables, plus nullable columns with defaults. Each one also has a tested restore path on a restored copy. The data backup is taken and verified before production (AGENTS §1.2).

## 6. Work packages
Sizes are relative (S/M/L), not day estimates. Each package starts with its acceptance tests from the test reference (ATF). The test factory track (#238/PR #239) supplies the harness; we do not build another one.

| WP | Content | Reuses or extends | Depends on | Size |
|---|---|---|---|---|
| **WP1 Import decisions** (#234 D, F1) | Categories and reasons server-side; bulk decisions with safety rules; dependents preview; pre-commit undo log; comparison view; names not line numbers; D07 caps; GAP-R6 drafts; next step after import | `imports.service` (`plan`, `ImportChoice`), `duplicates.ts`, `ImportScreen` | — | L |
| **WP2 Unified add-relatives** (#234 C, F3) | Target-based options; existing list; progressive form; life «لا أعرف»; explicit spouse-children; match outcomes (incl. spouse in another tree via the limited link); relation before confirm; batch endpoint; entry points (slot, card, kinship, completion, setup); invite after add | `RelativesService.add`, `relative-match.ts`, `limited-relatives.ts`, `AddRelativeSheet`, `MilkMotherChoice`, `RelativeFamilyMatch`, `InviteSheet` | — | L |
| **WP3 Join and verification** (#234 A, F4) | Exact/possible tiers; review before create; GAP-R1/R2 state machine; pending scope; non-lineage options; relatives-confirmation fallback; invite-context keep | `join.service`, `invites.service`, `JoinFlow`, `InviteFlow`, `FamilyConnections` | — (app routing part needs WP5) | L |
| **WP4 My relatives, completion, reminders** (F5) | Extend the existing relation-grouped «أقارب» list (`KinSection`, `/kin/:id`) per D-271; shared engine/components for city relatives, «صِل خمسة» and other-family relatives; 13 items; closable/reopenable reminders that auto-hide when met; join ratio separate; setup split; enter-the-app after setup | `kinship.relativesWithin`, `pages.closeRelatives`, `ProfileCompletion`, `loadNeeds`, `FamilySetup` | WP2 for add actions; contract C6 | M |
| **WP5 Platform for family apps** (ADR-1/2/3) | Migrations 063–065; host resolution; per-host manifest; PNG icon pipeline; SSO handoff; eligibility CTE; `VAPID_SUBJECT` fix | 057 pattern, `hashToken`, `SessionsService`, `push.service` | Ops coordination (wildcard TLS) | L |
| **WP6 App customization and publish** (F2) | Theme token layer; wizard from prototype visuals; preview next to publish; revisions and rollback; install lock; console (stats, announcements, identity, modules, notifications, versions) | prototype `wizard.tsx`, `ui.tsx`, `console.tsx`; tokens pipeline; `FamilySettingsPage` link | WP5; D-270 | L |
| **WP7 Invites, install and push in the branded app** | Branded `/i`, `/f`; install-first; device-local subscribe and bind; mandatory/optional policy; SA8 exceptions; revoked state; announcements lane; diagnostic welcome | `InviteFlow`, `InstallNudge`, `PushPrompts`, `push.service`, `inbox_item` trigger | WP5, WP3 | M |
| **WP8 Landing and marketing** (F6) | Carousel from the six cards; copy F6-02; small-phone news card; install nudge on the landing; no joined counts | `App.tsx`, prototype `landing.tsx`, `KinshipDetail` | — | S |
| **WP9 Analytics, entitlement, launch readiness** | Daily metric counters; manual entitlement; physical-device checklist (FINAL-ARCH §5) on staging; full regression | `maintenance.run`, `stats` | all | M |

**Shared work first (WP0, owner: the lead).**
- The contracts in FAMILY-APPS-CONTRACTS.md:
  - GAP-R5 access predicates;
  - add-relative preview/save;
  - matching;
  - creation/linking;
  - results/errors;
  - completion;
  - the migration registry.
- Each contract has one owner. A package that depends on a contract starts only after that contract and its acceptance tests are approved.
- WP8 (marketing) depends on no contract and may start at once.

**Order:**
- **Execution style (D-273):** sequential by default; parallel agents only where they cost less at equal quality.
- **Order:** WP8 → WP0 contracts → WP2 → WP1 → WP3 → WP4.
  - WP2 and WP1 share the matching/creation contract, so they run one after the other with one owner, not in parallel.
- WP5 can start alongside them; its ops step waits for coordination.
- WP6 and WP7 follow WP5.
- WP4 follows WP2. Its base is the existing relation-grouped «أقارب» list (`KinSection` in `TreeScreen.tsx`, `GET /kin/:id`), per D-271.
- WP9 comes last.
- **Every package is reviewed and merged separately behind the owner's gates; nothing is deployed without readiness approval (D-225).**

## 7. Acceptance criteria per package
These are the minimum. The full cases come from the approved test reference (ATF), written independently of the implementer.

**WP1 Import decisions**
- F1-01…F1-10 and FB-AC (import rows).
- A bulk action shows its count and dependents before confirm.
- Merge in bulk is refused (API 4xx + UI).
- Undo restores **each** row's previous state, including dependents. This is the defect the prototype tests caught.
- A matched confirmation stays "linked" in the result, not "new".
- Rows show names, father/grandfather/family and years; the line number is secondary.
- Undo after commit is the **protected rollback of D-152/#224**, not a literal restore. Two tested cases:
  - (a) No later changes: everything the file brought is removed.
  - (b) Later joins, edits, contributions or money/help records exist: the registered members and their fathers up the line, and anyone a money or help record names, stay, together with their relations.
  - The result screen reports honestly what was removed, what stayed and why.
  - Integration test on a synthetic file of more than 1,200 rows.
- No hidden caps: no truncation at 500/2000/3000; paging is explicit.
- 14-day drafts are separate from deferred records and from the audit and undo evidence (GAP-R6).
- The plan is re-validated at commit.

**WP2 Unified add-relatives**
- F3-01…F3-13 and FB-AC (add rows).
- The same sheet is used from every entry point, with the correct target.
- Options depend on the target's recorded relations.
- No duplicate when a spouse exists in another tree (a link is created, permission-checked).
- Spouse children are never pre-linked.
- Life «لا أعرف» is stored as `unknown`.
- Protected records are never revealed (privacy test with a woman under `mahrams_women`).
- Batch with split outcomes per GAP-R4.
- The milk and maternal-uncle-after-mother-death paths still pass their existing tests.

**WP3 Join and verification**
- F4-01…F4-07 and FB-AC (join rows), plus the §3.1 decision table and the §3.2 state machine of #234 as table-driven tests.
- No permission is gained by switching origin.
- No duplicate family before review.

**WP4 My relatives, completion, reminders**
- F5-03…F5-06.
- Reminders auto-hide when met and can be closed and reopened.
- «لا توجد تذكيرات متبقية» is never shown while one is active.
- The join ratio is independent of the percent.
- No playground or diagnostic control exists in the product (F5-02).

**WP5 Platform for family apps**
- ADR-1/2/3 tests:
  - cookies host-only;
  - ticket single-use and expiry;
  - origin allowlist;
  - per-host manifest with PNG 192/512/maskable;
  - general Qorbaa manifest unchanged.
- The `VAPID_SUBJECT` fix is verified on staging iOS.

**WP6 App customization and publish**
- F2-01…F2-07.
- The 8 themes pass contrast in light and dark.
- Custom colours generate a support palette that passes contrast, or are refused with a reason.
- Preview sits next to publish.
- Revision and rollback are audited.
- The label is immutable after the first install, including the uncertain case.
- No subscription text in the founder, customization or overview screens.

**WP7 Invites, install and push**
- U03/U04 and the SA1/SA8 cases.
- Install-first on Android/iOS staging devices (physical, not simulated).
- Revoked push keeps membership and shows the re-enable path.
- Announcements use the announcement lane and do not delay ordinary push.

**WP8 Landing and marketing**
- F6-01…F6-04 on 320/390/430 light and dark, plus accessibility (axe).

**WP9 Analytics, entitlement, launch readiness**
- The FINAL-ARCH §5 physical checklist is complete on staging.
- Product-wide regression per Testing §6 is green, with skipped or blocked items listed as such.

## 8. Risks
| Risk | Mitigation |
|---|---|
| Duplicating matchers, forms or lists during fast delivery | Reuse matrix §3 as a review checklist; reviewer sign-off per PR. |
| Theme freedom vs the design-system rules (literal colours are blocked) | D-270: a governed theme layer in the tokens; runtime variables validated for contrast; the default identity is untouched. |
| Import scale (more than 1,200 rows, bulk decisions) | Server-side categories and paging (`people?category&q`); a decision log rather than a mutable client state. |
| Cross-origin SSO and cookie mistakes | Copy the proven 057 pattern; security review before merge. |
| Ops dependency (wildcard TLS, DNS) | WP5's code is ready behind a flag; server changes only in a coordinated window. |
| Physical-device behaviour (iOS push, Android WebAPK) | Staging device checklist; no simulated result is reported as a device result. |
| Test factory timing (#239) | Packages start with acceptance tests from the reference. If the factory harness is not ready, the existing `cd tests && npm test` and the API/web unit suites are used, and the gap is stated. |

## 9. Owner decisions
- **Resolved (2026-12-10):**
  - Q1 → D-270.
  - Q2 → D-271.
  - Q3 → D-272 (confirms FB-AC08).
  - Q4 → D-273.
  - Q5 → D-274 (lock also at first exposure to members).
  - Q6 → D-275 (central `AccessService`, B).
- **Open:** none.

  Both are summarised in Arabic in [FAMILY-APPS-OWNER-DECISIONS-AR.md](../product/FAMILY-APPS-OWNER-DECISIONS-AR.md). Work that does not depend on them continues.
