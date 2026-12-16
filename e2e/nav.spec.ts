import { expect, test, type Page } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * In-app Back never loops (navigation audit): from a deep page with no history
 * under it (a reload, a reopened PWA) the header Back climbs the page tree to
 * Explore in a few presses, never revisiting a page it left, and the plan
 * ⇄ calendar "Change / Done" cycle does not stack history entries.
 */

const CODE = 'LIS';
const PHONE = { width: 375, height: 812 };

const back = (page: Page) => page.getByRole('button', { name: /^Back$/ }).first();
const path = (page: Page) => new URL(page.url()).pathname;

function soon(): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + 2);
  return d.toISOString().slice(0, 10);
}

/** The first flight link on the destination page (a real, published day). */
async function firstFlight(page: Page): Promise<string> {
  await page.goto(`/to/${CODE}`);
  const link = page.locator('a[href^="/flight/"]:visible').first();
  await expect(link).toBeVisible();
  return (await link.getAttribute('href'))!.split('?')[0];
}

test.describe('Back never loops', () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

  test('a flight page with no history under it reaches Explore within 3 presses, without revisiting', async ({ page }) => {
    await seedOnboarded(page);
    const problems = await watchErrors(page);
    const flight = await firstFlight(page);
    await page.goto(flight);
    await page.reload(); // a reload keeps only the entry itself: no staged Explore underneath
    await expect(page.locator('h1')).toBeVisible();

    const seen: string[] = [];
    for (let i = 0; i < 3 && path(page) !== '/'; i++) {
      seen.push(path(page));
      await back(page).click();
      await expect.poll(() => path(page)).not.toBe(seen[seen.length - 1]);
    }
    expect(path(page)).toBe('/');
    expect(seen[0]).toBe(flight);
    expect(seen.filter(p => p === flight)).toHaveLength(1);
    expect(new Set(seen).size).toBe(seen.length);
    expect(problems).toEqual([]);
  });

  test('a deep link to a flight page backs out to its destination, then Explore', async ({ page }) => {
    await seedOnboarded(page);
    const flight = await firstFlight(page);
    await page.goto('about:blank');
    await page.goto(flight);
    await back(page).click();
    await expect.poll(() => path(page)).not.toBe(flight);
    for (let i = 0; i < 2 && path(page) !== '/'; i++) {
      await back(page).click();
      await page.waitForTimeout(300);
      expect(path(page)).not.toBe(flight);
    }
    expect(path(page)).toBe('/');
  });

  test('the Home button on a detail page goes to Explore', async ({ page }) => {
    await seedOnboarded(page);
    const flight = await firstFlight(page);
    await page.goto(flight);
    await page.getByRole('link', { name: 'Explore' }).first().click();
    await expect.poll(() => path(page)).toBe('/');
  });

  test('plan → Change → Done does not grow history, and Back reaches the destination', async ({ page }) => {
    await seedOnboarded(page);
    await page.goto(`/to/${CODE}`);
    await page.locator('[data-dates-pick]').click();
    await expect(page).toHaveURL(new RegExp(`/calendar/${CODE}`));
    const cells = page.locator('app-cal-month button.d[data-key]:not([aria-disabled])');
    await expect(cells.first()).toBeVisible();
    const keys = await cells.evaluateAll(els => els.filter(e => !!e.querySelector('.dm--solid')).map(e => e.getAttribute('data-key')!));
    const dep = keys.find(k => k >= soon())!;
    expect(dep).toBeTruthy();
    await page.locator(`app-cal-month button.d[data-key="${dep}"]`).click();
    await page.locator('footer.ft button.ui-btn').click();
    await expect(page).toHaveURL(new RegExp(`/plan/${CODE}\\?`));
    const len = await page.evaluate(() => history.length);

    for (let i = 0; i < 2; i++) {
      await page.locator('[data-change]').click();
      await expect(page).toHaveURL(new RegExp(`/calendar/${CODE}`));
      await page.locator('footer.ft button.ui-btn').click();
      await expect(page).toHaveURL(new RegExp(`/plan/${CODE}\\?`));
    }
    expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(len + 1); // at most the forward entry Back leaves behind, never one per cycle

    await back(page).click();
    await expect.poll(() => path(page)).toBe(`/to/${CODE}`);
  });

  test('Back and Forward after a reload keep the in-app Back honest (no growing history, no dead Back)', async ({ page }) => {
    await seedOnboarded(page);
    await page.goto('/');
    const dest = page.locator('a[href^="/to/"]').first();
    await expect(dest).toBeVisible();
    await dest.click();
    await expect.poll(() => path(page)).toMatch(/^\/to\//);
    const toPath = path(page);
    const flightLink = page.locator('a[href^="/flight/"]:visible').first();
    await expect(flightLink).toBeVisible();
    await flightLink.click();
    await expect.poll(() => path(page)).toMatch(/^\/flight\//);
    const flight = path(page);

    await page.reload();
    await expect(page.locator('h1')).toBeVisible();
    await page.goBack();
    await expect.poll(() => path(page)).toBe(toPath);
    await page.goForward();
    await expect.poll(() => path(page)).toBe(flight);
    const len = await page.evaluate(() => history.length);

    // In-app Back climbs the entries it knows and never writes new ones on top.
    await back(page).click();
    await expect.poll(() => path(page)).toBe(toPath);
    await back(page).click();
    await expect.poll(() => path(page)).toBe('/');
    expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(len);
    // The entries are still there, in order: Forward walks them back up.
    await page.goForward();
    await expect.poll(() => path(page)).toBe(toPath);
    await page.goForward();
    await expect.poll(() => path(page)).toBe(flight);
  });
});
