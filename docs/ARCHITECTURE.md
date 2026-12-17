# Arquitetura as built - Lume Workspace

## Visão geral

Monólito modular em TypeScript estrito, com domínio puro isolado e adaptadores de infraestrutura.

```
apps/web (React/Vite/PWA) ──HTTP/WS──► apps/server (Fastify)
apps/desktop (Electron) ──────────────►  ├─ modules/ (auth, workspaces, pages, collab, databases, search,
apps/mobile (PWA/Capacitor)              │            files, automations, productivity, ai, admin, developer,
apps/clipper (MV3) ───────────────────►  │            publicApi /v1, integrations)
packages/sdk + packages/cli ──────────►  ├─ services/ (pageService, databaseService, aiService, automationRunner, jobs, pdf)
                                         ├─ lib/ (auth, access, events, errors, storage, idempotency, secrets, realtime, saml)
                                         └─ db/ (PgClient: PostgreSQL real via pg ou PGlite WASM)
packages/core (domínio puro sem IO): permissions, blocks, formula engine, databases/filtros/rollups/views, search, import/export, automations, plans (open source)
PostgreSQL 16+ (RLS por workspace) · storage local/S3 SigV4 · jobs/outbox em tabelas · WebSocket hub em memória
```

## Mapeamento para serviços do blueprint (`ARC-SVC-*`)

| Serviço blueprint             | Implementação as built                                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Identity & Auth / Session     | `modules/auth.ts`, `lib/auth.ts` (scrypt, sessões, CSRF, TOTP, reset, rate limit), `lib/saml.ts`                      |
| Workspace & Membership        | `modules/workspaces.ts`, `lib/access.ts`                                                                              |
| Permissions / PDP             | `packages/core/src/permissions.ts`, `lib/access.ts`, tabela `acl`, RLS                                                |
| Page & Block Content          | `modules/pages.ts`, `services/pageService.ts`, tabelas `pages/blocks/page_versions/page_links/collab_ops`             |
| Database & Formula            | `modules/databases.ts`, `services/databaseService.ts`, `packages/core/src/database.ts`, `formula/*`                   |
| Collaboration & Realtime      | `modules/collab.ts`, `lib/realtime.ts` (WS), `/blocks/batch` idempotente, `collab_ops`                                |
| Search                        | `modules/search.ts`, `packages/core/src/search.ts`, tabela `search_index` + job de reindexação                        |
| Files & Media                 | `modules/files.ts`, `lib/storage.ts` (LocalDisk/S3 SigV4), URLs HMAC, quarentena determinística                       |
| Notifications / Activity      | `lib/events.ts`, `notifications`, `audit_logs`, `outbox_events`                                                       |
| Automation / Workers          | `modules/automations.ts`, `services/automationRunner.ts`, `developer.ts` (vm sandbox), `services/jobs.ts`             |
| AI Gateway / Agents / MCP     | `modules/ai.ts`, `services/aiService.ts`, `developer.ts` (`/mcp`), conectores sandbox                                 |
| Developer Platform / API      | `modules/publicApi.ts` (`/v1`, OAuth 2.1), `modules/developer.ts`, `api/openapi.yaml`, `packages/sdk`, `packages/cli` |
| Enterprise Admin / Compliance | `modules/admin.ts` (audit hash chain, analytics, SSO/SAML, SCIM 2.0, domínios, legal hold, retenção, sessões)         |
| Integrations                  | `modules/integrations.ts` (catálogo, conexões, ações sandbox/live Slack-GitHub, inbound)                              |
| Web Client / Lume DS          | `apps/web` (React 19, Vite, tokens Lume em `styles.css`, PWA)                                                         |
| Desktop / Mobile / Clipper    | `apps/desktop` (Electron), `apps/mobile` (PWA+Capacitor), `apps/clipper` (MV3)                                        |

## Decisões principais (ADRs)

- `docs/adr/0001-open-source-no-billing.md`: edição única gratuita MIT; remove billing/planos pagos/créditos pagos.
- `docs/adr/0002-database-pglite-postgres.md`: porta `DbClient` com PostgreSQL real (`pg`) e PGlite (Postgres 17 WASM) para dev/testes sem Docker; DDL e RLS compartilhados.
- `docs/adr/0003-collaboration-lww-oplog.md`: serialização por linha de página + log idempotente de operações (`collab_ops`) + broadcast WS; LWW por bloco, reconciliação por estado canônico.
- `docs/adr/0004-formula-engine.md`: parser recursivo descendente e avaliador próprios; extensões propostas sempre disponíveis na edição open source; sem `random()`.
- `docs/adr/0005-jobs-outbox.md`: jobs, outbox, webhook deliveries e lembretes em tabelas Postgres processados por tick in-process; interface pronta para worker dedicado/Redpanda.

## Segurança

- `workspace_id` em todas as tabelas e consultas; RLS habilitada nas tabelas com `workspace_id` (61 políticas); testes de isolamento cross-tenant.
- Sessões por cookie HttpOnly/SameSite=Lax + CSRF em mutações; tokens com hash SHA-256, capabilities e vínculo de workspace validado no preHandler.
- Uploads: sanitização de nome, limite por plano, SHA-256/dedup, URL assinada HMAC, quarentena determinística; download força attachment para tipos não inlines.
- Webhooks: HMAC `sha256=hex(HMAC_SHA256(secret, timestamp.rawBody))`, tolerância 300 s, secrets criptografados AES-256-GCM, proteção SSRF, retry/backoff/DLQ.
- Auditoria: cadeia tamper-evident SHA-256 verificável por endpoint.
- IA: retrieval filtrado por ACL, redação de PII configurável, consentimento em gravações, delimitadores e instruções contra prompt injection, agentes com grants próprios.
- Workers/custom blocks: timeout 500 ms, bloqueio de identificadores perigosos, iframe sandbox sem same-origin.

## Observabilidade

Logs estruturados Fastify com redaction de authorization/cookie/CSRF e `request_id`; `/metrics` Prometheus (requisições, erros, histograma de duração); `/healthz`, `/readyz`.
