import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_PASSWORD } from '../../server/src/infrastructure/seed/demoCredentials.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

async function waitForUrl(url, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

test.describe('Phase 1 · Sign-in, Refresh-Token Sessions & Cross-Tab Sync', () => {
  test('inline wrong-password error, login persistence across reload, no token in storage, new tab logged in, cross-tab logout', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page1 = await context.newPage();

    // 1. Open Home & open Auth Modal via header menu
    await page1.goto('/');
    await page1.getByRole('button', { name: 'Open navigation menu' }).click();
    await page1.getByRole('menuitem', { name: 'Log in' }).click();
    const dialog = page1.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // 2. Wrong password shows clear inline error (not session-expired)
    await dialog.getByLabel('Email address').fill('customer@example.test');
    await dialog.getByLabel('Password', { exact: true }).fill('WrongPassword999!');
    await dialog.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText(/Wrong email or password/i);

    // 3. Valid login succeeds, closes modal, never shows raw email in header
    await dialog.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
    await dialog.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(dialog).toBeHidden();

    const header = page1.locator('header');
    await expect(header).not.toContainText('customer@example.test');

    // Verify access token is strictly in memory (never sessionStorage or localStorage)
    const storageDump = await page1.evaluate(() => ({
      sessionKeys: Object.keys(window.sessionStorage),
      localKeys: Object.keys(window.localStorage),
      sessionValues: Object.values(window.sessionStorage).join(' '),
      localValues: Object.values(window.localStorage).join(' '),
    }));
    expect(storageDump.sessionValues).not.toContain('eyJ');
    expect(storageDump.localValues).not.toContain('eyJ');

    // 4. Reload restores session transparently via httpOnly refresh cookie
    await page1.reload();
    await page1.getByRole('button', { name: 'Open navigation menu' }).click();
    await expect(page1.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
    await page1.keyboard.press('Escape');

    // 5. New tab automatically boots logged in via /auth/refresh
    const page2 = await context.newPage();
    await page2.goto('/account');
    await expect(page2.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
    await expect(page2.getByLabel('Email address')).toHaveValue('customer@example.test');

    // 6. Logging out in Tab 1 immediately logs out Tab 2 via BroadcastChannel
    await page1.getByRole('button', { name: 'Open navigation menu' }).click();
    await page1.getByRole('menuitem', { name: 'Sign out' }).click();

    await expect(page2).toHaveURL(/\/login/);
    await context.close();
  });

  test('can sign up a new e2e- user and stay logged in across reload', async ({ page }) => {
    const email = `e2e-signup-${Date.now()}@example.test`;
    await page.goto('/register');
    await page.getByLabel('Full name').fill('E2E New Planner');
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill('E2ePass123!');
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page).toHaveURL(/\/$/);
    await page.reload();
    await page.goto('/account');
    await expect(page.getByLabel('Full name')).toHaveValue('E2E New Planner');
    await expect(page.getByLabel('Email address')).toHaveValue(email);
  });

  test('short access-token TTL (2s): session survives expiry transparently via /auth/refresh', async ({
    browser,
  }) => {
    const shortApiPort = 3006;
    const shortWebPort = 5175;
    const e2eDbUrl =
      process.env.E2E_DATABASE_URL ||
      'postgresql://nestly:nestly_dev@localhost:5433/nestly_e2e';

    const apiProc = spawn(process.execPath, ['src/server.js'], {
      cwd: path.join(repoRoot, 'server'),
      env: {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(shortApiPort),
        API_METRICS_PORT: '9106',
        DATABASE_URL: e2eDbUrl,
        REDIS_URL: process.env.E2E_REDIS_URL || 'redis://localhost:6380/14',
        S3_BUCKET: process.env.E2E_S3_BUCKET || 'nestly-media-e2e',
        MEDIA_PUBLIC_BASE_URL:
          process.env.E2E_MEDIA_PUBLIC_BASE_URL || 'http://localhost:9000/nestly-media-e2e',
        OPENSEARCH_INDEX_PREFIX: process.env.E2E_OPENSEARCH_INDEX_PREFIX || 'nestly_e2e',
        CORS_ORIGINS: `http://localhost:${shortWebPort}`,
        COOKIE_SECURE: 'false',
        JWT_TTL: '2s',
        RATE_LIMIT_AUTH_MAX: '200',
        RATE_LIMIT_REFRESH_MAX: '200',
      },
      stdio: 'pipe',
    });

    const webProc = spawn(
      'npm',
      ['run', 'dev', '--', '--port', String(shortWebPort), '--strictPort'],
      {
        cwd: path.join(repoRoot, 'client'),
        env: {
          ...process.env,
          VITE_PORT: String(shortWebPort),
          VITE_PROXY_TARGET: `http://localhost:${shortApiPort}`,
        },
        stdio: 'pipe',
      },
    );

    try {
      await waitForUrl(`http://localhost:${shortApiPort}/healthz`);
      await waitForUrl(`http://localhost:${shortWebPort}`);

      const context = await browser.newContext();
      const page = await context.newPage();

      await page.goto(`http://localhost:${shortWebPort}/login`);
      await page.getByLabel('Email address').fill('customer@example.test');
      await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
      await page.getByRole('button', { name: 'Log in', exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`http://localhost:${shortWebPort}/$`));

      // Navigate to Account while initial 2s JWT is still valid
      await page.goto(`http://localhost:${shortWebPort}/account`);
      await expect(page.getByLabel('Full name')).toBeVisible();

      // Wait 3.2 seconds so the 2s access token is strictly expired!
      await page.waitForTimeout(3200);

      // Watch for transparent POST /api/v1/auth/refresh triggered by the 401 retry
      const refreshPromise = page.waitForResponse(
        (res) => res.url().includes('/api/v1/auth/refresh') && res.status() === 200,
      );

      // Submit a protected PATCH /api/v1/users/me after JWT expiry
      await page.getByLabel('Phone number').fill('+91 98111 22334');
      await page.getByRole('button', { name: 'Save profile' }).click();

      const refreshRes = await refreshPromise;
      expect(refreshRes.status()).toBe(200);

      // Mutation succeeded transparently without logging the user out or opening auth modal!
      await expect(page.getByText('Profile updated.')).toBeVisible();
      await expect(page.getByRole('dialog')).toBeHidden();

      await context.close();
    } finally {
      apiProc.kill('SIGTERM');
      webProc.kill('SIGTERM');
    }
  });
});
