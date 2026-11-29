# ADR 0010: Host and Provider Payouts Deferred (BRD D-5)

- **Status:** Accepted (Deferred per BRD D-5)
- **Date:** 2026-11-27
- **References:** BRD D-5, Section 2 (Non-goals), Section 10; Migration `012`

## Context
BRD open decision **D-5** covers when and how collected booking funds are settled/disbursed to property hosts and service providers (commission splits, KYC/bank onboarding, tax withholding, clawbacks on late cancellations).

## Decision
Retain the initial `payouts` table schema in `012_reviews_notifications_audit_payouts_coupons.js`, while **explicitly deferring automated payout calculation, transfer orchestration, and ledger accounting** out of v1.0.0 scope (aligning with BRD Section 2 Non-goal: *"A full accounting or ledger platform"*).

## Consequences
- **Positive:** Avoids building incomplete or non-compliant disbursement logic against mock card rails and keeps checkout/refund state machines clean without premature ledger locks.
- **Negative / Risk:** Hosts and providers see booking notifications and fulfilment tasks (`provider_actions`), while financial settlement remains an explicit manual/future extension milestone.

## Evidence
- `payouts` schema present in PostgreSQL; zero active settlement workers/endpoints, explicitly marked deferred in [TRACEABILITY.md](../TRACEABILITY.md) and [README.md](../../README.md).
