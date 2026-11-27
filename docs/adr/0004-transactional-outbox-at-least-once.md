# ADR 0004: Transactional Outbox with At-Least-Once SQS Delivery

- **Status:** Accepted
- **Date:** 2026-11-27
- **References:** FR-013, HLD Section 10, LLD Sections 8–9

## Context
Publishing to SQS directly inside or immediately after an API HTTP handler creates the dual-write problem: a DB commit followed by an SQS/network crash loses notifications, search updates, or provider actions permanently; publishing before commit emits phantom events on rollback.

## Decision
Persist domain events into PostgreSQL `outbox` inside the **same database transaction** as the business state mutation. A single-runner (`pg_try_advisory_xact_lock`) scheduler tick (`runOutboxTick`) polls unpublished rows in batches (`OUTBOX_BATCH_SIZE=100`, `OUTBOX_POLL_INTERVAL_MS=1000`), publishes envelopes carrying `eventId`, `eventType`, `aggregateId`, `reqId`, and `origin_request_id` to ElasticMQ/SQS queues, and marks `published_at`. Consumers operate under **at-least-once delivery** and dedupe cleanly:
- `notifications`: `INSERT ... ON CONFLICT (user_id, event_id, event_type) DO NOTHING`
- `provider-actions`: unique natural key on `(order_item_id, action_type)`
- `search-index`: OpenSearch `external_gte` versioning against authoritative PostgreSQL row `version`
- Poison messages failing 5 receives move automatically to per-queue DLQs.

## Consequences
- **Positive:** Zero lost events across crashes and zero phantom events on transaction rollbacks; idempotent replay and DLQ redrive support safe recovery.
- **Negative / Risk:** Side effects are eventually consistent (`~1–3s` drain lag under bursts). Outbox poll frequency/batch size must stay tuned to write rate (initially capped at 2 rows/sec before tuning to 18x higher throughput in Step 13C).

## Evidence
- Implemented in `server/src/modules/outbox/`, `server/src/workers/index.js`, and `server/src/workers/consumers/*`.
- Verified in `workers_queues.test.js` (duplicate delivery, crash-before-delete, 5-attempt DLQ + redrive) and `05-queue-stress` (`3,051 ms` median drain, `0` unpublished, `0` DLQ).
