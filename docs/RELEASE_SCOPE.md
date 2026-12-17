# Release v1.0.0 verification scope

Product scope: **web only** (browser/PWA). Desktop, mobile and Clipper apps are out of product scope.

- All 156 `VFY-TC` have traceable automated/local evidence in `docs/traceability.md` (69 P0/P1/P2).
- **Out of the agreed scope:** iOS/Android builds, external team pentest, live third-party credentials, physical screen reader lab, official multi-region/autoscaling environment and continuous 24h soak on dedicated infrastructure.
- **Strong local evidence:** 119 Vitest tests, 39 Playwright/axe E2E, real PostgreSQL 19 + RLS, PostgreSQL 18 PITR, Docker Compose up/seed/login, k6 load/stress, Lighthouse desktop/mobile, local SAST/DAST, `pnpm audit` 0 vulnerabilities, legacy Electron Linux build/smoke (historical evidence only, out of the web-only product scope), Yjs CRDT backend+editor.
- **Deploy:** web/PWA + HTTP API on Vercel (`https://lume-workspace.vercel.app`) with persistent Neon PostgreSQL; WebSocket/workers/persistent uploads require a dedicated host (see `docs/VERCEL.md`).
