# Deploy on Vercel (web/PWA + API + PostgreSQL)

The `lume-workspace` project on Vercel hosts the **web/PWA** and the **HTTP API** (Fastify bundled as a Function) with **persistent Neon PostgreSQL** connected through the Vercel Marketplace. Lume is a web-only product; no desktop or mobile app build is deployed.

## Production

- URL: **https://lume-workspace.vercel.app**
- Healthcheck: `GET /readyz` returns `{"status":"ready","database":"postgres"}`.
- Database: Neon PostgreSQL provisioned by the `neon` integration on Vercel; the `DATABASE_URL` (pooled) variable is injected automatically into Production, Preview and Development environments.
- Migrations applied in production: `0001_init.sql`, `0002_yjs.sql`, `0003_standalone_mail.sql`, `0004_yjs_revision.sql`, `0005_public_edit_default.sql`, `0006_storage_objects.sql`, `0007_oauth_connections.sql`, `0008_remove_mail_sandbox.sql`, `0009_profile_icon.sql`, `0010_finalize_integrations.sql`, `0011_remove_unconfigured_integrations.sql`, `0012_remove_custom_view.sql`, `0013_mcp_connections.sql`.

## How it works

1. `vercel.json` defines:
   - `buildCommand`: build of `@lume/web` and generation of the `api/proxy.js` bundle via `node scripts/build-vercel-api.mjs` (esbuild).
   - `outputDirectory`: `apps/web/dist`.
   - `functions`: `api/proxy.js` with `maxDuration: 60` and `memory: 1024`.
   - `rewrites`: `/api/*`, `/v1/*`, `/mcp`, `/scim/*`, `/healthz` and `/readyz` go to `/api/proxy`; SPA routes (`/p/*`, `/f/*`, `/app/*`, `/invite/*`) go to `/index.html`.
   - `crons`: daily fallback call to `/api/cron/tick` for background jobs even when no browser is open.
2. `serverless/proxy.ts` mounts Fastify (`buildApp`) using Neon's `DATABASE_URL` and runs `app.routing(req, res)` per request.
3. Persistent state (users, sessions, workspaces, pages, databases, comments, mail, audit) lives in Neon PostgreSQL. The `LUME_SIGNING_SECRET` secret lives in Vercel Environment Variables and encrypts AI secrets/credentials.
4. Public page links default to the `edit` level so shared links open the live Yjs collaborative editor; view-only links remain read-only when explicitly selected.
5. AI is optional: `LUME_AI_PROVIDER=none` by default; the user configures their own API in Settings -> AI (optional) in the workspace. Audio transcription for meeting notes is configured separately in Settings -> AI -> Audio transcription (or `LUME_TRANSCRIPTION_*`) and does not require text AI credentials.
6. AI provider calls support OpenAI-compatible base URL normalization: a base URL without `/chat/completions` has that path appended, while full `/chat/completions` URLs are used as-is. For OpenCode endpoints on `opencode.ai`, requests send an `x-opencode-session` header and, when the configured `/inference/openai` gateway fails, the API retries against the Go subscriber endpoint `/inference/go/openai` before reporting the provider error. Audio transcription is configured by each workspace in Settings -> AI -> Audio transcription with an OpenAI-compatible Whisper endpoint/key/model; no server operator credentials are required.

## Environment variables

Injected by the Neon integration:

- `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `PG*`, `POSTGRES_*`, `NEON_*`

Configured in the project (Production, Preview and Development):

- `LUME_SIGNING_SECRET` (AES-256-GCM for AI keys and integrations)
- `LUME_PUBLIC_URL=https://lume-workspace.vercel.app`
- `LUME_WEB_ORIGIN=https://lume-workspace.vercel.app`
- `LUME_DATA_DIR=/tmp/lume`
- `LUME_AI_PROVIDER=none`
- `LUME_TRANSCRIPTION_PROVIDER=none` (or `openai` with `LUME_TRANSCRIPTION_API_KEY` / `LUME_TRANSCRIPTION_BASE_URL` / `LUME_TRANSCRIPTION_MODEL`; also configurable per workspace)
- `CRON_SECRET` (optional bearer token accepted by `/api/cron/tick`; Vercel's `x-vercel-cron` header is also accepted)
- `LUME_STORAGE_DRIVER=db` by default in the Vercel Function; set `s3` plus `LUME_S3_*` to use external object storage

### Invitation email delivery

By default (`LUME_MAIL_PROVIDER=none`), invitations are created and the UI shows a copyable link without sending email. To deliver invitation and password reset emails, configure one provider in Vercel Production and redeploy:

- **Resend (recommended on Vercel):** `LUME_MAIL_PROVIDER=resend`, `LUME_RESEND_API_KEY=re_...`, and optionally `LUME_MAIL_FROM`. Without a verified domain, Resend uses `Lume Workspace <onboarding@resend.dev>` and can deliver only to the Resend account owner's email address; the invite UI shows a clear testing-mode message and keeps the manual invite link available. To email arbitrary external recipients, verify a sender domain in the Resend dashboard and set `LUME_MAIL_FROM="Lume Workspace <noreply@your-domain.com>"`. Transactional sending does not receive replies; inbound mail is handled separately by Lume Mail (IMAP or Gmail).
- **SMTP:** `LUME_MAIL_PROVIDER=smtp`, `LUME_SMTP_HOST`, `LUME_SMTP_PORT` (default 587), `LUME_SMTP_SECURE` (0 or 1), `LUME_SMTP_USER`, `LUME_SMTP_PASS`, `LUME_MAIL_FROM`.

Invitations still get created if delivery fails; the API returns `email.sent=false` with the provider error and the UI shows the link for manual sharing.

## Connections (Settings -> Connections)

- Workspace owners/admins can manage **App integrations** and **AI search connectors** in Settings -> Connections.
- Supported app integration providers: GitHub (`LUME_GITHUB_TOKEN`, optional `LUME_GITHUB_WEBHOOK_SECRET`), Google Drive (`LUME_GOOGLE_CLIENT_ID`, `LUME_GOOGLE_CLIENT_SECRET`, `LUME_GOOGLE_REFRESH_TOKEN`), Figma (`LUME_FIGMA_TOKEN`) and Zendesk (`LUME_ZENDESK_SUBDOMAIN`, `LUME_ZENDESK_EMAIL`, `LUME_ZENDESK_API_TOKEN`).
- Credentials stay in server environment variables; connections store only non-secret configuration (repository, file key, subdomain or folder).
- The same Google/GitHub credentials enable AI search connectors (Google Drive, GitHub, Gmail, Google Calendar) listed in the Connections tab.
- Connector property types (`Google Drive file`, `Figma file`, `GitHub pull request`, `Zendesk ticket`) store validated HTTP(S) links or selected external item references in records, with picker and sync flows using connected integrations in Settings -> Connections.
- Outbound MCP connections (`Settings -> Connections -> MCP connections`) can store an external Streamable HTTP MCP server URL plus an encrypted bearer token, connect to list tools, and run tools through `/api/workspaces/:wid/mcp/connections/:id/tools/:toolName/call`. Migration `0013_mcp_connections.sql` creates the table.

## Google OAuth (Gmail, Calendar and Drive)

- Create a **Web application** OAuth client in Google Cloud Console and enable the Gmail API, Google Calendar API and Google Drive API.
- Add the authorized redirect URI `https://lume-workspace.vercel.app/api/oauth/google/callback` (or `<LUME_WEB_ORIGIN>/api/oauth/google/callback`).
- Set `LUME_GOOGLE_CLIENT_ID` and `LUME_GOOGLE_CLIENT_SECRET` in Vercel Production. Tokens are encrypted at rest with `LUME_SIGNING_SECRET` in the `oauth_connections` table (migration `0007_oauth_connections.sql`).
- Users connect from **Lume Mail** or **Calendar**; the consent screen requests Gmail, Calendar and read-only Drive access. Once connected, Lume Mail can sync the Gmail inbox and send messages as the user, and Calendar can import primary Google Calendar events. The read-only Drive scope is included in the consent for Google Workspace access.
- The app may remain published as unverified while no custom domain is available; add the accounts that need access as Test users on the OAuth consent screen. Google verification requires a domain and is outside the current scope.

## Serverless parity

All product features work on Vercel without a separate persistent worker:

- **Real-time collaboration:** workspace and public-link editing use HTTP Yjs polling (`/api/pages/:id/yjs`, `/api/public/pages/:slug/yjs` and `/yjs/update`) so multiplayer works in serverless Functions; on a persistent host WebSockets are used automatically for lower latency.
- **Background jobs, webhooks, reminders and automations:** authenticated clients call `POST /api/system/tick` as a heartbeat (every 30 seconds while the app is open). Vercel Cron also calls `GET /api/cron/tick` daily. Ticks are serialized with a PostgreSQL advisory lock and process outbox events, webhook deliveries/retries/DLQ, due reminders (including recurring ones), queued jobs, expired uploads, retention policies and daily scheduled automations.
- **Uploads:** the Vercel Function uses PostgreSQL object storage (`storage_objects`, migration `0006_storage_objects.sql`) by default, so uploaded files persist across instances and cold starts. External S3/MinIO remains available with `LUME_STORAGE_DRIVER=s3`.
- **Connectors and integrations:** external integration endpoints remain available for server-configured credentials, and webhook/inbound endpoints are served by the same Function.
- **Lume Mail:** Gmail connects with Google OAuth; any other mailbox connects with real IMAP and SMTP servers. Passwords are stored encrypted with `LUME_SIGNING_SECRET` and never returned by the API. Users can disconnect Gmail or IMAP accounts individually from Lume Mail or Settings.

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
