#!/usr/bin/env bash
# DR drill local com PostgreSQL 19 real (binários embutidos do devDependency local):
# initdb -> migrate/seed -> cold backup (tar) -> restore em novo diretório -> verificação de integridade.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${LUME_DR_PG_WORKDIR:-/tmp/lume-dr-pg}"
PORT="${LUME_DR_PG_PORT:-55433}"
NATIVE="$(find "${ROOT}/node_modules/.pnpm" -path '*@embedded-postgres+linux-x64*/node_modules/@embedded-postgres/linux-x64/native' -type d | head -1)"
if [ -z "${NATIVE}" ]; then echo "binários embedded-postgres não encontrados (pnpm install)"; exit 2; fi
export LD_LIBRARY_PATH="${NATIVE}/lib"
pg() { "${NATIVE}/bin/$1" "${@:2}"; }

rm -rf "${WORK}"
mkdir -p "${WORK}/src" "${WORK}/restored" "${WORK}/run"
pg initdb -D "${WORK}/src" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null 2>&1
start_pg() {
  local data="$1"
  pg pg_ctl -D "${data}" -o "-p ${PORT} -k ${WORK}/run -c listen_addresses=127.0.0.1" -l "${WORK}/pg.log" start >/dev/null
  sleep 1
}
stop_pg() { pg pg_ctl -D "$1" stop -m fast >/dev/null 2>&1 || true; }

start_pg "${WORK}/src"
cd "${ROOT}/apps/server"
node --input-type=module -e '
import pg from "pg";
const c = new pg.Client({connectionString:"postgres://postgres@127.0.0.1:'"${PORT}"'/postgres"});
await c.connect();
await c.query("CREATE ROLE lume_app LOGIN PASSWORD \x27lume_pass\x27");
await c.query("CREATE DATABASE lume_dr OWNER lume_app");
await c.end();
'
URL="postgres://lume_app:lume_pass@127.0.0.1:${PORT}/lume_dr"
DATABASE_URL="${URL}" ../../node_modules/.bin/tsx src/db/migrate-cli.ts >/dev/null
DATABASE_URL="${URL}" LUME_DATA_DIR="${WORK}/unused" ../../node_modules/.bin/tsx src/db/seed-cli.ts >/dev/null
stop_pg "${WORK}/src"
tar -czf "${WORK}/backup.tar.gz" -C "${WORK}/src" .
tar -xzf "${WORK}/backup.tar.gz" -C "${WORK}/restored"
start_pg "${WORK}/restored"
cd "${ROOT}/apps/server"
export BACKUP_BYTES="$(stat -c%s "${WORK}/backup.tar.gz")"
DATABASE_URL="${URL}" node --input-type=module -e '
import pg from "pg";
const c = new pg.Client({connectionString: process.env.DATABASE_URL});
await c.connect();
const pages = await c.query("SELECT count(*)::int AS n FROM pages WHERE deleted_at IS NULL");
const users = await c.query("SELECT count(*)::int AS n FROM users");
const workspace = await c.query("SELECT slug FROM workspaces WHERE slug = \x27lume-demo\x27");
const migrations = await c.query("SELECT version FROM schema_migrations ORDER BY version");
await c.end();
if (pages.rows[0].n < 3 || users.rows[0].n < 1 || workspace.rows.length !== 1) throw new Error("estado restaurado inválido");
console.log(JSON.stringify({ drill: "postgres-cold-backup-restore", passed: true, pages: pages.rows[0].n, users: users.rows[0].n, workspace: workspace.rows[0].slug, migrations: migrations.rows.map((r) => r.version), backupBytes: Number(process.env.BACKUP_BYTES) }));
'
stop_pg "${WORK}/restored"
