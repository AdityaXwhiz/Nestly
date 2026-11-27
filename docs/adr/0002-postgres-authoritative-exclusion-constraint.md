# ADR 0002: PostgreSQL as Source of Truth with GiST Exclusion Constraint

- **Status:** Accepted
- **Date:** 2026-11-27
- **References:** BRD BR-01, BR-03; HLD Sections 1, 8; LLD Sections 5–6

## Context
Concurrent buyers can attempt to hold overlapping date windows on the same property or exclusive service. Application-level check-then-insert queries suffer from TOCTOU races under read-committed isolation, and Redis-only locks cannot survive TTL expiry during GC pauses or Redis failovers.

## Decision
Store all authoritative inventory, hold expiry timestamps (`hold_expires_at`), orders, and payment state strictly in PostgreSQL. Enforce non-overlapping exclusive reservations at the database kernel level via `btree_gist`:
```sql
EXCLUDE USING gist (resource_id WITH =, during WITH &&)
WHERE (status IN ('HELD', 'PAYMENT_PENDING', 'CONFIRMED'))
```
Map PostgreSQL exclusion error `SQLSTATE 23P01` cleanly to `409 RESOURCE_CONFLICT`.

## Consequences
- **Positive:** Zero double bookings are possible even if Redis is offline, locks expire mid-transaction, or API nodes crash/scale out concurrently. Expired/cancelled/rejected holds naturally drop out of the partial predicate.
- **Negative / Risk:** Contention on identical `(resource_id, during)` triggers serialization/index wait in PostgreSQL under burst load; mitigated by optional Redis distributed locks (ADR 0003).

## Evidence
- Enforced in migration `014_reservations_exclusive_constraint.js` and `reservations/service.js`.
- Proven by `reservations.test.js` (20 parallel holds x 3 runs, with and without Redis), `orders.test.js` (10 concurrent checkout holds), and `03-contention` (`20/20` rounds -> 1 winner, `980` 409 conflicts, `0` 5xx, all `19` invariants passing).
