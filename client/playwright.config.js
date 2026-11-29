import { defineConfig, devices } from '@playwright/test';

const E2E_API_PORT = Number(process.env.E2E_API_PORT || 3005);
const E2E_WEB_PORT = Number(process.env.E2E_WEB_PORT || 5174);
const E2E_MOCK_PAY_PORT = Number(process.env.E2E_MOCK_PAY_PORT || 3011);
const E2E_PROD_BUILD = process.env.E2E_PROD_BUILD === '1';
const E2E_EXTERNAL_BASE_URL = process.env.E2E_EXTERNAL_BASE_URL || '';
const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ||
  'postgresql://nestly:nestly_dev@localhost:5433/nestly_e2e';

// Guard at config load time too: E2E must NEVER point at the demo database
if (!E2E_EXTERNAL_BASE_URL) {
  const parsed = new URL(E2E_DATABASE_URL);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_e2e') && !dbName.endsWith('_test')) {
    throw new Error(
      `Refusing to start Playwright against "${dbName}". Database name must end in "_e2e" or "_test".`,
    );
  }
}

const webCommand = E2E_PROD_BUILD
  ? `npm run build && npm run preview -- --port ${E2E_WEB_PORT} --strictPort --host 127.0.0.1`
  : `npm run dev -- --port ${E2E_WEB_PORT} --strictPort`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 75_000,
  expect: {
    timeout: 12_000,
  },
  globalSetup: E2E_EXTERNAL_BASE_URL ? undefined : './e2e/globalSetup.mjs',
  use: {
    baseURL: E2E_EXTERNAL_BASE_URL || process.env.E2E_BASE_URL || `http://localhost:${E2E_WEB_PORT}`,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: E2E_EXTERNAL_BASE_URL
    ? undefined
    : [
        {
          command: 'node src/infrastructure/payment/mockProvider.js',
          cwd: '../server',
          url: `http://localhost:${E2E_MOCK_PAY_PORT}/healthz`,
          reuseExistingServer: false,
          timeout: 30_000,
          env: {
            ...process.env,
            NODE_ENV: 'development',
            PAYMENT_MOCK_PORT: String(E2E_MOCK_PAY_PORT),
            WEBHOOK_TARGET_URL: `http://localhost:${E2E_API_PORT}/api/v1/payments/webhook`,
          },
        },
        {
          command: 'node src/server.js',
          cwd: '../server',
          url: `http://localhost:${E2E_API_PORT}/healthz`,
          reuseExistingServer: false,
          timeout: 30_000,
          env: {
            ...process.env,
            NODE_ENV: 'development',
            PORT: String(E2E_API_PORT),
            API_METRICS_PORT: String(Number(process.env.E2E_METRICS_PORT || 9105)),
            PAYMENT_PROVIDER: 'mock',
            PAYMENT_PROVIDER_URL: `http://localhost:${E2E_MOCK_PAY_PORT}`,
            DATABASE_URL: E2E_DATABASE_URL,
            REDIS_URL: process.env.E2E_REDIS_URL || 'redis://localhost:6380/14',
            S3_BUCKET: process.env.E2E_S3_BUCKET || 'nestly-media-e2e',
            MEDIA_PUBLIC_BASE_URL:
              process.env.E2E_MEDIA_PUBLIC_BASE_URL || 'http://localhost:9000/nestly-media-e2e',
            OPENSEARCH_INDEX_PREFIX: process.env.E2E_OPENSEARCH_INDEX_PREFIX || 'nestly_e2e',
            CORS_ORIGINS: `http://localhost:${E2E_WEB_PORT},http://127.0.0.1:${E2E_WEB_PORT}`,
            COOKIE_SECURE: 'false',
            RATE_LIMIT_AUTH_MAX: '250',
            RATE_LIMIT_REFRESH_MAX: '250',
            RATE_LIMIT_PREVIEW_MAX: '250',
          },
        },
        {
          command: webCommand,
          url: `http://localhost:${E2E_WEB_PORT}`,
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            ...process.env,
            VITE_PORT: String(E2E_WEB_PORT),
            VITE_PROXY_TARGET: `http://localhost:${E2E_API_PORT}`,
          },
        },
      ],
});
