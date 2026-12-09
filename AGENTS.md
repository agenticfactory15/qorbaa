# AGENTS.md: rules for every agent and contributor

These rules bind **every** AI agent (Claude, Codex, Copilot, or any other) and every human working in this repository. Read this file fully before changing anything. If a rule here conflicts with a request, stop and ask the product owner. Do not pick a side silently.

## 0. Sources of truth (in priority order)

1. `docs/product/DECISIONS.md`: decisions log. Highest authority.
2. `docs/product/SPEC.md`: product specification and requirement IDs.
3. `docs/ux/UX-SPEC.md`: screens, navigation, interaction and copy rules; and `design-system/` (D-066): logo, tokens, brand book. Never invent colours or fonts outside `design-system/tokens.json`.
4. `docs/architecture/`: requirements evaluation, solution architecture, data model, ADRs, validation plan (spikes).
5. `prototype/project/`: the reference prototype (UX behaviour). It predates some of decisions D-038 to D-060; where it differs, the documents win (`docs/ux/UX-SPEC.md` §10 lists the differences).
6. `assets/reference/SILA-original-spec-SUPERSEDED.md`: history only. **Never implement from it** without checking items 1–3.

If you change product behaviour, update the relevant document **in the same change**. If the change contradicts a decision, add a new decision entry with the approved supersession. Never edit an old one.

Start product-wide regression at [Testing §6](docs/quality/TESTING.md#6-product-wide-regression-entry-point) or run `pnpm verify --changed` (selection) and `pnpm trace:check` (traceability validation). Load only relevant active domain specs and retrieve `DECISIONS.md` rows on demand. Record applicability and impact before implementation.

## 1. Change-safety protocol (D-034), mandatory for every round of work

1. **Treat the current version as the reference.** Before editing, inventory what exists. Run `npm run inventory` in `tests/`, and read the screens or modules you will touch.
2. **Back up before anything irreversible.** Git history is the backup for code. For data (production databases, imports), take and verify a backup **before** any migration. Never run a destructive migration without a tested restore path.
3. **Prefer partial edits.** Never replace a screen, module or document wholesale when a targeted edit is safer.
4. **Preserve data, IDs, relations and logic.** Do not rename screen files, requirement IDs, decision IDs, database columns or API fields without a migration and a recorded decision.
5. **Don't remove a feature before verifying what it does.** Something that looks unimportant may be load-bearing (e.g. a link reached only from data inside the timeline).
6. **Verify after every phase.** Apply the proportional regression policy in Testing §6 to select affected scenarios for each phase. Required PR, release, visibility and security gates still apply.
7. **Never mark untested things as passing.** If something can't be tested (no device, no external service, no permission), say so explicitly in the PR and the checklist.
8. **Finish with a checklist.** For each requirement touched, give its status (**done / partially done / not done**) with the evidence (test name and result) or the reason it couldn't be tested.

## 2. Product non-negotiables

| Rule | Ref |
|---|---|
| Every visible control works or is removed. Copy never promises missing capability (no fake drag, audio or "linked" claims). | D-027, NFR-030 |
| Outside Qurba Games, no gamification: no points, streaks or rankings of people, families or tribes. Games follow the approved limited exception, including opt-in champions and family comparison, with no streaks or ranking of kinship, worship, giving or contact. | D-026, D-018, D-113, D-117 |
| Privacy settings are **the same for men and women**, with one owner's exception: a woman's name in the tree defaults to her mahrams and the women of the family, and she may change the audience. Other verified relatives see her tree record with «كريمة» as its name (D-154). Photos are never hidden or blurred. A man's lineage (name and chain) is visible to all verified relatives; personal data follows its owner's audience setting. Phone and city are visible to verified relatives by default and changeable (D-059). Silent block for everyone. Unconfirmed or disputed relations never grant access. | D-046, D-045, D-101, D-154 |
| No automatic merging of person records. Every link or significant edit records who, when and why, and can be reverted without data loss. | D-042 |
| Everyone edits; editing never grants the right to publish someone else's photos, phone or private news. Roles are data (super admin, fund treasurer, future roles), never hard-coded hierarchies. | D-043 |
| Growth nudges (invite, add, complete, remember the deceased) never use points, streaks or rankings between people, never blame, and respect notification limits. A completion percentage is allowed only privately for the user (D-063). | D-053, D-063, D-026, D-025 |
| Names are entered in separate fields (first, father, grandfather, more ancestors, family). | D-061 |
| Visibility is enforced **on the server** (production). The client never receives data the viewer may not see. | NFR-020 |
| Money never flows through the app. Contributions go to the family fund's bank account (sadaqa and zakat are separate accounts); no licence number is asked for (D-186). | D-022, D-023, D-100, D-186, CR-002 |
| A family fund carries its actual name as given by its treasurer (2–120 characters); the old triple-name rule no longer applies. | D-186 (amends D-023) |
| Ihsan categories exclude tuition. | D-021 |
| Lineage: sources per link. Disputed links are shown as narrations and are never shared or auto-resolved. Generations are never skipped. | D-017, D-030 |
| Mahram guidance is labelled «للاسترشاد» and an added milk mother is recorded immediately under D-158. The approved mahram definition is used only for women's privacy: «المحارم والنساء فقط» is offered to women and never shown to men. | D-031, D-060, D-158 |
| Sensitive notes (health, finance) are never put into shared or exported text. | D-032 |
| Illustrative data is labelled as such. | D-033 |
| WhatsApp integration is `wa.me` links only. The shared text equals the preview. No placeholders in shared text. | D-009, UX-SPEC §4 |
| AI is used only where it solves a real problem better than a simple alternative. | D-028 |
| Core data and backups stay in KSA. Any processing outside it (push services, AI tools, messaging) is reviewed first. No personal data or unscrubbed logs are ever sent to AI tools; development and tests use synthetic or pseudonymised data. | D-041, D-056, D-057, NFR-021 |
| The MVP scope is frozen (`SPEC.md` §10). Don't add features to it; propose them for a later phase. Don't implement the kinship engine or the final tree renderer before the spike results in `docs/architecture/VALIDATION-PLAN.md` are approved. | D-039, D-058 |

## 3. UX rules

- Arabic RTL, Arabic-Indic digits, Umm al-Qura dates (1 Jumada II 1448 = Wed 11 Nov 2026).
- Use the tokens, typography and component rules in `docs/ux/UX-SPEC.md` §3–4. Do not introduce new colours or fonts without updating that file.
- Touch targets are at least 24 px (44 px for primary actions). Icon buttons need `aria-label`. Decorative layers use `pointer-events: none`.
- Chips wrap; never clip content off-screen. Screens must fit their frame height (no bottom clipping).
- Guarded buttons explain themselves or are `aria-disabled`. Destructive actions need a confirmation step.

## 4. Working on the prototype (`prototype/project/*.dc.html`)

The prototype uses the Claude Design "Design Component" format:

- Markup sits inside `<x-dc>`, page styles in `<helmet>`, and logic in `<script type="text/x-dc" data-dc-script data-props='{"$preview":{...}}'>` as `class Component extends DCLogic { renderVals() {...} }`.
- Templates use `{{holes}}`, `<sc-for list as>`, `<sc-if value>` and `<dc-import name="Avatar" kind size>`.
- Events are camelCase attributes holding a single hole (`onClick="{{fn}}"`, `onChange="{{fn}}"`). Navigation is `<a href="Screen.dc.html">`.
- State lives only in memory per screen. **Nothing persists.** Do not add `localStorage` or network calls to the prototype.
- When you change a screen's content height, update **both** the root `height` and `data-props.$preview.height`, plus `canvas.json` (`boards[file].h`). Keep boards from overlapping.
- The published artifact (owner's claude.ai Design project) must be kept equal to `prototype/project/`. After publishing, read the files back and compare.

## 5. Tests (run from `tests/`)

```bash
cd tests && npm install                  # once; set CHROME=/path/to/chrome if Playwright's own browser is not installed
npm test                                 # logic + links + layout + 51 user journeys (required for every PR)
npm run test:full                        # adds click-every-control and accessibility (required before release)
npm run viewer                           # rebuild prototype/viewer.html after any prototype change
```

| Suite | Pass criterion |
|---|---|
| `test:logic` | 30/30 files pass (every handler pressed two levels deep) |
| `test:links` | 0 broken links, 0 dead buttons, 0 unlisted screens |
| `test:layout` | "no overflow" |
| `test:journeys` | All journeys pass, 0 page errors |
| `test:clicks` | Only explained items flagged (guarded empty-send buttons, free-text inputs) |
| `test:a11y` | `axe: none` on every screen |

These suites use our simplified renderer (`runtime_live.js`). The decisive check is `realtest.js`, which runs on the **real Design runtime**: `dc-runtime.js` served locally as `support.js` (see `docs/quality/TESTING.md`). It caught a bug the simplified renderer missed. Run it before publishing prototype changes.

**Add a journey to `tests/scenarios.js` for every bug you fix and every flow you add.**

### Production code (from phase 0)

```bash
pnpm install && pnpm test     # required for every PR touching apps/, services/, packages/, tools/
```

- **Design system only.** Every colour, font, radius and space comes from `@qurba/tokens` (generated from `design-system/tokens.json`). `apps/web/scripts/check-design-system.mjs` fails the build on a literal colour, font or radius.
- **No fake features in the app either.** A screen shows only controls whose flow works end to end (D-027).
- **Synthetic data only** in code, tests, fixtures and spikes (D-057).
- `spikes/` is experiment code: never import it from `apps/`, `services/` or `packages/`.

## 6. Definition of done

- [ ] Behavior-changing PRs identify requirement, decision and scenario IDs; update canonical documents and tests in the same PR, and record selection rationale, evidence, uncovered cases and blockers. Material scope or gate exceptions require explicit owner approval.
- [ ] `npm test` green; `test:full` green for releases; real-runtime check done for prototype changes.
- [ ] New or changed copy follows UX-SPEC §5. Illustrative data is labelled.
- [ ] Privacy and religious rules in §2 respected. Any rule touched is called out in the PR.
- [ ] Checklist with done / partial / not done and evidence or reason (§1.8).
- [ ] `prototype/viewer.html` rebuilt if the prototype changed. The artifact is republished and verified.

## 7. Git

- Never push directly to `main`. Use a branch and a pull request with the template.
- One logical change per PR. Commit messages say *why*.
- Never commit secrets, real personal data, phone numbers or real IBANs. Sample data must stay obviously illustrative.
