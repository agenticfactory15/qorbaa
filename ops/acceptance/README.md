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

Run the standalone gate contract tests with node --test ops/acceptance/e2e-gate.test.cjs. Foundation
CI runs these small contract tests. The separate Synthetic Release Acceptance workflow builds the
candidate and runs the integrated browser gate with its own disposable PostgreSQL, never deployment.
It uploads the summary without raw requests, screenshots or invite tokens. For a new local empty
PostgreSQL database, the same runner is node ops/acceptance/e2e-run.cjs with QORBAA_E2E_DATABASE_URL,
QORBAA_E2E_PLAYWRIGHT, and a fresh absolute QORBAA_E2E_OUTPUT. It verifies the localhost ports and
isolates the app from local provider settings. A green contract test is not a green integrated run; the
integrated result still does not replace device, restore or owner readiness evidence.
