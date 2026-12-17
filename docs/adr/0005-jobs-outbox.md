# ADR-0005 - Jobs, outbox and webhooks in Postgres tables with in-process worker

- Status: Accepted
- Decision: `outbox_events`, `webhook_deliveries`, `reminders` and `jobs` are durable in PostgreSQL; `runJobTick` processes batches (outbox, webhooks with HMAC/retry/backoff/DLQ, recurring reminders, search/retention jobs, upload expiration). The server schedules the tick every 5 s (`LUME_WORKER_ENABLED=0` disables it); tests call the tick directly for determinism.
- Consequences: no mandatory Redpanda/Kafka dependency for the core; Redpanda/OpenSearch remain in optional Compose profiles for evolution. Exactly-once delivery of effects is guaranteed by key idempotency when applicable.
