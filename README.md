# قُربى · Qurba

> «صِل رحمك… بخطوة اليوم» (Connect with your kin, one step today.)

قُربى is the next version of a family-tree app. It does more than show who your relatives are: it helps every family member **connect with them**, on the father's side, the mother's side, in-laws and milk kin. It turns family news into calls, visits and congratulations, and it gives discreet help through the family fund.

This repository holds the **product baseline**: the decisions, the specification, the UX and a clickable prototype. It also holds the **architecture proposal** for building the production app. No production code exists yet.

## Start here

| If you are… | Read |
|---|---|
| Reviewing the product | [Decisions](docs/product/DECISIONS.md) → [Specification](docs/product/SPEC.md) → [Prototype viewer](prototype/viewer.html) |
| Reviewing the UX | [UX specification](docs/ux/UX-SPEC.md) · [screenshots](assets/screens/) · [PDF walkthrough](assets/qurba-concept-v22.pdf) |
| Reviewing the architecture | [Requirements evaluation](docs/architecture/REQUIREMENTS-EVALUATION.md) → [Solution architecture](docs/architecture/SOLUTION-ARCHITECTURE.md) → [Data model](docs/architecture/DATA-MODEL.md) → [ADRs](docs/architecture/ADRS.md) |
| An agent or developer about to change anything | [AGENTS.md](AGENTS.md) (binding rules) |
| Checking quality | [Testing](docs/quality/TESTING.md) · [QA history](docs/quality/QA-HISTORY.md) · [Backup and restore](docs/operations/BACKUP-AND-RESTORE.md) |

## Repository layout

```
AGENTS.md / CLAUDE.md      rules every agent and contributor must follow
docs/product/              decisions log (highest authority) and product spec
docs/ux/                   screens, navigation, design tokens, interaction and copy rules
docs/architecture/         requirements evaluation, solution architecture, data model, ADRs
docs/quality/              test strategy, latest results, QA history
docs/operations/           backup and restore
prototype/project/         reference prototype (26 Design Component screens + canvas)
prototype/viewer.html      standalone viewer: open in a browser, everything clickable
tests/                     regression suites for the prototype (Node + Playwright + axe)
assets/                    screenshots, PDF walkthrough, superseded original spec
```

## Run the prototype tests

```bash
cd tests
npm install                       # set CHROME=/path/to/chrome if Playwright browsers aren't installed
npm test                          # logic, links, layout, 30 user journeys
npm run test:full                 # + click every control + accessibility
```

## Status

| Area | State |
|---|---|
| Product decisions and spec | Baseline v2.0, ready for review |
| Prototype | 26 screens. All tests green. Every visible control works; nothing is persisted. |
| Architecture | Proposed, awaiting review and the answers to the open questions in [the requirements evaluation](docs/architecture/REQUIREMENTS-EVALUATION.md#5-open-questions-for-the-product-owner) |
| Production code | Not started (phase 1 of the roadmap) |

All names, news and figures in the prototype are illustrative.
