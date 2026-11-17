#!/usr/bin/env bash
# Throwaway local PostgreSQL 16 for the spike (port 54329, data in ./pgdata, synthetic data only).
set -euo pipefail
cd "$(dirname "$0")"
BIN=$(ls -d /usr/lib/postgresql/16/bin 2>/dev/null || dirname "$(command -v initdb)")
PGDATA=$PWD/pgdata
case "${1:-start}" in
  start)
    if [ ! -d "$PGDATA" ]; then
      if [ "$(id -u)" = 0 ]; then mkdir -p "$PGDATA" && chown postgres "$PGDATA" && RUN="runuser -u postgres --"; else RUN=""; fi
      $RUN "$BIN/initdb" -D "$PGDATA" -U spike --auth=trust -E UTF8 --locale=C >/dev/null
    fi
    if [ "$(id -u)" = 0 ]; then RUN="runuser -u postgres --"; else RUN=""; fi
    $RUN "$BIN/pg_ctl" -D "$PGDATA" -o "-p 54329 -k /tmp -c shared_buffers=512MB -c work_mem=64MB" -l "$PGDATA/log.txt" start >/dev/null
    echo "postgres on 54329" ;;
  stop)
    if [ "$(id -u)" = 0 ]; then RUN="runuser -u postgres --"; else RUN=""; fi
    $RUN "$BIN/pg_ctl" -D "$PGDATA" stop >/dev/null; echo stopped ;;
esac
