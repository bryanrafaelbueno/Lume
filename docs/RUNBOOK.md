# Runbook operacional - Lume Workspace

## 1. Subir localmente sem Docker (PGlite)

```bash
pnpm install --allow-build=esbuild
LUME_DATA_DIR=./.data pnpm db:migrate
LUME_DATA_DIR=./.data pnpm db:seed
LUME_DATA_DIR=./.data pnpm dev          # API :8787
pnpm dev:web                            # Web :5173
```
O `pnpm db:seed` imprime no terminal as credenciais geradas do usuário local; defina `LUME_SEED_EMAIL`/`LUME_SEED_PASSWORD` para controlar. O banco fica em `.data/pglite`; uploads em `.data/uploads`.

## 2. Subir com Docker Compose (PostgreSQL 16 + MinIO + Redis)

```bash
cp .env.example .env
# Obrigatório em produção: gere um segredo forte
export LUME_SIGNING_SECRET=$(openssl rand -hex 32)
docker compose up --build -d
docker compose logs -f api
curl -fsS curl -fsS http://localhost:8787/healthz
```

- Web: `http://localhost:8080` (Nginx faz proxy de `/api`, `/v1`, `/ws`, `/mcp`, `/scim`, `/openapi.yaml` para `api:8787`).
- API: `http://localhost:8787` (migração automática no start do container).
- Perfis opcionais: `docker compose --profile search up -d opensearch`, `--profile events up -d redpanda`.
- Para storage S3/MinIO: `LUME_STORAGE_DRIVER=s3`, `LUME_S3_ENDPOINT=http://minio:9000`, `LUME_S3_BUCKET=lume`, chaves em `.env` (MinIO dev: `lume`/`lumeminio123` - troque em produção).

## 3. Produção

- Defina `NODE_ENV=production`, `DATABASE_URL=postgres://...`, `LUME_SIGNING_SECRET` (32+ bytes aleatórios), `LUME_PUBLIC_URL`, `LUME_WEB_ORIGIN`.
- Nunca commite `.env`; segredos apenas em variáveis de ambiente/secret manager.
- TLS deve ser terminado no proxy reverso (HSTS/CSP são emitidos pela API em produção; configure CSP no Nginx se servir o web separadamente).
- IA é opcional: padrão `LUME_AI_PROVIDER=none` (desativada; plataforma funciona normalmente). Para ativar globalmente use `openai|anthropic|ollama` com `LUME_AI_API_KEY`/`LUME_AI_BASE_URL`/`LUME_AI_MODEL`, ou configure por workspace em Configurações → IA (opcional) (chave criptografada em repouso). `stub` existe apenas como duplo de teste explícito.
- Backups: `pg_dump` diário + snapshot do bucket de uploads; teste de restore mensal.
- Escala: réplicas da API stateless (WebSocket exige sticky session ou gateway com afinidade); worker de jobs pode ser separado chamando `runJobTick` periodicamente.

## 4. Backup e restore (procedimento)

```bash
# Backup
pg_dump "$DATABASE_URL" -Fc -f backup-$(date +%F).dump
aws s3 sync s3://$LUME_S3_BUCKET ./backup-uploads/   # ou copiar LUME_UPLOADS_DIR
# Restore em banco vazio
createdb lume_restore
pg_restore -d postgres://user:pass@host/lume_restore backup-YYYY-MM-DD.dump
DATABASE_URL=postgres://user:pass@host/lume_restore pnpm db:migrate
pnpm --filter @lume/server exec tsx src/db/migrate-cli.ts   # confirma schema_migrations
```
Verificação de integridade pós-restore: `GET /api/workspaces/:wid/audit/verify` deve retornar `valid: true`; abra páginas/databases de amostra; confira contagem de registros e blobs referenciados em `files`.

## 5. Rollback de migração

Cada migração tem `.down.sql`. Use `rollbackLatestMigration` (`apps/server/src/db/migrator.ts`) em ambiente controlado; em produção prefira expand-contract e rollback de aplicação antes de reverter schema.

## 6. Incidentes comuns

| Sintoma                                 | Diagnóstico                                    | Ação                                                                                                                                    |
| --------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `/readyz` falha                         | banco indisponível ou credenciais              | verificar `DATABASE_URL`, logs do Postgres, `docker compose ps`                                                                         |
| Webhooks em `dlq`                       | destino fora do ar / 4xx/5xx após 8 tentativas | corrigir destino e usar `POST /api/workspaces/:wid/webhooks/deliveries/:id/replay`                                                      |
| Acesso negado após mudança de permissão | cache de sessão/WS                             | usuário deve refazer login; WS é encerrado com código 4003 em revogação                                                                 |
| Fila offline não sincroniza             | token/sessão expirada ou conflito de versão    | reautenticar; conflitos retornam `results[].status=rejected` e o cliente recarrega o estado canônico                                    |
| IA sem API configurada ou provedor fora | provedor não configurado/indisponível          | endpoints de IA retornam 503 `ai_not_configured` (ou 502 do provedor); plataforma segue estável; configure em Configurações → IA ou env |
| Jobs parados                            | worker desabilitado                            | garantir `LUME_WORKER_ENABLED=1` ou invocar `runJobTick` em worker dedicado                                                             |

## 7. Observabilidade e auditoria

- `GET /healthz`, `GET /readyz`, `GET /metrics` (Prometheus text).
- Logs JSON com `reqId`/`request_id`; headers sensíveis redigidos.
- Auditoria: `GET /api/workspaces/:wid/audit`, `.../audit/verify`, `.../audit/export?format=jsonl|csv`.
- Retenção: `PUT /api/workspaces/:wid/admin/retention` e `POST .../retention/run`.
- Legal hold: bloqueia exclusão permanente e retenção automática; exportação em `GET .../legal-holds/:id/export`.

## 8. Testes e evidências

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm exec tsx scripts/validate-openapi.ts
pnpm exec tsx scripts/check-contrast.ts
pnpm exec tsx scripts/bench.ts
```
Evidências da build candidata em `evidence/onda-5/v1.0.0-candidate/`.
