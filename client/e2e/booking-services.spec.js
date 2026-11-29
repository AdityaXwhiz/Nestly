import { test, expect } from '@playwright/test';
import { DEMO_PASSWORD } from '../../server/src/infrastructure/seed/demoCredentials.js';

/**
 * Frontend V2 · Phase 0.3 + Phase 2 regression test:
 * Verifies a customer can select both an exclusive service and a capacity-based service
 * (with slot date and quantity > 1) directly in the 3-area Booking Builder, see the live
 * server total update, and reserve/hold an order containing both services.
 */
test('customer can select exclusive and capacity services while booking a venue', async ({ page }) => {
  const startDate = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const slotDate = new Date(Date.now() + 21 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const endDate = new Date(Date.now() + 22 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // 1. Sign in as seeded demo customer using the shared DEMO_PASSWORD constant
  await page.goto('/login');
  await page.getByLabel('Email address').fill('customer@example.test');
  await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);

  // 2. Navigate to /properties and grab the first seeded venue ID
  await page.goto('/properties');
  const firstVenueLink = page.locator('a[href^="/properties/"]').first();
  await expect(firstVenueLink).toBeVisible();
  const venueHref = await firstVenueLink.getAttribute('href');
  const propertyId = venueHref.split('?')[0].split('/').pop();

  // 3. Open the 3-area Booking Builder with future dates & guests
  await page.goto(`/book/${propertyId}?from=${startDate}&to=${endDate}&guests=20`);
  await expect(page.getByLabel(/Number of Guests/i)).toHaveValue('20');

  // Services marketplace is immediately visible in the centre column
  const serviceCards = page.locator('.service-select-card');
  await expect(serviceCards.first()).toBeVisible();

  const exclusiveCard = serviceCards.filter({ hasText: 'Exclusive' }).first();
  const capacityCard = serviceCards.filter({ hasText: /Capacity:/ }).first();

  await expect(exclusiveCard).toBeVisible();
  await expect(capacityCard).toBeVisible();

  const exclusiveTitle = (await exclusiveCard.locator('h3').textContent()).trim();
  const capacityTitle = (await capacityCard.locator('h3').textContent()).trim();

  await exclusiveCard.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(exclusiveCard.getByRole('button', { name: 'Remove' })).toBeVisible();

  await capacityCard.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(capacityCard.getByRole('button', { name: 'Remove' })).toBeVisible();

  await capacityCard.getByLabel('Quantity:').fill('2');
  await capacityCard.getByLabel('Slot Date:').selectOption(slotDate);

  // Wait for live server total to show in sticky right summary
  await expect(page.getByTestId('builder-server-total')).toBeVisible();

  // 4. Reserve and hold -> verify POST /api/v1/orders includes both services
  const orderResponsePromise = page.waitForResponse(
    (res) => res.url().includes('/api/v1/orders') && res.request().method() === 'POST' && !res.url().includes('/preview') && !res.url().includes('/hold'),
  );
  await page.getByRole('button', { name: 'Reserve and hold' }).click();

  const orderResponse = await orderResponsePromise;
  expect(orderResponse.status()).toBe(201);
  const createdOrder = await orderResponse.json();
  const orderItems = createdOrder.items || createdOrder.order?.items || [];

  expect(orderItems.some((item) => item.resource_type === 'PROPERTY' && item.resource_id === propertyId)).toBe(true);
  expect(orderItems.some((item) => item.resource_type === 'SERVICE' && item.title === exclusiveTitle)).toBe(true);
  expect(
    orderItems.some(
      (item) =>
        item.resource_type === 'SERVICE' &&
        item.title === capacityTitle &&
        Number(item.quantity) === 2 &&
        item.slot === slotDate,
    ),
  ).toBe(true);

  // 5. Post-hold checkout renders countdown banner, order summary table, and test mode payment
  await expect(page.getByTestId('post-hold-checkout')).toBeVisible();
  await expect(page.getByTestId('hold-countdown')).toBeVisible();
  const summaryTable = page.getByRole('table', { name: 'Order summary' });
  await expect(summaryTable).toContainText(exclusiveTitle);
  await expect(summaryTable).toContainText(capacityTitle);
  await expect(summaryTable).toContainText(`Qty: 2 | Slot: ${slotDate}`);
});
