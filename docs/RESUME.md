# Nestly — Resume Bullets & 60-Second Walkthrough

> Every number below is taken verbatim from [docs/load-test-report.md](load-test-report.md) and observed test/invariant verification outputs.

## Resume Bullets (Copy-Ready)

- Architected a production-style Node.js/Express modular monolith and React/Vite marketplace (**16 domain modules, 25 PostgreSQL migrations**) enforcing **"one order, one payment"** across exclusive venues (`btree_gist` exclusion constraints) and capacity-based services (atomic conditional SQL updates), verified with **240 server tests**, **45 client accessibility/unit tests**, and **19 automated consistency invariants**.
- Eliminated double-booking and duplicate-payment races under burst load using PostgreSQL row/exclusion locks, `Idempotency-Key` SHA-256 request hashing, and HMAC-signed webhooks: achieved **20/20 clean winners across 1,000 parallel contention holds** (`980` expected `409` conflicts, `0` `5xx`) and **20 exact charges across 200 concurrent payment retries** against an isolated Compose stack (`k6`).
- Engineered an **orchestrated Saga** (`saga_instances`) and **transactional outbox** routing to **4 SQS/ElasticMQ queues + DLQs** with advisory-locked schedulers (`runHoldSweeperTick`, `runSagaRecoveryTick`, `runPaymentReconcilerTick`, `runRefundRetryTick`); resolved a `2.0 rows/sec` publisher bottleneck via batched polling (`OUTBOX_BATCH_SIZE=100`), lifting consumer throughput **18x (`2.50 -> 45.10 msg/s`, peaking at `124.21 msg/s`)** and cutting queue drain from `>76.4 s` to **`3.05 s`** with **0 DLQ messages**.
- Built cache-aside Redis acceleration (`83%–91%` hit rate) and eventually consistent **OpenSearch** catalog indexing (`external_gte` version guards + automatic PostgreSQL fallback); horizontally scaled stateless API replicas behind Nginx (`1 -> 2` replicas), raising sustained mixed-traffic throughput **+78.6% (`368.71 -> 658.66 RPS`)** and cutting client P95 latency **~50% (`179.85 -> 90.92 ms`)**.
- Implemented tiered booking cancellations/refunds with an over-refund PostgreSQL trigger, admin moderation backed by a bounded-TTL auth status cache (`<=60s`) and append-only `audit_logs` trigger, Prometheus/Grafana alerting verified via automated **chaos fault injection (`chaos:check`)**, and validated **AWS ECS Fargate + RDS + ElastiCache + CloudFront/S3 Terraform IaC** (`tflint`, `checkov`, mock `terraform test`, offline plan).

---

## 60-Second Interview Walkthrough

> *"Nestly is a property and event-services marketplace I built in JavaScript (Node/Express, PostgreSQL, Redis, SQS, OpenSearch, React) around one core distributed-systems rule: a customer books a venue plus catering, decor, or photography in one composite order with one payment, and the system must never double-book inventory or silently keep money if any step fails.*
>
> *Every booking invariant lives in PostgreSQL—never in Redis or search. Exclusive resources like properties and photographers use a `btree_gist` exclusion constraint (`SQLSTATE 23P01`), while capacity-based services use atomic conditional `UPDATE` counters. Redis acts strictly as an advisory lock and cache-aside accelerator (`83%–91%` hit rate): if Redis goes down, bookings seamlessly fall back to PostgreSQL constraints.*
>
> *To coordinate multi-resource holds, pay-then-confirm webhooks, and failure rollbacks, I built a persisted Saga orchestrator and transactional outbox feeding ElasticMQ/SQS workers. When I benchmarked the containerized stack with `k6` and 25,000 seeded listings, I discovered an outbox polling bottleneck capped at `2 rows/sec`, tuned batch draining to lift worker throughput to `124 msg/s`, proved `20/20` single-winner safety under 50-way hold contention and `0` duplicate charges under 10-way payment retries, and scaled stateless API replicas behind Nginx from `368.71` to `658.66 RPS` with all `19` database and queue invariants green."*
