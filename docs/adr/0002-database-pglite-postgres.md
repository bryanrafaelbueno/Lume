# ADR-0002 - PostgreSQL real com fallback embutido PGlite

- Status: Aceito
- Contexto: o blueprint exige PostgreSQL 16+ com RLS; o ambiente de desenvolvimento/teste não possui Docker/PostgreSQL instalado.
- Decisão: porta `DbClient` com dois adaptadores: `pg` quando `DATABASE_URL=postgres://...` (Docker/CI/produção) e `@electric-sql/pglite` (PostgreSQL 17 real compilado para WASM) como padrão local/testes. As mesmas migrações SQL (`infra/migrations/0001_init.sql`) e políticas RLS são aplicadas em ambos. Transações explícitas e `FOR UPDATE` funcionam nos dois.
- Consequências: testes de integração usam SQL relacional real sem mocks; em PGlite o papel é superuser (RLS não é imposta pelo servidor), então o isolamento é garantido por `workspace_id` em todas as consultas + testes cross-tenant; em PostgreSQL real com papel não-superuser as políticas RLS ficam ativas. Divergência registrada em `IMPLEMENTATION_NOTES.md`.
