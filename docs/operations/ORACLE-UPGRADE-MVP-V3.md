# Brief for Codex: upgrade the Oracle test server to MVP v3 (latest `main`)

| | |
|---|---|
| From | Claude (application) to Codex (server), for the owner |
| Date | 2026-11-13 |
| Decision | The owner moves testing to MVP v3 (PR #21, merged into `main`). Faults found during testing are fixed on MVP v3 only, never on the old version. |
| Data | The owner approved his **real family tree** on this server (D-096). Back up before every upgrade, keep `NOTES_KEY` with the backups, and never put the real file or database into AI tools (D-057). Run `seed-demo` and the 100,000-person test only on a separate scratch database. Removing the server's protection still needs the owner's approval. |
| Exact settings | `docs/operations/DEPLOYMENT-REQUIREMENTS.md` (services, environment variables, ports, paths, build, migrations, ARM64). This brief does not repeat them. |

## 0. Before anything

1. Note the commit now running on the server and keep its image or build: that is the way back.
2. **Back up** the database (`BACKUP-AND-RESTORE.md`): `pg_dump -Fc`, then check the file with `pg_restore --list`. Keep the copy outside the server too.
3. Keep the test server's protection in front of Caddy exactly as it is (for example basic auth or an IP allowlist). Do not remove it.
4. Check the secrets exist on the server (values never in chat, files or logs): `NOTES_KEY` (32 bytes, base64), `APP_ORIGIN`. Optional: `GOOGLE_CLIENT_ID`/`SECRET`, `VAPID_*`, `MAIL_TRANSPORT`.

## 1. Build on ARM64 from the latest `main`

```bash
git fetch origin main && git checkout --detach origin/main && git log --oneline -1   # note this commit in the report
corepack enable && corepack prepare pnpm@10.28.0 --activate
pnpm install --frozen-lockfile
for p in tokens arabic kinship gedcom; do pnpm --filter @qurba/$p build; done
pnpm --filter @qurba/api build && pnpm --filter @qurba/web build
pnpm --filter @qurba/api deploy --prod --legacy /out/qurba-api      # runtime folder, about 29 MB
```

Install and build **inside ARM64** (the server or an arm64 image). Never copy `node_modules` from x86: `argon2` has its own native build per platform.

## 2. Migrate, then start

```bash
DATABASE_URL=<owner role> node /out/qurba-api/dist/db/migrate-cli.js   # expect "applied: …" up to 016_account_reports.sql
```

- All migrations are additive. A database from the old version gets `002`…`016` added; a fresh database gets `001`…`016`.
- Start the API with the same environment as before plus the variables in DEPLOYMENT-REQUIREMENTS §3 (new since the old version: `TRUST_PROXY`, `MAINTENANCE_WORKER`, `PUSH_WORKER`; leave `PUSH_EXTRA_HOSTS` unset).
- Serve `apps/web/dist` through Caddy with the paths, size limits and headers of DEPLOYMENT-REQUIREMENTS §7.
- `curl -s https://<host>/readyz` must answer `{"status":"ready","migrations":16}`. The API exits with code 78 if a required setting is missing; its log names the setting.

## 3. Synthetic data only

```bash
DATABASE_URL=… node /out/qurba-api/dist/dev/seed-demo.js     # prints a personal invitation to «فهد» (father's name: عبدالله)
```

- `seed-demo` creates the invented «الاصطناعي» family. Run it on the **test server only**, never on a server that will hold real data.
- For the founding-import timing, use the synthetic 100,000-person file, not a real one:

```bash
node -e "require('fs').writeFileSync('/tmp/big.ged', require('@qurba/gedcom').big(100000))"   # from /out/qurba-api
node dist/imports/founding-cli.js trial /tmp/big.ged      # must end "MATCH 100 %"; nothing is kept
node dist/imports/founding-cli.js commit /tmp/big.ged     # note the seconds (target ≤ 300), then:
node dist/imports/founding-cli.js rollback <batch-id>
rm /tmp/big.ged
```

## 4. Tests to run and report

Use DEPLOYMENT-REQUIREMENTS §10. Briefly:

| # | Check | Expected |
|---|---|---|
| 1 | `/healthz`, `/readyz` | 200; migrations 16 |
| 2 | Open the `seed-demo` invitation on a real phone through WhatsApp; father's name «عبدالله» | Signed in. The home screen shows «احفظ دخولك» |
| 3 | Save email and password (and Google if configured); sign in on a second device | Works; the reminder disappears |
| 4 | Before saving a sign-in: open a second invitation for the same person on another phone (D-092) | Same account; the first phone is signed out; the inbox says who sent it |
| 5 | Five wrong passwords from one phone | That address is locked for a while, others are not (real client IPs through Caddy) |
| 6 | Push on Android Chrome and on iPhone (added to the home screen), if VAPID is set | Alert says only «لديك إشعار جديد» |
| 7 | GEDCOM upload of a synthetic file from `/import` | Preview, commit, rollback |
| 8 | Founding import timing (§3) | ≤ 5 minutes, MATCH 100 % |
| 9 | Restore the §0 backup into a scratch database | Restores; `/readyz` works against it |

## 5. Report back to the owner and Claude

- Commit deployed, migration output, `/readyz` output.
- The result of each check in §4: pass or fail, the device and browser, a screenshot when it fails.
- API log lines around any failure. Remove tokens, cookies and secrets first.
- Claude fixes faults on `main` (MVP v3) through a pull request. Codex redeploys the new commit with steps 0–2. Nothing is fixed on the old version, and the server is not changed outside these steps without the owner.

## 6. Way back

If the new version cannot be made to work: stop the API, restore the §0 backup, and start the commit noted in §0. Tell the owner and Claude what failed.
