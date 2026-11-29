/**
 * Test isolation helpers (Frontend V2 · Phase 0.1).
 *
 * Tests must NEVER touch the demo/dev data stores. These pure helpers derive the
 * isolated test configuration (database, Redis DB index, SQS queue names, S3 bucket,
 * OpenSearch prefix) and enforce the "_test" database-name rule.
 */

export const TEST_DB_SUFFIX = '_test';
export const E2E_DB_SUFFIX = '_e2e';
export const DEFAULT_TEST_REDIS_DB = 15;
export const DEFAULT_E2E_REDIS_DB = 14;
export const DEFAULT_TEST_QUEUE_PREFIX = 'test-';
export const DEFAULT_E2E_QUEUE_PREFIX = 'e2e-';
export const DEFAULT_TEST_S3_BUCKET = 'nestly-media-test';
export const DEFAULT_E2E_S3_BUCKET = 'nestly-media-e2e';
export const DEFAULT_TEST_OPENSEARCH_PREFIX = 'nestly_test';
export const DEFAULT_E2E_OPENSEARCH_PREFIX = 'nestly_e2e';

const DEFAULT_SQS_BASE = 'http://localhost:9324/000000000000';

export const SQS_QUEUE_ENV_KEYS = {
  SQS_QUEUE_URL_NOTIFICATIONS: 'notifications',
  SQS_QUEUE_URL_PROVIDER_ACTIONS: 'provider-actions',
  SQS_QUEUE_URL_ANALYTICS: 'analytics',
  SQS_QUEUE_URL_SEARCH_INDEX: 'search-index',
};

/** Returns the database name of a postgres connection string ('' when unparsable). */
export function databaseNameFromUrl(url) {
  try {
    const parsed = new URL(url);
    return decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  } catch {
    return '';
  }
}

export function isTestDatabaseUrl(url) {
  const name = databaseNameFromUrl(url);
  return name.length > TEST_DB_SUFFIX.length && name.endsWith(TEST_DB_SUFFIX);
}

export function isE2eOrTestDatabaseUrl(url) {
  const name = databaseNameFromUrl(url);
  return (
    (name.length > E2E_DB_SUFFIX.length && name.endsWith(E2E_DB_SUFFIX)) ||
    (name.length > TEST_DB_SUFFIX.length && name.endsWith(TEST_DB_SUFFIX))
  );
}

export function assertE2eOrTestDatabaseUrl(url, label = 'E2E_DATABASE_URL') {
  if (!url) {
    throw new Error(
      `Refusing to run E2E: ${label} is not set. Point it at a dedicated database ending in "${E2E_DB_SUFFIX}" or "${TEST_DB_SUFFIX}".`,
    );
  }
  if (!isE2eOrTestDatabaseUrl(url)) {
    const name = databaseNameFromUrl(url) || '(unparsable)';
    throw new Error(
      `Refusing to run E2E: ${label} database "${name}" does not end in "${E2E_DB_SUFFIX}" or "${TEST_DB_SUFFIX}". ` +
        'Playwright E2E tests must never touch the demo database.',
    );
  }
  return true;
}

/** Throws unless the URL points at a database whose name ends in "_test". */
export function assertTestDatabaseUrl(url, label = 'DATABASE_URL') {
  if (!url) {
    throw new Error(
      `Refusing to run tests: ${label} is not set. Point it at an isolated database ` +
        `whose name ends in "${TEST_DB_SUFFIX}" (run "npm run db:test:setup").`,
    );
  }
  if (!isTestDatabaseUrl(url)) {
    const name = databaseNameFromUrl(url) || '(unparsable)';
    throw new Error(
      `Refusing to run tests: ${label} database "${name}" does not end in "${TEST_DB_SUFFIX}". ` +
        'Tests must never touch the demo database.',
    );
  }
  return true;
}

/** Redis logical DB index from a redis:// URL (defaults to 0). */
export function redisDbIndex(url) {
  try {
    const parsed = new URL(url);
    const idx = parseInt(parsed.pathname.replace(/^\/+/, '') || '0', 10);
    return Number.isInteger(idx) ? idx : 0;
  } catch {
    return 0;
  }
}

export function withRedisDb(url, dbIndex) {
  const parsed = new URL(url);
  parsed.pathname = `/${dbIndex}`;
  return parsed.toString();
}

/** Replaces the last path segment (queue name) of a queue URL with prefix + name. */
export function prefixQueueUrl(url, prefix) {
  const parsed = new URL(url);
  const segments = parsed.pathname.split('/');
  const last = segments.pop() || '';
  const name = last.startsWith(prefix) ? last : `${prefix}${last}`;
  segments.push(name);
  parsed.pathname = segments.join('/');
  return parsed.toString();
}

/** Queue name = last URL path segment (works for ElasticMQ and real SQS URLs). */
export function queueNameFromUrl(url, fallback) {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop();
    return last || fallback;
  } catch {
    return fallback;
  }
}

/**
 * Builds the isolated environment overrides for the test process.
 * Pure: takes a raw env object, returns { overrides } or throws on unsafe config.
 */
export function buildTestEnvOverrides(raw = {}) {
  const testDbUrl = raw.TEST_DATABASE_URL;
  assertTestDatabaseUrl(testDbUrl, 'TEST_DATABASE_URL');

  const overrides = {
    NODE_ENV: 'test',
    DATABASE_URL: testDbUrl,
  };

  // Redis: dedicated logical DB (tests call FLUSHDB)
  const devRedis = raw.REDIS_URL || 'redis://localhost:6380';
  const testRedis = raw.TEST_REDIS_URL || withRedisDb(devRedis, DEFAULT_TEST_REDIS_DB);
  const sameHost = (() => {
    try {
      const a = new URL(devRedis);
      const b = new URL(testRedis);
      return a.host === b.host;
    } catch {
      return true;
    }
  })();
  if (sameHost && redisDbIndex(testRedis) === redisDbIndex(devRedis)) {
    throw new Error(
      'Refusing to run tests: TEST_REDIS_URL uses the same Redis database as REDIS_URL. ' +
        `Use a separate logical DB (for example /${DEFAULT_TEST_REDIS_DB}).`,
    );
  }
  overrides.REDIS_URL = testRedis;

  // SQS: test-prefixed queue names (tests purge queues)
  const queuePrefix = raw.TEST_SQS_QUEUE_PREFIX || DEFAULT_TEST_QUEUE_PREFIX;
  for (const [key, name] of Object.entries(SQS_QUEUE_ENV_KEYS)) {
    const base = raw[key] || `${DEFAULT_SQS_BASE}/${name}`;
    overrides[key] = prefixQueueUrl(base, queuePrefix);
    const dlqKey = `${key}_DLQ`;
    if (raw[dlqKey]) {
      overrides[dlqKey] = prefixQueueUrl(raw[dlqKey], queuePrefix);
    }
  }

  // S3 / MinIO: dedicated bucket
  const devBucket = raw.S3_BUCKET || 'nestly-media';
  const testBucket = raw.TEST_S3_BUCKET || DEFAULT_TEST_S3_BUCKET;
  if (testBucket === devBucket) {
    throw new Error('Refusing to run tests: TEST_S3_BUCKET must differ from S3_BUCKET.');
  }
  overrides.S3_BUCKET = testBucket;
  const devMediaBase = raw.MEDIA_PUBLIC_BASE_URL || `http://localhost:9000/${devBucket}`;
  overrides.MEDIA_PUBLIC_BASE_URL = devMediaBase.endsWith(`/${devBucket}`)
    ? `${devMediaBase.slice(0, -devBucket.length)}${testBucket}`
    : `${devMediaBase.replace(/\/+$/, '')}-test`;

  // OpenSearch: test prefix (individual suites may override with their own *_test prefix)
  const osPrefix = raw.TEST_OPENSEARCH_INDEX_PREFIX || DEFAULT_TEST_OPENSEARCH_PREFIX;
  if (!osPrefix.endsWith('_test')) {
    throw new Error('Refusing to run tests: TEST_OPENSEARCH_INDEX_PREFIX must end in "_test".');
  }
  overrides.OPENSEARCH_INDEX_PREFIX = osPrefix;

  return overrides;
}
