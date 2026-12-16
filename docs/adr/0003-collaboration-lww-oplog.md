# ADR-0003 — Colaboração: log de operações idempotente + LWW por bloco + broadcast WS

- Status: Aceito
- Contexto: o blueprint aceita CRDT ou OT; a complexidade de integrar Yjs ao modelo de blocos relacionais e às operações de API precisava de solução simples e verificável.
- Decisão: o servidor serializa escritas por página com `SELECT ... FOR UPDATE`; clientes enviam lotes de operações com `opId` para `/api/pages/:pageId/blocks/batch`; operações aplicadas são registradas em `collab_ops (page_id, op_id)` garantindo idempotência (offline/reconexão). Conflitos no mesmo bloco resolvem por last-write-wins com incremento de `version` e retorno do estado canônico; WebSocket transmite presença, cursores e estado de blocos; revogação de acesso encerra conexões (`kickPage`).
- Consequências: convergência simples e determinística para o escopo, sem merge caractere a caractere em edição simultânea do mesmo bloco; testes de concorrência real com múltiplos clientes ainda precisam ser ampliados (VFY-TC-138/139/142-144).
