# Nestly

**Property and event-services marketplace ("one order, one payment").**

Nestly allows customers to plan an event, pair an exclusive venue with event services (catering, decoration, photography, cake, music) or curated bundles, validate availability atomically, hold multi-party inventory, pay once, and track asynchronous fulfilment, cancellations, refunds, and verified post-stay reviews.

> **AWS Infrastructure Status:** **Validated, not deployed.** All Terraform modules in [infrastructure/aws/](infrastructure/aws/README.md) have been formatted, linted (`tflint`), security-scanned (`checkov`), mock-tested (`terraform test`), and offline-planned without applying or provisioning live AWS resources.

---

## Screenshots & Main Journey Demo

> **Capture Placeholders:** Replace these links with captured assets from `http://localhost:8080` after seeding demo data (`npm run seed:demo`).

| Journey Step | Asset Path (Placeholder) | Suggested Capture |
|---|---|---|
| Main End-to-End Booking Flow (GIF) | `[docs/media/nestly-booking-flow.gif]` *(placeholder — capture ~20s screen recording: Browse -> Check Availability -> Stepper Checkout -> Hold Countdown -> Pay -> Confirmed)* | 1280x800, 15fps |
| Property Search & Rating Filters | `[docs/media/browse-properties.png]` *(placeholder — capture `/properties` with filters & rating badges)* | 1440x900 PNG |
| Property Detail, Availability & Reviews | `[docs/media/property-detail-reviews.png]` *(placeholder — capture `/properties/:id` gallery, date conflict check & guest reviews)* | 1440x900 PNG |
| Order Status, Cancellation Preview & Review | `[docs/media/order-status.png]` *(placeholder — capture `/orders/:id` confirmed/cancelled/review states)* | 1440x900 PNG |
| Grafana API & Async Worker Dashboards | `[docs/media/grafana-dashboards.png]` *(placeholder — capture `01-api` / `04-async` in Grafana `http://127.0.0.1:3001`)* | 1440x900 PNG |

---

## Hard Problems & Verified Proofs

| Hard Problem | Enforced Mechanism | Where the Proof Is |
|---|---|---|
| **Double-booking exclusive venues under contention** | PostgreSQL `btree_gist` exclusion constraint (`EXCLUDE USING gist (resource_id WITH =, during WITH &&) WHERE (status IN ('HELD','PAYMENT_PENDING','CONFIRMED'))`) mapping `SQLSTATE 23P01` to `409`; optional Redis coordination locks fail safe to DB when Redis is down. | [reservations.test.js](server/test/reservations.test.js) (20 concurrent holds x 3 runs, with & without Redis), [orders.test.js](server/test/orders.test.js) (10 parallel checkouts), [load-test-report.md](docs/load-test-report.md) `03-contention` (**20/20 rounds -> 1 winner, 980 conflicts, 0 5xx**) |
| **Overselling capacity-based services (e.g., catering)** | Atomic conditional SQL `UPDATE service_capacity SET reserved = reserved + $q WHERE reserved + $q <= capacity` plus `CHECK (reserved >= 0 AND reserved <= capacity)`. | [reservations.test.js](server/test/reservations.test.js) (`capacity=3`, 4 parallel holds), [verifyInvariants.js](server/scripts/verifyInvariants.js) (`capacity_consistency`) |
| **Partial failure leaving orphaned holds in multi-resource orders** | Orchestrated Saga (`sagaOrchestrator` in `saga_instances`) executing reverse-order idempotent compensation + advisory-locked crash recovery (`runSagaRecoveryTick`). | [saga.test.js](server/test/saga.test.js), [orders.test.js](server/test/orders.test.js), [verifyInvariants.js](server/scripts/verifyInvariants.js) (`no_stale_non_terminal_sagas`) |
| **Duplicate payments, concurrent retries & webhook replays** | Scoped `Idempotency-Key` + SHA-256 request hash (`409 REQUEST_IN_PROGRESS` / `422 IDEMPOTENCY_KEY_REUSED`), raw-body HMAC-SHA256 webhook verification (`timingSafeEqual`), and `UNIQUE (provider_event_id)` in `payment_transactions`. | [payments.test.js](server/test/payments.test.js), [load-test-report.md](docs/load-test-report.md) `04-duplicate-payment` (**200 concurrent calls across 20 held orders -> 20 exact charges, 0 5xx**) |
| **Event loss on crash & queue fan-out bottlenecks** | Transactional outbox inside business DB commits -> advisory-locked batched publisher (`OUTBOX_BATCH_SIZE=100`) -> ElasticMQ/SQS -> idempotent `ON CONFLICT` consumers + 5-attempt DLQs. | [workers_queues.test.js](server/test/workers_queues.test.js) (crash-before-delete, 5-attempt DLQ & redrive), [load-test-report.md](docs/load-test-report.md) `05-queue-stress` (**18x lift to `45.10 msg/s`, peak `124.21 msg/s`, drain `3,051 ms`, 0 DLQ**) |
| **Read latency without sacrificing booking correctness** | Redis cache-aside (`83%–91%` hit rate) + OpenSearch `external_gte` versioned catalog search with automatic PostgreSQL fallback; checkout reads live DB (`bypassCache: true`) and never trusts cache. | [search.test.js](server/test/search.test.js), [redis_coordination.test.js](server/test/redis_coordination.test.js), [load-test-report.md](docs/load-test-report.md) `06-mixed-journey` (`API_REPLICAS=2`: **`658.66 RPS`**, **`90.92 ms` client P95**) |
| **Cancellation races, over-refunds & stale policy tiers** | Row-locked `SELECT ... FOR UPDATE` on `orders`, `409 PAYMENT_IN_PROGRESS` guard, minor-unit `floor` arithmetic, `409 POLICY_CHANGED` via `expected_refund_amount_minor`, and `BEFORE INSERT/UPDATE` SQL over-refund trigger on `refunds`. | [step14a_cancellation_refunds.test.js](server/test/step14a_cancellation_refunds.test.js) (parallel cancel-vs-pay race, concurrent refund trigger test, late webhook auto-refund) |
| **Revoking suspended tokens & immutable audit trail** | Synchronous DB check on login + `USER_AUTH_CACHE_TTL_SECONDS` (`30s` default, capped `<= 60s`) Redis auth status cache in `authN`; append-only `audit_logs` trigger (`UPDATE`/`DELETE` blocked) + recursive secret scrubbing. | [step14b_admin_audit.test.js](server/test/step14b_admin_audit.test.js) |
| **Verified reviews & atomic listing rating aggregates** | `FOR UPDATE OF o` order eligibility (`CONFIRMED` & ended) + `UNIQUE (order_item_id)`, atomic SQL `rating_sum += delta`, catalog outbox sync, and React JSX XSS escaping. | [step14c_reviews.test.js](server/test/step14c_reviews.test.js), [client/test/reviews.test.jsx](client/test/reviews.test.jsx) |

---

## Architecture Diagrams

### 1. System Context (Local Prod-Like Stack vs. Validated AWS Blueprint)

```mermaid
flowchart TB
  Browser["Browser (React 18 SPA)"] -->|"HTTP :8080 (local) / HTTPS (CF)"| Edge["Nginx Reverse Proxy (local) / CloudFront + S3 (AWS IaC)"]
  Edge -->|"/api/*"| API["Express Modular Monolith (Stateless API)"]
  Browser -->|"Presigned PUT (uploads/pending/*) & GET (properties/*)"| ObjectStore["MinIO (local) / S3 + Media CloudFront (AWS IaC)"]

  API -->|"Authoritative SQL + GiST + Triggers"| PG[("PostgreSQL 16")]
  API -->|"Advisory Locks, Cache-Aside, Auth Status TTL"| Redis[("Redis 7")]
  API -->|"Full-Text Search (Eventual)"| OS["OpenSearch 2.18 (with PG fallback)"]
  API -->|"Capture & Refund Calls"| PayMock["Mock Payment Provider (HMAC Webhooks)"]
  PayMock -->|"Signed Webhook"| Edge

  Sched["Worker Scheduler (Advisory-Locked Ticks)"] -->|"Polls Outbox, Sweeps Holds, Reconciles, Recovers Sagas"| PG
  Sched -->|"Publishes Event Envelopes"| Queues["ElasticMQ / SQS (4 Queues + 4 DLQs)"]
  Queues -->|"At-Least-Once Idempotent Consume"| Cons["Worker Consumer (Notify, Provider, Search Index, Analytics)"]
  Cons --> PG
  Cons --> OS
  Cons --> ObjectStore

  Prom["Prometheus"] -->|"Scrapes Internal Metrics (:9100, :9101)"| API
  Prom --> Sched
  Prom --> Cons
  Grafana["Grafana OSS (5 Dashboards)"] --> Prom
```

### 2. Booking, Payment & Async Confirmation Sequence

```mermaid
sequenceDiagram
  actor C as Customer
  participant API as Express API (Orders / Saga / Payments)
  participant Redis as Redis Lock (Optional)
  participant PG as PostgreSQL (Source of Truth)
  participant Pay as Payment Provider (Mock)
  participant SQS as Worker / ElasticMQ

  C->>API: POST /api/v1/orders { property_id, package_id?, during, guest_count }
  API->>PG: Validate ACTIVE items, event ownership & DB prices -> INSERT orders (PENDING) + order_items
  API-->>C: 201 Created (immutable price snapshots)

  C->>API: POST /api/v1/orders/:id/hold
  API->>Redis: SET lock:resource:{id} token NX PX 5000 (skip cleanly if Redis down)
  API->>PG: BEGIN -> lazy expire stale HELD -> INSERT reservations (23P01 on overlap) -> outbox -> COMMIT
  API->>Redis: Release lock (Lua compare-and-delete)
  API-->>C: 200 OK (order HELD, hold_expires_at = +600s)

  C->>API: POST /api/v1/payments + Idempotency-Key
  API->>PG: Record idempotency_keys (IN_PROGRESS) -> verify remaining hold >= 60s -> payment PROCESSING
  API->>Pay: Charge request (paymentId as provider key)
  API-->>C: 202 Accepted (or 200 replay on duplicate key)

  Pay->>API: POST /api/v1/payments/webhook (raw body + HMAC-SHA256)
  API->>PG: INSERT payment_transactions (ON CONFLICT ignore duplicate) -> guard hold unexpired -> CONFIRMED + outbox
  SQS->>PG: Poll outbox -> SQS -> send notifications, provider actions & update search index
```

### 3. Persisted Saga State Machine (`saga_instances`)

```mermaid
stateDiagram-v2
  [*] --> STARTED
  STARTED --> HOLDING_PROPERTY: Begin hold saga
  STARTED --> HOLDING_SERVICES: Property not included
  HOLDING_PROPERTY --> HOLDING_SERVICES: Property held
  HOLDING_PROPERTY --> COMPENSATING: Hold failed
  HOLDING_SERVICES --> AWAITING_PAYMENT: All services held
  HOLDING_SERVICES --> COMPENSATING: Service conflict (reverse release)
  AWAITING_PAYMENT --> PAYING: Payment initiated
  AWAITING_PAYMENT --> COMPENSATING: Hold expired before payment
  AWAITING_PAYMENT --> CANCELLING: Customer/Admin cancel (releases holds)
  PAYING --> CONFIRMING: Webhook SUCCESS
  PAYING --> COMPENSATING: Webhook FAILED
  CONFIRMING --> COMPLETED: Reservations confirmed + order CONFIRMED
  CONFIRMING --> REFUNDING: Hold expired or order cancelled before confirm
  COMPENSATING --> FAILED: Holds released cleanly
  COMPLETED --> CANCELLING: Post-confirm cancel requested
  REFUNDING --> CANCELLED: Full refund processed
  CANCELLING --> CANCELLED: Holds released / refund SUCCEEDED (or 0% tier)
```

---

## Quick Start

### Prerequisites
- Docker Engine & Docker Compose (`docker compose`)
- Node.js `v22.14.0+` and `npm`

### Option A: Development Mode (`docker compose` Infra + Local Node/Vite)

1. **Clone and install dependencies:**
   ```bash
   git clone https://github.com/AdityaXwhiz/Nestly.git
   cd Nestly
   npm --prefix server ci
   npm --prefix client ci
   ```

2. **Start local infrastructure containers** (PostgreSQL on `:5433`, Redis on `:6380`, ElasticMQ on `:9324`, MinIO on `:9000`, OpenSearch on `:9200`):
   ```bash
   docker compose up -d --wait
   ```

3. **Create `.env` configured for local dev containers** (uses Node so secret generation works identically on macOS and Linux):
   ```bash
   node -e '
     const fs = require("fs");
     const crypto = require("crypto");
     let s = fs.readFileSync(".env.example", "utf8");
     const rand = (n = 32) => crypto.randomBytes(n).toString("hex");
     s = s.replace(/replace_with_strong_postgres_password/g, "nestly_dev")
          .replace(/replace_with_a_secure_random_string_at_least_32_chars/g, rand())
          .replace(/replace_with_payment_webhook_secret_at_least_32_characters/g, rand())
          .replace(/replace_with_local_s3_sqs_access_key/g, "nestly_local_key")
          .replace(/replace_with_local_s3_sqs_secret_key/g, "nestly_local_secret")
          .replace(/replace_with_minio_root_user/g, "nestly_local_key")
          .replace(/replace_with_minio_root_password/g, "nestly_local_secret")
          .replace(/replace_with_grafana_admin_password/g, rand(16));
     fs.writeFileSync(".env", s);
   '
   ```

4. **Initialize schema, queues, storage, and demo catalog:**
   ```bash
   npm --prefix server run migrate:up
   npm --prefix server run init
   npm --prefix server run seed:demo
   npm --prefix server run search:reindex
   ```

5. **Run API, Workers, Mock Payment Provider, and React Client** (separate terminals or background processes):
   ```bash
   # Terminal 1: API (:3000)
   npm --prefix server run dev

   # Terminal 2: Background workers + schedulers
   npm --prefix server run worker

   # Terminal 3: Local HMAC mock payment provider (:3001)
   WEBHOOK_TARGET_URL=http://localhost:3000/api/v1/payments/webhook npm --prefix server run mock-provider

   # Terminal 4: React SPA (:5173)
   npm --prefix client run dev
   ```
   Open **`http://localhost:5173`**.

---

### Option B: Production-Like Local Stack (`docker-compose.prod.yml` on `:8080`)

Run the full containerized stack (Postgres, Redis, ElasticMQ, MinIO, OpenSearch, one-off `migrate` + `init` jobs, Express API, split `worker-scheduler` & `worker-consumer`, `mock-provider`, and unprivileged Nginx client) on a single origin at **`http://localhost:8080`**:

1. **Stop the dev Compose stack first** (so ports `8080` and `9000` are free):
   ```bash
   docker compose down
   ```

2. **Generate `.env.prod` with strong random secrets** (production mode refuses to start with placeholders):
   ```bash
   node -e '
     const fs = require("fs");
     const crypto = require("crypto");
     let s = fs.readFileSync(".env.example", "utf8");
     const rand = (n = 32) => crypto.randomBytes(n).toString("hex");
     const minioUser = "minio" + crypto.randomBytes(6).toString("hex");
     const minioPass = rand(16);
     s = s.replace(/replace_with_strong_postgres_password/g, rand(16))
          .replace(/replace_with_a_secure_random_string_at_least_32_chars/g, rand())
          .replace(/replace_with_payment_webhook_secret_at_least_32_characters/g, rand())
          .replace(/replace_with_minio_root_user/g, minioUser)
          .replace(/replace_with_minio_root_password/g, minioPass)
          .replace(/replace_with_local_s3_sqs_access_key/g, minioUser)
          .replace(/replace_with_local_s3_sqs_secret_key/g, minioPass)
          .replace(/replace_with_grafana_admin_password/g, rand(16));
     fs.writeFileSync(".env.prod", s);
   '
   ```

3. **Build and boot the stack:**
   ```bash
   docker compose --env-file .env.prod -f docker-compose.prod.yml up --build -d --wait
   ```

4. **Verify end-to-end smoke flow and invariants:**
   ```bash
   SMOKE_BASE_URL=http://localhost:8080 npm run smoke
   docker compose --env-file .env.prod -f docker-compose.prod.yml exec -T worker-scheduler node scripts/verifyInvariants.js --timeout-ms 15000
   ```

5. **Seed optional local demo accounts** *(local dev/demo use only; `seed:demo` refuses `NODE_ENV=production`)*:
   ```bash
   docker compose --env-file .env.prod -f docker-compose.prod.yml run --rm -e NODE_ENV=development api npm run seed:demo
   docker compose --env-file .env.prod -f docker-compose.prod.yml run --rm -e NODE_ENV=development api npm run search:reindex
   ```

6. **Tear down:**
   ```bash
   docker compose --env-file .env.prod -f docker-compose.prod.yml down
   ```

### Demo Accounts & Admin Bootstrap

| Role | Email | Password | Created By |
|---|---|---|---|
| **Customer** | `customer@example.test` | `DemoPass123!` | `npm run seed:demo` |
| **Host** | `host@example.test` | `DemoPass123!` | `npm run seed:demo` |
| **Provider** | `provider@example.test` | `DemoPass123!` | `npm run seed:demo` |
| **Admin** | *(user-defined)* | *(user-defined)* | `ADMIN_EMAIL=admin@nestly.local ADMIN_PASSWORD='ChangeMe123!' npm run admin:create` |

---

## Repository Layout

```text
nestly/
├── .github/workflows/          # ci.yml (lint, tests, prod smoke + k6 + invariants, TF validate) & disabled deploy.yml
├── client/                     # React 18 + Vite SPA, Nginx reverse-proxy config, Vitest + jest-axe tests
├── docs/
│   ├── Nestly_BRD.pdf / HLD.pdf / LLD.pdf
│   ├── adr/                    # 11 Architecture Decision Records (0001..0011)
│   ├── load-test-report.md     # k6 benchmarks, bottleneck tuning, 2-replica scale test
│   ├── DEVIATIONS.md           # Spec-to-implementation diffs & rationale
│   ├── RESUME.md               # Measured resume bullets & 60s walkthrough
│   └── TRACEABILITY.md         # Honest FR-001..015 & BR-01..08 mapping
├── infrastructure/
│   ├── aws/                    # Validated-only Terraform (ECS Fargate, RDS, ElastiCache, SQS, S3/CF)
│   └── observability/          # Prometheus configs, alert rules (normal + chaos), 5 Grafana dashboards
├── load-tests/k6/              # 6 k6 scenarios + 10s CI smoke script
├── server/
│   ├── migrations/             # 001..025 versioned PostgreSQL migrations
│   ├── scripts/                # smoke.js, chaosCheck.js, verifyInvariants.js, seedLoadTest.js, runLoadTest.js, createAdmin.js
│   ├── src/
│   │   ├── config/             # Strict Zod env parser + shared EVENT_TYPES taxonomy
│   │   ├── middleware/         # requestId, structured logger, rateLimit, authN (with Redis TTL cache), authZ, validate, errorHandler
│   │   ├── infrastructure/     # pg pool/tx, redis cache/lock, sqs/dlq, s3, opensearch, payment adapter, metrics, seed
│   │   ├── modules/            # auth, users, properties, providers, services, events, packages, availability, reservations, orders, payments, reviews, search, notifications, admin, outbox
│   │   └── workers/            # Split consumers & advisory-locked schedulers
│   └── test/                   # 240 unit, concurrency & integration tests across 89 suites
├── docker-compose.yml          # Local dev infrastructure + optional observability profile
├── docker-compose.prod.yml     # Single-origin production-like local stack
├── CHANGELOG.md                # Release notes (v1.0.0)
├── LICENSE                     # MIT License
└── SECURITY.md                 # Threat model & security controls
```

---

## How to Run Checks & Test Suites

> **Prerequisites:** Start dev containers first (`docker compose up -d --wait`) and ensure `.env` exists and `npm --prefix server run migrate:up && npm --prefix server run init` have been run before running server checks or `verify:invariants` (ElasticMQ queues live in memory).

| Check | Exact Command | Observed Scope / Notes |
|---|---|---|
| **Server Unit & Integration Tests** | `cd server && NODE_ENV=test npm test` | Runs sequentially (`--test-concurrency=1`): **240 tests / 89 suites** covering auth, CRUD, concurrency, Saga, webhooks, cancellation triggers, moderation/audit, reviews, events/packages, workers/DLQ, and invariants. |
| **Client Lint** | `npm --prefix client run lint` | ESLint (`eslint .`) across all React source and test files. |
| **Client Unit & A11y Tests** | `npm --prefix client test` | Vitest (`vitest run`): **45 tests / 13 files** including `jest-axe` accessibility and XSS escaping checks. |
| **Client Production Build** | `npm --prefix client run build` | Vite production bundle (`vite build` -> `client/dist/`). |
| **DB & SQS Invariants (19 checks)** | `npm run verify:invariants` | Evaluates 19 SQL/OpenSearch/SQS checks; pass `--require-mock-stats` when verifying alongside `mock-provider` `/stats`. |
| **End-to-End API Smoke** | `npm run smoke` | Creates live host, provider, customer, listing, order, hold, idempotent payment, and polls until `CONFIRMED`. |
| **Chaos Fault-Injection Check** | `docker compose --env-file .env.prod -f docker-compose.prod.yml -f docker-compose.chaos.yml up --build -d --wait && CHAOS_ENABLED=true npm run chaos:check` | Stops containers/injects poison payloads to prove Prometheus alerts fire and recover (`nestly-prod` project only). |
| **k6 Load Scenarios** | `LOADTEST_ENABLED=true ENV_FILE=.env.loadtest npm run loadtest:run -- 01-search-normal` | Runs in isolated `nestly-load` project; see [load-tests/README.md](load-tests/README.md) & [docs/load-test-report.md](docs/load-test-report.md). |
| **AWS Terraform Validation** | `bash infrastructure/aws/scripts/validate.sh` | Runs `terraform fmt`, `validate`, `tflint`, `checkov`, mock `terraform test`, and offline `plan` via pinned Docker images. **Never applies.** |

---

## Observability, Load Testing & Key Domain Rules

### Metrics, Tracing & Alerting
Metrics (`/metrics`) bind strictly to unexposed internal ports (`API_METRICS_PORT=9100`, `WORKER_METRICS_PORT=9101`) and Nginx returns `404` on `/metrics`. Dev observability runs via `docker compose --profile observability up -d` (`Prometheus` `http://127.0.0.1:9090`, `Grafana` `http://127.0.0.1:3001`). Every HTTP call propagates sanitized `X-Request-Id` (`[A-Za-z0-9._-]{8,64}`) and `origin_request_id` through outbox rows, SQS envelopes, consumer logs, and payment webhooks. Alert definitions live in [alerts.yml](infrastructure/observability/prometheus/alerts.yml) (`ElevatedHttp5xxRate`, `HighHttpP95Latency`, `DbPoolWaitingClients`, `SqsDlqNotEmpty`, `OutboxUnpublishedLagHigh`, `HighWorkerMessageAge`, `PaymentsStuckProcessing`, `SagasStaleNonTerminal`, `RedisDependencyDown`, `SearchDependencyDown`, `CoreDependencyDown`, `TargetDown`, plus cancellation/refund failure alerts).

### Summary of Domain Lifecycles (Steps 7b, 14A, 14B, 14C)
- **Order Cancellation & Refunds (`Step 14A`, BRD BR-07 & D-1):** Configurable policy tiers in `CANCELLATION_POLICY_TIERS` evaluated against booking start (`>=7d: 100%`, `>=2d: 50%`, `<2d: 0%`, after start blocked `409 NOT_CANCELLABLE`); platform absorbs provider fees; integer minor units rounded down (`floor`); `expected_refund_amount_minor` preview guard (`409 POLICY_CHANGED`); `ADMIN` cancellations refund 100%; `refunds` SQL trigger prevents concurrent over-refunding.
- **Admin Moderation & Audit (`Step 14B`, BRD FR-015):** `users.status` (`ACTIVE | SUSPENDED`) checked synchronously at login and within `<=60s` (`USER_AUTH_CACHE_TTL_SECONDS`) on JWT requests; listing suspension bumps `version` and removes search docs; `audit_logs` enforces append-only immutability via DB trigger and scrubs sensitive keys; bootstrap first admin via `npm run admin:create`.
- **Reviews (`Step 14C`, BRD FR-014, BR-08):** Eligible only for owner `CUSTOMER` after `CONFIRMED` booking end (`upper(orders.during) <= now()`), max once per `order_item_id`, 14-day author edit window, admin hide writes `REVIEW_HIDE` audit row, atomic SQL `rating_sum`/`rating_count` updates synced to OpenSearch (`min_rating` & `sort=rating`), public GET exposes first name only, `review.created` notifies host/provider once.
- **Events & Packages (`Step 7b`, BRD FR-006):** Shared 7-value `EVENT_TYPES` enum across `events` (owner CRUD), admin-curated `packages` (no separate package price; hidden publicly if any bundled service is non-`ACTIVE`), `properties.supported_event_types` (GIN + OpenSearch filter), and `POST /orders` package expansion (`422 ITEM_INVALID` naming inactive or full items).

---

## Known Limitations & Future Work

1. **Refresh Tokens & `httpOnly` Cookies:** Auth currently issues 15-minute bearer JWTs in memory/storage without rotating `httpOnly` refresh cookies or server-side refresh token revocation lists.
2. **Real Payment Gateway Adapter:** Checkout runs against an internal HMAC-signed `mock-provider` (`PAYMENT_PROVIDER=mock`); wiring Stripe or Razorpay test/live SDKs and external webhook signature headers (`Stripe-Signature` / `X-Razorpay-Signature`) is left as a concrete adapter slot in `server/src/infrastructure/payment/`.
3. **Distributed Tracing Collector:** Structured JSON logs correlate requests via `reqId` and `origin_request_id`, without OpenTelemetry trace span export to Jaeger/Tempo/X-Ray yet.
4. **Host & Provider Payouts (BRD D-5):** The `payouts` schema exists (`012`), while automated settlement, split payouts, and tax/ledger accounting are intentionally deferred ([ADR 0010](docs/adr/0010-payouts-deferred-d5.md)).
5. **Frontend Console Parity (`F0–F4`):** Dedicated React UI screens for Admin moderation, Customer Saved Events, Curated Packages, and UI visual polish follow in the upcoming `F0–F4` frontend phase.
6. **Multi-Region Availability:** Single-region Multi-AZ architecture ([ADR 0011](docs/adr/0011-ecs-fargate-over-ec2.md)) targets regional resilience; active-active multi-region DB writes remain an explicit non-goal (BRD Section 2).

---

## Engineering Docs & License

- [Architecture Decision Records (`docs/adr/`)](docs/adr/README.md)
- [Requirements & Business Rules Traceability (`docs/TRACEABILITY.md`)](docs/TRACEABILITY.md)
- [Spec-to-Implementation Deviations (`docs/DEVIATIONS.md`)](docs/DEVIATIONS.md)
- [Load-Test & Bottleneck Report (`docs/load-test-report.md`)](docs/load-test-report.md)
- [Resume Highlights & 60s Walkthrough (`docs/RESUME.md`)](docs/RESUME.md)
- [Threat Model & Security Controls (`SECURITY.md`)](SECURITY.md)
- [Release Notes (`CHANGELOG.md`)](CHANGELOG.md)
- Licensed under the [MIT License](LICENSE).
