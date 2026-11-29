/**
 * Dev-only demo database reset script (Frontend V2 · Phase 0.2).
 *
 * Refuses to run in production or against a "_test" database (unless called internally
 * by the test suite with allowTestDb: true in NODE_ENV=test).
 *
 * Sequence:
 *   1. Truncate all app tables in schema "public" except "pgmigrations" (RESTART IDENTITY CASCADE)
 *   2. Run any pending migrations
 *   3. Ensure storage bucket policy & SQS queues, clear Redis cache:* / hold:* keys, purge queues
 *   4. Seed the demo catalog (including real royalty-free photos uploaded to MinIO/S3)
 *   5. Rebuild OpenSearch indices via atomic alias swap (when OPENSEARCH_ENDPOINT is set)
 *   6. Run verify:invariants and print a catalog & photo summary
 */
import readline from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { env } from '../src/config/env.js';
import {
  databaseNameFromUrl,
  isE2eOrTestDatabaseUrl,
} from '../src/config/testIsolation.js';
import { pool } from '../src/infrastructure/postgres.js';
import { redis } from '../src/infrastructure/redis.js';
import { delByPrefix } from '../src/infrastructure/redis/cache.js';
import { runMigrations } from '../src/infrastructure/init.js';
import { setupStorage } from '../src/infrastructure/s3/setupStorage.js';
import { s3Client } from '../src/infrastructure/s3/client.js';
import { setupQueues, purgeAllQueues } from '../src/infrastructure/sqs/setupQueues.js';
import { openSearchClient } from '../src/infrastructure/opensearch/client.js';
import { reindexProperties, reindexServices } from '../src/infrastructure/opensearch/reindex.js';
import { runDemoSeed } from '../src/infrastructure/seed/seedDemo.js';
import { checkAllInvariants } from './verifyInvariants.js';

export function assertResetDemoAllowed({
  nodeEnv = process.env.NODE_ENV || env.NODE_ENV,
  databaseUrl = process.env.DATABASE_URL || env.DATABASE_URL,
  allowTestDb = false,
} = {}) {
  if (nodeEnv === 'production' || env.NODE_ENV === 'production') {
    throw new Error('Refusing to run db:reset-demo in production environment.');
  }

  const dbName = databaseNameFromUrl(databaseUrl);
  if (!dbName) {
    throw new Error('Refusing to run db:reset-demo: DATABASE_URL is missing or invalid.');
  }

  if (!allowTestDb && isE2eOrTestDatabaseUrl(databaseUrl)) {
    const kind = dbName.endsWith('_e2e') ? 'e2e database' : 'test database';
    throw new Error(
      `Refusing to run db:reset-demo against ${kind} "${dbName}". ` +
        'db:reset-demo is for the local development demo database only.',
    );
  }

  return dbName;
}

export async function resetDemoDatabase({
  dbPool = pool,
  s3 = s3Client,
  osClient = openSearchClient,
  indexPrefix = env.OPENSEARCH_INDEX_PREFIX,
  allowTestDb = false,
  skipStorageAndQueues = false,
} = {}) {
  const dbName = assertResetDemoAllowed({
    nodeEnv: process.env.NODE_ENV || env.NODE_ENV,
    databaseUrl: process.env.DATABASE_URL || env.DATABASE_URL,
    allowTestDb,
  });

  console.log(`[db:reset-demo] Resetting database "${dbName}"...`);

  // 1. Truncate every app table in public schema except pgmigrations
  const tablesRes = await dbPool.query(
    `SELECT tablename
     FROM pg_tables
     WHERE schemaname = 'public'
       AND tablename <> 'pgmigrations'
     ORDER BY tablename ASC`,
  );
  const tableNames = tablesRes.rows
    .map((r) => r.tablename)
    .filter((name) => /^[a-z_][a-z0-9_]*$/.test(name));

  if (tableNames.length > 0) {
    const quoted = tableNames.map((t) => `"${t}"`).join(', ');
    await dbPool.query(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
    console.log(`[db:reset-demo] Truncated ${tableNames.length} table(s).`);
  }

  // 2. Apply any pending migrations
  await runMigrations();
  console.log('[db:reset-demo] Migrations up to date.');

  // 3. Ensure storage bucket policy & queues, clear Redis cache/hold keys, purge queues
  if (!skipStorageAndQueues) {
    await setupStorage({ client: s3 }).catch((err) => {
      console.warn(`[db:reset-demo] Storage setup warning: ${err.message}`);
    });
    await setupQueues().catch((err) => {
      console.warn(`[db:reset-demo] Queue setup warning: ${err.message}`);
    });
    await purgeAllQueues().catch((err) => {
      console.warn(`[db:reset-demo] Queue purge warning: ${err.message}`);
    });
  }

  await Promise.all([
    delByPrefix('cache:'),
    delByPrefix('hold:'),
  ]).catch(() => {});
  console.log('[db:reset-demo] Cleared Redis cache/hold keys and purged queues.');

  // 4. Seed the demo catalog (and upload real photos to MinIO/S3)
  const seedResult = await runDemoSeed({ client: dbPool, s3 });

  // 5. Reindex OpenSearch (atomic alias swap)
  let searchSummary = null;
  if (osClient && env.OPENSEARCH_ENDPOINT) {
    const [propIdx, svcIdx] = await Promise.all([
      reindexProperties({ client: osClient, indexPrefix }),
      reindexServices({ client: osClient, indexPrefix }),
    ]);
    searchSummary = {
      propertiesIndexed: propIdx.totalIndexed,
      servicesIndexed: svcIdx.totalIndexed,
    };
  }

  // 6. Run verify:invariants
  const invariants = await checkAllInvariants({
    dbPool,
    osClient,
    indexPrefix,
    requireSearch: Boolean(osClient && env.OPENSEARCH_ENDPOINT),
  });

  // 7. Collect post-reset catalog & photo summary
  const [countsRes, citiesRes, missingPhotosRes] = await Promise.all([
    dbPool.query(`
      SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM properties WHERE status = 'ACTIVE') AS active_venues,
        (SELECT count(*)::int FROM services WHERE status = 'ACTIVE') AS active_services,
        (SELECT count(*)::int FROM packages WHERE status = 'ACTIVE') AS active_packages,
        (SELECT count(*)::int FROM property_images WHERE status = 'READY') AS property_images_ready,
        (SELECT count(*)::int FROM service_images WHERE status = 'READY') AS service_images_ready
    `),
    dbPool.query(`
      SELECT city, count(*)::int AS venues
      FROM properties
      WHERE status = 'ACTIVE'
      GROUP BY city
      ORDER BY venues DESC, city ASC
    `),
    dbPool.query(`
      SELECT
        (SELECT count(*)::int FROM properties p
          WHERE p.status = 'ACTIVE'
            AND NOT EXISTS (
              SELECT 1 FROM property_images pi
              WHERE pi.property_id = p.id AND pi.status = 'READY'
            )) AS venues_without_photos,
        (SELECT count(*)::int FROM services s
          WHERE s.status = 'ACTIVE'
            AND NOT EXISTS (
              SELECT 1 FROM service_images si
              WHERE si.service_id = s.id AND si.status = 'READY'
            )) AS services_without_photos
    `),
  ]);

  const summary = {
    database: dbName,
    counts: countsRes.rows[0],
    missingPhotos: missingPhotosRes.rows[0],
    cities: citiesRes.rows,
    search: searchSummary,
    seed: seedResult,
    invariants: {
      allPassed: invariants.allPassed,
      total: invariants.results.length,
      failed: invariants.results.filter((r) => !r.passed).map((r) => ({ id: r.id, detail: r.detail })),
    },
  };

  if (!invariants.allPassed) {
    const failedNames = summary.invariants.failed.map((f) => `${f.id} (${f.detail})`).join('; ');
    throw new Error(`db:reset-demo invariant check failed: ${failedNames}`);
  }

  if (summary.missingPhotos.venues_without_photos > 0 || summary.missingPhotos.services_without_photos > 0) {
    throw new Error(
      `db:reset-demo found listings without READY photos: ` +
        `${summary.missingPhotos.venues_without_photos} venue(s), ` +
        `${summary.missingPhotos.services_without_photos} service(s).`,
    );
  }

  return summary;
}

async function confirmInteractive(dbName) {
  if (
    process.argv.includes('--yes') ||
    process.argv.includes('-y') ||
    process.env.RESET_DEMO_CONFIRM === 'yes'
  ) {
    return true;
  }

  if (!process.stdin.isTTY) {
    throw new Error(
      `Refusing non-interactive reset of "${dbName}" without confirmation. ` +
        'Re-run with: npm run db:reset-demo -- --yes',
    );
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(
      `This will TRUNCATE and reseed "${dbName}". Type RESET to continue: `,
    );
    return answer.trim().toUpperCase() === 'RESET';
  } finally {
    rl.close();
  }
}

async function main() {
  const dbName = assertResetDemoAllowed();
  const confirmed = await confirmInteractive(dbName);
  if (!confirmed) {
    console.log('[db:reset-demo] Aborted.');
    process.exit(1);
  }

  const summary = await resetDemoDatabase();
  console.log('\n=== Demo Database Reset Complete ===');
  console.log(
    `Users: ${summary.counts.users} | Active venues: ${summary.counts.active_venues} ` +
      `| Active services: ${summary.counts.active_services} | Packages: ${summary.counts.active_packages}`,
  );
  console.log(
    `READY images: ${summary.counts.property_images_ready} property, ${summary.counts.service_images_ready} service ` +
      `(0 missing photos)`,
  );
  console.log(
    'Venues by city:',
    summary.cities.map((c) => `${c.city} (${c.venues})`).join(', '),
  );
  if (summary.search) {
    console.log(
      `OpenSearch reindexed: ${summary.search.propertiesIndexed} properties, ${summary.search.servicesIndexed} services`,
    );
  }
  console.log(`Invariants: ${summary.invariants.total}/${summary.invariants.total} PASSED`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then(async () => {
      await pool.end().catch(() => {});
      await redis.quit().catch(() => {});
      if (openSearchClient?.close) await openSearchClient.close().catch(() => {});
      process.exit(0);
    })
    .catch(async (err) => {
      console.error(`❌ ${err.message}`);
      await pool.end().catch(() => {});
      await redis.quit().catch(() => {});
      if (openSearchClient?.close) await openSearchClient.close().catch(() => {});
      process.exit(1);
    });
}
