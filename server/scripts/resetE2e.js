/**
 * Dedicated Playwright E2E environment setup & reset (Frontend V2 · Change #4).
 *
 * Strictly refuses to run unless the target database name ends in "_e2e" or "_test"
 * (and refuses production). Never touches the demo database ("nestly").
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import {
  assertE2eOrTestDatabaseUrl,
  databaseNameFromUrl,
  withRedisDb,
  prefixQueueUrl,
  SQS_QUEUE_ENV_KEYS,
  DEFAULT_E2E_REDIS_DB,
  DEFAULT_E2E_QUEUE_PREFIX,
  DEFAULT_E2E_S3_BUCKET,
  DEFAULT_E2E_OPENSEARCH_PREFIX,
} from '../src/config/testIsolation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

export function buildE2eEnv(raw = process.env) {
  if (raw.NODE_ENV === 'production') {
    throw new Error('Refusing to run E2E reset in production.');
  }

  let e2eDbUrl = raw.E2E_DATABASE_URL;
  if (!e2eDbUrl && raw.DATABASE_URL) {
    const derived = new URL(raw.DATABASE_URL);
    const baseName = databaseNameFromUrl(raw.DATABASE_URL).replace(/(_test|_e2e)$/, '') || 'nestly';
    derived.pathname = `/${baseName}_e2e`;
    e2eDbUrl = derived.toString();
  }
  assertE2eOrTestDatabaseUrl(e2eDbUrl, 'E2E_DATABASE_URL');

  const devRedis = raw.REDIS_URL || 'redis://localhost:6380';
  const e2eRedis = raw.E2E_REDIS_URL || withRedisDb(devRedis, DEFAULT_E2E_REDIS_DB);
  const devBucket = raw.S3_BUCKET || 'nestly-media';
  const e2eBucket = raw.E2E_S3_BUCKET || DEFAULT_E2E_S3_BUCKET;
  const devMediaBase = raw.MEDIA_PUBLIC_BASE_URL || `http://localhost:9000/${devBucket}`;
  const e2eMediaBase = devMediaBase.endsWith(`/${devBucket}`)
    ? `${devMediaBase.slice(0, -devBucket.length)}${e2eBucket}`
    : `${devMediaBase.replace(/\/+$/, '')}-e2e`;

  const overrides = {
    NODE_ENV: 'development',
    DATABASE_URL: e2eDbUrl,
    REDIS_URL: e2eRedis,
    S3_BUCKET: e2eBucket,
    MEDIA_PUBLIC_BASE_URL: e2eMediaBase,
    OPENSEARCH_INDEX_PREFIX: raw.E2E_OPENSEARCH_INDEX_PREFIX || DEFAULT_E2E_OPENSEARCH_PREFIX,
    COOKIE_SECURE: 'false',
    RATE_LIMIT_AUTH_MAX: '500',
    RATE_LIMIT_REFRESH_MAX: '500',
  };

  for (const [key, name] of Object.entries(SQS_QUEUE_ENV_KEYS)) {
    const base = raw[key] || `http://localhost:9324/000000000000/${name}`;
    overrides[key] = prefixQueueUrl(base, DEFAULT_E2E_QUEUE_PREFIX);
  }

  return overrides;
}

export async function ensureE2eDatabase(e2eUrl) {
  assertE2eOrTestDatabaseUrl(e2eUrl, 'E2E_DATABASE_URL');
  const dbName = databaseNameFromUrl(e2eUrl);
  if (!/^[a-z0-9_]+$/i.test(dbName)) {
    throw new Error(`Unsafe E2E database name "${dbName}"`);
  }

  const adminUrl = new URL(e2eUrl);
  adminUrl.pathname = '/postgres';

  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (exists.rowCount === 0) {
      await admin.query(`CREATE DATABASE "${dbName}"`);
      console.log(`[db:e2e:reset] Created database "${dbName}".`);
    }
  } finally {
    await admin.end();
  }
  return dbName;
}

async function main() {
  const e2eEnv = buildE2eEnv(process.env);
  Object.assign(process.env, e2eEnv);

  const dbName = await ensureE2eDatabase(e2eEnv.DATABASE_URL);
  console.log(`[db:e2e:reset] Preparing clean E2E database "${dbName}"...`);

  const { pool } = await import('../src/infrastructure/postgres.js');
  const { redis } = await import('../src/infrastructure/redis.js');
  const { openSearchClient } = await import('../src/infrastructure/opensearch/client.js');
  const { resetDemoDatabase } = await import('./resetDemo.js');
  const { default: bcrypt } = await import('bcryptjs');
  const { DEMO_PASSWORD } = await import('../src/infrastructure/seed/demoCredentials.js');

  try {
    const summary = await resetDemoDatabase({
      allowTestDb: true,
      indexPrefix: e2eEnv.OPENSEARCH_INDEX_PREFIX,
    });

    // Provision an E2E-only admin account (never created in the demo DB) for Admin Console E2E tests
    const adminHash = await bcrypt.hash(DEMO_PASSWORD, 10);
    await pool.query(
      `INSERT INTO users (email, full_name, password_hash, role, status)
       VALUES ($1, $2, $3, 'ADMIN', 'ACTIVE')
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, status = 'ACTIVE'`,
      ['e2e-admin@example.test', 'E2E Admin', adminHash],
    );

    // Provision one E2E-only completed past CONFIRMED booking without reviews so E2E can test Write -> Edit -> Delete review
    const custRow = (await pool.query(`SELECT id FROM users WHERE email = 'customer@example.test'`)).rows[0];
    const propRow = (
      await pool.query(`SELECT id, title, pricing_minor FROM properties WHERE status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1`)
    ).rows[0];
    if (custRow && propRow) {
      const endMs = Date.now() - 3 * 86400000;
      const startMs = endMs - 2 * 86400000;
      const during = `[${new Date(startMs).toISOString()},${new Date(endMs).toISOString()})`;
      const orderId = 'e2e00000-0000-4000-8000-000000000001';
      const itemId = 'e2e00000-0000-4000-8000-000000000002';
      const resId = 'e2e00000-0000-4000-8000-000000000003';
      const payId = 'e2e00000-0000-4000-8000-000000000004';
      const sagaId = 'e2e00000-0000-4000-8000-000000000005';
      const total = Number(propRow.pricing_minor) * 2;

      await pool.query(
        `INSERT INTO orders (id, user_id, status, total_amount_minor, currency, during, guest_count)
         VALUES ($1, $2, 'CONFIRMED', $3, 'INR', $4::tstzrange, 40)
         ON CONFLICT (id) DO NOTHING`,
        [orderId, custRow.id, total, during],
      );
      await pool.query(
        `INSERT INTO order_items (id, order_id, resource_type, resource_id, quantity, unit_price_minor, currency, title, pricing_unit)
         VALUES ($1, $2, 'PROPERTY', $3, 2, $4, 'INR', $5, 'PER_DAY')
         ON CONFLICT (id) DO NOTHING`,
        [itemId, orderId, propRow.id, propRow.pricing_minor, propRow.title],
      );
      await pool.query(
        `INSERT INTO reservations (id, order_item_id, resource_type, resource_id, during, status, is_exclusive, quantity)
         VALUES ($1, $2, 'PROPERTY', $3, $4::tstzrange, 'CONFIRMED', true, 2)
         ON CONFLICT (id) DO NOTHING`,
        [resId, itemId, propRow.id, during],
      );
      await pool.query(
        `INSERT INTO payments (id, order_id, amount_minor, currency, status, provider_reference)
         VALUES ($1, $2, $3, 'INR', 'SUCCESS', 'ch_e2e_past_unreviewed')
         ON CONFLICT (id) DO NOTHING`,
        [payId, orderId, total],
      );
      await pool.query(
        `INSERT INTO saga_instances (id, order_id, state, step, context)
         VALUES ($1, $2, 'COMPLETED', 4, '{}'::jsonb)
         ON CONFLICT (id) DO NOTHING`,
        [sagaId, orderId],
      );
    }

    console.log(
      `[db:e2e:reset] Ready (${dbName}): ${summary.counts.active_venues} venues, ` +
        `${summary.counts.active_services} services, ${summary.counts.active_packages} packages, ` +
        `${summary.invariants.total}/${summary.invariants.total} invariants passed.`,
    );
  } finally {
    await pool.end().catch(() => {});
    await redis.quit().catch(() => {});
    if (openSearchClient?.close) await openSearchClient.close().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`❌ [db:e2e:reset] ${err.message}`);
      process.exit(1);
    });
}
