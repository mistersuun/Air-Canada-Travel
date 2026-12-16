import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Things to do (wave 4) at phone width: public/data/things/<CODE>.json, built from Wikivoyage and OpenStreetMap,
 * shown on the destination page (Map tab, above Essentials, with a chip near the top) with every Wikivoyage article it uses credited (and
 * a link to its history), and on the Reach page of a served city and of a place only partner flights reach. The expected names come from
 * the file, so a quarterly rebuild does not break the test.
 */
interface Item { kind: string; name: string; nameFr?: string; text?: string; textFr?: string; lat?: number; url?: string }
interface Doc { items: Item[]; sources: { name: string; lang?: string; title?: string }[] }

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
    await expect(credit).toContainText('Descriptions shortened and lightly edited from Wikivoyage');
    const enSources = lis.sources.filter(x => x.name === 'Wikivoyage' && x.lang === 'en');
    await expect(credit.locator('[data-credit-wv]')).toHaveCount(enSources.length);
    await expect(credit.locator('[data-credit-wv]').first()).toHaveText(enSources[0].title!);
    await expect(credit.locator('[data-credit-wv]').first()).toHaveAttribute('href', /^https:\/\/en\.wikivoyage\.org\/wiki\//);
    await expect(credit.locator('[data-credit-history]').first()).toHaveAttribute('href', /^https:\/\/en\.wikivoyage\.org\/wiki\/.*\?action=history$/);

    // "Read more" exists only where the two-line description is really cut off.
    const clamped = await rows.locator('.it__t').evaluateAll(els => els.map(e => e.scrollHeight > e.clientHeight + 1));
    await expect(rows.locator('[data-thing-expand]')).toHaveCount(clamped.filter(Boolean).length);
    const withText = rows.locator('[data-thing-expand]').first();
    await expect(withText).toHaveAttribute('aria-expanded', 'false');
    const target = await withText.getAttribute('aria-controls');
    await expect(page.locator(`#${target}`)).toHaveCount(1);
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

  test('the Things to do chip at the top opens the Map tab and brings the card into view', async ({ page }) => {
    await seedOnboarded(page);
    await page.goto('/to/LIS');
    const chip = page.locator('[data-things-chip]');
    await expect(chip).toBeVisible();
    expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await chip.click();
    await expect(page).toHaveURL(/tab=map/);
    const sec = page.locator('[data-things-section]');
    await expect(sec).toBeVisible();
    await expect(sec.getByRole('heading', { name: 'Things to do in Lisbon' })).toBeInViewport();
  });

  test('Reach shows the Things to do card for a served city (Lisbon) and for a place only partner flights reach (Victoria, Seychelles)', async ({ page }) => {
    await seedOnboarded(page);
    const problems = await watchErrors(page);
    await page.goto('/reach/gn-2267057');                               // Lisbon: Air Canada flies there
    await expect(page.locator('[data-reach-things]').getByRole('heading', { name: 'Things to do in Lisbon' })).toBeVisible();
    await expect(page.locator('[data-reach-things] [data-thing]').first()).toBeVisible();
    await page.goto('/reach/gn-241131');                                // Victoria, Seychelles: Emirates and Discover via Dubai / Frankfurt
    const card = page.locator('[data-reach-things]');
    await expect(card.getByRole('heading', { name: 'Things to do in Victoria' })).toBeVisible();
    await expect(card.locator('[data-thing]').first()).toBeVisible();
    await expect(card.locator('[data-credit-osm]')).toBeVisible();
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
    await expect(sec.getByRole('heading', { name: 'À voir et à faire à Lisbonne' })).toBeVisible();
    const shown = lis.items.slice(0, 8);
    const first = shown.find(i => i.textFr)!;
    const frName = first.nameFr ?? first.name;
    await expect(sec.locator('.it__n', { hasText: frName }).first()).toBeVisible();
    const textFr = first.textFr!.slice(0, 30);
    await expect(sec.locator('.it__t', { hasText: textFr }).first()).toBeVisible();
    if (shown.some(i => i.text && !i.textFr)) await expect(sec.locator('.it__en').first()).toHaveText('(en anglais)');
    const credit = (await sec.locator('[data-things-credit]').innerText()).replace(NBSP, ' ');
    expect(credit).toContain('Descriptions abrégées et légèrement modifiées à partir de Wikivoyage');
    expect(credit).toContain('Source : articles Wikivoyage :');
    expect(credit).toContain('historique');
    await expect(sec.locator('[data-credit-wv][href*="fr.wikivoyage.org"]').first()).toBeVisible();
    expect(problems).toEqual([]);
  });
});
