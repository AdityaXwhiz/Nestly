# ADR 0001: Modular Monolith Architecture

- **Status:** Accepted
- **Date:** 2026-11-27
- **References:** BRD Section 2 & 11; HLD Section 5; LLD Sections 1–2

## Context
Nestly coordinates property discovery, multi-resource holds, composite orders, idempotent payments, async notifications/indexing, reviews, and moderation. Early decomposition into 10+ microservices creates network hops, distributed transactions across separate databases, and operational overhead without traffic justification (baseline ~1,000 bookings/day in HLD Section 2).

## Decision
Build the Node.js/Express backend as a **modular monolith** (`server/src/modules/*`) backed by a single PostgreSQL database, with split runtime entrypoints for API (`src/server.js`) and async workers (`src/workers/index.js`) sharing domain services and repositories. Enforce strict layer boundaries (`routes -> controller -> validation -> service -> repository`) and prohibit cross-module SQL table access: modules communicate synchronously via exported service interfaces or asynchronously via outbox events.

## Consequences
- **Positive:** Composite checkout, order snapshots, `audit_logs`, and `outbox` writes share ACID PostgreSQL transactions; zero local RPC overhead; fast refactoring; `api` and `worker-*` scale independently via Compose/ECS.
- **Negative / Risk:** Shared DB connection pool and shared Node runtime require pool budgeting (`DB_POOL_MAX`) and module discipline so table boundaries stay clean if a hot module (e.g., `search` or `payments`) is ever extracted later.

## Evidence
- Module isolation verified across all 16 modules in `server/src/modules/*` (`auth`, `users`, `properties`, `providers`, `services`, `events`, `packages`, `availability`, `reservations`, `orders`, `payments`, `reviews`, `search`, `notifications`, `admin`, `outbox`).
- Stateless API horizontal scaling verified in [load-test-report.md](../load-test-report.md) (`API_REPLICAS=2` boosted `06-mixed-journey` throughput `+78.6%` to `658.66 RPS`).
