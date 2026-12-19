# Architecture as built - Lume Workspace

## Overview

Modular monolith in strict TypeScript, with an isolated pure domain and infrastructure adapters. Lume is a **web-only** product (browser/PWA); desktop, mobile and Clipper targets are out of product scope.

```
apps/web (React/Vite/PWA) --HTTP/WS--> apps/server (Fastify)
packages/sdk + packages/cli ---------->  |-- modules/ (auth, workspaces, pages, collab, databases, search,
                                         |             files, automations, productivity, ai, admin, developer,
                                         |             publicApi /v1, integrations, mail)
                                         |-- services/ (pageService, databaseService, aiService, automationRunner, jobs, pdf, mail)
                                         |-- lib/ (auth, access, events, errors, storage, idempotency, secrets, realtime, saml)
                                         +-- db/ (PgClient: real PostgreSQL via pg or PGlite WASM)
packages/core (pure domain without IO): permissions, blocks, formula engine, databases/filters/rollups/views, search, import/export, automations, plans (open source)
PostgreSQL 16+ (RLS per workspace) · local/S3 SigV4 storage · jobs/outbox in tables · in-memory WebSocket hub
```

Out of product scope (web-only product): `apps/desktop` (Electron), `apps/mobile` (Capacitor) and `apps/clipper` (MV3). These folders, if present in the repository, are legacy and are not part of the product or release verification.

## Mapping to blueprint services (`ARC-SVC-*`)

| Blueprint service             | Implementation as built                                                                                               |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Identity & Auth / Session     | `modules/auth.ts`, `lib/auth.ts` (scrypt, sessions, CSRF, TOTP, reset, rate limit), `lib/saml.ts`                     |
| Workspace & Membership        | `modules/workspaces.ts`, `lib/access.ts`                                                                              |
| Permissions / PDP             | `packages/core/src/permissions.ts`, `lib/access.ts`, `acl` table, RLS                                                 |
| Page & Block Content          | `modules/pages.ts`, `services/pageService.ts`, tables `pages/blocks/page_versions/page_links/collab_ops`              |
| Database & Formula            | `modules/databases.ts`, `services/databaseService.ts`, `packages/core/src/database.ts`, `formula/*`                   |
| Collaboration & Realtime      | `modules/collab.ts`, `lib/realtime.ts` (WS), idempotent `/blocks/batch`, `collab_ops`, `yjs_documents`                |
| Search                        | `modules/search.ts`, `packages/core/src/search.ts`, `search_index` table + reindexing job                             |
| Files & Media                 | `modules/files.ts`, `lib/storage.ts` (LocalDisk/S3 SigV4), HMAC URLs, deterministic quarantine                        |
| Notifications / Activity      | `lib/events.ts`, `notifications`, `audit_logs`, `outbox_events`                                                       |
| Automation / Workers          | `modules/automations.ts`, `services/automationRunner.ts`, `developer.ts` (isolated VM), `services/jobs.ts`            |
| AI Gateway / Agents / MCP     | `modules/ai.ts`, `services/aiService.ts`, `developer.ts` (`/mcp`), server-configured connectors                       |
| Lume Mail                     | `modules/mail.ts`, migration `0003_standalone_mail.sql`, UI `/app/mail` (ADR-0008)                                    |
| Developer Platform / API      | `modules/publicApi.ts` (`/v1`, OAuth 2.1), `modules/developer.ts`, `api/openapi.yaml`, `packages/sdk`, `packages/cli` |
| Enterprise Admin / Compliance | `modules/admin.ts` (audit hash chain, analytics, SSO/SAML, SCIM 2.0, domains, legal hold, retention, sessions)        |
| Webhooks & automation         | `modules/developer.ts` webhooks; public API for external automation platforms                                         |
| Web Client / Lume DS          | `apps/web` (React 19, Vite, Lume tokens in `styles.css`, PWA)                                                         |
| Desktop / Mobile / Clipper    | Out of product scope - web-only product; legacy folders `apps/desktop`, `apps/mobile`, `apps/clipper` are not targets |

## Main decisions (ADRs)

- `docs/adr/0001-open-source-edition.md`: single free edition under the MIT license.
- `docs/adr/0002-database-pglite-postgres.md`: `DbClient` port with real PostgreSQL (`pg`) and PGlite (Postgres 17 WASM) for dev/tests without Docker; shared DDL and RLS.
- `docs/adr/0003-collaboration-lww-oplog.md`: per-page row serialization + idempotent operation log (`collab_ops`) + WS broadcast; per-block LWW, reconciliation via canonical state.
- `docs/adr/0004-formula-engine.md`: own recursive descent parser and evaluator; proposed extensions always available in the open source edition; no `random()`.
- `docs/adr/0005-jobs-outbox.md`: jobs, outbox, webhook deliveries and reminders in Postgres tables processed by an in-process tick; interface ready for a dedicated worker/Redpanda.
- `docs/adr/0006-yjs-crdt.md`: Yjs CRDT collaboration for blocks/editor with WS sync and PostgreSQL persistence.
- `docs/adr/0007-release-scope-v1.md`: release verification scope and accepted limits for `v1.0.0`.
- `docs/adr/0008-lume-mail-standalone.md`: standalone Lume Mail client inside the web workspace.

## Security

- `workspace_id` in every table and query; RLS enabled on tables with `workspace_id` (61 policies); cross-tenant isolation tests.
- Sessions via HttpOnly/SameSite=Lax cookie + CSRF on mutations; SHA-256 hashed tokens, capabilities and workspace binding validated in preHandler.
- Uploads: filename sanitization, per-plan limit, SHA-256/dedup, HMAC signed URL, deterministic quarantine; download forces attachment for non-inline types.
- Webhooks: HMAC `sha256=hex(HMAC_SHA256(secret, timestamp.rawBody))`, 300 s tolerance, AES-256-GCM encrypted secrets, SSRF protection, retry/backoff/DLQ.
- Audit: tamper-evident SHA-256 chain verifiable via endpoint.
- AI: ACL-filtered retrieval, configurable PII redaction, consent on recordings, delimiters and instructions against prompt injection, agents with their own grants. Detailed architecture, flows, providers, security and extension guide: [AI.md](AI.md); prompt reference and maintenance: [AI_PROMPTS.md](AI_PROMPTS.md).
- Workers/custom blocks: 500 ms timeout, dangerous identifier blocking, isolated iframe without same-origin.

## Observability

Structured Fastify logs with authorization/cookie/CSRF redaction and `request_id`; `/metrics` Prometheus (requests, errors, duration histogram); `/healthz`, `/readyz`.
