#!/bin/sh
# #81: monthly restore test. Restores the newest dump into a throwaway database (never over production), checks that
# the main tables came back with rows, drops it, and records the result. Run by the owner's systemd timer.
set -u
DIR=${QORBAA_BACKUP_DIR:-/var/backups/qorbaa}
P="docker compose -p qorbaa-pilot -f ${QORBAA_COMPOSE:-/usr/local/lib/qorbaa-deploy/runtime/compose.yaml}"
F=$(ls -1t "$DIR"/qorbaa-*.dump 2>/dev/null | head -1)
API=$(docker ps -q --filter label=com.docker.compose.project=qorbaa-pilot --filter label=com.docker.compose.service=api | head -1)
record() { [ -n "$API" ] && docker exec -i "$API" node -e 'const fs=require("fs"),{spawnSync}=require("child_process");process.env.DATABASE_URL="postgresql://qorbaa_pilot:"+encodeURIComponent(fs.readFileSync("/run/secrets/db_password","utf8").trim())+"@"+(process.env.DB_HOST||"db")+":5432/"+(process.env.DB_NAME||"qorbaa_pilot");process.exit(spawnSync(process.execPath,["dist/ops/ops-cli.js",...process.argv.slice(1)],{stdio:"inherit",env:process.env}).status??1)' record "$@"; }
[ -n "$F" ] || { record restore_test fail --note="no dump to restore"; exit 1; }
T=qorbaa_restore_test
drop_test_db() { $P exec -T db dropdb -U qorbaa_pilot --if-exists "$T" >/dev/null 2>&1; }
drop_test_db || { record restore_test fail --note="could not clear restore test database"; exit 1; }

status=1
note="could not create restore test database"
if $P exec -T db createdb -U qorbaa_pilot "$T"; then
  if ! $P exec -T db pg_restore -U qorbaa_pilot -d "$T" --no-owner --exit-on-error < "$F"; then
    note="pg_restore failed"
  elif ! N=$($P exec -T db psql -U qorbaa_pilot -d "$T" -v ON_ERROR_STOP=1 -Atc "select count(*) from information_schema.tables where table_schema = 'public'") ||
       ! P1=$($P exec -T db psql -U qorbaa_pilot -d "$T" -v ON_ERROR_STOP=1 -Atc "select count(*) from person"); then
    note="restore verification query failed"
  else
    case "$N" in ''|*[!0-9]*) note="invalid table count";; esac
    case "$P1" in ''|*[!0-9]*) note="invalid person count";; esac
    case "$note" in
      invalid*) ;;
      *) if [ "$N" -gt 0 ] && [ "$P1" -gt 0 ]; then status=0; else note="restored but empty"; fi ;;
    esac
  fi
fi

if ! drop_test_db; then
  if [ "$status" -eq 0 ]; then note="restore verified but cleanup failed"; else note="$note; cleanup failed"; fi
  status=1
fi
if [ "$status" -eq 0 ]; then
  record restore_test ok --tables="$N" || exit 1
else
  record restore_test fail --note="$note"
fi
exit "$status"
