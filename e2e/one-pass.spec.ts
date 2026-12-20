import { expect, test, type Page } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

// One-pass trips and From my airports. The page clock is pinned to midday in Toronto on the day the test runs
// (same approach as trip-edit.spec.ts), so nothing depends on the time of day. Flights come from the published
// schedules: the trip's legs are added through "Where next?" itself.

const HOUR = 3_600_000;

function localAt(ms: number, tz: string): { dateKey: string; hhmm: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { dateKey: `${p['year']}-${p['month']}-${p['day']}`, hhmm: `${p['hour']}:${p['minute']}` };
}

const CANCUN = { id: 'ac-CUN', name: 'Cancún', country: 'Mexico', iso2: 'MX', lat: 21.04, lng: -86.87, tz: 'America/Cancun', acCode: 'CUN' };

async function pinNoon(page: Page): Promise<number> {
  const noon = Date.parse(`${localAt(Date.now(), 'America/Toronto').dateKey}T16:00:00Z`);
  await page.clock.install({ time: noon });
  return noon;
}

/** A trip with no flights yet: the One-pass switch turns it into a one-pass trip. */
function emptyTrip(id: string, now: number): Record<string, unknown> {
  const out = localAt(now + 24 * HOUR, 'America/Toronto').dateKey;
  return {
    v: 1, id, name: 'Pass trip', createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
    goal: CANCUN, party: { count: 1, stayTogether: false, splitNote: '' },
    fromHub: 'YUL', homeAirport: 'YUL', outboundDate: out,
    homeBy: { dateKey: localAt(now + 20 * 24 * HOUR, 'America/Toronto').dateKey, hhmm: '22:00' },
    legs: [], prep: {}, customPrep: [], changes: [], scheduleGeneratedAt: null, offlineSavedAt: null,
    calendarExportedAt: null, sharedFrom: null, archived: false,
  };
}

async function seedTrip(page: Page, trip: Record<string, unknown>): Promise<void> {
  await page.addInitScript(t => {
    try {
      if (!localStorage.getItem('ac.trips.v1')) localStorage.setItem('ac.trips.v1', JSON.stringify({ schema: 1, trips: [t] }));
    } catch {
      // Storage blocked: the test fails on its own assertions.
    }
  }, trip);
}

test('one-pass trip: switch it on, the counter, Where next adds legs, come home through Québec', async ({ page }) => {
  await seedOnboarded(page);
  const now = await pinNoon(page);
  const today = localAt(now, 'America/Toronto').dateKey;
  await seedTrip(page, emptyTrip('e2eonepass', now));
  const problems = await watchErrors(page);
  await page.goto('/trips/e2eonepass');
  await expect(page.getByRole('heading', { name: 'Pass trip', level: 1 })).toBeVisible();
  await expect(page.locator('[data-onepass]')).toHaveCount(0);

  // Switch it to One pass: origin defaults to home (YUL), limits to 8 flights and 30 days; the first flight is today.
  await page.locator('[data-edit-toggle]').click();
  await page.locator('[data-onepass-switch]').check();
  await expect(page.locator('[data-op-origin]')).toHaveValue('YUL');
  await expect(page.locator('[data-op-flights]')).toHaveValue('8');
  await expect(page.locator('[data-op-days]')).toHaveValue('30');
  await page.locator('[data-op-start]').fill(today);
  await page.locator('[data-op-save]').click();
  await page.locator('[data-edit-toggle]').click();

  // The counter at a glance, and the status.
  const counter = page.locator('[data-op-counter]');
  await expect(counter).toContainText('Flight 0 of 8 · Day 1 of 30 · Origin YUL · Closes by');
  await expect(page.locator('[data-op-status]')).toHaveText('Open');
  await expect(page.getByText('Limits come from your employee travel rules; check them on your employee travel site.').first()).toBeVisible();
  await expect(page.locator('[data-where-next]')).toBeVisible();
  await expect(page.locator('[data-wn-left]')).toContainText('8 flights and 30 days left');

  // Where next? from YUL: Cancún is flown nonstop. Tap it, then tap a day to add the flight.
  await page.locator('[data-wn-filter]').fill('cancun');
  const cancun = page.locator('[data-wn-list="next"] [data-wn-row="CUN"]');
  await expect(cancun).toBeVisible();
  await cancun.locator('.wn__b').click();
  await cancun.locator('[data-wn-add]').first().click();
  await expect(counter).toContainText('Flight 1 of 8');
  await expect(page.locator('[data-leg]')).toHaveCount(1);
  await expect(page.locator('[data-op-flag]')).toHaveCount(0);

  // Now in Cancún: come home without closing (Québec or Ottawa, each with its ground link), then close at YUL.
  await expect(page.locator('[data-wn-left]')).toContainText('7 flights');
  const home = page.locator('[data-wn-list="home"]');
  await expect(home.locator('[data-wn-row="YQB"]')).toBeVisible();
  await expect(home.locator('[data-wn-row="YQB"] [data-wn-link]')).toContainText('VIA Rail');
  await expect(home.locator('[data-wn-row="YQB"] [data-wn-link]')).toContainText('Montréal');
  await expect(home.locator('[data-wn-row="YOW"]')).toBeVisible();
  // Toronto has no timetable in the data: it says to check, never a made-up ride.
  await expect(home.locator('[data-wn-row="YYZ"] [data-wn-link]')).toContainText('check bus/train options');
  await expect(page.getByRole('heading', { name: 'Close the trip: fly to YUL' })).toBeVisible();

  // Fly home to Québec first: still open, flight 2, and the next flight can leave from any home airport.
  await home.locator('[data-wn-row="YQB"] .wn__b').click();
  await home.locator('[data-wn-row="YQB"] [data-wn-add]').first().click();
  await expect(counter).toContainText('Flight 2 of 8');
  await expect(page.locator('[data-op-status]')).toHaveText('Open');
  await expect(page.locator('[data-op-flag]')).toHaveCount(0);
  await expect(page.locator('[data-wn-from]')).toHaveCount(4);

  // Leave from Ottawa-side airports too: the chips switch the airport you fly out of.
  await page.locator('[data-wn-from="YUL"]').click();
  await expect(page.locator('[data-wn-list="next"]')).toBeVisible();
  // Leaving from YUL itself there is nothing to close.
  await expect(page.locator('[data-wn-list="close"]')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a flight that lands at the origin is red, and the trip closes on it', async ({ page }) => {
  await seedOnboarded(page);
  const now = await pinNoon(page);
  const today = localAt(now, 'America/Toronto').dateKey;
  const trip = emptyTrip('e2eclose', now);
  trip['onePass'] = { origin: 'YUL', start: today, maxFlights: 8, maxDays: 30 };
  await seedTrip(page, trip);
  const problems = await watchErrors(page);
  await page.goto('/trips/e2eclose');
  const counter = page.locator('[data-op-counter]');
  await expect(counter).toContainText('Flight 0 of 8');

  await page.locator('[data-wn-filter]').fill('cancun');
  await page.locator('[data-wn-list="next"] [data-wn-row="CUN"] .wn__b').click();
  await page.locator('[data-wn-list="next"] [data-wn-row="CUN"] [data-wn-add]').first().click();
  await expect(counter).toContainText('Flight 1 of 8');

  // "Close the trip: fly to YUL" is the last option, clearly labelled; adding it flags the leg in red.
  const close = page.locator('[data-wn-list="close"] [data-wn-row="YUL"]');
  await expect(close).toBeVisible();
  await close.locator('.wn__b').click();
  await close.locator('[data-wn-add]').first().click();
  await expect(counter).toContainText('Flight 2 of 8');
  await expect(page.locator('[data-op-status]')).toHaveText('Closes on this flight');
  // The trip is as good as closed: no more "Where next?" (a flight added now would come after the close).
  await expect(page.locator('[data-where-next]')).toHaveCount(0);
  const flag = page.locator('[data-op-flag]');
  await expect(flag).toHaveCount(1);
  await expect(flag).toHaveText('Lands at YUL: this closes the trip');
  await expect(page.locator('[data-leg]').nth(1)).toContainText('Lands at YUL: this closes the trip');

  // It persists, and the Trips list shows the flag too.
  await page.reload();
  await expect(page.locator('[data-op-flag]')).toHaveCount(1);
  expect(problems).toEqual([]);
});

test('the 8th flight is flagged and the limit is per trip', async ({ page }) => {
  await seedOnboarded(page);
  const now = await pinNoon(page);
  const today = localAt(now, 'America/Toronto').dateKey;
  const trip = emptyTrip('e2elimit', now);
  trip['onePass'] = { origin: 'YUL', start: today, maxFlights: 2, maxDays: 30 };
  await seedTrip(page, trip);
  await page.goto('/trips/e2elimit');
  await page.locator('[data-wn-filter]').fill('cancun');
  await page.locator('[data-wn-list="next"] [data-wn-row="CUN"] .wn__b').click();
  await page.locator('[data-wn-list="next"] [data-wn-row="CUN"] [data-wn-add]').first().click();
  await expect(page.locator('[data-op-counter]')).toContainText('Flight 1 of 2');
  await expect(page.locator('[data-wn-last]')).toHaveText('The next flight is your last: it closes the trip.');
  await page.locator('[data-wn-list="home"] [data-wn-row="YQB"] .wn__b').click();
  await page.locator('[data-wn-list="home"] [data-wn-row="YQB"] [data-wn-add]').first().click();
  await expect(page.locator('[data-op-flag]')).toHaveText('Flight 2 of 2: this closes the trip');
  await expect(page.locator('[data-op-status]')).toHaveText('Closes on this flight');
});

test('/nearby: every home-area airport at a glance, out and back through a different airport, filters', async ({ page }) => {
  await seedOnboarded(page);
  await pinNoon(page);
  const problems = await watchErrors(page);
  await page.goto('/');
  await page.locator('[data-link-nearby]').click();
  await expect(page).toHaveURL(/\/nearby/);
  await expect(page.getByRole('heading', { name: 'From my airports', level: 1 })).toBeVisible();
  for (const code of ['YUL', 'YOW', 'YQB', 'YYZ']) await expect(page.locator(`[data-nb-section="${code}"]`)).toBeVisible();

  const yul = page.locator('[data-nb-section="YUL"]');
  await expect(yul.locator('[data-nb-dest="CUN"]')).toContainText('Cancún');
  await expect(yul.locator('[data-nb-dest="CDG"]')).toContainText('Paris');
  // Cancún goes back to Ottawa and Québec too: out YUL, back to a different home airport.
  await expect(yul.locator('[data-nb-dest="CUN"] [data-nb-back]')).toContainText(/Out YUL, back (YQB|YOW|YYZ)/);
  await expect(yul.locator('[data-nb-dest="CUN"] [data-nb-back]')).toContainText('✓');

  // Filters: Europe hides Cancún; "back to a different airport only" keeps the highlighted ones.
  await page.locator('[data-nb-region="Europe"]').click();
  await expect(yul.locator('[data-nb-dest="CUN"]')).toHaveCount(0);
  await expect(yul.locator('[data-nb-dest="LHR"]')).toBeVisible();
  await page.locator('[data-nb-region="all"]').click();
  await page.locator('[data-nb-back-only]').check();
  await expect(yul.locator('[data-nb-dest="CUN"]')).toBeVisible();
  await expect(yul.locator('[data-nb-dest]').first().locator('[data-nb-back]')).toBeVisible();
  await page.locator('[data-nb-back-only]').uncheck();

  // A date range that is over: nothing flies, and it says so.
  await page.locator('[data-nb-to]').fill(await page.locator('[data-nb-from]').inputValue());
  await expect(yul.locator('[data-nb-dest]').first()).toBeVisible();   // one day still has flights
  await page.locator('[data-nb-from]').fill('2031-01-01');
  await page.locator('[data-nb-to]').fill('2031-01-10');
  await expect(yul.locator('[data-nb-empty]')).toBeVisible();
  await page.locator('[data-nb-from]').fill(await page.locator('[data-nb-to]').inputValue());

  // Tapping a destination opens its page.
  await page.goto('/nearby');
  await page.locator('[data-nb-section="YUL"] [data-nb-dest="CDG"] a').click();
  await expect(page).toHaveURL(/\/to\/CDG/);
  expect(problems).toEqual([]);
});

test('/nearby with Air Transat as the discount never shows Air Canada flights', async ({ page }) => {
  await seedOnboarded(page);
  await pinNoon(page);
  await page.addInitScript(() => {
    try { localStorage.setItem('ac.prefs.v1', JSON.stringify({ benefitAirlines: ['TS'] })); } catch { /* storage blocked */ }
  });
  const problems = await watchErrors(page);
  await page.goto('/nearby');
  const yul = page.locator('[data-nb-section="YUL"]');
  await expect(yul.locator('[data-nb-dest]').first()).toBeVisible();
  // Air Canada flies Montréal–Vancouver; Air Transat does not.
  await expect(yul.locator('[data-nb-dest="YVR"]')).toHaveCount(0);
  await expect(page.getByText('Nonstop destinations on Air Transat')).toBeVisible();
  expect(problems).toEqual([]);
});

test('a new one-pass switch starts from the limits kept in Settings', async ({ page }) => {
  await seedOnboarded(page);
  const now = await pinNoon(page);
  await page.addInitScript(() => {
    try { localStorage.setItem('ac.prefs.v1', JSON.stringify({ onePassFlights: 6, onePassDays: 21 })); } catch { /* storage blocked */ }
  });
  await seedTrip(page, emptyTrip('e2edefaults', now));
  await page.goto('/trips/e2edefaults');
  await page.locator('[data-edit-toggle]').click();
  await page.locator('[data-onepass-switch]').check();
  await expect(page.locator('[data-op-flights]')).toHaveValue('6');
  await expect(page.locator('[data-op-days]')).toHaveValue('21');
});
