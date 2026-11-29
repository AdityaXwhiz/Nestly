# Changelog & Release Notes

## Post-V2 Feature Pack: In-App Messaging (SSE) & Venue Experience — 2026-11-29

Added real-time In-App Messaging powered by Server-Sent Events (Redis Pub/Sub + local-first delivery), interactive "Experience the Venue" walkthroughs, and venue-curated pre-selected service setups.

### Highlights
- **Migration `030_in_app_messaging_and_venue_experience`:** Added `conversations`, `messages`, `properties.venue_experience` (`jsonb`), and `property_recommended_services` tables with strict uniqueness and participant constraints.
- **In-App Messaging Module (`server/src/modules/messages/`) + Live SSE (`server/src/infrastructure/realtime.js`):** Strict 5-layer module (`routes -> controller -> validation -> service -> repository`) with participant-only RBAC (`403` for outsiders, `400` self-messaging guard), thread deduplication per `(customer, counterparty, context_type, context_id)`, per-user unread counts, rate limiting, and `message.received` in-app notifications. Live `/api/v1/realtime/stream` SSE broker streams `connected`, `message.new`, `conversation.read`, and `notification.new` over `Authorization` header (via Fetch `ReadableStream`, never URL tokens) with Redis Pub/Sub multi-replica fan-out, `originId` deduplication, per-user connection caps, graceful shutdown, and non-buffered Nginx proxy config (`/api/v1/realtime/`).
- **Interactive "Experience the Venue" & Venue-Curated Pre-Selected Setups:** Enriched `GET /api/v1/properties/:id` with `venue_experience` (clickable zones mapped to venue photos with area, seated/standing capacities & best-for badges, sample day-of-event timeline, house rules & practical logistics, and city-accurate nearby landmarks) and added `GET /api/v1/properties/:id/recommendations` returning event-type pre-selected service setups with authoritative server-computed integer minor-unit totals and `ACTIVE`-only service hydration.
- **Client UI (`/messages`, `VenueExperienceSection`, `VenuePreselectedSetup`, `MessageComposerModal`):** Added lazy-loaded responsive `/messages` inbox with live SSE updates and header unread badges, `"Message host"` / `"Message provider"` triggers across Venue Detail, Service Detail, and Trip Itinerary, interactive space walkthrough tabs + Lightbox photo links, and 1-click `"Apply setup & book"` into the Event Booking Builder.
- **Rich Demo Seed (`venueExperienceSeed.js`):** All 60 seeded venues now include rich `venue_experience` walkthroughs and 900 curated recommendation links (540 pre-selected across event types), plus 3 live demo conversations.

---

## Frontend V2 · Phase 4 — 2026-11-28

Quality & Showcase: route code splitting, Lighthouse performance & CWV audit, real accessibility & timezone bug fixes, production-bundle Playwright E2E + live-browser `axe-core` + keyboard walkthrough, containerized `docker-compose.prod.yml` verification, and final responsive README showcase screenshots.

### Highlights
- **Route Code Splitting & Standalone Docker Build Hardening:** Converted all 21 non-Home routes in `client/src/routes/index.jsx` to `React.lazy()` wrapped in `<Suspense>` (keeping Home eager for instant LCP), scoped `leaflet/dist/leaflet.css` out of `main.jsx` into map components only, and added Vite `manualChunks` (`vendor-leaflet`, `vendor-calendar`, `vendor-query`, `vendor-icons`, `vendor-carousel`, `vendor-react`), shrinking main entry JS from `868.48 kB` to **`102.94 kB`** (`29.29 kB` gzip, **`-88.2%`**) and main CSS from `137.81 kB` to **`57.66 kB`** (`9.56 kB` gzip, **`-58.2%`**) with `0` chunk warnings. Fixed `client/vite.config.js` to dynamically import `demoCredentials.js` strictly in `development` mode so standalone `client/Dockerfile` builds succeed cleanly.
- **Lighthouse Audit & Core Web Vitals Fixes (`docs/lighthouse-report.md`):** Audited Home, Results, and Venue Detail (Desktop & Mobile) with Google Lighthouse 13.6.0. Fixed three real defects caught by the audit: (1) added `{ offset: true }` to ISO datetime validation in `server/src/modules/availability/validation.js` and `server/src/modules/host/validation.js` (eliminating non-UTC timezone `400 Bad Request` errors on Venue Detail availability); (2) added `minHeight: '100vh'` on `<main>` in `Layout.jsx` and a reserved 76 px skeleton slot for `hostProfile` in `PropertyDetail.jsx` (reducing CLS from `0.332`–`0.381` down to **`0`** on Desktop and `0`–`0.004` on Mobile); (3) added `client/public/robots.txt`, `fetchPriority="high"` on LCP hero images, and eager loading on the top two Results cards. Final Desktop scores: **Home `100`**, **Results `98`**, **Venue Detail `99`**, with **`100` Accessibility** and **`100` SEO** on all 6 runs.
- **Live-Browser `axe-core` & Keyboard Walkthrough (`client/e2e/phase4-a11y-keyboard.spec.js`):** Audited all 16 public, customer, host, provider, and admin routes in real headless Chromium (`0` WCAG 2.0 A/AA violations after fixing Leaflet `<Marker>` `title`/`alt` labels and `Favorites.jsx` `role="group"` for toggle chips), plus automated keyboard navigation and focus trap/restoration across Auth Modal, Event Plan Drawer, and Venue Lightbox Gallery.
- **Full Production-Bundle E2E Showcase (`client/e2e/phase4-full-showcase.spec.js` & `npm --prefix client run test:e2e:prod`):** Runs all **22** Playwright specs against the built `client/dist/` bundle on `nestly_e2e`, covering explore-by-city -> search & filters -> favourite -> venue -> **3 services + 1 package** live server total -> hold -> HMAC webhook `CONFIRMED` -> trip & receipt (`.ics` + print) -> cancel with refund preview, verified review create/edit/delete, profile edit & password change (new password logs in, old rejected), host listing creation with real presigned MinIO photo upload, provider service creation with real MinIO photo upload, and admin listing suspension & reactivation with immutable audit logs.
- **Containerized `docker-compose.prod.yml` & CI Hardening:** Verified standalone `client/Dockerfile` (Nginx + gzip + immutable `/assets/*`) and `server/Dockerfile` builds, `.env` absence inside containers, `SMOKE_BASE_URL=http://localhost:8080 npm run smoke` (`CONFIRMED` in 1.1s), and in-container `verifyInvariants.js` (`22 / 22 PASSED`). Added `verify:contrast` and `verify:prod-bundle` gates to `.github/workflows/ci.yml`.
- **Clean Demo Reset & Final README Showcase (`docs/screenshots/final-*.png`):** Reset `nestly` via `npm run db:reset-demo -- --yes` (`30` users, `60` venues, `120` services, `5` packages, `22/22` invariants), captured 18 final responsive showcase screenshots (`360`, `768`, `1280` px), and replaced placeholder tables in `README.md` with real showcase imagery, Lighthouse links, and an honest list of deferred items.

### Verification Snapshot
- Server suite (`cd server && npm test` on `nestly_test`): **279 / 279 passing across 109 suites**
- Client contrast gate (`npm --prefix client run verify:contrast`): **26 / 26 pairs >= 4.5:1**
- Client lint (`npm --prefix client run lint`): **0 errors, 0 warnings**
- Client unit & `jest-axe` suite (`npm --prefix client test`): **66 / 66 passing across 18 files**
- Client build & prod-bundle check (`build` + `verify:prod-bundle`): **clean, 0 chunk warnings, 0 dev credentials leaked across 60 assets**
- Production-bundle Playwright E2E + live-browser `axe-core` (`npm --prefix client run test:e2e:prod` on `nestly_e2e`): **22 / 22 passing**
- Containerized `docker-compose.prod.yml`: **12/12 healthy, `smoke` CONFIRMED, `22 / 22` in-container invariants PASSED**
- Clean demo DB (`nestly`) invariant suite (`npm run verify:invariants`): **22 / 22 checks passing**

---

## Frontend V2 · Phase 3 — 2026-11-28

Account & Favourites polish, Trips + Event Itinerary Timeline + Printable Receipt + `.ics` Calendar, Host Dashboard + 5-Step Listing Wizard + Blocked-Date Calendar, Provider Dashboard + Service Photos, and Admin Moderation & Audit Console.

### Highlights
- **Small Backend Additions (Zero Migrations, Module-Isolated & BR-04 Safe):** Added `GET /api/v1/admin/properties` and `GET /api/v1/admin/services` (exposing `SUSPENDED` listings + `suspension_reason` to `ADMIN`), `PATCH /api/v1/providers/me` for provider business profile edits, `GET /api/v1/host/reviews` for paginated host venue reviews, and non-pricing display metadata (`cover_image_url`, `property_city`, `provider_business_name`, server `line_total_minor`) on `GET /api/v1/orders` & `GET /api/v1/orders/:id` without altering immutable BR-04 snapshots.
- **Trips (`/orders`) & Confirmation / Printable Receipt (`/orders/:id`):** Rebuilt Trips with Upcoming/Past/Cancelled tabs and photo-first cards displaying venue photos and saffron event-services summaries; upgraded Order Status with an Event Itinerary Timeline (venue + every service & provider), client-generated RFC 5545 `.ics` `"Add to calendar"` download (`client/src/utils/ics.js`), `@media print` receipt layout, preserved Step 14A server-previewed cancellation (`409 POLICY_CHANGED` / `PAST_START_TIME`) and Step 14C reviews with confirmation modal on delete.
- **Account (`/account`) & Favourites (`/favorites`) Polish:** Instant crop-free avatar preview via `URL.createObjectURL` with cleanup, confirmation dialog before removing avatar, Admin Console shortcuts in Account & Header, notifications skeleton/error/retry states, and direct `"Add to plan"` buttons on saved event services.
- **Host Dashboard (`/host/properties`) & 5-Step Listing Wizard (`/host/properties/new`, `/host/properties/:id`):** Added KPI stat cards (`GET /api/v1/host/stats`), photo-first listings with confirmed Pause/Publish, a 5-step Create/Edit Listing Wizard (10 property type tiles, Leaflet `MapPinPicker` with OpenStreetMap attribution, capacity & price **per day**, amenities chips, presigned photo upload + reorder + set cover + confirmed delete + publish), a `react-day-picker` month calendar with confirmed/blocked highlighting and block/unblock controls, incoming bookings table, and guest reviews tab.
- **Provider Dashboard (`/provider/services`):** Added KPI stat cards (`GET /api/v1/provider/stats`), editable business profile (`PATCH /api/v1/providers/me`), services across all 10 categories with a full Service Photo Manager (`services/*` presigned upload, reorder, set cover, confirmed delete), and incoming service orders table.
- **Admin Operations Console (`/admin`):** New `ADMIN`-only route with 4 tabs (Users, Listing Moderation for Venues & Services, Orders & Failed-Refund Retries, and Append-Only Audit Log viewer with JSON before/after state diff), every moderation/destructive action protected by `ConfirmModal` requiring an audit reason (`>= 3` chars).

### Verification Snapshot
- Server suite (`cd server && npm test` on `nestly_test`): **279 / 279 passing across 109 suites**
- Client contrast gate (`npm --prefix client run verify:contrast`): **26 / 26 pairs >= 4.5:1**
- Client lint (`npm --prefix client run lint`): **0 errors, 0 warnings**
- Client unit & `jest-axe` suite (`npm --prefix client test`): **66 / 66 passing across 18 files**
- Client build & prod-bundle check (`build` + `verify:prod-bundle`): **clean, 0 dev demo credentials leaked**
- Playwright E2E (`npm --prefix client run test:e2e` on `nestly_e2e` + `mock-provider` `:3011`): **13 / 13 passing** (demo DB `nestly` verified untouched)
- Invariant suite (`npm run verify:invariants`): **22 / 22 checks passing**

---

## Frontend V2 · Phase 2 — 2026-11-28

Services-First Booking (Core USP): persistent saffron Event Plan drawer, overhauled Venue Detail + public Host Profile, 3-area Services-First Booking Builder + Test Mode checkout, dedicated Service Detail page, and Guided Event Planner.

### Highlights
- **Small Backend Additions:** Extended `GET /api/v1/hosts/:id` to include public `ACTIVE` host listings alongside the non-PII host profile (via `propertiesService.listPublicHostListings`, preserving module boundaries); added server-computed integer `total_amount_minor` and `currency` to `formatPackageDto` across `GET /api/v1/packages` and `GET /api/v1/packages/:id` so package prices come strictly from the server with zero client math.
- **Persistent "Your Event Plan" Drawer (`EventPlanContext` + `EventPlanDrawer`):** Always-accessible saffron trigger in the header with live item badge (`sessionStorage` persistence, revalidated against `POST /api/v1/orders/preview` and `GET /api/v1/services/availability`). Stale or unavailable items are flagged in place with clear reasons and never silently dropped.
- **Venue Detail (`/properties/:id`) & Public Host Profile (`/hosts/:id`):** 5-photo mosaic + accessible full-screen `Lightbox` (keyboard arrows, Escape, focus restoration), clickable Host card linking to `/hosts/:id`, key facts & highlights, amenities + "Show all" modal, Nestly-teal `react-day-picker` availability calendar disabling booked days, Leaflet OpenStreetMap venue map, paginated verified reviews, similar venues carousel, sticky booking panel with live server preview, and saffron `"Complete your event"` recommendations in both the page body and directly beneath the sticky booking panel.
- **3-Area Services-First Booking Builder (`/book/:id`):** Replaced the 4-step wizard with a single unified builder: Left = venue/dates/guests/event type; Centre = saffron services marketplace (10 category tabs, search, booking-type filter, curated one-click package bundles with capacity slot pickers, individual services with Add/Remove, quantity stepper, capacity day picker, and indicative per-day availability warnings disabling fully booked services); Right = sticky authoritative **server** price breakdown grouped by provider with package badges and coral `"Reserve and hold"` button.
- **Post-Hold Checkout Safety Preserved (Step 12B):** Monotonic `performance.now()` hold countdown (`server_time` + `hold_expires_at`), locked order summary table, clearly labelled **Test Mode Payment** panel (no card form), persisted per-order `Idempotency-Key`, double-click guard, expired-hold recovery, and multi-tab status sync.
- **Service Detail (`/services/:id`) & Guided Event Planner (`/plan`):** Full service detail view with responsive 1/2/3-photo gallery + Lightbox, provider card, included items, day-by-day availability chips, verified reviews, similar services, and 1-click `"Add to event plan"`. Guided `/plan` flow filters recommended venues, curated packages, and services by event type, city, dates, guests, and venue budget with direct handoff into the Booking Builder.

### Verification Snapshot
- Server suite (`cd server && npm test` on `nestly_test`): **275 / 275 passing across 108 suites**
- Client contrast gate (`npm --prefix client run verify:contrast`): **26 / 26 pairs >= 4.5:1**
- Client lint (`npm --prefix client run lint`): **0 errors, 0 warnings**
- Client unit & `jest-axe` suite (`npm --prefix client test`): **60 / 60 passing across 17 files**
- Client build & prod-bundle check (`build` + `verify:prod-bundle`): **clean, 0 dev demo credentials leaked**
- Playwright E2E (`npm --prefix client run test:e2e` on `nestly_e2e` + `mock-provider` `:3011`): **9 / 9 passing** (completes real HMAC webhook confirmation; demo DB `nestly` verified untouched)
- Invariant suite (`npm run verify:invariants`): **22 / 22 checks passing**

---

## Frontend V2 · Phase 1 — 2026-11-28

Original Nestly V2 design system, rotating refresh-token sessions, responsive WebP media pipeline, dedicated E2E database, and redesigned Home, Header, Search, Results (with Leaflet map), Services, Auth Modal, Favourites, Account, and static info pages.

### Highlights
- **Refresh-Token Sessions & Cross-Tab Sync (`028`):** Added `refresh_tokens` table (SHA-256 hashes only), httpOnly `SameSite=Lax` cookie `nestly_rt` scoped to `/api/v1/auth`, rotation on `POST /api/v1/auth/refresh`, committed family revocation on reuse, 10-second concurrent-refresh grace window, 7d idle / 30d absolute lifetimes, rate limiting, and CSRF defense (`Content-Type: application/json`, `X-Requested-With`, `Origin` check). Client holds short-lived access tokens strictly in memory (zero `sessionStorage`/`localStorage` JWTs), restores sessions on boot, performs single-flight 401 refresh + single retry, and syncs login/logout across tabs via `BroadcastChannel`. Same-origin Vite `/api` proxy eliminates cross-origin credential requirements.
- **Responsive WebP Variants (`029`):** Generated `480w` and `960w` WebP variants via `sharp` at seed time and upload confirmation under `{prefix}/{entityId}/{imageId}_w{width}.webp`; API returns `srcset` and `<ResponsiveImage>` renders `srcSet`, `sizes`, `width`, `height`, `loading="lazy"`, and `decoding="async"`. Reduced `/properties` image payload from **2,075 KB** (avg 173 KB/img) to **429 KB** (avg 27 KB/img, **-79.3%**).
- **Dates Carry-Through & Indicative Batch Availability:** Added `POST /api/v1/properties/availability-check` (up to 50 IDs, 15s cached, validates not-in-past / end > start / max 90 days) marking unavailable cards `"Unavailable for your dates"` without hiding them; dates and guests flow through URL params from Search -> Results -> Venue Detail -> Booking Builder.
- **Nestly V2 Design System & Pages:** `@fontsource/inter`, teal (`#0F766E`), coral (`#C93A52`), and saffron USP (`#F2B544`/`#FFF6E0`) tokens with WCAG AA darkened `--color-ink-soft: #5C6773` and `--color-warning: #946113` verified 26/26 >= 4.5:1 by `verify:contrast` + Vitest. Built sticky `IntersectionObserver` Header + mobile BottomTabBar, Where/When/Who `SearchBar` with `react-day-picker` + live suggestions + event chips, Home (Embla carousels with no autoplay, cities `>= 3` venues, Popular by city, prominent saffron Event Services band, Curated packages), Results (horizontal filter chips, Filters modal with live count, Leaflet map with OpenStreetMap attribution and `"Search this area"` button, scroll restoration), Services, Favourites, Account (two-prefix avatar upload, profile, change-password, notifications), Auth Modal (focus trap, Escape, dev-only 1-click quick-fill proved absent in `client/dist/` via `verify:prod-bundle`), and real static pages (`/about`, `/how-it-works`, `/help`, `/terms`, `/privacy`).
- **Dedicated E2E Sandbox:** Added `npm run db:e2e:reset` (`nestly_e2e`, Redis `/14`, `e2e-*` queues, `nestly-media-e2e`) invoked by Playwright `globalSetup` with strict `_e2e`/`_test` database refusal guards and shared `DEMO_PASSWORD` constant.

### Verification Snapshot
- Server suite (`cd server && npm test` on `nestly_test`): **273 / 273 passing across 107 suites**
- Client contrast gate (`npm --prefix client run verify:contrast`): **26 / 26 pairs >= 4.5:1**
- Client lint (`npm --prefix client run lint`): **0 errors, 0 warnings**
- Client unit & `jest-axe` suite (`npm --prefix client test`): **55 / 55 passing across 16 files**
- Client build & prod-bundle check (`build` + `verify:prod-bundle`): **clean, 0 dev demo credentials leaked**
- Playwright E2E (`npm --prefix client run test:e2e` on `nestly_e2e`): **7 / 7 passing** (demo DB `nestly` verified untouched)
- Invariant suite (`npm run verify:invariants`): **22 / 22 checks passing**

---

## Frontend V2 · Phase 0 — 2026-11-28

Data hygiene, test isolation, booking services bug fix, and backend endpoints powering Frontend V2.

### Highlights
- **Isolated Test Sandbox (`0.1`):** Dedicated `nestly_test` database (`npm run db:test:setup` / `pretest`), Redis logical DB `/15`, `test-*` ElasticMQ queues, `nestly-media-test` bucket, and `nestly_test` OpenSearch prefix; startup refuses `NODE_ENV=test` unless the database name ends in `_test`.
- **Dev Demo Reset (`0.2`):** `npm run db:reset-demo` (refuses production and `_test` DBs) truncates dev tables, runs migrations, clears dev caches/queues, seeds 60 venues + 120 services + 5 packages with verified photos, atomically reindexes OpenSearch, and runs all 22 invariants.
- **Booking Services Selection Fix (`0.3`):** Reproduced via Playwright (`client/e2e/booking-services.spec.js`), fixed response-shape mismatch (`servicesData?.services` vs `servicesData?.items`), availability check (`unavailable_ranges`), timezone-safe local ISO offsets in `toIsoWithLocalOffset`, and quantity/slot handling in `BookingStepper`.
- **Server Price Preview & Service Availability (`0.4`, `0.5`):** Added rate-limited, zero-persistence `POST /api/v1/orders/preview` sharing `priceOrderDraft` with order creation, and `GET /api/v1/services/availability?ids=&from=&to=` (indicative, 15s cached, ignores expired holds).
- **Profile, Password Revocation, Host Profile & Home Discovery (`0.6`, `0.7`, migration `027`):** Added `full_name`, `phone`, `avatar_key`/`avatar_url`, and `token_version` on `users`; `GET/PATCH /api/v1/users/me`; two-prefix avatar uploads under `avatars/*`; rate-limited `POST /api/v1/auth/change-password` revoking old tokens via `tv`; public `GET /api/v1/hosts/:id`; required `full_name` on registration; and Redis-cached `GET /api/v1/discover/home`.

### Verification Snapshot
- Server suite (`cd server && npm test` on `nestly_test`): **263 / 263 passing across 103 suites** (demo DB unchanged)
- Client suite (`eslint`, `vitest run`, `vite build`): **47 / 47 tests passing across 14 files**, 0 lint errors
- Playwright E2E (`npm --prefix client run test:e2e`): **1 / 1 passing**
- Invariant suite (`npm run verify:invariants`): **22 / 22 checks passing**

---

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
