# ADR 0007: Configurable Hold Duration — 10-Minute Default & Minimum Payment Window (BRD D-2)

- **Status:** Accepted (Closes BRD Decision D-2)
- **Date:** 2026-11-27
- **References:** BRD D-2, FR-008, BR-02; LLD Sections 6, 13

## Context
BRD open decision **D-2** balances checkout conversion against inventory lock-up: too short and users lose holds mid-checkout; too long and abandoned carts tie up exclusive venues under contention. Relying on Redis TTL alone for hold expiration is unsafe because key expiry does not mutate PostgreSQL state.

## Decision
Store `hold_expires_at` authoritatively in PostgreSQL (`HOLD_TTL_SECONDS`, default **`600` seconds = 10 minutes**) and enforce **`PAYMENT_MIN_HOLD_SECONDS` (`60` seconds)** before initiating `POST /api/v1/payments` so payments never launch seconds before expiry. Reconcile expired holds via **two PostgreSQL paths**:
1. **Lazy expiry** inside `reservationsService.hold()` right before inserting new holds.
2. **Scheduled sweeper** (`runHoldSweeperTick`) returning expired capacity and transitioning `HELD -> EXPIRED`.

## Consequences
- **Positive:** 10 minutes provides realistic UI payment completion time, `60s` safety margin avoids race-expired payments during normal gateway latency, and lazy + background expiry keep inventory reusable even if the worker lags.
- **Negative / Risk:** Abandoned checkouts lock a venue for up to 10 minutes until expiry or explicit customer release (`POST /orders/:id/cancel` prior to payment).

## Evidence
- Configured in `server/src/config/env.js` and enforced across `reservations/service.js`, `orders/saga.js`, and `payments/service.js`.
- Verified by `reservations.test.js` (lazy expiry race, hold sweeper vs hold race returning capacity exactly once) and `verifyInvariants.js` (`no_expired_held_reservations`).
