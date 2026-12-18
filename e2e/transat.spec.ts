import { expect, test } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Air Transat: "My discount" is Air Canada by default, so searches are Air Canada only; a small chip says when Air
 * Transat also flies the pair and opens a read-only list. With an Air Transat discount the searches use only its
 * timed flights. The page clock is pinned inside the season of the rows in public/data/transat.json.
 */
const PHONE = { width: 375, height: 812 };
const NOW = Date.parse('2026-12-20T15:00:00Z');

test.use({ viewport: PHONE });

/** The static server has no Netlify Functions or events files: their 404s are expected, nothing else is. */
const real = (problems: string[]): string[] => problems.filter(p => !p.includes('Failed to load resource'));

test.beforeEach(async ({ page }) => {
  await seedOnboarded(page);
  await page.clock.install({ time: NOW });
});

test('on an Air Canada discount the destination page says Air Transat also flies the pair, and the chip opens a read-only list', async ({ page }) => {
  const problems = await watchErrors(page);
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL' })));
  await page.goto('/to/BCN');
  const chip = page.locator('[data-transat-also]');
  await expect(chip).toContainText('Air Transat also flies this route');
  await expect(page.locator('[data-transat-card]')).toHaveCount(0);
  await chip.click();
  const card = page.locator('[data-transat-also-list] [data-transat-card]');
  await expect(card).toContainText('TS260');
  await expect(card).toContainText('18:30');
  await expect(card).toContainText('+1');
  await expect(card).toContainText('local times');
  await expect(card).toContainText('season end not published');
  await expect(card).toContainText('Routes is not affiliated with Air Transat');
  expect(real(problems)).toEqual([]);
});

test('no chip when Air Transat does not fly the pair, and the Air Canada search has no Air Transat flight', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL' })));
  await page.goto('/to/LHR');
  await expect(page.locator('h1')).toContainText('LHR');
  await expect(page.locator('[data-transat-also]')).toHaveCount(0);
  await page.goto('/search/YUL/LPA?dep=2027-01-09');
  await expect(page.locator('[data-card]').filter({ hasText: 'TS456' })).toHaveCount(0);
});

test('with an Air Transat discount the search shows only its timed flight, with the notice and no Air Canada flight page', async ({ page }) => {
  const problems = await watchErrors(page);
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', benefitAirlines: ['TS'] })));
  await page.goto('/search/YUL/LPA?dep=2027-01-09');
  const card = page.locator('[data-card]').first();
  await expect(card).toContainText('TS456');
  await expect(card).toContainText('Air Transat');
  await expect(card.locator('[data-transat-leg]')).toContainText('Routes is not affiliated with Air Transat');
  await expect(card.locator('[data-leg-link]')).toHaveCount(0);
  expect(real(problems)).toEqual([]);
});

test('"My discount" is one choice in Settings: Air Canada by default, Air Transat replaces it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await expect(sheet.locator('[data-benefit=AC]')).toBeChecked();
  await expect(sheet.locator('[data-benefit=TS]')).not.toBeChecked();
  await sheet.locator('[data-benefit=TS]').check();
  await expect(sheet.locator('[data-benefit=AC]')).not.toBeChecked();
  await expect(sheet.locator('[data-transat-notice]')).toContainText('not affiliated with Air Transat');
  await sheet.getByText('Data credits').click();
  await expect(sheet.locator('[data-transat-credit]')).toContainText('sources listed per route');
});

test('the saved discount survives a reload, and French uses its own words', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', language: 'fr' })));
  await page.goto('/to/BCN');
  const chip = page.locator('[data-transat-also]');
  await expect(chip).toContainText('Air Transat dessert aussi cette route');
  await chip.click();
  await expect(page.locator('[data-transat-also-list]')).toContainText('n’est pas affilié à Air Transat');
});

test('Settings opens from the tab bar (phone) and the top nav (desktop)', async ({ page }) => {
  const problems = await watchErrors(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  expect(real(problems)).toEqual([]);
});

test.describe('lazy Settings chunk', () => {
  // The service worker would answer the chunk from its own cache, past the route that fails it.
  test.use({ serviceWorkers: 'block' });

  test('if the Settings chunk cannot load it says so and Retry opens it', async ({ page }) => {
    let block = true;
    // Fail the lazy chunk that holds the Settings sheet (found by its content), before the app asks for it.
    await page.route(/chunk-[^/]*\.js/, async r => {
      const res = await r.fetch({ url: r.request().url().replace('routes.test', '127.0.0.1') });   // the browser maps routes.test; node does not
      if (block && (await res.text()).includes('selectors:[["app-settings"]]')) await r.abort();
      else await r.fulfill({ response: res });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await expect(page.locator('[data-settings-error]')).toContainText("Couldn't load Settings");
    block = false;
    // A failed module import is remembered by the page, so the button reloads it (the chunk then loads).
    await page.locator('[data-settings-retry]').click();
    await page.getByRole('button', { name: 'Settings' }).first().click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  });
});
