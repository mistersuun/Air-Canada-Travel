import { afterEach, describe, expect, it } from 'vitest';
import { HUBS } from '../data/destinations';
import { getRouteSchedules, resetScheduleSource, scheduleVersion, setScheduleSource } from '../data/schedule-index';
import { FIXTURE_META, FIXTURE_ROUTES, rec, route } from '../data/testing/schedule-fixtures';
import { compareItineraries, estimatedInstance, findItineraries, type ConnectOptions, type Itinerary } from '../utils/connections';
import { addDays } from '../utils/time';
import {
  DETOUR_SLACK_KM, MIN_CONNECT, ROUTE_COMPARATORS, carrierOf, findItinerariesOptions, findRoutes, isCanadian, isDomestic,
  listNetwork, mergeNetworks, minConnectFor, networkFor, resetRouteMemo, routeItinerary, scheduleNetwork, searchRoutes,
  sortRoutes, toRouteLeg, type LegKind, type RouteItinerary, type RouteLeg, type RouteOptions,
} from './route-finder';

afterEach(() => {
  resetScheduleSource();
  resetRouteMemo();
});

const D = '2026-10-05'; // a Monday

/** A leg departing `dep` local at `o` on `day`, `min` minutes long. */
function leg(o: string, d: string, dep: string, min: number, flight: string, kind: LegKind = 'published', day = D, carrier?: string): RouteLeg {
  const f = estimatedInstance(o, d, day, dep, min);
  return toRouteLeg({ ...f, flightNumber: kind === 'estimated' ? null : flight, estimated: kind === 'estimated', aircraft: null }, kind, carrier ?? carrierOf(flight));
}

const keys = (its: readonly RouteItinerary[]) => its.map(i => i.key);
const search = (from: string, to: string, legs: RouteLeg[], opts: RouteOptions = {}, day = D) =>
  searchRoutes({ from, to, dateKey: day }, listNetwork(legs), opts);

describe('legs and networks', () => {
  it('reads the carrier from the flight number', () => {
    expect(carrierOf('AC864')).toBe('AC');
    expect(carrierOf('LH 471')).toBe('LH');
    expect(carrierOf('4Y12')).toBe('4Y');
    expect(carrierOf(null)).toBe('AC');
  });

  it('tags instances as published or estimated by default', () => {
    const f = estimatedInstance('YUL', 'YYZ', D, '08:00', 80);
    expect(toRouteLeg(f).kind).toBe('estimated');
    expect(toRouteLeg({ ...f, estimated: false, flightNumber: 'AC400' }).kind).toBe('published');
    expect(toRouteLeg(f, 'partner', 'LH').carrier).toBe('LH');
  });

  it('lists departures by time and origins per airport, and merges networks', () => {
    const a = listNetwork([leg('YUL', 'YYZ', '09:00', 80, 'AC401'), leg('YUL', 'YYZ', '07:00', 80, 'AC400')]);
    const b = listNetwork([leg('YUL', 'FRA', '08:00', 420, 'LH475', 'partner'), leg('YOW', 'YYZ', '08:00', 60, 'AC450')]);
    expect(a.departures('YUL').map(l => l.flightNumber)).toEqual(['AC400', 'AC401']);
    expect(a.departures('YVR')).toEqual([]);
    const m = mergeNetworks(a, b);
    expect(m.departures('YUL').map(l => l.flightNumber)).toEqual(['AC400', 'LH475', 'AC401']);
    expect(m.departures('YUL')).toBe(m.departures('YUL'));
    expect(m.originsOf('YYZ')).toEqual(['YOW', 'YUL']);
    expect(mergeNetworks(a)).toBe(a);
  });

  it('knows which airports are in Canada', () => {
    expect(isCanadian('YQB')).toBe(true);
    expect(isCanadian('LHR')).toBe(false);
    expect(isDomestic({ origin: 'YUL', dest: 'YVR' })).toBe(true);
    expect(isDomestic({ origin: 'YUL', dest: 'LIS' })).toBe(false);
  });
});

describe('minimum connection table', () => {
  const dom1 = leg('YUL', 'YYZ', '08:00', 80, 'AC400');
  const dom2 = leg('YYZ', 'YVR', '11:00', 300, 'AC101');
  const intl = leg('YYZ', 'LHR', '18:00', 420, 'AC848');
  const partner = leg('YYZ', 'FRA', '18:00', 480, 'LH471', 'partner');
  const other = leg('YYZ', 'YVR', '11:00', 300, 'WS701');

  it('is 60 domestic, 90 international, 90 partner or interline', () => {
    expect(minConnectFor(dom1, dom2)).toBe(MIN_CONNECT.domestic);
    expect(MIN_CONNECT.domestic).toBe(60);
    expect(minConnectFor(dom1, intl)).toBe(90);
    expect(minConnectFor(dom1, partner)).toBe(90);
    expect(minConnectFor(dom1, other)).toBe(90);
  });

  it('takes the Settings minimum flat between Air Canada flights, and max(setting, 90) with a partner or another carrier', () => {
    for (const m of [45, 60, 90, 120]) {
      expect(minConnectFor(dom1, dom2, { minConnect: m })).toBe(m);
      expect(minConnectFor(dom1, intl, { minConnect: m })).toBe(m);
      expect(minConnectFor(dom1, partner, { minConnect: m })).toBe(Math.max(m, 90));
      expect(minConnectFor(partner, dom2, { minConnect: m })).toBe(Math.max(m, 90));
      expect(minConnectFor(dom1, other, { minConnect: m })).toBe(Math.max(m, 90));
    }
  });

  it('applies to searches: 89 minutes is too short before an international flight, 60 is fine domestic', () => {
    // YUL 08:00 → YYZ 09:20 (local, same zone).
    const legs = [leg('YUL', 'YYZ', '08:00', 80, 'AC400'), leg('YYZ', 'LHR', '10:49', 420, 'AC848'), leg('YYZ', 'LHR', '10:50', 420, 'AC850')];
    expect(keys(search('YUL', 'LHR', legs))).toEqual(['AC400+AC850']);
    const dom = [leg('YUL', 'YYZ', '08:00', 80, 'AC400'), leg('YYZ', 'YWG', '10:20', 150, 'AC261'), leg('YYZ', 'YWG', '10:19', 150, 'AC259')];
    expect(keys(search('YUL', 'YWG', dom))).toEqual(['AC400+AC261']);
    expect(keys(search('YUL', 'YWG', dom, { minConnect: 61 }))).toEqual([]);
    expect(keys(search('YUL', 'YWG', dom, { minConnect: 45 })).sort()).toEqual(['AC400+AC259', 'AC400+AC261']);
  });
});

describe('searchRoutes', () => {
  it('finds nonstops and multi-leg trips up to maxLegs, sorted by arrival', () => {
    const legs = [
      leg('YHZ', 'YUL', '06:00', 105, 'AC601'),
      leg('YUL', 'YYZ', '09:00', 80, 'AC403'),
      leg('YYZ', 'YVR', '12:00', 300, 'AC111'),
      leg('YHZ', 'YVR', '15:00', 400, 'AC701'),
    ];
    const its = search('YHZ', 'YVR', legs);
    expect(keys(its)).toEqual(['AC601+AC403+AC111', 'AC701']);
    expect(its[0].hubs).toEqual(['YUL', 'YYZ']);
    expect(keys(search('YHZ', 'YVR', legs, { maxLegs: 2 }))).toEqual(['AC701']);
    expect(search('YHZ', 'YHZ', legs)).toEqual([]);
    expect(search('YHZ', 'XXX', legs)).toEqual([]);
  });

  it('chains four flights when needed', () => {
    const legs = [
      leg('YQB', 'YUL', '06:00', 50, 'AC1'),
      leg('YUL', 'YYZ', '08:00', 80, 'AC2'),
      leg('YYZ', 'YWG', '11:00', 150, 'AC3'),
      leg('YWG', 'YVR', '13:30', 160, 'AC4'),
    ];
    expect(keys(search('YQB', 'YVR', legs))).toEqual(['AC1+AC2+AC3+AC4']);
    expect(search('YQB', 'YVR', legs, { maxLegs: 3 })).toEqual([]);
  });

  it('reports totals, layovers, flying time and counts by kind', () => {
    const legs = [leg('YUL', 'YYZ', '08:00', 80, 'AC400'), leg('YYZ', 'FRA', '11:00', 480, 'LH471', 'partner')];
    const [it0] = search('YUL', 'FRA', legs);
    expect(it0.layovers).toEqual([100]);
    expect(it0.flyingMin).toBe(560);
    expect(it0.layoverMin).toBe(100);
    expect(it0.totalMin).toBe(660);
    expect(it0.counts).toEqual({ published: 1, estimated: 0, partner: 1 });
    expect(it0.overnight).toEqual([false]);
    expect(it0.origin).toBe('YUL');
    expect(it0.dest).toBe('FRA');
  });

  it('only uses first flights leaving on the departure day', () => {
    const legs = [leg('YUL', 'YVR', '08:00', 330, 'AC301', 'published', addDays(D, 1)), leg('YUL', 'YVR', '09:00', 330, 'AC303')];
    expect(keys(search('YUL', 'YVR', legs))).toEqual(['AC303']);
  });

  it('respects the maximum layover, and overnight layovers only with the flag (up to 14 h)', () => {
    const legs = [
      leg('YUL', 'YYZ', '18:00', 80, 'AC420'), // lands 19:20
      leg('YYZ', 'YVR', '07:00', 300, 'AC101', 'published', addDays(D, 1)), // 11h40 later, next day
      leg('YYZ', 'YVR', '09:30', 300, 'AC103', 'published', addDays(D, 1)), // 14h10: too long
    ];
    expect(search('YUL', 'YVR', legs)).toEqual([]);
    const its = search('YUL', 'YVR', legs, { allowOvernight: true });
    expect(keys(its)).toEqual(['AC420+AC101']);
    expect(its[0].overnight).toEqual([true]);
    const day = [leg('YUL', 'YYZ', '08:00', 80, 'AC400'), leg('YYZ', 'YVR', '15:20', 300, 'AC113'), leg('YYZ', 'YVR', '15:21', 300, 'AC115')];
    expect(keys(search('YUL', 'YVR', day))).toEqual(['AC400+AC113']);
    expect(keys(search('YUL', 'YVR', day, { maxLayover: 361 }))).toEqual(['AC400+AC113', 'AC400+AC115']);
  });

  it('never revisits an airport', () => {
    const legs = [
      leg('YUL', 'YYZ', '06:00', 80, 'AC1'),
      leg('YYZ', 'YUL', '08:30', 80, 'AC2'),
      leg('YUL', 'LHR', '18:00', 420, 'AC3'),
    ];
    // YUL→YYZ→YUL→LHR would revisit YUL; only the nonstop is left.
    expect(keys(search('YUL', 'LHR', legs))).toEqual(['AC3']);
  });

  it('never chains two estimated legs', () => {
    const legs = [
      leg('YHZ', 'YOW', '07:00', 100, '', 'estimated'),
      leg('YOW', 'YYZ', '10:00', 60, '', 'estimated'),
      leg('YOW', 'YYZ', '10:30', 60, 'AC460'),
    ];
    const its = search('YHZ', 'YYZ', legs);
    expect(its).toHaveLength(1);
    expect(its[0].counts).toEqual({ published: 1, estimated: 1, partner: 0 });
    expect(its[0].estimated).toBe(true);
  });

  it('prunes detours beyond 2× the direct distance (plus slack), and caps the total time', () => {
    // YUL→YVR→LHR: 3 700 + 7 600 km for a 5 200 km trip: over 2.0× + 500 km, under 2.5×.
    const legs = [leg('YUL', 'YVR', '08:00', 330, 'AC301'), leg('YVR', 'LHR', '13:30', 560, 'AC854')];
    expect(search('YUL', 'LHR', legs)).toEqual([]);
    expect(search('YUL', 'LHR', legs, { maxDetour: 2.5 })).toHaveLength(1);
    expect(search('YUL', 'LHR', legs, { maxDetour: Infinity, maxTotalMin: 600 })).toEqual([]);
    expect(DETOUR_SLACK_KM).toBe(500);
  });

  it('does not fly away from the goal after the first flight, nor stop abroad between two Canadian airports', () => {
    const away = [
      leg('CUN', 'YYZ', '07:00', 230, 'AC1'), // lands 11:50 ET
      leg('YYZ', 'YVR', '13:30', 300, 'AC2'), // lands 15:30 PT
      leg('YVR', 'LHR', '17:30', 560, 'AC3'),
    ];
    expect(search('CUN', 'LHR', away)).toEqual([]);
    expect(search('CUN', 'LHR', away, { backtrackKm: Infinity, maxDetour: Infinity })).toHaveLength(1);
    const abroad = [leg('YTZ', 'LGA', '07:00', 90, 'AC1'), leg('LGA', 'YYZ', '10:00', 90, 'AC2'), leg('YYZ', 'YQB', '13:00', 100, 'AC3')];
    expect(search('YTZ', 'YQB', abroad)).toEqual([]);
    expect(search('YTZ', 'YQB', abroad, { noForeignStopover: false, maxDetour: Infinity })).toHaveLength(1);
  });

  it('honours via and avoid', () => {
    const legs = [
      leg('YHZ', 'YUL', '06:00', 105, 'AC601'), leg('YUL', 'LHR', '12:00', 420, 'AC864'),
      leg('YHZ', 'YYZ', '06:00', 130, 'AC603'), leg('YYZ', 'LHR', '12:30', 420, 'AC848'),
    ];
    expect(search('YHZ', 'LHR', legs).map(i => i.hubs[0])).toEqual(['YUL', 'YYZ']);
    expect(search('YHZ', 'LHR', legs, { avoid: ['YUL'] }).map(i => i.hubs[0])).toEqual(['YYZ']);
    expect(search('YHZ', 'LHR', legs, { via: ['YUL'] }).map(i => i.hubs[0])).toEqual(['YUL']);
  });

  it('keeps every final flight, and Pareto prefixes per final flight: an extra flight must buy a later start', () => {
    const legs = [
      leg('YQB', 'YYZ', '08:00', 100, 'AC1'), // 2 legs, leaves 08:00, in YYZ 09:40
      leg('YQB', 'YUL', '09:30', 50, 'AC2'), // 3 legs, leaves 09:30
      leg('YUL', 'YYZ', '11:30', 80, 'AC3'), // in YYZ 12:50
      leg('YYZ', 'YVR', '14:00', 300, 'AC4'),
      leg('YYZ', 'YVR', '15:00', 300, 'AC5'),
    ];
    const its = search('YQB', 'YVR', legs);
    // Both final flights listed; the engine finds the 2-leg (earlier start) and the 3-leg (later start) for each.
    expect(keys(search('YQB', 'YVR', legs, { pruneExtraLegs: false })).sort()).toEqual(['AC1+AC4', 'AC1+AC5', 'AC2+AC3+AC4', 'AC2+AC3+AC5'].sort());
    // The 3-leg leaves later and lands at the same time: the shorter one that leaves no later wins.
    expect(keys(its).sort()).toEqual(['AC1+AC4', 'AC1+AC5']);
    // A 3-leg that leaves no later than a 2-leg reaching the same flight is dropped.
    const worse = [...legs.slice(0, 1), leg('YQB', 'YUL', '06:00', 50, 'AC2'), leg('YUL', 'YYZ', '08:00', 80, 'AC3'), legs[3]];
    expect(keys(search('YQB', 'YVR', worse))).toEqual(['AC1+AC4']);
    expect(keys(search('YQB', 'YVR', worse, { pruneExtraLegs: false }))).toEqual(['AC1+AC4']);
    // collapse 'best' keeps the latest start per final flight.
    expect(keys(search('YQB', 'YVR', legs, { collapse: 'best' })).sort()).toEqual(['AC2+AC3+AC4', 'AC2+AC3+AC5']);
  });

  it('drops a longer itinerary only when a shorter one departs no later and arrives no later (pruneExtraLegs)', () => {
    const legs = [
      leg('YUL', 'YVR', '09:00', 330, 'AC303'), // nonstop: leaves 09:00, lands 11:30 PT
      leg('YUL', 'YOW', '07:30', 40, 'AC1'), leg('YOW', 'YVR', '09:30', 330, 'AC2'), // leaves earlier, lands later: a standby fallback, kept
      leg('YUL', 'YOW', '10:30', 40, 'AC5'), leg('YOW', 'YVR', '12:30', 330, 'AC6'), // leaves later and lands later: buys nothing, dropped
    ];
    expect(keys(search('YUL', 'YVR', legs)).sort()).toEqual(['AC1+AC2', 'AC303']);
    expect(keys(search('YUL', 'YVR', legs, { pruneExtraLegs: false })).sort()).toEqual(['AC1+AC2', 'AC303', 'AC5+AC6']);
  });

  it('keeps partner options that save a flight, and counts them', () => {
    const legs = [
      leg('YYZ', 'FRA', '18:00', 480, 'AC876'), leg('FRA', 'BUD', '10:00', 90, 'AC9000', 'published', addDays(D, 1)),
      leg('YYZ', 'BUD', '19:00', 540, 'LH8', 'partner'),
    ];
    const its = search('YYZ', 'BUD', legs);
    expect(its.map(i => i.counts.partner).sort()).toEqual([0, 1]);
  });
});

describe('sorting', () => {
  const mk = (spec: [string, string, string, number, string, LegKind][]) =>
    routeItinerary(spec.map(([o, d, t0, m, f, k]) => leg(o, d, t0, m, f, k)));
  const a = mk([['YUL', 'YYZ', '06:00', 80, 'AC1', 'published'], ['YYZ', 'FRA', '09:00', 480, 'LH1', 'partner']]); // lands earliest, 1 partner
  const b = mk([['YUL', 'FRA', '12:00', 420, 'AC2', 'published']]); // 1 flight
  const c = mk([['YUL', 'YYZ', '07:00', 80, 'AC3', 'published'], ['YYZ', 'FRA', '13:00', 480, 'AC4', 'published']]); // 0 partner, 2 flights, lands last

  it('arrival: earliest arrival, then fewer legs', () => {
    expect(sortRoutes([c, b, a], 'arrival').map(i => i.key)).toEqual([a.key, b.key, c.key]);
  });

  it('legs: fewest flights, then arrival', () => {
    expect(sortRoutes([c, a, b], 'legs').map(i => i.key)).toEqual([b.key, a.key, c.key]);
  });

  it('partner: fewest partner flights, then legs, then arrival', () => {
    expect(sortRoutes([a, c, b], 'partner').map(i => i.key)).toEqual([b.key, c.key, a.key]);
  });

  it('is deterministic on ties (later departure, then key)', () => {
    const x = mk([['YUL', 'YVR', '08:00', 330, 'AC9', 'published']]);
    const y = { ...x, key: 'AC8', departUtc: x.departUtc };
    expect(ROUTE_COMPARATORS.arrival(x, y)).toBeGreaterThan(0);
    expect(ROUTE_COMPARATORS.arrival(y, x)).toBeLessThan(0);
  });
});

// ── Regression: the engine reproduces findItineraries ─────────────────────────

/** findItineraries and the engine's two-leg results, both in findItineraries order, as comparable rows. */
function both(from: string, to: string, day: string, c: ConnectOptions = {}): [string[], string[]] {
  const row = (i: Itinerary) => `${i.legs.map(l => `${l.flightNumber ?? 'EST'}@${l.depUtc}`).join('+')} ${i.layovers.join(',')} ${i.arrDayOffset}`;
  const old = findItineraries(from, to, day, c).map(row);
  const eng = searchRoutes({ from, to, dateKey: day }, scheduleNetwork(day), findItinerariesOptions(c))
    .filter(i => i.legs.length === 2)
    .sort(compareItineraries)
    .map(row);
  return [old, eng];
}

describe('regression: findItineraries', () => {
  it('matches on the fixture world (UTC layovers, date line, estimated legs, overnight)', () => {
    setScheduleSource([
      ...FIXTURE_ROUTES,
      route('YVR', 'YUL', rec('AC300', '06:00', '13:30', '2026-09-01', '2027-03-31'), rec('AC302', '08:00', '15:30', '2026-09-01', '2027-03-31')),
      route('YUL', 'YYZ', rec('AC400', '07:00', '08:20', '2026-09-01', '2027-03-31'), rec('AC402', '15:00', '16:20', '2026-09-01', '2027-03-31')),
      route('YHZ', 'YUL', rec('AC601', '13:00', '14:20', '2026-09-01', '2027-03-31')),
    ], FIXTURE_META);
    const cases: [string, string, string, ConnectOptions][] = [
      ['YHZ', 'LHR', '2026-10-05', {}],
      ['YVR', 'LHR', '2026-10-05', {}],
      ['YHZ', 'DEL', '2026-10-05', { allowOvernight: true }],
      ['YVR', 'SYD', '2026-10-05', {}],
      ['YHZ', 'LHR', '2026-10-05', { minConnect: 30, maxLayover: 600 }],
      ['YHZ', 'LHR', '2026-10-05', { avoidHubs: ['YYZ'] }],
      ['YHZ', 'LHR', '2026-10-05', { viaHubs: ['YYZ'] }],
    ];
    let compared = 0;
    for (const [f, t, d, c] of cases) {
      const [old, eng] = both(f, t, d, c);
      expect(eng, `${f}-${t} ${d} ${JSON.stringify(c)}`).toEqual(old);
      compared += old.length;
    }
    expect(compared).toBeGreaterThan(5);
  });

  it('matches with estimated hub legs (no hub-to-hub data)', () => {
    setScheduleSource([
      route('YHZ', 'YYZ', rec('AC603', '14:00', '15:30', '2026-10-01', '2026-10-31')),
      route('YYZ', 'LHR', rec('AC848', '18:00', '06:15', '2026-10-01', '2026-10-31')),
      route('YOW', 'LHR', rec('AC5', '18:00', '06:15', '2026-10-01', '2026-10-31')),
      route('YUL', 'LHR', rec('AC864', '22:10', '10:00', '2026-10-01', '2026-10-31')),
    ], { coverageFrom: '2026-10-01', coverageTo: '2026-10-31' });
    for (const from of ['YHZ', 'YVR', 'YYC']) {
      const [old, eng] = both(from, 'LHR', '2026-10-05');
      expect(old.length, from).toBeGreaterThan(0);
      expect(eng, from).toEqual(old);
    }
  });

  it('matches on the committed schedules for real pairs and days', () => {
    const start = getRouteSchedules().flatMap(r => r.schedules).reduce((m, s) => (s.fromDate < m ? s.fromDate : m), '9999');
    const days = [addDays(start, 10), addDays(start, 45), addDays(start, 120)];
    const pairs: [string, string][] = [['YUL', 'LIS'], ['YVR', 'LHR'], ['YHZ', 'CUN'], ['YYC', 'NRT'], ['YOW', 'PUJ'], ['YWG', 'CDG']];
    let compared = 0;
    for (const d of days) {
      for (const [f, t] of pairs) {
        for (const c of [{}, { allowOvernight: true }] as ConnectOptions[]) {
          const [old, eng] = both(f, t, d, c);
          expect(eng, `${f}-${t} ${d} ${JSON.stringify(c)}`).toEqual(old);
          compared += old.length;
        }
      }
    }
    expect(compared).toBeGreaterThan(50);
  });
});

// ── Over the installed schedules ──────────────────────────────────────────────

describe('findRoutes', () => {
  it('memoises per query and options, and forgets when the schedules change', () => {
    setScheduleSource(FIXTURE_ROUTES, FIXTURE_META);
    const a = findRoutes('YHZ', 'LHR', '2026-10-05');
    expect(a.length).toBeGreaterThan(0);
    expect(Object.isFrozen(a)).toBe(true);
    expect(findRoutes('YHZ', 'LHR', '2026-10-05')).toBe(a);
    expect(findRoutes('YHZ', 'LHR', '2026-10-05', { maxLegs: 2 })).not.toBe(a);
    expect(networkFor('2026-10-05')).toBe(networkFor('2026-10-05'));
    const v = scheduleVersion();
    setScheduleSource(FIXTURE_ROUTES, FIXTURE_META);
    expect(scheduleVersion()).toBe(v + 1);
    expect(findRoutes('YHZ', 'LHR', '2026-10-05')).not.toBe(a);
  });

  it('finds hub-to-hub, foreign-to-hub and foreign-to-foreign trips on the committed schedules', () => {
    const start = getRouteSchedules().flatMap(r => r.schedules).reduce((m, s) => (s.fromDate < m ? s.fromDate : m), '9999');
    const day = addDays(start, 14);
    const yulYvr = findRoutes('YUL', 'YVR', day);
    expect(yulYvr.some(i => i.legs.length === 1)).toBe(true);
    for (const it of yulYvr) {
      expect(it.origin).toBe('YUL');
      expect(it.dest).toBe('YVR');
      expect(it.counts.published).toBe(it.legs.length);
      for (let i = 1; i < it.legs.length; i++) expect(it.legs[i].origin).toBe(it.legs[i - 1].dest);
    }
    // No leg out of a non-hub Canadian airport is published.
    expect(findRoutes('YLW', 'YVR', day)).toEqual([]);
    // Foreign to foreign goes through a hub somewhere in the week.
    const week = Array.from({ length: 7 }, (_, i) => findRoutes('CUN', 'LHR', addDays(day, i))).flat();
    expect(week.length).toBeGreaterThan(0);
    expect(week.every(i => i.hubs.every(h => HUBS.some(x => x.code === h)))).toBe(true);
  });

  it('searches a full day of the committed schedules quickly', () => {
    const start = getRouteSchedules().flatMap(r => r.schedules).reduce((m, s) => (s.fromDate < m ? s.fromDate : m), '9999');
    findRoutes('YUL', 'YVR', addDays(start, 3)); // warm-up: time-zone formatters, JIT
    const pairs: [string, string][] = [['YUL', 'YVR'], ['YHZ', 'NRT'], ['CUN', 'LHR'], ['LIS', 'YVR'], ['YYZ', 'SYD']];
    const times: number[] = [];
    for (let i = 0; i < 4; i++) {
      for (const [f, t] of pairs) {
        resetRouteMemo();
        const t0 = performance.now();
        searchRoutes({ from: f, to: t, dateKey: addDays(start, 20 + i * 7) }, scheduleNetwork(addDays(start, 20 + i * 7)), { allowOvernight: true });
        times.push(performance.now() - t0);
      }
    }
    times.sort((x, y) => x - y);
    const median = times[Math.floor(times.length / 2)];
    // Measured ~5–15 ms per cold day on a laptop-class runner; the bound leaves room for slow CI.
    expect(median).toBeLessThan(50);
  });
});
