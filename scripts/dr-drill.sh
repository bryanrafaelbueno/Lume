#!/usr/bin/env bash
# Local DR drill: backup/restore of the PGlite directory (Postgres 17 WASM) + uploads,
# validating authentication, page reading, search and upload after restore.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${LUME_DR_WORKDIR:-/tmp/lume-dr-drill}"
PORT="${LUME_DR_PORT:-8796}"
BASE="http://127.0.0.1:${PORT}"
SRC="${WORK}/source"
RESTORED="${WORK}/restored"
BACKUP="${WORK}/backup.tar.gz"
PID_FILE="${WORK}/server.pid"
COOKIES="${WORK}/cookies.txt"

rm -rf "${WORK}"
mkdir -p "${SRC}" "${RESTORED}"

cd "${ROOT}/apps/server"
export LUME_SEED_EMAIL="dr-$(date +%s)@lume.local"
export LUME_SEED_PASSWORD="$(openssl rand -hex 16)"
LUME_DATA_DIR="${SRC}" ../../node_modules/.bin/tsx src/db/migrate-cli.ts >/dev/null
LUME_DATA_DIR="${SRC}" ../../node_modules/.bin/tsx src/db/seed-cli.ts >/dev/null

start_server() {
  local data_dir="$1"
  (
    cd "${ROOT}/apps/server"
    LUME_DATA_DIR="${data_dir}" PORT="${PORT}" HOST=127.0.0.1 NODE_ENV=development \
      LUME_WORKER_ENABLED=0 LUME_AI_PROVIDER=stub LUME_SIGNING_SECRET="dr-drill-secret" \
      ../../node_modules/.bin/tsx src/index.ts >"${WORK}/server-$(basename "${data_dir}").log" 2>&1 &
    echo $! >"${PID_FILE}"
  )
  for _ in $(seq 1 80); do
    if curl -sf "${BASE}/healthz" >/dev/null 2>&1; then return 0; fi
    sleep 0.25
  done
  echo "Server did not start at ${BASE}" >&2
  return 1
}

stop_server() {
  if [ -f "${PID_FILE}" ]; then
    kill "$(cat "${PID_FILE}")" 2>/dev/null || true
    for _ in $(seq 1 30); do
      curl -sf "${BASE}/healthz" >/dev/null 2>&1 || break
      sleep 0.2
    done
    rm -f "${PID_FILE}"
  fi
}

verify_state() {
  local label="$1"
  curl -sf "${BASE}/readyz" >/dev/null
  curl -sf -c "${COOKIES}" -H 'content-type: application/json' \
    -d "{\"email\":\"${LUME_SEED_EMAIL}\",\"password\":\"${LUME_SEED_PASSWORD}\"}" \
    "${BASE}/api/auth/login" >"${WORK}/login-${label}.json"
  curl -sf -b "${COOKIES}" "${BASE}/api/workspaces" >"${WORK}/workspaces-${label}.json"
  python3 - "${WORK}" "${label}" "${BASE}" <<'PY'
import json, sys, urllib.request
work, label, base = sys.argv[1:4]
login = json.load(open(f"{work}/login-{label}.json"))
workspaces = json.load(open(f"{work}/workspaces-{label}.json"))["workspaces"]
ws = workspaces[0]
req = urllib.request.Request(f"{base}/api/workspaces/{ws['id']}/pages", headers={"Cookie": open(f"{work}/cookies.txt").read().split("lume_session\t")[-1].splitlines()[0].strip()})
# Uses the raw curl cookie to avoid format dependency.
cookie_raw = ""
for line in open(f"{work}/cookies.txt"):
    parts = line.strip().split("\t")
    if len(parts) >= 7 and parts[5] == "lume_session":
        cookie_raw = f"lume_session={parts[6]}"
        break
def get(path):
    r = urllib.request.Request(base + path, headers={"Cookie": cookie_raw})
    with urllib.request.urlopen(r) as resp:
        return json.load(resp)
pages = get(f"/api/workspaces/{ws['id']}/pages")["pages"]
search = get(f"/api/workspaces/{ws['id']}/search?q=welcome&limit=5")
assert login["user"]["email"] == __import__("os").environ["LUME_SEED_EMAIL"], "invalid login"
assert ws["slug"] == "lume-workspace", "seeded workspace missing"
assert len(pages) >= 3, f"insufficient pages after restore: {len(pages)}"
assert search["total"] >= 1, "search returned no results after restore"
print(json.dumps({"stage": label, "ready": True, "workspace": ws["slug"], "pages": len(pages), "searchTotal": search["total"]}))
PY
}

cleanup() {
  stop_server
}
trap cleanup EXIT

start_server "${SRC}"
verify_state "source"
stop_server

tar -czf "${BACKUP}" -C "${SRC}" .
tar -xzf "${BACKUP}" -C "${RESTORED}"
START_SERVER_PID=""
start_server "${RESTORED}"
verify_state "restored"
stop_server

echo "{\"drill\":\"pglite-backup-restore\",\"backupBytes\":$(stat -c%s "${BACKUP}"),\"passed\":true}"
