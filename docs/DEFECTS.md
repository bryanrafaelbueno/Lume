# Catálogo de defeitos da implementação

Nenhum defeito de produto P0/P1 aberto conhecido na build candidata `v1.0.0-candidate` no escopo automatizado.

## Observações de implementação (não são defeitos de produto)
- `DEF-IMPL-001` (P2, aberto): testes de concorrência real com 25 clientes WebSocket, visual regression e axe dependem de Chromium/Playwright indisponíveis neste ambiente — ver `HANDOFF.md`.
- `DEF-IMPL-002` (P2, aberto): builds nativos Electron/Android/iOS não executados por ausência de toolchain; empacotamento web/PWA e checagens de sintaxe executados.
- `DEF-IMPL-003` (P3, aberto): divergência 88 vs 90 funções no texto do blueprint; 90 nomes listados implementados (ADR-0004).
- `DEF-IMPL-004` (P3, resolvido): `seed-cli` continha caracteres inválidos em string de bloco e tabela `comment_attachments` era criada antes de `files`; corrigidos e validados por migração/seed limpos.
- `DEF-IMPL-005` (P2, resolvido): busca exigia que todos os tokens da consulta aparecessem no documento, impedindo perguntas em linguagem natural no Q&A; corrigido para permitir correspondência parcial por token (VFY-TC-016/059).
- `DEF-IMPL-006` (P2, resolvido): `ETag` usava `Date.toString()` (perdia ms) causando 412 indevido; normalizado para ISO 8601 (VFY-TC-150).
- `DEF-IMPL-007` (P2, resolvido): `commentJSON` CSV de auditoria usava `escape` global depreciado; substituído por escape CSV próprio.
