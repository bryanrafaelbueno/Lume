# Catálogo de defeitos da implementação

Nenhum defeito de produto P0/P1 aberto conhecido na build candidata `v1.0.0-rc.1` no escopo automatizado. A suíte E2E Playwright (14 testes) + axe + baseline visual foi executada com 14/14 aprovados em 2026-12-16.

## Observações de implementação (não são defeitos de produto)

- `DEF-IMPL-001` (P2, resolvido): Chromium/Playwright instalados; suíte E2E + axe + baseline visual adicionada em `tests/e2e/` e aprovada 14/14. Concorrência real com 25 clientes WebSocket permanece pendente (`DEF-IMPL-008`).
- `DEF-IMPL-002` (P2, aberto): builds nativos Electron/Android/iOS não executados por ausência de toolchain; empacotamento web/PWA e checagens de sintaxe executados.
- `DEF-IMPL-003` (P3, aberto): divergência 88 vs 90 funções no texto do blueprint; 90 nomes listados implementados (ADR-0004).
- `DEF-IMPL-004` (P3, resolvido): `seed-cli` continha caracteres inválidos em string de bloco e tabela `comment_attachments` era criada antes de `files`; corrigidos e validados por migração/seed limpos.
- `DEF-IMPL-005` (P2, resolvido): busca exigia que todos os tokens da consulta aparecessem no documento, impedindo perguntas em linguagem natural no Q&A; corrigido para permitir correspondência parcial por token (VFY-TC-016/059).
- `DEF-IMPL-006` (P2, resolvido): `ETag` usava `Date.toString()` (perdia ms) causando 412 indevido; normalizado para ISO 8601 (VFY-TC-150).
- `DEF-IMPL-007` (P2, resolvido): `commentJSON` CSV de auditoria usava `escape` global depreciado; substituído por escape CSV próprio.
- `DEF-IMPL-008` (P2, aberto): teste de concorrência com 25 clientes WebSocket simultâneos e soak não executado; cobertura automatizada atual usa 2 clientes reais em navegador + testes de op log idempotente.
- `DEF-IMPL-009` (P1, resolvido): slash command no editor deixava o texto `/...` no `contenteditable` após transformar bloco porque o retorno do servidor tinha `richText` vazio e o React não reescrevia o DOM; corrigido limpando o DOM/foco e confirmando conteúdo no blur (VFY-TC-044/075).
- `DEF-IMPL-010` (P2, resolvido): problemas de acessibilidade detectados por axe no browser - contraste de `kbd` (3.58:1), mismatch de nome acessível em `.brand`, `role=tablist` contendo botão de ação e tokens `disabled`/`inverse` crus no styleguide; corrigidos e revalidados com axe WCAG 2.2 AA (VFY-TC-067/074).
- `DEF-IMPL-011` (P2, resolvido): botão de menu mobile oculto por ordem de regras CSS (`.mobile-only` posterior sobrescrevia o media query) e botão de nova página sem nome acessível no mobile; corrigido (VFY-TC-073).
- `DEF-IMPL-012` (P2, resolvido): `includeResolved=false` em query era interpretado como booleano verdadeiro por `z.coerce.boolean`, exibindo comentários resolvidos; adicionado preprocess booleano em collab/pages/databases (VFY-TC-143).
- `DEF-IMPL-013` (P2, resolvido): página pública duplicava `h1` (título + bloco `heading_1`), violando hierarquia de headings; blocos de heading foram rebaixados (VFY-TC-074).
- `DEF-IMPL-014` (P2, resolvido): modal do styleguide não fechava por Escape/foco preso; passou a usar o componente `Modal` acessível (VFY-TC-069).
- `DEF-IMPL-015` (P1, resolvido): estado de bloco do editor era reescrito a cada tecla no `onInput`, causando perda de conteúdo em transformação/desfoque; conteúdo agora é confirmado por blur/fila offline e persistido (VFY-TC-044).
- `DEF-IMPL-016` (P2, resolvido): árvore lateral de páginas apontava registros de database para rota de página; corrigida para `/app/db/:databaseId` com redirecionamento no editor (VFY-TC-047).
- `DEF-IMPL-017` (P2, resolvido): após redesenho visual, a trilha de sumário (TOC) à direita usava botões 18×2px e falhava axe `target-size`/`target-offset`; corrigida para alvo 24×24px com linha visual em pseudo-elemento (VFY-TC-074).
- `DEF-IMPL-018` (P2, resolvido): presença no hub WebSocket perdia o cursor quando o mesmo usuário tinha múltiplas abas conectadas (dedupe por userId sobrescrevia cursor); corrigido para preservar cursor ativo entre clientes do mesmo usuário (VFY-TC-138).
- `DEF-IMPL-019` (P2, resolvido): revogação de acesso a uma página derrubava todos os clientes da página (inclusive owner/editores não afetados); agora `DELETE /access/entries/:id` derruba apenas o usuário removido (`kickPageUser`) e mantém os demais; workspace member removal segue targeted (VFY-TC-141).
- `DEF-IMPL-020` (P3, resolvido): limite de `icon` (8/16 chars) incompatível com nomes de ícones SVG (`file-text`); ampliado para 32 chars em pages/workspaces/templates, com fallback SVG para emojis legados (VFY-TC-056).
- `DEF-IMPL-021` (P3, resolvido): rate limit de login/registro hardcoded em 10/20 por minuto dificultava E2E com múltiplos fluxos; parametrizado por `LUME_LOGIN_RATE_LIMIT`/`LUME_REGISTER_RATE_LIMIT` mantendo defaults seguros (10/20) e testes de segurança.
- `DEF-IMPL-022` (P1, resolvido): redação de PII em IA não era aplicada ao prompt enviado ao provedor externo (apenas ao stub); corrigido para redigir prompt e contexto antes de enviar, validado em `ai-config.test.ts` e E2E.
- `DEF-IMPL-023` (P2, resolvido): fallback silencioso para `stub` quando IA não configurada/indisponível; removido. IA agora é opcional e exige API configurada pelo usuário (workspace ou env), com 503 `ai_not_configured` sem configuração e 502 em falha do provedor; chave criptografada (AES-256-GCM) e nunca retornada pela API.
- `DEF-IMPL-024` (P1, resolvido): clique/tecla em bloco com Yjs ativo podia ter o DOM reescrito por broadcasts do próprio cliente, embaralhando o texto/caret; broadcasts agora ignoram o bloco em foco e o texto é reconciliado no blur/CRDT (E2E collab).
- `DEF-IMPL-025` (P2, resolvido): `Modal` não prendia foco com Tab; adicionado focus trap com ciclo Shift+Tab e retorno de foco ao fechar (VFY-TC-069/074).
- `DEF-IMPL-026` (P2, resolvido): `skip-link` absoluto em `left:-999px` causava overflow horizontal no documento em RTL; alterado para `position: fixed` (VFY-TC-073/074).
- `DEF-IMPL-027` (P1, resolvido): Electron `main.cjs`/`preload.cjs` usavam `require("node:electron")` (módulo inexistente) impedindo o app de iniciar; corrigido para `require("electron")`, build Linux unpacked gerado e smoke headless validado (`LUME_DESKTOP_SMOKE_OK`).
- `DEF-IMPL-028` (P2, resolvido): headers de segurança sem CSP e Dockerfile do servidor rodando como root; adicionada CSP (Fastify + nginx), Dockerfile com `USER lume`, AES-GCM com `authTagLength: 16`; achados Semgrep/ZAP reavaliados.
- `DEF-IMPL-029` (P1, resolvido): advisories de supply chain (Zod 3, Vitest 3/tinypool, Electron 33, electron-builder/tar) - atualizados Zod 4.6.6, Vitest 4.1.12, Electron 42.11.18/electron-builder 26.18 e overrides; `pnpm audit` completo e de produção em 0 vulnerabilidades.
- `DEF-IMPL-030` (P2, resolvido): Compose usava `LUME_AI_PROVIDER=stub` por padrão; alterado para `none` (IA opcional). Dockerfiles passaram a aceitar builds permitidos e `.dockerignore` evita contexto de 450MB+.
- `DEF-IMPL-031` (P1, resolvido): URL de upload direto assinava `expires` com uma chamada `Date.now()` e o retornava com outra; quando o milissegundo mudava, a assinatura ficava inválida (403 intermitente). Corrigido usando o mesmo timestamp em ambos (teste search-files estabilizado).
