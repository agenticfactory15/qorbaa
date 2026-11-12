# Handoff: where the work stands (read this at the start of every new session)

| | |
|---|---|
| Updated | 2026-11-12, sign-in after verification (branch `ccr-6c715840-i5ltb0`) |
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
| Public invitation and «هذا أنا» (FR-006, FR-008) | Built: «شارك شجرة العائلة» (family link 30 days, text with family name and count only); `/join` and `/join/<token>`: name in separate fields, match says only one/many/none; a claim asks up to ten closest registered relatives in their inbox («هل تعرف فلانًا؟» on `/confirmations`), two «نعم» attach his account to that record only, one «ليس هو» pauses for the super admin, 14 days, one retry, rate-limited per device; he never sees who was asked. No match: he starts his own tree (he, father, grandfather, more ancestors, family, optional tribe). Gaps: while a claim waits he has no tree of his own yet; paused claims need the admin console; correction/objection requests come with moderation | `services/api/src/join`, `migrations/008_join.sql`, `apps/web/src/join` |
| Recovery link and sessions (D-080, FR-004) | Built: a verified relative prepares «رابط استعادة الدخول» from a registered relative's card; the father check reopens the same account (never a new one) and ends every older session; the relative gets an inbox note. Account page: devices with «إنهاء», «غيّر كلمة المرور» (ends other sessions) | `invites.service.ts` (kind `recovery`, migration 007), `AuthScreens.tsx` |
| Privacy policy, relative's page, block (D-046, D-059, D-060, FR-076, D-081) | Built: `PolicyService` (layer 4, server-enforced): lineage to every verified relative; unregistered persons lineage only; personal fields by their owner's audience (verified, close, mahrams_women for women only with the approved mahram table, self); a block in either direction hides every personal field. Policy matrix tests (data type × audience × relation × block). Relative's details on the tree card with «اتصل»/«واتساب» when shared; «حظر» with confirmation, silent, audited. `/privacy` «خصوصيتي» with live reach counts and the blocked list. Taps counted per day in aggregate only. Not yet: «طلب يتعلق ببياناتي» row (comes with feedback, FR-096) | `services/api/src/policy`, `migrations/006_privacy.sql`, `apps/web/src/privacy` |
| Add relatives and invite from any node, bulk (FR-013, FR-094) | Built: «أضف قريبًا» on any person in the tree (father, mother, brother, sister, son, daughter, husband or wife, milk mother unconfirmed); a new person only, never changing an existing parent link (that is a correction). «ادعُه» on unjoined living relatives: personal single-use link, editable text that must keep the link, `wa.me` only; resend closes the older link. `/invite`: closest unjoined relatives first, up to 20, then one WhatsApp message each; 50 a day | `services/api/src/persons`, `apps/web/src/tree/TreeActions.tsx`, `BulkInvite.tsx` |
| GEDCOM import (FR-093) and confirmations (FR-026) | Built: `packages/gedcom` (decode UTF-8/UTF-16/Windows-1256, parse, analyse: counts, problems, adoption not nasab, contact data never read, duplicates), API `/api/imports` (preview → commit in one transaction → rollback with dependent-edit check; one running, three a day; same file never twice), pending identity links confirmed at `/confirmations` (the person if registered, else two close relatives; one «لا» rejects). Web `/import` from the tree's «⋯». Tests G1–G13; G14 analysis 1.6 s. Gaps in GEDCOM-IMPORT.md §7 (founding import, legacy app, sources table) | `packages/gedcom`, `services/api/src/imports`, `src/changes`, `migrations/005_imports.sql`, `apps/web/src/imports` |
| Tree focus view (FR-012, D-068) | Built at `/tree` from the approved trial: nasab line, grandfather, father among his brothers, the person (title, path in names, mother and spouse links with families, counts), siblings, children; «النساء» toggle (hidden still counted); رجوع · إليّ · ابحث; search by name or «فلان بن فلان», closest first. Server returns only the viewer's verified relatives and only lineage data. Measured on 10,000 invented people: first screen 245 ms, then ~75 ms per tap; axe clean, no overflow. Not yet: the larger-screen drawn tree and list view, adding relatives from a node | `services/api/src/tree`, `apps/web/src/tree`, `services/api/scripts/seed-large.mjs` |
| Kinship engine | Built: `packages/kinship` (TypeScript port of the Spike A reference engine, edges indexed once; passes the 202 pairs / 930 checks; path in names FR-011, blood path first). API: `person.component_id` + `kin_graph.version` updated in the same transaction as every relation (`src/kinship/graph.ts`), engine cached per component and version (`KinshipService`), `marriage_event` for ended marriages. The completion indicator now counts living 1st–3rd degree relatives who joined. Distant titles stay «قريبك من الدرجة n» (deferred by scope) | `packages/kinship`, `services/api/src/kinship`, `migrations/004_kinship.sql` |
| Profile completion (steps 4–5) | Built: birth year (هـ/م), city and phone with audiences (mahrams_women offered to women only), mother, maternal uncle if she is deceased, spouse, milk mother (unconfirmed), private completion indicator (own data only for now). Every edit writes a `change_set`. Not yet: the iPhone notifications card (needs Web Push) and invitations in the indicator (needs the kinship engine) | `services/api/src/profile`, `src/persons`, `migrations/003_profile.sql`, `apps/web/src/profile` |
| Sign-in after verification (step 3d) | Built: email and password (Argon2id, verify link 72 h, reset link 1 h to verified addresses only, reset ends other sessions, rate limits) and Google (OIDC + PKCE, `openid` scope, links only to a verified account, never creates one). Pages `/sign-in`, `/reset/…`, `/verify-email/…`, `/account`. Tests: API 22, web 16, plus a real-browser run (phone size, axe clean). **Not live yet:** Google needs the owner's OAuth client; mail needs a provider (until then nothing is sent and the app says so) | `services/api/src/identity`, `migrations/002_sign_in.sql`, `apps/web/src/auth`, ADR-0021 |

## 2. Next, in order (Gate A, `SOLUTION-ARCHITECTURE.md` §9)

1. Then: public invitation, «هذا أنا», then Gate B (news feed, occasions, deceased page, family knowledge pages, lineage card) and Gate D (moderation, inbox and Web Push, admin console, feedback).

Sign-in leftovers that need the owner first: plug in the mail provider (one class behind `MailSender` in `services/api/src/identity/mail.ts`), and try Google with his OAuth client on a real phone (Spike C).

## 3. Waiting on the owner

| Item | Why |
|---|---|
| Oracle Cloud account, home region **Saudi Arabia Central (Riyadh)** | Server for a real link test from his phone, and Spike C. Give him step-by-step instructions to create limited access; never ask for his password. |
| Google Cloud project with an OAuth client | Google sign-in is built and hidden until `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Redirect URI: `<APP_ORIGIN>/api/auth/google/callback`. Give him the steps; he pastes only the client id and secret into the server's secret store, not into chat. |
| An email sending provider | Verification and reset mails (built; nothing is sent until a provider is chosen). Propose options with cost and hosting location (D-041). |
| GED tool report (counts only) from his father's app | Import planning. He runs `tools/gedcom-check` himself; the real file never enters AI tools. |
| Ten testers (three aged 60+) | Spike C. |
| Legal review | Fund licence before Ihsan; unregistered-persons policy before real data. |

## 4. Working notes

- **Local database:** `bash spikes/kinship/db.sh start` (PostgreSQL 16 on port 54329, user `spike`, socket `/tmp`); create `qurba_dev` and `qurba_test`. API tests: `TEST_DATABASE_URL=postgres://spike@localhost:54329/qurba_test pnpm --filter @qurba/api test`. Demo link: `pnpm --filter @qurba/api seed:demo` (7 people) or `pnpm --filter @qurba/api seed:large` (10,000 invented people, prints an invitation and the father's name).
- **Before tests:** `pnpm --filter @qurba/tokens build && pnpm --filter @qurba/arabic build && pnpm --filter @qurba/kinship build && pnpm --filter @qurba/gedcom build`.
- **GitHub:** use the REST API through `gh api` (GraphQL is blocked in this environment). Branch, PR, wait for the `check` run, then merge. If `origin/main` is missing locally: `git fetch origin main` and rebase on `FETCH_HEAD`.
- **Design system:** every colour, font and radius from tokens; `apps/web` test fails otherwise.
- **Real names:** never commit real family data. The owner's persona for the private tree trial is passed to `spikes/tree-render/focus/build.mjs` as a file outside the repository.
- **Trial artifacts (claude.ai, private to the owner):** tree trial «شجرة قُربى للجوال»; prototype and design-system artifacts are listed in `CLAUDE.md` / `AGENTS.md` where relevant.
- **Sign-in settings:** `APP_ORIGIN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MAIL_TRANSPORT=dev-console` (development only: prints mailed links to the API console). Behind a reverse proxy, enable Express `trust proxy` so rate limits see the real IP (not set yet: no server exists).
- **Spike C watch point:** a WhatsApp in-app browser keeps its own cookies. Email and password work inside it; Google may refuse there, and «افتح في المتصفح» opens a browser without the first session (the invitation link is single use). The step 3d screen therefore recommends email and password inside in-app browsers. Measure this on real phones.
- **Prototype round pending:** hide deferred screens and add GEDCOM import, reports and moderation, feedback (UX-SPEC §10 and §11), keeping `prototype/project/` identical to the Design artifact.
