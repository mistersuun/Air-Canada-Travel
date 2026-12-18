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
