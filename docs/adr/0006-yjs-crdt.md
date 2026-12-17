# ADR-0006 - CRDT collaboration with Yjs

Date: 2026-12-17 · Status: accepted (incremental)

## Context

ADR-0003 adopted per-block LWW + idempotent op log + WebSocket broadcast. The user requested adding Yjs (https://yjs.dev/ · https://github.com/yjs/yjs) to the plan for real CRDT convergence.

## Decision

- Add `yjs` to the backend and persist `Y.Doc` per page in the `yjs_documents` table (migration `0002_yjs.sql`, with RLS per `workspace_id`).
- Expose synchronization through the existing WebSocket (`/ws?pageId=`): `yjs.sync` (state/diff by state vector) and `yjs.update` (incremental update) messages, with broadcast to the room and `edit_content` check on each update.
- Expose an authenticated HTTP fallback: `GET /api/pages/:pageId/yjs` and `POST /api/pages/:pageId/yjs/update` (same authorization/ACL).
- Automated tests (`apps/server/test/yjs.test.ts`) cover concurrent edit convergence, broadcast, persistence and denial to viewer.
- The React editor was integrated with the Yjs protocol: `Y.Text` per block (`block:<id>`), incremental diff on input/blur, WS sync with HTTP fallback, `y-protocols/awareness` for presence/cursors and `yjs.awareness` relay; the focused block is not overwritten by broadcasts to preserve the caret. The block/container structure remains in the relational/oplog model (future stage: `Y.Map`/`Y.Array`/`Y.XmlFragment`).
