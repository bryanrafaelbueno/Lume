# ADR-0002 - Real PostgreSQL with embedded PGlite fallback

- Status: Accepted
- Context: the blueprint requires PostgreSQL 16+ with RLS; the development/test environment has no Docker/PostgreSQL installed.
- Decision: `DbClient` port with two adapters: `pg` when `DATABASE_URL=postgres://...` (Docker/CI/production) and `@electric-sql/pglite` (real PostgreSQL 17 compiled to WASM) as the local/test default. The same SQL migrations (`infra/migrations/0001_init.sql`) and RLS policies are applied to both. Explicit transactions and `FOR UPDATE` work on both.
- Consequences: integration tests use real relational SQL without mocks; in PGlite the role is superuser (RLS is not enforced by the server), so isolation is guaranteed by `workspace_id` in all queries + cross-tenant tests; in real PostgreSQL with a non-superuser role the RLS policies are active. Divergence recorded in `IMPLEMENTATION_NOTES.md`.
