import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { resetScheduleSource, setScheduleSource, type SchedulesMeta } from '../../data/schedule-index';
import { rec, route } from '../../data/testing/schedule-fixtures';
import { setLocale } from '../../i18n/locale';
import { AIRPORTS_FETCH } from '../../places/airport-index.service';
import { FIXTURE_AIRPORTS_FILE } from '../../places/testing/airports-fixture';
import { decodePartners, installPartners, type PartnerRow } from '../../planner/partners';
import { PARTNERS_FETCH } from '../../planner/partners.service';
import { resetRouteMemo, routeItinerary, toRouteLeg } from '../../planner/route-finder';
import { AppStateService, NOW } from '../../state/app-state.service';
import { PREFS_STORAGE } from '../../state/prefs.service';
import { MemoryStorage } from '../../state/testing';
import { estimatedInstance } from '../../utils/connections';
import {
  anyPartner, cardOf, carrierName, connectNumbers, dayCounts, emptyView, legLink, longerOn, longerOptions, nearestDays, readSearch, resultsOn,
  routeOptionsFor, searchParams,
} from './search-model';
import { THINGS_FIXTURE } from '../../things/testing/things-fixture';
import { THINGS_FETCH } from '../../things/things';
import { SearchPage } from './search.page';

/**
 * A small world, autumn 2026 (Thursday Nov 19 is the search day):
 * YUL→YVR AC301 06:30 daily; YUL→YYZ AC401 07:00 and YYZ→YVR AC101 10:00
 * daily (a connection); LIS→YUL AC835 Mon–Sat; YVR→YUL AC300 daily;
 * YUL→LIS AC834 on Mon/Wed/Fri only.
 */
const ROUTES = [
  route('YUL', 'YVR', rec('AC301', '06:30', '09:05', '2026-09-01', '2027-03-28')),
  route('YUL', 'YYZ', rec('AC400', '05:30', '06:50', '2026-09-01', '2027-03-28'), rec('AC401', '07:00', '08:20', '2026-09-01', '2027-03-28'), rec('AC403', '20:00', '21:20', '2026-09-01', '2027-03-28')),
  route('YYZ', 'YVR', rec('AC101', '10:00', '12:05', '2026-09-01', '2027-03-28'), rec('AC105', '08:30', '10:35', '2026-09-01', '2027-03-28')),
  route('YVR', 'YUL', rec('AC300', '07:00', '14:45', '2026-09-01', '2027-03-28')),
  route('LIS', 'YUL', rec('AC835', '07:10', '09:10', '2026-09-01', '2027-03-28', 'Mon,Tue,Wed,Thu,Fri,Sat')),
  route('YUL', 'CDG', rec('AC870', '21:25', '10:25', '2026-09-01', '2027-03-28')),
  route('YUL', 'LIS', rec('AC834', '22:10', '08:15', '2026-09-01', '2027-03-28', 'Mon,Wed,Fri')),
];
const SRC = { name: 'FlightStats', url: 'https://www.flightstats.com/v2/flight-tracker/MK/15' };
/** Partner flights into Mauritius, which Air Canada does not fly to, from Paris (checked on the clock's day). */
const PARTNER_ROWS: PartnerRow[] = [
  { carrier: 'MK', carrierName: 'Air Mauritius', alliance: 'none', no: 'MK015', from: 'CDG', to: 'MRU', days: '123456', dep: '16:20', arr: '06:35', arrDay: 1,
    codeshares: ['AF7964'], source: SRC, checked: '2026-11-14', confidence: 'medium' },
  { carrier: 'AF', carrierName: 'Air France', alliance: 'skyteam', no: 'AF470', from: 'CDG', to: 'MRU', days: '123456', dep: '18:10', arr: '08:30', arrDay: 1,
    source: { ...SRC, url: 'https://www.flightstats.com/v2/flight-tracker/AF/470' }, checked: '2026-11-14', confidence: 'medium' },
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
  installPartners(null);
  resetRouteMemo();
});

describe('search model', () => {
  it('reads the query: codes, a dep (else today), a ret after it, a known sort', () => {
    expect(readSearch('yul', 'yvr', { dep: DAY, ret: '2026-11-22', sort: 'legs' }, TODAY))
      .toEqual({ from: 'YUL', to: 'YVR', dep: DAY, ret: '2026-11-22', sort: 'legs' });
    expect(readSearch('YUL', 'YVR', { ret: DAY, sort: 'price' }, TODAY))
      .toEqual({ from: 'YUL', to: 'YVR', dep: TODAY, ret: DAY, sort: 'arrival' });
    // A dep that is not a real date is a bad link, never today.
    expect(readSearch('YUL', 'YVR', { dep: '2027-02-30' }, TODAY)).toBeNull();
    expect(readSearch('YUL', 'YVR', { dep: 'nope' }, TODAY)).toBeNull();
    expect(readSearch('YUL', 'YVR', { dep: DAY, ret: DAY }, TODAY)!.ret).toBeNull();
    expect(readSearch('YUL', 'YUL', {}, TODAY)).toBeNull();
    expect(readSearch('YU', 'YVR', {}, TODAY)).toBeNull();
    expect(readSearch(undefined, 'YVR', {}, TODAY)).toBeNull();
    expect(searchParams({ dep: DAY, ret: null, sort: 'arrival' })).toEqual({ dep: DAY });
    expect(searchParams({ dep: DAY, ret: '2026-11-22', sort: 'partner' })).toEqual({ dep: DAY, ret: '2026-11-22', sort: 'partner' });
  });

  it('turns the Settings into engine options: the minimum connection flat for Air Canada, max(setting, 90) with a partner', () => {
    expect(routeOptionsFor({})).toEqual({ minConnect: 60, maxLayover: undefined, allowOvernight: false });
    expect(routeOptionsFor({ minConnect: 90, maxLayover: 480, allowOvernight: true })).toEqual({ minConnect: 90, maxLayover: 480, allowOvernight: true });
    for (const m of [45, 60, 90, 120]) {
      expect(routeOptionsFor({ minConnect: m }).minConnect).toBe(m);
      expect(connectNumbers({ minConnect: m })).toEqual({ ac: m, partner: Math.max(m, 90) });
    }
    expect(connectNumbers({})).toEqual({ ac: 60, partner: 90 });
  });

  it('applies the Settings flat to Air Canada connections in the results, international ones too', () => {
    setScheduleSource([
      route('YUL', 'YYZ', rec('AC401', '07:00', '08:20', '2026-09-01', '2027-03-28')),
      route('YYZ', 'LHR', rec('AC848', '09:05', '21:00', '2026-09-01', '2027-03-28')), // 45 min after landing
    ], META);
    resetRouteMemo();
    expect(resultsOn('YUL', 'LHR', DAY, routeOptionsFor({ minConnect: 45 }), 'arrival', TODAY, null).length).toBe(1);
    expect(resultsOn('YUL', 'LHR', DAY, routeOptionsFor({ minConnect: 60 }), 'arrival', TODAY, null).length).toBe(0);
  });

  it('when the default search is empty, lists the longer routings (no detour cap, no backtrack rule, foreign stops allowed)', () => {
    setScheduleSource([
      route('YOW', 'CDG', rec('AC890', '18:00', '07:30', '2026-09-01', '2027-03-28')),
      route('CDG', 'YEG', rec('AC891', '12:00', '13:00', '2026-09-01', '2027-03-28')),
    ], META);
    resetRouteMemo();
    const o = routeOptionsFor({});
    expect(resultsOn('YOW', 'YEG', DAY, o, 'arrival', TODAY, null)).toEqual([]);
    const longer = longerOn('YOW', 'YEG', DAY, o, 'arrival', TODAY, null);
    expect(longer.map(i => i.key)).toEqual(['AC890+AC891']);
    expect(longerOn('YOW', 'YEG', '2026-11-01', o, 'arrival', TODAY, null)).toEqual([]);
    expect(longerOptions(o)).toMatchObject({ maxDetour: Infinity, backtrackKm: Infinity, noForeignStopover: false });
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
    expect(card.facts).toBe('2 flights');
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
    expect(card.facts).toBe('2 vols');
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
    expect(emptyView('YUL', 'LIS', DAY, ctx)).toMatchObject({ why: 'none', text: 'No routing with up to 4 Air Canada flights YUL → LIS on 2026-11-19.' });
  });

  it('offers the partner sort only when a result has a partner flight', () => {
    const f = toRouteLeg({ ...estimatedInstance('YUL', 'LIS', DAY, '22:10', 425), estimated: false, flightNumber: 'TP260', aircraft: null }, 'partner', 'TP');
    expect(anyPartner([routeItinerary([f])])).toBe(true);
    expect(anyPartner([], [routeItinerary([{ ...f, kind: 'published' }])])).toBe(false);
    expect(cardOf(routeItinerary([f]), '24h').facts).toBe('1 flight · 1 partner flight');
  });

  it('shows a partner leg with its airline, alliance, codeshares and the source line', () => {
    const file = decodePartners({ v: 1, rows: PARTNER_ROWS })!;
    installPartners(file);
    resetRouteMemo();
    const its = resultsOn('YUL', 'MRU', DAY, { minConnect: 60 }, 'arrival', TODAY, null);
    expect(its.map(i => i.key)).toEqual(['AC870+MK015', 'AC870+AF470']);
    const [mk, af] = its.map(i => cardOf(i, '24h').legs[1]);
    expect(mk).toMatchObject({ flight: 'MK015', carrier: 'Air Mauritius', kind: 'partner', badge: 'Partner', link: null });
    expect(mk.partner).toEqual({
      alliance: null, group: null, codeshare: 'Also sold as AF7964', before: 'Times listed by ', source: 'FlightStats',
      after: ', checked Nov 14, 2026 · check with Air Mauritius before you go', url: SRC.url, sourceAria: 'opens FlightStats in a new tab',
    });
    expect(af.partner!.alliance).toBe('SkyTeam');
    expect(af.partner!.codeshare).toBeNull();
    expect(cardOf(its[0], '24h').facts).toBe('2 flights · 1 partner flight');
    expect(cardOf(its[0], '24h').legs[0].partner).toBeNull();
  });

  it('puts "Star Alliance" on a Star Alliance airline', () => {
    const l = toRouteLeg({ ...estimatedInstance('FRA', 'CPT', DAY, '22:15', 680), estimated: false, flightNumber: 'LH576', aircraft: null }, 'partner', 'LH');
    const leg = { ...l, partner: { carrierName: 'Lufthansa', alliance: 'star' as const, codeshares: [], source: SRC, checked: '2026-11-14' } };
    expect(cardOf(routeItinerary([leg]), '24h').legs[0].partner!.alliance).toBe('Star Alliance');
  });

  it('shows the airline group as text for an airline outside the alliances', () => {
    const l = toRouteLeg({ ...estimatedInstance('FRA', 'SEZ', DAY, '21:45', 580), estimated: false, flightNumber: '4Y156', aircraft: null }, 'partner', '4Y');
    const leg = { ...l, partner: { carrierName: 'Discover Airlines', alliance: 'none' as const, group: 'Lufthansa Group', codeshares: ['LH4542'], source: SRC, checked: '2026-11-14' } };
    const v = cardOf(routeItinerary([leg]), '24h').legs[0].partner!;
    expect(v.alliance).toBeNull();
    expect(v.group).toBe('Lufthansa Group');
  });

  it('after the last day the partner times apply, the empty state says they are listed up to a date and need re-checking', () => {
    installPartners(decodePartners({ v: 1, rows: PARTNER_ROWS })!);
    const ctx = { today: TODAY, coverage: null, dateLabel: label };
    // checked 2026-11-14 + 90 days = 2027-02-12
    const e = emptyView('YUL', 'MRU', '2027-02-13', ctx);
    expect(e.why).toBe('stale');
    expect(e.text).toBe('Partner flight times are listed up to 2027-02-12; they need re-checking.');
    expect(emptyView('YUL', 'MRU', '2027-02-12', ctx).why).toBe('none');
    // An Air Canada route is unaffected.
    expect(emptyView('YUL', 'LIS', '2027-02-13', ctx).why).toBe('none');
    setLocale('fr');
    expect(emptyView('YUL', 'MRU', '2027-02-13', ctx).text).toBe('Les horaires des vols partenaires sont indiqués jusqu’au 2027-02-12; ils sont à revérifier.');
  });

  it('says there is no routing to a place a partner flies to, not that Air Canada has no flights there', () => {
    installPartners(decodePartners({ v: 1, rows: PARTNER_ROWS })!);
    const ctx = { today: TODAY, coverage: null, dateLabel: label };
    expect(emptyView('YUL', 'MRU', DAY, ctx).why).toBe('none');
    expect(emptyView('YUL', 'MRU', DAY, ctx).text).toBe('No routing with up to 4 flights, Air Canada and a partner airline, YUL → MRU on 2026-11-19.');
    expect(emptyView('YUL', 'SEZ', DAY, ctx).why).toBe('noTo');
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

async function settleStrips(fixture: { detectChanges(): void }): Promise<void> {
  for (let i = 0; i < 25; i++) {
    await new Promise(r => setTimeout(r, 3));
    fixture.detectChanges();
  }
}

const PARTNERS_OK = async () => ({ v: 1, rows: PARTNER_ROWS });

async function render(inputs: Inputs, prefs: object = {}, flush = true, partnersFetch: () => Promise<unknown> = PARTNERS_OK) {
  const storage = new MemoryStorage();
  storage.setItem('ac.prefs.v1', JSON.stringify(prefs));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), { provide: PREFS_STORAGE, useValue: storage }, { provide: NOW, useValue: () => CLOCK },
      { provide: AIRPORTS_FETCH, useValue: async () => FIXTURE_AIRPORTS_FILE },
      { provide: PARTNERS_FETCH, useValue: partnersFetch },
      { provide: THINGS_FETCH, useValue: async (c: string) => (c === 'LIS' ? THINGS_FIXTURE : null) },
    ],
  });
  const router = TestBed.inject(Router);
  const nav = vi.spyOn(router, 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(SearchPage);
  for (const [k, v] of Object.entries({ orig: 'YUL', dest: 'YVR', dep: DAY, ...inputs })) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  // The strips count one day per idle slice after the first paint.
  if (flush) await settleStrips(fixture);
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
    // AC401+AC101 leaves later and lands later than the nonstop: dropped; AC400+AC105 leaves earlier: a standby fallback, kept.
    expect(cards).toEqual(['AC301', 'AC400+AC105']);
    expect(el.querySelector('[data-count="out"]')!.textContent).toContain('2 itineraries');
    expect(el.querySelectorAll('[data-strip="out"] [role=option]').length).toBe(7);
    expect(el.querySelector('[data-stop="connect"]')!.textContent).toContain('connection in Toronto (YYZ)');
        // No partner flights: two sorts only.
    expect(el.querySelectorAll('[data-sort] button').length).toBe(2);
    expect(el.querySelector('[data-section="home"]')).toBeNull();
    expect(el.textContent).toContain('Minimum connection 60 min between Air Canada flights, 90 min when a partner airline is involved');
    expect(el.querySelector('[data-facts]')!.textContent!.trim()).toBe('1 flight');
  });

  it('offers Things to do for the destination as a closed disclosure, only when there is a file', async () => {
    const { el, fixture } = await render({ dest: 'LIS' });
    const tog = el.querySelector<HTMLButtonElement>('[data-search-things] [data-things-toggle]')!;
    expect(tog.textContent).toContain('Things to do in');
    expect(tog.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelectorAll('[data-thing]')).toHaveLength(0);
    tog.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-search-things] [data-thing]')).toHaveLength(4);
  });

  it('shows no Things to do link when the destination has no file', async () => {
    const { el } = await render({ dest: 'YVR' });
    expect(el.querySelector('[data-things-toggle]')).toBeNull();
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
    expect(empty.textContent).toContain('No routing with up to 4 Air Canada flights YUL → LIS on Thu, Nov 19.');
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
    expect(el.querySelector('[data-facts]')!.textContent!.trim()).toBe('1 vol');
  });

  it('says so for a bad link', async () => {
    const { el } = await render({ orig: 'YUL', dest: 'YUL' });
    expect(el.querySelector('[data-empty="bad"]')!.textContent).toContain('not complete');
  });

  it('shows no strip when the airport has no flights from or to it', async () => {
    const { el } = await render({ orig: 'YHU', dest: 'LIS' });
    expect(el.querySelector('[data-empty="noFrom"]')).not.toBeNull();
    expect(el.querySelector('[data-strip]')).toBeNull();
  });

  it('shows no strip when no flight goes to the airport', async () => {
    const { el } = await render({ orig: 'YUL', dest: 'SEZ' });
    expect(el.querySelector('[data-empty="noTo"]')).not.toBeNull();
    expect(el.querySelector('[data-strip]')).toBeNull();
  });

  it('paints the cards first and fills the strip one day per idle slice', async () => {
    const { el, fixture } = await render({}, {}, false);
    expect(el.querySelectorAll('[data-list="out"] [data-card]').length).toBe(2);
    const cells = () => [...el.querySelectorAll<HTMLElement>('[data-strip="out"] [role=option]')];
    expect(cells().length).toBe(7);
    expect(cells().every(c => c.textContent!.includes('·'))).toBe(true);
    expect(cells().some(c => c.textContent!.includes('options'))).toBe(false);
    await settleStrips(fixture);
    expect(cells().find(c => c.getAttribute('aria-selected') === 'true')!.textContent).toContain('2 options');
  });

  it('lists longer routings under a clear line when the default search is empty', async () => {
    setScheduleSource([
      route('YOW', 'CDG', rec('AC890', '18:00', '07:30', '2026-09-01', '2027-03-28')),
      route('CDG', 'YEG', rec('AC891', '12:00', '13:00', '2026-09-01', '2027-03-28')),
    ], META);
    resetRouteMemo();
    const { el } = await render({ orig: 'YOW', dest: 'YEG' });
    expect(el.querySelector('[data-empty="none"]')!.textContent).toContain('No routing with up to 4 Air Canada flights YOW → YEG on Thu, Nov 19.');
    expect(el.querySelector('[data-longer-note]')!.textContent).toContain('Longer routings: these go well out of the way');
    expect([...el.querySelectorAll('[data-list-longer="out"] [data-card]')].map(c => c.getAttribute('data-card'))).toEqual(['AC890+AC891']);
    expect(el.querySelector('[data-list="out"]')).toBeNull();
  });

  it('says it in French: the longer routings line', async () => {
    setScheduleSource([
      route('YOW', 'CDG', rec('AC890', '18:00', '07:30', '2026-09-01', '2027-03-28')),
      route('CDG', 'YEG', rec('AC891', '12:00', '13:00', '2026-09-01', '2027-03-28')),
    ], META);
    resetRouteMemo();
    setLocale('fr');
    const { el } = await render({ orig: 'YOW', dest: 'YEG' });
    expect(el.querySelector('[data-longer-note]')!.textContent).toContain('Trajets plus longs\u00a0: ils font un grand détour');
  });

  it('lists 12 cards and "Show N more" for the rest', async () => {
    const recs = Array.from({ length: 15 }, (_, i) => rec(`AC${500 + i}`, `${String(6 + i).padStart(2, '0')}:00`, `${String(8 + i).padStart(2, '0')}:00`, '2026-09-01', '2027-03-28'));
    setScheduleSource([route('YUL', 'YVR', ...recs)], META);
    resetRouteMemo();
    const { el, fixture } = await render({});
    expect(el.querySelectorAll('[data-list="out"] [data-card]').length).toBe(12);
    const more = el.querySelector<HTMLButtonElement>('[data-show-more]')!;
    expect(more.textContent).toContain('Show 3 more');
    more.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-list="out"] [data-card]').length).toBe(15);
    expect(el.querySelector('[data-show-more]')).toBeNull();
  });

  it('keeps earlier-leaving connections as standby fallbacks next to a faster nonstop', async () => {
    setScheduleSource([
      route('YUL', 'YVR', rec('AC301', '10:00', '12:35', '2026-09-01', '2027-03-28')),
      route('YUL', 'YYZ', rec('AC400', '05:30', '06:50', '2026-09-01', '2027-03-28')),
      route('YYZ', 'YVR', rec('AC104', '08:00', '10:05', '2026-09-01', '2027-03-28')),
    ], META);
    resetRouteMemo();
    const { el } = await render({});
    expect([...el.querySelectorAll('[data-list="out"] [data-card]')].map(c => c.getAttribute('data-card'))).toEqual(['AC400+AC104', 'AC301']);
  });

  it('says a date that is not real is a bad link, never today', async () => {
    const { el } = await render({ dep: '2027-02-30' });
    expect(el.querySelector('[data-empty="bad"]')).not.toBeNull();
    expect(el.querySelector('[data-search-title]')).toBeNull();
  });

  it('puts the year in the title, the strip and the unpublished text when the date is not this year', async () => {
    const { el } = await render({ dep: '2027-01-05' });
    expect(el.querySelector('[data-search-title]')!.textContent).toContain('Tue, Jan 5, 2027');
    expect(el.querySelector('[data-strip="out"] [role=option]')!.textContent).toContain('2027');
    expect(el.querySelector('[data-section="out"] h2')!.textContent).toContain('2027');
  });

  it('names the year of the last published day in the unpublished text', async () => {
    const { el } = await render({ dep: '2027-04-02' });
    expect(el.querySelector('[data-empty="unpublished"]')!.textContent).toContain('Mar 28, 2027');
  });

  it("keeps this year's dates short", async () => {
    const { el } = await render({});
    expect(el.querySelector('[data-search-title]')!.textContent).not.toContain('2026');
  });

  it('lists Air Canada to Paris plus the partner flight to Mauritius, with its source line and the partner sort', async () => {
    const { el } = await render({ dest: 'MRU' });
    const cards = [...el.querySelectorAll('[data-list="out"] [data-card]')].map(c => c.getAttribute('data-card'));
    expect(cards).toEqual(['AC870+MK015', 'AC870+AF470']);
    const card = el.querySelector('[data-card="AC870+MK015"]')!;
    expect(card.querySelector('[data-facts]')!.textContent!.trim()).toBe('2 flights · 1 partner flight');
    const legs = card.querySelectorAll('.leg');
    expect(legs[1].textContent).toContain('MK015');
    expect(legs[1].textContent).toContain('Air Mauritius');
    expect(legs[1].querySelector('.ui-tag')!.textContent).toContain('Partner');
    expect(legs[1].querySelector('[data-codeshare]')!.textContent).toBe('Also sold as AF7964');
    expect(legs[1].querySelector('[data-source]')!.textContent).toBe('Times listed by FlightStats, checked Nov 14, 2026 · check with Air Mauritius before you go');
    const a = legs[1].querySelector<HTMLAnchorElement>('[data-source-link]')!;
    expect(a.getAttribute('href')).toBe(SRC.url);
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(legs[0].querySelector('[data-partner]')).toBeNull();
    expect(el.querySelector('[data-card="AC870+AF470"] [data-alliance]')!.textContent).toBe('SkyTeam');
    expect([...el.querySelectorAll('[data-sort] button')].map(b => b.textContent!.trim())).toContain('Fewest partner flights');
    expect(el.querySelector('[data-partner-note]')!.textContent).toBe("Partner flights are on another airline's staff-travel terms (separate listing and booking).");
    // 16:20 with a 6 h 55 min wait after landing at 10:25: before a partner flight, past nothing; same day.
    expect(card.querySelector('[data-stop]')!.textContent).toContain('Paris');
  });

  it('shows the partner leg in French', async () => {
    setLocale('fr');
    const { el } = await render({ dest: 'MRU' });
    const leg = el.querySelector('[data-card="AC870+MK015"] [data-partner]')!;
    expect(leg.querySelector('[data-source]')!.textContent).toContain('Horaires indiqués par FlightStats, vérifiés le');
    expect(leg.querySelector('[data-codeshare]')!.textContent).toBe('Aussi vendu sous AF7964');
    expect(el.querySelector('[data-card="AC870+MK015"] [data-facts]')!.textContent!.trim()).toBe('2 vols · 1 vol partenaire');
    expect(el.querySelector('[data-partner-note]')!.textContent).toContain('conditions de voyage du personnel');
  });

  it('says "d\'Air Mauritius" and "d\'Air France" in French (elision)', async () => {
    setLocale('fr');
    const { el } = await render({ dest: 'MRU' });
    expect(el.querySelector('[data-card="AC870+MK015"] [data-source]')!.textContent).toContain('vérifiez auprès d’Air Mauritius avant de partir');
    expect(el.querySelector('[data-card="AC870+AF470"] [data-source]')!.textContent).toContain('vérifiez auprès d’Air France avant de partir');
  });

  it('shows the skeleton, never the empty state, while partners.json loads for a place Air Canada does not fly to', async () => {
    let release!: () => void;
    const pending = () => new Promise<unknown>(resolve => { release = () => resolve({ v: 1, rows: PARTNER_ROWS }); });
    const { el, fixture } = await render({ dest: 'MRU' }, {}, false, pending);
    expect(el.querySelector('[data-loading]')).not.toBeNull();
    expect(el.querySelector('[data-empty]')).toBeNull();
    expect(el.querySelector('[data-card]')).toBeNull();
    release();
    await settleStrips(fixture);
    expect(el.querySelector('[data-loading]')).toBeNull();
    expect(el.querySelectorAll('[data-list="out"] [data-card]').length).toBe(2);
  });

  it('paints an Air Canada route at once, without waiting for partners.json', async () => {
    const pending = () => new Promise<unknown>(() => {});
    const { el } = await render({}, {}, false, pending);
    expect(el.querySelector('[data-loading]')).toBeNull();
    expect([...el.querySelectorAll('[data-list="out"] [data-card]')].map(c => c.getAttribute('data-card'))).toContain('AC301');
  });

  it('says partner flights could not be loaded, with Retry, instead of "no routing", when the file fails', async () => {
    let fail = true;
    const calls = vi.fn();
    const fetcher = async () => { calls(); if (fail) throw new Error('offline'); return { v: 1, rows: PARTNER_ROWS }; };
    const { el, fixture } = await render({ dest: 'MRU' }, {}, true, fetcher);
    const box = el.querySelector('[data-partners-failed]')!;
    expect(box.textContent).toContain('Partner flights could not be loaded. Check your connection.');
    expect(el.querySelector('[data-empty]')).toBeNull();
    expect(el.textContent).not.toMatch(/no routing|no flights/i);
    fail = false;
    box.querySelector<HTMLButtonElement>('[data-partners-retry]')!.click();
    await settleStrips(fixture);
    expect(calls).toHaveBeenCalledTimes(2);
    expect(el.querySelector('[data-partners-failed]')).toBeNull();
    expect(el.querySelectorAll('[data-list="out"] [data-card]').length).toBe(2);
  });

  it('shows no partner footer when no result has a partner flight', async () => {
    const { el } = await render({});
    expect(el.querySelector('[data-partner-note]')).toBeNull();
  });

  it('turns ?sort=partner into the default order when no result has a partner flight', async () => {
    const { nav } = await render({ sort: 'partner' });
    expect(nav).toHaveBeenCalledWith(['/search', 'YUL', 'YVR'], expect.objectContaining({ replaceUrl: true, queryParams: expect.not.objectContaining({ sort: expect.anything() }) }));
  });

  it('leaves ?sort=legs alone', async () => {
    const { nav } = await render({ sort: 'legs' });
    expect(nav).not.toHaveBeenCalled();
  });

  it('Back goes home when there is nothing of ours underneath', async () => {
    const { el, state } = await render({});
    const spy = vi.spyOn(state, 'goBack').mockImplementation(() => {});
    el.querySelector<HTMLButtonElement>('[data-back]')!.click();
    expect(spy).toHaveBeenCalledWith(['/']);
  });
});
