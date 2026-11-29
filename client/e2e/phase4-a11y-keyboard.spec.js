import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { DEMO_PASSWORD } from '../../server/src/infrastructure/seed/demoCredentials.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AXE_SCRIPT_PATH = path.resolve(__dirname, '../node_modules/axe-core/axe.min.js');

async function runAxeAudit(page, routeLabel) {
  await page.addScriptTag({ path: AXE_SCRIPT_PATH });
  const results = await page.evaluate(async () => {
    return window.axe.run(
      {
        include: [['html']],
        exclude: [['.leaflet-control-container']],
      },
      {
        runOnly: {
          type: 'tag',
          values: ['wcag2a', 'wcag2aa'],
        },
      },
    );
  });

  if (results.violations.length > 0) {
    const summary = results.violations
      .map(
        (v) =>
          `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} node(s): ${v.nodes
            .slice(0, 2)
            .map((n) => n.target.join(' '))
            .join(', ')})`,
      )
      .join('\n');
    throw new Error(`Axe accessibility violations on ${routeLabel}:\n${summary}`);
  }
}

async function loginAs(page, email) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.locator('#main-content').getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe('Phase 4 · Live-Browser Accessibility (axe-core) & Keyboard Focus Walkthrough', () => {
  test('zero WCAG 2.0 A/AA axe violations across every public and customer page', async ({
    page,
  }) => {
    // 1. Public pages
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Explore by city/i })).toBeVisible();
    await runAxeAudit(page, 'Home (/)');

    await page.goto('/properties');
    await expect(page.locator('[data-testid="venue-card"]').first()).toBeVisible();
    const venueHref = await page.locator('[data-testid="venue-card"] h2 a').first().getAttribute('href');
    const propertyId = venueHref.split('?')[0].split('/').pop();
    await runAxeAudit(page, 'Results (/properties)');

    await page.goto(`/properties/${propertyId}`);
    await expect(page.getByRole('heading', { name: /About this property/i })).toBeVisible();
    await runAxeAudit(page, 'Venue Detail (/properties/:id)');

    await page.goto('/services');
    await expect(page.locator('.service-card').first()).toBeVisible();
    const svcHref = await page.locator('.service-card a').first().getAttribute('href');
    await runAxeAudit(page, 'Services (/services)');

    await page.goto(svcHref);
    await expect(page.getByRole('heading', { name: /What is included/i })).toBeVisible();
    await runAxeAudit(page, 'Service Detail (/services/:id)');

    await page.goto('/plan');
    await expect(page.getByRole('heading', { name: /Plan your celebration/i })).toBeVisible();
    await runAxeAudit(page, 'Event Planner (/plan)');

    await page.goto('/about');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await runAxeAudit(page, 'About (/about)');

    // 2. Customer authenticated pages
    await loginAs(page, 'customer@example.test');

    await page.goto(`/book/${propertyId}`);
    await expect(page.getByTestId('builder-server-total')).toBeVisible();
    await runAxeAudit(page, 'Booking Builder (/book/:id)');

    await page.goto('/orders');
    await expect(page.getByRole('heading', { name: /Your trips/i })).toBeVisible();
    await runAxeAudit(page, 'Trips (/orders)');

    const firstTripHref = await page.getByTestId('trip-card').first().locator('h2 a').getAttribute('href');
    if (firstTripHref) {
      await page.goto(firstTripHref);
      await expect(page.getByRole('heading', { name: /Event itinerary/i })).toBeVisible();
      await runAxeAudit(page, 'Order Receipt (/orders/:id)');
    }

    await page.goto('/favorites');
    await expect(page.getByRole('heading', { name: /Your favourites/i })).toBeVisible();
    await runAxeAudit(page, 'Favourites (/favorites)');

    await page.goto('/account');
    await expect(page.getByRole('heading', { name: /^Account$/i })).toBeVisible();
    await runAxeAudit(page, 'Account (/account)');
  });

  test('zero WCAG 2.0 A/AA axe violations across Host, Provider, and Admin dashboards', async ({
    browser,
  }) => {
    // Host Dashboard + Listing Wizard
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await loginAs(page, 'host@example.test');
      await page.goto('/host/properties');
      await expect(page.getByRole('heading', { name: /Host dashboard/i })).toBeVisible();
      await runAxeAudit(page, 'Host Dashboard (/host/properties)');

      await page.goto('/host/properties/new');
      await expect(page.getByRole('heading', { name: /Create a new venue listing/i })).toBeVisible();
      await runAxeAudit(page, 'Host Listing Wizard (/host/properties/new)');
      await ctx.close();
    }

    // Provider Dashboard
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await loginAs(page, 'provider@example.test');
      await page.goto('/provider/services');
      await expect(page.getByText(/Confirmed Revenue/i)).toBeVisible();
      await runAxeAudit(page, 'Provider Dashboard (/provider/services)');
      await ctx.close();
    }

    // Admin Console
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await loginAs(page, 'e2e-admin@example.test');
      await page.goto('/admin');
      await expect(page.getByRole('heading', { name: /Admin operations console/i })).toBeVisible();
      await runAxeAudit(page, 'Admin Console (/admin)');
      await ctx.close();
    }
  });

  test('keyboard walkthrough and focus trap/restoration in Auth Modal, Event Plan Drawer, and Venue Lightbox', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Explore by city/i })).toBeVisible();

    // 1. Auth Modal focus trap + Escape focus restoration
    const avatarTrigger = page.getByRole('button', { name: 'Log in to your account' });
    await avatarTrigger.focus();
    await page.keyboard.press('Enter');
    const authDialog = page.getByRole('dialog');
    await expect(authDialog).toBeVisible();

    await expect
      .poll(async () =>
        page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
      )
      .toBe(true);

    // Tab several times and ensure focus stays trapped inside the modal dialog
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      const stillInside = await page.evaluate(() =>
        Boolean(document.activeElement?.closest('[role="dialog"]')),
      );
      expect(stillInside).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(authDialog).toBeHidden();
    await expect
      .poll(async () =>
        page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
      )
      .toBe('Log in to your account');

    // 2. Event Plan Drawer focus trap + Escape focus restoration
    const drawerTrigger = page.getByTestId('event-plan-trigger');
    await drawerTrigger.focus();
    await page.keyboard.press('Enter');
    const drawerDialog = page.getByRole('dialog');
    await expect(drawerDialog).toBeVisible();
    await expect
      .poll(async () =>
        page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
      )
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(drawerDialog).toBeHidden();
    await expect
      .poll(async () =>
        page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
      )
      .toBe('event-plan-trigger');

    // 3. Venue Lightbox Gallery keyboard arrow navigation + Escape focus restoration
    await page.goto('/properties');
    const firstVenueHref = await page.locator('[data-testid="venue-card"] h2 a').first().getAttribute('href');
    await page.goto(firstVenueHref.split('?')[0]);

    const showPhotosBtn = page.getByRole('button', { name: /Show all \d+ photos/i });
    await expect(showPhotosBtn).toBeVisible();
    await showPhotosBtn.focus();
    await page.keyboard.press('Enter');

    const lightbox = page.getByRole('dialog');
    await expect(lightbox).toBeVisible();
    await expect(lightbox).toContainText(/^.*1 \/ \d+/);

    await page.keyboard.press('ArrowRight');
    await expect(lightbox).toContainText(/2 \/ \d+/);
    await page.keyboard.press('ArrowLeft');
    await expect(lightbox).toContainText(/1 \/ \d+/);

    await page.keyboard.press('Escape');
    await expect(lightbox).toBeHidden();
    await expect
      .poll(async () =>
        page.evaluate(() => /Show all \d+ photos/i.test(document.activeElement?.textContent || '')),
      )
      .toBe(true);
  });
});
