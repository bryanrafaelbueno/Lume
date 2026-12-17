# Project plan - Lume Workspace

Updated: 2026-12-17

Product scope: **web only** (browser/PWA). Desktop, mobile and Clipper app targets are out of product scope.

## Design and engineering rules

- **Icons:** no UI icon as a character/emoji; all icons use our own SVG or catalog-derived SVGs (`apps/web/src/components/Icon.tsx`). Emojis only as content when strictly necessary - visual minimalism.
- **Identity:** our own Lume DS, deep dark/premium theme, subtle rounded borders, darker typing surfaces; no third-party proprietary assets.
- **Open source:** free edition under the MIT license, recorded in ADR-0001.

## Next planned block - CRDT collaboration with Yjs

- [x] Add **Yjs** as the real-time collaboration engine (CRDT): https://yjs.dev/ · https://github.com/yjs/yjs
- [x] Integrate our own WebSocket provider in Fastify (`/ws` `yjs.sync`/`yjs.update` messages) + HTTP fallback endpoints, preserving auth/ACL and per-workspace/page isolation.
- [x] Persist `Y.Doc` per page in PostgreSQL (`yjs_documents`, migration 0002, RLS) while keeping compatibility with batch/outbox.
- [x] Integrate the React editor with Yjs: `Y.Text` per block with incremental diff, WS/HTTP sync, reconciliation and focused-block protection.
- [ ] Evolve the block/container structure to `Y.Map`/`Y.Array`/`Y.XmlFragment` with full versioning/history (future stage; relational/oplog model remains compatible).
- [x] CRDT sync protocol via WS/HTTP with persistence and concurrent convergence (realtime/yjs test).
- [x] Native awareness via `y-protocols/awareness` on the client, WS `yjs.awareness` relay and per-block cursor.
- [x] Tests: concurrent/offline convergence, 25 WS clients, CSWSH, 4003 revocation, persistence/RLS/real PostgreSQL, 2-client editor E2E.
- [ ] Update the collaboration ADR, architecture and traceability (VFY-TC-052/115/116/137/138/140/144) and evidence.

## Verification/release roadmap (current)

- [ ] Close coverage of all 156 `VFY-TC` and 112 `SEC-TEST`; keep status honest in `docs/traceability.md` and `docs/CONFORMANCE_REPORT.md`.
- [ ] Run the continuous E2E/axe/visual suite and expand the component/state/view/breakpoint matrix.
- [x] Local k6 (25+5 and stress 80+20 VUs, 0% failures), local Lighthouse desktop/mobile, real PostgreSQL 18 DR/PITR and PGlite.
- [x] Local benchmarks/k6/Lighthouse, PITR/DR/Docker Compose, Vercel web; official profiling/24h soak within limits accepted by ADR-0007.
- [x] Real PostgreSQL 19 DR drill (cold backup/restore) and PGlite; SAST (Semgrep), local DAST (ZAP), SBOM/audit (0 vulnerabilities). Historical Electron Linux build+smoke kept only as legacy evidence; Electron is not part of the web-only product.
- [x] Real PITR with WAL archiving/basebackup/recovery target validated; Docker Compose build/up/seed/login smoke.
- [x] Final scope: external pentest and Android/iOS builds excluded by the product owner (ADR-0007); v1.0.0 published.
- [ ] Approve Gates 1-7 in order and only then tag `v1.0.0`.
