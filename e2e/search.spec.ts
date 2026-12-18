import { expect, test, type Page } from '@playwright/test';
import { firstOperatingDate, seedOnboarded, watchErrors } from './helpers';

/**
 * Home's From / To / Dates search at phone width: airport-code and country
 * search, and the routing of Search (from a hub to a destination Air Canada
 * flies to: the round trip planner with the dates; a hub as To or a From that
 * is not a hub: the multi-leg results page /search).
 */

const PHONE = { width: 375, height: 812 };

function addDaysKey(key: string, n: number): string {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The card is one summary row until tapped. */
async function openCard(page: Page): Promise<void> {
  await page.locator('[data-search-open]').click();
  await expect(page.locator('input[data-field="to"]')).toBeVisible();
}

async function typeIn(page: Page, role: 'from' | 'to', text: string): Promise<void> {
  const input = page.locator(`input[data-field="${role}"]`);
  await input.click();
  await input.fill(text);
  // The airport file loads on the first focus: wait for the suggestions before pressing keys.
  await expect(page.locator('[data-airport-list] [role=option]').first()).toBeVisible();
}

test.describe('search card at 375px', () => {
  test.use({ viewport: PHONE });

  test('finds an airport by code and a country\'s airports by name', async ({ page }) => {
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    await page.goto('/');
    await expect(page.locator('[data-search-card]')).toBeVisible();
    await openCard(page);

    await typeIn(page, 'to', 'sez');
    const list = page.locator('[data-airport-list]');
    await expect(list.locator('[role=option]').first()).toContainText('SEZ · Seychelles');
    expect(await page.locator('input[data-field="to"]').getAttribute('role')).toBe('combobox');

    await typeIn(page, 'to', 'Seychelles');
    await expect(list.locator('[role=option][data-code="SEZ"]')).toBeVisible();
    await page.locator('input[data-field="to"]').press('ArrowDown');
    await expect(page.locator('input[data-field="to"]')).toHaveAttribute('aria-activedescendant', /af-\d+-o\d/);

    // The page fits the phone: no sideways scroll.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(problems).toEqual([]);
  });

  test('YUL to LIS with dates lands on /plan/LIS with dep and ret', async ({ page }) => {
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    await page.goto('/');
    await openCard(page);

    await typeIn(page, 'from', 'yul');
    await page.locator('input[data-field="from"]').press('Enter');
    await typeIn(page, 'to', 'lis');
    await page.locator('input[data-field="to"]').press('Enter');
    await expect(page.locator('input[data-field="to"]')).toHaveValue(/^LIS · /);

    const today = new Date().toISOString().slice(0, 10);
    const dep = addDaysKey(today, 14);
    const ret = addDaysKey(today, 21);
    await page.locator('[data-dep]').fill(dep);
    await page.locator('[data-ret]').fill(ret);
    await page.locator('[data-search-go]').click();

    await expect(page).toHaveURL(/\/plan\/LIS\?/);
    const url = new URL(page.url());
    expect(url.searchParams.get('from')).toBe('YUL');
    expect(url.searchParams.get('dep')).toBe(dep);
    expect(url.searchParams.get('ret')).toBe(ret);
    expect(problems).toEqual([]);
  });

  test('an airport Air Canada and its partners do not fly to opens Reach', async ({ page }) => {
    await seedOnboarded(page);
    await page.goto('/');
    await openCard(page);
    await typeIn(page, 'to', 'rak');
    await page.locator('input[data-field="to"]').press('Enter');
    await page.locator('[data-search-go]').click();
    await expect(page).toHaveURL(/\/reach\/gn-\d+/);
  });

  test('searching from another hub keeps that hub: YVR to LIS stays From YVR', async ({ page }) => {
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    await page.goto('/');
    await openCard(page);
    await typeIn(page, 'from', 'yvr');
    await page.locator('input[data-field="from"]').press('Enter');
    await typeIn(page, 'to', 'lis');
    await page.locator('input[data-field="to"]').press('Enter');
    await page.locator('[data-search-go]').click();
    await expect(page).toHaveURL(/\/to\/LIS\?/);
    await page.waitForTimeout(600); // the shell's URL sync runs after the navigation: it must agree, not rewrite From
    expect(new URL(page.url()).searchParams.get('from')).toBe('YVR');
    await expect(page.locator('main').first()).toContainText('Vancouver');
    expect(problems).toEqual([]);
  });

  test('a hub as To opens the results page: YUL to YVR lists nonstops and connections, and Back returns Home', async ({ page }) => {
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    await page.goto('/');
    await openCard(page);
    await typeIn(page, 'from', 'yul');
    await page.locator('input[data-field="from"]').press('Enter');
    await typeIn(page, 'to', 'yvr');
    await page.locator('input[data-field="to"]').press('Enter');
    const dep = addDaysKey(new Date().toISOString().slice(0, 10), 14);
    await page.locator('[data-dep]').fill(dep);
    await page.locator('[data-search-go]').click();

    await expect(page).toHaveURL(/\/search\/YUL\/YVR\?/);
    expect(new URL(page.url()).searchParams.get('dep')).toBe(dep);
    await expect(page.locator('[data-search-title]')).toContainText('YUL → YVR');
    const cards = page.locator('[data-list="out"] [data-card]');
    await expect(cards.first()).toBeVisible();
    // Nonstops are listed as one flight.
    await expect(page.locator('[data-list="out"] [data-facts]').filter({ hasText: /^1 flight/ }).first()).toBeVisible();
    await expect(page.locator('[data-strip="out"] [role=option]')).toHaveCount(7);
    // Two sorts (no partner flight in the data); Fewest flights puts a nonstop first.
    await expect(page.locator('[data-sort] button')).toHaveCount(2);
    for (const b of await page.locator('[data-sort] button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.locator('[data-sort] button', { hasText: 'Fewest flights' }).click();
    await expect(page).toHaveURL(/sort=legs/);
    await expect(page.locator('[data-list="out"] [data-facts]').first()).toContainText('1 flight');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.locator('[data-back]').click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
    await expect(page.locator('[data-search-summary]')).toContainText('YVR');
    expect(problems).toEqual([]);
  });

  test('a long list shows 12 cards and "Show N more": YVR to YYZ', async ({ page }) => {
    await seedOnboarded(page);
    // How many itineraries a day has (nonstops plus connections) moves with the timetable and the weekday, so
    // take the first day in the fortnight from two weeks out that has more than one page of them.
    const cards = page.locator('[data-list="out"] [data-card]');
    const start = addDaysKey(new Date().toISOString().slice(0, 10), 14);
    let found = false;
    for (let i = 0; i < 14 && !found; i++) {
      await page.goto(`/search/YVR/YYZ?dep=${addDaysKey(start, i)}`);
      await expect(cards.first()).toBeVisible();
      await expect(page.locator('[data-section="out"]')).toBeVisible();
      found = (await page.locator('[data-section="out"] [data-show-more]').count()) > 0;
    }
    expect(found, 'no day in the fortnight from two weeks out has more than 12 YVR to YYZ itineraries').toBe(true);
    await expect(cards).toHaveCount(12);
    const more = page.locator('[data-section="out"] [data-show-more]');
    await expect(more).toContainText(/^Show \d+ more$/);
    expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await more.click();
    await expect.poll(() => cards.count()).toBeGreaterThan(12);
    await expect(more).toHaveCount(0);
  });

  test('a From that is not a hub opens the results page from that airport: LIS to YVR connects in Canada', async ({ page }) => {
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    await page.goto('/');
    await openCard(page);
    await typeIn(page, 'from', 'lis');
    await page.locator('input[data-field="from"]').press('Enter');
    await typeIn(page, 'to', 'yvr');
    await page.locator('input[data-field="to"]').press('Enter');
    const today = new Date().toISOString().slice(0, 10);
    const dep = addDaysKey(today, 14);
    const ret = addDaysKey(today, 21);
    await page.locator('[data-dep]').fill(dep);
    await page.locator('[data-ret]').fill(ret);
    await page.locator('[data-search-go]').click();

    await expect(page).toHaveURL(/\/search\/LIS\/YVR\?/);
    const card = page.locator('[data-list="out"] [data-card]').first();
    await expect(card).toBeVisible();
    await expect(card.locator('[data-stop]').first()).toContainText(/(Montr[ée]al|Toronto)/);
    // How many flights the earliest-arriving routing needs depends on the day (LIS reaches YVR through YUL or YYZ,
    // and some days the earliest is a three-flight routing via a third Canadian city), so assert the count is the
    // number of legs the card lists, that there is at least one connection, and that every stop is in Canada.
    const legs = await card.locator('.leg').count();
    expect(legs).toBeGreaterThanOrEqual(2);
    await expect(card.locator('[data-facts]')).toContainText(`${legs} flights`);
    await expect(card.locator('[data-stop]')).toHaveCount(legs - 1);
    for (const stop of await card.locator('[data-stop]').allInnerTexts()) expect(stop).toMatch(/(Montr[ée]al|Toronto|Ottawa|Calgary|Edmonton|Winnipeg|Halifax|Qu[ée]bec|Vancouver)/);
    // Ways home: YVR → LIS on the return day.
    await expect(page.locator('[data-section="home"] h2')).toContainText('Ways home');
    expect(problems).toEqual([]);
  });

  test('a hub → destination leg opens its flight page', async ({ page }) => {
    await seedOnboarded(page);
    // LIS is reached through YYZ, which does not fly there every day: take a day it does.
    const dep = firstOperatingDate('YYZ-LIS', addDaysKey(new Date().toISOString().slice(0, 10), 14));
    test.skip(!dep, 'YYZ-LIS has no flight from two weeks out to the end of the published schedules');
    await page.goto(`/search/YVR/LIS?dep=${dep}`);
    const link = page.locator('[data-leg-link]').first();
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(/\/flight\/LIS\//);
  });

  test('an airport with no published flights says so, and offers the nearest hub', async ({ page }) => {
    await seedOnboarded(page);
    const dep = addDaysKey(new Date().toISOString().slice(0, 10), 14);
    await page.goto(`/search/YLW/LIS?dep=${dep}`);
    const empty = page.locator('[data-empty="noFrom"]');
    await expect(empty).toContainText('no flights from YLW');
    await expect(empty.locator('[data-from-hub]')).toContainText('Search from YVR');
    await empty.locator('[data-from-hub]').click();
    await expect(page).toHaveURL(/\/plan\/LIS\?/);
    expect(new URL(page.url()).searchParams.get('from')).toBe('YVR');
  });

  test('an airport with no schedules at all is searched from the nearest hub, with a line saying so: YLW to LIS', async ({ page }) => {
    await seedOnboarded(page);
    await page.goto('/');
    await openCard(page);
    await typeIn(page, 'from', 'ylw');
    await page.locator('input[data-field="from"]').press('Enter');
    await typeIn(page, 'to', 'lis');
    await page.locator('input[data-field="to"]').press('Enter');
    await expect(page.locator('[data-nearest-hub]')).toContainText('no Air Canada schedules from this airport in our data; showing from the nearest hub, Vancouver (YVR)');
    const dep = addDaysKey(new Date().toISOString().slice(0, 10), 14);
    await page.locator('[data-dep]').fill(dep);
    await page.locator('[data-search-go]').click();
    await expect(page).toHaveURL(/\/plan\/LIS\?/);
    expect(new URL(page.url()).searchParams.get('from')).toBe('YVR');
  });

  test('a day with only roundabout routings lists them under "Longer routings": AKL to HNL', async ({ page }) => {
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    // AKL-YVR flies Mon/Wed/Fri/Sun in seasonal date ranges, not every day: take the first day from two weeks out that it runs.
    const dep = firstOperatingDate('AKL-YVR', addDaysKey(new Date().toISOString().slice(0, 10), 14));
    test.skip(!dep, 'AKL-YVR has no flight from two weeks out to the end of the published schedules; the "Longer routings" case needs one');
    await page.goto(`/search/AKL/HNL?dep=${dep}`);
    await expect(page.locator('[data-empty="none"]')).toContainText('No routing with up to 4 Air Canada flights AKL → HNL');
    await expect(page.locator('[data-longer-note]')).toContainText('Longer routings: these go well out of the way');
    await expect(page.locator('[data-list-longer="out"] [data-card]').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(problems).toEqual([]);
  });

  test('a date that is not real is a bad link, not today', async ({ page }) => {
    await seedOnboarded(page);
    await page.goto('/search/YUL/YVR?dep=2027-02-30');
    await expect(page.locator('[data-empty="bad"]')).toBeVisible();
  });

  test('?sort=partner without a partner result goes back to the default order', async ({ page }) => {
    await seedOnboarded(page);
    const dep = addDaysKey(new Date().toISOString().slice(0, 10), 14);
    await page.goto(`/search/YUL/YVR?dep=${dep}&sort=partner`);
    await expect(page.locator('[data-list="out"] [data-card]').first()).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get('sort')).toBeNull();
  });

  test('finds cities by their French names, and keeps a typed code when leaving the field', async ({ page }) => {
    await seedOnboarded(page);
    await page.goto('/');
    await openCard(page);
    for (const [q, code] of [['Lisbonne', 'LIS'], ['Genève', 'GVA'], ['Bruxelles', 'BRU'], ['Barcelone', 'BCN'], ['Le Caire', 'CAI'], ['Venise', 'VCE'], ['Athènes', 'ATH']]) {
      await typeIn(page, 'to', q);
      await expect(page.locator(`[data-airport-list] [role=option][data-code="${code}"]`), q).toBeVisible();
    }
    // A typed exact code is kept on blur.
    await typeIn(page, 'to', 'lhr');
    await page.locator('input[data-field="from"]').focus();
    await expect(page.locator('input[data-field="to"]')).toHaveValue(/^LHR · /);
  });

  test('is one row at 375px until tapped, keeps the week strip above the fold, and remembers its fields on Back', async ({ page }) => {
    await seedOnboarded(page);
    await page.goto('/');
    const card = page.locator('[data-search-card]');
    await expect(card).toBeVisible();
    expect((await card.boundingBox())!.height).toBeLessThan(70);
    await expect(page.locator('[data-search-summary]')).toHaveText(/^[A-Z]{3} · Where to\? · Dates$/);
    const week = page.locator('app-week-strip');
    await expect(week).toBeVisible();
    const box = (await week.boundingBox())!;
    expect(box.y + box.height).toBeLessThan(PHONE.height);   // the week strip sits above the fold, not below two search boxes

    await openCard(page);
    await typeIn(page, 'to', 'lis');
    await page.locator('input[data-field="to"]').press('Enter');
    const dep = addDaysKey(new Date().toISOString().slice(0, 10), 14);
    await page.locator('[data-dep]').fill(dep);
    await page.locator('[data-search-go]').click();
    await expect(page).toHaveURL(/\/plan\/LIS\?/);
    await page.goBack();
    await expect(page.locator('[data-search-summary]')).toContainText('LIS');
    await openCard(page);
    await expect(page.locator('[data-dep]')).toHaveValue(dep);
    await expect(page.locator('input[data-field="to"]')).toHaveValue(/^LIS · /);
  });
});
