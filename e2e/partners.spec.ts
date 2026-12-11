import { expect, test, type Page } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Partner flights (wave 3) at phone width: Air Canada to a gateway plus one
 * flight of another airline, from Home's search to the results page and the
 * Reach card. partners.json applies to dates from 2026-12-10 to 2027-03-10, so
 * these use a Tuesday inside that window (2027-01-12); they stop passing when
 * the file is not refreshed, as the page would stop showing partner flights.
 */

const PHONE = { width: 375, height: 812 };
const DEP = '2027-01-12';

async function openCard(page: Page): Promise<void> {
  await page.locator('[data-search-open]').click();
  await expect(page.locator('input[data-field="to"]')).toBeVisible();
}

/** Types a country or place in To and picks the airport with `code`. */
async function pickTo(page: Page, text: string, code: string): Promise<void> {
  const input = page.locator('input[data-field="to"]');
  await input.click();
  await input.fill(text);
  const option = page.locator(`[data-airport-list] [role=option][data-code="${code}"]`);
  await expect(option).toBeVisible();
  await option.click();
}

async function search(page: Page, to: { text: string; code: string }, dep: string): Promise<void> {
  await page.goto('/');
  await openCard(page);
  await pickTo(page, to.text, to.code);
  await page.locator('[data-dep]').fill(dep);
  await page.locator('[data-ret]').fill('');
  await page.locator('[data-search-go]').click();
}

async function expectPartnerCard(page: Page, carrier: string, flight: string): Promise<void> {
  const card = page.locator('[data-list="out"] [data-card]', { hasText: flight }).first();
  await expect(card).toBeVisible();
  await expect(card.locator('[data-facts]')).toHaveText('2 flights · 1 partner flight');
  const leg = card.locator('.leg', { has: page.locator('[data-partner]') });
  await expect(leg).toContainText(flight);
  await expect(leg).toContainText(carrier);
  await expect(leg.locator('.ui-tag', { hasText: 'Partner' })).toBeVisible();
  await expect(leg.locator('[data-source]')).toHaveText(
    new RegExp(`^Times listed by FlightStats, checked Dec 10, 2026 · check with ${carrier} before you go$`));
  const link = leg.locator('[data-source-link]');
  await expect(link).toHaveAttribute('href', /^https:\/\/www\.flightstats\.com\//);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);
  await expect(page.locator('[data-partner-note]')).toContainText("Partner flights are on another airline's staff-travel terms");
  await expect(page.locator('[data-sort] button', { hasText: 'Fewest partner flights' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test.describe('partner flights at 375px', () => {
  test.use({ viewport: PHONE });

  test('Home → Mauritius lists Air Canada to Paris plus Air Mauritius, with the source line and the partner sort', async ({ page }) => {
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    await search(page, { text: 'Mauritius', code: 'MRU' }, DEP);
    await expect(page).toHaveURL(/\/search\/YUL\/MRU\?/);
    await expect(page.locator('[data-search-title]')).toContainText('YUL → MRU');
    await expectPartnerCard(page, 'Air Mauritius', 'MK015');
    // The layover in Paris is the same day (AC870 lands 10:25, MK015 leaves 16:20).
    await expect(page.locator('[data-card*="AC870+MK015"] [data-stop]')).toContainText('Paris');
    // The partner sort puts fewest partner flights first and keeps the page on the phone.
    await page.locator('[data-sort] button', { hasText: 'Fewest partner flights' }).click();
    await expect(page).toHaveURL(/sort=partner/);
    expect(problems).toEqual([]);
  });

  test('Home → Seychelles opens the results when Air Canada reaches Dubai (the March 2027 flights, simulated in this window)', async ({ browser }) => {
    // Air Canada's YYZ-DXB AC56 starts 2027-03-27, after the partner times lapse; to show the Emirates leg the
    // published schedule gets the same flight from the start of the window. Everything else is the real data.
    const context = await browser.newContext({ viewport: PHONE, serviceWorkers: 'block', locale: 'en-US' });
    const page = await context.newPage();
    await page.route('**/data/schedules.json', async route => {
      // The test host name only resolves inside the browser: fetch the file from the local server.
      const res = await route.fetch({ url: route.request().url().replace('routes.test', '127.0.0.1') });
      const file = await res.json();
      file.routes['YYZ-DXB'] = [['2026-12-07', '2027-03-26', 'MTWRFSU', 'AC56', '22:45', '19:45', '789']];
      await route.fulfill({ response: res, json: file });
    });
    await seedOnboarded(page);
    await search(page, { text: 'Seychelles', code: 'SEZ' }, DEP);
    await expect(page).toHaveURL(/\/search\/YUL\/SEZ\?/);
    await expect(page.locator('[data-search-title]')).toContainText('YUL → SEZ');
    // YUL → YYZ → DXB → SEZ: two Air Canada flights and Emirates, an overnight in Dubai before the 02:40.
    const card = page.locator('[data-list="out"] [data-card]', { hasText: 'EK705' }).first();
    await expect(card).toBeVisible();
    await expect(card.locator('[data-facts]')).toHaveText('3 flights · 1 partner flight');
    await expect(card.locator('[data-codeshare]')).toHaveText('Also sold as AC7618');
    await expect(card.locator('[data-source]')).toHaveText('Times listed by FlightStats, checked Dec 10, 2026 · check with Emirates before you go');
    await expect(card.locator('[data-stop="overnight"]').last()).toContainText('Dubai');
    await expect(page.locator('[data-sort] button', { hasText: 'Fewest partner flights' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await context.close();
  });

  test('Home → Seychelles with the real schedules (no Air Canada flight to Dubai yet) keeps Reach, which offers the partner routing', async ({ page }) => {
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    await search(page, { text: 'Seychelles', code: 'SEZ' }, DEP);
    await expect(page).toHaveURL(/\/reach\/gn-\d+/);
    const card = page.locator('[data-partner-reach]');
    await expect(card).toContainText('Partner flights reach Victoria (SEZ) from Dubai (Emirates)');
    await expect(card).toContainText('Times listed by FlightStats, checked Dec 10, 2026');
    const go = card.locator('[data-partner-go]');
    expect((await go.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await go.click();
    await expect(page).toHaveURL(/\/search\/YUL\/SEZ\?.*dep=/);
    await expect(page.locator('[data-search-title]')).toContainText('YUL → SEZ');
    expect(problems).toEqual([]);
  });
});
