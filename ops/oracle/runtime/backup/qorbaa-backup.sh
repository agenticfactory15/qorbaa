#!/bin/sh
# D-090 / #81. Run via the existing systemd timer under the authorized backup operator.
set -u
umask 077

DIR=${QORBAA_BACKUP_DIR:-/var/backups/qorbaa}
COMPOSE=${QORBAA_COMPOSE:-/usr/local/lib/qorbaa-deploy/runtime/compose.yaml}
OCI=${QORBAA_OCI_BACKUP:-}
OFFSITE=${QORBAA_OFFSITE:-}
RECIPIENT=${QORBAA_BACKUP_RECIPIENT:-}
KNOWN_HOSTS=${QORBAA_BACKUP_SFTP_KNOWN_HOSTS:-}
API=$(docker ps -q --filter label=com.docker.compose.project=qorbaa-pilot  \
  --filter label=com.docker.compose.service=api 2>/dev/null | head -1)
record() { [ -n "$API" ] && docker exec -i "$API" node -e 'const fs=require("fs"),{spawnSync}=require("child_process");process.env.DATABASE_URL="postgresql://qorbaa_pilot:"+encodeURIComponent(fs.readFileSync("/run/secrets/db_password","utf8").trim())+"@"+(process.env.DB_HOST||"db")+":5432/"+(process.env.DB_NAME||"qorbaa_pilot");process.exit(spawnSync(process.execPath,["dist/ops/ops-cli.js",...process.argv.slice(1)],{stdio:"inherit",env:process.env}).status??1)' record "$@" >/dev/null 2>&1; }

report() {
  if ! record "$@"; then
    printf 'qorbaa-backup: could not record %s %s\n' "$1" "$2" >&2
    return 1
  fi
}

fail() {
  printf 'qorbaa-backup: %s\n' "$2" >&2
  report "$1" fail "--note=$2" || :
  exit 1
}

db() {
  docker compose -p qorbaa-pilot -f "$COMPOSE" exec -T db "$@"
}

mkdir -p "$DIR" && chmod 700 "$DIR" || fail backup 'cannot secure the backup directory'
[ ! -L "$DIR/.backup.lock" ] || fail backup 'backup lock must not be a symbolic link'
exec 9>>"$DIR/.backup.lock"
flock -n 9 || fail backup 'another backup is running or the lock is unavailable'
work=$(mktemp -d "$DIR/.backup.XXXXXXXX") || fail backup 'cannot create a private working directory'
cleanup() {
  rm -f -- "$work/dump" "$work/list" "$work/$name.age" "$work/readback"
  rmdir -- "$work"
}
name=qorbaa-$(date -u +%Y%m%dT%H%M%SZ)-${work##*.}.dump
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

db pg_dump -U qorbaa_pilot -d qorbaa_pilot -Fc > "$work/dump" 2>/dev/null ||
  fail backup 'pg_dump failed'
if ! db pg_restore --list < "$work/dump" > "$work/list" 2>/dev/null ||
   ! tables=$(grep -c ' TABLE DATA ' "$work/list"); then
  fail backup 'dump catalog verification failed'
fi
db pg_restore --file=/dev/null --exit-on-error < "$work/dump" 2>/dev/null ||
  fail backup 'dump content verification failed'
bytes=$(stat -c %s "$work/dump") || fail backup 'cannot measure the verified dump'
[ "$bytes" -gt 0 ] || fail backup 'verified dump was empty'
ln -- "$work/dump" "$DIR/$name" || fail backup 'cannot publish the verified local dump'
receipt_failed=0
report backup ok "--bytes=$bytes" "--tables=$tables" || receipt_failed=1

# Require both remotes. The producer receives a public recipient; the recovery key stays separate.
case "$RECIPIENT" in age1*) ;; *) fail offsite 'an age public recipient is required';; esac
case "$OCI" in ?*:*) ;; *) fail offsite 'the Oracle rclone remote is required';; esac
case "$OFFSITE" in ?*:*) ;; *) fail offsite 'the independent rclone remote is required';; esac
[ "${OCI%%:*}" != "${OFFSITE%%:*}" ] || fail offsite 'two distinct rclone remotes are required'
# Reject aliases and same-backend lookalikes. The operator also verifies the accounts and physical storage.
remotes=$(rclone listremotes --long 2>/dev/null) || fail offsite 'cannot verify configured backup backend types'
remote_type() {
  printf '%s\n' "$remotes" | awk -v remote="$1:" '$1 == remote { print $2; exit }'
}
[ "$(remote_type "${OCI%%:*}")" = s3 ] || fail offsite 'the Oracle destination must use the S3 backend'
[ "$(remote_type "${OFFSITE%%:*}")" = sftp ] || fail offsite 'the independent destination must use the SFTP backend'
[ -f "$KNOWN_HOSTS" ] && [ -s "$KNOWN_HOSTS" ] && [ -r "$KNOWN_HOSTS" ] ||
  fail offsite 'the independent SFTP host key must be pinned'

cipher="$work/$name.age"
age --encrypt --recipient "$RECIPIENT" --output "$cipher" "$work/dump" 2>/dev/null ||
  fail offsite 'backup encryption failed'
[ -s "$cipher" ] || fail offsite 'encrypted backup is empty'
digest=$(sha256sum < "$cipher") || fail offsite 'cannot hash the encrypted backup'

copy_and_verify() {
  object="$1/${cipher##*/}"
  shift
  rclone copyto --immutable "$cipher" "$object" "$@" >/dev/null 2>&1 &&
    rclone cat "$object" "$@" > "$work/readback" 2>/dev/null &&
    readback=$(sha256sum < "$work/readback") &&
    [ "$readback" = "$digest" ]
}

oci_failed=0
offsite_failed=0
copy_and_verify "$OCI" || oci_failed=1
copy_and_verify "$OFFSITE" --sftp-known-hosts-file "$KNOWN_HOSTS" || offsite_failed=1
case "$oci_failed$offsite_failed" in
  10) fail offsite 'Oracle copy or read-back validation failed';;
  01) fail offsite 'independent copy or read-back validation failed';;
  11) fail offsite 'both copies or their read-back validation failed';;
esac

cipher_bytes=$(stat -c %s "$cipher") || fail offsite 'cannot measure the verified encrypted backup'
printf 'qorbaa-backup: both copies verified utc=%s bytes=%s ciphertext_sha256=%s\n' \
  "$(date -u +%FT%TZ)" "$cipher_bytes" "${digest%% *}"
report offsite ok "--bytes=$cipher_bytes" || receipt_failed=1
# No automated pruning until external recovery and retention are approved and verified.
exit "$receipt_failed"
