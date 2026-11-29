import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_PASSWORD, DEMO_PRIMARY_ACCOUNTS } from '../../server/src/infrastructure/seed/demoCredentials.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AXE_SOURCE = fs.readFileSync(
  path.resolve(__dirname, '../node_modules/axe-core/axe.min.js'),
  'utf8',
);

const CUSTOMER = DEMO_PRIMARY_ACCOUNTS.find((a) => a.role === 'CUSTOMER');
const HOST = DEMO_PRIMARY_ACCOUNTS.find((a) => a.role === 'HOST');

async function signIn(page, email, password) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15_000 });
}

test.describe('In-App Messaging (Live SSE), Experience the Venue & Pre-Selected Recommendations', () => {
  test('customer explores venue spaces, timeline, house rules, and applies pre-selected setup straight into booking builder', async ({
    page,
  }) => {
    await signIn(page, CUSTOMER.email, DEMO_PASSWORD);

    // Open a venue owned by our primary demo host so both venue experience and messaging work seamlessly
    const propsRes = await page.request.get('/api/v1/properties?sort=rating_desc&limit=20');
    const propsJson = await propsRes.json();
    const venue = (propsJson.properties || [])[0];
    expect(venue?.id).toBeTruthy();

    await page.goto(`/properties/${venue.id}`, { waitUntil: 'domcontentloaded' });

    // 1. Interactive "Experience the venue" space walkthrough
    await expect(page.getByRole('heading', { name: 'Walk through the spaces' })).toBeVisible();
    const spaceTabs = page.locator('[aria-label="Venue spaces"] [role="tab"]');
    const tabCount = await spaceTabs.count();
    expect(tabCount).toBeGreaterThanOrEqual(3);
    await spaceTabs.nth(1).click();
    await expect(spaceTabs.nth(1)).toHaveAttribute('aria-selected', 'true');

    // 2. Sample day-of-event flow & practical Know Before You Book + landmarks
    await expect(page.getByRole('heading', { name: 'How a typical event flows here' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Know before you book' })).toBeVisible();
    await expect(page.getByText('Music & Sound Curfew')).toBeVisible();
    await expect(page.getByText('On-Site Parking')).toBeVisible();

    // 3. Venue-curated Pre-Selected Setup with server estimate -> 1-click Apply setup & book
    const preselectedBox = page.getByTestId('venue-preselected-setup');
    await expect(preselectedBox).toBeVisible();
    await expect(page.getByTestId('preselected-server-total')).toBeVisible();

    const checkedBoxes = preselectedBox.locator('input[type="checkbox"]:checked');
    const preselectedCount = await checkedBoxes.count();
    expect(preselectedCount).toBeGreaterThanOrEqual(2);

    await preselectedBox.getByRole('button', { name: /Apply setup & book/i }).click();
    await page.waitForURL(new RegExp(`/book/${venue.id}`), { timeout: 15_000 });
    await expect(page.getByRole('heading', { level: 1 })).toContainText(venue.title);
  });

  test('customer and host exchange real-time messages delivered instantaneously over SSE without page reload + zero axe violations on /messages', async ({
    browser,
    baseURL,
  }) => {
    const customerCtx = await browser.newContext({ baseURL });
    const hostCtx = await browser.newContext({ baseURL });
    const customerPage = await customerCtx.newPage();
    const hostPage = await hostCtx.newPage();

    try {
      await signIn(customerPage, CUSTOMER.email, DEMO_PASSWORD);
      await signIn(hostPage, HOST.email, DEMO_PASSWORD);

      // Find a venue owned by HOST so customer messages HOST directly
      await hostPage.goto('/host/properties', { waitUntil: 'domcontentloaded' });
      const hostEditLink = hostPage
        .locator('a[href^="/host/properties/"]:not([href$="/new"])')
        .first();
      await expect(hostEditLink).toBeVisible({ timeout: 15_000 });
      const hostEditHref = await hostEditLink.getAttribute('href');
      const venuePath = hostEditHref.replace(/^\/host/, '');
      expect(venuePath).toMatch(/^\/properties\/[0-9a-f-]+$/i);

      // Customer visits that venue and clicks "Message host"
      await customerPage.goto(venuePath, { waitUntil: 'domcontentloaded' });
      await customerPage.getByRole('button', { name: 'Message host' }).first().click();

      const uniqueQuestion = `SSE E2E question ${Date.now()}: can florists enter at 11 AM?`;
      await customerPage.getByLabel('Your message').fill(uniqueQuestion);
      await customerPage.getByRole('button', { name: 'Send message' }).click();

      // Customer lands in /messages with SSE connected
      await customerPage.waitForURL(/\/messages\?c=/, { timeout: 15_000 });
      await expect(customerPage.getByTestId('sse-status-pill')).toContainText(
        /Live updates connected/i,
        { timeout: 10_000 },
      );
      await expect(customerPage.getByTestId('messages-stream')).toContainText(uniqueQuestion);

      // Host opens /messages, selects the conversation with Aarav, and sends a live reply
      await hostPage.goto('/messages', { waitUntil: 'domcontentloaded' });
      await expect(hostPage.getByTestId('sse-status-pill')).toContainText(
        /Live updates connected/i,
        { timeout: 10_000 },
      );

      const targetConvRow = hostPage
        .getByTestId('conversation-row')
        .filter({ hasText: uniqueQuestion.slice(0, 28) })
        .first();
      await expect(targetConvRow).toBeVisible({ timeout: 10_000 });
      await targetConvRow.click();

      const liveReply = `Instant SSE reply ${Date.now()}: yes, gate opens at 11 AM sharp!`;
      await hostPage.getByLabel('Write a reply').fill(liveReply);
      await hostPage.getByRole('button', { name: 'Send' }).click();
      await expect(hostPage.getByTestId('messages-stream')).toContainText(liveReply);

      // WITHOUT RELOADING customerPage, the live reply arrives instantaneously via SSE!
      await expect(customerPage.getByTestId('messages-stream')).toContainText(liveReply, {
        timeout: 8_000,
      });

      // Verify zero WCAG 2.0 A/AA violations on /messages in live browser
      await customerPage.addScriptTag({ content: AXE_SOURCE });
      const axeViolations = await customerPage.evaluate(async () => {
        const res = await window.axe.run(
          { include: [['html']] },
          { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } },
        );
        return res.violations.map((v) => `${v.id}: ${v.help}`);
      });
      expect(axeViolations).toEqual([]);
    } finally {
      await customerCtx.close();
      await hostCtx.close();
    }
  });
});
