import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { resetScheduleSource, setScheduleSource } from '../data/schedule-index';
import { rec, route } from '../data/testing/schedule-fixtures';
import { setLocale } from '../i18n/locale';
import { AIRPORTS_FETCH } from '../places/airport-index.service';
import { FIXTURE_AIRPORTS_FILE } from '../places/testing/airports-fixture';
import { TRANSAT_FETCH } from '../planner/transat.service';
import { NOW } from '../state/app-state.service';
import { PREFS_STORAGE, PrefsService } from '../state/prefs.service';
import { MemoryStorage } from '../state/testing';
import { AirlineComparePage } from './compare.page';

const CLOCK = Date.parse('2027-01-04T15:00:00Z');
const TS_ROWS = [
  { from: 'YUL', to: 'LIS', days: '17', validFrom: '2026-12-12', validTo: '2027-04-30', flight: 'TS500', dep: '19:00', arr: '06:55', arrDay: 1, source: 'https://example.com/lis', checked: '2026-12-17', confidence: 'timed' },
  { from: 'YUL', to: 'LIS', days: '3', validFrom: '2026-12-12', validTo: '2027-04-30', validToInferred: true, source: 'https://example.com/lis2', checked: '2026-12-17', confidence: 'pattern' },
  { from: 'YUL', to: 'AUA', validFrom: '2026-12-12', validTo: '2027-03-27', validFromInferred: true, source: 'https://example.com/aua', checked: '2026-12-17', confidence: 'route' },
];

async function settle(f: { detectChanges(): void; whenStable(): Promise<unknown> }) {
  for (let i = 0; i < 4; i++) { await f.whenStable(); f.detectChanges(); }
}

async function render(inputs: { code: string; from?: string; date?: string }, ts: () => Promise<unknown> = async () => ({ v: 1, rows: TS_ROWS }), prefs: object = {}) {
  const storage = new MemoryStorage();
  storage.setItem('ac.prefs.v1', JSON.stringify(prefs));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), { provide: PREFS_STORAGE, useValue: storage }, { provide: NOW, useValue: () => CLOCK },
      { provide: AIRPORTS_FETCH, useValue: async () => FIXTURE_AIRPORTS_FILE }, { provide: TRANSAT_FETCH, useValue: ts },
    ],
  });
  const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const f = TestBed.createComponent(AirlineComparePage);
  for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
  f.detectChanges();
  await settle(f);
  return { f, el: f.nativeElement as HTMLElement, nav };
}
const q = (el: HTMLElement, s: string) => el.querySelector<HTMLElement>(s)!;
const all = (el: HTMLElement, s: string) => [...el.querySelectorAll<HTMLElement>(s)];

beforeEach(() => setScheduleSource([
  route('YUL', 'LIS', rec('AC880', '21:00', '09:00', '2027-01-01', '2027-03-31', 'Mon,Wed'), rec('AC882', '18:00', '06:00', '2027-01-01', '2027-03-31', 'Fri')),
]));
afterEach(() => { resetScheduleSource(); setLocale('en'); });

describe('AirlineComparePage', () => {
  it('shows Air Canada and Air Transat in two separate labelled sections, weekly patterns with no date', async () => {
    const { el } = await render({ code: 'LIS', from: 'YUL' });
    const ac = q(el, '[data-side=AC]'), ts = q(el, '[data-side=TS]');
    expect(ac.querySelector('h3')!.textContent).toContain('Air Canada');
    expect(ts.querySelector('h3')!.textContent).toContain('Air Transat');
    expect(ac.textContent).toContain('AC880');
    expect(ac.textContent).toContain('Mon, Wed');
    expect(ac.textContent).not.toContain('TS500');
    expect(ts.textContent).toContain('TS500');
    expect(ts.textContent).not.toContain('AC880');
    expect(q(el, '[data-compare-mode]').textContent).toContain('Weekly patterns');
    expect(q(el, '[data-compare-apart]').textContent).toContain('never combined');
  });

  it('Air Transat rows carry the confidence label, the source, the checked date and the not-affiliated notice; inferred dates are flagged', async () => {
    const { el } = await render({ code: 'LIS', from: 'YUL' });
    const rows = all(q(el, '[data-side=TS]'), '[data-compare-row]');
    expect(rows.map(r => r.getAttribute('data-conf'))).toEqual(['timed', 'pattern']);
    expect(rows[0].textContent).toContain('Flight and times published');
    expect(rows[0].textContent).toContain('Checked');
    expect(rows[0].querySelector('a')!.getAttribute('href')).toBe('https://example.com/lis');
    expect(rows[1].textContent).toContain('times not published');
    expect(rows[1].textContent).toContain('season end not published');   // validToInferred
    expect(q(el, '[data-side=TS] [data-compare-notice]').textContent).toContain('not affiliated with Air Transat');
  });

  it('with a date lists only the flights that day on each side (2027-01-11 is a Monday)', async () => {
    const { el } = await render({ code: 'LIS', from: 'YUL', date: '2027-01-11' });
    expect(q(el, '[data-compare-mode]').textContent).toContain('Flights on');
    expect(q(el, '[data-side=AC]').textContent).toContain('AC880');
    expect(q(el, '[data-side=AC]').textContent).not.toContain('AC882');
    expect(q(el, '[data-side=TS]').textContent).toContain('TS500');       // days 1 and 7
    expect(all(el, '[data-side=TS] [data-compare-row]')).toHaveLength(1);  // the Wednesday pattern is not that day
  });

  it('a long Air Canada list shows the first six patterns and the rest on request', async () => {
    setScheduleSource([route('YUL', 'LIS', ...[1, 2, 3, 4, 5, 6, 7, 8].map(n => rec(`AC${800 + n}`, `0${n}:00`, '12:00', '2027-01-01', '2027-03-31', 'Mon')))]);
    const { el, f } = await render({ code: 'LIS', from: 'YUL' });
    expect(all(el, '[data-side=AC] [data-compare-row]')).toHaveLength(6);
    q(el, '[data-compare-more]').click();
    await settle(f);
    expect(all(el, '[data-side=AC] [data-compare-row]')).toHaveLength(8);
  });

  it('says plainly when one side has nothing, and still shows the other', async () => {
    const { el } = await render({ code: 'AUA', from: 'YUL' });
    expect(q(el, '[data-compare-none=AC]').textContent).toContain('No Air Canada nonstop on this route in the published schedule');
    expect(q(el, '[data-side=TS] [data-compare-row]').getAttribute('data-conf')).toBe('route');
    TestBed.resetTestingModule();
    const b = await render({ code: 'FAO', from: 'YUL' });
    expect(q(b.el, '[data-compare-none=TS]').textContent).toContain('No Air Transat nonstop on this route in the published data');
    expect(b.el.querySelector('[data-compare-none=AC]')).not.toBeNull();
  });

  it('a date outside the Air Canada schedule says so rather than "no flight"', async () => {
    const { el } = await render({ code: 'LIS', from: 'YUL', date: '2029-01-01' });
    expect(q(el, '[data-compare-none=AC]').textContent).toContain('not published schedules for that date');
    expect(q(el, '[data-compare-none=TS]').textContent).toContain('No Air Transat nonstop that day in the published data');
  });

  it('a failed Air Transat load says so on that side only and offers a retry', async () => {
    const { el } = await render({ code: 'LIS', from: 'YUL' }, async () => { throw new Error('offline'); });
    expect(q(el, '[data-compare-ts-failed]')).toBeTruthy();
    expect(q(el, '[data-compare-retry]')).toBeTruthy();
    expect(q(el, '[data-side=AC]').textContent).toContain('AC880');
  });

  it('never changes My discount, whichever airline it is', async () => {
    const { f } = await render({ code: 'LIS', from: 'YUL' }, undefined, { benefitAirlines: ['AC'] });
    expect(TestBed.inject(PrefsService).prefs().benefitAirlines).toEqual(['AC']);
    TestBed.resetTestingModule();
    const b = await render({ code: 'LIS', from: 'YUL' }, undefined, { benefitAirlines: ['TS'] });
    expect(TestBed.inject(PrefsService).prefs().benefitAirlines).toEqual(['TS']);
    expect(q(b.el, '[data-side=AC]').textContent).toContain('AC880');   // both shown, whatever the discount
    expect(f).toBeTruthy();
  });

  it('changing the date or the origin updates the URL query, and clearing the date goes back to weekly patterns', async () => {
    const { el, nav } = await render({ code: 'LIS', from: 'YUL', date: '2027-01-11' });
    const d = q(el, '[data-compare-date]') as HTMLInputElement;
    d.value = '2027-01-15'; d.dispatchEvent(new Event('change'));
    expect(nav).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { date: '2027-01-15' }, queryParamsHandling: 'merge' }));
    q(el, '[data-compare-clear]').click();
    expect(nav).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { date: null } }));
    const fr = q(el, '[data-compare-from]') as HTMLInputElement;
    fr.value = 'yyz'; fr.dispatchEvent(new Event('change'));
    expect(nav).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { from: 'YYZ' } }));
  });

  it('is in French with the no-break space before the colon', async () => {
    setLocale('fr');
    const { el } = await render({ code: 'LIS', from: 'YUL' });
    expect(q(el, '[data-compare-title]').textContent).toContain('Comparer les compagnies');
    expect(q(el, '[data-compare-weekly]').textContent).toContain('hebdomadaires\u00a0:');
    expect(q(el, '[data-side=TS]').textContent).toContain('Vol et heures publiés');
  });
});
