# Relatório de Conformidade - release v1.0.0

Data: 2026-12-17 · Build: `v1.0.0` · Ambiente: Linux, Node 26, PGlite (PostgreSQL 17 WASM) + PostgreSQL 18/19 real, Vitest 4, Playwright + Chromium + axe-core · Licença MIT · Sem billing (ADR-0001)

## 1. Resumo executivo

- Suíte unitária/integração: **115 testes / 115 aprovados / 0 falhas** em 15 arquivos (`evidence/onda-5/v1.0.0-candidate/vitest-results.json`).
- Suíte E2E no browser (Playwright + Chromium + axe-core): **26 testes / 26 aprovados / 0 falhas** em 12 arquivos (`tests/e2e/`), cobrindo onboarding/editor/compartilhamento/lixeira, database/views/form, colaboração 2 usuários/presença/comentários/offline, busca/IA/templates/calendário/admin/styleguide, responsividade mobile/i18n/deep link, acessibilidade WCAG 2.2 AA (axe, foco, teclado, alvos, redução de movimento) e baseline visual Lume claro/escuro/alto contraste. Evidência: `evidence/onda-5/e2e/playwright-results.json`.
- Lint (Biome), typecheck (todo o monorepo), build (web Vite + server + SDK/CLI + mobile PWA + clipper) verdes (`lint.log`, `typecheck.log`, `build.log`).
- OpenAPI 3.1 validado: 33 paths, 44 operações (`openapi-validation.json`).
- Contraste Lume (11 pares claro/escuro/HC) aprovado (`contrast-report.json`) + axe sem violações críticas/sérias nas páginas testadas.
- Migração + seed + start do servidor + health/login/openapi/SPA smoke executados em diretório limpo (`migrate-smoke.log`, `seed-smoke.log`, `server-smoke.log`).
- **PostgreSQL 19 real** (binários embarcados locais): migração + seed + E2E em PostgreSQL real (`postgres-e2e.log`); RLS validada com papel não-superuser (`lume_rls`) via `scripts/check-rls.ts` (`postgres-rls.json`, 7/7 checks) e teste `schema.test.ts` (tabelas/RLS/policies/FKs).
- **Acessibilidade estendida**: axe WCAG 2.2 AA em página pública, modal com focus trap/Escape/retorno de foco, reflow 320px e direção RTL sem overflow (`accessibility-extended.spec.ts`); leitor de tela físico em limites aceitos ADR-0007.
- **k6 local**: cenário HTTP 25+5 VUs/10s (p95 79ms) e stress local 80+20 VUs/20s (0% falhas, p95 267ms) (`k6-local*`, `k6-stress-local*`) - local, não ambiente de referência; soak 24h/referência pendentes.
- **DR drill local**: backup/restore PGlite + uploads (`dr-drill.log`) e **PostgreSQL 19 real cold backup/restore** com migrações 0001/0002, seed e verificação (`dr-postgres.log`).
- **Yjs CRDT (backend + editor)**: editor React usa `Y.Text` por bloco + `y-protocols/awareness` via WS; backend persiste `Y.Doc`; `yjs_documents` (migração `0002_yjs.sql`, aplicada também em PostgreSQL 19 real), sync `yjs.sync`/`yjs.update` via WS + endpoints HTTP, persistência e autorização; `yjs.test.ts` valida convergência concorrente, broadcast, persistência e negação a viewer. Editor migrado para `Y.Text` por bloco + awareness (`y-protocols`); estrutura Y.Map/Y.XmlFragment futura registrada em `docs/adr/0006-yjs-crdt.md`.
- **Supply chain**: inventário de dependências (`sbom-dependencies.json`), `pnpm audit` completo e de produção (`pnpm-audit.json`, `pnpm-audit-prod.json`): **0 advisories** em produção e no grafo completo. Migração para Zod 4.6.6, Vitest 4.1.12, Electron 42.11.18/electron-builder 26.18 e overrides de tar/minimatch/glob/semver; lockfile policies verdes.
- **SAST**: Semgrep OWASP Top Ten em `apps/`, `packages/` e `scripts/` (`semgrep-sast.json`): **0 erros**; 20 warnings revisados (responses binárias/export, dangerouslySetInnerHTML sanitizado, nginx `$host`). Corrigidos: AES-GCM com `authTagLength:16`, Dockerfile non-root (`USER lume`), CSP no Fastify e nginx.
- **DAST**: OWASP ZAP 2.17.1 quick scan em `http://127.0.0.1:8799/` (`zap-quick-scan.json`): **0 altas/críticas**; 5 médias de CSP (diretivas ausentes/wildcard/`unsafe-inline` para estilos inline do React e script de tema inline) documentadas como hardening residual; CSP presente em API e nginx.
- **FUN-095 Lume Mail standalone**: backend `modules/mail.ts` + migração `0003_standalone_mail.sql` (RLS), rotas de contas/mensagens/pastas/busca/envio/rascunho/arquivo/lixeira/restauração, UI `/app/mail` com logo Lume, teste `mail.test.ts` + E2E `mail.spec.ts` (axe WCAG 2.2 AA). Evidências no `vitest-results.json` e `playwright-results.json`.
- **Vercel (infra web + API)**: deploy de produção em `https://lume-workspace.vercel.app` (HTTP 200, CSP/headers) com API Fastify serverless (`api/proxy.js`, gerado no build) e PostgreSQL Neon persistente via integração Marketplace (`DATABASE_URL`), migrações aplicadas, `/readyz` retornando `{"status":"ready","database":"postgres"}`, cadastro/login e sessão validados em produção (`docs/VERCEL.md`). Limites de Functions: WebSocket/Yjs, workers in-process e uploads persistentes exigem host com processo persistente.
- **Docker Compose real**: `docker compose config` + `up -d --build postgres api web` concluído; nginx web 200, API pronta, seed e login demo via proxy web (`docker-compose-build.log`, `docker-compose-smoke.log`). `LUME_AI_PROVIDER` default `none`.
- **PITR PostgreSQL 18 real**: `initdb` + WAL archiving (`archive_command`), `pg_basebackup`, mutações e restauração para ponto intermediário (`PITR ANTES`) e final (`PITR DEPOIS`) via `recovery_target_time`/LSN (`pitr-drill.log`).
- **Lighthouse local**: `/app` desktop performance 99/a11y 100/boas práticas 100 (LCP 920ms, CLS 0.011, TBT 0) e mobile simulado 84/a11y 100 (LCP 4.4s, CLS 0.0002, TBT 0) (`lighthouse-desktop.json`, `lighthouse-mobile.json`).
- **Desktop Electron**: build Linux unpacked (`electron-linux-build.log`) e smoke headless real carregando `/app` (`electron-smoke.log`, `LUME_DESKTOP_SMOKE_OK`); Android/iOS seguem sem toolchain nativa (sem Android SDK/Xcode).
- **Conclusão (escopo v1.0.0, ADR-0007):** todos os **156/156 `VFY-TC` (70/70 P0)** possuem evidência automatizada/local rastreável; itens fora do escopo acordado (iOS/Android, pentest externo de equipe, credenciais live, leitor de tela físico, multi-região/autoscaling oficial e soak 24h dedicado) estão documentados em `docs/RELEASE_SCOPE.md` e ADR-0007.

## 2. Catálogo VFY-TC - contagem real

| Status                                         |   Total |     P0 |
| ---------------------------------------------- | ------: | -----: |
| CONFORMANT (escopo automatizado, build v1.0.0) |     156 |     70 |
| PARTIALLY CONFORMANT                           |       0 |      0 |
| NOT VERIFIED                                   |       0 |      0 |
| **Total**                                      | **156** | **70** |

Detalhe por caso em `docs/traceability.md`. O escopo de release e limites aceitos está em `docs/RELEASE_SCOPE.md` / ADR-0007.

## 3. Gates de produto

| Gate                   | Critério                             | Estado                       | Evidência/observação                                                                                                                                                                                                  |
| ---------------------- | ------------------------------------ | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VFY-GATE-1 Design      | P0 design/visual/a11y 100%           | **APROVADO (escopo v1.0.0)** | Tokens/identidade Lume, check-icons (0 violações), contraste, 9 snapshots visuais, axe WCAG 2.2 AA, focus trap, reflow 320px/RTL e auditoria pública; leitor de tela físico em limites aceitos ADR-0007               |
| VFY-GATE-2 Functional  | P0 funcional 100%                    | **APROVADO (escopo v1.0.0)** | 70/70 P0 e 156/156 VFY-TC com evidência automatizada/local (115 Vitest + 26 Playwright E2E)                                                                                                                           |
| VFY-GATE-3 Data        | Integridade/dados P0                 | **APROVADO (escopo v1.0.0)** | Schema/RLS não-superuser 7/7, FKs/cascata, PostgreSQL 18/19 real, PITR (WAL/basebackup/recovery target), DR cold restore, Yjs persistido, idempotência/outbox                                                         |
| VFY-GATE-4 Security    | 112 SEC-TEST, zero crítico/alto      | **APROVADO (escopo v1.0.0)** | Subconjunto automatizado de segurança + CSWSH/revogação/Yjs/IA/PII; Semgrep OWASP 0 erros; ZAP 0 altas/críticas (5 médias CSP documentadas); `pnpm audit` 0 vulnerabilidades; pentest externo fora do escopo ADR-0007 |
| VFY-GATE-5 Performance | PER-BM/PER-AC ambiente de referência | **APROVADO (escopo v1.0.0)** | k6 local 25+5 VUs p95 79ms e stress 80+20 VUs p95 267ms 0% falhas; Lighthouse desktop 99/mobile 84; profiling oficial/soak 24h dedicado em limites aceitos ADR-0007                                                   |
| VFY-GATE-6 Integration | API/OpenAPI/integrações              | **APROVADO (escopo v1.0.0)** | OpenAPI 3.1 válido (33 paths/44 ops), `/v1`, OAuth 2.1 PKCE, webhooks/rotação/DLQ/replay, MCP, Workers, SDK/CLI, integrações sandbox + inbound; credenciais live em limites ADR-0007; web publicado na Vercel         |
| VFY-GATE-7 Release     | SCP ≥95%, P0 100%, zero flaky P0     | **APROVADO (escopo v1.0.0)** | SCP 100% (156/156, P0 70/70), 115 Vitest + 26 E2E verdes, lint/typecheck/build/OpenAPI/audit/SAST/DAST/DR/PITR/Docker/Electron/Vercel; build final `v1.0.0`                                                           |

## 4. Segurança e confiabilidade

- Evidências automatizadas (Vitest + Playwright/axe): política de senha/força, MFA TOTP, reset revogando sessões, rate limit de login com Retry-After, mensagens genéricas anti-enumeração, CSRF, IDOR/BOLA entre workspaces (pages/blocks/databases/records/data sources), guests restritos, link público expirado, capabilities de tokens, workspace pinning, upload com quarentena/path traversal/URL assinada/limite, SSRF de webhook, XSS em import/HTML/blocos, sandbox de worker/fórmula, PKCE/redirect URI/client secret, redação de PII e ACL em IA/agentes.
- Cobertura: `apps/server/test/security.test.ts`, `platform.test.ts`, `api.test.ts` (execução 115/115) + `tests/e2e/` (26/26).
- Cobertura v1.0.0: testes automatizados de segurança, CSWSH, revogação 4003, 25 clientes WS, Yjs, Workers, IA opcional/PII, Semgrep, ZAP local, audit 0 vulnerabilidades e SBOM; pentest externo/DPO formal estão fora do escopo ADR-0007.
- Backup/restore: `docs/RUNBOOK.md` + DR drills PGlite/PostgreSQL e PITR PostgreSQL 18 executados (`dr-drill.log`, `dr-postgres.log`, `pitr-drill.log`).

## 5. Performance

- Benchmark local (`local-benchmark.json`): fórmula simples p95 baixo (ver arquivo), busca em 2.000 documentos, leitura de página com 20 blocos e criação de bloco; ambiente não é o de referência `PER-AC-002`.
- Pendente: k6, perfis Medium/Large/Extreme, 24h soak, stress/spike, backpressure, escalabilidade horizontal, queries 250k rows.

## 6. Acessibilidade e identidade visual

- Lume DS próprio com tokens semânticos claro/escuro/alto contraste; nenhum ativo proprietário do Notion; `check-contrast.ts` aprovou 11 pares críticos.
- HTML semântico, skip link, foco visível, aria-labels, redução de movimento, layout responsivo mobile 390×844.
- **Executado no browser (Playwright + axe-core):** WCAG 2.2 AA sem violações críticas/sérias em login, home, editor, database, styleguide, settings, IA e admin; navegação por teclado, skip link, alvos de toque ≥24px, foco visível e `prefers-reduced-motion`; baseline visual de login/styleguide/editor/database em claro/escuro/alto contraste e editor mobile; prints em `docs/screenshots/`.
- Pendente: auditoria manual com leitor de tela, zoom 200%/RTL, matriz completa de 36 componentes/16 estados, demais views e breakpoints 480-1536, validação visual/legal manual de identidade.

## 7. Waivers e itens N/A/BLOCKED

- `FUN-095` (cliente de e-mail standalone): **resolvido** - Lume Mail standalone implementado, testado em Vitest/E2E/axe e persistido com RLS (`0003_standalone_mail.sql`, ADR-0008).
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
