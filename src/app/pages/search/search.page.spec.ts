import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { resetScheduleSource, setScheduleSource, type SchedulesMeta } from '../../data/schedule-index';
import { rec, route } from '../../data/testing/schedule-fixtures';
import { setLocale } from '../../i18n/locale';
import { AIRPORTS_FETCH } from '../../places/airport-index.service';
import { FIXTURE_AIRPORTS_FILE } from '../../places/testing/airports-fixture';
import { resetRouteMemo, routeItinerary, toRouteLeg } from '../../planner/route-finder';
import { AppStateService, NOW } from '../../state/app-state.service';
import { PREFS_STORAGE } from '../../state/prefs.service';
import { MemoryStorage } from '../../state/testing';
import { estimatedInstance } from '../../utils/connections';
import {
  anyPartner, cardOf, carrierName, dayCounts, emptyView, legLink, nearestDays, readSearch, routeOptionsFor, searchParams,
} from './search-model';
import { SearchPage } from './search.page';

/**
 * A small world, autumn 2026 (Thursday Nov 19 is the search day):
 * YUL→YVR AC301 06:30 daily; YUL→YYZ AC401 07:00 and YYZ→YVR AC101 10:00
 * daily (a connection); LIS→YUL AC835 Mon–Sat; YVR→YUL AC300 daily;
 * YUL→LIS AC834 on Mon/Wed/Fri only.
 */
const ROUTES = [
  route('YUL', 'YVR', rec('AC301', '06:30', '09:05', '2026-09-01', '2027-03-28')),
  route('YUL', 'YYZ', rec('AC401', '07:00', '08:20', '2026-09-01', '2027-03-28'), rec('AC403', '20:00', '21:20', '2026-09-01', '2027-03-28')),
  route('YYZ', 'YVR', rec('AC101', '10:00', '12:05', '2026-09-01', '2027-03-28'), rec('AC105', '08:30', '10:35', '2026-09-01', '2027-03-28')),
  route('YVR', 'YUL', rec('AC300', '07:00', '14:45', '2026-09-01', '2027-03-28')),
  route('LIS', 'YUL', rec('AC835', '07:10', '09:10', '2026-09-01', '2027-03-28', 'Mon,Tue,Wed,Thu,Fri,Sat')),
  route('YUL', 'LIS', rec('AC834', '22:10', '08:15', '2026-09-01', '2027-03-28', 'Mon,Wed,Fri')),
];
const META: SchedulesMeta = { generatedAt: '2026-11-01T06:00:00Z', coverageFrom: '2026-09-01', coverageTo: '2027-03-28', hubToHub: true };
/** Sat Nov 14 2026, 10:00 in Montréal. */
const CLOCK = Date.parse('2026-11-14T15:00:00Z');
const TODAY = '2026-11-14';
const DAY = '2026-11-19';
const label = (k: string) => k;

beforeEach(() => {
  setScheduleSource(ROUTES, META);
  resetRouteMemo();
});
afterEach(() => {
  resetScheduleSource();
  resetRouteMemo();
});

describe('search model', () => {
  it('reads the query: codes, a dep (else today), a ret after it, a known sort', () => {
    expect(readSearch('yul', 'yvr', { dep: DAY, ret: '2026-11-22', sort: 'legs' }, TODAY))
      .toEqual({ from: 'YUL', to: 'YVR', dep: DAY, ret: '2026-11-22', sort: 'legs' });
    expect(readSearch('YUL', 'YVR', { dep: 'nope', ret: DAY, sort: 'price' }, TODAY))
      .toEqual({ from: 'YUL', to: 'YVR', dep: TODAY, ret: DAY, sort: 'arrival' });
    expect(readSearch('YUL', 'YVR', { dep: DAY, ret: DAY }, TODAY)!.ret).toBeNull();
    expect(readSearch('YUL', 'YUL', {}, TODAY)).toBeNull();
    expect(readSearch('YU', 'YVR', {}, TODAY)).toBeNull();
    expect(readSearch(undefined, 'YVR', {}, TODAY)).toBeNull();
    expect(searchParams({ dep: DAY, ret: null, sort: 'arrival' })).toEqual({ dep: DAY });
    expect(searchParams({ dep: DAY, ret: '2026-11-22', sort: 'partner' })).toEqual({ dep: DAY, ret: '2026-11-22', sort: 'partner' });
  });

  it('turns the Settings into engine options: the minutes above 60 are a standby buffer', () => {
    expect(routeOptionsFor({})).toEqual({ standbyBuffer: 0, maxLayover: undefined, allowOvernight: false });
    expect(routeOptionsFor({ minConnect: 90, maxLayover: 480, allowOvernight: true })).toEqual({ standbyBuffer: 30, maxLayover: 480, allowOvernight: true });
    expect(routeOptionsFor({ minConnect: 45 }).standbyBuffer).toBe(0);
  });

  it('counts itineraries per day, and says why a day is closed', () => {
    const counts = dayCounts('YUL', 'LIS', ['2026-11-13', '2026-11-18', '2026-11-19', '2027-04-01'], {}, {
      today: TODAY, coverage: { from: '2026-09-01', to: '2027-03-28', generatedAt: null, hub: null }, loading: false, fmt: '24h',
    });
    expect(counts.map(c => c.state)).toEqual(['past', 'ok', 'none', 'unpublished']);
    expect(counts[1]).toMatchObject({ total: 1, direct: 1, connecting: 0, first: '22:10' });
    const loading = dayCounts('YUL', 'LIS', [DAY], {}, { today: TODAY, coverage: null, loading: true, fmt: '24h' });
    expect(loading[0].state).toBe('loading');
    const before = dayCounts('YVR', 'YUL', [DAY, '2026-11-20'], {}, { today: TODAY, coverage: null, loading: false, fmt: '12h', min: DAY });
    expect(before[0].state).toBe('before-dep');
    expect(before[1].first).toBe('7:00 AM');
    expect(nearestDays(counts, '2026-11-19').map(c => c.key)).toEqual(['2026-11-18']);
  });

  it('builds cards: times with +1, legs with carrier and badge, layovers, totals and facts', () => {
    const its = readSearch('YUL', 'YVR', { dep: DAY }, TODAY)!;
    expect(its).not.toBeNull();
    const leg1 = toRouteLeg({ ...estimatedInstance('YUL', 'YYZ', DAY, '20:00', 80), estimated: false, flightNumber: 'AC403', aircraft: '320' });
    const leg2 = toRouteLeg({ ...estimatedInstance('YYZ', 'YVR', '2026-11-20', '08:30', 305), estimated: false, flightNumber: 'AC105', aircraft: '789' });
    const it = routeItinerary([leg1, leg2]);
    const card = cardOf(it, '24h');
    expect(card.dep).toBe('20:00');
    expect(card.plus).toBe('+1');
    expect(card.legs.map(l => l.flight)).toEqual(['AC403', 'AC105']);
    expect(card.legs[0].carrier).toBe('Air Canada');
    expect(card.legs[0].badge).toBe('Published');
    expect(card.stops).toEqual([{ text: 'Overnight in Toronto (YYZ) · 11h10', overnight: true }]);
    expect(card.facts).toBe('2 flights · 0 partner flights');
    expect(card.total).toMatch(/^Total /);
    expect(card.aria).toContain('arrives the next day');
    // Hub to hub legs have no flight page.
    expect(card.legs[0].link).toBeNull();
  });

  it('links a hub → destination Air Canada leg to its flight page, nothing else', () => {
    const f = { ...estimatedInstance('YUL', 'LIS', DAY, '22:10', 425), estimated: false, flightNumber: 'AC834', aircraft: '333' };
    expect(legLink(toRouteLeg(f))).toEqual({ path: ['/flight', 'LIS', DAY, 'AC834'], query: { from: 'YUL' } });
    expect(legLink(toRouteLeg(f, 'partner', 'TP'))).toBeNull();
    expect(legLink(toRouteLeg({ ...f, origin: 'LIS', dest: 'YUL' }))).toBeNull();
    expect(legLink(toRouteLeg({ ...f, flightNumber: null }))).toBeNull();
    expect(carrierName('LH')).toBe('LH');
  });

  it('counts layovers in words in French', () => {
    setLocale('fr');
    const a = toRouteLeg({ ...estimatedInstance('LIS', 'YUL', DAY, '07:10', 420), estimated: false, flightNumber: 'AC835', aircraft: '333' });
    const b = toRouteLeg({ ...estimatedInstance('YUL', 'YVR', DAY, '11:00', 330), estimated: false, flightNumber: 'AC305', aircraft: '333' });
    const card = cardOf(routeItinerary([a, b]), '24h');
    expect(card.stops[0].text).toMatch(/^Correspondance de .+ à Montr.al \(YUL\)$/);
    expect(card.facts).toBe('2 vols · 0 vol partenaire');
    expect(card.legs[0].badge).toBe('Horaire publié');
  });

  it('explains an empty day', () => {
    const ctx = { today: TODAY, coverage: { from: '2026-09-01', to: '2027-03-28', generatedAt: null, hub: null }, dateLabel: label };
    expect(emptyView('YUL', 'LIS', '2026-11-10', ctx).why).toBe('past');
    expect(emptyView('YUL', 'LIS', '2027-04-02', ctx)).toMatchObject({ why: 'unpublished', text: 'Schedules are published to 2027-03-28. Pick an earlier day.' });
    const ylw = emptyView('YLW', 'LIS', DAY, { ...ctx, pos: () => ({ lat: 49.95, lng: -119.38 }) });
    expect(ylw.why).toBe('noFrom');
    expect(ylw.text).toContain('no flights from YLW');
    expect(ylw.nearestHub).toMatchObject({ code: 'YVR', name: 'Vancouver' });
    expect(emptyView('YLW', 'YVR', DAY, { ...ctx, pos: () => ({ lat: 49.95, lng: -119.38 }) }).nearestHub).toBeNull();
    expect(emptyView('YUL', 'SEZ', DAY, ctx).why).toBe('noTo');
    expect(emptyView('YUL', 'LIS', DAY, ctx)).toMatchObject({ why: 'none', text: 'No itinerary of up to 4 flights YUL → LIS leaves on 2026-11-19 in the published schedules.' });
  });

  it('offers the partner sort only when a result has a partner flight', () => {
    const f = toRouteLeg({ ...estimatedInstance('YUL', 'LIS', DAY, '22:10', 425), estimated: false, flightNumber: 'TP260', aircraft: null }, 'partner', 'TP');
    expect(anyPartner([routeItinerary([f])])).toBe(true);
    expect(anyPartner([], [routeItinerary([{ ...f, kind: 'published' }])])).toBe(false);
  });
});

// ── The page ─────────────────────────────────────────────────────────────────

interface Inputs {
  orig?: string;
  dest?: string;
  dep?: string;
  ret?: string;
  sort?: string;
}

async function render(inputs: Inputs, prefs: object = {}) {
  const storage = new MemoryStorage();
  storage.setItem('ac.prefs.v1', JSON.stringify(prefs));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), { provide: PREFS_STORAGE, useValue: storage }, { provide: NOW, useValue: () => CLOCK },
      { provide: AIRPORTS_FETCH, useValue: async () => FIXTURE_AIRPORTS_FILE },
    ],
  });
  const router = TestBed.inject(Router);
  const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(SearchPage);
  for (const [k, v] of Object.entries({ orig: 'YUL', dest: 'YVR', dep: DAY, ...inputs })) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const state = TestBed.inject(AppStateService);
  return { fixture, el, nav, state };
}

describe('SearchPage', () => {
  it('lists YUL → YVR: the nonstop and the connection via YYZ, with a header and a strip', async () => {
    const { el } = await render({});
    expect(el.querySelector('[data-search-title]')!.textContent).toContain('YUL → YVR');
    expect(el.querySelector('[data-search-title]')!.textContent).toContain('Thu, Nov 19');
    const cards = [...el.querySelectorAll('[data-list="out"] [data-card]')].map(c => c.getAttribute('data-card'));
    expect(cards).toEqual(['AC301', 'AC401+AC101']);
    expect(el.querySelector('[data-count="out"]')!.textContent).toContain('2 itineraries');
    expect(el.querySelectorAll('[data-strip="out"] [role=option]').length).toBe(7);
    expect(el.querySelector('[data-stop="connect"]')!.textContent).toContain('connection in Toronto (YYZ)');
    expect(el.querySelector('[data-facts]')!.textContent).toContain('1 flight · 0 partner flights');
    // No partner flights: two sorts only.
    expect(el.querySelectorAll('[data-sort] button').length).toBe(2);
    expect(el.querySelector('[data-section="home"]')).toBeNull();
    expect(el.textContent).toContain('minimum connection 60 min in Canada and 90 min with an international flight');
  });

  it('sorts by fewest flights through the URL', async () => {
    const { el, nav } = await render({ sort: 'legs' });
    const cards = [...el.querySelectorAll('[data-list="out"] [data-card]')].map(c => c.getAttribute('data-card'));
    expect(cards[0]).toBe('AC301');
    const btn = [...el.querySelectorAll<HTMLButtonElement>('[data-sort] button')].find(b => b.textContent!.includes('Earliest'))!;
    btn.click();
    expect(nav).toHaveBeenCalledWith(['/search', 'YUL', 'YVR'], expect.objectContaining({ replaceUrl: true, queryParams: expect.objectContaining({ dep: DAY }) }));
  });

  it('shows Ways home for ?ret', async () => {
    const { el } = await render({ ret: '2026-11-22' });
    expect(el.querySelector('[data-section="home"] h2')!.textContent).toContain('Ways home');
    expect([...el.querySelectorAll('[data-list="home"] [data-card]')].map(c => c.getAttribute('data-card'))).toEqual(['AC300']);
  });

  it('links a hub → destination leg to its flight page', async () => {
    const { el } = await render({ dest: 'LIS', dep: '2026-11-18' });
    const a = el.querySelector<HTMLAnchorElement>('[data-leg-link]')!;
    expect(a.getAttribute('href')).toBe('/flight/LIS/2026-11-18/AC834?from=YUL');
  });

  it('explains an empty day and suggests the nearest days with itineraries', async () => {
    const { el, nav } = await render({ dest: 'LIS', dep: DAY });
    const empty = el.querySelector('[data-empty="none"]')!;
    expect(empty.textContent).toContain('No itinerary of up to 4 flights YUL → LIS leaves on Thu, Nov 19');
    const days = [...empty.querySelectorAll<HTMLButtonElement>('[data-suggest]')];
    expect(days.length).toBeGreaterThan(0);
    expect(days[0].textContent).toContain('Wed, Nov 18');
    days[0].click();
    expect(nav).toHaveBeenCalledWith(['/search', 'YUL', 'LIS'], expect.objectContaining({ queryParams: expect.objectContaining({ dep: '2026-11-18' }) }));
  });

  it('says when the From airport has no published flights, and offers the nearest hub', async () => {
    const { el, fixture, nav, state } = await render({ orig: 'YHU', dest: 'LIS' });
    await new Promise(r => setTimeout(r, 5));
    fixture.detectChanges();
    const empty = el.querySelector('[data-empty="noFrom"]')!;
    expect(empty.textContent).toContain('no flights from YHU');
    const btn = empty.querySelector<HTMLButtonElement>('[data-from-hub]')!;
    expect(btn.textContent).toContain('Search from YUL');
    btn.click();
    expect(state.hub()).toBe('YUL');
    expect(nav).toHaveBeenCalledWith(['/plan', 'LIS'], { queryParams: { from: 'YUL', dep: DAY } });
  });

  it('offers to include overnight connections when only those exist, and turns them on', async () => {
    setScheduleSource([
      route('YUL', 'YYZ', rec('AC403', '20:00', '21:20', '2026-09-01', '2027-03-28')),
      route('YYZ', 'YVR', rec('AC105', '08:30', '10:35', '2026-09-01', '2027-03-28')),
    ], META);
    const { el, fixture, state } = await render({});
    const empty = el.querySelector('[data-empty="none"]')!;
    expect(empty.textContent).toContain('1 itinerary has an overnight connection');
    empty.querySelector<HTMLButtonElement>('[data-include-overnight]')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(state.connect().allowOvernight).toBe(true);
    expect(el.querySelector('[data-stop="overnight"]')!.textContent).toContain('Overnight in Toronto (YYZ) · 11h10');
  });

  it('is in French', async () => {
    setLocale('fr');
    const { el } = await render({});
    expect(el.querySelector('[data-search-title]')!.textContent).toContain('jeu. 19 nov.');
    expect(el.querySelector('[data-section="out"] h2')!.textContent).toContain('Vols aller');
    expect(el.querySelector('[data-facts]')!.textContent).toContain('1 vol · 0 vol partenaire');
  });

  it('says so for a bad link', async () => {
    const { el } = await render({ orig: 'YUL', dest: 'YUL' });
    expect(el.querySelector('[data-empty="bad"]')!.textContent).toContain('not complete');
  });

  it('Back goes home when there is nothing of ours underneath', async () => {
    const { el, state } = await render({});
    const spy = vi.spyOn(state, 'goBack').mockImplementation(() => {});
    el.querySelector<HTMLButtonElement>('[data-back]')!.click();
    expect(spy).toHaveBeenCalledWith(['/']);
  });
});
