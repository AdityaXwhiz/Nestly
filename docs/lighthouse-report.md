# Nestly Frontend V2 — Lighthouse & Performance Report

This report documents the Phase 4 performance, accessibility, best-practices, and SEO audit for the Nestly production client build (`client/dist/`), measured with **Google Lighthouse CLI 13.6.0** driving headless Playwright Chromium against the real seeded catalog (60 venues, 120 event services, 5 curated packages, responsive WebP images served from MinIO).

---

## 1. Lighthouse Scores & Core Web Vitals (After Phase 4 Optimizations)

Audited on the production bundle served via `vite preview` (proxied to the Express API backed by PostgreSQL, Redis, MinIO, and OpenSearch). Sample venue: **Indigo Whitefield Coastal House** (`/properties/:id`).

| Page & Profile | Performance | Accessibility | Best Practices | SEO | FCP | LCP | TBT | CLS | Speed Index |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Home (Desktop)** | **100** | **100** | **96** | **100** | `0.3 s` | `0.3 s` | `0 ms` | **`0`** | `0.4 s` |
| **Home (Mobile)** | **100** | **100** | **96** | **100** | `0.9 s` | `0.9 s` | `0 ms` | **`0.004`** | `1.2 s` |
| **Results (Desktop)** | **98** | **100** | **96** | **100** | `0.3 s` | `1.1 s` | `0 ms` | **`0`** | `0.3 s` |
| **Results (Mobile)** | **78** | **100** | **96** | **100** | `0.9 s` | `6.0 s`* | `0 ms` | **`0`** | `0.9 s` |
| **Venue Detail (Desktop)** | **99** | **100** | **96** | **100** | `0.2 s` | `1.0 s` | `0 ms` | **`0`** | `0.5 s` |
| **Venue Detail (Mobile)** | **84** | **100** | **96** | **100** | `0.9 s` | `4.6 s`* | `0 ms` | **`0`** | `1.8 s` |

\* *Note on Mobile 4G LCP for lazy-loaded routes (`Results` and `Venue Detail`):* `vite preview` serves JS/CSS uncompressed (~464 KiB raw over Lighthouse's simulated 1.6 Mbps 4G link before the lazy route chunk executes and fetches the API + hero image). In the containerized production Nginx server (`client/nginx.conf`), `gzip on;` compresses those same JS/CSS chunks by ~70% (~135 KiB gzipped) and serves `/assets/*` with `Cache-Control: public, immutable` (`expires 1y`).

---

## 2. Before vs. After Phase 4 Audit Fixes

Running Lighthouse directly on the real app surfaced three concrete defects that were fixed and re-verified:

| Page & Profile | Before (Initial Phase 4 Pass) | After Phase 4 Fixes | Root Cause & Fix Applied |
| :--- | :--- | :--- | :--- |
| **Results (Mobile)** | Perf `62`, CLS `0.332` | Perf **`78` (+16)**, CLS **`0`** | `<main>` had no minimum height while lazy route chunk loaded, pushing `<footer>` off-screen (`CLS 0.332`). Added `minHeight: '100vh'` on `<main>` in `Layout.jsx` and set `loading="eager"` + `fetchPriority="high"` on the first result card. |
| **Venue Detail (Desktop)** | Perf `80`, CLS `0.344`, 1× HTTP `400` | Perf **`99` (+19)**, CLS **`0`**, 0× HTTP `400` | (1) `Layout.jsx` `<main>` height + reserved 76 px skeleton slot for `hostProfile` in `PropertyDetail.jsx` eliminated all layout shift. (2) `availability/validation.js` and `host/validation.js` Zod `.datetime()` rejected non-UTC timezone offsets (`+05:30`); added `{ offset: true }`. |
| **Venue Detail (Mobile)** | Perf `66`, CLS `0.381`, 1× HTTP `400` | Perf **`84` (+18)**, CLS **`0`**, 0× HTTP `400` | Same CLS, host-card placeholder, and timezone-offset `400` fixes. |
| **SEO (All 6 runs)** | `robots.txt` fell through to SPA HTML | SEO **`100`** on all 6 runs | Added `client/public/robots.txt` so crawlers receive a valid `text/plain` policy instead of SPA fallback HTML. |

---

## 3. Route Code Splitting & Bundle Size Comparison

In Phase 4, all 21 non-Home routes were converted to `React.lazy()` wrapped in `<Suspense>` (keeping `Home` eager for instant LCP), Leaflet CSS was scoped out of `main.jsx` into map components only, and Vite `manualChunks` separated heavy vendors (`vendor-leaflet`, `vendor-calendar`, `vendor-query`, `vendor-icons`, `vendor-carousel`, `vendor-react`).

| Artifact | Before (Monolithic Build) | After (Phase 4 Code-Split Build) | Delta |
| :--- | :---: | :---: | :---: |
| Main App JS (`index-*.js`) | `868.48 kB` (`251.00 kB` gzip) | **`102.82 kB` (`29.24 kB` gzip)** | **-88.2%** entry JS |
| Main App CSS (`index-*.css`) | `137.81 kB` (`24.48 kB` gzip) | **`57.66 kB` (`9.56 kB` gzip)** | **-58.2%** entry CSS |
| Leaflet JS + CSS (`vendor-leaflet`) | Bundled into Home entry | **`154.48 kB` JS + `15.61 kB` CSS** (map routes only) | Removed from Home |
| Calendar (`vendor-calendar`) | Bundled into Home entry | **`74.73 kB` JS + `8.13 kB` CSS** (cached separately) | Isolated vendor chunk |
| Route Chunks (`21` lazy pages) | `0` | `0.66 kB` – `27.21 kB` raw (`0.41` – `8.40 kB` gzip) | Loaded on demand |
| Vite `> 500 kB` Chunk Warnings | `1` warning | **`0` warnings** | Eliminated |
| Prod Bundle Leak Audit (`verify:prod-bundle`) | — | **`60` assets verified, `0` dev credentials** | Clean |

---

## 4. Responsive WebP Images & Home Transfer Savings

Every seeded property and service photo is processed at seed time with `sharp` into **480 px** and **960 px** WebP variants (`-w480.webp`, `-w960.webp`) alongside the original JPEG, exposed as `srcset` from the API, and rendered via `ResponsiveImage` with explicit `width`, `height`, `sizes`, `decoding="async"`, `loading="lazy"` (below the fold), and `fetchPriority="high"` (LCP hero images).

- **Measured Home Page Image Transfer (Phase 1 -> Phase 4):** Full-resolution JPEG fallback baseline was **~4.2 MB**; with `480w`/`960w` WebP `srcset` and below-the-fold lazy loading, total Home page transfer (HTML + JS + CSS + fonts + visible images) is **`1,609 KiB`** on Desktop (`1,570 KiB` on Mobile) — **~62% reduction** in page transfer weight.

---

## 5. Transparent Audit Notes (What Accounts for Non-100 Items)

1. **Best Practices (`96 / 100` across all 6 runs):** Caused solely by the single expected `401 Unauthorized` response from `POST /api/v1/auth/refresh` on an unauthenticated cold visit (the SPA checks for an existing `httpOnly` refresh cookie at boot without storing any token in `localStorage`/`sessionStorage`). Zero application errors, zero `400`/`500` responses, and zero console warnings occur.
2. **Informative Accessibility Note on Venue Detail (`label-content-name-mismatch`, score still `100 / 100`):** `react-day-picker` v9 renders day numbers (`1`, `2`, ...) with verbose screen-reader `aria-label` values (`"Sunday, November 1st, 2026"`). Both Lighthouse Accessibility (`100`) and live-browser `axe-core` WCAG 2.0 A/AA across all 16 application routes pass with **0 violations**.
3. **Production Nginx Gzip Advantage:** Mobile 4G LCP on lazy routes (`Results`, `Venue Detail`) is bounded in `vite preview` by uncompressed JS transfer; production deployment via `client/Dockerfile` + `client/nginx.conf` enables gzip compression and 1-year immutable asset caching.
