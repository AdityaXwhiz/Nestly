# ADR 0003: Redis as Optional Coordination and Cache-Aside Layer

- **Status:** Accepted
- **Date:** 2026-11-27
- **References:** HLD Sections 7–8, 13; LLD Sections 6, 9, 14

## Context
High-concurrency contention on popular listings wastes DB transactions when contenders fail late at the exclusion constraint, and repeated browse/detail reads put unnecessary load on PostgreSQL. However, making Redis a hard correctness dependency would break checkout or permit double booking if Redis fails or evicts keys.

## Decision
Use Redis strictly as a **derived and advisory layer**:
1. **Cache-aside** (`cache:property:{id}`, `cache:service:{id}`, `cache:search:*`, `cache:auth:user:{id}`) with explicit invalidation on writes and short jittered TTLs; reads transparently fall back to PostgreSQL on cache miss or Redis outage.
2. **Short-lived coordination locks** (`SET lock:resource:{id} token PX ttl NX` released by atomic Lua compare-and-delete) ahead of booking transactions, failing fast (`409 RESOURCE_BUSY`) on active lock contention and **proceeding to PostgreSQL without the lock if Redis is unreachable**.
3. **Never trust cache or Redis key expiry** for availability, order pricing, hold expiration (`hold_expires_at` lives in PostgreSQL), or payment state.

## Consequences
- **Positive:** Cache hits stay ~`83%–91%` under skewed read traffic (`01-search-normal`, `02-search-burst`, `06-mixed-journey`), fast rejection trims wasted DB contention, and Redis downtime never causes double bookings or outages.
- **Negative / Risk:** Cache-aside responses tolerate brief staleness (`<= TTL`) on discovery pages, and suspended user tokens propagate within `USER_AUTH_CACHE_TTL_SECONDS` (`30s` default, capped at `60s`).

## Evidence
- Implemented in `server/src/infrastructure/redis/lock.js`, `cache.js`, `userAuthCache.js`.
- Verified in `redis_coordination.test.js` (including stopped-Redis degradation tests) and `reservations.test.js`.
