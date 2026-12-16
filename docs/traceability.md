# Rastreabilidade — FUN → código → testes → evidência

Gerado em 2026-12-16 a partir do catálogo de 156 casos `VFY-TC-*` (blueprint somente leitura).
Status possíveis: `CONFORMANT (escopo automatizado)`, `PARTIALLY CONFORMANT`, `NOT VERIFIED`.
**Nenhum caso é declarado CONFORMANT globalmente sem execução na build candidata com todos os critérios do blueprint.**

## 1. Cobertura FUN → módulos → testes

| FUN | Implementação principal | Testes/evidências |
| --- | --- | --- |
| FUN-001..009 | server/modules/workspaces.ts, auth.ts, core/plans.ts (open source), modules/productivity.ts | api.test.ts (VFY-TC-043); SEC-TEST-097/098; billing removido por ADR-0001 |
| FUN-010..033 | server/modules/pages.ts, collab.ts, services/pageService.ts, web EditorPage.tsx, core/blocks.ts | core VFY-TC-013/022/026; server VFY-TC-026/027/033/044/046/051/154; E2E automatizado parcial |
| FUN-034..057 | server/modules/databases.ts, services/databaseService.ts, web DatabasePage.tsx, core/database.ts | core VFY-TC-010/011/012/023; server VFY-TC-031/036/048/049/050/057/147/148 |
| FUN-058..064 | packages/core/src/formula/* | core VFY-TC-001..006; server VFY-TC-048 |
| FUN-065..072 | server/modules/collab.ts, lib/realtime.ts, routes /blocks/batch, web EditorPage.tsx | api VFY-TC-137/140; presence WS implementado; testes 138/139/141..144 parciais |
| FUN-073..074 | server/modules/search.ts, core/search.ts, web SearchPage.tsx | core VFY-TC-016; server VFY-TC-016/034; Command Search UI |
| FUN-075..081 | core/permissions.ts, server/lib/access.ts, modules/pages.ts (access), workspaces.ts | core VFY-TC-007..009; server VFY-TC-100..103 (SEC-TEST-100/101/102) |
| FUN-082..089 | server/modules/admin.ts, web AdminPage.tsx | server VFY-TC-038/062/099; audit hash chain, SSO/SCIM/domínio/legal hold/retenção/sessões |
| FUN-090..098 | server/modules/automations.ts, productivity.ts, services/automationRunner.ts, jobs.ts; web AutomationsPage/CalendarPage/Inbox/Templates; apps/clipper | server VFY-TC-017/021/054/056/057/093/094; FUN-095 N/A (standalone), conector Gmail via IA |
| FUN-099..110 | server/modules/ai.ts, services/aiService.ts, developer.ts (/mcp), web AiPage.tsx | server VFY-TC-020/059/060/061/107/111; stub determinístico; provedor externo plugável |
| FUN-111..124 | server/modules/publicApi.ts, developer.ts, admin.ts, integrations.ts; packages/sdk; packages/cli; api/openapi.yaml | server VFY-TC-145..156; SDK/CLI typecheck+build; workers/custom blocks/MCP |
| FUN-125..129 | server/modules/integrations.ts, services/jobs.ts; web SettingsPage IntegrationsTab | server VFY-TC-042; adaptadores sandbox + live Slack/GitHub condicionais |
| FUN-130..136 | apps/web (React/Vite/PWA), apps/desktop, apps/mobile, apps/clipper, i18n.ts, styles.css (Lume) | build web/mobile/clipper; checks Electron; auditoria WCAG automatizada de contraste + manual/axe pendentes |

## 2. Catálogo VFY-TC (156 casos)

| ID | Título | Tipo | Prioridade | Status atual | Evidência/nota |
| --- | --- | --- | --- | --- | --- |
| VFY-TC-001 | Parser e precedência de fórmulas | unit | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-002 | Limites de travessia de relações, profundidade e ciclos | unit | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-003 | Fórmula somente leitura, tipagem e isolamento de erros | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-004 | Funções nativas, aliases e catálogo oficial de 88 funções | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-005 | Vazios, nulos, coerção e indexação de listas | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-006 | Rollups, agregações e semântica de datas/fusos | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-007 | Precedência de permissões, herança e unlink | unit | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-008 | Teamspaces, grupos, guests e restricted members | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-009 | Capabilities de conexão, PAT e escopos OAuth | unit | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-010 | AST de filtros, sorts, agrupamento e cálculos | unit | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-011 | Validação de tipos de propriedade e valores de database | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-012 | Relações bidirecionais, auto-relação, limites e rollups | unit | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-013 | Modelo de blocos, rich text e containers | unit | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-014 | Ciclo de vida de página: criar, mover, duplicar, bloquear, lixeira e restaurar | unit | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-015 | Comentários, threads, menções, reações e sugestões | unit | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-016 | Ranking, filtros e filtragem por ACL na busca | unit | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-017 | Mapeamento e validação de importação/exportação | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-018 | Negociação de versão e normalização de erros da API | unit | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-019 | Assinatura HMAC, timestamp e replay de webhooks | unit | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-020 | Agentes, skills, ferramentas e créditos: validação de contratos | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-021 | Automações, botões e lembretes: regras e prevenção de loops | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-022 | Validação de mídia, embeds, URLs e segurança de entrada | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-023 | Configuração e validação de views por tipo | unit | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-024 | Tokens, sessões, MFA e validação de autenticação | unit | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-025 | DDL baseline, PKs, RLS forçada e FKs compostas por tenant | integration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-026 | Ordenação fracionária de blocos e rebalanceamento | integration | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-027 | Leitura de página com 2.000 blocos, exclusão em cascata e movimentação atômica | integration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-028 | Synced blocks, child_page único e constraints de containers | integration | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-029 | Upload de arquivos: dedup, expiração, multipart, antivírus e URL assinada | integration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-030 | Limite concorrente de relação dual e recálculo de rollup | integration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-031 | Tradução segura de filtros, limite de 10.000 resultados e planos indexados | integration | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-032 | Idempotência, outbox transacional e consumo exactly-once de efeitos | integration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-033 | Versionamento de página, snapshots, retenção, diff e restauração | integration | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-034 | Busca indexada com ACL assíncrona, retomada de importação e round-trip de exportação | integration | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-035 | Backup/PITR, migração expand-contract e consistência de réplica/cache | integration | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-036 | CRUD de database/data source/registros e templates via API | integration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-037 | Dispatcher de webhooks: retries, backoff, DLQ, rotação e replay | integration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-038 | Auditoria, SIEM, legal hold e relatórios administrativos | integration | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-039 | Markdown v2, Views API e jobs assíncronos de arquivos/IA | integration | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-040 | OAuth 2.1/PKCE, PAT, service tokens e revogação | integration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-041 | Serviços de domínio e projeções: eventos, cache de permissão e invalidação | integration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-042 | Integrações externas com provedores mockados (Slack, Google, GitHub, Microsoft, Calendar, MCP) | integration | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-043 | Onboarding: criar workspace, convidar membro e guest, papéis e switcher | e2e | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-044 | Criar página/subpágina, inserir blocos via slash, formatar e navegar por breadcrumb/TOC | e2e | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-045 | Manipulação de blocos: seleção, arraste, duplicar, transformar, colunas, synced block e tabela simples | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-046 | Metadados de página, bloqueio, duplicação, movimentação e lixeira/restauração | e2e | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-047 | Criar database inline/full-page, data sources, propriedades, registros, templates e sub-itens | e2e | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-048 | Relation, rollup e fórmula em database com travessia de relação | e2e | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-049 | Views: table, board, gallery, list, calendar, timeline, chart, map, dashboard e form | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-050 | Filtros, sorts, agrupamento, cálculos e linked databases | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-051 | Compartilhamento: usuário, grupo, teamspace, link público e publicação de Site | e2e | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-052 | Colaboração em tempo real, presença, sugestões, comentários e edição offline | e2e | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-053 | Busca global, escopos, filtros, recentes e Command Search | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-054 | Importação e exportação de formatos e round-trip de workspace | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-055 | Histórico de versões, diff, restauração e lixeira/archived | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-056 | Templates de página/database e Marketplace | e2e | P2 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-057 | Notificações, inbox, follows e lembretes | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-058 | Automações, botões e formulários ponta a ponta | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-059 | IA: escrita, chat/Q&A com citações, autofill e conectores (provedor mockado) | e2e | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-060 | Custom Agents, skills, Notion MCP, External Agents e controles de créditos | e2e | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-061 | Notetaker e Meeting Notes com consentimento, transcrição mockada e permissões | e2e | P2 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-062 | Enterprise admin: SSO/SAML, SCIM, domínio, audit log, retenção e legal hold | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-063 | Developer platform: API REST, OAuth, webhooks, upload, Markdown v2 e Views API | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-064 | Workers, Custom Blocks, CLI/SDK e sandbox de extensibilidade | e2e | P2 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-065 | Notion Calendar, Web Clipper, integrações e deep links | e2e | P2 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-066 | Cross-platform: web/desktop/mobile, offline, localização, acessibilidade e troca de conta | e2e | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-067 | Design tokens, temas claro/escuro/alto contraste e contraste | visual-regression | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-068 | Baseline visual dos componentes de formulário e ações (36 componentes) | visual-regression | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-069 | Overlays e menus: layout, foco preso e estados de erro | visual-regression | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-070 | Views de database: baseline desktop de table/board/gallery/list/calendar/timeline | visual-regression | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-071 | Shell, sidebar, topbar, editor de página/blocos e navegação | visual-regression | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-072 | Matriz de 16 estados de UI e feedback de interação | visual-regression | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-073 | Responsividade: breakpoints 0/480/768/1024/1280/1536 e adaptação mobile | visual-regression | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-074 | Acessibilidade visual e de interação: foco, contraste, teclado, alvos e movimento | visual-regression | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-075 | Interações do editor: slash menu, toolbar, seleção, drag handles e redimensionamento | visual-regression | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-076 | Estados de página/rota: login, onboarding, home/inbox, settings, permissões, templates, IA, admin, lixeira e apresentação | visual-regression | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-077 | Navegação: sidebar, breadcrumbs, deep links, history, command palette e atalhos | visual-regression | P2 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-078 | Auditoria de identidade visual própria e ausência de ativos proprietários | visual-regression | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-079 | Web Vitals desktop em rotas principais | performance | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-080 | Web Vitals mobile (4G, mid-tier) | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-081 | Interação do editor: digitação, scroll, slash menu e renderização de página longa | performance | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-082 | Save latency, autosave e durabilidade sob falha/failover | performance | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-083 | Latência e erro de leitura/escrita/listagem da API sob carga | performance | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-084 | Queries de database em volume: filtros, sorts, grouping, paginação e limites | performance | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-085 | Relations, rollups e fórmulas em views e em lote | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-086 | Busca: latência, Command Search e frescor do índice | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-087 | Colaboração em tempo real: propagação, convergência e sala quente | performance | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-088 | Presença, reconexão, fila offline e storm de 10k clientes | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-089 | Upload e download de arquivos: direto, multi-part e CDN | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-090 | Importação, exportação e operações em lote | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-091 | Notificações e webhooks: latência, retries e sucesso em 24 h | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-092 | Operações de IA e automações: overhead, streaming e isolamento de falha | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-093 | Rate limits, 429/529, Retry-After e fairness entre tenants | performance | P0 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-094 | Envelope de recursos: CPU, memória, GC, rede, IOPS, pools e cache | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-095 | Escalabilidade horizontal, spike e autoscaling | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-096 | Soak 24 h, stress/backpressure, recuperação de DR e plano de capacidade | performance | P1 | NOT VERIFIED | Requer ferramenta/ambiente não disponível (browser/axe/k6/ambiente de referência/DR) |
| VFY-TC-097 | Política de senha, registro, MFA, sessão e recuperação de conta | security | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-098 | Credential stuffing, brute force, rate limits e anti-enumeração | security | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-099 | SSO/SAML, OIDC, SCIM, domínio e recuperação de admin (break-glass) | security | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-100 | RBAC de workspace, teamspaces, níveis de conteúdo, herança e precedência | security | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-101 | Guests, public links, Sites e publicação: exposição controlada | security | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-102 | IDOR/BOLA/BFLA e capabilities: varredura de endpoints e recursos | security | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-103 | Isolamento multi-tenant CT-01..CT-14 e canary scan | security | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-104 | Uploads e arquivos: validação, malware, path traversal, URL assinada e XSS de arquivo | security | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-105 | XSS, CSP, CSRF, clickjacking e sanitização de HTML/Markdown | security | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-106 | SSRF, open redirect, injeção, deserialização e sandbox de fórmulas | security | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-107 | API: autenticação, schema, idempotência, mass assignment, CORS e rate limits | security | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-108 | OAuth 2.1/PKCE, consentimento, redirect, refresh e service tokens | security | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-109 | Webhooks: HMAC, replay, SSRF, retries/DLQ e segurança de payload | security | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-110 | Realtime: autorização por operação, revogação, CSWSH, flood e offline replay | security | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-111 | IA: prompt injection direta/indireta e permission-aware retrieval | security | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-112 | Agentes: grants explícitos, confirmação humana, créditos, DLP e saída de IA | security | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-113 | Workers, Custom Blocks e supply chain: isolamento, segredos e integridade de build | security | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-114 | Auditoria, legal hold, residência de dados, KMS, DPO/LGPD e resposta a incidentes | security | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-115 | Edição offline, fila persistente e reconexão sem perda/duplicidade | reliability | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-116 | Queda de conexão durante edição, presença e sessão colaborativa | reliability | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-117 | Degradação graciosa com subsistemas não críticos fora | reliability | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-118 | Timeouts, retries, circuit breaker, backpressure e Retry-After | reliability | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-119 | Backup, PITR e restauração de amostra com verificação de integridade | reliability | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-120 | Failover e failback regional, fencing e split-brain | reliability | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-121 | Filas, DLQ, poison messages e reentrega de webhooks/notificações | reliability | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-122 | Caos multi-falha e recuperação de desastre combinada | reliability | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-123 | Noisy neighbor: quotas, rate limits e isolamento de pool entre tenants | reliability | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-124 | Durabilidade de edições confirmadas em falhas e restauração transacional | reliability | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-125 | Exclusão, retenção, restauração e legal hold sob falha de job | reliability | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-126 | Observabilidade, alertas de burn rate, redaction e integridade de auditoria | reliability | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-127 | Schema, chaves, RLS e integridade referencial entre tenants e entidades | data-integrity | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-128 | Ordenação fracionária, árvore de blocos, lixeira e restauração com IDs preservados | data-integrity | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-129 | Containers, synced blocks, tabela simples e relação página↔bloco child_page | data-integrity | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-130 | File objects: deduplicação, ciclo de vida, retenção e integridade de blob | data-integrity | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-131 | Propriedades dinâmicas, relations, rollups e fórmulas: consistência e recálculo | data-integrity | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-132 | Tradução de queries, índices, planos e limites de paginação/resultados | data-integrity | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-133 | Transações, idempotência, sagas e outbox: consistência em falhas | data-integrity | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-134 | Versionamento, histórico, snapshots, retenção e restauração | data-integrity | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-135 | Busca e projeções: ACL, frescor, retomada e consistência eventual | data-integrity | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-136 | Backup/PITR, migração de schema, import/export e consistência entre réplicas | data-integrity | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-137 | Edição concorrente no mesmo bloco: convergência e ordem de operações | collaboration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-138 | Múltiplos editores, presença e cursores com 25 clientes simultâneos | collaboration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-139 | Edições concorrentes em database: células, propriedades e estrutura | collaboration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-140 | Operações offline fora de ordem, conflitos e reconciliação | collaboration | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-141 | Revogação de permissão em sessão ativa: kick, denies e leitura pós-revogação | collaboration | P0 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-142 | Sugestões concorrentes e aceite/rejeição por múltiplos revisores | collaboration | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-143 | Comentários, threads e reações em tempo real com concorrência | collaboration | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-144 | Sincronização entre clientes web, desktop e mobile com o mesmo workspace | collaboration | P1 | PARTIALLY CONFORMANT | Implementação existe; cobertura automatizada parcial/incompleta |
| VFY-TC-145 | Validação do artefato OpenAPI 3.1 e cobertura de operações | conformance | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-146 | Objetos e operações da API pública: mapeamento e subconjunto compatível | conformance | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-147 | Paginação por cursor, limites de page_size e erros de cursor | conformance | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-148 | Filters, sorts e query de data source: AST, operadores e limite de 10.000 | conformance | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-149 | Catálogo de erros, RFC 9457, status HTTP e request_id | conformance | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-150 | Idempotência, ETag/If-Match, 412/428 e concorrência otimista | conformance | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-151 | Matriz de autenticação, escopos, capabilities e tenant da API | conformance | P0 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-152 | OAuth público: authorize/token/introspect/revoke e compatibilidade | conformance | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-153 | Webhooks API: assinaturas, envelopes, eventos, verificação e replay | conformance | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-154 | Realtime API: WebSocket/SSE, canais, resume, presença e reconexão | conformance | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-155 | Versionamento da API: 2025-09-03, 2026-03-11, 2026-12-01 e headers inválidos | conformance | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
| VFY-TC-156 | Markdown v2, Files API, Views API, jobs assíncronos e SDK/CLI | conformance | P1 | CONFORMANT (escopo automatizado) | vitest 99/99 — evidence/onda-5/v1.0.0-candidate/vitest-results.json |
