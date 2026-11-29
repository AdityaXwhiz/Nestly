/**
 * Creates and prepares the isolated test environment (Frontend V2 · Phase 0.1).
 *
 * Usage (from server/): npm run db:test:setup   (also runs automatically as `pretest`)
 *
 * Must be run with the test preload (`node --import ./test/setup/testEnv.js`), which swaps
 * DATABASE_URL/REDIS_URL/SQS/S3 to their isolated test values and refuses non-"_test" DBs.
 *  1. CREATE DATABASE <name>_test if it does not exist (via the server's maintenance DB)
 *  2. Run all migrations against it
 *  3. Create test-* SQS queues and the test S3 bucket
 */
import pg from 'pg';
import { assertTestDatabaseUrl, databaseNameFromUrl } from '../src/config/testIsolation.js';

export async function ensureTestDatabase(testUrl = process.env.DATABASE_URL) {
  assertTestDatabaseUrl(testUrl, 'DATABASE_URL');
  const dbName = databaseNameFromUrl(testUrl);
  if (!/^[a-z0-9_]+$/i.test(dbName)) {
    throw new Error(`Unsafe test database name "${dbName}"`);
  }
  const adminUrl = new URL(testUrl);
  adminUrl.pathname = '/postgres';

  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (exists.rowCount === 0) {
      // Identifier validated above; CREATE DATABASE cannot be parameterized.
      await admin.query(`CREATE DATABASE "${dbName}"`);
      console.log(`[db:test:setup] Created database "${dbName}".`);
    } else {
      console.log(`[db:test:setup] Database "${dbName}" already exists.`);
    }
  } finally {
    await admin.end();
  }
  return dbName;
}

async function main() {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('db:test:setup must run with the test preload (NODE_ENV=test).');
  }
  await ensureTestDatabase();

  // Import after the database exists (env.js validates on import)
  const { runMigrations } = await import('../src/infrastructure/init.js');
  const { pool } = await import('../src/infrastructure/postgres.js');
  await runMigrations();
  console.log('[db:test:setup] Migrations applied.');

  const { setupQueues } = await import('../src/infrastructure/sqs/setupQueues.js');
  const { setupStorage } = await import('../src/infrastructure/s3/setupStorage.js');
  await setupQueues().catch((err) => console.warn(`[db:test:setup] Queue setup skipped: ${err.message}`));
  await setupStorage().catch((err) => console.warn(`[db:test:setup] Storage setup skipped: ${err.message}`));

  await pool.end().catch(() => {});
  const { redis } = await import('../src/infrastructure/redis.js');
  await redis.quit().catch(() => {});
  console.log('[db:test:setup] Test environment ready.');
}

if (process.argv[1] && process.argv[1].endsWith('setupTestEnv.js')) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(`❌ ${err.message}`);
      process.exit(1);
    });
}
