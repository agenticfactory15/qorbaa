# Handoff: where the work stands (read this at the start of every new session)

| | |
|---|---|
| Updated | 2026-11-12, after PR #19 |
| Owner | The product owner (Arabic speaker). **Reply to him in Arabic** unless he writes in English. He is not a programmer: explain choices in plain words, ask one question at a time, never ask for passwords. |
| Rules | `AGENTS.md` (binding), `CLAUDE.md`. Decisions: `docs/product/DECISIONS.md` (highest authority). Scope: `docs/product/MVP-V3-SCOPE.md` + `SPEC.md` §11. |

A new session has **no memory of earlier conversations**. Everything that matters is in this repository: decisions in the log, requirements in the spec, and this page for the state of the work. Keep this page current at the end of every work session.

## 1. Done

| Area | State | Where |
|---|---|---|
| Product | MVP v3.0 scope approved; decisions up to **D-088** | `docs/product/` |
| Brand | Logo «دوائر القُربى», tagline «صِل رحمك يصلك ربك», tokens light and dark | `design-system/`, D-067 |
| Foundation | pnpm monorepo, TS strict, CI with PostgreSQL 16, PWA shell, tokens, Hijri calendar, Arabic name normalisation | `apps/web`, `services/api`, `packages/*` |
| Spike A (kinship) | Passed and **accepted** (D-083): PostgreSQL recursive queries + component id + graph version; reference set 202 pairs / 930 checks incl. M4 (D-078) | `spikes/kinship`, `docs/architecture/spikes/SPIKE-A-RESULTS.md` |
| Spike B (tree) | SVG measured in emulation; **phones use the one-person focus view** (D-068); trial page `spikes/tree-render/focus/` | `SPIKE-B-RESULTS.md` |
| Personal invitation, steps 1–3 | Built on PostgreSQL: welcome, father's-name check (3 tries, normalised), verified → account + session cookie + inbox note, «لست أنا», expiry, single use | `services/api/src/invites`, `apps/web/src/invite`, PR #16 |

## 2. Next, in order (Gate A, `SOLUTION-ARCHITECTURE.md` §9)

1. **Sign-in after verification** (D-080, D-084, D-088): email with password (verify link, Argon2id, reset) and Google (needs the owner's Google Cloud OAuth client). Apple is deferred. Email sending needs a provider decision (D-041 hosting rule): build the token flow fully, keep the sender behind an adapter, and say clearly that mails are not sent until a provider is chosen.
2. **Profile completion** (UX-SPEC §8.1 step 4–5, FR-007, FR-009): six optional questions with «تخطَّ», audiences, private completion indicator.
3. **Kinship engine** in `packages/kinship` following the accepted strategy and the reference set.
4. **Tree focus view** in the app (D-068), from the trial page.
5. **GEDCOM import** (FR-093, `docs/product/GEDCOM-IMPORT.md`, fixtures G1–G14).
6. Then: invitations from any node and in bulk, public invitation, «هذا أنا», privacy settings and policy matrix.

## 3. Waiting on the owner

| Item | Why |
|---|---|
| Oracle Cloud account, home region **Saudi Arabia Central (Riyadh)** | Server for a real link test from his phone, and Spike C. Give him step-by-step instructions to create limited access; never ask for his password. |
| Google Cloud project with an OAuth client | Google sign-in. Give him the steps; he pastes only the client id and secret into the server's secret store, not into chat. |
| An email sending provider | Verification and reset mails. Propose options with cost and hosting location. |
| GED tool report (counts only) from his father's app | Import planning. He runs `tools/gedcom-check` himself; the real file never enters AI tools. |
| Ten testers (three aged 60+) | Spike C. |
| Legal review | Fund licence before Ihsan; unregistered-persons policy before real data. |

## 4. Working notes

- **Local database:** `bash spikes/kinship/db.sh start` (PostgreSQL 16 on port 54329, user `spike`, socket `/tmp`); create `qurba_dev` and `qurba_test`. API tests: `TEST_DATABASE_URL=postgres://spike@localhost:54329/qurba_test pnpm --filter @qurba/api test`. Demo link: `pnpm --filter @qurba/api seed:demo`.
- **Before tests:** `pnpm --filter @qurba/tokens build && pnpm --filter @qurba/arabic build`.
- **GitHub:** use the REST API through `gh api` (GraphQL is blocked in this environment). Branch, PR, wait for the `check` run, then merge. If `origin/main` is missing locally: `git fetch origin main` and rebase on `FETCH_HEAD`.
- **Design system:** every colour, font and radius from tokens; `apps/web` test fails otherwise.
- **Real names:** never commit real family data. The owner's persona for the private tree trial is passed to `spikes/tree-render/focus/build.mjs` as a file outside the repository.
- **Trial artifacts (claude.ai, private to the owner):** tree trial «شجرة قُربى للجوال»; prototype and design-system artifacts are listed in `CLAUDE.md` / `AGENTS.md` where relevant.
- **Prototype round pending:** hide deferred screens and add GEDCOM import, reports and moderation, feedback (UX-SPEC §10 and §11), keeping `prototype/project/` identical to the Design artifact.
