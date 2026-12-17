# ADR-0008 - Lume Mail: standalone email client (FUN-095)

Date: 2026-12-17 · Status: accepted

## Context

The extended blueprint catalog kept `FUN-095` (Notion Mail) as `UNVERIFIED`/`NOT APPLICABLE` in the Clean Room. The product owner requested resolving `FUN-095` as a real Lume feature.

## Decision

- Implement **Lume Mail** as a standalone client inside the workspace (`/app/mail`), without copying third-party brand/assets:
  - `gmail`, `microsoft` and `imap` accounts per user/workspace (local sandbox mode without credentials; real provider configurable in the environment);
  - folders `inbox`, `sent`, `drafts`, `archive`, `trash`, full-text search (subject/sender/content), labels, read/unread, star, send, draft, archive, delete/restore/permanent and per-folder counters;
  - PostgreSQL persistence (`mail_accounts`, `mail_messages`, migration `0003_standalone_mail.sql`) with RLS per `workspace_id`;
  - audit (`mail.account_connected`, `mail.sent`, `mail.draft_saved`, `mail.account_disconnected`), per-user/tenant isolation and accessible interface with axe.
- `FUN-095` becomes `CONFORMANT (automated scope)`; the Gmail AI connector remains available separately (`FUN-106`).
