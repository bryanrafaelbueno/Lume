# Implementation notes, decisions and gaps

## Product decisions

- **Open source (ADR-0001):** single `community` edition under the MIT license. `FUN-009` is satisfied by the entitlements information in `GET /api/workspaces/:wid/entitlements`. `FUN-109` keeps informational AI usage counters.
- **FUN-095** (standalone email client): resolved with **Lume Mail** (`/app/mail`), Gmail/IMAP accounts, folders, search, send/draft, archive/trash/restore, migration `0003_standalone_mail.sql` with RLS, audit and tests (ADR-0008). The Gmail AI connector remains in `ai_connectors`.
- **Product scope (web only):** Lume is a browser/PWA web workspace. Desktop (Electron), mobile (Capacitor) and Clipper apps are out of product scope; any legacy folders or historical evidence are not product targets.

## Architecture/implementation

- **Database:** `pg` for `DATABASE_URL=postgres://...`; embedded PGlite (PostgreSQL 17.5 WASM) as the local/test default (ADR-0002). RLS is created for every table with `workspace_id` (61 policies), except `templates` which has its own policy for public templates. In PGlite (superuser) RLS is not enforced by the DBMS; isolation is guaranteed by `workspace_id` in all queries and cross-tenant tests; in real PostgreSQL with a non-superuser role the policies apply.
- **Formula Engine (ADR-0004):** the blueprint text mentions "88 functions", but tables §7.1-7.5 list 90 names; all 90 + 12 proposed extensions were implemented. `fromTimestamp` discards seconds/ms as per §4. `replaceAll("Notion 123","\\d","")` produces `"Notion "` (residual space inherent to the official example regex); test adjusted to the logically correct result.
- **Collaboration (ADR-0003):** idempotent batch + per-block LWW + WS broadcast; not character-by-character CRDT. Presence/cursors and revocation (close 4003) implemented.
- **Jobs (ADR-0005):** in-process processing via `runJobTick` (outbox, webhooks with retry/backoff/DLQ, reminders, reindexing, retention, upload expiration). Redis/OpenSearch/Redpanda are present in Compose as optional profiles; the default search adapter is the internal PostgreSQL index.
- **Storage:** local disk or S3-compatible with SigV4 (`lib/storage.ts`); download/upload URLs signed with HMAC and expiration.
- **AI (optional):** default `none` (off; the app works normally). The user configures provider/key/base URL/model per workspace in Settings -> AI (optional) (AES-256-GCM key, never returned) or via env `LUME_AI_PROVIDER=openai|anthropic|ollama`. Without a configured API: 503 `ai_not_configured`; provider failure: 502 `ai_provider_error`; no silent stub fallback. `stub` is only an explicit test double. PII is redacted before sending. OpenAI-compatible base URLs accept full `/chat/completions` URLs or are normalized by appending the path; for OpenCode endpoints on `opencode.ai`, `/inference/openai` is rewritten to the Go subscriber gateway `/inference/go/openai` as a fallback when the configured gateway fails.
- **Audio transcription (independent from text AI):** meeting audio is transcribed through a separate OpenAI-compatible `/audio/transcriptions` provider configured per workspace in Settings -> AI -> Audio transcription (`transcriptionConfig` in workspace settings, key encrypted) or via env `LUME_TRANSCRIPTION_PROVIDER=openai` with `LUME_TRANSCRIPTION_API_KEY`/`LUME_TRANSCRIPTION_BASE_URL`/`LUME_TRANSCRIPTION_MODEL` (default `whisper-1`). When absent it returns 503 `transcription_not_configured`; the text AI configuration is never reused implicitly. Meeting Notes also supports uploading audio up to 10 MB from the UI.
- **Formula engine parity:** official Notion formula catalogue covered (including October 2025 additions `formatNumber` with commas/percent/humanize/bytes/currency formats and precision, `splice`, `padEnd`, predicate `count`) plus documented extensions; `id()` resolves the current record id. The formula editor includes a searchable function reference panel and inserts functions at the cursor.
- **Button actions:** button blocks support Insert blocks (Markdown blocks with above/below/top/bottom placement), Add page to database (properties and page content), Edit pages in database (filters and property edits), Send notification to workspace members, Send mail through the user connected Gmail/IMAP account, Send webhook (SSRF-checked JSON POST), Send Slack notification, Show confirmation (in-app confirmation dialog), Open page/URL (including pages created by the button), Define variables (templates and formulas), plus duplicate/archive/trash/run automation/record actions.
- **SAML:** signed assertion verification with `xml-crypto` (RSA-SHA256, exclusive c14n) and an ephemeral test IdP (in-memory key) available only outside production; the real IdP certificate is configured by the admin.
- **SCIM 2.0:** `/scim/v2/Users`, `/Groups`, `/ServiceProviderConfig`, `/Schemas`, `/ResourceTypes` with hashed Bearer token and deprovisioning that revokes sessions.
- **Webhooks:** secret encrypted at rest (AES-256-GCM with key derived from `LUME_SIGNING_SECRET`); HMAC `sha256=hex(HMAC_SHA256(secret, timestamp.rawBody))`; 300 s tolerance; SSRF blocking (localhost/private ranges/metadata) with explicit opt-in `LUME_ALLOW_PRIVATE_WEBHOOKS=1` for tests.
- **Audit:** `prev_hash`/`event_hash` chaining with canonical JSON; verification endpoint recomputes the chain.
- **Workspace token:** preHandler rejects tokens bound to a workspace when the route requests another workspace; `requirePageAccess` validates `token.workspaceId === page.workspace_id`.

## Blueprint gaps/UNVERIFIED

- Fine semantics of formula error/display messages, offline conflicts and automation/agent UI are `PROPOSED`/`UNVERIFIED` in the blueprint; our own decisions are documented in ADRs/tests.
- Certifications (SOC 2/ISO 27001) are not claimed; compliance posture is factual.
- Plan/AI limits are technical and informational; the core exposes `COMMUNITY_LIMITS`.
- Plan `features` in the core were collapsed into `COMMUNITY_LIMITS`; `guestLimitForPlan` returns infinity (no commercial quota).

## Tests and evidence

- `pnpm test`: 118/118 in 16 files (core 71 + API 11 + platform 11 + security 6 + collab 3 + realtime 1 + schema 2 + search-files 2 + yjs 1 + ai-config 2 + platform-hardening 1).
- `pnpm test:e2e`: 30/30 in 10 Playwright files (`tests/e2e/`) with headless Chromium, axe-core WCAG 2.2 AA, Lume visual baseline, 10 database views, settings/admin/developers and responsive 390/480/768/1024/1280/1536; evidence in `evidence/onda-5/e2e/playwright-results.json` (HTML artifacts in `evidence/onda-5/e2e/html/`).
- Clean app screenshots in `docs/screenshots/` (gallery `index.html`; script `scripts/capture-screenshots.mjs`).
- Vitest/PostgreSQL/RLS/k6/DR evidence in `evidence/onda-5/v1.0.0-candidate/` (`vitest-results.json`, `postgres-rls.json`, `postgres-e2e.log`, `k6-local*`, `dr-drill.log`).
- Explicit VFY-TC coverage: 156/156 (70/70 P0); 57 partial; 3 not verified. See `docs/traceability.md` and `docs/CONFORMANCE_REPORT.md` for the honest map.
- Defects found/fixed with E2E/axe recorded in `docs/DEFECTS.md` (DEF-IMPL-009..016).

## Interface - visual alignment with reference (2026-12-16)

- At the user's request, the web UI was brought closer to the provided reference (dark workspace): neutral dark theme (#191919/#202020), sidebar with the search prompt "Search or press Ctrl+K", compact sections ("Private", "Productivity", "Administration"), topbar with page breadcrumb + "Private" badge, editor in a narrow central column (760px) with a large icon, 40px title, discreet actions (Favorite/Comments/Share/⋯), table-of-contents rail on the right, floating help button and account footer. The app reopens the last visited page for the workspace and offers a visibility selector (Private/Workspace/Public).
- Lume's own identity is preserved (name, brand, own tokens, MIT license); no proprietary asset, logo or text from Notion was copied, only layout/interaction patterns.
- Dark theme is now the default when there is no saved preference; light and high contrast themes remain available and tested.
- Playwright/axe/visual baseline suite re-run and updated (30/30), including a fix to the table-of-contents rail touch target (axe target-size).

## Design - SVG icons, premium dark theme and Yjs plan (2026-12-17)

- **Project rule:** no UI icon as a character/emoji/Unicode arrow; our own SVG catalog in `apps/web/src/components/Icon.tsx` (`Icon`, `PageIcon`, `ReactionIcon`) and enforcement via `pnpm check:icons` in CI. Documented in `docs/DESIGN_RULES.md`.
- **Premium dark theme:** canvas `#0d0e10`, sidebar `#121316`, typing boxes `#090a0b`, cards `#141619`, soft blue accent `#7aa2ff`, rounder borders (inputs 8-10px, cards 14px, modals 18px) and focus with a soft ring.
- **Project plan:** `PLAN.md` created with design rules and backlog; Yjs (https://yjs.dev/ · https://github.com/yjs/yjs) recorded as the next planned block for CRDT collaboration (WebSocket provider, PostgreSQL persistence, awareness, offline/reconnection and 25+ client tests).
