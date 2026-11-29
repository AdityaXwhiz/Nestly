# Hosting Nestly for Free (Zero Credit Card — Supabase + Render)

This guide deploys the full Nestly marketplace (React SPA, Express API, PostgreSQL with `btree_gist`, Test Mode checkout & webhooks, live SSE in-app messaging, venue walkthroughs, pre-selected recommendations, and S3-compatible venue/service photos) with **no credit card required**.

- **Web App + API:** [Render](https://render.com) Free Web Service using `Dockerfile.hosted` (serves both the React frontend and `/api/v1/*` from the **same HTTPS origin**, so `httpOnly` `SameSite=Lax` refresh cookies and live SSE streams work natively).
- **Database + Photo Storage:** [Supabase](https://supabase.com) Free Tier (500 MB PostgreSQL with `btree_gist` + 1 GB S3-compatible object storage in one free account).
- **Redis (Optional):** Works out of the box with **2 accounts only** (`REDIS_URL=disabled`). If you also want Redis caching and rate limits, you can optionally add a free [Upstash](https://upstash.com) Redis database later (also no credit card).

> **Free-tier trade-offs to know:** Render Free Web Services sleep after 15 minutes of inactivity (~30–50s wake-up on the first request), and Supabase Free projects pause after 7 days of zero traffic (1-click unpause in the dashboard).

---

## Step 1 — Set Up Supabase (Database + Image Storage)

1. Go to [supabase.com](https://supabase.com), sign in with **GitHub** (no credit card), and click **New Project**.
   - **Name:** `nestly`
   - **Database Password:** Use **letters and numbers only** (avoid `@`, `#`, `?`, `/` so you don't have to URL-encode your password). Save it somewhere safe.
   - **Region:** Pick the region closest to you (for example, **South Asia — Mumbai `ap-south-1`**).
2. Wait ~2 minutes for the project to finish provisioning.

### 1A. Copy Your PostgreSQL Connection URI (Session Pooler — IPv4)
1. Click the **Connect** button at the top of your Supabase project dashboard.
2. Under **Connection String → Method**, select **Session pooler** (port `5432`, host like `aws-0-<region>.pooler.supabase.com`).
   - *Important:* Use **Session pooler** (port `5432`), NOT Direct Connection (which is IPv6-only and unreachable from Render Free Tier) and NOT Transaction pooler (port `6543`).
3. Copy the URI and replace `[YOUR-PASSWORD]` with the database password you chose:
   ```text
   postgresql://postgres.<project-ref>:<DB_PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres
   ```

### 1B. Download Supabase's SSL Root CA Certificate
1. In the left sidebar, go to **Project Settings → Database → SSL Configuration**.
2. Click **Download certificate** — this saves `prod-ca-2021.crt` to your `~/Downloads` folder.
3. Convert it to a single-line base64 string on your Mac (you'll paste this into Render's `DB_SSL_CA_BASE64` variable so TLS verification stays strictly enabled):
   ```bash
   base64 < ~/Downloads/prod-ca-2021.crt | tr -d '\n' | pbcopy
   ```
   *(That copies it straight to your clipboard!)*

### 1C. Create the Public Image Bucket & S3 Credentials
1. In the left sidebar, go to **Storage → New bucket**.
   - **Bucket name:** `nestly-media`
   - Toggle **Public bucket** → **ON**
   - Click **Create bucket**.
2. Go to **Storage → Settings** (the gear icon inside Storage) and scroll to **S3 Access Keys**:
   - Note the **Endpoint** shown under S3 Connection (e.g. `https://<project-ref>.storage.supabase.co/storage/v1/s3`).
   - Note the **Region** shown right beside it (e.g. `ap-south-1`).
   - Click **New access key**, give it a name like `nestly-app`, and copy both:
     - **Access Key ID**
     - **Secret Access Key**
3. Your public image base URL is:
   ```text
   https://<project-ref>.supabase.co/storage/v1/object/public/nestly-media
   ```
   *(Replace `<project-ref>` with your 20-character Supabase project reference ID from your dashboard URL.)*

---

## Step 2 — Seed the Demo Catalog & Photos (One-Time From Your Mac)

Do this **once** from your Mac terminal so your Supabase database has all 60 venues, 120 services, 5 packages, walkthroughs, recommendations, 3 demo conversations, and WebP photos uploaded to Supabase Storage.

1. In the root of your `Nestly` folder, create a temporary file named `.env.hosted` (it is **automatically gitignored** — never commit it!):

   ```dotenv
   DATABASE_URL=postgresql://postgres.<project-ref>:<DB_PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres
   DB_SSL=true
   DB_SSL_CA_PATH=/Users/adityasingh/Downloads/prod-ca-2021.crt

   AWS_REGION=<your-supabase-region>
   S3_ENDPOINT=https://<project-ref>.storage.supabase.co/storage/v1/s3
   S3_PUBLIC_ENDPOINT=https://<project-ref>.storage.supabase.co/storage/v1/s3
   S3_BUCKET=nestly-media
   S3_FORCE_PATH_STYLE=true
   AWS_ACCESS_KEY_ID=<your-supabase-s3-access-key-id>
   AWS_SECRET_ACCESS_KEY=<your-supabase-s3-secret-access-key>
   MEDIA_PUBLIC_BASE_URL=https://<project-ref>.supabase.co/storage/v1/object/public/nestly-media
   ```

2. Run the one-time migration + seed command from the repo root:
   ```bash
   npm --prefix server run hosted:seed
   ```
   - It first checks your PostgreSQL TLS connection and S3 bucket access before writing anything.
   - Then it runs all 30 migrations and uploads all venue/service/package WebP photos (~1–2 minutes over home internet).
   - Look for `✅ Hosted database & storage seeded successfully!` with `failed=0`.

3. Delete `.env.hosted` after seeding succeeds (optional, good hygiene):
   ```bash
   rm .env.hosted
   ```

---

## Step 3 — Generate Two Strong Production Secrets

Run this twice in your Mac terminal to generate two **different** 64-character hex secrets (never reuse them):

```bash
openssl rand -hex 32
openssl rand -hex 32
```

- First output → `JWT_ACCESS_SECRET`
- Second output → `PAYMENT_WEBHOOK_SECRET`

---

## Step 4 — Deploy on Render (Free Web Service)

1. Push your latest commit to GitHub (`git push origin main`).
2. Go to [render.com](https://render.com) and sign in with **GitHub** (no credit card).
3. Click **New + → Web Service** (do **not** use Blueprints, which may ask for a card).
4. Select your **`AdityaXwhiz/Nestly`** repository.
5. Configure the service:
   - **Name:** `nestly` (your live URL will be `https://nestly-xxxx.onrender.com`)
   - **Branch:** `main`
   - **Language / Runtime:** **Docker**
   - **Dockerfile Path:** `./Dockerfile.hosted`
   - **Region:** Pick the region closest to your Supabase region (e.g., **Singapore** if Supabase is in Mumbai/Singapore, or **Oregon/Ohio** for US)
   - **Instance Type:** **Free** (`$0 / month`)
   - **Health Check Path** (under Advanced): `/healthz`
6. Under **Environment Variables**, add these keys directly in Render's UI:

   | Key | Value |
   | :--- | :--- |
   | `DATABASE_URL` | Your Supabase Session Pooler URI (port `5432`) |
   | `DB_SSL` | `true` |
   | `DB_SSL_CA_BASE64` | Base64 output of `prod-ca-2021.crt` from Step 1B |
   | `REDIS_URL` | `disabled` *(or your Upstash `rediss://...` URL if you added Upstash)* |
   | `JWT_ACCESS_SECRET` | First 64-char secret from Step 3 |
   | `PAYMENT_WEBHOOK_SECRET` | Second (different!) 64-char secret from Step 3 |
   | `AWS_REGION` | Your Supabase Storage region (e.g. `ap-south-1`) |
   | `S3_ENDPOINT` | `https://<project-ref>.storage.supabase.co/storage/v1/s3` |
   | `S3_PUBLIC_ENDPOINT` | `https://<project-ref>.storage.supabase.co/storage/v1/s3` |
   | `S3_BUCKET` | `nestly-media` |
   | `S3_FORCE_PATH_STYLE` | `true` |
   | `AWS_ACCESS_KEY_ID` | Your Supabase S3 Access Key ID |
   | `AWS_SECRET_ACCESS_KEY` | Your Supabase S3 Secret Access Key |
   | `MEDIA_PUBLIC_BASE_URL` | `https://<project-ref>.supabase.co/storage/v1/object/public/nestly-media` |

   *(All hosted runtime defaults — `NODE_ENV=production`, `SERVE_CLIENT=true`, `HOSTED_SINGLE_PROCESS=true`, `AUTO_MIGRATE=true`, `TRUST_PROXY=1`, `PUBLISHER=log`, `PAYMENT_PROVIDER=mock`, `DB_POOL_MAX=5` — are already pre-configured inside `Dockerfile.hosted`, and Render automatically injects `PORT` and `RENDER_EXTERNAL_URL`!)*

7. Click **Deploy Web Service**. The first Docker build takes ~3–5 minutes.

---

## Step 5 — Verify Your Live Deployment

Once Render shows **Live**, open your URL (`https://<your-app>.onrender.com`) and verify:

1. **Health & Readiness:**
   - Open `https://<your-app>.onrender.com/readyz` → should return `{"status":"ok","postgres":true,"redis":"disabled"}`.
2. **Browse & Login:**
   - Open `https://<your-app>.onrender.com/` → verify city cards, venue photos, Leaflet maps, and **Experience this venue** / **Pre-selected setup** load cleanly.
   - Sign in with a demo account (`customer@example.test` / `DemoPass123!`) and refresh the page — you should stay logged in via the `httpOnly` `Secure` `SameSite=Lax` cookie!
   - Open `/messages` in two browser tabs (one customer, one host `host@example.test` / `DemoPass123!`) and send a message to watch live SSE delivery!
3. **End-to-End Automated Smoke Test** (from your Mac terminal):
   ```bash
   SMOKE_BASE_URL=https://<your-app>.onrender.com npm run smoke
   ```
   This registers fresh smoke users, creates a venue + service + order, pays via the embedded Test Mode provider, verifies the HMAC-signed webhook, and asserts the order reaches `CONFIRMED`.

---

## Optional: Adding Free Upstash Redis Later

If you later want Redis cache-aside and rate limiting:
1. Create a free Redis database at [upstash.com](https://upstash.com) (no credit card; 250 MB, 500k commands/month).
2. Copy the `rediss://default:<token>@<host>:<port>` URL.
3. In Render → **Environment**, replace `REDIS_URL=disabled` with your `rediss://...` URL and click **Save Changes** (auto-redeploys).
