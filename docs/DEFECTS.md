# Implementation defect catalog

No known open P0/P1 product defect in candidate build `v1.0.0-rc.1` within the automated scope. The Playwright E2E suite (14 tests) + axe + visual baseline was executed with 14/14 passed on 2026-12-16.

## Implementation notes (not product defects)

- `DEF-IMPL-001` (P2, resolved): Chromium/Playwright installed; E2E + axe + visual baseline suite added in `tests/e2e/` and passed 14/14. Real concurrency with 25 WebSocket clients remains pending (`DEF-IMPL-008`).
- `DEF-IMPL-002` (P2, out of product scope): native Electron/Android/iOS builds are not run because the product is web only; web/PWA packaging and syntax checks executed.
- `DEF-IMPL-003` (P3, open): divergence 88 vs 90 functions in the blueprint text; 90 listed names implemented (ADR-0004).
- `DEF-IMPL-004` (P3, resolved): `seed-cli` contained invalid characters in a block string and table `comment_attachments` was created before `files`; fixed and validated by clean migration/seed.
- `DEF-IMPL-005` (P2, resolved): search required all query tokens to appear in the document, preventing natural-language questions in Q&A; fixed to allow partial per-token matching (VFY-TC-016/059).
- `DEF-IMPL-006` (P2, resolved): `ETag` used `Date.toString()` (losing ms) causing undue 412; normalized to ISO 8601 (VFY-TC-150).
- `DEF-IMPL-007` (P2, resolved): audit CSV `commentJSON` used deprecated global `escape`; replaced with our own CSV escape.
- `DEF-IMPL-008` (P2, open): concurrency test with 25 simultaneous WebSocket clients and soak not executed; current automated coverage uses 2 real clients in the browser + idempotent op log tests.
- `DEF-IMPL-009` (P1, resolved): slash command in the editor left the `/...` text in the `contenteditable` after transforming the block because the server response had empty `richText` and React did not rewrite the DOM; fixed by clearing the DOM/focus and confirming content on blur (VFY-TC-044/075).
- `DEF-IMPL-010` (P2, resolved): accessibility issues detected by axe in the browser - `kbd` contrast (3.58:1), accessible name mismatch in `.brand`, `role=tablist` containing an action button and raw `disabled`/`inverse` tokens in the styleguide; fixed and revalidated with axe WCAG 2.2 AA (VFY-TC-067/074).
- `DEF-IMPL-011` (P2, resolved): responsive menu button hidden by CSS rule order (`.mobile-only` later rule overrode the media query) and new-page button without an accessible name on narrow viewports; fixed (VFY-TC-073).
- `DEF-IMPL-012` (P2, resolved): `includeResolved=false` in a query was interpreted as boolean true by `z.coerce.boolean`, showing resolved comments; added boolean preprocess in collab/pages/databases (VFY-TC-143).
- `DEF-IMPL-013` (P2, resolved): public page duplicated `h1` (title + `heading_1` block), violating heading hierarchy; heading blocks were demoted (VFY-TC-074).
- `DEF-IMPL-014` (P2, resolved): styleguide modal did not close on Escape/focus was trapped; switched to the accessible `Modal` component (VFY-TC-069).
- `DEF-IMPL-015` (P1, resolved): editor block state was rewritten on every keystroke in `onInput`, causing content loss on transformation/blur; content is now confirmed on blur/offline queue and persisted (VFY-TC-044).
- `DEF-IMPL-016` (P2, resolved): sidebar page tree pointed database records to the page route; fixed to `/app/db/:databaseId` with a redirect in the editor (VFY-TC-047).
- `DEF-IMPL-017` (P2, resolved): after the visual redesign, the right-hand table of contents (TOC) used 18x2px buttons and failed axe `target-size`/`target-offset`; fixed to a 24x24px target with a visual line in a pseudo-element (VFY-TC-074).
- `DEF-IMPL-018` (P2, resolved): presence in the WebSocket hub lost the cursor when the same user had multiple connected tabs (dedupe by userId overwrote cursor); fixed to preserve the active cursor across clients of the same user (VFY-TC-138).
- `DEF-IMPL-019` (P2, resolved): revoking access to a page kicked all page clients (including unaffected owner/editors); now `DELETE /access/entries/:id` kicks only the removed user (`kickPageUser`) and keeps the others; workspace member removal remains targeted (VFY-TC-141).
- `DEF-IMPL-020` (P3, resolved): `icon` limit (8/16 chars) incompatible with SVG icon names (`file-text`); expanded to 32 chars in pages/workspaces/templates, with SVG fallback for legacy emojis (VFY-TC-056).
- `DEF-IMPL-021` (P3, resolved): login/register rate limit hardcoded at 10/20 per minute hindered E2E with multiple flows; parameterized by `LUME_LOGIN_RATE_LIMIT`/`LUME_REGISTER_RATE_LIMIT` keeping safe defaults (10/20) and security tests.
- `DEF-IMPL-022` (P1, resolved): PII redaction in AI was not applied to the prompt sent to the external provider (only to the stub); fixed to redact prompt and context before sending, validated in `ai-config.test.ts` and E2E.
- `DEF-IMPL-023` (P2, resolved): silent fallback to `stub` when AI was not configured/unavailable; removed. AI is now optional and requires a user-configured API (workspace or env), with 503 `ai_not_configured` when unconfigured and 502 on provider failure; key encrypted (AES-256-GCM) and never returned by the API.
- `DEF-IMPL-024` (P1, resolved): click/key on a block with Yjs active could have the DOM rewritten by the client's own broadcasts, scrambling text/caret; broadcasts now ignore the focused block and text is reconciled on blur/CRDT (collab E2E).
- `DEF-IMPL-025` (P2, resolved): `Modal` did not trap focus with Tab; added focus trap with Shift+Tab cycle and focus return on close (VFY-TC-069/074).
- `DEF-IMPL-026` (P2, resolved): absolute `skip-link` at `left:-999px` caused horizontal overflow in RTL; changed to `position: fixed` (VFY-TC-073/074).
- `DEF-IMPL-027` (P1, resolved, legacy/out of product scope): Electron `main.cjs`/`preload.cjs` used `require("node:electron")` (nonexistent module) preventing the app from starting; fixed to `require("electron")`, Linux unpacked build generated and headless smoke validated (`LUME_DESKTOP_SMOKE_OK`). Retained as historical evidence only; the product is web only.
- `DEF-IMPL-028` (P2, resolved): security headers without CSP and server Dockerfile running as root; added CSP (Fastify + nginx), Dockerfile with `USER lume`, AES-GCM with `authTagLength: 16`; Semgrep/ZAP findings re-evaluated.
- `DEF-IMPL-029` (P1, resolved): supply chain advisories (Zod 3, Vitest 3/tinypool, Electron 33, electron-builder/tar) - updated Zod 4.6.6, Vitest 4.1.12, legacy out-of-scope Electron 42.11.18/electron-builder 26.18 and overrides; `pnpm audit` full and production at 0 vulnerabilities.
- `DEF-IMPL-030` (P2, resolved): Compose used `LUME_AI_PROVIDER=stub` by default; changed to `none` (optional AI). Dockerfiles now accept permitted builds and `.dockerignore` avoids a 450MB+ context.
- `DEF-IMPL-031` (P1, resolved): direct upload URL signed `expires` with one `Date.now()` call and returned it with another; when the millisecond changed, the signature became invalid (intermittent 403). Fixed by using the same timestamp in both (search-files test stabilized).
- `DEF-IMPL-032` (P2, resolved): audio transcription reused the text AI configuration and therefore required an OpenAI text provider and model env; split into an independent transcription configuration (`GET/PUT /api/workspaces/:wid/ai/transcription-config` and `LUME_TRANSCRIPTION_*`), with 503 `transcription_not_configured` when absent and audio upload in Meeting Notes.
