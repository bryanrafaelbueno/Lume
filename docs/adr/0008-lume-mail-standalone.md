# ADR-0008 - Lume Mail: cliente de e-mail standalone (FUN-095)

Data: 2026-12-17 · Status: aceito

## Contexto

O catálogo estendido do blueprint mantinha `FUN-095` (Notion Mail) como `UNVERIFIED`/`NOT APPLICABLE` no Clean Room. O product owner solicitou resolver `FUN-095` como funcionalidade real do Lume.

## Decisão

- Implementar **Lume Mail** como cliente standalone dentro do workspace (`/app/mail`), sem copiar marca/ativos de terceiros:
  - contas `gmail`, `microsoft` e `imap` por usuário/workspace (modo sandbox local sem credenciais; provedor real configurável no ambiente);
  - pastas `inbox`, `sent`, `drafts`, `archive`, `trash`, busca full-text (assunto/remetente/conteúdo), labels, lida/não lida, estrela, envio, rascunho, arquivar, excluir/restaurar/permanente e contadores por pasta;
  - persistência PostgreSQL (`mail_accounts`, `mail_messages`, migração `0003_standalone_mail.sql`) com RLS por `workspace_id`;
  - auditoria (`mail.account_connected`, `mail.sent`, `mail.draft_saved`, `mail.account_disconnected`), isolamento por usuário/tenant e interface acessível com axe.
- `FUN-095` passa a `CONFORMANT (escopo automatizado)`; o conector Gmail de IA continua disponível separadamente (`FUN-106`).
