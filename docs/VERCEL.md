# Deploy na Vercel (web/PWA + API + PostgreSQL)

O projeto `lume-workspace` na Vercel hospeda o **web/PWA** e a **API HTTP** (Fastify empacotado como Function) com **PostgreSQL persistente do Neon** conectado pelo Marketplace da Vercel.

## Produção

- URL: **https://lume-workspace.vercel.app**
- Healthcheck: `GET /readyz` responde `{"status":"ready","database":"postgres"}`.
- Banco: PostgreSQL do Neon provisionado pela integração `neon` na Vercel; a variável `DATABASE_URL` (pooled) é injetada automaticamente nos ambientes Production, Preview e Development.
- Migrações aplicadas em produção: `0001_init.sql`, `0002_yjs.sql`, `0003_standalone_mail.sql`.

## Como funciona

1. `vercel.json` define:
   - `buildCommand`: build do `@lume/web` e geração do bundle `api/proxy.js` via `node scripts/build-vercel-api.mjs` (esbuild).
   - `outputDirectory`: `apps/web/dist`.
   - `functions`: `api/proxy.js` com `maxDuration: 60` e `memory: 1024`.
   - `rewrites`: `/api/*`, `/v1/*`, `/mcp`, `/scim/*`, `/healthz` e `/readyz` vão para `/api/proxy`; rotas SPA (`/p/*`, `/f/*`, `/app/*`) vão para `/index.html`.
2. `serverless/proxy.ts` monta o Fastify (`buildApp`) usando `DATABASE_URL` do Neon e executa `app.routing(req, res)` por requisição.
3. Estado persistente (usuários, sessões, workspaces, páginas, bancos de dados, comentários, mail, auditoria) fica no PostgreSQL do Neon. O segredo `LUME_SIGNING_SECRET` fica nas Environment Variables da Vercel e criptografa segredos de IA/credenciais.
4. IA é opcional: `LUME_AI_PROVIDER=none` por padrão; o usuário configura a própria API em Configurações -> IA (opcional) no workspace.

## Variáveis de ambiente

Injetadas pela integração Neon:

- `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `PG*`, `POSTGRES_*`, `NEON_*`

Configuradas no projeto (Production, Preview e Development):

- `LUME_SIGNING_SECRET` (AES-256-GCM para chaves de IA e integrações)
- `LUME_PUBLIC_URL=https://lume-workspace.vercel.app`
- `LUME_WEB_ORIGIN=https://lume-workspace.vercel.app`
- `LUME_DATA_DIR=/tmp/lume`
- `LUME_AI_PROVIDER=none`

## Limites da Vercel Functions

- **WebSocket/Yjs em tempo real:** Functions HTTP não mantêm conexão WebSocket de longa duração. A edição HTTP/offline e a persistência Yjs em PostgreSQL funcionam; para presença/colaboração WS em tempo real use um host com processo persistente (Docker Compose, Railway, Fly.io, Render) e aponte `VITE_API_WS_ORIGIN`.
- **Workers in-process/outbox:** jobs de longa duração não rodam continuamente em serverless; use host persistente quando precisar de processamento em background.
- **Uploads:** `/tmp` é efêmero no serverless. Para anexos persistentes configure storage S3/MinIO (`LUME_STORAGE_DRIVER=s3`).

## Deploy e verificação

```bash
pnpm dlx vercel@latest --prod --yes
curl -sS https://lume-workspace.vercel.app/readyz
```

- Aplicar migrações no Neon (uma vez por mudança de schema):

```bash
set -a && . ./.env.local && set +a
DATABASE_URL="$DATABASE_URL_UNPOOLED" pnpm --filter @lume/server exec tsx src/db/migrate-cli.ts
```

`.env.local` é obtido com `pnpm dlx vercel@latest env pull` e está no `.gitignore`.
