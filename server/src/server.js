import app from './app.js';
import { env } from './config/env.js';
import { logger } from './middleware/requestLogger.js';
import { pool } from './infrastructure/postgres.js';
import { redis, isRedisConfigured } from './infrastructure/redis.js';
import { ensureAliasesExist } from './infrastructure/opensearch/setupIndices.js';
import { startMetricsServer } from './infrastructure/metrics/server.js';
import { realtimeBroker } from './infrastructure/realtime.js';
import { runMigrations } from './infrastructure/init.js';
import { startHostedRuntime } from './infrastructure/hostedRuntime.js';
import { createGracefulShutdown } from './shutdown.js';

// Run idempotent PostgreSQL migrations on boot when AUTO_MIGRATE=true (opt-in hosted mode)
if (env.AUTO_MIGRATE) {
  logger.info('AUTO_MIGRATE enabled; applying pending PostgreSQL migrations...');
  await runMigrations();
  logger.info('PostgreSQL migrations up to date');
}

// Connect Redis eagerly when configured so readyz reflects actual state.
if (isRedisConfigured && redis) {
  if (env.HOSTED_SINGLE_PROCESS) {
    await redis.connect().catch((err) => {
      logger.warn({ err: err.message }, 'Redis unavailable at startup; continuing in degraded mode');
    });
  } else {
    await redis.connect();
  }
} else {
  logger.info('REDIS_URL not configured; running without Redis (local SSE + direct Postgres mode)');
}

// Ensure OpenSearch aliases exist (safe against concurrent startup)
ensureAliasesExist().catch((err) => {
  logger.warn({ err: err.message }, 'Could not ensure OpenSearch aliases on startup; will retry on demand');
});

const server = await new Promise((resolve) => {
  const srv = app.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        env: env.NODE_ENV,
        trustProxy: env.TRUST_PROXY,
        serveClient: env.SERVE_CLIENT,
        hostedSingleProcess: env.HOSTED_SINGLE_PROCESS,
      },
      '🚀 Nestly server listening',
    );
    resolve(srv);
  });
});

// Separate internal-only HTTP port for Prometheus /metrics scraping (Step 13B Change #1).
// Skipped in single-container hosted mode so cloud PaaS port detection binds cleanly to PORT.
const metricsServer = env.HOSTED_SINGLE_PROCESS
  ? null
  : startMetricsServer({
      port: env.API_METRICS_PORT,
      label: 'api',
    });

// Opt-in single-container hosted runtime (loopback mock payment + gentle background schedulers)
const hostedRuntime = env.HOSTED_SINGLE_PROCESS ? await startHostedRuntime() : null;

// --------------- Graceful shutdown (20s timeout, Change #3) ---------------
const shutdown = createGracefulShutdown({
  server,
  metricsServer,
  realtime: realtimeBroker,
  hostedRuntime,
  app,
  pool,
  redis,
  logger,
  timeoutMs: 20000,
});

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
