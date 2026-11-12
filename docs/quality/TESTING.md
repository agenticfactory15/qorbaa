# Testing

## 1. Prototype test suites (`tests/`)

The test commands are listed in `AGENTS.md` §5. This file explains what each suite does and how far its results can be trusted.

| Suite | Script | What it proves | Limits |
|---|---|---|---|
| Logic | `statetest.js` | Every screen's logic runs. Every handler is pressed two levels deep. Every template hole resolves. | Runs in Node. Doesn't render. |
| Links | `audit.py` | No broken links, dead buttons or unlisted screens. | Static analysis. Flags "unreachable" for screens reached only via data links (Reconnect). |
| Layout | `overflow.js` | Content fits each screen's fixed height (no clipped bottom). | Checks the initial state only. |
| Clicks | `clicktest.js` | Real Playwright clicks on every link, button and input. Second-level controls revealed by a click are clicked too. | Uses the simplified renderer `runtime_live.js`. |
| Journeys | `scenarios.js` | 30 end-to-end user journeys: typing, clicking, checking what the user sees, and checking links. | Simplified renderer. |
| Accessibility | `a11y.js` | axe-core 4.10.2, WCAG 2.1 A/AA. Touch targets under 24 px. Text under 12 px. | Automated checks only; no screen-reader session. |
| Real runtime | `realtest.js` | Boot, layout, clicks and journeys on the **actual Design runtime** (`dc-runtime.js`) with real fonts. | Needs the runtime file (below). |

### Running the real-runtime suite
1. Get `artifact-type/dc-runtime.js` from the published Design artifact. In a Claude session, read it with the Artifact tool. The file is not committed here, because its licence belongs to the Design artifact type.
2. Copy `prototype/project/*.dc.html` into a folder, then save the runtime there as `support.js`.
3. Copy the fontsource folders into `<folder>/fonts/`, then serve the folder with `python3 -m http.server 8765`.
4. Run `node realtest.js <folder> all`. You can also pass `boot`, `click` or `journeys`; after `click` you may list screen files to limit the run.

## 2. Latest results (prototype v24, 2026-11-11)

| Suite | Result |
|---|---|
| Logic | 27/27 files |
| Links | 0 broken, 0 dead, 0 unlisted |
| Layout | No overflow |
| Journeys, simplified renderer | 30/30, 0 page errors |
| Journeys, real runtime | 30/30 |
| Real runtime boot and layout | 26/26 screens. No errors, no clipping, no side overflow except decorative `aria-hidden` shapes. |
| Real runtime clicks | 388 controls. 0 broken links, 0 errors. 4 flagged items are send buttons that are deliberately disabled while their field is empty. |
| Accessibility | 0 axe violations on 26 screens. No interactive target under 24 px, except a hidden file input and checkboxes wrapped in their labels. |

## 3. Not verifiable here (state this in every report)
- Opening WhatsApp on a phone. The `wa.me` format matches WhatsApp's official documentation, but the network blocks wa.me in the test environment.
- Behaviour on physical phones and screen readers (VoiceOver, TalkBack).
- Clipboard behaviour inside the claude.ai Design frame, which depends on browser permission.
- Any backend behaviour. The prototype has none: no persistence, no SMS, no push, no bank.

## 4. Production testing strategy (summary)
See `docs/architecture/SOLUTION-ARCHITECTURE.md` §7 and `docs/architecture/VALIDATION-PLAN.md`. Highlights:

- **Spikes first:** kinship (A), tree rendering (B) and the iPhone PWA journey (C), each with pass/fail criteria and a results file.
- **Policy test matrix:** data type × audience × relation state (confirmed, unconfirmed, disputed, pending, blocked). It is the merge gate for any change touching visibility.
- **Kinship reference set:** at least 200 hand-verified cases, 100 % correct, including multiple relations, divorce and milk kinship.
- **Mahram rule-table tests:** every row, including `needs_confirmation`, once the owner approves the definition.
- **No stale permissions:** randomised edit sequences with a permission check after each.
- **Log scrubbing test:** no personal data in anything sent to operations agents.
- **Calendar pins:** 1 Jumada II 1448 = 2026-11-11; 1 Rajab 1448 = 2026-12-10.
- **Import reconciliation:** a dry run, then a 100 % count and relation match, and a tested rollback.
- **E2E journeys:** port the prototype journeys to Playwright on the PWA, plus the invitee journeys (UX-SPEC §8); axe on every screen.
- **Synthetic data only** in development, CI and spikes (D-057).
