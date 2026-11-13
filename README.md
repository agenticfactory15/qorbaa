# قُربى · Qurba

> «صِل رحمك… بخطوة اليوم» (Connect with your kin, one step today.)

قُربى is the next version of a family-tree app. It does more than show who your relatives are: it helps every family member **connect with them**, on the father's side, the mother's side, in-laws and milk kin. It turns family news into calls, visits and congratulations, and it gives discreet help through the family fund.

This repository holds the **product baseline** (decisions, specification, UX, a clickable prototype), the **architecture** and validation plan, and the **production code** as it is built. The current state of the work is in [docs/HANDOFF.md](docs/HANDOFF.md).

## Start here

| If you are… | Read |
|---|---|
| Reviewing the product | [Decisions](docs/product/DECISIONS.md) → [Specification](docs/product/SPEC.md) → [Prototype viewer](prototype/viewer.html) |
| Reviewing the brand | [Design system](design-system/README.md): logo, colours, type, components |
| Reviewing the UX | [UX specification](docs/ux/UX-SPEC.md) · [screenshots](assets/screens/) · [PDF walkthrough](assets/qurba-concept-v22.pdf) |
| Reviewing the architecture | [Requirements evaluation](docs/architecture/REQUIREMENTS-EVALUATION.md) → [Solution architecture](docs/architecture/SOLUTION-ARCHITECTURE.md) → [Data model](docs/architecture/DATA-MODEL.md) → [ADRs](docs/architecture/ADRS.md) → [Validation plan (spikes)](docs/architecture/VALIDATION-PLAN.md) |
| An agent or developer about to change anything | [AGENTS.md](AGENTS.md) (binding rules) → [Handoff: where the work stands](docs/HANDOFF.md) |
| Checking quality and operations | [Testing](docs/quality/TESTING.md) · [QA history](docs/quality/QA-HISTORY.md) · [Backup and restore](docs/operations/BACKUP-AND-RESTORE.md) · [Agent-assisted operations](docs/operations/AGENT-OPS.md) |
| Reading the review history | [Architecture reviews](docs/reviews/README.md) (six rounds, kept verbatim) |

## Repository layout

```
AGENTS.md / CLAUDE.md      rules every agent and contributor must follow
docs/product/              decisions log (highest authority) and product spec
docs/ux/                   screens, navigation, design tokens, interaction and copy rules
design-system/             brand: logo files, tokens (light and dark), brand book, component references
docs/architecture/         requirements evaluation, solution architecture, data model, ADRs, validation plan
docs/quality/              test strategy, latest results, QA history
docs/operations/           backup and restore, agent-assisted operations
docs/reviews/              the architecture review rounds, verbatim
prototype/project/         reference prototype (29 Design Component screens + canvas)
prototype/viewer.html      standalone viewer: open in a browser, everything clickable
tests/                     regression suites for the prototype and tools (Node + Playwright + axe)
tools/gedcom-check/        browser-only GED file check: counts-only report and pseudonymised copy (nothing leaves the device)
assets/                    screenshots, PDF walkthrough, superseded original spec
```

## Run the app (foundation)

```bash
pnpm install
pnpm --filter @qurba/tokens build && pnpm --filter @qurba/arabic build && pnpm --filter @qurba/kinship build && pnpm --filter @qurba/gedcom build
pnpm test            # every package: tokens (incl. contrast), calendar, Arabic text, web (incl. design-system check), API
pnpm dev:web         # member PWA on http://localhost:5173 (proxies /api to :3000)
pnpm dev:api         # API on http://localhost:3000/healthz (needs DATABASE_URL)
```

The API needs PostgreSQL 16. The invitation tests run against a real database named `*_test` (they wipe it) and are skipped with a warning when `TEST_DATABASE_URL` is not set; CI always sets it.

```bash
export DATABASE_URL=postgres://user@localhost:5432/qurba_dev
pnpm --filter @qurba/api build
pnpm --filter @qurba/api migrate      # apply services/api/migrations
pnpm --filter @qurba/api seed:demo    # an invented family; prints a personal invitation link (father's name: عبدالله)
TEST_DATABASE_URL=postgres://user@localhost:5432/qurba_test pnpm --filter @qurba/api test
```

`NOTES_KEY` (32 bytes, base64) encrypts private notes, fund IBANs, help requests and hidden donors, and is required in production. Web Push needs `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (generate with `npx web-push generate-vapid-keys`); without them no push is sent and the app says so. `PUSH_WORKER=off` stops the in-process push worker.

Sign-in settings (API environment): `APP_ORIGIN` (public address used in mailed links and the Google redirect, default `http://localhost:5173`); `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (Google sign-in is hidden until both are set; keep them in the server's secret store, never in the repository); `MAIL_TRANSPORT=dev-console` prints mailed links to the API console in development only. No mail provider is connected yet, so in any other setup **no mail is sent** and the app says so.

Layout: `apps/web` (member PWA), `services/api` (NestJS), `packages/{tokens,calendar,arabic,kinship,gedcom}`, `tools/` (GED check, synthetic data), `spikes/` (proof-of-concept experiments, not production code).

## Run the prototype tests

```bash
cd tests
npm install                       # set CHROME=/path/to/chrome if Playwright browsers aren't installed
npm test                          # logic, links, layout, 51 user journeys
npm run test:full                 # + click every control + accessibility
```

## Status

| Area | State |
|---|---|
| Product decisions and spec | **v3.0**: MVP scope [MVP-V3-SCOPE.md](docs/product/MVP-V3-SCOPE.md) (D-069 to D-081), SPEC v3.0, GEDCOM import spec. |
| Prototype | 29 screens (v27, with the invitation, visitor and growth journeys and the new privacy screen). All tests green. Every visible control works; nothing is persisted. Predates v3.0: it still shows deferred screens ([list](docs/ux/UX-SPEC.md#10-where-the-prototype-predates-the-final-decisions)). |
| Architecture | Accepted where decided (PWA, NestJS, PostgreSQL, KSA hosting, agent-assisted ops, Google sign-in ADR-0021). Kinship computation and the larger-screen renderer wait for the [spikes](docs/architecture/VALIDATION-PLAN.md). |
| Production code | **MVP v3 first version on branch `ccr-6c715840-i5ltb0`** (see `docs/HANDOFF.md` §1): invitations (personal, any node, bulk, public, recovery), «هذا أنا», sign-in (email+password, Google), profile completion, kinship engine, tree (phone focus view, drawn tree and list on larger screens), GEDCOM import with confirmations, server-side privacy policy and block, news feed with occasions, consent and comments, inbox and Web Push, relatives pages (notes, وفاء, elders, lineage card, family page), Ihsan and the licensed fund (D-089), moderation, admin console, feedback and data requests. 114 API tests on real PostgreSQL, 60 web tests, real-browser checks with axe. External services (Google, mail, push) are built behind adapters and wait for the owner's accounts. |

All names, news and figures in the prototype are illustrative.
