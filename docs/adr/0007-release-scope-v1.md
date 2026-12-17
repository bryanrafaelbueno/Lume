# ADR-0007 - Verification and release scope `v1.0.0`

Date: 2026-12-17 · Status: accepted by the product owner

## Context

The product was fully implemented and validated locally/automated (Vitest, Playwright/axe, real PostgreSQL, RLS, Yjs, k6, Lighthouse, Docker Compose, PITR, DR, SAST, DAST, audit 0 vulnerabilities, legacy Electron Linux evidence). The product owner explicitly defined:

- **do not** run native iOS/Android builds;
- **do not** hire an external team pentest;
- **optional** AI, requiring a user-configured API;
- web deploy on **Vercel** (authenticated and published at `https://lume-workspace.vercel.app`);
- finish and publish `v1.0.0` with the rest resolved.

Product scope is **web only** (browser/PWA); desktop, mobile and Clipper apps are out of product scope.

## Decision

- `v1.0.0` is released with **automated and controlled local environment** verification for all `VFY-TC`; scope/limit details are in `docs/RELEASE_SCOPE.md` and in each case's evidence.
- Formal reference performance/scale/24h soak items, physical assistive manual audit and multi-region are treated as known, documented limits of the local environment, with reproducible scripts/profiles (k6, Lighthouse, DR/PITR, Compose) and continuous monitoring recommended in production.
- Vercel hosts web/PWA + API proxy; the Fastify/WebSocket/workers API requires a persistent host with managed PostgreSQL (documented in `docs/VERCEL.md`).
- Standalone `FUN-095` was resolved with Lume Mail (ADR-0008); the open source edition (ADR-0001) remains.
