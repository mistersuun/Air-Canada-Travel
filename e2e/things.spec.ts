import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Things to do (wave 4) at phone width: public/data/things/<CODE>.json, built from Wikivoyage and OpenStreetMap,
 * shown on the destination page (Map tab, under Essentials) with its sources credited. The expected names come from
 * the file, so a quarterly rebuild does not break the test.
 */
interface Item { kind: string; name: string; nameFr?: string; text?: string; textFr?: string; lat?: number; url?: string }
interface Doc { items: Item[]; sources: { name: string; lang?: string }[] }

const PHONE = { width: 375, height: 812 };
const lis = JSON.parse(readFileSync('public/data/things/LIS.json', 'utf8')) as Doc;
const NBSP = /[  ]/g;

test.describe('in English', () => {
  test.use({ viewport: PHONE });

  test('/to/LIS lists things to do with their sources, and opens the full text on tap', async ({ page }) => {
    await seedOnboarded(page);
    const problems = await watchErrors(page);
    await page.goto('/to/LIS?tab=map');
    const sec = page.locator('[data-things-section]');
    await expect(sec.getByRole('heading', { name: 'Things to do in Lisbon' })).toBeVisible();
    const rows = sec.locator('[data-thing]');
    await expect(rows).toHaveCount(8);
    await expect(rows.first().locator('.it__n')).toHaveText(lis.items[0].name);
    await expect(sec.getByRole('list', { name: 'Things to do in Lisbon' })).toBeVisible();

    const credit = sec.locator('[data-things-credit]');
    await expect(credit).toContainText('Wikivoyage');
    await expect(credit).toContainText('CC BY-SA 4.0');
    await expect(credit.locator('[data-credit-wv]')).toHaveAttribute('href', /^https:\/\/en\.wikivoyage\.org\/wiki\//);

    const withText = rows.locator('.it__b').first();
    await expect(withText).toHaveAttribute('aria-expanded', 'false');
    await withText.click();
    await expect(withText).toHaveAttribute('aria-expanded', 'true');

    const maps = sec.locator('[data-thing-map]').first();
    await expect(maps).toHaveAttribute('href', /^https:\/\/www\.openstreetmap\.org\/\?mlat=/);
    await expect(maps).toHaveAttribute('rel', /noopener/);

    // See / Do chips and Show more.
    await sec.locator('[data-things-kinds] button', { hasText: 'Do' }).click();
    const doNames = lis.items.filter(i => i.kind === 'do').slice(0, 8).map(i => i.name);
    await expect(rows.first().locator('.it__n')).toHaveText(doNames[0]);
    await sec.locator('[data-things-kinds] button', { hasText: 'All' }).click();
    await sec.locator('[data-things-more]').click();
    await expect(rows).toHaveCount(Math.min(16, lis.items.length));
    expect(problems).toEqual([]);
  });

  test('a place with no list says so', async ({ page }) => {
    await seedOnboarded(page);
    await page.route('**/data/things/LHR.json', r => r.fulfill({ status: 404, body: '' }));
    await page.goto('/to/LHR?tab=map');
    await expect(page.locator('[data-things-empty]')).toBeVisible();
  });
});

test.describe('in French', () => {
  test.use({ viewport: PHONE, locale: 'fr-CA' });

  test('/to/LIS shows the French names and text where Wikivoyage has them, with the credit', async ({ page }) => {
    await seedOnboarded(page);
    const problems = await watchErrors(page);
    await page.goto('/to/LIS?tab=map');
    const sec = page.locator('[data-things-section]');
    await expect(sec.getByRole('heading', { name: 'À voir et à faire à Lisbon' })).toBeVisible();
    const shown = lis.items.slice(0, 8);
    const first = shown.find(i => i.textFr)!;
    const frName = first.nameFr ?? first.name;
    await expect(sec.locator('.it__n', { hasText: frName }).first()).toBeVisible();
    const textFr = first.textFr!.slice(0, 30);
    await expect(sec.locator('.it__t', { hasText: textFr }).first()).toBeVisible();
    if (shown.some(i => i.text && !i.textFr)) await expect(sec.locator('.it__en').first()).toHaveText('(en anglais)');
    const credit = (await sec.locator('[data-things-credit]').innerText()).replace(NBSP, ' ');
    expect(credit).toContain('Source : Wikivoyage');
    await expect(sec.locator('[data-credit-wv]')).toHaveAttribute('href', /^https:\/\/fr\.wikivoyage\.org\/wiki\//);
    expect(problems).toEqual([]);
  });
});
