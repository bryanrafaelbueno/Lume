# Lume Workspace — open source, gratuito e sem billing

![Logo Lume](assets/lume-logo.svg)

Alternativa de workspace colaborativo construída de forma independente (Clean Room) a partir do blueprint `notion-clean-room-blueprint/`. Identidade visual própria **Lume Design System**, licença **MIT**, **sem planos pagos, checkout, faturas ou créditos**.

## Destaques

- **Páginas e editor de blocos**: títulos, listas, to-dos, toggles, callout, quote, código, equação, colunas, abas, tabela simples, mídia/upload, embeds/bookmarks, child pages/databases, bloco sincronizado, botão, custom blocks; slash menu, formatação rich text, histórico/versões/diff/restore, lixeira, bloqueio, duplicação, movimentação, backlinks, favoritos, seguidores, presença via WebSocket, fila offline.
- **Databases e 10 views**: data sources múltiplos, 23 tipos de propriedade, relations (simples/dual/auto-relação), rollups (22 funções), fórmulas, templates, sub-itens, dependências, filtros/sorts/grouping/cálculos, views table/board/gallery/list/calendar/timeline/chart/map/dashboard/form, page-level access.
- **Formula Engine**: parser/AST/avaliador, operadores e precedência, catálogo oficial do blueprint + extensões propostas, datas/fusos, listas de ordem superior (`map/filter/find...`), limites de hops/data sources/profundidade e erros tipados.
- **Colaboração**: edição em tempo real (WebSocket), presença/cursores, batch idempotente para offline/reconexão, comentários/threads/reações/anexos, sugestões, activity feed.
- **Busca**: índice assíncrono reconstruível, ranking, filtros/escopos/recentes/favoritos e filtragem por ACL.
- **Permissões**: níveis view/comment/edit/full, herança/unlink, broadest-wins, teamspaces, grupos, guests, restricted, links públicos/Sites com expiração, capabilities de tokens/conexões, RLS no PostgreSQL.
- **Enterprise**: audit log com cadeia de hashes, export SIEM, analytics/relatórios, SSO/SAML (IdP de teste), SCIM 2.0, domínios, legal hold, retenção, sessões, postura de compliance sem alegações falsas de certificação.
- **Automação/produtividade**: automações gatilho→ação com histórico e anti-loop, botões, lembretes, **Lume Mail (cliente de e-mail standalone Gmail/Microsoft/IMAP sandbox com pastas, busca, envio, rascunhos e lixeira)**, Calendar, Web Clipper (MV3), Templates/Marketplace gratuito, import/export (Markdown, HTML, CSV, JSON portável, ZIP, PDF), ICS.
- **IA (opcional)**: escrita, chat/Q&A com citações e recuperação filtrada por ACL, busca conectada, autofill, meeting notes com consentimento, Custom/External Agents, Skills, conectores (inclui Gmail condicional), MCP server e controles de privacidade. A plataforma funciona sem IA; para ativar, o usuário configura sua própria API (OpenAI, Anthropic ou Ollama) em **Configurações → IA (opcional)** ou via variáveis de ambiente — a chave é criptografada em repouso e nunca é exibida depois.
- **Developer Platform**: API `/v1` compatível (pages, blocks, databases, data sources, queries, views, comments, files, markdown, search, users, Admin API), OAuth 2.1 + PKCE, PAT/internal/service/mcp tokens, webhooks HMAC com retries/DLQ/replay, Workers sandbox, Custom Blocks, SDK TypeScript, CLI, OpenAPI 3.1.
- **Integrações**: Slack, Google Workspace, GitHub, Microsoft 365 e Zapier/Make/n8n via adaptadores com modo sandbox e credenciais apenas por variáveis de ambiente.
- **Clientes**: web responsiva/PWA, wrapper Electron, empacotamento Capacitor/PWA, extensão Web Clipper.

## Início rápido (sem Docker, banco embutido)

Requisitos: Node.js 22+ e pnpm 12+. O servidor usa **PGlite** (PostgreSQL 17 real em WASM) quando `DATABASE_URL` não está definido.

```bash
pnpm install --allow-build=esbuild
pnpm db:migrate          # aplica infra/migrations/0001_init.sql em .data/pglite
pnpm db:seed             # cria seed@lume.local / [REDACTED_DEMO_PASSWORD] (workspace lume-demo)
pnpm dev                 # API em http://localhost:8787
pnpm dev:web             # Web em http://localhost:5173 (proxy para a API)
```
Acesse `http://localhost:5173`, entre com `seed@lume.local` / `[REDACTED_DEMO_PASSWORD]` (ou registre uma conta).

## Início rápido com Docker Compose

```bash
cp .env.example .env   # defina LUME_SIGNING_SECRET
docker compose up --build   # web em http://localhost:8080, API em http://localhost:8787
docker compose --profile search up -d opensearch
docker compose --profile events up -d redpanda
```
Serviços: PostgreSQL 16, Redis 7, MinIO (S3), API (migra + inicia), Web (Nginx proxy), perfis opcionais OpenSearch e Redpanda. O adaptador de busca padrão é o índice interno no PostgreSQL; OpenSearch/Redpanda estão provisionados para evolução.

## Comandos

```bash
pnpm lint            # Biome
pnpm typecheck       # TypeScript estrito em todo o monorepo
pnpm test            # Vitest (core + integração/API/segurança com PGlite real)
pnpm build           # web (Vite) + pacotes + mobile PWA
pnpm exec tsx scripts/validate-openapi.ts
pnpm exec tsx scripts/check-contrast.ts
pnpm exec tsx scripts/bench.ts
pnpm exec playwright install chromium   # uma vez
pnpm test:e2e        # Playwright: E2E, axe WCAG 2.2 AA, visual baseline e responsividade
```

## Prints do site

Galeria com capturas reais da aplicação web (claro/escuro/alto contraste/mobile): abra [`docs/screenshots/index.html`](docs/screenshots/index.html) ou regenere com `node scripts/capture-screenshots.mjs` com o servidor local em `:8797`.

## Estrutura

```
apps/server     Fastify + PostgreSQL/PGlite (módulos por domínio, jobs, webhooks, realtime, MCP, OAuth)
apps/web        React + Vite + Lume DS (PWA)
apps/clipper    Extensão Manifest V3
apps/desktop    Wrapper Electron
apps/mobile     Build PWA + configuração Capacitor
packages/core   Domínio puro (fórmula, permissões, databases, filtros, busca, import/export, planos open source)
packages/sdk    SDK TypeScript
packages/cli    CLI `lume`
api/            OpenAPI 3.1 da implementação
infra/          Migrações SQL reversíveis + schema com RLS
docs/           Arquitetura, ADRs, runbook, conformidade, rastreabilidade
evidence/       Relatórios de execução da release final
```

## Limitações conhecidas e status de verificação

- A implementação cobre o escopo funcional descrito, mas a **verificação formal completa** (156 `VFY-TC`, 112 `SEC-TEST`, benchmarks `PER-*` em ambiente de referência, auditoria WCAG manual com leitor de tela/zoom, soak 24h; pentest externo e builds nativos mobile foram excluídos do escopo acordado) **não foi concluída** neste ambiente. Já foram executados 115 testes Vitest, 26 testes E2E Playwright com axe/baseline visual em PGlite e PostgreSQL real, RLS não-superuser, k6/Lighthouse locais, Docker Compose up/seed/login, Electron Linux build/smoke, PITR PostgreSQL 18 real, SAST/DAST/audit (0 vulnerabilidades) e checks de lint/typecheck/build/OpenAPI/contraste/ícones SVG. Veja `docs/CONFORMANCE_REPORT.md`, `IMPLEMENTATION_STATUS.md` e `HANDOFF.md`.
- Por decisão explícita do produto (**ADR-0001**), não há billing/planos pagos/créditos pagos; `FUN-009` foi adaptado para edição open source única e `FUN-109` mantém apenas uso informativo sem paywall. `FUN-095` foi resolvido com o cliente **Lume Mail** standalone (`/app/mail`, contas Gmail/Microsoft/IMAP sandbox, pastas, busca, envio, rascunhos, lixeira/restauração, PostgreSQL/RLS e testes — ADR-0008); o conector Gmail condicional segue via adaptador de IA.
- Integrações externas e IA externa dependem de credenciais por variável de ambiente; sem credenciais rodam em sandbox/stub determinístico. Verificações "live" ficam `BLOCKED` por ausência de credenciais.
- Builds nativos Electron/Android/iOS estão `BLOCKED` pela ausência de toolchain (Electron SDK/Xcode/Android SDK) no ambiente Linux atual; o código e os pipelines estão no repositório. A verificação em navegador real (Chromium headless via Playwright + axe + baseline visual) foi executada localmente.
