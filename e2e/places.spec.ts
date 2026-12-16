import { expect, test } from '@playwright/test';
import { seedOnboarded, startTripFromFlight, watchErrors } from './helpers';

// "Places I've been" and the QR code in the share sheet. Dates are relative to today, so the specs never go stale.

const DAY = 86_400_000;
const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function flightLeg(id: string, role: 'outbound' | 'return', origin: string, dest: string, number: string, ms: number) {
  const d = key(ms);
  return {
    kind: 'flight', id, role, status: 'boarded', statusAt: null, note: '', provenance: 'scheduled', alternates: [],
    refs: [{ flightNumber: number, origin, dest, dateKey: d, depLocal: '17:55', arrLocal: '06:50', arrDateKey: key(ms + DAY), aircraft: '333' }],
  };
}

function trip(): Record<string, unknown> {
  const out = Date.now() - 40 * DAY;
  return {
    v: 1, id: 'e2eplaces1', name: 'Madrid trip', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    goal: { id: 'gn-3117735', name: 'Madrid', country: 'Spain', iso2: 'ES', lat: 40.4165, lng: -3.7026, tz: 'Europe/Madrid', admin1: 'Madrid' },
    party: { count: 1, stayTogether: false, splitNote: '' }, fromHub: 'YUL', homeAirport: 'YUL', outboundDate: key(out),
    homeBy: { dateKey: key(out + 6 * DAY), hhmm: '12:00' },
    legs: [flightLeg('leg-out', 'outbound', 'YUL', 'MAD', 'AC834', out), flightLeg('leg-ret', 'return', 'MAD', 'YUL', 'AC835', out + 5 * DAY)],
    prep: {}, customPrep: [], changes: [], scheduleGeneratedAt: null, offlineSavedAt: null, calendarExportedAt: null, sharedFrom: null, archived: false,
  };
}

test('Places I\'ve been: reached from Trips, counts, hides home, adds a country, shares an image, goes back', async ({ page }) => {
  await seedOnboarded(page);
  await page.addInitScript(t => {
    try {
      if (!localStorage.getItem('ac.trips.v1')) localStorage.setItem('ac.trips.v1', JSON.stringify({ schema: 1, trips: [t] }));
      localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL' }));
    } catch { /* storage blocked */ }
  }, trip());
  const problems = await watchErrors(page);
  await page.goto('/trips');
  await page.locator('[data-link-places]').click();
  await expect(page).toHaveURL(/\/places/);
  await expect(page.getByRole('heading', { name: "Places I've been", level: 1 })).toBeVisible();
  await expect(page.locator('[data-countries]')).toContainText('2 countries');
  await expect(page.locator('[data-flights]')).toContainText('2 flights');
  await expect(page.locator('[data-km] b')).not.toHaveText('0');
  // Home (YUL) is off the map and the airport count by default.
  await expect(page.locator('[data-airports]')).toContainText('1 airport');
  await expect(page.locator('[data-dot="YUL"]')).toHaveCount(0);
  await expect(page.locator('[data-dot="MAD"]')).toHaveCount(1);
  await page.locator('[data-hide-home] input').uncheck();
  await expect(page.locator('[data-airports]')).toContainText('2 airports');
  await expect(page.locator('[data-dot="YUL"]')).toHaveCount(1);

  // Year filter: this year's chip exists; a year without flights does not.
  const thisYear = String(new Date(Date.now() - 40 * DAY).getUTCFullYear());
  await page.locator(`[data-year="${thisYear}"]`).click();
  await expect(page.locator('[data-flights]')).toContainText('2 flights');

  // Tap to add a country, and it survives a reload.
  await page.locator('[data-year="all"]').click();
  await page.locator('[data-edit]').click();
  await page.locator('[data-country-search]').fill('Japan');
  await page.locator('[data-pick="JP"]').click();
  await expect(page.locator('[data-pick="JP"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('[data-countries]')).toContainText('3 countries');
  await page.reload();
  await expect(page.locator('[data-countries]')).toContainText('3 countries');
  await expect(page.locator('[data-iso="JP"]')).toContainText('added by you');

  // Share image: no share sheet here, so the PNG downloads.
  const download = page.waitForEvent('download');
  await page.locator('[data-share-places]').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('places-ive-been.png');

  // Back goes to Trips.
  await page.locator('[data-back]').click();
  await expect(page).toHaveURL(/\/trips(\?|$)/);
  expect(problems).toEqual([]);
});

test('the share sheet shows a QR code for a link, with its text and who can see it, and draws nothing remote', async ({ page }) => {
  await seedOnboarded(page);
  const requests: string[] = [];
  page.on('request', r => { if (!r.url().startsWith('http://routes.test')) requests.push(r.url()); });
  const problems = await watchErrors(page);
  await startTripFromFlight(page);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const qr = page.locator('[data-qr-snapshot]');
  requests.length = 0; // from here on: drawing the code must not touch the network
  await qr.getByRole('button', { name: 'Show QR code' }).click();
  const box = qr.locator('[data-qr]');
  await expect(box).toBeVisible();
  await expect(box.locator('[data-qr-code], [data-qr-large]')).toBeVisible();
  const tooLong = await box.locator('[data-qr-large]').count();
  if (tooLong) {
    await expect(box.locator('[data-qr-large]')).toContainText('too long');
  } else {
    await expect(box.locator('[data-qr-code] svg')).toBeVisible();
    const size = await box.locator('[data-qr-code]').boundingBox();
    expect(size!.width).toBeGreaterThanOrEqual(240);
    await expect(box.locator('[data-qr-link]')).toContainText('/trips/import#t=');
    await expect(box.locator('[data-qr-note]')).toContainText('Anyone who scans this code');
  }
  await qr.getByRole('button', { name: 'Hide QR code' }).click();
  await expect(box).toHaveCount(0);
  expect(requests.filter(u => /^https?:/.test(u) && !u.includes('open-meteo'))).toEqual([]);
  expect(problems).toEqual([]);
});
