import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { HeadBucketCommand } from '@aws-sdk/client-s3';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const hostedEnvPath = path.join(repoRoot, '.env.hosted');

// Load .env.hosted if present (overrides local .env so local dev config stays untouched)
if (fs.existsSync(hostedEnvPath)) {
  dotenv.config({ path: hostedEnvPath, override: true });
  console.log(`[hosted:seed] Loaded environment from .env.hosted`);
}

// This one-off CLI only runs migrations + demo seed; force development mode locally
// so seedDemo's production-server guard remains intact while allowing one-time demo setup.
process.env.NODE_ENV = 'development';
process.env.REDIS_URL = process.env.REDIS_URL || 'disabled';
process.env.OPENSEARCH_ENDPOINT = 'disabled';

// Provide ephemeral non-persisted secrets only if omitted (not used by migrations/seeding)
if (!process.env.JWT_ACCESS_SECRET) {
  process.env.JWT_ACCESS_SECRET = crypto.randomBytes(32).toString('hex');
}
if (!process.env.PAYMENT_WEBHOOK_SECRET) {
  process.env.PAYMENT_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');
}

const { env } = await import('../src/config/env.js');
const { pool } = await import('../src/infrastructure/postgres.js');
const { s3Client } = await import('../src/infrastructure/s3/client.js');
const { runMigrations } = await import('../src/infrastructure/init.js');
const { runDemoSeed } = await import('../src/infrastructure/seed/seedDemo.js');

function maskHost(urlStr) {
  try {
    const u = new URL(urlStr);
    return `${u.hostname}:${u.port || 5432}${u.pathname}`;
  } catch {
    return '(invalid URL)';
  }
}

async function preflight() {
  console.log(`[hosted:seed] Target Postgres: ${maskHost(env.DATABASE_URL)} (DB_SSL=${env.DB_SSL})`);
  console.log(`[hosted:seed] Target S3 Bucket: ${env.S3_BUCKET} @ ${env.S3_ENDPOINT || 'AWS default'}`);
  console.log(`[hosted:seed] Public Media URL: ${env.MEDIA_PUBLIC_BASE_URL}`);

  // 1. Verify PostgreSQL connection + TLS
  try {
    await pool.query('SELECT 1 AS ok');
    console.log('[hosted:seed] Preflight OK: PostgreSQL reachable.');
  } catch (err) {
    console.error('\n❌ Preflight failed: Could not connect to PostgreSQL.');
    console.error(`   Error: ${err.message}`);
    console.error('   Tip: For Supabase, use the Session Pooler URI (port 5432, IPv4), set DB_SSL=true,');
    console.error('        and set DB_SSL_CA_PATH (or DB_SSL_CA_BASE64) to Supabase\'s prod-ca-2021.crt.');
    throw err;
  }

  // 2. Verify S3 bucket access before inserting any image rows
  if (env.S3_ENDPOINT) {
    try {
      await s3Client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }));
      console.log(`[hosted:seed] Preflight OK: S3 bucket "${env.S3_BUCKET}" accessible.`);
    } catch (err) {
      console.error(`\n❌ Preflight failed: Could not access S3 bucket "${env.S3_BUCKET}".`);
      console.error(`   Error: ${err.message}`);
      console.error('   Tip: Check S3_ENDPOINT, AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY,');
      console.error('        and make sure you created a Public bucket named "nestly-media" in Supabase Storage.');
      throw err;
    }
  }
}

try {
  await preflight();

  console.log('[hosted:seed] Running PostgreSQL migrations...');
  await runMigrations();
  console.log('[hosted:seed] Migrations complete.');

  console.log('[hosted:seed] Seeding demo catalog & uploading WebP venue/service photos (takes ~1-2 min over internet)...');
  await runDemoSeed();

  console.log('\n✅ Hosted database & storage seeded successfully!');
} catch (err) {
  console.error('[hosted:seed] Aborted:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end().catch(() => {});
}
