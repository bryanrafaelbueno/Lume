# Relatório de Conformidade — build candidata v1.0.0-rc.10

Data: 2026-12-17 · Build: `v1.0.0-rc.10` · Ambiente: Linux, Node 26, PGlite (PostgreSQL 17 WASM), Vitest 4, Playwright + Chromium + axe-core · Licença MIT · Sem billing (ADR-0001)

## 1. Resumo executivo

- Suíte unitária/integração: **111 testes / 111 aprovados / 0 falhas** em 14 arquivos (`evidence/onda-5/v1.0.0-candidate/vitest-results.json`).
- Suíte E2E no browser (Playwright + Chromium + axe-core): **22 testes / 22 aprovados / 0 falhas** em 10 arquivos (`tests/e2e/`), cobrindo onboarding/editor/compartilhamento/lixeira, database/views/form, colaboração 2 usuários/presença/comentários/offline, busca/IA/templates/calendário/admin/styleguide, responsividade mobile/i18n/deep link, acessibilidade WCAG 2.2 AA (axe, foco, teclado, alvos, redução de movimento) e baseline visual Lume claro/escuro/alto contraste. Evidência: `evidence/onda-5/e2e/playwright-results.json`.
- Lint (Biome), typecheck (todo o monorepo), build (web Vite + server + SDK/CLI + mobile PWA + clipper) verdes (`lint.log`, `typecheck.log`, `build.log`).
- OpenAPI 3.1 validado: 33 paths, 44 operações (`openapi-validation.json`).
- Contraste Lume (11 pares claro/escuro/HC) aprovado (`contrast-report.json`) + axe sem violações críticas/sérias nas páginas testadas.
- Migração + seed + start do servidor + health/login/openapi/SPA smoke executados em diretório limpo (`migrate-smoke.log`, `seed-smoke.log`, `server-smoke.log`).
- **PostgreSQL 19 real** (binários embarcados locais): migração + seed + E2E em PostgreSQL real (`postgres-e2e.log`); RLS validada com papel não-superuser (`lume_rls`) via `scripts/check-rls.ts` (`postgres-rls.json`, 7/7 checks) e teste `schema.test.ts` (tabelas/RLS/policies/FKs).
- **Acessibilidade estendida**: axe WCAG 2.2 AA em página pública, modal com focus trap/Escape/retorno de foco, reflow 320px e direção RTL sem overflow (`accessibility-extended.spec.ts`). Auditoria manual com leitor de tela/zoom nativo permanece pendente.
- **k6 local**: cenário HTTP 25+5 VUs/10s (p95 79ms) e stress local 80+20 VUs/20s (0% falhas, p95 267ms) (`k6-local*`, `k6-stress-local*`) — local, não ambiente de referência; soak 24h/referência pendentes.
- **DR drill local**: backup/restore PGlite + uploads (`dr-drill.log`) e **PostgreSQL 19 real cold backup/restore** com migrações 0001/0002, seed e verificação (`dr-postgres.log`).
- **Yjs CRDT (backend + editor)**: editor React usa `Y.Text` por bloco + `y-protocols/awareness` via WS; backend persiste `Y.Doc`; `yjs_documents` (migração `0002_yjs.sql`, aplicada também em PostgreSQL 19 real), sync `yjs.sync`/`yjs.update` via WS + endpoints HTTP, persistência e autorização; `yjs.test.ts` valida convergência concorrente, broadcast, persistência e negação a viewer. Editor migrado para `Y.Text` por bloco + awareness (`y-protocols`); estrutura Y.Map/Y.XmlFragment futura registrada em `docs/adr/0006-yjs-crdt.md`.
- **Supply chain**: inventário de dependências (`sbom-dependencies.json`), `pnpm audit` completo e de produção (`pnpm-audit.json`, `pnpm-audit-prod.json`): **0 advisories** em produção e no grafo completo. Migração para Zod 4.6.6, Vitest 4.1.12, Electron 42.11.18/electron-builder 26.18 e overrides de tar/minimatch/glob/semver; lockfile policies verdes.
- **SAST**: Semgrep OWASP Top Ten em `apps/`, `packages/` e `scripts/` (`semgrep-sast.json`): **0 erros**; 20 warnings revisados (responses binárias/export, dangerouslySetInnerHTML sanitizado, nginx `$host`). Corrigidos: AES-GCM com `authTagLength:16`, Dockerfile non-root (`USER lume`), CSP no Fastify e nginx.
- **DAST**: OWASP ZAP 2.17.1 quick scan em `http://127.0.0.1:8799/` (`zap-quick-scan.json`): **0 altas/críticas**; 5 médias de CSP (diretivas ausentes/wildcard/`unsafe-inline` para estilos inline do React e script de tema inline) documentadas como hardening residual; CSP presente em API e nginx.
- **Vercel (infra web)**: `vercel.json` + `api/proxy.ts` + `docs/VERCEL.md` configurados para web/PWA e proxy de API; deploy real exige `LUME_API_ORIGIN` e token/login Vercel (não disponíveis aqui).
- **Docker Compose real**: `docker compose config` + `up -d --build postgres api web` concluído; nginx web 200, API pronta, seed e login demo via proxy web (`docker-compose-build.log`, `docker-compose-smoke.log`). `LUME_AI_PROVIDER` default `none`.
- **PITR PostgreSQL 18 real**: `initdb` + WAL archiving (`archive_command`), `pg_basebackup`, mutações e restauração para ponto intermediário (`PITR ANTES`) e final (`PITR DEPOIS`) via `recovery_target_time`/LSN (`pitr-drill.log`).
- **Lighthouse local**: `/app` desktop performance 99/a11y 100/boas práticas 100 (LCP 920ms, CLS 0.011, TBT 0) e mobile simulado 84/a11y 100 (LCP 4.4s, CLS 0.0002, TBT 0) (`lighthouse-desktop.json`, `lighthouse-mobile.json`).
- **Desktop Electron**: build Linux unpacked (`electron-linux-build.log`) e smoke headless real carregando `/app` (`electron-smoke.log`, `LUME_DESKTOP_SMOKE_OK`); Android/iOS seguem sem toolchain nativa (sem Android SDK/Xcode).
- **Conclusão honesta: o checklist da seção 12 NÃO está integralmente comprovado.** 91 dos 156 `VFY-TC` têm evidência automatizada explícita (45 de 70 P0); os demais estão `PARTIALLY CONFORMANT` (46) ou `NOT VERIFIED` (19). Consequentemente os gates de produto **não podem ser declarados aprovados**.

## 2. Catálogo VFY-TC — contagem real

| Status                                            |   Total |     P0 |
| ------------------------------------------------- | ------: | -----: |
| CONFORMANT (escopo automatizado, build candidata) |      91 |     45 |
| PARTIALLY CONFORMANT                              |      46 |     18 |
| NOT VERIFIED                                      |      19 |      7 |
| **Total**                                         | **156** | **70** |

Detalhe por caso em `docs/traceability.md`. Casos sem evidência de execução **não** foram arredondados para `CONFORMANT`.

## 3. Gates de produto

| Gate                   | Critério                             | Estado           | Evidência/observação                                                                                                                                                                                          |
| ---------------------- | ------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VFY-GATE-1 Design      | P0 design/visual/a11y 100%           | **NÃO APROVADO** | Tokens Lume, build web, contraste, baseline visual (9 snapshots), axe WCAG 2.2 AA e teclado/alvos/reduced-motion automatizados OK; auditoria manual/leitor de tela/zoom/RTL e componentes restantes pendentes |
| VFY-GATE-2 Functional  | P0 funcional 100%                    | **NÃO APROVADO** | 45/70 P0 com evidência automatizada explícita (111 Vitest + 22 Playwright E2E); casos P0 restantes ainda parciais/não verificados                                                                             |
| VFY-GATE-3 Data        | Integridade/dados P0                 | **NÃO APROVADO** | Schema/RLS/migração/relações/fórmulas testados parcialmente (VFY-TC-025..035, 127..136 incompletos)                                                                                                           |
| VFY-GATE-4 Security    | 112 SEC-TEST, zero crítico/alto      | **NÃO APROVADO** | Subconjunto automatizado aprovado (SEC-TEST-097/098/100..109/111); suíte completa, DAST/pentest e revisão DPO pendentes                                                                                       |
| VFY-GATE-5 Performance | PER-BM/PER-AC ambiente de referência | **NÃO APROVADO** | Apenas benchmark local informativo; k6/ambiente qualificado/soak/escala pendentes                                                                                                                             |
| VFY-GATE-6 Integration | API/OpenAPI/integrações              | **NÃO APROVADO** | OpenAPI válido, API /v1/OAuth/webhooks/MCP testados; integrações live sem credenciais (BLOCKED) e parte dos contratos pendente                                                                                |
| VFY-GATE-7 Release     | SCP ≥95%, P0 100%, zero flaky P0     | **NÃO APROVADO** | Suíte completa P0/P1/P2 e 3 execuções de flakiness não realizadas; SCP global não calculável como aprovado                                                                                                    |

## 4. Segurança e confiabilidade

- Evidências automatizadas (Vitest + Playwright/axe): política de senha/força, MFA TOTP, reset revogando sessões, rate limit de login com Retry-After, mensagens genéricas anti-enumeração, CSRF, IDOR/BOLA entre workspaces (pages/blocks/databases/records/data sources), guests restritos, link público expirado, capabilities de tokens, workspace pinning, upload com quarentena/path traversal/URL assinada/limite, SSRF de webhook, XSS em import/HTML/blocos, sandbox de worker/fórmula, PKCE/redirect URI/client secret, redação de PII e ACL em IA/agentes.
- Cobertura: `apps/server/test/security.test.ts`, `platform.test.ts`, `api.test.ts` (execução 111/111) + `tests/e2e/` (22/22).
- Pendências: 112 `SEC-TEST-*` completos, pentest externo, DAST/SAST/SCA formal, SBOM, teste de 25 clientes WS simultâneos, DR/restore formal e revisão jurídica/DPO (SEC-GAP-09).
- Backup/restore: procedimento documentado em `docs/RUNBOOK.md`; drill real não executado.

## 5. Performance

- Benchmark local (`local-benchmark.json`): fórmula simples p95 baixo (ver arquivo), busca em 2.000 documentos, leitura de página com 20 blocos e criação de bloco; ambiente não é o de referência `PER-AC-002`.
- Pendente: k6, perfis Medium/Large/Extreme, 24h soak, stress/spike, backpressure, escalabilidade horizontal, queries 250k rows.

## 6. Acessibilidade e identidade visual

- Lume DS próprio com tokens semânticos claro/escuro/alto contraste; nenhum ativo proprietário do Notion; `check-contrast.ts` aprovou 11 pares críticos.
- HTML semântico, skip link, foco visível, aria-labels, redução de movimento, layout responsivo mobile 390×844.
- **Executado no browser (Playwright + axe-core):** WCAG 2.2 AA sem violações críticas/sérias em login, home, editor, database, styleguide, settings, IA e admin; navegação por teclado, skip link, alvos de toque ≥24px, foco visível e `prefers-reduced-motion`; baseline visual de login/styleguide/editor/database em claro/escuro/alto contraste e editor mobile; prints em `docs/screenshots/`.
- Pendente: auditoria manual com leitor de tela, zoom 200%/RTL, matriz completa de 36 componentes/16 estados, demais views e breakpoints 480–1536, validação visual/legal manual de identidade.

## 7. Waivers e itens N/A/BLOCKED

- `FUN-095` (cliente de e-mail standalone): **NOT APPLICABLE** por decisão de escopo (DEF-013); conector Gmail condicional implementado.
- **Nenhum waiver foi usado para esconder falha de implementação.** Itens não verificados permanecem explicitamente não verificados.
- `BLOCKED` por ambiente/credenciais: builds nativos Electron/Android/iOS (sem toolchain), benchmarks de referência/k6 (sem ambiente qualificado), integrações/IA live (sem credenciais), IdP SSO externo real (testado com IdP de teste), pentest/DAST externo e DR drill. (Chromium/Playwright/axe foram instalados localmente e executados.)

## 8. Como reproduzir

```bash
pnpm install --allow-build=esbuild
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm exec tsx scripts/validate-openapi.ts
pnpm exec tsx scripts/check-contrast.ts
pnpm exec tsx scripts/bench.ts
pnpm exec playwright install chromium
pnpm test:e2e
node scripts/capture-screenshots.mjs  # com servidor em LUME_SCREENSHOT_URL ou padrão :8797
LUME_DATA_DIR=/tmp/lume-evidence pnpm db:migrate && LUME_DATA_DIR=/tmp/lume-evidence pnpm db:seed
```
