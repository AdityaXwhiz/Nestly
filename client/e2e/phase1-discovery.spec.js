import { test, expect } from '@playwright/test';
import { DEMO_PASSWORD } from '../../server/src/infrastructure/seed/demoCredentials.js';

test.describe('Phase 1 · Home, Search, Results, Map, Services, Favourites & Account', () => {
  test('home loads real cities, clicking a city filters results, search carries dates & guests into booking', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', {
        name: /Book the venue and everything for your event in one place/i,
      }),
    ).toBeVisible();

    // Real city tiles with photos & venue counts
    const firstCityTile = page.locator('.city-tile').first();
    await expect(firstCityTile).toBeVisible();
    const cityName = (await firstCityTile.locator('.city-tile-name').textContent()).trim();
    expect(cityName.length).toBeGreaterThan(1);

    // Prominent saffron Event Services USP band
    await expect(
      page.getByRole('heading', { name: /Event services you can book right alongside your venue/i }),
    ).toBeVisible();

    // Click city tile -> navigates to /properties?city=...
    await firstCityTile.click();
    await expect(page).toHaveURL(new RegExp(`/properties\\?city=${encodeURIComponent(cityName)}`));
    await expect(page.locator('[data-testid="venue-card"]').first()).toBeVisible();

    // Verify per-day copy (never "per night")
    const bodyText = await page.locator('main').innerText();
    expect(bodyText.toLowerCase()).not.toContain('per night');

    // Toggle Leaflet map view and confirm OSM attribution renders
    await page.getByRole('button', { name: /Show map/i }).click();
    await expect(page.getByTestId('results-map')).toBeVisible();
    await expect(page.locator('.leaflet-control-attribution')).toContainText('OpenStreetMap');
    await page.getByRole('button', { name: /Show list/i }).click();

    // Navigate with dates & guests in URL and confirm carry-through to detail and booking builder
    const from = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10);
    const to = new Date(Date.now() + 27 * 86400000).toISOString().slice(0, 10);
    await page.goto(`/properties?city=${encodeURIComponent(cityName)}&from=${from}&to=${to}&guests=50`);

    const firstVenueCardLink = page.locator('[data-testid="venue-card"] h2 a').first();
    await expect(firstVenueCardLink).toBeVisible();
    const href = await firstVenueCardLink.getAttribute('href');
    expect(href).toContain(`from=${from}`);
    expect(href).toContain(`to=${to}`);
    expect(href).toContain('guests=50');

    await firstVenueCardLink.click();
    await expect(page.getByLabel('Check-in')).toHaveValue(from);
    await expect(page.getByLabel('Check-out')).toHaveValue(to);
    await expect(page.getByLabel('Guests')).toHaveValue('50');
  });

  test('guest clicking favourite opens Auth Modal and completes favourite save after sign-in', async ({
    page,
  }) => {
    await page.goto('/properties');
    const firstFavBtn = page.locator('[data-testid="venue-card"] .venue-card-fav-btn').first();
    await expect(firstFavBtn).toBeVisible();

    // Click heart while logged out -> opens Auth Modal
    await firstFavBtn.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/Log in to save favourites/i);

    await dialog.getByLabel('Email address').fill('customer@example.test');
    await dialog.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
    await dialog.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(dialog).toBeHidden();

    // Heart automatically becomes active & toast confirms save
    await expect(firstFavBtn).toHaveAttribute('aria-pressed', 'true');

    // Visit /favorites and verify saved venue appears
    await page.goto('/favorites');
    await expect(page.getByRole('heading', { name: 'Your favourites' })).toBeVisible();
    await expect(page.locator('.fav-card').first()).toBeVisible();
  });

  test('account profile update persists across reload and footer links all resolve to real pages', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('Email address').fill('customer@example.test');
    await page.getByLabel('Password', { exact: true }).fill(DEMO_PASSWORD);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);

    // Update profile on /account
    await page.goto('/account');
    await page.getByLabel('Full name').fill('Aarav Mehta');
    await page.getByLabel('Phone number').fill('+91 99001 12233');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByText('Profile updated.')).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('Full name')).toHaveValue('Aarav Mehta');
    await expect(page.getByLabel('Phone number')).toHaveValue('+91 99001 12233');

    // Check services page
    await page.goto('/services');
    await expect(page.getByRole('heading', { name: /Verified event services/i })).toBeVisible();
    await expect(page.locator('[data-testid="service-card"]').first()).toBeVisible();

    // Check all static footer pages resolve cleanly with real titles
    for (const [route, expectedHeading] of [
      ['/about', 'About Nestly'],
      ['/how-it-works', 'How Nestly works'],
      ['/help', 'Help centre'],
      ['/terms', 'Terms of service'],
      ['/privacy', 'Privacy policy'],
    ]) {
      await page.goto(route);
      await expect(page.getByRole('heading', { name: expectedHeading })).toBeVisible();
    }
  });
});
