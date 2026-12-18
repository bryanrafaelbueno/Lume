#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="${LUME_E2E_DATA_DIR:-/tmp/lume-e2e-data}"
rm -rf "$DATA_DIR"
mkdir -p "$DATA_DIR"
export LUME_DATA_DIR="$DATA_DIR"
export PORT="${LUME_E2E_PORT:-8799}"
export HOST=127.0.0.1
export NODE_ENV=development
export LUME_WORKER_ENABLED=0
export LUME_PUBLIC_URL="http://127.0.0.1:${PORT}"
export LUME_WEB_ORIGIN="http://127.0.0.1:${PORT}"
export LUME_AI_PROVIDER=none
export LUME_SEED_EMAIL="${LUME_SEED_EMAIL:-e2e@lume.local}"
export LUME_SEED_PASSWORD="${LUME_SEED_PASSWORD:-$(openssl rand -hex 16)}"
export LUME_SIGNING_SECRET="e2e-signing-secret-fixed"
export LUME_ALLOW_PRIVATE_WEBHOOKS=1
# Local mock OAuth provider endpoints used by the E2E Connections flow (no personal access tokens).
export LUME_E2E_OAUTH_PORT="${LUME_E2E_OAUTH_PORT:-8798}"
export LUME_GITHUB_CLIENT_ID="e2e-github-client"
export LUME_GITHUB_CLIENT_SECRET="e2e-github-secret"
export LUME_GITHUB_OAUTH_AUTH_URL="http://127.0.0.1:${LUME_E2E_OAUTH_PORT}/github/authorize"
export LUME_GITHUB_OAUTH_TOKEN_URL="http://127.0.0.1:${LUME_E2E_OAUTH_PORT}/github/token"
export LUME_GITHUB_API_URL="http://127.0.0.1:${LUME_E2E_OAUTH_PORT}/github/api"
export LUME_FIGMA_CLIENT_ID="e2e-figma-client"
export LUME_FIGMA_CLIENT_SECRET="e2e-figma-secret"
export LUME_FIGMA_OAUTH_AUTH_URL="http://127.0.0.1:${LUME_E2E_OAUTH_PORT}/figma/authorize"
export LUME_FIGMA_OAUTH_TOKEN_URL="http://127.0.0.1:${LUME_E2E_OAUTH_PORT}/figma/token"
export LUME_FIGMA_OAUTH_REFRESH_URL="http://127.0.0.1:${LUME_E2E_OAUTH_PORT}/figma/refresh"
export LUME_FIGMA_API_URL="http://127.0.0.1:${LUME_E2E_OAUTH_PORT}/figma/api"
export LUME_ZENDESK_CLIENT_ID="e2e-zendesk-client"
export LUME_ZENDESK_CLIENT_SECRET="e2e-zendesk-secret"
export LUME_LOGIN_RATE_LIMIT=1000
export LUME_REGISTER_RATE_LIMIT=1000
cd "$ROOT/apps/server"
../../node_modules/.bin/tsx src/db/migrate-cli.ts >/dev/null
../../node_modules/.bin/tsx src/db/seed-cli.ts >/dev/null
exec ../../node_modules/.bin/tsx src/index.ts
