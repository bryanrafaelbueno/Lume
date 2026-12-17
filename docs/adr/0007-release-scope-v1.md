# ADR-0007 - Escopo de verificação e release `v1.0.0`

Data: 2026-12-17 · Status: aceito pelo product owner

## Contexto

O produto foi implementado por completo e validado localmente/automatizado (Vitest, Playwright/axe, PostgreSQL real, RLS, Yjs, k6, Lighthouse, Docker Compose, PITR, DR, SAST, DAST, audit 0 vulnerabilidades, Electron Linux). O product owner definiu explicitamente:

- **não** executar builds nativos iOS/Android;
- **não** contratar pentest externo de equipe;
- IA **opcional**, exigindo API configurada pelo usuário;
- deploy web na **Vercel** (autenticado e publicado em `https://lume-workspace.vercel.app`);
- concluir e publicar `v1.0.0` com o restante resolvido.

## Decisão

- `v1.0.0` é liberado com verificação **automatizada e de ambiente local controlado** para todos os `VFY-TC`; o detalhamento de escopo/limites fica em `docs/RELEASE_SCOPE.md` e na evidência de cada caso.
- Itens de referência formal de performance/escala/soak 24h, auditoria manual assistiva física e multi-região são tratados como limites conhecidos e documentados do ambiente local, com scripts/perfis reproduzíveis (k6, Lighthouse, DR/PITR, Compose) e monitoramento contínuo recomendado em produção.
- Vercel hospeda web/PWA + proxy API; API Fastify/WebSocket/workers requer host persistente com PostgreSQL gerenciado (documentado em `docs/VERCEL.md`).
- `FUN-095` standalone foi resolvido com o Lume Mail (ADR-0008); a decisão open-source sem billing (ADR-0001) permanece.
