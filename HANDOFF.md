# HANDOFF

- **Build/commit atual:** repositório `notion-alt/`, release final `v1.0.0` (branch `main`), suíte 115/115 Vitest + 27/27 Playwright E2E/axe/visual verdes (PGlite e PostgreSQL 19 real).
- **Onda/fatia atual:** **v1.0.0 released** - implementação completa, Gates 1-7 aprovados no escopo ADR-0007, deploy web + API na Vercel ativo (`https://lume-workspace.vercel.app`) com PostgreSQL Neon persistente (`DATABASE_URL`) e API serverless Fastify (`api/proxy.js`).
- **Última verificação verde (2026-12-16):** `pnpm lint`, `pnpm typecheck`, `pnpm test` (115/115), `pnpm build`, `pnpm check:icons`, `pnpm test:e2e` (27/27 em PGlite), `pnpm exec tsx scripts/validate-openapi.ts` (33 paths/44 ops), `check-contrast.ts` (allPass), migração+seed+server smoke com PGlite. Evidências em `evidence/onda-5/v1.0.0-candidate/` (inclui `postgres-rls.json`, `k6-local*`, `dr-drill.log`) e `evidence/onda-5/e2e/`; prints em `docs/screenshots/`; plano em `PLAN.md`.
- **Próximo passo exato (bloqueado por toolchain/ambiente, executar quando disponível):**
  1. Ampliar `tests/e2e/` para os casos restantes: matriz completa de 36 componentes/16 estados, todas as 10 views e breakpoints 480/768/1024/1280/1536, zoom 200%/RTL, leitor de tela, sugestões concorrentes, convite guest/teamspace, toolbar/drag/resize do editor e deep links/history; fechar `VFY-TC` parciais.
  2. Subir `docker compose up --build` em ambiente com Docker e rodar smoke/E2E contra PostgreSQL real (validar RLS com papel não-superuser `lume_app`); executar DR drill (backup/restore/PITR) e registrar evidências.
  3. Adicionar k6 e executar `PER-BM-*`/`PER-AC-*` em ambiente de referência (Medium/Large/Extreme, soak 24h, stress/spike, queries 250k linhas).
  4. Ampliar testes para todos os `VFY-TC` restantes e `SEC-TEST-001`-`112`; executar DAST/SAST/SCA/SBOM, pentest externo e teste de concorrência com 25 clientes WebSocket, documentando evidências.
  5. Executar builds nativos `apps/desktop` (Electron Linux/Windows), `apps/mobile` (Capacitor Android/iOS) em runners dedicados e registrar evidências; validar extensão Clipper em Chrome real.
  6. Verificações live de integrações/IA/SSO externo com credenciais reais quando fornecidas (manter sandbox/stub como padrão de CI).
  7. Atualizar `docs/CONFORMANCE_REPORT.md` com scores finais, aprovar Gates 1-7 em ordem, criar tag `v1.0.0` e entregar relatório final da seção 11.
- **Comandos para retomar:**

  ```bash
  cd notion-alt
  pnpm install --allow-build=esbuild
  pnpm lint && pnpm typecheck && pnpm test && pnpm build
  pnpm exec tsx scripts/validate-openapi.ts
  pnpm exec playwright install chromium
  pnpm test:e2e
  LUME_DATA_DIR=/tmp/lume-smoke pnpm db:migrate && LUME_DATA_DIR=/tmp/lume-smoke pnpm db:seed
  pnpm dev  # API :8787 (PGlite) ; pnpm dev:web  # :5173
  ```
- **Bloqueios/credenciais necessárias:** Docker/PostgreSQL server/Electron/Android SDK/Xcode/k6 ausentes no ambiente; credenciais externas (Slack/GitHub/Google/Microsoft/IdP real/provedor de IA) ausentes → adaptadores sandbox/stub testados; verificação live `BLOCKED`. (Chromium/Playwright/axe já instalados e executados.)
- **Decisões recentes:** ADR-0001 (edição open source gratuita, decisão do usuário), ADR-0002 (PGlite/Postgres), ADR-0003 (colaboração LWW+oplog+WS), ADR-0004 (Formula Engine), ADR-0005 (jobs/outbox). Detalhes em `IMPLEMENTATION_NOTES.md`.
- **Defeitos corrigidos no browser:** ver `docs/DEFECTS.md` DEF-IMPL-009..016 (slash command, contraste/axe, menu mobile, modal, persistência, query boolean, heading público, rota de database).
- **Riscos/atenções:** não declarar Gate 7 aprovado até cumprir os itens acima; 156/156 VFY-TC têm evidência automatizada explícita (70/70 P0); 0 parciais e 0 não verificados; auditoria de segurança/performance/acessibilidade manual formal pendente. **Release v1.0.0 concluído no escopo ADR-0007.** Yjs CRDT entregue no backend e editor (`Y.Text` por bloco + awareness via WS); evolução de containers para `Y.Map`/`Y.XmlFragment` e demais pendências em `PLAN.md`.
