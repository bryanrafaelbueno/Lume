# HANDOFF

- **Build/commit atual:** repositório `notion-alt/`, build candidata `v1.0.0-rc.1` (branch `main`), suíte 99/99 verde.
- **Onda/fatia atual:** Onda 5 / Encerramento — implementação funcional ampla concluída; verificação formal completa (Gates 1–7) **não concluída**.
- **Última verificação verde (2026-12-16):** `pnpm lint`, `pnpm typecheck`, `pnpm test` (99/99), `pnpm build`, `pnpm exec tsx scripts/validate-openapi.ts` (33 paths/44 ops), `check-contrast.ts` (allPass), migração+seed+server smoke com PGlite. Evidências em `evidence/onda-5/v1.0.0-candidate/`.
- **Próximo passo exato (bloqueado por toolchain/ambiente, executar quando disponível):**
  1. Instalar Chromium + Playwright (`pnpm add -Dw @playwright/test @axe-core/playwright`), configurar `playwright.config.ts` e escrever os E2E/visuais `VFY-TC-043`–`066`, `067`–`078` (baseline Lume, axe, teclado, contraste em browser).
  2. Subir `docker compose up --build` em ambiente com Docker e rodar smoke E2E/Postgres real (validar RLS com papel não-superuser `lume_app`).
  3. Adicionar k6 e executar `PER-BM-*`/`PER-AC-*` em ambiente de referência (Medium/Large/Extreme, soak 24h, queries 250k linhas).
  4. Ampliar testes para todos os `VFY-TC` restantes e `SEC-TEST-001`–`112`; executar DAST/SAST/SCA/SBOM, pentest e DR drill (backup/restore) documentando evidências.
  5. Executar builds nativos `apps/desktop` (Electron Linux/Windows), `apps/mobile` (Capacitor Android/iOS) em runners dedicados e registrar evidências; validar extensão Clipper em Chrome real.
  6. Verificações live de integrações/IA/SSO externo com credenciais reais quando fornecidas (manter sandbox/stub como padrão de CI).
  7. Atualizar `docs/CONFORMANCE_REPORT.md` com scores finais, aprovar Gates 1–7 em ordem, criar tag `v1.0.0` e entregar relatório final da seção 11.
- **Comandos para retomar:**
  ```bash
  cd notion-alt
  pnpm install --allow-build=esbuild
  pnpm lint && pnpm typecheck && pnpm test && pnpm build
  pnpm exec tsx scripts/validate-openapi.ts
  LUME_DATA_DIR=/tmp/lume-smoke pnpm db:migrate && LUME_DATA_DIR=/tmp/lume-smoke pnpm db:seed
  pnpm dev  # API :8787 (PGlite) ; pnpm dev:web  # :5173
  ```
- **Bloqueios/credenciais necessárias:** Docker/Chromium/Playwright/Electron/Android SDK/Xcode/k6 ausentes no ambiente; credenciais externas (Slack/GitHub/Google/Microsoft/IdP real/provedor de IA) ausentes → adaptadores sandbox/stub testados; verificação live `BLOCKED`.
- **Decisões recentes:** ADR-0001 (open source sem billing, decisão do usuário), ADR-0002 (PGlite/Postgres), ADR-0003 (colaboração LWW+oplog+WS), ADR-0004 (Formula Engine), ADR-0005 (jobs/outbox). Detalhes em `IMPLEMENTATION_NOTES.md`.
- **Riscos/atenções:** não declarar Gate 7 aprovado até cumprir os itens acima; 50/156 VFY-TC têm evidência automatizada explícita (25/70 P0); 76 parciais e 30 não verificados; auditoria de segurança/performance/acessibilidade formal pendente. **Continuar a partir do passo 1 acima.**
