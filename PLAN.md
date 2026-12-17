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
- [ ] Migrar o editor React/blocos para `Y.Map`/`Y.Array`/`Y.Text` (ou `Y.XmlFragment`) com versionamento e histórico; etapa seguinte.
- [x] Protocolo de sync CRDT via WS/HTTP com persistência e convergência concorrente (teste realtime/yjs).
- [ ] Awareness nativa do Yjs no cliente e editor caractere a caractere substituindo LWW no cliente (etapa seguinte).
- [ ] Testes: convergência com 25+ clientes simultâneos, edição offline/out-of-order, reconexão, revogação de permissão (kick 4003), persistência/restore, carga e segurança (CSWSH/flood).
- [ ] Atualizar ADR de colaboração, arquitetura, rastreabilidade (VFY-TC-052/115/116/137/138/140/144) e evidências.

## Roadmap de verificação / release (atual)

- [ ] Fechar cobertura dos 156 `VFY-TC` e 112 `SEC-TEST`; manter status honesto em `docs/traceability.md` e `docs/CONFORMANCE_REPORT.md`.
- [ ] Rodar suíte E2E/axe/visual contínua e ampliar matriz de componentes/estados/views/breakpoints.
- [ ] Benchmarks de referência com k6 (Medium/Large/Extreme, soak 24h) e relatório `PER-*`.
- [ ] DR drill com PostgreSQL real/PITR, pentest/DAST/SAST/SCA/SBOM e builds nativos Electron/Android/iOS.
- [ ] Aprovar Gates 1–7 em ordem e só então tag `v1.0.0`.
