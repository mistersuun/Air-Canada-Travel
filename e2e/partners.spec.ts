import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Partner flights (wave 3) at phone width: Air Canada to a gateway plus one flight of another airline, from
 * Home's search to the results page and the Reach card.
 *
 * Dates come from the files, not from the calendar: the page clock is pinned to five days after the newest
 * `checked` date in public/data/partners.json (rows apply from `checked` for 90 days), and each test derives its
 * departure date from the partner days and Air Canada's published flights. The expected "checked ..." text is
 * built from the file. When no suitable date is left (the file was not refreshed and its window has gone), the
 * test skips with a message saying so; the unit spec warns about stale rows as well.
 */

const PHONE = { width: 375, height: 812 };

interface Row {
  carrier: string; carrierName: string; group?: string; no: string; from: string; to: string; days: string; codeshares?: string[]; checked: string;
}
type Rec = [from: string, to: string, days: string, no: string, dep: string, arr: string];

const partnerFile = JSON.parse(readFileSync('public/data/partners.json', 'utf8')) as { rows: Row[] };
const sched = JSON.parse(readFileSync('public/data/schedules.json', 'utf8')) as { routes: Record<string, Rec[]>; meta?: { coverageTo?: string }; coverageTo?: string };
const ROWS = partnerFile.rows;
const row = (no: string): Row => ROWS.find(r => r.no === no)!;

const DAY_MS = 86_400_000;
const addDays = (k: string, n: number): string => new Date(Date.parse(`${k}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** ISO weekday, Mon = 1 … Sun = 7. */
const iso = (k: string): number => ((new Date(`${k}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const checkedText = (k: string): string => new Date(`${k}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** True when a published Air Canada flight (a number, or any when null) operates on the date. */
function acRuns(route: string, no: string | null, k: string): boolean {
  return (sched.routes[route] ?? []).some(([from, to, days, n]) => (no === null || n === no) && k >= from && k <= to && days['MTWRFSU'.indexOf('MTWRFSU'[iso(k) - 1])] !== '-');
}
const runs = (r: Row, k: string): boolean => r.days.includes(String(iso(k)));

/** The newest `checked` + 5 days: the page's "today". */
const TODAY = addDays(ROWS.map(r => r.checked).sort().pop()!, 5);
/** The last day every row applies, and the last day the published schedules reach. */
const LAST = [addDays(ROWS.map(r => r.checked).sort()[0], 85), addDays((sched.meta?.coverageTo ?? sched.coverageTo ?? '2000-01-01'), -4)].sort()[0];

/** The first departure date from TODAY + 3 (so a day before is still ahead) to LAST that `ok` accepts; null when none. */
function pickDep(ok: (k: string) => boolean): string | null {
  for (let k = addDays(TODAY, 3); k <= LAST; k = addDays(k, 1)) if (ok(k)) return k;
  return null;
}

async function pinClock(page: Page): Promise<void> {
  await page.clock.install({ time: Date.parse(`${TODAY}T15:00:00Z`) });
}

async function openCard(page: Page): Promise<void> {
  await page.locator('[data-search-open]').click();
  await expect(page.locator('input[data-field="to"]')).toBeVisible();
}

/** Types a country or place in To and picks the airport with `code`. */
async function pickTo(page: Page, text: string, code: string): Promise<void> {
  const input = page.locator('input[data-field="to"]');
  await input.click();
  await input.fill(text);
  const option = page.locator(`[data-airport-list] [role=option][data-code="${code}"]`);
  await expect(option).toBeVisible();
  await option.click();
}

async function search(page: Page, to: { text: string; code: string }, dep: string): Promise<void> {
  await page.goto('/');
  await openCard(page);
  await pickTo(page, to.text, to.code);
  await page.locator('[data-dep]').fill(dep);
  await page.locator('[data-ret]').fill('');
  await page.locator('[data-search-go]').click();
}

const noScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe('partner flights at 375px', () => {
  test.use({ viewport: PHONE });

  test('Home → Mauritius lists Air Canada to Paris plus Air Mauritius, with the source line and the partner sort', async ({ page }) => {
    // AC870 leaves Montréal 21:25 and lands in Paris the next morning; MK015 leaves 16:20 that day (Mon-Sat).
    const mk = row('MK015');
    const dep = pickDep(k => runs(mk, addDays(k, 1)) && acRuns('YUL-CDG', 'AC870', k));
    test.skip(!dep, `no date left: partners.json rows (checked ${mk.checked}) apply only for 90 days; re-check the times`);
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    await pinClock(page);
    await search(page, { text: 'Mauritius', code: 'MRU' }, dep!);
    await expect(page).toHaveURL(/\/search\/YUL\/MRU\?/);
    await expect(page.locator('[data-search-title]')).toContainText('YUL → MRU');
    const card = page.locator('[data-list="out"] [data-card]', { hasText: 'MK015' }).first();
    await expect(card).toBeVisible();
    await expect(card.locator('[data-facts]')).toHaveText('2 flights · 1 partner flight');
    const leg = card.locator('.leg', { has: page.locator('[data-partner]') });
    await expect(leg).toContainText('MK015');
    await expect(leg).toContainText('Air Mauritius');
    await expect(leg.locator('.ui-tag', { hasText: 'Partner' })).toBeVisible();
    await expect(leg.locator('[data-source]')).toHaveText(`Times listed by FlightStats, checked ${checkedText(mk.checked)} · check with Air Mauritius before you go`);
    const link = leg.locator('[data-source-link]');
    await expect(link).toHaveAttribute('href', /^https:\/\/www\.flightstats\.com\//);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expect(page.locator('[data-partner-note]')).toContainText("Partner flights are on another airline's staff-travel terms");
    await expect(page.locator('[data-card*="AC870+MK015"] [data-stop]')).toContainText('Paris');
    // The partner sort puts fewest partner flights first and keeps the page on the phone.
    await page.locator('[data-sort] button', { hasText: 'Fewest partner flights' }).click();
    await expect(page).toHaveURL(/sort=partner/);
    expect(await noScroll(page)).toBe(true);
    expect(problems).toEqual([]);
  });

  test('Home → Seychelles lists Air Canada to Frankfurt plus Discover Airlines 4Y156, with its group, codeshares and source (real data)', async ({ page }) => {
    // AC844 leaves Montréal 17:45 and lands in Frankfurt 07:25 the next day; 4Y156 leaves 21:45 that day (Tue and Sun).
    const d = row('4Y156');
    const dep = pickDep(k => runs(d, addDays(k, 1)) && acRuns('YUL-FRA', 'AC844', k));
    test.skip(!dep, `no date left for 4Y156: partners.json rows (checked ${d.checked}) apply only for 90 days; re-check the times`);
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    await pinClock(page);
    await search(page, { text: 'Seychelles', code: 'SEZ' }, dep!);
    await expect(page).toHaveURL(/\/search\/YUL\/SEZ\?/);
    await expect(page.locator('[data-search-title]')).toContainText('YUL → SEZ');
    const card = page.locator('[data-list="out"] [data-card]', { hasText: '4Y156' }).first();
    await expect(card).toBeVisible();
    await expect(card.locator('[data-facts]')).toHaveText('2 flights · 1 partner flight');
    const leg = card.locator('.leg', { has: page.locator('[data-partner]') });
    await expect(leg).toContainText('Discover Airlines');
    await expect(leg.locator('[data-group]')).toHaveText('Lufthansa Group');
    await expect(leg.locator('[data-alliance]')).toHaveCount(0);
    await expect(leg.locator('[data-codeshare]')).toHaveText(`Also sold as ${d.codeshares!.join(', ')}`);
    await expect(leg.locator('[data-source]')).toHaveText(`Times listed by FlightStats, checked ${checkedText(d.checked)} · check with Discover Airlines before you go`);
    await expect(card.locator('[data-stop]').first()).toContainText('Frankfurt');
    expect(await noScroll(page)).toBe(true);
    expect(problems).toEqual([]);
  });

  test('Home → Seychelles opens the results when Air Canada reaches Dubai (the March 2027 flights, simulated in this window)', async ({ browser }) => {
    // Air Canada's YYZ-DXB AC56 starts 2027-03-27, after the partner times lapse; to show the Emirates leg the published
    // schedule gets the same flight around the search day and the partner file keeps only EK705, so the Dubai path is the
    // one listed. Everything else is the real data.
    const ek = row('EK705');
    const dep = pickDep(k => runs(ek, addDays(k, 2)) && acRuns('YUL-YYZ', null, k));
    test.skip(!dep, `no date left for EK705: partners.json rows (checked ${ek.checked}) apply only for 90 days; re-check the times`);
    const context = await browser.newContext({ viewport: PHONE, serviceWorkers: 'block', locale: 'en-US' });
    const page = await context.newPage();
    await pinClock(page);
    await page.route('**/data/schedules.json', async route => {
      // The test host name only resolves inside the browser: fetch the file from the local server.
      const res = await route.fetch({ url: route.request().url().replace('routes.test', '127.0.0.1') });
      const file = await res.json();
      file.routes['YYZ-DXB'] = [[addDays(dep!, -3), addDays(dep!, 3), 'MTWRFSU', 'AC56', '22:45', '19:45', '789']];
      await route.fulfill({ response: res, json: file });
    });
    await page.route('**/data/partners.json', async route => {
      const res = await route.fetch({ url: route.request().url().replace('routes.test', '127.0.0.1') });
      const file = await res.json();
      file.rows = file.rows.filter((r: Row) => r.no === 'EK705');
      await route.fulfill({ response: res, json: file });
    });
    await seedOnboarded(page);
    await search(page, { text: 'Seychelles', code: 'SEZ' }, dep!);
    await expect(page).toHaveURL(/\/search\/YUL\/SEZ\?/);
    await expect(page.locator('[data-search-title]')).toContainText('YUL → SEZ');
    // YUL → YYZ → DXB → SEZ: two Air Canada flights and Emirates, an overnight in Dubai before the 02:40.
    const card = page.locator('[data-list="out"] [data-card]', { hasText: 'EK705' }).first();
    await expect(card).toBeVisible();
    await expect(card.locator('[data-facts]')).toHaveText('3 flights · 1 partner flight');
    await expect(card.locator('[data-codeshare]')).toHaveText('Also sold as AC7618');
    await expect(card.locator('[data-source]')).toHaveText(`Times listed by FlightStats, checked ${checkedText(ek.checked)} · check with Emirates before you go`);
    await expect(card.locator('[data-stop="overnight"]').last()).toContainText('Dubai');
    await expect(page.locator('[data-sort] button', { hasText: 'Fewest partner flights' })).toBeVisible();
    expect(await noScroll(page)).toBe(true);
    await context.close();
  });

  test('Reach for Seychelles states Emirates without a dead end, and its button opens a day that has a routing (real data)', async ({ page }) => {
    // A Wednesday with no routing of its own: Monday's AC844 + 4Y156 (Tue) and Friday's AC880 + WK78 (Sat) are within three days.
    const dd = row('4Y156'), wk = row('WK78');
    const dep = pickDep(k => iso(k) === 3 && runs(dd, addDays(k, -1)) && acRuns('YUL-FRA', 'AC844', addDays(k, -2)) && runs(wk, addDays(k, 3)) && acRuns('YYZ-ZRH', 'AC880', addDays(k, 2))
      && acRuns('YUL-YYZ', null, addDays(k, 2)));
    test.skip(!dep, `no suitable Wednesday left: partners.json rows (checked ${dd.checked}) apply only for 90 days; re-check the times`);
    const problems = await watchErrors(page);
    await seedOnboarded(page);
    await pinClock(page);
    await search(page, { text: 'Seychelles', code: 'SEZ' }, dep!);
    await expect(page).toHaveURL(/\/reach\/gn-\d+/);
    // A place only partner flights reach still gets Things to do (from the partner airport's file).
    await expect(page.locator('[data-reach-things]').getByRole('heading', { name: 'Things to do in Victoria' })).toBeVisible();
    // Air Canada has no flight to Dubai in the schedules: the facts, no button, no claim.
    const info = page.locator('[data-partner-info]');
    await expect(info).toHaveText('Emirates lists a flight from Dubai to Victoria (SEZ). Air Canada has no flight to Dubai on this date in our schedules.');
    await expect(info.locator('a, button')).toHaveCount(0);
    // Frankfurt and Zurich are reached: cards that say which day has the routing.
    const cards = page.locator('[data-partner-reach]');
    await expect(cards.first()).toBeVisible();
    await expect(cards.first().locator('[data-partner-day]')).toContainText('The nearest day with one is');
    expect(await noScroll(page)).toBe(true);
    const card = cards.filter({ hasText: 'Discover Airlines' });
    await expect(card).toContainText('Partner flights reach Victoria (SEZ) from Frankfurt (Discover Airlines)');
    await expect(card).toContainText(`Times listed by FlightStats, checked ${checkedText(dd.checked)}`);
    const go = card.locator('[data-partner-go]');
    expect((await go.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await go.click();
    // The click lands on the results of the day the card named, with the flight it promised.
    await expect(page).toHaveURL(/\/search\/YUL\/SEZ\?/);
    const day = new URL(page.url()).searchParams.get('dep')!;
    expect(day).not.toBe(dep);
    expect(Math.abs(Date.parse(day) - Date.parse(dep!)) / DAY_MS).toBeLessThanOrEqual(3);
    await expect(page.locator('[data-search-title]')).toContainText('YUL → SEZ');
    await expect(page.locator('[data-list="out"] [data-card]', { hasText: '4Y156' }).first()).toBeVisible();
    expect(problems).toEqual([]);
  });
});
