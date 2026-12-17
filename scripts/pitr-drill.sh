#!/usr/bin/env bash
# PITR real (PostgreSQL 18): basebackup + archive_command + recovery_target_time
# Verifica restauração para antes e depois de uma mutação.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${LUME_PITR_WORKDIR:-/tmp/lume-pitr}"
PORT="${LUME_PITR_PORT:-55434}"
RPORT="${LUME_PITR_RESTORE_PORT:-55435}"
rm -rf "${WORK}"
mkdir -p "${WORK}/wal" "${WORK}/run" "${WORK}/base"
initdb -D "${WORK}/data" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null 2>&1
cp "${WORK}/data/postgresql.conf" "${WORK}/postgresql.conf.orig"
cat >> "${WORK}/data/postgresql.conf" <<CONF
port = ${PORT}
listen_addresses = '127.0.0.1'
unix_socket_directories = '${WORK}/run'
wal_level = replica
archive_mode = on
archive_command = 'cp %p ${WORK}/wal/%f'
max_wal_senders = 4
CONF
pg_ctl -D "${WORK}/data" -l "${WORK}/pg.log" start >/dev/null
trap 'pg_ctl -D "${WORK}/data" stop -m fast >/dev/null 2>&1 || true; pg_ctl -D "${WORK}/restored" stop -m fast >/dev/null 2>&1 || true' EXIT
sleep 1
psql -h 127.0.0.1 -p "${PORT}" -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
CREATE ROLE lume_app LOGIN PASSWORD 'lume_pass';
CREATE DATABASE lume_pitr OWNER lume_app;
SQL
URL="postgres://lume_app:lume_pass@127.0.0.1:${PORT}/lume_pitr"
cd "${ROOT}/apps/server"
DATABASE_URL="${URL}" ../../node_modules/.bin/tsx src/db/migrate-cli.ts >/dev/null
DATABASE_URL="${URL}" ../../node_modules/.bin/tsx src/db/seed-cli.ts >/dev/null
BASE_TS=$(psql -h 127.0.0.1 -p "${PORT}" -U postgres -d lume_pitr -Atc "SELECT now()::text")
pg_basebackup -h 127.0.0.1 -p "${PORT}" -U postgres -D "${WORK}/base" -X stream -c fast >/dev/null 2>&1
# Mutação 1: renomeia página; captura timestamp entre mutações.
psql -h 127.0.0.1 -p "${PORT}" -U lume_app -d lume_pitr -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
UPDATE pages SET title = 'PITR ANTES' WHERE title = 'Bem-vindo ao Lume';
SQL
AFTER_FIRST=$(psql -h 127.0.0.1 -p "${PORT}" -U postgres -d lume_pitr -Atc "SELECT now()::text")
# Mutação 2: depois do ponto de restauração "meio".
psql -h 127.0.0.1 -p "${PORT}" -U lume_app -d lume_pitr -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
UPDATE pages SET title = 'PITR DEPOIS' WHERE title = 'PITR ANTES';
SQL
AFTER_ALL_TS=$(psql -h 127.0.0.1 -p "${PORT}" -U postgres -d lume_pitr -Atc "SELECT now()::text")
AFTER_ALL_LSN=$(psql -h 127.0.0.1 -p "${PORT}" -U postgres -d lume_pitr -Atc "SELECT pg_current_wal_lsn()")
psql -h 127.0.0.1 -p "${PORT}" -U postgres -d lume_pitr -Atc "SELECT pg_switch_wal()" >/dev/null
# Espera arquivamento de todos os WALs gerados.
for i in $(seq 1 80); do
  ARCHIVED=$(ls "${WORK}/wal" | grep -vc '\.backup$' || true)
  if [ "${ARCHIVED}" -ge 2 ]; then break; fi
  sleep 0.25
done
sleep 1
pg_ctl -D "${WORK}/data" stop -m fast >/dev/null

restore_and_query() {
  local target_time="$1" label="$2"
  rm -rf "${WORK}/restored"
  cp -a "${WORK}/base" "${WORK}/restored"
  chmod 700 "${WORK}/restored"
  local target_cfg="recovery_target_time = '${target_time}'"
  if [ "${target_time}" = "immediate" ]; then target_cfg="recovery_target_lsn = '${AFTER_ALL_LSN}'"; fi
  cat >> "${WORK}/restored/postgresql.conf" <<CONF
port = ${RPORT}
listen_addresses = '127.0.0.1'
unix_socket_directories = '${WORK}/run'
archive_mode = off
restore_command = 'cp ${WORK}/wal/%f %p'
recovery_target_action = 'promote'
${target_cfg}
CONF
  touch "${WORK}/restored/recovery.signal"
  pg_ctl -D "${WORK}/restored" -l "${WORK}/restore-${label}.log" start >/dev/null
  for i in $(seq 1 60); do
    if psql -h 127.0.0.1 -p "${RPORT}" -U postgres -d lume_pitr -Atc "SELECT pg_is_in_recovery()" 2>/dev/null | grep -q f; then break; fi
    sleep 0.25
  done
  psql -h 127.0.0.1 -p "${RPORT}" -U postgres -d lume_pitr -Atc "SELECT title FROM pages WHERE title LIKE 'PITR %' ORDER BY title" | tr '\n' '|'
  echo
  pg_ctl -D "${WORK}/restored" stop -m fast >/dev/null 2>&1 || true
  rm -rf "${WORK}/restored"
}

BEFORE=$(restore_and_query "${AFTER_FIRST}" "between")
FINAL=$(psql -h 127.0.0.1 -p "${PORT}" -U postgres -d postgres -Atc "SELECT 1" 2>/dev/null || true)
# Restaura após a mutação 2 (timestamp atual no arquivo WAL final).
AFTER_ALL=$(restore_and_query "immediate" "after")
echo "{\"drill\":\"postgres-pitr\",\"baseTimestamp\":\"${BASE_TS}\",\"targetBetween\":\"${AFTER_FIRST}\",\"restoredBetween\":\"${BEFORE}\",\"restoredAfterAll\":\"${AFTER_ALL}\"}"
if [ "${BEFORE}" != "PITR ANTES|" ]; then echo "FALHA PITR between=${BEFORE}" >&2; exit 1; fi
if [ "${AFTER_ALL}" != "PITR DEPOIS|" ]; then echo "FALHA PITR afterAll=${AFTER_ALL}" >&2; exit 1; fi
echo "PITR_OK"
