# ADR-0006 — Colaboração CRDT com Yjs

Data: 2026-12-17 · Status: aceito (incremental)

## Contexto

O ADR-0003 adotou LWW por bloco + op log idempotente + broadcast WebSocket. O usuário solicitou adicionar Yjs (https://yjs.dev/ · https://github.com/yjs/yjs) ao plano para convergência CRDT real.

## Decisão

- Adicionar `yjs` ao backend e persistir `Y.Doc` por página na tabela `yjs_documents` (migração `0002_yjs.sql`, com RLS por `workspace_id`).
- Expor sincronização via WebSocket existente (`/ws?pageId=`): mensagens `yjs.sync` (estado/diff por state vector) e `yjs.update` (update incremental), com broadcast para a sala e checagem de `edit_content` em cada update.
- Expor fallback HTTP autenticado: `GET /api/pages/:pageId/yjs` e `POST /api/pages/:pageId/yjs/update` (mesma autorização/ACL).
- Testes automatizados (`apps/server/test/yjs.test.ts`) cobrem convergência de edições concorrentes, broadcast, persistência e negação a viewer.
- A migração do editor React para editar blocos diretamente em `Y.Text`/`Y.Map` (com awareness nativa do Yjs) permanece como etapa seguinte do `PLAN.md`; o editor atual continua usando o batch idempotente/LWW e pode consumir o protocolo Yjs incrementalmente.
