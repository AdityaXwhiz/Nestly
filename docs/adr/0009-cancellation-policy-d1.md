# ADR 0009: Configurable Tiered Cancellation Policy & Fee Absorption (BRD D-1)

- **Status:** Accepted (Closes BRD Decision D-1)
- **Date:** 2026-11-27
- **References:** BRD D-1, FR-009, BR-07; HLD Section 9; LLD Section 10

## Context
BRD open decision **D-1** left refund windows, percentages, rounding, fee bearer, and stale-tier boundary handling unspecified prior to Step 14A.

## Decision
1. **Configurable Tier Table (`CANCELLATION_POLICY_TIERS`)**: Loaded from env JSON and strictly validated at startup (strictly decreasing `min_days_before_start`, monotonic non-increasing integer `refund_percent`). Default tiers evaluated against booking start (`lower(orders.during)`):
   - `>= 7` days: `100%` (`FULL_7D`)
   - `>= 2` and `< 7` days: `50%` (`PARTIAL_2D`)
   - `< 2` days: `0%` (`NO_REFUND`)
   - At or after start: rejected (`409 NOT_CANCELLABLE`)
2. **Fee Assumption & Arithmetic**: Assume the platform bears payment-provider fees. Refunds use integer minor-unit `BigInt` arithmetic **rounded down** (`floor((total * percent) / 100)`).
3. **Concurrency, Preview Protection & Admin Override**:
   - `POST /orders/:id/cancel` locks the order row (`SELECT ... FOR UPDATE`), rejects in-flight `PROCESSING` payments (`409 PAYMENT_IN_PROGRESS`), accepts optional `expected_refund_amount_minor` returning `409 POLICY_CHANGED` with fresh preview if a tier boundary crossed, and relies on state-based idempotency.
   - `ADMIN` cancellations before booking start refund `100%` (`reason = 'ADMIN'`).
   - `refunds` over-refund protection is enforced both in service logic and via PostgreSQL `BEFORE INSERT OR UPDATE` trigger locking the parent payment row.

## Consequences
- **Positive:** Clients never compute refunds, over-refunding is impossible under concurrent requests, and late confirmation webhooks on cancelled/cancelling orders automatically trigger a full refund.
- **Negative / Risk:** Permanently failed refunds leave orders in `CANCELLING` until retried by an operator (`POST /admin/refunds/:id/retry`) or scheduler tick, monitored by `RefundsFailed` alert.

## Evidence
- Implemented in migration `022_cancellation_and_refunds.js`, `orders/cancellationPolicy.js`, `orders/saga.js`, `payments/service.js`.
- Tested thoroughly in `step14a_cancellation_refunds.test.js` (parallel cancel-vs-pay race, concurrent refund trigger guard, late webhook auto-refund, policy-changed `409`).
