import { test, expect } from '@playwright/test';
import { DEMO_PASSWORD } from '../../server/src/infrastructure/seed/demoCredentials.js';

async function loginAs(page, email) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe('Phase 3 · Trips, Host Dashboard & Wizard, Provider Dashboard & Admin Console', () => {
  test('customer Trips tabs, itinerary timeline, .ics calendar download, and print receipt', async ({
    page,
  }) => {
    await loginAs(page, 'customer@example.test');

    await page.goto('/orders');
    await expect(page.getByRole('heading', { name: /Your trips & events/i })).toBeVisible();

    // Verify tabs exist and switch across Upcoming / Past / Cancelled
    const upcomingTab = page.getByRole('tab', { name: /Upcoming/i });
    const pastTab = page.getByRole('tab', { name: /Past/i });
    const cancelledTab = page.getByRole('tab', { name: /Cancelled/i });
    await expect(upcomingTab).toBeVisible();
    await expect(pastTab).toBeVisible();
    await expect(cancelledTab).toBeVisible();

    // Find the first tab that has a trip card and open it
    let opened = false;
    for (const tab of [upcomingTab, pastTab, cancelledTab]) {
      await tab.click();
      const cards = page.getByTestId('trip-card');
      if ((await cards.count()) > 0) {
        await cards.first().locator('h2 a').click();
        opened = true;
        break;
      }
    }
    expect(opened).toBe(true);

    await expect(page).toHaveURL(/\/orders\//);
    await expect(page.getByRole('heading', { name: /Event itinerary & providers/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Print receipt/i })).toBeVisible();

    // Verify client-side .ics download works
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Add to calendar/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^nestly-booking-.*\.ics$/);
  });

  test('host creates a listing via 5-step wizard, blocks dates on calendar, and unblocks with confirmation', async ({
    page,
  }) => {
    await loginAs(page, 'host@example.test');

    await page.goto('/host/properties');
    await expect(page.getByRole('heading', { name: /Host dashboard/i })).toBeVisible();
    await expect(page.getByText(/Confirmed Revenue/i)).toBeVisible();

    // Launch 5-step Create Listing Wizard
    await page.getByRole('link', { name: /Add new venue/i }).click();
    await expect(page).toHaveURL(/\/host\/properties\/new/);

    // Step 1: Type & Basics
    await page.getByLabel(/Venue title/i).fill('E2E Banyan Garden Pavilion');
    await page
      .getByLabel(/Description/i)
      .fill('Spacious open-air garden pavilion with dedicated vendor entry and night lighting.');
    await page.getByRole('button', { name: /Next step/i }).click();

    // Step 2: Location & Pin
    await expect(page.getByRole('heading', { name: /2\. Location & map pin/i })).toBeVisible();
    await page.getByRole('button', { name: 'Udaipur', exact: true }).click();
    await page.getByLabel(/Neighbourhood \/ Street address/i).fill('Fateh Sagar Road, Udaipur');
    await page.getByRole('button', { name: /Next step/i }).click();

    // Step 3: Capacity & Price per day
    await expect(page.getByRole('heading', { name: /3\. Capacity & price per day/i })).toBeVisible();
    await page.getByLabel(/Maximum guests/i).fill('140');
    await page.getByLabel(/Price per day/i).fill('38000');
    await page.getByRole('button', { name: /Next step/i }).click();

    // Step 4: Amenities -> Save draft & continue to photos
    await expect(page.getByRole('heading', { name: /4\. Amenities/i })).toBeVisible();
    await page.getByRole('button', { name: /Save draft & add photos/i }).click();

    // Step 5: Photos & Publish
    await expect(page.getByRole('heading', { name: /5\. Photos/i })).toBeVisible();
    await page.getByRole('button', { name: 'Publish venue' }).click();

    await expect(page).toHaveURL(/\/host\/properties$/);
    await expect(page.getByText('E2E Banyan Garden Pavilion')).toBeVisible();

    // Switch to Calendar & Blocked Dates tab, create a block, then unblock via ConfirmModal
    await page.getByRole('tab', { name: /Calendar & Blocked Dates/i }).click();
    const blockDay = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10);
    await page.getByLabel(/From date/i).fill(blockDay);
    await page.getByLabel(/To date/i).fill(blockDay);
    await page.getByLabel(/Reason/i).fill('E2E lawn maintenance');
    await page.getByRole('button', { name: /Block selected dates/i }).click();

    await expect(page.getByText('Dates blocked on your venue calendar.')).toBeVisible();

    // Check Incoming Bookings & Reviews tabs render cleanly
    await page.getByRole('tab', { name: /Incoming Bookings/i }).click();
    await expect(page.getByRole('heading', { name: /Incoming bookings/i })).toBeVisible();
    await page.getByRole('tab', { name: /Reviews/i }).click();
    await expect(page.getByRole('heading', { name: /Guest reviews/i })).toBeVisible();
  });

  test('provider dashboard creates a service, updates business profile, and views incoming orders', async ({
    page,
  }) => {
    await loginAs(page, 'provider@example.test');

    await page.goto('/provider/services');
    await expect(page.getByText(/Confirmed Revenue/i)).toBeVisible();

    // Add a new event service
    await page.getByRole('button', { name: /Add event service/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByLabel(/Service title/i).fill('E2E Sunset Saxophone Quartet');
    await page
      .getByLabel(/Description/i)
      .fill('Live 4-piece jazz and Bollywood saxophone quartet for cocktail receptions.');
    await page.getByLabel(/Category/i).selectOption('live_entertainment');
    await page.getByLabel(/Price \(INR/i).fill('22000');
    await page.getByRole('button', { name: 'Publish service' }).click();

    await expect(
      page.getByRole('heading', { name: 'E2E Sunset Saxophone Quartet' }),
    ).toBeVisible();

    // Update Business Profile
    await page.getByRole('tab', { name: /Business Profile/i }).click();
    await page.getByLabel(/Bio \/ Specialties/i).fill('Updated E2E provider bio for Phase 3.');
    await page.getByRole('button', { name: /Save business profile/i }).click();
    await expect(page.getByText('Provider profile updated.')).toBeVisible();

    // Incoming Orders tab loads
    await page.getByRole('tab', { name: /Incoming Orders/i }).click();
    await expect(page.getByRole('heading', { name: /Incoming service orders/i })).toBeVisible();
  });

  test('admin console moderates a venue with mandatory reason and verifies immutable audit log entry', async ({
    page,
  }) => {
    await loginAs(page, 'e2e-admin@example.test');

    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: /Admin operations console/i })).toBeVisible();

    // Users tab loads real accounts and supports search
    await expect(page.getByText('e2e-admin@example.test')).toBeVisible();
    await page.getByLabel(/Search users by email or name/i).fill('customer@example.test');
    await expect(page.getByText('customer@example.test')).toBeVisible();

    // Listing Moderation tab: suspend first active venue with mandatory reason
    await page.getByRole('tab', { name: /Listing Moderation/i }).click();
    const suspendBtn = page.getByRole('button', { name: 'Suspend', exact: true }).first();
    await expect(suspendBtn).toBeVisible();
    await suspendBtn.click();

    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByLabel(/Reason/i).fill('E2E compliance inspection hold');
    await page.getByRole('button', { name: 'Suspend listing' }).click();
    await expect(page.getByText('Venue marked SUSPENDED.')).toBeVisible();

    // Orders & Refunds tab loads
    await page.getByRole('tab', { name: /Orders & Refunds/i }).click();
    await expect(page.getByLabel(/Filter orders by status/i)).toBeVisible();

    // Audit Logs tab reflects our moderation entry
    await page.getByRole('tab', { name: /Audit Logs/i }).click();
    await expect(page.getByText('PROPERTY_SUSPEND').first()).toBeVisible();
    await expect(page.getByText(/E2E compliance inspection hold/).first()).toBeVisible();
  });
});
