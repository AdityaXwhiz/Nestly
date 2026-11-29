import { test, expect } from '@playwright/test';
import { DEMO_PASSWORD } from '../../server/src/infrastructure/seed/demoCredentials.js';

test.describe('Phase 2 · Services-First Booking, Event Plan Drawer, Venue/Service Detail & Planner', () => {
  test('venue page lightbox, public host profile, event plan drawer live server total, and end-to-end hold + test-mode pay', async ({
    page,
  }) => {
    const startDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const endDate = new Date(Date.now() + 32 * 86400000).toISOString().slice(0, 10);

    // 1. Sign in as customer
    await page.goto('/login');
    await page.getByLabel('Email address').fill('customer@example.test');
    await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);

    // 2. Open a seeded venue detail page with dates & guests
    await page.goto('/properties');
    const firstVenueLink = page.locator('[data-testid="venue-card"] h2 a').first();
    await expect(firstVenueLink).toBeVisible();
    const venueHref = await firstVenueLink.getAttribute('href');
    const propertyId = venueHref.split('?')[0].split('/').pop();

    await page.goto(`/properties/${propertyId}?from=${startDate}&to=${endDate}&guests=30`);
    await expect(page.getByRole('heading', { name: /About this property/i })).toBeVisible();

    // Open full-screen photo lightbox and close with Escape
    const showPhotosBtn = page.getByRole('button', { name: /Show all \d+ photos/i });
    if (await showPhotosBtn.isVisible()) {
      await showPhotosBtn.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
    }

    // Visit public host profile via host card
    const hostCardLink = page.locator('a.venue-host-card');
    await expect(hostCardLink).toBeVisible();
    await hostCardLink.click();
    await expect(page).toHaveURL(/\/hosts\//);
    await expect(page.getByRole('heading', { name: /Hosted by/i })).toBeVisible();

    // Return to venue detail & add a recommended service from saffron "Complete your event"
    await page.goto(`/properties/${propertyId}?from=${startDate}&to=${endDate}&guests=30`);
    const completeSection = page.locator('.complete-event-box');
    await expect(completeSection).toBeVisible();
    const addRecBtn = completeSection.getByRole('button', { name: 'Add', exact: true }).first();
    await addRecBtn.click();

    // Open persistent "Your event plan" drawer -> shows live server total
    await page.getByTestId('event-plan-trigger').click();
    const drawerContent = page.getByTestId('event-plan-drawer-content');
    await expect(drawerContent).toBeVisible();
    await expect(page.getByTestId('event-plan-total-box')).toContainText('Live server total');

    // Click "Open booking builder" from drawer -> lands on /book/:id with plan pre-populated
    await page.getByRole('button', { name: /Open booking builder/i }).click();
    await expect(page).toHaveURL(new RegExp(`/book/${propertyId}`));

    // Verify sticky right summary renders server total & provider grouping
    await expect(page.getByTestId('builder-server-total')).toBeVisible();

    // Apply a curated package bundle in the centre column
    const firstPkgCard = page.getByTestId('builder-package-card').first();
    await expect(firstPkgCard).toBeVisible();
    await firstPkgCard.getByRole('button', { name: 'Add bundle' }).click();
    await expect(firstPkgCard.getByRole('button', { name: 'Remove bundle' })).toBeVisible();

    // Reserve & Hold -> Test-mode Pay
    await page.getByRole('button', { name: 'Reserve and hold' }).click();
    await expect(page.getByTestId('post-hold-checkout')).toBeVisible();
    await expect(page.getByText('Test Mode Payment')).toBeVisible();

    const payResponsePromise = page.waitForResponse(
      (res) => res.url().includes('/api/v1/payments') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: /Pay .* \(Test Mode\)/i }).click();
    const payRes = await payResponsePromise;
    expect([200, 201, 202]).toContain(payRes.status());

    // Navigates to order status page and confirms via real HMAC mock-provider webhook
    await expect(page).toHaveURL(/\/orders\//);
    await expect(page.getByText(/Reservation Confirmed!/i)).toBeVisible({ timeout: 15_000 });
  });

  test('service detail page and guided "Plan an event" flow work end to end', async ({ page }) => {
    // 1. Navigate from Home -> "Plan an event" (/plan)
    await page.goto('/');
    await page.getByRole('link', { name: /Plan your event step by step/i }).click();
    await expect(page).toHaveURL(/\/plan/);
    await expect(page.getByRole('heading', { name: /Plan your celebration in minutes/i })).toBeVisible();

    // Select a venue & curated package on /plan
    const firstPlannerVenue = page.getByTestId('planner-venue-card').first();
    await expect(firstPlannerVenue).toBeVisible();
    await firstPlannerVenue.getByRole('button', { name: 'Select venue' }).click();

    const firstPlannerPkg = page.getByTestId('planner-package-card').first();
    await expect(firstPlannerPkg).toBeVisible();
    await firstPlannerPkg.getByRole('button', { name: 'Add bundle' }).click();

    // Event plan trigger reflects 2 items (venue + bundle)
    await expect(page.getByTestId('event-plan-trigger')).toContainText('2');

    // 2. Open /services and navigate to a Service Detail page (/services/:id)
    await page.goto('/services');
    const firstServiceLink = page.locator('[data-testid="service-card"] h2 a').first();
    await expect(firstServiceLink).toBeVisible();
    await firstServiceLink.click();

    await expect(page).toHaveURL(/\/services\/[0-9a-f-]+/);
    await expect(page.getByRole('heading', { name: /What is included/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Availability by day/i })).toBeVisible();

    // Add service to event plan from detail page -> opens drawer
    await page.getByRole('button', { name: 'Add to event plan' }).click();
    await expect(page.getByTestId('event-plan-drawer-content')).toBeVisible();
  });
});
