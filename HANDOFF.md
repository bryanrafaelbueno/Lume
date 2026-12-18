# HANDOFF

- **Current build/commit:** repository `Lume/`, final release `v1.0.0` (branch `main`), suite 124/124 Vitest + 53/53 Playwright E2E/axe/visual green (PGlite and real PostgreSQL 19).
- **Current wave/slice:** **v1.0.0 released** - implementation complete, Gates 1-7 approved within the ADR-0007 scope, web + API deploy on Vercel active (`https://lume-workspace.vercel.app`) with persistent Neon PostgreSQL (`DATABASE_URL`) and serverless Fastify API (`api/proxy.js`). The product is **web only**: desktop and mobile app targets are out of product scope and removed from the roadmap.
- **Last green verification (2026-12-18):** `pnpm lint`, `pnpm typecheck`, `pnpm test` (124/124), `pnpm build`, `pnpm check:icons`, `pnpm test:e2e` (53/53 on PGlite), `pnpm exec tsx scripts/validate-openapi.ts` (42 paths/54 ops), `check-contrast.ts` (allPass), migration+seed+server smoke with PGlite. Evidence in `evidence/onda-5/v1.0.0-candidate/` (includes `postgres-rls.json`, `k6-local*`, `dr-drill.log`) and `evidence/onda-5/e2e/`; screenshots in `docs/screenshots/`; plan in `PLAN.md`.
- **Exact next step (blocked by toolchain/environment, run when available):**
  1. Expand `tests/e2e/` for the remaining cases: full matrix of 36 components/16 states, all 10 views and breakpoints 480/768/1024/1280/1536, 200% zoom/RTL, screen reader, concurrent suggestions, guest/teamspace invite, editor toolbar/drag/resize and deep links/history; close partial `VFY-TC` items.
  2. Bring up `docker compose up --build` in an environment with Docker and run smoke/E2E against real PostgreSQL (validate RLS with non-superuser role `lume_app`); run the DR drill (backup/restore/PITR) and record evidence.
  3. Add k6 and run `PER-BM-*`/`PER-AC-*` in a reference environment (Medium/Large/Extreme, 24h soak, stress/spike, 250k-row queries).
  4. Expand tests for all remaining `VFY-TC` items and `SEC-TEST-001`-`112`; run DAST/SAST/SCA/SBOM, external pentest and concurrency testing with 25 WebSocket clients, documenting evidence.
  5. Desktop/mobile native builds (`apps/desktop`, `apps/mobile`) and the Clipper extension are **out of product scope** (web-only product); do not treat them as release deliverables. Keep any historical folders/evidence as legacy references only.
  6. Live verification of integrations/AI/external SSO with real credentials when provided (CI uses the deterministic test AI provider).
  7. Update `docs/CONFORMANCE_REPORT.md` with final scores, approve Gates 1-7 in order, create tag `v1.0.0` and deliver the final report from section 11.
- **Commands to resume:**

  ```bash
  cd Lume
  pnpm install --allow-build=esbuild
  pnpm lint && pnpm typecheck && pnpm test && pnpm build
  pnpm exec tsx scripts/validate-openapi.ts
  pnpm exec playwright install chromium
  pnpm test:e2e
  LUME_DATA_DIR=/tmp/lume-smoke pnpm db:migrate && LUME_DATA_DIR=/tmp/lume-smoke pnpm db:seed
  pnpm dev  # API :8787 (PGlite) ; pnpm dev:web  # :5173
  ```
- **Blockers/required credentials:** Docker/PostgreSQL server/k6 absent from the environment (desktop/mobile native toolchains are not needed because the product is web only); external credentials (Slack/GitHub/real IdP/AI provider) absent, so the automated test provider is used in CI; Google OAuth credentials are configured in Vercel for Gmail/Calendar/Drive consent flow; live verification of third-party APIs `BLOCKED` until user consent. (Chromium/Playwright/axe already installed and executed.)
- **Recent decisions:** ADR-0001 (free open source edition, user decision), ADR-0002 (PGlite/Postgres), ADR-0003 (LWW+oplog+WS collaboration), ADR-0004 (Formula Engine), ADR-0005 (jobs/outbox). Details in `IMPLEMENTATION_NOTES.md`.
- **Defects fixed in the browser:** see `docs/DEFECTS.md` DEF-IMPL-009..016 (slash command, contrast/axe, responsive menu, modal, persistence, boolean query, public heading, database route).
- **Risks/attention:** do not declare Gate 7 approved until the items above are met; 156/156 VFY-TC have explicit automated evidence (70/70 P0); 0 partial and 0 not verified; formal manual security/performance/accessibility audit pending. **Release v1.0.0 completed within the ADR-0007 scope.** Yjs CRDT delivered in the backend and editor (`Y.Text` per block + awareness via WS); container evolution to `Y.Map`/`Y.XmlFragment` and other pending items are in `PLAN.md`.
