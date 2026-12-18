# Operational runbook - Lume Workspace

## 1. Run locally without Docker (PGlite)

```bash
pnpm install --allow-build=esbuild
LUME_DATA_DIR=./.data pnpm db:migrate
LUME_DATA_DIR=./.data pnpm db:seed
LUME_DATA_DIR=./.data pnpm dev          # API :8787
pnpm dev:web                            # Web :5173
```
`pnpm db:seed` prints the generated local user credentials in the terminal; set `LUME_SEED_EMAIL`/`LUME_SEED_PASSWORD` to control them. The database lives in `.data/pglite`; uploads in `.data/uploads`.

## 2. Run with Docker Compose (PostgreSQL 16 + MinIO + Redis)

```bash
cp .env.example .env
# Required in production: generate a strong secret
export LUME_SIGNING_SECRET=$(openssl rand -hex 32)
docker compose up --build -d
docker compose logs -f api
curl -fsS curl -fsS http://localhost:8787/healthz
```

- Web: `http://localhost:8080` (Nginx proxies `/api`, `/v1`, `/ws`, `/mcp`, `/scim`, `/openapi.yaml` to `api:8787`).
- API: `http://localhost:8787` (automatic migration on container start).
- Optional profiles: `docker compose --profile search up -d opensearch`, `--profile events up -d redpanda`.
- For S3/MinIO storage: `LUME_STORAGE_DRIVER=s3`, `LUME_S3_ENDPOINT=http://minio:9000`, `LUME_S3_BUCKET=lume`, keys in `.env` (dev MinIO: `lume`/`lumeminio123` - change in production).

## 3. Production

- Set `NODE_ENV=production`, `DATABASE_URL=postgres://...`, `LUME_SIGNING_SECRET` (32+ random bytes), `LUME_PUBLIC_URL`, `LUME_WEB_ORIGIN`.
- Never commit `.env`; secrets only in environment variables/secret manager.
- TLS should be terminated at the reverse proxy (HSTS/CSP are emitted by the API in production; configure CSP in Nginx if serving the web app separately).
- AI is optional: default `LUME_AI_PROVIDER=none` (disabled; the platform works normally). To enable globally use `openai|anthropic|ollama` with `LUME_AI_API_KEY`/`LUME_AI_BASE_URL`/`LUME_AI_MODEL`, or configure per workspace in Settings -> AI (optional) (key encrypted at rest). `stub` exists only as an explicit test double. Audio transcription for meeting audio is configured independently in Settings -> AI -> Audio transcription or via `LUME_TRANSCRIPTION_PROVIDER=openai` with `LUME_TRANSCRIPTION_API_KEY`/`LUME_TRANSCRIPTION_BASE_URL`/`LUME_TRANSCRIPTION_MODEL`.
- Backups: daily `pg_dump` + uploads bucket snapshot; monthly restore test.
- Scaling: stateless API replicas (WebSocket requires sticky sessions or a gateway with affinity); the jobs worker can be separated by calling `runJobTick` periodically.

## 4. Backup and restore (procedure)

```bash
# Backup
pg_dump "$DATABASE_URL" -Fc -f backup-$(date +%F).dump
aws s3 sync s3://$LUME_S3_BUCKET ./backup-uploads/   # or copy LUME_UPLOADS_DIR
# Restore into an empty database
createdb lume_restore
pg_restore -d postgres://user:pass@host/lume_restore backup-YYYY-MM-DD.dump
DATABASE_URL=postgres://user:pass@host/lume_restore pnpm db:migrate
pnpm --filter @lume/server exec tsx src/db/migrate-cli.ts   # confirms schema_migrations
```
Post-restore integrity check: `GET /api/workspaces/:wid/audit/verify` must return `valid: true`; open sample pages/databases; check record counts and blobs referenced in `files`.

## 5. Migration rollback

Each migration has a `.down.sql`. Use `rollbackLatestMigration` (`apps/server/src/db/migrator.ts`) in a controlled environment; in production prefer expand-contract and application rollback before reverting the schema.

## 6. Common incidents

| Symptom                                    | Diagnosis                                   | Action                                                                                                                                                              |
| ------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/readyz` fails                            | database unavailable or credentials         | check `DATABASE_URL`, Postgres logs, `docker compose ps`                                                                                                            |
| Webhooks in `dlq`                          | destination down / 4xx/5xx after 8 attempts | fix the destination and use `POST /api/workspaces/:wid/webhooks/deliveries/:id/replay`                                                                              |
| Access denied after permission change      | session/WS cache                            | user must sign in again; WS is closed with code 4003 on revocation                                                                                                  |
| Offline queue does not sync                | expired token/session or version conflict   | reauthenticate; conflicts return `results[].status=rejected` and the client reloads the canonical state                                                             |
| AI without configured API or provider down | provider not configured/unavailable         | AI endpoints return 503 `ai_not_configured` (or 502 from the provider); the platform stays stable; configure in Settings -> AI or env                               |
| Audio transcription not configured         | transcription provider missing or down      | meeting-note audio returns 503 `transcription_not_configured` (or 502 from the provider); configure Settings -> AI -> Audio transcription or `LUME_TRANSCRIPTION_*` |
| Jobs stuck                                 | worker disabled                             | ensure `LUME_WORKER_ENABLED=1` or invoke `runJobTick` in a dedicated worker                                                                                         |

## 7. Observability and audit

- `GET /healthz`, `GET /readyz`, `GET /metrics` (Prometheus text).
- JSON logs with `reqId`/`request_id`; sensitive headers redacted.
- Audit: `GET /api/workspaces/:wid/audit`, `.../audit/verify`, `.../audit/export?format=jsonl|csv`.
- Retention: `PUT /api/workspaces/:wid/admin/retention` and `POST .../retention/run`.
- Legal hold: blocks permanent deletion and automatic retention; export at `GET .../legal-holds/:id/export`.

## 8. Tests and evidence

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm exec tsx scripts/validate-openapi.ts
pnpm exec tsx scripts/check-contrast.ts
pnpm exec tsx scripts/bench.ts
```
Candidate build evidence in `evidence/onda-5/v1.0.0-candidate/`.
