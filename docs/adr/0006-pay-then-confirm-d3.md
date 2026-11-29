# ADR 0006: Pay-Then-Confirm Payment Flow (BRD D-3)

- **Status:** Accepted (Closes BRD Decision D-3)
- **Date:** 2026-11-27
- **References:** BRD D-3, FR-010, FR-011, BR-05, HLD Section 9, LLD Sections 7–8

## Context
BRD open decision **D-3** asks whether checkout should use **authorize-then-capture** (two-phase card hold before confirming inventory) or **pay-then-confirm** (capture payment immediately while resources are `HELD`, then transition reservations to `CONFIRMED`, or issue a refund if confirmation fails).

## Decision
Choose **pay-then-confirm**:
1. Inventory is placed on a temporary DB hold (`HELD` with `hold_expires_at`).
2. `POST /api/v1/payments` requires at least `PAYMENT_MIN_HOLD_SECONDS` (`60s` default) remaining on the hold, enforces request-level idempotency via `Idempotency-Key` + SHA-256 request hash, and triggers payment capture (`CREATED -> PENDING -> PROCESSING`).
3. On verified provider webhook (`SUCCESS`), reservations are guarded-confirmed (`status IN ('HELD', 'PAYMENT_PENDING') AND hold_expires_at > now()`); if zero rows update (e.g., hold already expired or order cancelled/cancelling), the Saga automatically creates a full refund (`REFUNDED`) instead of leaving money captured without a booking.

## Consequences
- **Positive:** Matches webhook-driven Indian/global gateway flows cleanly (`mock`, extensible to Stripe/Razorpay test webhooks), guarantees strong reconciliation for lost holds (`BR-05`), and supports full/partial refunds cleanly under Step 14A.
- **Negative / Risk:** Because money is captured before final confirmation, late holds trigger a real refund flow (`REFUNDING`/`REFUNDED`) rather than a lightweight pre-auth void. Reconciled safely by `runPaymentReconcilerTick` and `runRefundRetryTick`.

## Evidence
- Implemented in `payments/service.js`, `orders/saga.js`, and `infrastructure/payment/fakeProvider.js`.
- Verified in `payments.test.js`, `saga.test.js`, `step14a_cancellation_refunds.test.js`, and `04-duplicate-payment` k6 scenario.
