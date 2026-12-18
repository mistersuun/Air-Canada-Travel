import { expect, test, type Page } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Meet up: A (YUL) makes an invite link, B (YYZ) opens it on another page, fills their side and sees the shared
 * destinations; B's reply link gives A the same list. The clock is pinned so the dates are inside the schedules.
 */
const PHONE = { width: 375, height: 812 };
const NOW = Date.parse('2026-12-20T15:00:00Z');
test.use({ viewport: PHONE });

const real = (problems: string[]): string[] => problems.filter(p => !p.includes('Failed to load resource'));

async function fillSide(page: Page, home: string) {
  // "Plan for both on this phone" is the default; the invite-link flow is one tap away (an opened invite goes straight to it).
  // Wait for the lazy page to render either form before deciding: isVisible() does not wait.
  const home1 = page.locator('[data-meet-home]');
  await expect(home1.or(page.locator('[data-both-form]')).first()).toBeVisible();
  if (!(await home1.isVisible())) await page.click('[data-meet-mode=link]');
  await page.fill('[data-meet-home]', home);
  await page.fill('[data-meet-from]', '2027-01-11');
  await page.fill('[data-meet-to]', '2027-01-31');
  await page.fill('[data-meet-min]', '2');
  await page.fill('[data-meet-max]', '7');
  await page.selectOption('[data-meet-stops]', '0');
}

test.beforeEach(async ({ page }) => {
  await seedOnboarded(page);
  await page.clock.install({ time: NOW });
});

test('invite → open as the other person → shared destinations → reply link shows A the same list', async ({ page, context }) => {
  const problems = await watchErrors(page);
  await page.goto('/trips');
  await page.locator('[data-link-meetup]').click();
  await expect(page).toHaveURL(/\/meetup/);
  await expect(page.locator('[data-meet-title]')).toHaveText('Meet up');
  await fillSide(page, 'YUL');
  await page.click('[data-meet-submit]');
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
  await expect(b.locator('[data-meet-invited]')).toContainText('from YUL');
  await fillSide(b, 'YYZ');
  await b.click('[data-meet-submit]');
  // Both home airports fly nonstop to many of the same places; the first card is whichever ranks first, so read its code.
  const first = b.locator('[data-meet-card]').first();
  await expect(first).toBeVisible();
  const dest = (await first.getAttribute('data-dest'))!;
  expect(dest).toMatch(/^[A-Z]{3}$/);
  const lhr = b.locator(`[data-meet-card][data-dest=${dest}]`);
  await expect(b.locator('[data-meet-count]')).toContainText('Showing');
  await expect(b.locator('[data-meet-eligibility]')).toContainText('employee travel site');
  const reply = await b.locator('[data-meet-reply-card] [data-meet-link]').inputValue();

  await lhr.click();
  await expect(b).toHaveURL(new RegExp(`to=${dest}`));
  await expect(b.locator('[data-meet-title]')).toContainText(dest);
  const cols = b.locator('[data-meet-window]').first().locator('[data-col]');
  await expect(cols).toHaveCount(2);
  await expect(cols.nth(0)).toContainText(/AC\s?\d+/);
  await expect(cols.nth(1)).toContainText(/AC\s?\d+/);
  await expect(b.locator('[data-add-trip]').first()).toBeVisible();
  await b.goBack();
  await expect(b.locator(`[data-meet-card][data-dest=${dest}]`)).toBeVisible();

  // A opens the reply link on the first page and sees both sides and the same destination.
  await page.goto(reply);
  await expect(page.locator(`[data-meet-card][data-dest=${dest}]`)).toBeVisible();
  expect(real(problems)).toEqual([]);
});

test('at 375px the two people stack with no sideways scroll, and French reads as French', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', language: 'fr' })));
  await page.goto('/meetup');
  await expect(page.locator('[data-meet-title]')).toHaveText('Rencontre');
  await fillSide(page, 'YUL');
  await page.click('[data-meet-submit]');
  const link = await page.locator('[data-meet-invite] [data-meet-link]').inputValue();
  await expect(page.locator('[data-meet-warn]')).toContainText('Toute personne qui a ce lien');
  const b = await context.newPage();
  await b.clock.install({ time: NOW });
  await b.goto(link);
  await fillSide(b, 'YYZ');
  await b.click('[data-meet-submit]');
  await b.locator('[data-meet-card]').first().click();
  const cols = b.locator('[data-meet-window]').first().locator('[data-col]');
  const boxes = [await cols.nth(0).boundingBox(), await cols.nth(1).boundingBox()];
  expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y + boxes[0]!.height - 1);
  expect(await b.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('two Air Transat people: the timed flights are listed, with the non-affiliation notice', async ({ page, context }) => {
  const problems = await watchErrors(page);
  await page.goto('/meetup');
  await fillSide(page, 'YUL');
  await page.check('[data-airline=TS]');   // one discount: a radio, so choosing Air Transat unchooses Air Canada
  await page.click('[data-meet-submit]');
  const link = await page.locator('[data-meet-invite] [data-meet-link]').inputValue();
  const b = await context.newPage();
  await b.clock.install({ time: NOW });
  await b.goto(link);
  await fillSide(b, 'YYZ');
  await b.check('[data-airline=TS]');
  await b.click('[data-meet-submit]');
  const lpa = b.locator('[data-meet-card][data-dest=LPA]');
  await expect(lpa).toBeVisible();
  await expect(b.locator('[data-meet-ts]')).toContainText('not affiliated with Air Transat');
  await lpa.click();
  await expect(b.locator('[data-col=you]').first()).toContainText('TS376');
  await expect(b.locator('[data-col=them]').first()).toContainText('TS456');
  await expect(b.locator('[data-meet-window]').first()).toContainText('Air Transat');
  expect(real(problems)).toEqual([]);
});

async function fillBoth(page: Page, h1: string, h2: string) {
  await page.fill('[data-both-home="1"]', h1);
  await page.fill('[data-both-home="2"]', h2);
  await page.fill('[data-meet-from]', '2027-01-11');
  await page.fill('[data-meet-to]', '2027-01-31');
  await page.fill('[data-meet-min]', '2');
  await page.fill('[data-meet-max]', '7');
  await page.selectOption('[data-meet-stops]', '0');
}

test('plan for both on this phone: no link, shared places, names, reload keeps the form, add to trips is my side only', async ({ page }) => {
  const problems = await watchErrors(page);
  await page.goto('/meetup');
  await expect(page.locator('[data-meet-mode=both]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-both-form]')).toBeVisible();
  await page.fill('[data-both-name="1"]', 'Alex');
  await page.fill('[data-both-name="2"]', 'Sam');
  await fillBoth(page, 'YUL', 'YYZ');
  // The form survives a reload in this tab.
  await page.reload();
  await expect(page.locator('[data-both-home="2"]')).toHaveValue('YYZ');
  await expect(page.locator('[data-both-name="1"]')).toHaveValue('Alex');
  await page.click('[data-both-submit]');
  const first = page.locator('[data-meet-card]').first();
  await expect(first).toBeVisible();
  await expect(page.locator('[data-meet-link]')).toHaveCount(0);
  await expect(page.locator('[data-meet-summary]')).toContainText('Alex (you): YUL');
  await expect(page.locator('[data-meet-summary]')).toContainText('Sam: YYZ');
  await first.click();
  const cols = page.locator('[data-meet-window]').first().locator('[data-col]');
  await expect(cols).toHaveCount(2);
  await expect(cols.nth(0)).toContainText('Alex (you)');
  await expect(page.locator('[data-meet-added-note]').first()).toContainText('for Alex only');
  const boxes = [await cols.nth(0).boundingBox(), await cols.nth(1).boundingBox()];
  expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y + boxes[0]!.height - 1);   // stacked at 375px
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator('[data-add-trip]').first().click();
  await expect(page).toHaveURL(/\/trips\//);
  expect(real(problems)).toEqual([]);
});

test('plan for both in French', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', language: 'fr' })));
  await page.goto('/meetup');
  await expect(page.locator('[data-meet-mode=both]')).toContainText('Planifier pour les deux sur ce téléphone');
  await fillBoth(page, 'YUL', 'YYZ');
  await page.click('[data-both-submit]');
  await expect(page.locator('[data-meet-card]').first()).toBeVisible();
  await expect(page.locator('[data-meet-summary]')).toContainText('Vous\u00a0: YUL');
});
