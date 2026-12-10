import { expect, test, type Page } from '@playwright/test';
import { seedOnboarded, watchErrors } from './helpers';

/**
 * Home's From / To / Dates search at phone width: airport-code and country
 * search, and the routing of Search (a destination Air Canada flies to goes to
 * the round trip planner with the dates).
 */

const PHONE = { width: 375, height: 812 };

function addDaysKey(key: string, n: number): string {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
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

  test('an airport Air Canada does not fly to opens Reach', async ({ page }) => {
    await seedOnboarded(page);
    await page.goto('/');
    await typeIn(page, 'to', 'sez');
    await page.locator('input[data-field="to"]').press('Enter');
    await page.locator('[data-search-go]').click();
    await expect(page).toHaveURL(/\/reach\/gn-\d+/);
  });
});
