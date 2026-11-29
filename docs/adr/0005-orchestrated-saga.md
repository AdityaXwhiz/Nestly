# ADR 0005: Orchestrated Saga in Orders Module

- **Status:** Accepted
- **Date:** 2026-11-27
- **References:** FR-012, BR-05, HLD Section 9, LLD Section 8

## Context
A Nestly order holds an exclusive property and multiple provider services across separate rows, followed by payment capture and confirmation. A failure at step N (e.g., an unavailable service after holding the property, or payment succeeded after a hold expired) must undo earlier steps reliably without leaving stranded holds or captured money with no booking.

## Decision
Implement an **orchestrated Saga** (`sagaOrchestrator` in `server/src/modules/orders/saga.js`) persisted in `saga_instances` (`state`, `step`, `context`, `updated_at`), with explicit backward compensation in reverse step order and a periodic `runSagaRecoveryTick` scheduler (protected by advisory lock) to resume or compensate stale non-terminal sagas (`updated_at < now() - SAGA_STALE_SECONDS`).

## Consequences
- **Positive:** Full multi-step booking state, compensation progress, and failure recovery live in one debuggable orchestrator rather than scattered event choreography. Repeated compensations are idempotent via guarded updates.
- **Negative / Risk:** All multi-resource orchestration routes through `orders`, creating explicit dependency edges to `reservations` and `payments` interfaces (`orders` does not mutate their tables directly).

## Evidence
- Implemented in `server/src/modules/orders/saga.js`, `sagaRepository.js`, and `server/migrations/011_outbox_saga.js`, `017_saga_and_reservations_idempotency.js`, `022_cancellation_and_refunds.js`.
- Tested in `saga.test.js` (partial failure compensation, crash mid-saga recovery, hold-expired payment refund compensation, concurrent recovery).
