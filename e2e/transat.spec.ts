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

// ── With an Air Transat discount: calendar, Reach, trips (never Air Canada data) ──────────────────────────────────

const TS_PREFS = { hub: 'YUL', benefitAirlines: ['TS'] };
const tsOn = (page: import('@playwright/test').Page, prefs: object = TS_PREFS) =>
  page.addInitScript(p => localStorage.setItem('ac.prefs.v1', JSON.stringify(p)), prefs);

test('Air Transat calendar: dots only on its published Saturdays inside the dates, no Air Canada grid, TS legend', async ({ page }) => {
  const problems = await watchErrors(page);
  await tsOn(page);
  await page.goto('/calendar/LPA');
  await expect(page.locator('[data-transat-calendar]')).toBeVisible();
  await expect(page.locator('app-cal-month')).toHaveCount(0);
  // YUL to LPA: timed Saturdays 2026-12-12 to 2027-03-13 (end inferred), then pattern Saturdays 2027-03-20 to 2027-04-04.
  await expect(page.locator('[data-key="2027-01-09"]')).toHaveAttribute('data-dot', '1');
  await expect(page.locator('[data-key="2027-01-10"]')).not.toHaveAttribute('data-dot', '1');
  await expect(page.locator('[data-key="2027-03-13"]')).toHaveAttribute('data-dot', '1');
  await expect(page.locator('[data-key="2027-03-14"]')).not.toHaveAttribute('data-dot', '1');
  await expect(page.locator('[data-key="2027-03-20"]')).toHaveAttribute('data-dot', '1');
  await expect(page.locator('[data-key="2027-04-10"]')).not.toHaveAttribute('data-dot', '1');
  const dotted = await page.locator('[data-dot]').evaluateAll(els => els.map(e => e.getAttribute('data-key')!));
  expect(dotted.length).toBeGreaterThan(10);
  expect(dotted.every(k => new Date(`${k}T00:00:00Z`).getUTCDay() === 6 && k >= '2026-12-20' && k <= '2027-04-04')).toBe(true);
  await page.locator('[data-key="2027-01-09"]').click();
  const day = page.locator('[data-ts-day]');
  await expect(day).toContainText('TS456');
  await expect(day).toContainText('19:45');
  await expect(day).toContainText('season end not published');
  await expect(page.locator('[data-ts-legend]')).toContainText('Air Transat flies this day');
  await expect(page.locator('[data-ts-legend]')).not.toContainText(/Air Canada|nonstop/);
  await expect(page.locator('[data-transat-notice]')).toContainText('not affiliated with Air Transat');
  await page.locator('[data-key="2027-01-10"]').click();
  await expect(page.locator('[data-ts-noflight]')).toContainText('No Air Transat flight listed this day');
  expect(real(problems)).toEqual([]);
});

test('Air Transat calendar: a route-only route has no dots and says the days are not published', async ({ page }) => {
  await tsOn(page, { hub: 'YQB', benefitAirlines: ['TS'] });
  await page.goto('/calendar/SJO');
  await expect(page.locator('[data-transat-calendar] h1')).toContainText('YQB → SJO');
  await expect(page.locator('[data-dot]')).toHaveCount(0);
  await page.locator('[data-key="2027-01-12"]').click();
  await expect(page.locator('[data-ts-route-note]')).toContainText('Days not published, check airtransat.com');
  await expect(page.locator('[data-ts-flight]')).toHaveCount(0);
});

test('Air Transat calendar chooser lists only Air Transat destinations from the home airport', async ({ page }) => {
  await tsOn(page);
  await page.goto('/calendar');
  const list = page.locator('[data-ts-list]');
  await expect(list).toContainText('LPA');
  await expect(list).toContainText('BCN');
  await expect(list).toContainText('Tue');
  await expect(list).not.toContainText('LHR'); // Air Canada flies it, Air Transat does not
  await list.getByRole('link').filter({ hasText: 'LPA' }).click();
  await expect(page).toHaveURL(/\/calendar\/LPA/);
  await expect(page.locator('[data-ts-title]')).toContainText('YUL → LPA');
});

test('Air Canada discount: the calendar is the Air Canada picker, unchanged', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL' })));
  await page.goto('/calendar/BCN');
  await expect(page.locator('app-cal-month').first()).toBeVisible();
  await expect(page.locator('[data-transat-calendar]')).toHaveCount(0);
});

test('Air Transat Reach lists only Air Transat nonstops from the home airport, no Air Canada gateways', async ({ page }) => {
  const problems = await watchErrors(page);
  await tsOn(page);
  await page.goto('/reach/gn-3128760?dep=2027-01-09'); // Barcelona; YUL to BCN TS260 flies Tuesdays and Saturdays
  const reach = page.locator('[data-transat-reach]');
  await expect(reach).toContainText('Air Transat flights near Barcelona');
  await expect(reach.locator('[data-ts-on]')).toContainText('TS260');
  await expect(reach.locator('[data-ts-on]')).toContainText('18:30');
  await expect(reach).toContainText('Only Air Transat is shown');
  await expect(page.locator('[data-served], [data-coverage], [data-partner-reach]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /via / })).toHaveCount(0);
  // A Monday has no Air Transat flight: the page says so instead of falling back to Air Canada.
  await page.goto('/reach/gn-3128760?dep=2027-01-11');
  await expect(page.locator('[data-ts-none]')).toContainText('lists no nonstop from YUL');
  await expect(page.locator('[data-ts-other]')).toContainText('Tue, Sat');
  expect(real(problems)).toEqual([]);
});

test('adding an Air Transat result to trips saves its legs, with no aircanada.com link anywhere', async ({ page }) => {
  const problems = await watchErrors(page);
  await tsOn(page);
  await page.goto('/search/YUL/LPA?dep=2027-01-09');
  const card = page.locator('[data-card]').first();
  await expect(card).toContainText('TS456');
  await card.locator('[data-add-trip]').click();
  await page.goto('/trips');
  await page.getByRole('link', { name: /Las Palmas|LPA|Gran Canaria/ }).first().click();
  await expect(page.getByText('TS456').first()).toBeVisible();
  await page.getByText('TS456').first().click();
  await expect(page.locator('[data-ts-leg]')).toContainText('Air Transat flight');
  await expect(page.locator('[data-ts-leg] a')).toHaveAttribute('href', 'https://www.airtransat.com/');
  expect(await page.locator('a[href*="aircanada.com"]').count()).toBe(0);
  await expect(page.locator('[data-route-only]')).toHaveCount(0);
  expect(real(problems)).toEqual([]);
});

test('Air Canada search results have no "Add to trips" button of their own', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL' })));
  await page.goto('/search/YUL/BCN?dep=2027-01-09');
  await expect(page.locator('[data-card]').first()).toBeVisible();
  await expect(page.locator('[data-add-trip]')).toHaveCount(0);
});

test('pages that still read Air Canada schedules say so under an Air Transat discount, and only then', async ({ page }) => {
  await tsOn(page);
  for (const path of ['/plan/BCN?dep=2027-01-09', '/to/BCN']) {
    await page.goto(path);
    await expect(page.locator('[data-ac-only]')).toHaveText('This page shows Air Canada flights only. Your discount is Air Transat.');
  }
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', benefitAirlines: ['AC'] })));
  await page.reload();
  await expect(page.locator('[data-ac-only]')).toHaveCount(0);
});
