# Deploy on Vercel (web/PWA + API + PostgreSQL)

The `lume-workspace` project on Vercel hosts the **web/PWA** and the **HTTP API** (Fastify bundled as a Function) with **persistent Neon PostgreSQL** connected through the Vercel Marketplace. Lume is a web-only product; no desktop or mobile app build is deployed.

## Production

- URL: **https://lume-workspace.vercel.app**
- Healthcheck: `GET /readyz` returns `{"status":"ready","database":"postgres"}`.
- Database: Neon PostgreSQL provisioned by the `neon` integration on Vercel; the `DATABASE_URL` (pooled) variable is injected automatically into Production, Preview and Development environments.
- Migrations applied in production: `0001_init.sql`, `0002_yjs.sql`, `0003_standalone_mail.sql`, `0004_yjs_revision.sql`, `0005_public_edit_default.sql`.

## How it works

1. `vercel.json` defines:
   - `buildCommand`: build of `@lume/web` and generation of the `api/proxy.js` bundle via `node scripts/build-vercel-api.mjs` (esbuild).
   - `outputDirectory`: `apps/web/dist`.
   - `functions`: `api/proxy.js` with `maxDuration: 60` and `memory: 1024`.
   - `rewrites`: `/api/*`, `/v1/*`, `/mcp`, `/scim/*`, `/healthz` and `/readyz` go to `/api/proxy`; SPA routes (`/p/*`, `/f/*`, `/app/*`) go to `/index.html`.
2. `serverless/proxy.ts` mounts Fastify (`buildApp`) using Neon's `DATABASE_URL` and runs `app.routing(req, res)` per request.
3. Persistent state (users, sessions, workspaces, pages, databases, comments, mail, audit) lives in Neon PostgreSQL. The `LUME_SIGNING_SECRET` secret lives in Vercel Environment Variables and encrypts AI secrets/credentials.
4. Public page links default to the `edit` level so shared links open the live Yjs collaborative editor; view-only links remain read-only when explicitly selected.
5. AI is optional: `LUME_AI_PROVIDER=none` by default; the user configures their own API in Settings -> AI (optional) in the workspace.
6. AI provider calls support OpenAI-compatible base URL normalization: a base URL without `/chat/completions` has that path appended, while full `/chat/completions` URLs are used as-is. For OpenCode endpoints on `opencode.ai`, requests send an `x-opencode-session` header and, when the configured `/inference/openai` gateway fails, the API retries against the Go subscriber endpoint `/inference/go/openai` before reporting the provider error.

## Environment variables

Injected by the Neon integration:

- `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `PG*`, `POSTGRES_*`, `NEON_*`

Configured in the project (Production, Preview and Development):

- `LUME_SIGNING_SECRET` (AES-256-GCM for AI keys and integrations)
- `LUME_PUBLIC_URL=https://lume-workspace.vercel.app`
- `LUME_WEB_ORIGIN=https://lume-workspace.vercel.app`
- `LUME_DATA_DIR=/tmp/lume`
- `LUME_AI_PROVIDER=none`

### Invitation email delivery

By default (`LUME_MAIL_PROVIDER=sandbox`), invitations are created and the UI shows a copyable link without sending email. To deliver invitation emails, configure one provider in Vercel Production and redeploy:

- **Resend (recommended on Vercel):** `LUME_MAIL_PROVIDER=resend`, `LUME_RESEND_API_KEY=re_...`, `LUME_MAIL_FROM="Lume Workspace <noreply@your-verified-domain.com>"`. Verify the sender domain in the Resend dashboard before sending to external recipients.
- **SMTP:** `LUME_MAIL_PROVIDER=smtp`, `LUME_SMTP_HOST`, `LUME_SMTP_PORT` (default 587), `LUME_SMTP_SECURE` (0 or 1), `LUME_SMTP_USER`, `LUME_SMTP_PASS`, `LUME_MAIL_FROM`.

Invitations still get created if delivery fails; the API returns `email.sent=false` with the provider error and the UI shows the link for manual sharing.

## Vercel Functions limits

- **Real-time Yjs collaboration:** HTTP Functions do not keep long-lived WebSocket connections. Lume therefore uses an HTTP Yjs polling fallback (`/api/public/pages/:slug/yjs` and `/yjs/update`) on serverless, keeping public-link multiplayer and workspace editing in sync through PostgreSQL. On a host with a persistent process (Docker Compose, Railway, Fly.io, Render) the WebSocket transport adds lower latency and live presence cursors.
- **In-process workers/outbox:** long-running jobs do not run continuously in serverless; use a persistent host when you need background processing.
- **Uploads:** `/tmp` is ephemeral in serverless. For persistent attachments configure S3/MinIO storage (`LUME_STORAGE_DRIVER=s3`).

## Deploy and verification

```bash
pnpm dlx vercel@latest --prod --yes
curl -sS https://lume-workspace.vercel.app/readyz
```

- Apply migrations on Neon (once per schema change):

```bash
set -a && . ./.env.local && set +a
DATABASE_URL="$DATABASE_URL_UNPOOLED" pnpm --filter @lume/server exec tsx src/db/migrate-cli.ts
```

`.env.local` is obtained with `pnpm dlx vercel@latest env pull` and is in `.gitignore`.
