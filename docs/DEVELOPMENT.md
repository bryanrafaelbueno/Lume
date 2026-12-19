# Lume - development guide

## Technical overview

pnpm monorepo + strict TypeScript. The product is **web only** (browser/PWA); desktop, mobile and Clipper targets are out of product scope.

```
apps/
├── server/      Fastify 5 + PostgreSQL/PGlite, auth/CSRF/RLS, Yjs CRDT, Lume Mail, optional AI, admin, /v1 API, MCP
├── web/         React 19 + Vite 6 + Lume Design System (PWA, i18n pt-BR/en-US/es-ES)
├── desktop/     out of product scope (legacy Electron folder)
├── mobile/      out of product scope (legacy Capacitor config)
└── clipper/     out of product scope (legacy Chrome MV3 extension)
packages/
├── core/        pure domain: permissions, blocks, formula, databases, search, import/export
├── sdk/         TypeScript SDK
└── cli/         `lume` CLI
api/             OpenAPI 3.1 + Vercel proxy
infra/           reversible SQL migrations (0001 init, 0002 Yjs, 0003 Mail, 0004 Yjs revision, 0005 public edit, 0006 storage, 0007 Google OAuth, 0008 live mail only, 0009 profile icon, 0010 finalize integrations, 0011 remove unconfigured integrations, 0012 remove custom view)
scripts/         OpenAPI, contrast, SVG icon, text, DR/PITR, screenshot checks
tests/e2e/       Playwright + axe + visual baseline
vercel.json      web/PWA deploy + API proxy
docker-compose.yml
```

## Commands

```bash
pnpm lint            # Biome
pnpm check:icons     # forbids character/emoji icons; everything uses our own SVG
pnpm check:text      # forbids em-dash/en-dash in project text
pnpm typecheck       # strict TypeScript across the whole monorepo
pnpm test            # 130 Vitest tests (core + integration/API/security/Yjs/mail)
pnpm test:e2e        # 55 Playwright + axe + visual tests
pnpm build           # web/PWA + server + SDK + CLI (+ legacy client builds)
pnpm exec tsx scripts/validate-openapi.ts
pnpm exec tsx scripts/check-contrast.ts
pnpm exec tsx scripts/bench.ts
```

## Environment variables

| Variable                                                                                  | Description                                                                                                              |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                                            | PostgreSQL; if omitted uses PGlite in `.data/pglite`                                                                     |
| `PORT` / `HOST`                                                                           | API port and bind                                                                                                        |
| `LUME_SIGNING_SECRET`                                                                     | secret for encryption of secrets, webhooks and signed URLs                                                               |
| `LUME_PUBLIC_URL` / `LUME_WEB_ORIGIN`                                                     | public URLs for links, CORS and WebSocket origin                                                                         |
| `LUME_AI_PROVIDER`                                                                        | `none` (default), `openai`, `anthropic` or `ollama`                                                                      |
| `LUME_AI_API_KEY` / `LUME_AI_BASE_URL` / `LUME_AI_MODEL`                                  | AI provider credentials (also configurable per workspace in the UI)                                                      |
| `LUME_TRANSCRIPTION_PROVIDER`                                                             | audio transcription: `none` (default) or `openai` (OpenAI-compatible `/audio/transcriptions`; independent from text AI)  |
| `LUME_TRANSCRIPTION_API_KEY` / `LUME_TRANSCRIPTION_BASE_URL` / `LUME_TRANSCRIPTION_MODEL` | transcription provider credentials and model (default `whisper-1`; also configurable per workspace in Settings -> AI)    |
| `LUME_STORAGE_DRIVER`                                                                     | `local` (default), `s3` (MinIO/S3) or `db` (PostgreSQL `storage_objects`; default on Vercel)                             |
| `LUME_SEED_EMAIL` / `LUME_SEED_PASSWORD`                                                  | optional: controls local seed credentials; if omitted generates a random password and prints it in the terminal          |
| `LUME_MAIL_PROVIDER` / `LUME_MAIL_FROM`                                                   | transactional email: `none` (default, no delivery), `resend` or `smtp`                                                   |
| `LUME_RESEND_API_KEY` / `LUME_RESEND_BASE_URL`                                            | Resend HTTP API key and optional base URL (default `https://api.resend.com`)                                             |
| `LUME_SMTP_HOST` / `LUME_SMTP_PORT` / `LUME_SMTP_SECURE`                                  | SMTP server, port (default 587) and TLS mode when `LUME_MAIL_PROVIDER=smtp`                                              |
| `LUME_SMTP_USER` / `LUME_SMTP_PASS`                                                       | SMTP credentials when required by the server                                                                             |
| `LUME_GOOGLE_CLIENT_ID` / `LUME_GOOGLE_CLIENT_SECRET`                                     | Google OAuth web client for Gmail, Google Calendar and Drive; redirect URI `<LUME_WEB_ORIGIN>/api/oauth/google/callback` |

AI is optional: with no provider configured the endpoints return `503 ai_not_configured`. The provider cost is the user's responsibility; Lume does not intermediate payment. Audio transcription for meeting notes has its own configuration (`LUME_TRANSCRIPTION_*` or Settings -> AI -> Audio transcription) and returns `503 transcription_not_configured` when absent, independent from text AI. See [AI.md](AI.md) for the full AI architecture, request flows, providers, context rules, security and extension guide, and [AI_PROMPTS.md](AI_PROMPTS.md) for the prompt hierarchy and maintenance workflow.

## Verification and release

- Evidence in `evidence/onda-5/v1.0.0-candidate` and `evidence/onda-5/e2e`.
- Current release: `v1.0.0` (`156/156 VFY-TC`, Gates 1-7 approved within the ADR-0007 scope).
- `docs/RELEASE_SCOPE.md`, `docs/CONFORMANCE_REPORT.md`, `docs/traceability.md`, `PLAN.md`, `HANDOFF.md`.
- Security: PostgreSQL RLS, SAST Semgrep 0 errors, local DAST ZAP 0 high/critical, `pnpm audit` 0 vulnerabilities, CSP, `check:icons` and `check:text` in CI.

## Deploy

- Web/PWA + HTTP API: Vercel at `https://lume-workspace.vercel.app` using Fastify bundled in `api/proxy.js` and persistent Neon PostgreSQL via `DATABASE_URL` (see `docs/VERCEL.md`).
- WebSocket/Yjs, in-process workers and persistent uploads: use a host with a persistent process (Docker Compose or Railway/Fly.io/Render) pointing the client to `VITE_API_WS_ORIGIN`.
- Docker: `docker compose up --build` (web `:8080`, API `:8787`, PostgreSQL, Redis, MinIO).
