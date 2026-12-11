import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { resetScheduleSource, setScheduleSource } from '../../data/schedule-index';
import { rec, route } from '../../data/testing/schedule-fixtures';
import { setLocale } from '../../i18n/locale';
import { AIRPORTS_FETCH } from '../../places/airport-index.service';
import { CITIES_FETCH } from '../../places/city-index.service';
import { FIXTURE_AIRPORTS_FILE } from '../../places/testing/airports-fixture';
import { FIXTURE_CITIES_FILE } from '../../places/testing/cities-fixture';
import { AppStateService, NOW } from '../../state/app-state.service';
import { PREFS_STORAGE } from '../../state/prefs.service';
import { MemoryStorage } from '../../state/testing';
import { installPartners, type PartnerRow } from '../../planner/partners';
import { PARTNERS_FETCH } from '../../planner/partners.service';
import { resetRouteMemo } from '../../planner/route-finder';
import { SearchCardComponent } from './search-card.component';

/** Wed Oct 7 2026, 08:00 in Montréal. */
const CLOCK = Date.parse('2026-10-07T12:00:00Z');

let partnerRows: PartnerRow[] = [];

async function setup(
  hub = 'YUL', cities: () => Promise<unknown> = async () => FIXTURE_CITIES_FILE, expand = true,
  partnersFetch: () => Promise<unknown> = async () => ({ v: 1, rows: partnerRows }),
) {
  const storage = new MemoryStorage();
  storage.setItem('ac.prefs.v1', JSON.stringify({ hub }));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), { provide: PREFS_STORAGE, useValue: storage }, { provide: NOW, useValue: () => CLOCK },
      { provide: AIRPORTS_FETCH, useValue: async () => FIXTURE_AIRPORTS_FILE },
      { provide: CITIES_FETCH, useValue: cities },
      { provide: PARTNERS_FETCH, useValue: partnersFetch },
    ],
  });
  const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  TestBed.inject(AppStateService);
  const fixture = TestBed.createComponent(SearchCardComponent);
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await settle();
  if (expand) {
    el.querySelector<HTMLButtonElement>('[data-search-open]')!.click();
    await settle();
  }
  const field = (role: 'from' | 'to') => el.querySelector<HTMLInputElement>(`input[data-field=${role}]`)!;
  /** Types in a field and picks the first row with Enter. */
  const choose = async (role: 'from' | 'to', text: string) => {
    const input = field(role);
    input.dispatchEvent(new FocusEvent('focus'));
    await settle();
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await settle();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await settle();
  };
  const setDate = async (sel: string, v: string) => {
    const i = el.querySelector<HTMLInputElement>(sel)!;
    i.value = v;
    i.dispatchEvent(new Event('input'));
    await settle();
  };
  const search = async () => {
    el.querySelector<HTMLButtonElement>('[data-search-go]')!.click();
    await new Promise(r => setTimeout(r, 5));
    await settle();
  };
  const state = TestBed.inject(AppStateService);
  return { fixture, el, nav, state, field, choose, setDate, search, settle };
}

/** YKF (Kitchener) is the one non-hub airport here with Air Canada schedules; YHU has none. */
beforeEach(() => {
  setLocale('en');
  setScheduleSource([
    route('YKF', 'YYZ', rec('AC8000', '08:00', '09:00', '2026-09-01', '2027-12-03')),
    route('LIS', 'YUL', rec('AC835', '07:10', '09:10', '2026-09-01', '2027-12-03')),
    route('YUL', 'YYZ', rec('AC400', '07:00', '08:20', '2026-09-01', '2027-12-03')),
    route('YYZ', 'DXB', rec('AC56', '10:00', '06:30', '2026-09-01', '2027-12-03')),
  ], { generatedAt: '2026-10-01T06:00:00Z', coverageFrom: '2026-09-01', coverageTo: '2027-12-03', hubToHub: true });
});
afterEach(() => {
  resetScheduleSource();
  installPartners(null);
  resetRouteMemo();
  partnerRows = [];
});

const EK705 = (checked: string): PartnerRow => ({
  carrier: 'EK', carrierName: 'Emirates', alliance: 'none', no: 'EK705', from: 'DXB', to: 'SEZ', days: '123456', dep: '02:40', arr: '07:05', arrDay: 0,
  source: { name: 'FlightStats', url: 'https://www.flightstats.com/v2/flight-tracker/EK/705' }, checked, confidence: 'medium',
});

describe('SearchCardComponent', () => {
  it('is one summary row until tapped, then opens its fields', async () => {
    const { el, settle, field } = await setup('YUL', undefined, false);
    expect(el.querySelector('input')).toBeNull();
    const row = el.querySelector<HTMLButtonElement>('[data-search-open]')!;
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('[data-search-summary]')!.textContent).toBe('YUL · Where to? · Dates');
    row.click();
    await settle();
    expect(field('from').value).toBe('YUL · Montréal');
    el.querySelector<HTMLButtonElement>('[data-search-close]')!.click();
    await settle();
    expect(el.querySelector('input')).toBeNull();
  });

  it('keeps From, To and dates when it is rebuilt (Back from a result)', async () => {
    const a = await setup();
    await a.choose('to', 'lisbon');
    await a.setDate('[data-dep]', '2026-11-10');
    await a.setDate('[data-ret]', '2026-11-17');
    a.el.querySelector<HTMLButtonElement>('[data-search-close]')!.click();
    await a.settle();
    expect(a.el.querySelector('[data-search-summary]')!.textContent).toBe('YUL · LIS · Nov 10 – Nov 17');
    a.fixture.destroy();
    const again = TestBed.createComponent(SearchCardComponent);
    again.detectChanges();
    const el2 = again.nativeElement as HTMLElement;
    expect(el2.querySelector('[data-search-summary]')!.textContent).toBe('YUL · LIS · Nov 10 – Nov 17');
    el2.querySelector<HTMLButtonElement>('[data-search-open]')!.click();
    again.detectChanges();
    expect(el2.querySelector<HTMLInputElement>('[data-dep]')!.value).toBe('2026-11-10');
    expect(el2.querySelector<HTMLInputElement>('input[data-field=to]')!.value).toBe('LIS · Lisbon');
  });

  it('searches from the From hub: it becomes the hub of the visit and the URL carries it', async () => {
    const { choose, search, nav, state, field } = await setup();
    await choose('from', 'yvr');
    await choose('to', 'lisbon');
    await search();
    expect(state.hub()).toBe('YVR');
    expect(nav).toHaveBeenCalledWith(['/to', 'LIS'], { queryParams: { from: 'YVR' } });
    expect(field).toBeDefined();
  });

  it('a hub as To opens the results page (today when no date is set)', async () => {
    const { choose, search, nav, el, settle } = await setup();
    await choose('to', 'yvr');
    await search();
    expect(el.querySelector('[data-search-error]')).toBeNull();
    expect(nav).toHaveBeenCalledWith(['/search', 'YUL', 'YVR'], { queryParams: expect.objectContaining({ dep: '2026-10-07' }) });
    nav.mockClear();
    el.querySelector<HTMLButtonElement>('[data-search-open]')!.click();
    await settle();
    await choose('from', 'kitchener');
    await choose('to', 'yul');
    await search();
    expect(nav).toHaveBeenCalledWith(['/search', 'YKF', 'YUL'], { queryParams: expect.objectContaining({ dep: '2026-10-07' }) });
  });

  it('from an airport Air Canada flies to, a hub opens the results page with the dates', async () => {
    const { choose, setDate, search, nav } = await setup();
    await choose('from', 'lisbon');
    await choose('to', 'yul');
    await setDate('[data-dep]', '2026-11-10');
    await setDate('[data-ret]', '2026-11-17');
    await search();
    const [cmd, extras] = nav.mock.calls[0] as [string[], { queryParams: Record<string, string> }];
    expect(cmd).toEqual(['/search', 'LIS', 'YUL']);
    expect(extras.queryParams).toMatchObject({ dep: '2026-11-10', ret: '2026-11-17' });
  });

  it('Seychelles: a partner routing that day opens the results; none keeps Reach', async () => {
    partnerRows = [EK705('2026-12-10')];
    const a = await setup();
    await a.choose('to', 'sez');
    await a.setDate('[data-dep]', '2026-12-14');
    await a.setDate('[data-ret]', '');
    await a.search();
    expect(a.nav).toHaveBeenCalledWith(['/search', 'YUL', 'SEZ'], { queryParams: expect.objectContaining({ dep: '2026-12-14' }) });
    a.nav.mockClear();
    a.el.querySelector<HTMLButtonElement>('[data-search-open]')!.click();
    await a.settle();
    // A day outside the 90 days the times apply to: no partner leg, so Reach.
    await a.setDate('[data-dep]', '2027-03-20');
    await a.search();
    expect(a.nav.mock.calls[0][0][0]).toBe('/reach');
    expect(a.nav.mock.calls[0][0][1]).toBe('gn-241131');
  });

  it('Seychelles without dates looks two weeks ahead for a partner routing', async () => {
    partnerRows = [EK705('2026-10-01')];
    const a = await setup();
    await a.choose('to', 'sez');
    await a.setDate('[data-ret]', '');
    await a.search();
    expect(a.nav).toHaveBeenCalledWith(['/search', 'YUL', 'SEZ'], { queryParams: expect.objectContaining({ dep: '2026-10-07' }) });
  });

  it('Seychelles without dates sends the first day that has a routing, not today', async () => {
    // Sundays only: Air Canada's Friday AC400 + AC56 lands in Dubai Saturday, EK705 leaves Sunday 02:40.
    partnerRows = [{ ...EK705('2026-10-01'), days: '7' }];
    const a = await setup();
    await a.choose('to', 'sez');
    await a.setDate('[data-ret]', '');
    await a.search();
    expect(a.nav).toHaveBeenCalledWith(['/search', 'YUL', 'SEZ'], { queryParams: expect.objectContaining({ dep: '2026-10-09' }) });
  });

  it('Go is disabled while partners.json loads, ignores a second press, and opens the results when it is in', async () => {
    partnerRows = [EK705('2026-10-01')];
    let release!: () => void;
    const fetch = vi.fn(() => new Promise<unknown>(resolve => { release = () => resolve({ v: 1, rows: partnerRows }); }));
    const a = await setup('YUL', undefined, true, fetch);
    await a.choose('to', 'sez');
    await a.setDate('[data-ret]', '');
    const go = a.el.querySelector<HTMLButtonElement>('[data-search-go]')!;
    go.click();
    await a.settle();
    expect(go.disabled).toBe(true);
    expect(go.getAttribute('aria-busy')).toBe('true');
    go.click();
    a.fixture.componentInstance['search']();
    await a.settle();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(a.nav).not.toHaveBeenCalled();
    release();
    await new Promise(r => setTimeout(r, 5));
    await a.settle();
    expect(a.nav).toHaveBeenCalledTimes(1);
    expect(a.nav.mock.calls[0][0]).toEqual(['/search', 'YUL', 'SEZ']);
  });

  it('Go waits at most 4 seconds for partners.json, then falls back to Reach', async () => {
    const a = await setup('YUL', undefined, true, () => new Promise<unknown>(() => {}));
    await a.choose('to', 'sez');
    await a.setDate('[data-dep]', '2026-12-14');
    await a.setDate('[data-ret]', '');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      a.el.querySelector<HTMLButtonElement>('[data-search-go]')!.click();
      await vi.advanceTimersByTimeAsync(3900);
      expect(a.nav).not.toHaveBeenCalled();
      expect(a.el.querySelector<HTMLButtonElement>('[data-search-go]')!.disabled).toBe(true);
      await vi.advanceTimersByTimeAsync(200);
    } finally {
      vi.useRealTimers();
    }
    await new Promise(r => setTimeout(r, 5));
    await a.settle();
    expect(a.nav.mock.calls[0][0][0]).toBe('/reach');
  });

  it('Seychelles keeps Reach when no partner file is available', async () => {
    const a = await setup();
    await a.choose('to', 'sez');
    await a.setDate('[data-dep]', '2026-12-14');
    await a.setDate('[data-ret]', '');
    await a.search();
    expect(a.nav.mock.calls[0][0][0]).toBe('/reach');
  });

  it('says what is wrong with the dates', async () => {
    const { choose, setDate, search, nav, el, settle } = await setup();
    await choose('to', 'lisbon');
    const err = () => el.querySelector('[data-search-error]')?.textContent ?? '';
    await setDate('[data-dep]', '2026-10-01');
    await search();
    expect(err()).toContain('The departure date is in the past. Choose Oct 7, 2026 or later.');
    await setDate('[data-dep]', '');
    await setDate('[data-ret]', '2026-11-17');
    await search();
    expect(err()).toContain('Add a departure date');
    await setDate('[data-dep]', '2027-12-30');
    await setDate('[data-ret]', '');
    await search();
    expect(err()).toContain('Schedules are published to Dec 3, 2027.');
    await setDate('[data-dep]', '2026-11-10');
    el.querySelector<HTMLInputElement>('[data-ret]')!.value = '2026-11-05';
    el.querySelector<HTMLInputElement>('[data-ret]')!.dispatchEvent(new Event('input'));
    await settle();
    await search();
    expect(err()).toContain('The return date must be after the departure date.');
    expect(nav).not.toHaveBeenCalled();
  });

  it('starts From at the current hub, with an empty To and a round trip', async () => {
    const { field, el } = await setup('YYZ');
    expect(field('from').value).toBe('YYZ · Toronto');
    expect(field('to').value).toBe('');
    expect(el.querySelector('[data-ret]')).not.toBeNull();
    expect(el.querySelector('[data-nearest-hub]')).toBeNull();
    expect(el.querySelector('[data-pick-calendar]')).toBeNull();
  });

  it('swaps From and To', async () => {
    const { field, choose, el, settle } = await setup();
    await choose('to', 'lisbon');
    expect(field('to').value).toBe('LIS · Lisbon');
    el.querySelector<HTMLButtonElement>('[data-swap]')!.click();
    await settle();
    expect(field('from').value).toBe('LIS · Lisbon');
    expect(field('to').value).toBe('YUL · Montréal');
  });

  it('YUL to LIS with dates goes to /plan/LIS with from, dep and ret', async () => {
    const { choose, setDate, search, nav, el } = await setup();
    await choose('to', 'lisbon');
    await setDate('[data-dep]', '2026-11-10');
    await setDate('[data-ret]', '2026-11-17');
    expect(el.querySelector('[data-pick-calendar]')!.getAttribute('href')).toContain('/calendar/LIS');
    await search();
    expect(nav).toHaveBeenCalledWith(['/plan', 'LIS'], { queryParams: { from: 'YUL', dep: '2026-11-10', ret: '2026-11-17' } });
  });

  it('one way keeps no return date; a return that is not after the departure is cleared', async () => {
    const { choose, setDate, search, nav, el, settle } = await setup();
    await choose('to', 'lisbon');
    await setDate('[data-dep]', '2026-11-10');
    await setDate('[data-ret]', '2026-11-17');
    await setDate('[data-dep]', '2026-11-20');
    expect(el.querySelector<HTMLInputElement>('[data-ret]')!.value).toBe('');
    await setDate('[data-ret]', '2026-11-25');
    el.querySelectorAll<HTMLButtonElement>('app-seg button')[1].click();
    await settle();
    expect(el.querySelector('[data-ret]')).toBeNull();
    await search();
    expect(nav).toHaveBeenCalledWith(['/plan', 'LIS'], { queryParams: { from: 'YUL', dep: '2026-11-20' } });
  });

  it('without dates goes to the destination page', async () => {
    const { choose, search, nav } = await setup();
    await choose('to', 'lisbon');
    await search();
    expect(nav).toHaveBeenCalledWith(['/to', 'LIS'], { queryParams: { from: 'YUL' } });
  });

  it('a From that is not a hub opens the results page from that airport, with no nearest-hub line', async () => {
    const { choose, search, nav, el } = await setup();
    await choose('from', 'kitchener');
    await choose('to', 'lisbon');
    expect(el.querySelector('[data-nearest-hub]')).toBeNull();
    await search();
    expect(nav).toHaveBeenCalledWith(['/search', 'YKF', 'LIS'], { queryParams: expect.objectContaining({ dep: expect.any(String) }) });
  });

  it('to an airport the route finder does not reach, a From that is not a hub is replaced by the nearest hub for Reach, with a line', async () => {
    const { choose, search, nav, el } = await setup();
    await choose('from', 'kitchener');
    await choose('to', 'sez');
    expect(el.querySelector('[data-nearest-hub]')!.textContent).toContain('From YKF (Kitchener, Canada): nearest Air Canada hub is Toronto');
    await search();
    expect(nav).toHaveBeenCalledWith(['/reach', 'gn-241131'], { queryParams: { hub: 'YYZ' } });
  });

  it('says it in French', async () => {
    setLocale('fr');
    const { choose, el } = await setup();
    await choose('from', 'kitchener');
    await choose('to', 'sez');
    expect(el.querySelector('[data-nearest-hub]')!.textContent).toContain('la plaque tournante d’Air Canada la plus proche est');
    expect(el.querySelector('form')!.getAttribute('aria-label')).toBe('Rechercher des vols');
  });

  it('an airport Air Canada does not fly to goes to Reach for the city it serves, carrying the dates', async () => {
    const { choose, setDate, search, nav } = await setup();
    await choose('to', 'sez');
    await setDate('[data-dep]', '2026-11-10');
    await setDate('[data-ret]', '2026-11-17');
    await search();
    expect(nav).toHaveBeenCalledWith(['/reach', 'gn-241131'], { queryParams: { hub: 'YUL', dep: '2026-11-10', home: '2026-11-17T22:00' } });
  });

  it('Reach without dates carries only the hub', async () => {
    const { choose, search, nav } = await setup();
    await choose('to', 'seychelles');
    await search();
    expect(nav).toHaveBeenCalledWith(['/reach', 'gn-241131'], { queryParams: { hub: 'YUL' } });
  });

  it('says so when no city is near the airport or the city index cannot load', async () => {
    const a = await setup();
    await a.choose('to', 'zzz');
    await a.search();
    expect(a.nav).not.toHaveBeenCalled();
    expect(a.el.querySelector('[data-search-error]')!.textContent).toContain('No city record found near ZZZ');
    TestBed.resetTestingModule();
    const b = await setup('YUL', async () => { throw new Error('offline'); });
    await b.choose('to', 'sez');
    await b.search();
    expect(b.nav).not.toHaveBeenCalled();
    expect(b.el.querySelector('[data-search-error]')).not.toBeNull();
  });

  it('refuses an empty To and the same airport twice; a To that is the nearest hub is a search like any other', async () => {
    const { choose, search, nav, el, field } = await setup();
    await search();
    expect(el.querySelector('[data-search-error]')!.textContent).toContain('Choose where to go.');
    await choose('to', 'yul');
    await search();
    expect(el.querySelector('[data-search-error]')!.textContent).toContain('Choose two different airports.');
    expect(nav).not.toHaveBeenCalled();
    await choose('from', 'saint-hubert');
    expect(field('from').value).toContain('YHU');
    await search();
    expect(el.querySelector('[data-search-error]')!.textContent).toContain('The nearest Air Canada hub to');
    expect(nav).not.toHaveBeenCalled();
  });

  it('a From that is not a hub and has no schedules is searched from the nearest hub, with a line saying so', async () => {
    const { choose, search, nav, el, field, settle } = await setup();
    await choose('from', 'saint-hubert');
    expect(field('from').value).toContain('YHU');
    await choose('to', 'lisbon');
    expect(el.querySelector('[data-nearest-hub]')!.textContent).toContain('From YHU (');
    expect(el.querySelector('[data-nearest-hub]')!.textContent).toContain('no Air Canada schedules from this airport in our data; showing from the nearest hub, Montréal (YUL)');
    await search();
    expect(nav).toHaveBeenCalledWith(['/to', 'LIS'], { queryParams: { from: 'YUL' } });
    nav.mockClear();
    el.querySelector<HTMLButtonElement>('[data-search-open]')!.click();
    await settle();
    await choose('from', 'kitchener');
    await choose('to', 'vancouver');
    await search();
    expect(nav).toHaveBeenCalledWith(['/search', 'YKF', 'YVR'], { queryParams: expect.objectContaining({ dep: '2026-10-07' }) });
  });
});
