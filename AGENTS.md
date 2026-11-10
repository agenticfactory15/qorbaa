# AGENTS.md: rules for every agent and contributor

These rules bind **every** AI agent (Claude, Codex, Copilot, or any other) and every human working in this repository. Read this file fully before changing anything. If a rule here conflicts with a request, stop and ask the product owner. Do not pick a side silently.

## 0. Sources of truth (in priority order)

1. `docs/product/DECISIONS.md`: decisions log. Highest authority.
2. `docs/product/SPEC.md`: product specification and requirement IDs.
3. `docs/ux/UX-SPEC.md`: screens, navigation, visual language, interaction and copy rules.
4. `docs/architecture/`: requirements evaluation, solution architecture, data model, ADRs.
5. `prototype/project/`: the reference prototype (UX behaviour).
6. `assets/reference/SILA-original-spec-SUPERSEDED.md`: history only. **Never implement from it** without checking items 1–3.

If you change product behaviour, update the relevant document **in the same change**. If the change contradicts a decision, add a new decision entry. Never edit an old one.

## 1. Change-safety protocol (D-034), mandatory for every round of work

1. **Treat the current version as the reference.** Before editing, inventory what exists. Run `npm run inventory` in `tests/`, and read the screens or modules you will touch.
2. **Back up before anything irreversible.** Git history is the backup for code. For data (production databases, imports), take and verify a backup **before** any migration. Never run a destructive migration without a tested restore path.
3. **Prefer partial edits.** Never replace a screen, module or document wholesale when a targeted edit is safer.
4. **Preserve data, IDs, relations and logic.** Do not rename screen files, requirement IDs, decision IDs, database columns or API fields without a migration and a recorded decision.
5. **Don't remove a feature before verifying what it does.** Something that looks unimportant may be load-bearing (e.g. a link reached only from data inside the timeline).
6. **Verify after every phase.** Run the regression suite after each phase of a change, not only at the end.
7. **Never mark untested things as passing.** If something can't be tested (no device, no external service, no permission), say so explicitly in the PR and the checklist.
8. **Finish with a checklist.** For each requirement touched, give its status (**done / partially done / not done**) with the evidence (test name and result) or the reason it couldn't be tested.

## 2. Product non-negotiables

| Rule | Ref |
|---|---|
| Every visible control works or is removed. Copy never promises missing capability (no fake drag, audio or "linked" claims). | D-027, NFR-030 |
| No gamification: no points, streaks or rankings of people, families or tribes. | D-026, D-018 |
| Women's photos are **not** hidden. Women's accounts are visible only to mahrams and women by default. | D-015 |
| Visibility is enforced **on the server** (production). The client never receives data the viewer may not see. | NFR-020 |
| Money never flows through the app. Contributions go to the licensed family fund's bank account (sadaqa and zakat are separate accounts). | D-022, D-023, CR-002 |
| The fund is named after a living person's triple name, never a family or tribe. | D-023 |
| Ihsan categories exclude tuition. | D-021 |
| Lineage: sources per link. Disputed links are shown as narrations and are never shared or auto-resolved. Generations are never skipped. | D-017, D-030 |
| Mahram guidance is labelled «للاسترشاد», needs scholar review before production, applies only with her consent, and milk kinship counts only after her confirmation. | D-031 |
| Sensitive notes (health, finance) are never put into shared or exported text. | D-032 |
| Illustrative data is labelled as such. | D-033 |
| WhatsApp integration is `wa.me` links only. The shared text equals the preview. No placeholders in shared text. | D-009, UX-SPEC §4 |
| AI is used only where it solves a real problem better than a simple alternative. | D-028 |
| Data stays in KSA. Tribal origin, health and location are PDPL sensitive data. | D-036, NFR-021 |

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
npm test                                 # logic + links + layout + 30 user journeys (required for every PR)
npm run test:full                        # adds click-every-control and accessibility (required before release)
npm run viewer                           # rebuild prototype/viewer.html after any prototype change
```

| Suite | Pass criterion |
|---|---|
| `test:logic` | 27/27 files pass (every handler pressed two levels deep) |
| `test:links` | 0 broken links, 0 dead buttons, 0 unlisted screens |
| `test:layout` | "no overflow" |
| `test:journeys` | All journeys pass, 0 page errors |
| `test:clicks` | Only explained items flagged (guarded empty-send buttons, free-text inputs) |
| `test:a11y` | `axe: none` on every screen |

These suites use our simplified renderer (`runtime_live.js`). The decisive check is `realtest.js`, which runs on the **real Design runtime**: `dc-runtime.js` served locally as `support.js` (see `docs/quality/TESTING.md`). It caught a bug the simplified renderer missed. Run it before publishing prototype changes.

**Add a journey to `tests/scenarios.js` for every bug you fix and every flow you add.**

## 6. Definition of done

- [ ] Requirement IDs referenced in the PR description; docs updated in the same PR.
- [ ] `npm test` green; `test:full` green for releases; real-runtime check done for prototype changes.
- [ ] New or changed copy follows UX-SPEC §5. Illustrative data is labelled.
- [ ] Privacy and religious rules in §2 respected. Any rule touched is called out in the PR.
- [ ] Checklist with done / partial / not done and evidence or reason (§1.8).
- [ ] `prototype/viewer.html` rebuilt if the prototype changed. The artifact is republished and verified.

## 7. Git

- Never push directly to `main`. Use a branch and a pull request with the template.
- One logical change per PR. Commit messages say *why*.
- Never commit secrets, real personal data, phone numbers or real IBANs. Sample data must stay obviously illustrative.
