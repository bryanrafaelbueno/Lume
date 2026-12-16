# ADR-0005 — Jobs, outbox e webhooks em tabelas Postgres com worker in-process

- Status: Aceito
- Decisão: `outbox_events`, `webhook_deliveries`, `reminders` e `jobs` são duráveis no PostgreSQL; `runJobTick` processa lotes (outbox, webhooks com HMAC/retry/backoff/DLQ, lembretes recorrentes, jobs de busca/retenção, expiração de uploads). O servidor agenda o tick a cada 5 s (`LUME_WORKER_ENABLED=0` desativa); testes chamam o tick diretamente para determinismo.
- Consequências: sem dependência obrigatória de Redpanda/Kafka para o núcleo; Redpanda/OpenSearch ficam em perfis opcionais no Compose para evolução. Entrega exactly-once de efeitos é garantida por idempotência de chaves quando aplicável.
