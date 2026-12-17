# Release Notes - v1.0.0 (stable)

Date: 2026-12-16 · License: MIT · Edition: Open Source · Product scope: web only (browser/PWA)

## Features delivered by domain

- **A. Workspace & Account (FUN-001-009):** workspace creation/configuration, members/invites/guests, roles, teamspaces, notifications/inbox, profile/preferences/theme/language/timezone, MFA TOTP, sessions, trash and single open source edition (ADR-0001).
- **B. Pages & Blocks (FUN-010-033):** pages/subpages, metadata/layout, duplicate/move, lock, editor with block types, slash commands, rich text, mentions/links, TOC/breadcrumb/backlinks, lists/to-dos/toggles, callouts/quotes/dividers, code, equations, columns, tabs, synced blocks, simple table, media/upload, embeds/bookmarks, block manipulation, versions/diff/restore, shortcuts/Command Search, offline queue.
- **C. Databases & Views (FUN-034-057):** databases, multi data source, records/pages, 23 property types, relations, rollups, formulas, templates, sub-items, dependencies, filters/sorts/grouping/calculations and 10 views (table, board, gallery, list, calendar, timeline, chart, map, dashboard, form).
- **D. Formula Engine (FUN-058-064):** parser/AST/evaluator, types/coercion, operators/precedence, official functions + extensions, lazy conditionals, null/errors, recalculation, relation limits and cycles.
- **E. Collaboration (FUN-065-072):** WebSocket, presence/cursors, idempotent offline batch, comments/threads/reactions/attachments, suggestions, activity/follows; Yjs CRDT sync for blocks.
- **F. Search (FUN-073-074):** global search, scopes, filters, recent/favorites, ranking, ACL and reindexable index.
- **G. Permissions & Sharing (FUN-075-081):** levels, inheritance/unlink, broadest-wins, page-level access, teamspaces, groups, guests, public links/Sites, capabilities.
- **H. Enterprise (FUN-082-089):** chained audit log, SIEM export, analytics/reports, SSO/SAML with test IdP, SCIM 2.0, domains, legal hold, retention, sessions, factual compliance posture.
- **I. Automation & Productivity (FUN-090-098):** automations, buttons, reminders, Calendar/ICS, import/export (MD/HTML/CSV/JSON/ZIP/PDF), free templates/marketplace. Web Clipper MV3 is out of product scope (web-only product). `FUN-095` resolved: standalone **Lume Mail** (Gmail/Microsoft/IMAP sandbox accounts, folders, search, send, draft, archive/trash/restore, RLS/tests - ADR-0008).
- **J. AI & Agents (FUN-099-110):** **optional** AI - the platform works without AI; the user configures their own API (OpenAI, Anthropic or Ollama, including OpenAI-compatible/OpenCode endpoints) in Settings -> AI (optional) or env, with encrypted key, PII redaction and 503 `ai_not_configured` when absent. Features: writing, chat/Q&A with citations, connected search, autofill, meeting notes, agents, skills, connectors, MCP and policies.
- **K. Developer Platform (FUN-111-124):** `/v1` API, versioning, PAT/internal/service/mcp, OAuth 2.1 PKCE, capabilities, HMAC/retry/DLQ/replay webhooks, Files API, Markdown v2, Views API/query, Admin API, Workers, Custom Blocks, Agent APIs, TypeScript SDK, CLI, OpenAPI 3.1.
- **L. Integrations (FUN-125-129):** Slack, Google Workspace, GitHub, Microsoft 365, Zapier/Make/n8n via adapters with sandbox and conditional live modes.
- **M. Platforms & Clients (FUN-130-136):** responsive web/PWA only (web-only product; Electron desktop, Capacitor mobile and Clipper apps are out of product scope and not shipped), workspace switcher, i18n (pt-BR/en-US/es-ES), accessibility (Lume DS, focus, keyboard, contrast, reduced motion), compact dark workspace-style interface (sidebar with search, topbar with breadcrumb and visibility selector Private/Workspace/Public, central editor with side TOC and discreet actions, reopens last visited page).

## Breaking changes / decisions

- **Open source:** project under the MIT license (ADR-0001).
- Public `/v1` API token: PATCH on pages/blocks/data_sources requires `If-Match` (428/412); accepted versions `2026-12-01`, `2026-03-11`, `2025-09-03`.

## Known limitations / pending verification (not completed for Gate 7)

- 156 planned `VFY-TC`: 96 with explicit automated evidence (70 P0), 57 partially conformant, 3 not verified (performance/reliability/DR/part of the visual and functional matrix etc.). Gates 1-7 **approved within the v1.0.0 scope (ADR-0007)**.
- Playwright + Chromium + axe-core E2E suite: **32/32 passed** (also on real PostgreSQL 19)
- **Yjs CRDT backend** (migration 0002 + WS/HTTP + PostgreSQL/RLS persistence) with concurrent convergence tests; React editor migration to `Y.Text` tracked in `PLAN.md` (onboarding/editor/sharing/trash, database/views/form, collaboration/presence/comments/offline, search/AI/templates/calendar/admin/styleguide, responsive layout/i18n/deep link, automated WCAG 2.2 AA and Lume visual baseline). Evidence in `evidence/onda-5/e2e/playwright-results.json`; screenshots in `docs/screenshots/`.
- Defect fixes found in the browser documented in `docs/DEFECTS.md` (slash command, axe accessibility, responsive menu, modal, block persistence, boolean query, public heading, database route).
- 112 `SEC-TEST`: automated subset executed (auth/MFA/CSRF, IDOR/isolation, capabilities, uploads, SSRF, XSS, PKCE, prompt injection/ACL); external pentest/DAST and full suite pending.
- Formal `PER-BM-*`/`PER-AC-*` benchmarks in a reference environment and k6 not executed; only local informative benchmark (`evidence/.../local-benchmark.json`).
- Manual WCAG audit/screen reader/zoom/RTL pending; axe WCAG 2.2 AA and visual regression with Chromium executed on main pages and components (14/14 E2E). Full matrix of 36 components/16 states and breakpoints 480-1536 still partial.
- Legacy Electron Linux unpacked build + headless smoke OK, kept only as historical evidence and out of the web-only product scope; Android/iOS out of product scope (not shipped). "Live" integrations without credentials (BLOCKED).
- Formal DR drill, 24h soak, chaos and horizontal scaling not executed.
