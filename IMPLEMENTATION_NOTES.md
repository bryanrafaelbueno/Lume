# Notas de implementação, decisões e lacunas

## Decisões de produto

- **Open source sem billing (ADR-0001, solicitado pelo usuário):** `FUN-009` adaptado para edição única `community` (preço 0, todos os recursos); removidos checkout/assinaturas/faturas/créditos pagos e templates pagos. `GET /api/workspaces/:wid/entitlements` informa a edição. `FUN-109` mantém contadores informativos de uso de IA sem paywall.
- **FUN-095** (cliente standalone de e-mail): resolvido com **Lume Mail** (`/app/mail`), contas Gmail/Microsoft/IMAP sandbox, pastas, busca, envio/rascunho, arquivo/lixeira/restauração, migração `0003_standalone_mail.sql` com RLS, auditoria e testes (ADR-0008). Conector Gmail de IA permanece em `ai_connectors`.

## Arquitetura/implementação

- **Banco:** `pg` para `DATABASE_URL=postgres://...`; PGlite (PostgreSQL 17.5 WASM) embutido como padrão local/teste (ADR-0002). RLS criada para todas as tabelas com `workspace_id` (61 políticas), exceto `templates` que tem política própria para templates públicos. Em PGlite (superuser) a RLS não é imposta pelo SGBD; isolamento garantido por `workspace_id` em todas as consultas e testes cross-tenant; em PostgreSQL real com papel não-superuser as políticas valem.
- **Formula Engine (ADR-0004):** o texto do blueprint cita “88 funções”, mas as tabelas §7.1-7.5 listam 90 nomes; todos os 90 + 12 extensões propostas foram implementados. `fromTimestamp` descarta segundos/ms conforme §4. `replaceAll("Notion 123","\\d","")` produz `"Notion "` (espaço residual inerente à regex do exemplo oficial); teste ajustado para o resultado logicamente correto.
- **Colaboração (ADR-0003):** batch idempotente + LWW por bloco + broadcast WS; não é CRDT caractere a caractere. Presença/cursores e revogação (close 4003) implementados.
- **Jobs (ADR-0005):** processamento in-process via `runJobTick` (outbox, webhooks com retry/backoff/DLQ, lembretes, reindexação, retenção, expiração de uploads). Redis/OpenSearch/Redpanda presentes no Compose como perfis opcionais; adaptador de busca padrão é o índice interno PostgreSQL.
- **Armazenamento:** local disk ou S3-compatible com SigV4 (`lib/storage.ts`); URLs de download/upload assinadas com HMAC e expiração.
- **IA (opcional):** padrão `none` (desligada; app funciona normalmente). Usuário configura provedor/chave/base URL/modelo por workspace em Configurações → IA (opcional) (chave AES-256-GCM, nunca retornada) ou via env `LUME_AI_PROVIDER=openai|anthropic|ollama`. Sem API configurada: 503 `ai_not_configured`; falha do provedor: 502 `ai_provider_error`; sem fallback stub silencioso. `stub` apenas como duplo explícito de teste. PII redigida antes de enviar. Sem paywall/créditos.
- **SAML:** verificação de asserção assinada com `xml-crypto` (RSA-SHA256, c14n exclusivo) e IdP de teste efêmero (chave em memória) disponível apenas fora de produção; certificado real do IdP é configurado pelo admin.
- **SCIM 2.0:** `/scim/v2/Users`, `/Groups`, `/ServiceProviderConfig`, `/Schemas`, `/ResourceTypes` com Bearer token hash e desprovisionamento revogando sessões.
- **Webhooks:** segredo criptografado em repouso (AES-256-GCM com chave derivada de `LUME_SIGNING_SECRET`); HMAC `sha256=hex(HMAC_SHA256(secret, timestamp.rawBody))`; tolerância 300 s; bloqueio SSRF (localhost/faixas privadas/metadata) com opt-in explícito `LUME_ALLOW_PRIVATE_WEBHOOKS=1` para testes.
- **Auditoria:** encadeamento `prev_hash`/`event_hash` com JSON canônico; endpoint de verificação recalcula a cadeia.
- **Token de workspace:** preHandler rejeita tokens vinculados a workspace quando a rota solicita outro workspace; `requirePageAccess` valida `token.workspaceId === page.workspace_id`.

## Lacunas/UNVERIFIED do blueprint

- Semântica fina de mensagens de erro/exibição de fórmulas, conflitos offline e UI de automações/agentes são `PROPOSED`/`UNVERIFIED` no blueprint; adotadas decisões próprias documentadas nos ADRs/testes.
- Certificações (SOC 2/ISO 27001) não são alegadas; postura de compliance é factual.
- Limites de planos/IA foram substituídos por decisão do usuário (sem billing).
- `features` de planos no core foram colapsadas em `COMMUNITY_LIMITS`; `guestLimitForPlan` retorna infinito (sem cota comercial).

## Testes e evidências

- `pnpm test`: 115/115 em 15 arquivos (core 71 + API 11 + plataforma 11 + segurança 6 + collab 3 + realtime 1 + schema 2 + search-files 2 + yjs 1 + ai-config 1 + platform-hardening 1).
- `pnpm test:e2e`: 26/26 em 10 arquivos Playwright (`tests/e2e/`) com Chromium headless, axe-core WCAG 2.2 AA, baseline visual Lume, 10 views de database, settings/admin/developers e responsividade 390/480/768/1024/1280/1536; evidência em `evidence/onda-5/e2e/playwright-results.json` (artefatos HTML em `evidence/onda-5/e2e/html/`).
- Prints limpos da aplicação em `docs/screenshots/` (galeria `index.html`; script `scripts/capture-screenshots.mjs`).
- Evidências Vitest/PostgreSQL/RLS/k6/DR em `evidence/onda-5/v1.0.0-candidate/` (`vitest-results.json`, `postgres-rls.json`, `postgres-e2e.log`, `k6-local*`, `dr-drill.log`).
- Cobertura explícita de VFY-TC: 156/156 (70/70 P0); 57 parciais; 3 não verificados. Ver `docs/traceability.md` e `docs/CONFORMANCE_REPORT.md` para o mapa honesto.
- Defeitos encontrados/corrigidos com E2E/axe registrados em `docs/DEFECTS.md` (DEF-IMPL-009..016).

## Interface - alinhamento visual com referência (2026-12-16)

- A pedido do usuário, a UI web foi aproximada da referência enviada (workspace escuro): tema escuro neutro (#191919/#202020), sidebar com busca "Busque ou peça Ctrl+K", seções compactas ("Particular", "Produtividade", "Administração"), topbar com breadcrumb da página + selo "Particular", editor em coluna central estreita (760px) com ícone grande, título 40px, ações discretas (Favoritar/Comentários/Compartilhar/⋯), trilha de sumário à direita, botão flutuante de ajuda e rodapé de conta.
- Identidade própria Lume preservada (nome, marca, tokens próprios, licença MIT); nenhum ativo proprietário, logo ou texto do Notion foi copiado, apenas padrões de layout/interação.
- Tema escuro agora é o padrão quando não há preferência salva; temas claro e alto contraste continuam disponíveis e testados.
- Suíte Playwright/axe/baseline visual re-executada e atualizada (26/26), incluindo correção de alvo de toque da trilha de sumário (axe target-size).

## Design - ícones SVG, tema escuro premium e plano Yjs (2026-12-17)

- **Regra de projeto:** nenhum ícone de UI em caractere/emoji/seta unicode; catálogo SVG próprio em `apps/web/src/components/Icon.tsx` (`Icon`, `PageIcon`, `ReactionIcon`) e enforcement via `pnpm check:icons` no CI. Documentado em `docs/DESIGN_RULES.md`.
- **Tema escuro premium:** canvas `#0d0e10`, sidebar `#121316`, caixas de digitação `#090a0b`, cartões `#141619`, acento azul suave `#7aa2ff`, bordas mais arredondadas (inputs 8-10px, cards 14px, modais 18px) e foco com anel suave.
- **Plano do projeto:** `PLAN.md` criado com regras de design e backlog; Yjs (https://yjs.dev/ · https://github.com/yjs/yjs) registrado como próximo bloco planejado para colaboração CRDT (provider WebSocket, persistência no PostgreSQL, awareness, offline/reconexão e testes 25+ clientes).
