# ADR-0001 - Edição open source gratuita

- Status: Aceito
- Contexto: o Lume Workspace é um projeto open source sob licença MIT.
- Decisão: edição única `community`, gratuita e sob licença MIT. `FUN-009` é atendido pela informação de entitlements (`/api/workspaces/:wid/entitlements`). `FUN-109` mantém contadores informativos de uso de IA.
- Consequências: `PLANS` no core expõe `COMMUNITY_LIMITS`; a UI informa a licença MIT e a edição open source; os limites são apenas técnicos e de segurança (ex.: 5 GiB por arquivo, 20 MiB upload direto, rate limits); integrações e IA externas usam credenciais do usuário.
