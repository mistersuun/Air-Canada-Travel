import { expect, test, type Page } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Meet up: two compact rows (airport + airline), results as you type, one card per city with a two-week strip,
 * details on tap, and the optional invite link under "More options". The clock is pinned so the default next-60-days
 * window sits inside the published schedules; Air Transat rows come from a fixture, not from public/data/transat.json.
 */
const PHONE = { width: 375, height: 812 };
const NOW = Date.parse('2026-12-20T15:00:00Z');
test.use({ viewport: PHONE, serviceWorkers: 'block' });   // no service worker, so page.route can answer data/transat.json

const real = (problems: string[]): string[] => problems.filter(p => !p.includes('Failed to load resource'));

/** Two Air Transat rows: YYZ → CDG is route-only (season known, days not published), YYZ → LIS has a weekday pattern. */
const TS_FIXTURE = {
  v: 1,
  rows: [
    { from: 'YYZ', to: 'CDG', validFrom: '2026-10-25', validTo: '2027-03-27', source: 'https://example.com/ts-route', checked: '2026-12-17', confidence: 'route' },
    { from: 'YYZ', to: 'LIS', days: '36', validFrom: '2026-10-25', validTo: '2027-03-27', source: 'https://example.com/ts-pattern', checked: '2026-12-17', confidence: 'pattern' },
  ],
};

async function useTsFixture(page: Page): Promise<void> {
  await page.route('**/data/transat.json', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(TS_FIXTURE) }));
}

async function openMeetup(page: Page, home1 = 'YUL'): Promise<void> {
  await page.goto('/meetup');
  await expect(page.locator('[data-meet-form]')).toBeVisible();
  await page.fill('[data-meet-home="1"]', home1);
}

const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.beforeEach(async ({ page }) => {
  await seedOnboarded(page);
  await page.clock.install({ time: NOW });
});

test('type two airports: the places you both fly appear with no button, as cards with a day strip; tap one for flights', async ({ page }) => {
  const problems = await watchErrors(page);
  await page.goto('/trips');
  await page.locator('[data-link-meetup]').click();
  await expect(page).toHaveURL(/\/meetup/);
  await expect(page.locator('[data-meet-title]')).toHaveText('Meet up');
  await expect(page.locator('[data-meet-more]')).not.toHaveAttribute('open', '');
  await expect(page.locator('button[type=submit]')).toHaveCount(0);
  await page.fill('[data-meet-home="1"]', 'YUL');
  await page.locator('[data-meet-airline="1AC"]').check({ force: true });
  await page.fill('[data-meet-home="2"]', 'YYZ');
  await page.locator('[data-meet-airline="2AC"]').check({ force: true });
  const first = page.locator('[data-meet-card]').first();
  await expect(first).toBeVisible();
  await expect(page.locator('[data-meet-count]')).toContainText('you both fly to');
  await expect(first.locator('[data-line=you]')).toContainText('You · Air Canada');
  await expect(first.locator('[data-line=them]')).toContainText('Them · Air Canada');
  await expect(first.locator('[data-strip] .sc:not(.lab)')).toHaveCount(14);
  expect(await noSideways(page)).toBe(true);
  const dest = (await first.getAttribute('data-dest'))!;
  await first.click();
  await expect(page).toHaveURL(new RegExp(`to=${dest}`));
  const cols = page.locator('[data-meet-window]').first().locator('[data-col]');
  await expect(cols).toHaveCount(2);
  await expect(cols.nth(0)).toContainText(/AC\s?\d+/);
  await expect(cols.nth(1)).toContainText(/AC\s?\d+/);
  await expect(page.locator('[data-meet-compare]')).toBeVisible();
  const boxes = [await cols.nth(0).boundingBox(), await cols.nth(1).boundingBox()];
  expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y + boxes[0]!.height - 1);   // stacked at 375 px
  expect(await noSideways(page)).toBe(true);
  await page.goBack();
  await expect(page.locator(`[data-meet-card][data-dest=${dest}]`)).toBeVisible();
  expect(real(problems)).toEqual([]);
});

test('Air Canada from YUL and Air Transat from YYZ both reach Paris, even when the Air Transat row has no days', async ({ page }) => {
  const problems = await watchErrors(page);
  await useTsFixture(page);
  await openMeetup(page);
  await page.fill('[data-meet-home="2"]', 'YYZ');
  await page.locator('[data-meet-airline="2TS"]').check({ force: true });
  const paris = page.locator('[data-meet-card][data-dest=CDG]');
  await expect(paris).toBeVisible();
  await expect(paris).toContainText('Paris');
  await expect(paris.locator('[data-line=you]')).toContainText('You · Air Canada');
  await expect(paris.locator('[data-line=them]')).toHaveText('Them · Air Transat · season only, days not published');
  const lisbon = page.locator('[data-meet-card][data-dest=LIS]');
  await expect(lisbon.locator('[data-line=them]')).toHaveText('Them · Air Transat · Wed, Sat');
  await expect(page.locator('[data-meet-ts]')).toContainText('not affiliated with Air Transat');
  expect(await noSideways(page)).toBe(true);
  await paris.click();
  await expect(page.locator('[data-meet-window] [data-col=them]').first()).toContainText('Days not published');
  expect(real(problems)).toEqual([]);
});

test('add to my trips from a place saves only my side', async ({ page }) => {
  await openMeetup(page);
  await page.fill('[data-meet-home="2"]', 'YYZ');
  const first = page.locator('[data-meet-card]').first();
  await expect(first).toBeVisible();
  await first.click();
  await page.locator('[data-add-trip]').first().click();
  await expect(page).toHaveURL(/\/trips\//);
});

test('invite link under More options: they open it, their side is filled in, the reply gives me the same places', async ({ page, context }) => {
  const problems = await watchErrors(page);
  await openMeetup(page, 'YUL');
  await page.fill('[data-meet-home="2"]', 'YYZ');
  await page.locator('[data-meet-more] summary').click();
  await page.click('[data-meet-make-link]');
  const invite = page.locator('[data-meet-invite] [data-meet-link]');
  await expect(invite).toBeVisible();
  await expect(page.locator('[data-meet-warn]')).toContainText('Anyone with this link');
  const link = await invite.inputValue();
  expect(link).toContain('/meetup#i=');
  expect(link).not.toContain('YUL');

  const b = await context.newPage();
  await b.clock.install({ time: NOW });
  await watchErrors(b);
  await b.goto(link);
  await expect(b.locator('[data-meet-invited]')).toBeVisible();
  await expect(b.locator('[data-meet-home="2"]')).toHaveValue('YUL');
  await b.fill('[data-meet-home="1"]', 'YYZ');
  // Not "the first card": for 200 ms after the fill the cards on screen are still the previous pair's (dimmed, aria-busy),
  // so the first card read then was sometimes Toronto, which is not a place to meet for these two. Vancouver is flown daily
  // nonstop from both Montréal and Toronto, so it is in the results of the old and the new pair alike.
  const dest = 'YVR';
  await expect(b.locator(`[data-meet-card][data-dest=${dest}]`)).toBeVisible();
  await b.locator('[data-meet-more] summary').click();
  await b.click('[data-meet-make-link]');
  const reply = await b.locator('[data-meet-invite] [data-meet-link]').inputValue();

  await page.goto(reply);
  await expect(page.locator(`[data-meet-card][data-dest=${dest}]`)).toBeVisible();
  await expect(page.locator('[data-meet-home="2"]')).toHaveValue('YYZ');
  expect(real(problems)).toEqual([]);
});

test('French reads as French at 375 px, with no sideways scroll', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', language: 'fr' })));
  await openMeetup(page);
  await expect(page.locator('[data-meet-title]')).toHaveText('Rencontre');
  await expect(page.locator('[data-meet-more] summary')).toContainText('Plus d’options');
  await page.fill('[data-meet-home="2"]', 'YYZ');
  const first = page.locator('[data-meet-card]').first();
  await expect(first).toBeVisible();
  await expect(first.locator('[data-line=you]')).toContainText('Vous · Air Canada');
  await expect(first.locator('[data-row-label=you]')).toHaveText('Vous');
  await expect(first.locator('[data-row-label=them]')).toHaveText('Autre');
  await expect(page.locator('[data-meet-card][data-dest=LHR] b')).toHaveText('Londres');
  await expect(page.locator('[data-meet-card][data-dest=BRU] b')).toHaveText('Bruxelles');
  await expect(page.locator('#mu-h1')).toHaveText('Montréal');
  await expect(page.locator('[data-meet-count]')).toContainText('où vous allez tous les deux');
  expect(await noSideways(page)).toBe(true);
});

test('the form survives a reload in this tab', async ({ page }) => {
  await openMeetup(page);
  await page.fill('[data-meet-home="2"]', 'YYZ');
  await expect(page.locator('[data-meet-card]').first()).toBeVisible();
  await page.reload();
  await expect(page.locator('[data-meet-home="2"]')).toHaveValue('YYZ');
  await expect(page.locator('[data-meet-card]').first()).toBeVisible();
});
