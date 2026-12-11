# Acceptance journeys for #152 and #154 (phase 4)

Run these against the local API and built web on one origin, using only a fresh disposable
PostgreSQL database named gov_e2e and synthetic seed data (D-057). Never point the rig at staging
or production. The synthetic DB URL must identify loopback and an explicit port, with no query
parameters. Use the same URL for the API, migration/seed and the rig. Leave push, analytics and
other external integrations disabled.

1. Start local PostgreSQL and create a new UTF-8 database named gov_e2e.
2. Build the workspace with pnpm install --frozen-lockfile and pnpm build.
3. Migrate and seed with the same DATABASE_URL (services/api scripts migrate and seed:demo).
   Use WEB_ORIGIN=http://127.0.0.1:8080 when seeding. Keep the printed synthetic invitation URL private.
4. On the same disposable DB, generate the remaining synthetic invitations with
   node ops/acceptance/e2e-tokens.cjs services/api. Start the built API with PORT=3100, HOST=127.0.0.1,
   APP_ORIGIN=http://127.0.0.1:8080, and the disposable DATABASE_URL. Then start the local proxy:
   node ops/acceptance/e2e-serve.cjs apps/web/dist.
5. Run node ops/acceptance/e2e-journeys.cjs . with the JSON token object as the final CLI argument:
   {"fahd":"...","noura":"...","salman":"..."}. The token helper returns the raw Noura and Salman token strings as JSON fields.
   For Fahd, copy only the token after /i/ in the seed script's invitation link. Set QORBAA_E2E_DATABASE_URL to the
   same disposable DB URL. Point QORBAA_E2E_PLAYWRIGHT at a local Playwright module with Chromium installed
   if the historical /opt/node-tools path is not available. QORBAA_E2E_CHROMIUM can select
   an existing compatible Chromium executable instead of Playwright's bundled browser.

The gate reports 26 required checks and exits nonzero for failed, incomplete, duplicate or aborted
runs or if evidence cannot be saved. It writes a fresh results.json and screenshots in a unique
temporary directory unless QORBAA_E2E_OUTPUT selects a new directory under an existing parent.
Read gate-summary.json for the authoritative outcome; results.json records individual assertions.
Require both the gate summary and a zero process exit.
Do not publish artifacts until checking they contain only synthetic data.

## Release acceptance for #176 (REL-02 / QA-01)

Run the contract tests with `node --test ops/acceptance/*.test.cjs`. To run the real browser suites
locally, build the workspace as above and use `node ops/acceptance/e2e-run.cjs integrated` and
`node ops/acceptance/e2e-run.cjs founder`. Give each invocation a separate fresh, empty PostgreSQL 16
fixture named `gov_e2e` and a fresh absolute `QORBAA_E2E_OUTPUT` under an existing directory. Set
`QORBAA_E2E_DATABASE_URL` and `QORBAA_E2E_PLAYWRIGHT` as above. The runner migrates both fixtures and
seeds demo data only for the integrated suite. It reserves the loopback API and web ports, isolates
the app from provider settings, and checks the process exit and report for each suite.

The `synthetic release acceptance` workflow reports **Qorbaa release acceptance** on PRs. It checks
out GitHub's event SHA and verifies that the resulting merge commit has the event base and PR head
as its two parents. It computes an unfiltered Git diff between the base and the tested merge commit.
A nonempty diff consisting entirely of additions, modifications or deletions of ordinary,
non-executable `docs/**/*.md` files with simple ASCII paths earns an explicit **No app impact
(docs-only)** result. Everything else requires the browser suites. Incomplete Git data or an
unreadable diff fails the check. Manual dispatch always runs both browser suites against the
selected commit and reports **Qorbaa manual release acceptance**.

Each browser job provisions its own fresh PostgreSQL 16 service on a GitHub-hosted runner. The
required result needs successful jobs and complete reports for the integrated suite (26 checks) and
the #174 founder suite (five checks). It rejects failed, skipped, aborted, incomplete or missing
browser evidence for an applicable candidate. The result summary records the event, base, head,
tested SHA and run attempt. The two evidence artifacts carry the same identity and contain only
validated synthetic summaries. Rerun **all jobs** after a failed attempt so both artifacts belong to
the same attempt. Device, restore and owner readiness evidence are tracked separately.

The founder suite enables `FAMILY_APPS_ENABLED=1` only in its disposable fixture. Its first scenario also exercises first-time family-app creation through the real console and wizard, including JSON-null draft loading, save/publish and console reload (`family-app-first-create.cjs`, reduced-motion preference). No network response is mocked and no production family is used. The original five founder checks remain required.

### Hosted verification on a review branch

Publish through the authorized review process. Create a disposable non-production review base
containing this implementation, and use PRs targeting that base so the diff for each case contains
only the test change. Keep all diagnostic commits out of the implementation PR. For each case,
record the PR, run URL, job conclusion, head SHA, tested merge SHA, base SHA, and, where available,
both suite counts.

| Review case | Expected result |
| --- | --- |
| Make a harmless change under `ops/acceptance/`. | Required check succeeds on the current PR candidate with integrated 26/26 and founder 5/5. Both artifacts show the same candidate and attempt. |
| In a temporary commit, force one existing integrated synthetic assertion to report `false` after its browser actions. | Integrated reports 25/26 if every other check passes, and the required check fails. |
| Temporarily omit one evidence upload, skip the browser job, or force one harness to throw before it completes. | The required check is unsuccessful in each case. Cancel a separate run during browser testing and confirm the required check is unsuccessful or missing. |
| In a temporary commit, alter the tested SHA in one evidence file between the record and upload steps. | Both jobs can succeed, but the required check fails for identity mismatch. A successful older attempt cannot supply evidence for this one. |
| Change only an ordinary `docs/` Markdown file. Then add a change under `ops/acceptance/`. | The first candidate reports **No app impact (docs-only)** with the browser jobs skipped. The second candidate requires both browser suites. |
| Dispatch manually on a non-production review ref. | The selected SHA is both the head and tested SHA. Both suites run and the separate manual check reports their result. |

### Separate owner decision

After hosted verification, the owner decides whether to require **Qorbaa release acceptance** from
GitHub Actions on the protected target, whether to require the branch to be up to date, and how to
review changes to the workflow and harness themselves. Verify the exact check name and the merge
block behavior for failed, missing and stale results under the chosen rules. The existing foundation
`check` has its own path filters and required-check behavior. A merge queue would also need a workflow
that handles `merge_group`. See [GitHub's required check guidance](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks).
