# ADR-0003 - Collaboration: idempotent operation log + per-block LWW + WS broadcast

- Status: Accepted
- Context: the blueprint accepts CRDT or OT; the complexity of integrating Yjs with the relational block model and API operations needed a simple, verifiable solution.
- Decision: the server serializes writes per page with `SELECT ... FOR UPDATE`; clients send operation batches with `opId` to `/api/pages/:pageId/blocks/batch`; applied operations are recorded in `collab_ops (page_id, op_id)` ensuring idempotency (offline/reconnection). Conflicts on the same block resolve by last-write-wins with a `version` increment and return of the canonical state; WebSocket transmits presence, cursors and block state; access revocation closes connections (`kickPage`).
- Consequences: simple, deterministic convergence for the scope, without character-by-character merge when editing the same block simultaneously; real concurrency tests with multiple clients still need to be expanded (VFY-TC-138/139/142-144). Yjs CRDT sync was added later in ADR-0006.
