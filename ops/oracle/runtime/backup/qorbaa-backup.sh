#!/bin/sh
# #81: daily backup of Qorbaa's database on the Oracle server. Installed and run by the owner (D-090), as root, from a
# systemd timer (qorbaa-backup.timer). It dumps, verifies the dump can be read, keeps 35 days, copies it to a second
# place when QORBAA_OFFSITE is set (an rclone remote such as "ksa-backup:qorbaa"), and records each result in the app
# (ops-cli.js), which the platform admin sees. It records only what really happened.
set -u
DIR=${QORBAA_BACKUP_DIR:-/var/backups/qorbaa}
KEEP_DAYS=${QORBAA_BACKUP_KEEP_DAYS:-35}
P="docker compose -p qorbaa-pilot -f ${QORBAA_COMPOSE:-/usr/local/lib/qorbaa-deploy/runtime/compose.yaml}"
mkdir -p "$DIR" && chmod 700 "$DIR"
F="$DIR/qorbaa-$(date -u +%Y%m%dT%H%M%SZ).dump"
API=$(docker ps -q --filter label=com.docker.compose.project=qorbaa-pilot --filter label=com.docker.compose.service=api | head -1)
record() { [ -n "$API" ] && docker exec -i "$API" node -e 'const fs=require("fs"),{spawnSync}=require("child_process");process.env.DATABASE_URL="postgresql://qorbaa_pilot:"+encodeURIComponent(fs.readFileSync("/run/secrets/db_password","utf8").trim())+"@"+(process.env.DB_HOST||"db")+":5432/"+(process.env.DB_NAME||"qorbaa_pilot");process.exit(spawnSync(process.execPath,["dist/ops/ops-cli.js",...process.argv.slice(1)],{stdio:"inherit",env:process.env}).status??1)' record "$@"; }

if $P exec -T db pg_dump -U qorbaa_pilot -d qorbaa_pilot -Fc > "$F.part" && mv "$F.part" "$F" && chmod 600 "$F"; then
  TABLES=$($P exec -T db pg_restore --list < "$F" | grep -c ' TABLE DATA ' || true)
  if [ "${TABLES:-0}" -gt 0 ]; then record backup ok --bytes="$(stat -c %s "$F")" --tables="$TABLES"; else record backup fail --note="dump unreadable"; fi
else
  rm -f "$F.part"; record backup fail --note="pg_dump failed"; exit 1
fi
find "$DIR" -name 'qorbaa-*.dump' -mtime +"$KEEP_DAYS" -delete
if [ -n "${QORBAA_OFFSITE:-}" ]; then
  if rclone copy "$F" "$QORBAA_OFFSITE" && rclone check --one-way "$DIR" "$QORBAA_OFFSITE" --include "$(basename "$F")"; then record offsite ok --bytes="$(stat -c %s "$F")"; else record offsite fail --note="copy to the second place failed"; fi
fi
