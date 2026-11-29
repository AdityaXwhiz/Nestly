# ADR 0008: Dual Availability Model — Exclusive Date Ranges vs. Capacity Counters (BRD D-4)

- **Status:** Accepted (Closes BRD Decision D-4)
- **Date:** 2026-11-27
- **References:** BRD D-4, FR-004, FR-007, BR-01; HLD Section 8; LLD Section 4–6

## Context
Properties and event services behave differently under booking demand: a property or photographer (`exclusive`) can serve **one** booking per overlapping interval, whereas a caterer (`capacity`) can accept up to *N* units across concurrent events on a given day.

## Decision
Model availability via `services.kind IN ('exclusive', 'capacity')` alongside exclusive `properties`:
1. **Exclusive resources** (`properties` and `kind = 'exclusive'` services) use PostgreSQL `tstzrange` overlap prevention (`reservations_exclusive_overlap_excl` GiST exclusion constraint).
2. **Capacity resources** (`kind = 'capacity'` services) track per-day `slot` (`YYYY-MM-DD`) rows in `service_capacity (service_id, slot, capacity, reserved)` protected by an atomic conditional update:
   `UPDATE service_capacity SET reserved = reserved + $q ... WHERE (reserved + $q) <= capacity` plus `CHECK (reserved >= 0 AND reserved <= capacity)`.

## Consequences
- **Positive:** Prevents both interval overlaps and integer overselling in PostgreSQL without application-level distributed locks for counters; partial release/cancellation returns exact `quantity` via `decrementCapacity`.
- **Negative / Risk:** `kind = 'capacity'` uses one coarse daily `YYYY-MM-DD` slot string rather than arbitrary hourly windows (documented in [DEVIATIONS.md](../DEVIATIONS.md)).

## Evidence
- Enforced in migrations `006_availability_capacity.js`, `014_reservations_exclusive_constraint.js`, and `reservations/repository.js`.
- Verified in `reservations.test.js` (`capacity = 3` concurrent holds: 3 succeed, 4th gets `409`; double release returns capacity once) and `capacity_consistency` invariant.
