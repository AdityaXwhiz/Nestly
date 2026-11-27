# Changelog & Release Notes

## v1.0.0 — 2026-11-27

Initial complete portfolio release of **Nestly** ("one order, one payment" property and event-services marketplace).

### Highlights
- **Identity & Security:** JWT authentication (`15m`), `bcryptjs`, server-side RBAC (`CUSTOMER`, `HOST`, `PROVIDER`, `ADMIN`), Redis-backed auth rate limits, bounded `<= 60s` user suspension cache, append-only `audit_logs`, and first-admin bootstrap CLI (`admin:create`).
- **Marketplace, Media & Discovery:** Properties & services CRUD, shared `EVENT_TYPES` (`wedding`, `birthday`, `corporate`, `baby_shower`, `reception`, `anniversary`, `other`), curated bundles (`packages`) & customer plans (`events`), two-prefix presigned S3/MinIO uploads (`uploads/pending/* -> properties/*`), and OpenSearch catalog indexing with `external_gte` versioning and PostgreSQL FTS fallback.
- **Correctness Under Concurrency:** PostgreSQL `btree_gist` exclusion constraints (`23P01`), atomic `service_capacity` counters, optional Redis coordination locks, BR-04 price snapshots, pay-then-confirm (`Idempotency-Key` + SHA-256 request hashes + HMAC-signed `mock-provider` webhooks), and an orchestrated Saga with backward compensation and crash recovery.
- **Async Workers & Lifecycle:** Transactional outbox -> ElasticMQ/SQS (`notifications`, `provider-actions`, `analytics`, `search-index`) with 5-attempt DLQs, CLI inspect/redrive tools, hold sweeper, payment reconciler, refund retry, cleanup schedulers, tiered cancellations/refunds (D-1) with SQL over-refund trigger, and verified completed-booking reviews (BR-08) synced to listing rating aggregates.
- **React Client, Observability, k6 & Validated AWS IaC:** React 18 SPA behind unprivileged Nginx, Prometheus metrics + 5 Grafana dashboards + alert rules verified via automated chaos fault injection (`chaos:check`), 6 `k6` load scenarios + `verify:invariants` (`19` checks), GitHub Actions CI, and validated-only ECS Fargate + RDS + ElastiCache + S3/CloudFront Terraform modules.

### Verification Snapshot at Release
- Server suite (`NODE_ENV=test npm test`): **240 / 240 passing across 89 suites**
- Client suite (`eslint`, `vitest run`, `vite build`): **45 / 45 tests passing across 13 files**, 0 lint errors
- Invariant suite (`npm run verify:invariants`): **19 / 19 checks passing**
- AWS Terraform (`infrastructure/aws/scripts/validate.sh`): `fmt`, `validate`, `tflint`, `checkov`, mock `terraform test`, and offline `plan` (validated only, never deployed)
