# Nestly

**Property and event-services marketplace ("one order, one payment").**

Nestly allows customers to plan an event, pair an exclusive venue with event services (catering, decoration, photography, cake, music) or curated bundles, validate availability atomically, hold multi-party inventory, pay once, and track asynchronous fulfilment, cancellations, refunds, and verified post-stay reviews.

> **AWS Infrastructure Status:** **Validated, not deployed.** All Terraform modules in [infrastructure/aws/](infrastructure/aws/README.md) have been formatted, linted (`tflint`), security-scanned (`checkov`), mock-tested (`terraform test`), and offline-planned without applying or provisioning live AWS resources.

---

## Showcase Screenshots & Performance

Captured from the production client build (`client/dist/`) against the cleanly seeded Nestly catalog (`npm run db:reset-demo -- --yes`: 60 venues, 120 event services, 5 curated packages, responsive `480w`/`960w` WebP media). Full Lighthouse Desktop & Mobile benchmarks and bundle-splitting metrics live in **[docs/lighthouse-report.md](docs/lighthouse-report.md)** (Desktop Performance **`100` Home / `98` Results / `99` Venue Detail**, **`100` Accessibility**, **`100` SEO**, **`0` CLS** across all audited desktop pages).

| Journey Screen | Desktop (`1280 px`) | Tablet (`768 px`) & Mobile (`360 px`) |
|---|---|---|
| **Home Discovery** — sticky header, Where/When/Who search pill, event chips, city carousel & saffron event services | ![Home Desktop](docs/screenshots/final-home-1280.png) | [Tablet 768px](docs/screenshots/final-home-768.png) · [Mobile 360px](docs/screenshots/final-home-360.png) |
| **Venue Results & Map** — filter chips, live-count Filters modal, per-day INR rates, "Services available" hints & Leaflet map | ![Results Desktop](docs/screenshots/final-results-1280.png) | [Tablet 768px](docs/screenshots/final-results-768.png) · [Mobile 360px](docs/screenshots/final-results-360.png) |
| **Venue Detail** — 5-photo mosaic + Lightbox, Host profile link, availability calendar, saffron services recommendations | ![Venue Detail Desktop](docs/screenshots/final-venue-1280.png) | [Tablet 768px](docs/screenshots/final-venue-768.png) · [Mobile 360px](docs/screenshots/final-venue-360.png) |
| **Unified Event Booking Builder (Core USP)** — venue + curated packages + event services with authoritative live server INR total | ![Event Booking Builder Desktop](docs/screenshots/final-builder-1280.png) | [Tablet 768px](docs/screenshots/final-builder-768.png) · [Mobile 360px](docs/screenshots/final-builder-360.png) |
| **Customer Trips & Itinerary** — upcoming/past/cancelled tabs, `.ics` calendar export, printable receipt, refunds & reviews | ![Trips Desktop](docs/screenshots/final-trips-1280.png) | [Tablet 768px](docs/screenshots/final-trips-768.png) · [Mobile 360px](docs/screenshots/final-trips-360.png) |
| **Host Operations Dashboard** — revenue KPIs, 5-step venue wizard with map pin & photo manager, blocked-date calendar | ![Host Dashboard Desktop](docs/screenshots/final-host-1280.png) | [Tablet 768px](docs/screenshots/final-host-768.png) · [Mobile 360px](docs/screenshots/final-host-360.png) |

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

### Option C: Free Cloud Hosting (Zero Credit Card — Supabase + Render)

For a live public HTTPS deployment with zero credit card required, Nestly includes a single-container hosted mode (`Dockerfile.hosted`, serving the React SPA and Express API from the same origin with `SERVE_CLIENT=true`, `HOSTED_SINGLE_PROCESS=true`, and `AUTO_MIGRATE=true`):
- Follow the step-by-step walkthrough in [docs/DEPLOY_FREE.md](docs/DEPLOY_FREE.md) (Supabase Free PostgreSQL + S3-compatible Storage + Render Free Web Service, optional Upstash Redis).
- One-time catalog & WebP photo seeding against Supabase: `npm --prefix server run hosted:seed`.

### Demo Accounts, Catalog Seed & Admin Bootstrap

> **Demo Data Only:** All seeded accounts, venues, services, packages, bookings, notifications, and reviews created by `npm --prefix server run seed:demo` (refuses `NODE_ENV=production`) are synthetic demonstration fixtures for local development and evaluation. Seed photography is licensed under the free Unsplash License and attributed in [server/seed-assets/CREDITS.md](server/seed-assets/CREDITS.md).

| Role | Demo Login (Password: `DemoPass123!`) | Seeded Demo Dataset |
|---|---|---|
| **Customer** | `customer@example.test` *(plus 5 additional `*.demo@example.test` reviewers)* | Upcoming/cancelled sample bookings, saved event, favorites, notifications |
| **Host** | `host@example.test` *(plus 11 additional `host2..12.demo@example.test` accounts)* | **60 demo properties** across **8 Indian cities** (all 10 property types, `3–6` photos each) |
| **Provider** | `provider@example.test` *(plus 11 additional `provider2..12.demo@example.test` vendors)* | **120 demo services** across all categories (`2–3` photos each), **5 curated packages**, historical verified reviews |
| **Admin** | *(user-defined)* | Bootstrapped via `ADMIN_EMAIL=admin@nestly.local ADMIN_PASSWORD='ChangeMe123!' npm run admin:create` |

---

## Repository Layout

```text
nestly/
├── .github/workflows/          # ci.yml (lint, tests, prod smoke + k6 + invariants, TF validate) & disabled deploy.yml
├── client/                     # React 18 + Vite SPA, Nginx reverse-proxy config, Vitest + jest-axe tests
├── docs/
│   ├── Nestly_BRD.pdf / HLD.pdf / LLD.pdf
│   ├── adr/                    # 11 Architecture Decision Records (0001..0011)
│   ├── screenshots/            # Final responsive showcase screenshots (360, 768, 1280 px)
│   ├── lighthouse-report.md    # Phase 4 Google Lighthouse scores, CWV, code-splitting & WebP savings
│   ├── load-test-report.md     # k6 benchmarks, bottleneck tuning, 2-replica scale test
│   ├── DEVIATIONS.md           # Spec-to-implementation diffs & rationale
│   ├── RESUME.md               # Measured resume bullets & 60s walkthrough
│   └── TRACEABILITY.md         # Honest FR-001..015 & BR-01..08 mapping
├── infrastructure/
│   ├── aws/                    # Validated-only Terraform (ECS Fargate, RDS, ElastiCache, SQS, S3/CF)
│   └── observability/          # Prometheus configs, alert rules (normal + chaos), 5 Grafana dashboards
├── load-tests/k6/              # 6 k6 scenarios + 10s CI smoke script
├── server/
│   ├── migrations/             # 001..029 versioned PostgreSQL migrations
│   ├── scripts/                # smoke.js, chaosCheck.js, verifyInvariants.js, seedLoadTest.js, runLoadTest.js, createAdmin.js
│   ├── seed-assets/            # Compressed <=250 KB Unsplash demo photos + manifest.json + CREDITS.md
│   ├── src/
│   │   ├── config/             # Strict Zod env parser, EVENT_TYPES & catalog taxonomies
│   │   ├── middleware/         # requestId, structured logger, rateLimit, authN (with optionalAuthN & Redis TTL cache), authZ, validate, errorHandler
│   │   ├── infrastructure/     # pg pool/tx, redis cache/lock, sqs/dlq, s3, opensearch, payment adapter, metrics, seed
│   │   ├── modules/            # auth, users, properties, providers, services, favorites, host, events, packages, availability, reservations, orders, payments, reviews, search, notifications, admin, outbox
│   │   └── workers/            # Split consumers & advisory-locked schedulers
│   └── test/                   # Unit, concurrency, integration, and Phase F0 foundation tests
├── docker-compose.yml          # Local dev infrastructure + optional observability profile
├── docker-compose.prod.yml     # Single-origin production-like local stack
├── CHANGELOG.md                # Release notes (v1.0.0)
├── LICENSE                     # MIT License
└── SECURITY.md                 # Threat model & security controls
```

---

## Contributing & How to Run Checks

> **Prerequisites:** Start dev containers first (`docker compose up -d --wait`) and ensure `.env` exists and `npm --prefix server run migrate:up && npm --prefix server run init` have been run before running server checks or `verify:invariants` (ElasticMQ queues live in memory).

### Contributing Guidelines
- Follow ES module JavaScript only (no TypeScript), strict `routes -> controller -> validation -> service -> repository` layering, parameterized SQL only, `.strict()` Zod schemas, and single-module DB table ownership (see [AGENTS.md](AGENTS.md)).
- Keep secrets strictly out of git (`.env` / `.env.prod` are gitignored; keep [.env.example](.env.example) synced when adding env keys).
- Before opening a PR on `main`, ensure client lint/tests/build, server tests, `verify:invariants`, and `.github/workflows/ci.yml` (`build-and-smoke` + `terraform-validate`) pass cleanly.

### Running Tests Safely (Isolated Test Environment)
Tests **never** touch the development demo database (`nestly`). `server/test/setup/testEnv.js` (loaded automatically by `npm test` via `node --import`) swaps in isolated test targets and **refuses to run** unless the database name ends in `_test` (enforced both in the test preload and in `server/src/config/env.js` when `NODE_ENV=test`):
- **PostgreSQL:** `TEST_DATABASE_URL` (e.g. `nestly_test`, created & migrated automatically by `npm run db:test:setup` / `pretest`)
- **Redis:** `TEST_REDIS_URL` (defaults to logical DB `/15` so test `FLUSHDB` never wipes dev caches)
- **SQS / ElasticMQ:** `TEST_SQS_QUEUE_PREFIX=test-` (test purges never touch dev queues)
- **MinIO / S3:** `TEST_S3_BUCKET=nestly-media-test`
- **OpenSearch:** `TEST_OPENSEARCH_INDEX_PREFIX=nestly_test`

To reset the local **development** demo database back to a clean seeded catalog with photos, responsive WebP variants, search indices, and verified invariants (refuses production, `_test`, and `_e2e` databases):
```bash
npm run db:reset-demo -- --yes
```

To reset the dedicated **Playwright E2E** database (`nestly_e2e`, Redis `/14`, `e2e-*` queues, `nestly-media-e2e`, `nestly_e2e_*` OpenSearch indices — automatically invoked by Playwright `globalSetup`, refuses any DB not ending in `_e2e` or `_test`):
```bash
npm run db:e2e:reset
```

### Responsive WebP Media Key Convention
At seed time and upon listing image confirmation (`sharp`), Nestly generates responsive `480w` and `960w` WebP variants alongside the original object under `{prefix}/{entityId}/{imageId}_w{width}.webp` (for example `properties/<propertyId>/<imageId>_w480.webp` and `_w960.webp`). API responses return `srcset` metadata and clients render `<img srcSet sizes width height loading="lazy" decoding="async">`.
- **Measured image transfer size (1280px):** `/properties` dropped from **2,075 KB** (12 JPEGs, avg **173 KB/image**) to **429 KB** (16 WebP images, avg **27 KB/image** — **79.3%** total reduction, **84.4%** per-image reduction). The new Home discovery page (`/`) renders **46 photos** across city tiles, 3 city carousels, 10 service categories, packages, and top-rated venues in **1,739 KB** (avg **38 KB/image**).

### Check & Test Matrix

| Check | Exact Command | Observed Scope / Notes |
|---|---|---|
| **Server Unit & Integration Tests** | `cd server && npm test` | Runs `db:test:setup` (`pretest`) then sequentially (`--test-concurrency=1`) on `nestly_test`: **284 tests / 111 suites** covering auth, rotating refresh tokens & family reuse detection, CSRF defenses, password change & revocation, profile/avatars, public host profiles & active listings, server-computed package totals, in-app messaging (`PROPERTY`/`SERVICE`/`ORDER`), live Server-Sent Events (SSE) streaming, venue experience & pre-selected recommendations, admin listing moderation lists, provider profile updates, host reviews feed, BR-04-safe order display enrichment, CRUD, concurrency, batch property/service availability, home discovery feed, WebP variants, Saga, webhooks, cancellation triggers, moderation/audit, reviews, events/packages, Phase F0/0/1/2/3 foundations, workers/DLQ, and invariants. |
| **Client Lint** | `npm --prefix client run lint` | ESLint (`eslint .` with `eslint-plugin-jsx-a11y`) across all React source, scripts, unit test, and Playwright E2E files. |
| **Client Contrast Gate** | `npm --prefix client run verify:contrast` | Automated WCAG AA (`>= 4.5:1`) contrast verifier across all **26** design-system text and button colour pairs. |
| **Client Unit & A11y Tests** | `npm --prefix client test` | Vitest (`vitest run`): **69 tests / 19 files** including `jest-axe` accessibility on Home, Results, Auth Modal, Event Plan Drawer, PropertyDetail (with Venue Experience & Pre-Selected Setups), Messages inbox, HostProfile, ServiceDetail, EventPlanner, BookingBuilder, Trips (`OrdersList`), OrderStatus/Cancellation/Reviews, Host Dashboard & Listing Wizard, Provider Dashboard, and Admin Console, plus RFC 5545 `.ics` generation, single-flight refresh retry, Guest favourite rule, date validation, and contrast test. |
| **Client Production Build & Leak Gate** | `npm --prefix client run build && npm --prefix client run verify:prod-bundle` | Route-code-split Vite production bundle (`client/dist/`: entry `107.52 kB` / `30.61 kB` gzip, 22 lazy routes including `/messages`, 6 vendor chunks, `0` chunk warnings) + automated scan proving zero dev-only demo credentials exist across all `62` assets. |
| **Client Playwright E2E & Live A11y (Prod Build)** | `npm --prefix client run test:e2e:prod` | **24 Playwright Chromium tests** against the built `client/dist/` bundle and dedicated `nestly_e2e` database (`:3005` / `:5174` + `mock-provider` `:3011`, never touches demo DB): rotating-refresh auth & cross-tab sync, short `JWT_TTL=2s` refresh, city/search/dates/guests carry-through, Leaflet map, favourite-after-login, account profile & password change, Venue Detail Lightbox/Host Profile/Event Plan Drawer, interactive **Experience the Venue** walkthrough + **pre-selected setup 1-click booking**, **two-browser real-time In-App Messaging via SSE without reload**, **3 services + 1 curated package** live server total -> hold -> HMAC webhook `CONFIRMED` -> `.ics` & print receipt -> cancel with refund preview, verified review create/edit/delete, Host 5-step wizard + real MinIO photo upload + calendar blocks, Provider service creation + real MinIO photo upload + profile edit, Admin moderation + audit logs, **live-browser `axe-core` WCAG 2.0 A/AA across all 17 routes including `/messages` (0 violations)**, and keyboard focus-trap/restoration walkthrough. |
| **Google Lighthouse Audit** | See [docs/lighthouse-report.md](docs/lighthouse-report.md) | Lighthouse 13.6.0 on Home, Results & Venue Detail (Desktop & Mobile): Desktop Perf **`100` / `98` / `99`**, Accessibility **`100`** on all 6 runs, SEO **`100`** on all 6 runs, CLS **`0`** on all Desktop pages (`0`–`0.004` Mobile). |
| **Containerized Prod-Like Stack** | `docker compose --env-file .env.prod -f docker-compose.prod.yml up --build -d --wait && SMOKE_BASE_URL=http://localhost:8080 npm run smoke` | Standalone `client/Dockerfile` (Nginx + gzip + immutable `/assets/*`) & `server/Dockerfile` builds verified with `.env` absent, live end-to-end booking confirmation via `:8080`, and in-container `verifyInvariants.js` (`22/22 PASSED`). |
| **Demo DB Reset (Dev Only)** | `npm run db:reset-demo -- --yes` | Truncates dev DB, applies migrations, clears dev Redis caches/queues, seeds 60 venues + 120 services + 5 packages with WebP variants, reindexes OpenSearch, and runs all 22 invariants. |
| **DB & SQS Invariants (22 checks)** | `npm run verify:invariants` | Evaluates 22 SQL/OpenSearch/SQS checks; pass `--require-mock-stats` when verifying alongside `mock-provider` `/stats`. |
| **End-to-End API Smoke** | `npm run smoke` | Creates live host, provider, customer, listing, order, hold, idempotent payment, and polls until `CONFIRMED`. |
| **Chaos Fault-Injection Check** | `docker compose --env-file .env.prod -f docker-compose.prod.yml -f docker-compose.chaos.yml up --build -d --wait && CHAOS_ENABLED=true npm run chaos:check` | Stops containers/injects poison payloads to prove Prometheus alerts fire and recover (`nestly-prod` project only). |
| **k6 Load Scenarios** | `LOADTEST_ENABLED=true ENV_FILE=.env.loadtest npm run loadtest:run -- 01-search-normal` | Runs in isolated `nestly-load` project; see [load-tests/README.md](load-tests/README.md) & [docs/load-test-report.md](docs/load-test-report.md). |
| **AWS Terraform Validation** | `bash infrastructure/aws/scripts/validate.sh` | Runs `terraform fmt`, `validate`, `tflint`, `checkov`, mock `terraform test`, and offline `plan` via pinned Docker images. **Never applies.** |

---

## Observability, Load Testing & Key Domain Rules

### Metrics, Tracing & Alerting
Metrics (`/metrics`) bind strictly to unexposed internal ports (`API_METRICS_PORT=9100`, `WORKER_METRICS_PORT=9101`) and Nginx returns `404` on `/metrics`. Dev observability runs via `docker compose --profile observability up -d` (`Prometheus` `http://127.0.0.1:9090`, `Grafana` `http://127.0.0.1:3001`). Every HTTP call propagates sanitized `X-Request-Id` (`[A-Za-z0-9._-]{8,64}`) and `origin_request_id` through outbox rows, SQS envelopes, consumer logs, and payment webhooks. Alert definitions live in [alerts.yml](infrastructure/observability/prometheus/alerts.yml) (`ElevatedHttp5xxRate`, `HighHttpP95Latency`, `DbPoolWaitingClients`, `SqsDlqNotEmpty`, `OutboxUnpublishedLagHigh`, `HighWorkerMessageAge`, `PaymentsStuckProcessing`, `SagasStaleNonTerminal`, `RefundsStuckPending`, `RefundsFailed`, `RedisDependencyDown`, `SearchDependencyDown`, `CoreDependencyDown`, `TargetDown`).

### Summary of Domain Lifecycles (Steps 7b, 14A, 14B, 14C)
- **Order Cancellation & Refunds (`Step 14A`, BRD BR-07 & D-1):** Configurable policy tiers in `CANCELLATION_POLICY_TIERS` evaluated against booking start (`>=7d: 100%`, `>=2d: 50%`, `<2d: 0%`, after start blocked `409 NOT_CANCELLABLE`); platform absorbs provider fees; integer minor units rounded down (`floor`); `expected_refund_amount_minor` preview guard (`409 POLICY_CHANGED`); `ADMIN` cancellations refund 100%; `refunds` SQL trigger prevents concurrent over-refunding.
- **Admin Moderation & Audit (`Step 14B`, BRD FR-015):** `users.status` (`ACTIVE | SUSPENDED`) checked synchronously at login and within `<=60s` (`USER_AUTH_CACHE_TTL_SECONDS`) on JWT requests; listing suspension bumps `version` and removes search docs; `audit_logs` enforces append-only immutability via DB trigger and scrubs sensitive keys; bootstrap first admin via `npm run admin:create`.
- **Reviews (`Step 14C`, BRD FR-014, BR-08):** Eligible only for owner `CUSTOMER` after `CONFIRMED` booking end (`upper(orders.during) <= now()`), max once per `order_item_id`, 14-day author edit window, admin hide writes `REVIEW_HIDE` audit row, atomic SQL `rating_sum`/`rating_count` updates synced to OpenSearch (`min_rating` & `sort=rating`), public GET exposes first name only, `review.created` notifies host/provider once.
- **Events & Packages (`Step 7b`, BRD FR-006):** Shared 7-value `EVENT_TYPES` enum across `events` (owner CRUD), admin-curated `packages` (no separate package price; hidden publicly if any bundled service is non-`ACTIVE`), `properties.supported_event_types` (GIN + OpenSearch filter), and `POST /orders` package expansion (`422 ITEM_INVALID` naming inactive or full items).
- **Phase F0 Data & Discovery Foundation (`026`):** Rich catalog fields (`property_type`, `city`, `state`, `latitude`/`longitude`, `highlights`, extended service categories, `tags`, `included_items`), `service_images` uploads (`services/*`) with cover selection and reordering across properties & services, per-user `favorites` (`is_favorite` hydrated safely outside shared Redis caches), user `notifications` inbox API, owner-scoped `/host/*` & `/provider/*` analytics/calendar/block APIs, and search facets, geo bounding boxes, `/search/suggest`, and `/:id/similar` across OpenSearch and PostgreSQL fallback.
- **Frontend V2 Phase 0 Data Hygiene & Backend Additions (`027`):** Full test-environment isolation (`nestly_test`, Redis `/15`, `test-*` queues, `nestly-media-test` bucket) with startup refusal guards, dev-only `npm run db:reset-demo`, authoritative server price preview (`POST /api/v1/orders/preview`, rate limited, zero persistence), indicative batch service availability (`GET /api/v1/services/availability?ids=&from=&to=`), user profile & two-prefix avatar uploads (`GET/PATCH /api/v1/users/me`, `/users/me/avatar/*` under `avatars/*`), password change with `token_version` JWT revocation (`POST /api/v1/auth/change-password`), public host profile (`GET /api/v1/hosts/:id`), cached home discovery feed (`GET /api/v1/discover/home`), and Playwright regression fix for service selection during booking.

- **Frontend V2 Phase 1 Discovery, Refresh-Token Sessions & Design System (`028`, `029`):** Rotating httpOnly `SameSite=Lax` refresh cookies (`nestly_rt` on `/api/v1/auth`) with SHA-256 hashes, family reuse detection, 10s concurrency grace window, 7d idle / 30d absolute lifetimes, CSRF header/origin checks, in-memory-only access tokens with single-flight 401 refresh + `BroadcastChannel` cross-tab sync; responsive `480w`/`960w` WebP image variants via `sharp`; indicative `POST /api/v1/properties/availability-check`; Nestly V2 design system (`@fontsource/inter`, teal/coral/saffron palette verified 26/26 >= 4.5:1 WCAG AA); original Home discovery page, sticky `IntersectionObserver` Header + Where/When/Who SearchBar, Results grid + Filters modal with live counts + Leaflet map with "Search this area" + scroll restoration, saffron Event Services page, Favourites, Account (avatar upload, profile, change-password, notifications), Auth Modal, and real static footer pages.
- **Frontend V2 Phase 2 Services-First Booking (Core USP):** Persistent saffron `"Your event plan"` drawer across all pages (`sessionStorage` + live `POST /api/v1/orders/preview` & `GET /api/v1/services/availability` revalidation, flagging stale/unavailable items in place); overhauled Venue Detail (`/properties/:id`) with 5-photo mosaic + accessible Lightbox, Host card linking to public Host Profile (`/hosts/:id` with active listings), amenities modal, `react-day-picker` availability calendar, Leaflet OSM map, paginated verified reviews, similar venues carousel, and saffron `"Complete your event"` recommendations in both body and sticky booking rail; 3-area Services-First Booking Builder (`/book/:id`) with curated packages (server-computed `total_amount_minor`), 10 service categories, per-day availability warnings, server price breakdown grouped by provider (zero client math), and Step 12B post-hold checkout (monotonic countdown, Test Mode Payment, persisted `Idempotency-Key`, expired-hold recovery, multi-tab sync); dedicated Service Detail (`/services/:id`) and Guided Event Planner (`/plan`).
- **Frontend V2 Phase 3 Account, Trips & Dashboards:** Account crop-free local avatar preview, destructive confirmation modals (`ConfirmModal`), Admin Console shortcuts; Trips (`/orders`) with Upcoming/Past/Cancelled tabs, venue photo + saffron services summaries; Trip Confirmation & Receipt (`/orders/:id`) with Event Itinerary Timeline (venue + each service & provider), client-generated RFC 5545 `.ics` `"Add to calendar"` download, `@media print` receipt, server-previewed cancellation/refunds, and confirmed review deletion; Host Dashboard (`/host/properties`) with KPI stats, 5-step Create/Edit Listing Wizard (type, Leaflet `MapPinPicker`, capacity & price per day, amenities, photos reorder/cover/publish), `react-day-picker` blocked-date calendar, incoming bookings, and host reviews feed (`GET /api/v1/host/reviews`); Provider Dashboard (`/provider/services`) with KPI stats, editable business profile (`PATCH /api/v1/providers/me`), all-10-category services + Service Photo Manager (`services/*`), and incoming orders; Admin Operations Console (`/admin`) with users, venue/service moderation lists (`GET /api/v1/admin/properties`, `/admin/services`) with mandatory audit reasons, orders & failed-refund retries, and append-only Audit Log viewer.
- **Frontend V2 Phase 4 Quality & Showcase:** Route-level `React.lazy()` code splitting for all 21 non-Home routes + 6 Vite `manualChunks` (`-88.2%` entry JS, `-58.2%` entry CSS, Leaflet JS/CSS scoped to map routes only, `0` chunk warnings); standalone `client/Dockerfile` build hardening; `robots.txt` + `fetchPriority="high"` LCP hints + CLS-free `<main>` & host-card reservation + timezone-offset ISO validation fix (`{ offset: true }`) in `availability` & `host` schemas; Google Lighthouse Desktop & Mobile report ([docs/lighthouse-report.md](docs/lighthouse-report.md)); 22-test production-bundle Playwright E2E + live-browser `axe-core` (all 16 routes, 0 WCAG 2.0 A/AA violations) + keyboard focus-trap/restoration walkthrough; full `docker-compose.prod.yml` smoke & invariant verification; and 18 final responsive showcase screenshots (`360`, `768`, `1280` px).

---

## Known Limitations & What Is Left Undone / Deferred

1. **Real Payment Gateway Adapter:** Checkout runs against an internal HMAC-signed `mock-provider` (`PAYMENT_PROVIDER=mock`); wiring real Stripe or Razorpay test/live SDKs and external webhook signature headers (`Stripe-Signature` / `X-Razorpay-Signature`) is left as a concrete adapter slot in `server/src/infrastructure/payment/`.
2. **Live AWS Cloud Provisioning:** Terraform modules in [infrastructure/aws/](infrastructure/aws/README.md) are formatted, linted (`tflint`), security-scanned (`checkov`), mock-tested, and offline-planned, but intentionally **not applied** under the free-only local-first policy.
3. **Host & Provider Payouts (BRD D-5):** The `payouts` schema exists (`012`), while automated settlement, split payouts, and tax/ledger accounting are intentionally deferred ([ADR 0010](docs/adr/0010-payouts-deferred-d5.md)).
4. **Distributed Tracing Collector:** Structured JSON logs correlate requests via `reqId` and `origin_request_id`, without OpenTelemetry trace span export to Jaeger/Tempo/X-Ray yet.
5. **Multi-Region Active-Active Writes:** Single-region Multi-AZ architecture ([ADR 0011](docs/adr/0011-ecs-fargate-over-ec2.md)) targets regional resilience; active-active multi-region DB writes remain an explicit non-goal (BRD Section 2).

---

## Engineering Docs & License

- [Lighthouse & Performance Report (`docs/lighthouse-report.md`)](docs/lighthouse-report.md)
- [Architecture Decision Records (`docs/adr/`)](docs/adr/README.md)
- [Requirements & Business Rules Traceability (`docs/TRACEABILITY.md`)](docs/TRACEABILITY.md)
- [Spec-to-Implementation Deviations (`docs/DEVIATIONS.md`)](docs/DEVIATIONS.md)
- [Load-Test & Bottleneck Report (`docs/load-test-report.md`)](docs/load-test-report.md)
- [Resume Highlights & 60s Walkthrough (`docs/RESUME.md`)](docs/RESUME.md)
- [Threat Model & Security Controls (`SECURITY.md`)](SECURITY.md)
- [Release Notes (`CHANGELOG.md`)](CHANGELOG.md)
- Licensed under the [MIT License](LICENSE).
