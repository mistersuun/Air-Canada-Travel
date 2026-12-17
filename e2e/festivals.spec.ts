import { expect, test } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Festivals & events on the destination page at phone width: public/data/events/<CODE>.json, built from Wikidata (CC0)
 * and, for Paris, Que faire à Paris (ODbL). The file is answered from a fixture and the page clock is pinned, so the
 * monthly rebuild and the calendar cannot break the test.
 */
const PHONE = { width: 375, height: 812 };
const NOON = Date.parse('2027-01-12T15:00:00Z');

const FILE = {
  v: 1, code: 'LIS', generatedAt: '2026-12-16T05:20:00Z', datedUntil: '2027-06-17',
  sources: [{ id: 'wikidata' }, { id: 'paris' }],
  recurring: [
    { id: 'Q1', name: { en: 'Harbour Jazz Festival', fr: 'Festival de jazz du port' }, month: 7, category: 'jazz festival', url: 'https://jazz.example/' },
    { id: 'Q2', name: { en: 'Winter Lights', fr: null }, month: 1, category: 'festival', url: 'https://lights.example/' },
    { id: 'Q3', name: { en: 'Film Days', fr: 'Journées du cinéma' }, month: null, category: 'film festival', url: null },
  ],
  dated: [
    { id: 'paris:1', name: { en: null, fr: 'Salon du livre' }, start: '2027-01-11', end: '2027-01-14', venue: 'Grand Palais', category: 'salon', url: 'https://www.paris.fr/evenements/1' },
    { id: 'paris:2', name: { en: null, fr: 'Concert d’été' }, start: '2027-07-05', end: null, venue: null, category: 'concert', url: 'https://www.paris.fr/evenements/2' },
  ],
};

async function open(page: import('@playwright/test').Page): Promise<string[]> {
  await seedOnboarded(page);
  const problems = await watchErrors(page);
  await page.clock.install({ time: NOON });
  await page.route('**/data/events/LIS.json', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FILE) }));
  await page.goto('/to/LIS?tab=map');
  return problems;
}

test.describe('in English', () => {
  test.use({ viewport: PHONE });

  test('/to/LIS lists festivals with their month, marks the ones during the dates, and credits the sources', async ({ page }) => {
    const problems = await open(page);
    const card = page.locator('[data-festivals]');
    await expect(card.getByText('Festivals & events', { exact: true })).toBeVisible();
    const rows = card.locator('[data-festival]');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('January');
    await expect(rows.nth(0)).toContainText('Winter Lights');
    await expect(rows.nth(0).locator('[data-festival-samemonth]')).toHaveText('Same month as your dates');
    await expect(rows.nth(1)).toContainText('July');
    await expect(rows.nth(1).locator('[data-festival-samemonth]')).toHaveCount(0);
    await expect(rows.nth(2)).toContainText('Month not listed');
    await expect(rows.nth(1).locator('a')).toHaveAttribute('href', 'https://jazz.example/');
    // Dated events: only the ones on the shown dates.
    await expect(card.locator('[data-dated-event]')).toHaveCount(1);
    await expect(card.locator('[data-dated-event]')).toContainText('Salon du livre');
    await expect(card.locator('[data-dated-event]')).toContainText('Grand Palais');
    await expect(card.locator('[data-dated-event]')).not.toContainText('(in French)');
    await expect(card.locator('[data-dated-lang]')).toContainText('Titles are in French');
    const credit = card.locator('[data-festivals-credit]');
    await expect(credit).toContainText('Festivals from Wikidata (CC0)');
    await expect(credit).toContainText('Events: Ville de Paris, Que faire à Paris, Open Database License (ODbL). This extract is shared under the same licence.');
    await expect(credit.locator('a[href="https://www.wikidata.org/"]')).toBeVisible();
    // Links are at least 44 px tall.
    expect((await rows.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(problems).toEqual([]);
  });
});

test.describe('in French', () => {
  test.use({ viewport: PHONE, locale: 'fr-CA' });

  test('/to/LIS shows the French names, months and credits', async ({ page }) => {
    await open(page);
    const card = page.locator('[data-festivals]');
    await expect(card.getByText('Festivals et événements', { exact: true })).toBeVisible();
    const rows = card.locator('[data-festival]');
    await expect(rows.nth(0)).toContainText('janvier');
    await expect(rows.nth(0)).toContainText('Même mois que vos dates');
    await expect(rows.nth(1)).toContainText('Festival de jazz du port');
    await expect(rows.nth(2)).toContainText('Mois non précisé');
    await expect(card.locator('[data-festivals-credit]')).toContainText('Festivals tirés de');
  });
});
