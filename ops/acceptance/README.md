# Acceptance journeys for #152 and #154 (phase 4)

These are real journeys against the running stack (API + built web, one origin) on a test database with the synthetic
family (D-057). The browser is phone-sized and RTL. Results and screenshots go to `docs/reports/152-acceptance/`.

1. Start the local database (`bash spikes/kinship/db.sh start`) and create a UTF-8 database `gov_e2e`.
2. Build the API (`cd services/api && npx tsc -p tsconfig.build.json`) and the web app (`cd apps/web && npx vite build`).
3. Seed and print fahd's invitation: `DATABASE_URL=… WEB_ORIGIN=http://localhost:8080 node dist/dev/seed-demo.js`.
   Then print noura's and salman's: `DATABASE_URL=… node ops/acceptance/e2e-tokens.cjs services/api`.
4. Run the API on :3100 (`PORT=3100 HOST=127.0.0.1 APP_ORIGIN=http://localhost:8080 node dist/main.js`). Then run
   `node ops/acceptance/e2e-serve.cjs apps/web/dist` (web on :8080, `/api` forwarded).
5. Run `node ops/acceptance/e2e-journeys.cjs <repo> '{"fahd":"…","noura":"…","salman":"…"}'`.

The journeys script expects Playwright at `/opt/node-tools/node_modules/playwright` and the database at
`postgres://spike@localhost:54329/gov_e2e`. Change both lines for another machine.
