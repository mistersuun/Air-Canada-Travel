import { expect, test } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Compare airlines: Air Canada and Air Transat for one route in two separate sections, each from its own data.
 * The clock is pinned inside the Air Transat season of public/data/transat.json (YUL→BCN, Tue and Sat).
 */
const NOW = Date.parse('2026-12-20T15:00:00Z');
test.use({ viewport: { width: 375, height: 812 } });
const real = (problems: string[]): string[] => problems.filter(p => !p.includes('Failed to load resource'));

test.beforeEach(async ({ page }) => {
  await seedOnboarded(page);
  await page.clock.install({ time: NOW });
  await page.addInitScript(() => { if (!localStorage.getItem('ac.prefs.v1')) localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL' })); });
});

test('from the "also flies here" chip: two stacked sections, weekly patterns, then one day, and My discount is untouched', async ({ page }) => {
  const problems = await watchErrors(page);
  await page.goto('/to/BCN');
  await expect(page.locator('[data-transat-also]')).toContainText('Air Transat also flies this route');
  await page.locator('[data-transat-compare]').click();
  await expect(page).toHaveURL(/\/compare-airlines\/BCN\?from=YUL/);
  await expect(page.locator('[data-compare-title]')).toHaveText('Compare airlines');
  const ac = page.locator('[data-side=AC]'), ts = page.locator('[data-side=TS]');
  await expect(ac.locator('h3')).toContainText('Air Canada');
  await expect(ts.locator('h3')).toContainText('Air Transat');
  await expect(ac.locator('[data-compare-row]').first()).toContainText(/AC\s?\d+/);
  await expect(ts.locator('[data-compare-row]').first()).toContainText('TS260');
  await expect(ts.locator('[data-compare-row]').first()).toContainText('Flight and times published');
  await expect(ts.locator('[data-compare-notice]')).toContainText('not affiliated with Air Transat');
  await expect(page.locator('[data-compare-mode]')).toContainText('Weekly patterns');
  // Stacked at 375 px, no sideways scroll.
  const [a, b] = [await ac.boundingBox(), await ts.boundingBox()];
  expect(b!.y).toBeGreaterThan(a!.y + a!.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // One day: 2027-01-09 is a Saturday, when Air Transat lists TS260.
  await page.fill('[data-compare-date]', '2027-01-09');
  await expect(page).toHaveURL(/date=2027-01-09/);
  await expect(page.locator('[data-compare-mode]')).toContainText('Flights on');
  await expect(ts.locator('[data-compare-row]')).toHaveCount(1);
  await expect(ts.locator('[data-compare-row]')).toContainText('TS260');
  // A Monday: Air Transat has nothing that day, said plainly.
  await page.fill('[data-compare-date]', '2027-01-11');
  await expect(ts.locator('[data-compare-none=TS]')).toContainText('No Air Transat nonstop that day in the published data');
  await page.locator('[data-compare-clear]').click();
  await expect(page.locator('[data-compare-mode]')).toContainText('Weekly patterns');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('ac.prefs.v1') ?? '{}').benefitAirlines ?? null)).toBeNull();
  expect(real(problems)).toEqual([]);
});

test('one side has nothing: Air Transat does not fly YUL→LHR', async ({ page }) => {
  await page.goto('/compare-airlines/LHR?from=YUL');
  await expect(page.locator('[data-side=AC] [data-compare-row]').first()).toBeVisible();
  await expect(page.locator('[data-compare-none=TS]')).toHaveText('No Air Transat nonstop on this route in the published data');
});

test('an Air Transat discount still sees Air Canada on its own side, and French reads as French', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', benefitAirlines: ['TS'], language: 'fr' })));
  await page.goto('/compare-airlines/BCN?from=YUL');
  await expect(page.locator('[data-compare-title]')).toHaveText('Comparer les compagnies');
  await expect(page.locator('[data-side=AC] [data-compare-row]').first()).toContainText(/AC\s?\d+/);
  await expect(page.locator('[data-side=TS] [data-compare-row]').first()).toContainText('TS260');
  await expect(page.locator('[data-compare-weekly]')).toContainText('hebdomadaires\u00a0:');
});
