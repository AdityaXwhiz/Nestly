/**
 * Test preload (Frontend V2 · Phase 0.1) — loaded by `npm test` via `node --import`.
 *
 * Runs BEFORE any app module, so `config/env.js` sees the isolated configuration:
 *  - DATABASE_URL  <- TEST_DATABASE_URL (database name MUST end in "_test", else refuse)
 *  - REDIS_URL     <- TEST_REDIS_URL (default: same server, logical DB 15)
 *  - SQS_QUEUE_URL_* <- "test-" prefixed queue names
 *  - S3_BUCKET     <- TEST_S3_BUCKET (default nestly-media-test)
 *  - OPENSEARCH_INDEX_PREFIX <- nestly_test (suites may still set their own *_test prefix)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { buildTestEnvOverrides } from '../../src/config/testIsolation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

try {
  const overrides = buildTestEnvOverrides(process.env);
  Object.assign(process.env, overrides);
} catch (err) {
  console.error(`\n❌ ${err.message}\n`);
  console.error('   Set TEST_DATABASE_URL in .env (see .env.example), then run: npm run db:test:setup\n');
  process.exit(1);
}
