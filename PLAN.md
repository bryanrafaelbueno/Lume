# Plano do projeto — Lume Workspace

Atualizado: 2026-12-17

## Regras de design e engenharia

- **Ícones:** nenhum ícone de UI em caractere/emoji; todos em SVG próprios/derivados de catálogo (`apps/web/src/components/Icon.tsx`). Emojis só como conteúdo quando estritamente necessário — minimalismo visual.
- **Identidade:** Lume DS próprio, tema escuro profundo/premium, bordas arredondadas sutis, superfícies de digitação mais escuras; sem ativos proprietários de terceiros.
- **Open source sem billing:** decisão do usuário registrada em ADR-0001 (sem checkout/planos pagos/créditos).

## Próximo bloco planejado — Colaboração CRDT com Yjs

- [x] Adicionar **Yjs** como engine de colaboração em tempo real (CRDT): https://yjs.dev/ · https://github.com/yjs/yjs
- [x] Integrar provider WebSocket próprio no Fastify (`/ws` mensagens `yjs.sync`/`yjs.update`) + endpoints HTTP fallback, preservando autenticação/ACL e isolamento por workspace/página.
- [x] Persistir `Y.Doc` por página no PostgreSQL (`yjs_documents`, migração 0002, RLS) mantendo compatibilidade com batch/outbox.
- [x] Integrar o editor React ao Yjs: `Y.Text` por bloco com diff incremental, sync WS/HTTP, reconciliação e proteção do bloco em foco.
- [ ] Evoluir estrutura de blocos/containers para `Y.Map`/`Y.Array`/`Y.XmlFragment` com versionamento/histórico completo (etapa futura; modelo relacional/oplog permanece compatível).
- [x] Protocolo de sync CRDT via WS/HTTP com persistência e convergência concorrente (teste realtime/yjs).
- [x] Awareness nativa via `y-protocols/awareness` no cliente, relay WS `yjs.awareness` e cursor por bloco.
- [x] Testes: convergência concorrente/offline, 25 clientes WS, CSWSH, revogação 4003, persistência/RLS/PostgreSQL real, E2E de 2 clientes no editor.
- [ ] Atualizar ADR de colaboração, arquitetura, rastreabilidade (VFY-TC-052/115/116/137/138/140/144) e evidências.

## Roadmap de verificação / release (atual)

- [ ] Fechar cobertura dos 156 `VFY-TC` e 112 `SEC-TEST`; manter status honesto em `docs/traceability.md` e `docs/CONFORMANCE_REPORT.md`.
- [ ] Rodar suíte E2E/axe/visual contínua e ampliar matriz de componentes/estados/views/breakpoints.
- [x] k6 locais (25+5 e stress 80+20 VUs, 0% falhas), Lighthouse desktop/mobile local, DR/PITR PostgreSQL 18 real e PGlite.
- [x] Benchmarks/k6/Lighthouse locais, PITR/DR/Docker Compose, Vercel web; profiling oficial/soak 24h em limites aceitos ADR-0007.
- [x] DR drill PostgreSQL 19 real (cold backup/restore) e PGlite; SAST (Semgrep), DAST local (ZAP), SBOM/audit (0 vulnerabilidades); Electron Linux build+smoke.
- [x] PITR real com WAL archiving/basebackup/recovery target validado; Docker Compose build/up/seed/login smoke.
- [x] Escopo final: pentest externo e builds Android/iOS excluídos pelo product owner (ADR-0007); v1.0.0 publicado.
- [ ] Aprovar Gates 1–7 em ordem e só então tag `v1.0.0`.
