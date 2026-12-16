# ADR-0001 — Edição open source gratuita, sem billing

- Status: Aceito (solicitação explícita do usuário em 2026-12-16)
- Contexto: o blueprint previa `FUN-009` (planos/billing/créditos) com adaptador sandbox. O usuário definiu que o produto deve ser totalmente gratuito e open source, sem billing e recursos correlatos.
- Decisão: licença MIT; tier único `community` com todos os recursos liberados; remover checkout, assinaturas, faturas, planos pagos, templates pagos e bloqueio por créditos de IA. `FUN-009` passa a ser atendido pela ausência de billing + informação de entitlements (`/api/workspaces/:wid/entitlements`). `FUN-109` mantém contadores informativos de uso de IA sem paywall. Limites remanescentes são apenas técnicos/de segurança (ex.: 5 GiB por arquivo, 20 MiB upload direto, rate limits).
- Consequências: rotas de billing foram removidas; UI mostra edição open source; marketplace rejeita templates pagos; `PLANS` no core retorna `COMMUNITY_LIMITS`; nenhuma credencial de pagamento é necessária.
