import { expect, test } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Air Transat (optional second carrier): off by default, so a destination page is unchanged; on (Settings) it
 * lists the hand-curated rows with the Air Transat label, "times not published" and the non-affiliation notice.
 * The page clock is pinned inside the season of the rows in public/data/transat.json.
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

test('with Air Transat off the destination page has no Air Transat content and loads no transat.json', async ({ page }) => {
  const problems = await watchErrors(page);
  const fetched: string[] = [];
  page.on('request', r => { if (r.url().includes('transat.json')) fetched.push(r.url()); });
  await page.goto('/to/CUN');
  await expect(page.locator('h1')).toContainText('CUN');
  await expect(page.locator('[data-transat-card]')).toHaveCount(0);
  expect(fetched).toEqual([]);
  expect(real(problems)).toEqual([]);
});

test('turning Air Transat on in Settings shows its routes on the destination page', async ({ page }) => {
  const problems = await watchErrors(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByRole('switch', { name: /Also show Air Transat flights/ }).check();
  await expect(sheet.getByRole('switch', { name: /Also show Air Transat flights/ })).toBeChecked();
  await page.goto('/to/CUN');
  const card = page.locator('[data-transat-card]');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-transat-badge]')).toHaveText('Air Transat');
  await expect(card).toContainText('YQG → CUN');
  await expect(card).toContainText('Times not published');
  await expect(card).toContainText('Routes is not affiliated with Air Transat');
  expect(real(problems)).toEqual([]);
});

test('the saved choice survives a reload, and French uses its own words', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', showTransat: true, language: 'fr' })));
  await page.goto('/to/CUN');
  const card = page.locator('[data-transat-card]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Heures non publiées');
  await expect(card).toContainText('n’est pas affilié à Air Transat');
});

test('a route row says it flies this season with the days not published, and Data credits names Air Transat', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', showTransat: true })));
  await page.goto('/to/FLL');
  const card = page.locator('[data-transat-card]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('YUL → FLL');
  await expect(card).toContainText('Flies this season · days not published');
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.getByText('Data credits').click();
  await expect(sheet.locator('[data-transat-credit]')).toContainText('sources listed per route');
});

test('a timed Air Transat row shows in /search with the toggle on: flight, local times, +1, an inferred end, and the chip on the Air Canada results', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', showTransat: true })));
  const problems = await watchErrors(page);
  await page.goto('/search/YUL/LPA?dep=2027-01-09');
  const card = page.locator('[data-transat-card]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('TS456');
  await expect(card).toContainText('19:45');
  await expect(card).toContainText('+1');
  await expect(card).toContainText('local times');
  await expect(card).toContainText('season end not published');
  const chip = page.locator('[data-transat-also]');
  await expect(chip).toContainText('Air Transat also flies this route');
  await chip.click();
  await expect(card).toBeFocused();
  // Air Canada results never mix in an Air Transat flight.
  await expect(page.locator('[data-card]').filter({ hasText: 'TS456' })).toHaveCount(0);
  expect(real(problems)).toEqual([]);
});

test('"Use my discount setting" puts the toggle back to following my discount', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', showTransat: false, benefitAirlines: ['TS'] })));
  await page.goto('/to/CUN');
  await expect(page.locator('[data-transat-card]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Settings' });
  await sheet.locator('[data-transat-follow]').click();
  await expect(sheet.getByRole('switch', { name: /Also show Air Transat flights/ })).toBeChecked();
  await expect(sheet.locator('[data-transat-follow]')).toHaveCount(0);
  await sheet.locator('[data-benefit=AC]').check();
  await expect(sheet.getByRole('switch', { name: /Also show Air Transat flights/ })).not.toBeChecked();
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

test('if the Settings chunk cannot load it says so and Retry opens it', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('app-tab-bar, app-top-nav').first()).toBeVisible();
  let block = true;
  await page.route(/chunk-[^/]*\.js/, r => (block ? r.abort() : r.continue()));
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await expect(page.locator('[data-settings-error]')).toContainText("Couldn't load Settings");
  block = false;
  await page.locator('[data-settings-retry]').click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
});
