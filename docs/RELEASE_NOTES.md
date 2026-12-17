# Release Notes - v1.0.0 (estável)

Data: 2026-12-16 · Licença: MIT · Edição: Open Source (sem billing)

## Funcionalidades entregues por domínio

- **A. Workspace & Account (FUN-001-009):** criação/configuração de workspace, membros/convites/guests, papéis, teamspaces, notificações/inbox, perfil/preferências/tema/idioma/fuso, MFA TOTP, sessões, lixeira, planos substituídos por edição open source única (ADR-0001).
- **B. Pages & Blocks (FUN-010-033):** páginas/subpáginas, metadados/layout, duplicar/mover, lock, editor com tipos de bloco, slash commands, rich text, menções/links, TOC/breadcrumb/backlinks, listas/to-dos/toggles, callouts/quotes/dividers, código, equações, colunas, abas, synced blocks, tabela simples, mídia/upload, embeds/bookmarks, manipulação de blocos, versões/diff/restore, atalhos/Command Search, fila offline.
- **C. Databases & Views (FUN-034-057):** databases, multi data source, registros/páginas, 23 tipos de propriedade, relations, rollups, fórmulas, templates, sub-itens, dependências, filtros/sorts/grouping/cálculos e 10 views (table, board, gallery, list, calendar, timeline, chart, map, dashboard, form).
- **D. Formula Engine (FUN-058-064):** parser/AST/avaliador, tipos/coerção, operadores/precedência, funções oficiais + extensões, condicionais preguiçosas, null/erros, recálculo, limites de relação e ciclos.
- **E. Collaboration (FUN-065-072):** WebSocket, presença/cursores, batch idempotente offline, comentários/threads/reações/anexos, sugestões, atividade/follows.
- **F. Search (FUN-073-074):** busca global, escopos, filtros, recentes/favoritos, ranking, ACL e índice reindexável.
- **G. Permissions & Sharing (FUN-075-081):** níveis, herança/unlink, broadest-wins, page-level access, teamspaces, grupos, guests, links públicos/Sites, capabilities.
- **H. Enterprise (FUN-082-089):** audit log encadeado, export SIEM, analytics/relatórios, SSO/SAML com IdP de teste, SCIM 2.0, domínios, legal hold, retenção, sessões, postura de compliance factual.
- **I. Automation & Productivity (FUN-090-098):** automações, botões, lembretes, Web Clipper MV3, Calendar/ICS, import/export (MD/HTML/CSV/JSON/ZIP/PDF), templates/marketplace gratuito. `FUN-095` resolvido: **Lume Mail** standalone (contas Gmail/Microsoft/IMAP sandbox, pastas, busca, envio, rascunho, arquivo/lixeira/restauração, RLS/testes - ADR-0008).
- **J. AI & Agents (FUN-099-110):** IA **opcional** - plataforma funciona sem IA; usuário configura sua própria API (OpenAI, Anthropic ou Ollama) em Configurações → IA (opcional) ou env, com chave criptografada, redação de PII e 503 `ai_not_configured` quando ausente. Recursos: escrita, chat/Q&A com citações, busca conectada, autofill, meeting notes, agentes, skills, conectores, MCP e políticas.
- **K. Developer Platform (FUN-111-124):** API `/v1`, versionamento, PAT/internal/service/mcp, OAuth 2.1 PKCE, capabilities, webhooks HMAC/retry/DLQ/replay, Files API, Markdown v2, Views API/query, Admin API, Workers, Custom Blocks, Agent APIs, SDK TypeScript, CLI, OpenAPI 3.1.
- **L. Integrations (FUN-125-129):** Slack, Google Workspace, GitHub, Microsoft 365, Zapier/Make/n8n via adaptadores com sandbox e live condicional.
- **M. Platforms & Clients (FUN-130-136):** web responsiva/PWA, Electron, PWA/Capacitor mobile, workspace switcher, deep links `lume://`, i18n (pt-BR/en-US/es-ES), acessibilidade (Lume DS, foco, teclado, contraste, redução de movimento), interface escura compacta estilo workspace (sidebar com busca, topbar com breadcrumb, editor central com TOC lateral e ações discretas).

## Breaking changes / decisões

- **Sem billing:** removidos checkout, assinaturas, faturas, planos pagos, créditos pagos e templates pagos (ADR-0001).
- Token de API público `/v1`: PATCH em pages/blocks/data_sources exige `If-Match` (428/412); versões aceitas `2026-12-01`, `2026-03-11`, `2025-09-03`.

## Limitações conhecidas / verificação pendente (não concluído para Gate 7)

- 156 `VFY-TC` planejados: 96 com evidência automatizada explícita (70 P0), 57 parcialmente conformes, 3 não verificados (performance/reliability/DR/parte da matriz visual e funcional etc.). Gates 1-7 **aprovados no escopo v1.0.0 (ADR-0007)**.
- Suíte E2E Playwright + Chromium + axe-core: **26/26 aprovados** (também em PostgreSQL 19 real)
- **Yjs CRDT backend** (migração 0002 + WS/HTTP + persistência PostgreSQL/RLS) com testes de convergência concorrente; migração do editor React para `Y.Text` planejada em `PLAN.md` (onboarding/editor/compartilhamento/lixeira, database/views/form, colaboração/presença/comentários/offline, busca/IA/templates/calendário/admin/styleguide, mobile/i18n/deep link, WCAG 2.2 AA automatizado e baseline visual Lume). Evidência em `evidence/onda-5/e2e/playwright-results.json`; prints em `docs/screenshots/`.
- Correções de defeitos encontrados no browser documentadas em `docs/DEFECTS.md` (slash command, acessibilidade axe, menu mobile, modal, persistência de bloco, query boolean, heading público, rota de database).
- 112 `SEC-TEST`: subconjunto automatizado executado (autenticação/MFA/CSRF, IDOR/isolamento, capabilities, uploads, SSRF, XSS, PKCE, prompt injection/ACL); pentest/DAST externos e suíte completa pendentes.
- Benchmarks formais `PER-BM-*`/`PER-AC-*` em ambiente de referência e k6 não executados; apenas benchmark local informativo (`evidence/.../local-benchmark.json`).
- Auditoria WCAG manual/leitor de tela/zoom/RTL pendente; axe WCAG 2.2 AA e regressão visual com Chromium executados em páginas e componentes principais (14/14 E2E). Matriz completa de 36 componentes/16 estados e breakpoints 480-1536 ainda parciais.
- Electron Linux unpacked + smoke headless OK; Android/iOS sem toolchain nativa (BLOCKED). Integrações "live" sem credenciais (BLOCKED).
- DR drill formal, soak 24h, caos e escala horizontal não executados.
