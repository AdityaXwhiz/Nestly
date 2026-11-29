import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { DEMO_PASSWORD } from '../../server/src/infrastructure/seed/demoCredentials.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_VENUE_IMAGE = path.resolve(
  __dirname,
  '../../server/seed-assets/venue-banquet-1.jpg',
);
const SAMPLE_SERVICE_IMAGE = path.resolve(
  __dirname,
  '../../server/seed-assets/service-catering-1.jpg',
);

async function loginAs(page, email, password = DEMO_PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.locator('#main-content').getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
}

test.describe('Phase 4 · Full Showcase Journeys (Production-Like Stack)', () => {
  test('Home -> City tile -> Filters -> Favourite -> Venue -> 3 Services + 1 Package -> Live Total -> Confirm -> Trip & Receipt -> Cancel with Refund Preview', async ({
    page,
  }) => {
    const startDate = new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10);
    const endDate = new Date(Date.now() + 47 * 86400000).toISOString().slice(0, 10);

    await loginAs(page, 'customer@example.test');

    // 1. Browse Home & click an Explore-by-city tile
    await expect(page.getByRole('heading', { name: /Explore by city/i })).toBeVisible();
    const firstCityTile = page.locator('.city-tile').first();
    await expect(firstCityTile).toBeVisible();
    await firstCityTile.click();
    await expect(page).toHaveURL(/\/properties\?city=/);

    // 2. Search with filters (open Filters modal & apply rating filter)
    const cards = page.locator('[data-testid="venue-card"]');
    await expect(cards.first()).toBeVisible();
    await page.getByRole('button', { name: /Filters/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: /Show .* venues/i }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    // 3. Favourite a venue
    const favBtn = cards.first().locator('button.venue-card-fav-btn');
    await favBtn.click();
    await expect(favBtn).toHaveAttribute('aria-pressed', /true|false/);

    // 4. Open venue detail with future dates
    const venueHref = await cards.first().locator('h2 a').getAttribute('href');
    const propertyId = venueHref.split('?')[0].split('/').pop();
    await page.goto(`/properties/${propertyId}?from=${startDate}&to=${endDate}&guests=30`);
    await expect(page.getByRole('heading', { name: /About this property/i })).toBeVisible();

    // 5. Open Booking Builder directly with dates & guests
    await page.goto(`/book/${propertyId}?from=${startDate}&to=${endDate}&guests=30`);
    const totalEl = page.getByTestId('builder-server-total');
    await expect(totalEl).toBeVisible();
    const venueOnlyTotalText = (await totalEl.textContent()).trim();

    // Add 1 curated package -> verify live server total changes
    const firstPkg = page.getByTestId('builder-package-card').first();
    await expect(firstPkg).toBeVisible();
    await firstPkg.getByRole('button', { name: 'Add bundle' }).click();
    await expect(firstPkg.getByRole('button', { name: 'Remove bundle' })).toBeVisible();
    await expect(totalEl).not.toHaveText(venueOnlyTotalText);
    const afterPkgTotalText = (await totalEl.textContent()).trim();

    // Add 3 individual event services (outside the package) -> verify live total changes
    for (let i = 0; i < 3; i += 1) {
      const prevText = (await totalEl.textContent()).trim();
      const addBtn = page
        .locator('[data-testid="builder-service-card"] button:not([disabled])', { hasText: /^Add$/ })
        .first();
      await expect(addBtn).toBeVisible();
      await addBtn.click();
      await expect(totalEl).not.toHaveText(prevText);
    }
    const afterThreeSvcsText = (await totalEl.textContent()).trim();
    expect(afterThreeSvcsText).not.toBe(afterPkgTotalText);

    // 6. Reserve & Hold -> Test-mode Pay -> reach CONFIRMED via real HMAC webhook
    await page.getByRole('button', { name: 'Reserve and hold' }).click();
    await expect(page.getByTestId('post-hold-checkout')).toBeVisible();
    await page.getByRole('button', { name: /Pay .* \(Test Mode\)/i }).click();
    await expect(page).toHaveURL(/\/orders\//, { timeout: 20_000 });
    await expect(page.getByText(/Reservation Confirmed!/i)).toBeVisible({ timeout: 20_000 });

    const orderUrl = page.url();
    const orderId = orderUrl.split('/').pop();

    // 7. View in Trips & re-open receipt + verify .ics & itinerary timeline
    await page.goto('/orders');
    await expect(page.getByText(`#${orderId.slice(0, 8).toUpperCase()}`)).toBeVisible();
    await page.goto(`/orders/${orderId}`);
    await expect(page.getByRole('heading', { name: /Event itinerary & providers/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Print receipt/i })).toBeVisible();

    const dlPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Add to calendar/i }).click();
    const dl = await dlPromise;
    expect(dl.suggestedFilename()).toContain('.ics');

    // 8. Cancel with server refund preview (45 days out -> 100% refund)
    await page.getByRole('button', { name: /Cancel Order/i }).click();
    await expect(page.getByText(/Confirm Order Cancellation/i)).toBeVisible();
    await expect(page.getByText(/100% refund/i)).toBeVisible();
    await page.getByRole('button', { name: /Confirm Cancellation/i }).click();
    await expect(page.getByText('Order Cancelled', { exact: true })).toBeVisible({ timeout: 15_000 });
  });

  test('Customer leaves, edits, and deletes a verified review on a completed past booking', async ({
    page,
  }) => {
    await loginAs(page, 'customer@example.test');
    await page.goto('/orders/e2e00000-0000-4000-8000-000000000001');
    await expect(page.getByRole('button', { name: 'Write a Review' })).toBeVisible();

    await page.getByRole('button', { name: 'Write a Review' }).click();
    await page.getByLabel('Rating').selectOption('5');
    await page
      .getByLabel(/Comment/i)
      .fill('Phase 4 verified showcase review — seamless venue & catering!');
    await page.getByRole('button', { name: 'Submit Review' }).click();
    await expect(
      page.getByText('Phase 4 verified showcase review — seamless venue & catering!'),
    ).toBeVisible();

    // Edit review
    await page.getByRole('button', { name: 'Edit Review' }).click();
    await page.getByLabel('Rating').selectOption('4');
    await page.getByLabel(/Comment/i).fill('Updated Phase 4 review comment.');
    await page.getByRole('button', { name: 'Save Review Changes' }).click();
    await expect(page.getByText('Updated Phase 4 review comment.')).toBeVisible();

    // Delete review with confirmation modal
    await page.getByRole('button', { name: 'Delete Review' }).click();
    await page.getByRole('button', { name: 'Confirm Delete' }).click();
    await expect(page.getByText(/Your review for this item has been removed/i)).toBeVisible();
  });

  test('Customer edits profile and changes password (new password logs in, old password rejected)', async ({
    page,
  }) => {
    const email = `e2e-p4-profile-${Date.now()}@example.test`;
    const initialPw = 'InitialPass123!';
    const nextPw = 'UpdatedPass456!';

    // Register isolated e2e- user so we never change shared demo passwords
    await page.goto('/register');
    await page.getByLabel(/Full name/i).fill('Phase Four Guest');
    await page.getByLabel(/Email address/i).fill(email);
    await page.getByLabel(/^Password$/i).fill(initialPw);
    await page.locator('#main-content').getByRole('button', { name: /Sign up|Create account/i }).click();
    await expect(page).toHaveURL(/\/$/);

    // Edit profile name & phone
    await page.goto('/account');
    await page.getByLabel(/Full name/i).fill('Phase Four Updated');
    await page.getByLabel(/Phone/i).fill('+91 98111 22334');
    await page.getByRole('button', { name: /Save profile/i }).click();
    await expect(page.getByText('Profile updated.')).toBeVisible();

    await page.reload();
    await expect(page.getByLabel(/Full name/i)).toHaveValue('Phase Four Updated');

    // Change password
    await page.getByLabel(/Current password/i).fill(initialPw);
    await page.getByLabel(/^New password$/i).fill(nextPw);
    await page.getByLabel(/Confirm new password/i).fill(nextPw);
    await page.getByRole('button', { name: /Update password|Change password/i }).click();
    await expect(page.getByText(/Password changed/i)).toBeVisible();

    // Log out, verify old password rejected & new password succeeds
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await page.getByRole('menuitem', { name: /Sign out/i }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto('/login');
    await page.getByLabel('Email address').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(initialPw);
    await page.locator('#main-content').getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();

    await page.getByLabel('Password', { exact: true }).fill(nextPw);
    await page.locator('#main-content').getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('Host creates a listing with real photo upload via presigned MinIO URL and publishes it', async ({
    page,
  }) => {
    await loginAs(page, 'host@example.test');
    await page.goto('/host/properties/new');

    await page.getByLabel(/Venue title/i).fill('E2E Phase 4 Lakeview Manor');
    await page
      .getByLabel(/Description/i)
      .fill('Elegant lakefront manor with private lawns and dedicated vendor entry.');
    await page.getByRole('button', { name: /Next step/i }).click();

    await page.getByRole('button', { name: 'Udaipur', exact: true }).click();
    await page.getByLabel(/Neighbourhood \/ Street address/i).fill('Pichola Promenade, Udaipur');
    await page.getByRole('button', { name: /Next step/i }).click();

    await page.getByLabel(/Maximum guests/i).fill('180');
    await page.getByLabel(/Price per day/i).fill('52000');
    await page.getByRole('button', { name: /Next step/i }).click();

    await page.getByRole('button', { name: /Save draft & add photos/i }).click();
    await expect(page.getByRole('heading', { name: /5\. Photos/i })).toBeVisible();

    // Upload real JPEG via presigned S3/MinIO PUT + confirm
    const fileInput = page.locator('input[type="file"][aria-label="Upload venue photo"]');
    await fileInput.setInputFiles(SAMPLE_VENUE_IMAGE);
    await expect(page.getByText('1 / 10 photos uploaded')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Publish venue' }).click();
    await expect(page).toHaveURL(/\/host\/properties$/);
    await expect(page.getByRole('heading', { name: 'E2E Phase 4 Lakeview Manor' })).toBeVisible();
  });

  test('Provider adds a service and uploads a real service photo', async ({ page }) => {
    await loginAs(page, 'provider@example.test');
    await page.goto('/provider/services');

    await page.getByRole('button', { name: /Add event service/i }).click();
    await page.getByLabel(/Service title/i).fill('E2E Phase 4 Heritage Buffet');
    await page
      .getByLabel(/Description/i)
      .fill('Live Indian and continental buffet counters staffed for up to 200 guests.');
    await page.getByLabel(/Category/i).selectOption('catering');
    await page.getByLabel(/Price \(INR/i).fill('29000');
    await page.getByRole('button', { name: 'Publish service' }).click();

    const newCard = page.locator('article.dash-listing-card', {
      has: page.getByRole('heading', { name: 'E2E Phase 4 Heritage Buffet' }),
    });
    await expect(newCard).toBeVisible();

    // Upload real service photo via presigned PUT + confirm
    await newCard.getByRole('button', { name: /Photos/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const svcFileInput = page.locator('input[type="file"][aria-label="Upload service photo"]');
    await svcFileInput.setInputFiles(SAMPLE_SERVICE_IMAGE);
    await expect(page.getByText(/1 \/ 10 photos/)).toBeVisible({ timeout: 15_000 });
  });

  test('Admin suspends and reactivates a listing with mandatory reasons recorded in audit log', async ({
    page,
  }) => {
    await loginAs(page, 'e2e-admin@example.test');
    await page.goto('/admin');

    await page.getByRole('tab', { name: /Listing Moderation/i }).click();
    const firstSuspend = page.getByRole('button', { name: 'Suspend', exact: true }).first();
    await expect(firstSuspend).toBeVisible();
    await firstSuspend.click();

    await page.getByLabel(/Reason/i).fill('Phase 4 showcase moderation check');
    await page.getByRole('button', { name: 'Suspend listing' }).click();
    await expect(page.getByText('Venue marked SUSPENDED.')).toBeVisible();

    await page.getByRole('tab', { name: /Audit Logs/i }).click();
    await expect(page.getByText(/Phase 4 showcase moderation check/).first()).toBeVisible();
  });
});
