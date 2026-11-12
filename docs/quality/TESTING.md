# Testing

## 1. Prototype test suites (`tests/`)

The test commands are listed in `AGENTS.md` §5. This file explains what each suite does and how far its results can be trusted.

| Suite | Script | What it proves | Limits |
|---|---|---|---|
| Logic | `statetest.js` | Every screen's logic runs. Every handler is pressed two levels deep. Every template hole resolves. | Runs in Node. Doesn't render. |
| Links | `audit.py` | No broken links, dead buttons or unlisted screens. | Static analysis. Flags "unreachable" for screens reached only via data links (Reconnect). |
| Layout | `overflow.js` | Content fits each screen's fixed height (no clipped bottom). | Checks the initial state only. |
| Clicks | `clicktest.js` | Real Playwright clicks on every link, button and input. Second-level controls revealed by a click are clicked too. | Uses the simplified renderer `runtime_live.js`. |
| Journeys | `scenarios.js` | 51 end-to-end user journeys: typing, clicking, checking what the user sees, and checking links. | Simplified renderer. |
| Accessibility | `a11y.js` | axe-core 4.10.2, WCAG 2.1 A/AA. Touch targets under 24 px. Text under 12 px. | Automated checks only; no screen-reader session. |
| GED check tool | `gedcheck.js` | `tools/gedcom-check` on a synthetic file: counts shown, errors found, no names shown, no network requests, pseudonymised copy hides names and keeps structure. | Synthetic fixture only. |
| Real runtime | `realtest.js` | Boot, layout, clicks and journeys on the **actual Design runtime** (`dc-runtime.js`) with real fonts. | Needs the runtime file (below). |

### Running the real-runtime suite
1. Get `artifact-type/dc-runtime.js` from the published Design artifact. In a Claude session, read it with the Artifact tool. The file is not committed here, because its licence belongs to the Design artifact type.
2. Copy `prototype/project/*.dc.html` into a folder, then save the runtime there as `support.js`.
3. Copy the fontsource folders into `<folder>/fonts/`, then serve the folder with `python3 -m http.server 8765`.
4. Run `node realtest.js <folder> all`. You can also pass `boot`, `click` or `journeys`; after `click` you may list screen files to limit the run.

## 2. Latest results (prototype v27, 2026-11-12)

| Suite | Result |
|---|---|
| Logic | 30/30 files |
| Links | 0 broken, 0 dead, 0 unlisted |
| Layout | No overflow |
| Journeys, simplified renderer | 51/51, 0 page errors |
| Journeys, real runtime | 51/51 |
| Real runtime boot and layout | 29/29 screens, no errors, no clipping, no side overflow |
| Real runtime clicks (changed screens) | 76 controls, 0 flagged |
| Accessibility | 0 axe violations on all screens |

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
- **E2E journeys:** Playwright on the PWA for the MVP v3 journeys (UX-SPEC §8 and §2 column «MVP v3.0»); deferred screens are not ported; axe on every screen.
- **Built so far:** personal invitation steps 1–3: 7 API tests on a real PostgreSQL in CI, 5 web flow tests.
- **Synthetic data only** in development, CI and spikes (D-057).

## 5. MVP v3.0 acceptance tests (merge gates for each feature)

Each line is a test to write with the feature; synthetic data only. IDs refer to `SPEC.md`.

| Area | Test |
|---|---|
| Invitations (FR-002, 094) | Expired, used, declined and locked links refused; a link never reveals the stored father's name; bulk invitations capped at 50 a day; a deceased person cannot be invited; nothing private before verification. |
| Sign-in (FR-004, D-084) | Google and Apple `sub` unique per kind; email verified before use; wrong passwords rate-limited; reset link single use and ≤ 1 h; a second account cannot take the same person; recovery link + father's name restores access; signing in never changes verification. |
| Claim (FR-008, D-071) | «هذا أنا» on a record attaches one account to one record after confirmations; a claim on a record with an account is refused; no tree is merged. |
| Tree and kinship (FR-010–014, 026) | Kinship reference set (paternal, maternal, marriage, divorce, milk, multiple paths, M4 with and without a shared child) 100 %; a wrong parent link reverted restores the graph exactly; sensitive edits grant nothing while pending. |
| Family moderator (FR-095, D-070, D-085) | The family's creator is moderator first; hand-over and super-admin change leave exactly one active moderator; the moderator can hide and restore reported content with a reason; he cannot approve or block ordinary tree edits; he cannot confirm a sensitive lineage change on his own; every action audited. |
| Lineage card (FR-024, D-075) | A path with any unconfirmed, disputed or pending link cannot be shared or copied; a skipped generation is impossible. |
| Feed and occasions (FR-030–034, 097) | Audience enforced on feed, links, comments and notifications; news about a person waits for consent; an occasion has a date and place and no RSVP; the WhatsApp text equals the preview and leaks nothing beyond the audience. |
| Relative's page (FR-040) | Private notes are invisible to everyone else (including admins) and never appear in search, shares or notifications; call and WhatsApp appear only when the phone audience allows. |
| Privacy (FR-070, 076–078, 099) | Policy matrix: data type × audience × relation state × block; the women-only audience is never offered to men; search hides what the viewer may not see; unregistered persons show name, father and position only. |
| Deceased page (FR-098) | Entries are attributed; an objection hides an entry until reviewed. |
| Ihsan (FR-060–065, D-073, D-082) | With the fund not `enabled`, every Ihsan endpoint returns nothing and the tab is hidden; a referral is unreadable until the subject consents; withdrawal deletes the narrative; each of the four donor-visibility options is honoured, and with «لا يظهر لأحد» the treasurer's screens and exports show only the anonymous code; opening the hidden link needs two people and is audited; no endpoint accepts card or bank credentials. |
| Notifications (FR-035, 036, 100) | Push payloads carry no personal data; category switches stop pushes but not the inbox; permission re-checked on open. |
| GEDCOM import (FR-093) | Fixtures G1–G14 of `docs/product/GEDCOM-IMPORT.md` §6. |
| Data rights (FR-075) | A data request from feedback reaches the admin console and is logged with its deadline. |
