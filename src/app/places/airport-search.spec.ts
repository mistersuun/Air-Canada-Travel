import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DESTINATIONS, HUBS } from '../data/destinations';
import { setLocale } from '../i18n/locale';
import {
  AIRPORTS_URL, airportOfRow, checkDates, cityForAirport, decideSearch, decodeAirports, fallbackAirports, isAcAirport, nearestHub, originFor,
  rowLabel, searchAirports, shortAirportName,
} from './airport-search';
import { decodeCities } from './city-index';
import { FIXTURE_AIRPORTS_FILE } from './testing/airports-fixture';
import { FIXTURE_CITIES_FILE } from './testing/cities-fixture';

const index = decodeAirports(FIXTURE_AIRPORTS_FILE)!;
const codes = (q: string, limit = 8) => searchAirports(index, q, limit).map(r => (r.indent ? '  ' : '') + r.code);

describe('decodeAirports', () => {
  it('decodes rows and keeps only metro groups with two known airports', () => {
    expect(index.airports.length).toBe(25);
    expect(index.byCode.get('SEZ')).toMatchObject({ city: 'Victoria', iso2: 'SC', lat: -4.67 });
    expect(index.byCode.get('LIS')!.alt).toEqual(['Lisbonne', 'Lisboa']);
    expect(index.metro.map(g => g.code)).toEqual(['YMQ', 'LON', 'PAR', 'TYO']);   // NYC: JFK and LGA are not in the file; HOU is also an airport's code
    expect(index.asOf).toBe('2026-12-01');
    expect(AIRPORTS_URL).toBe('data/airports.json');
  });

  it('rejects malformed files without throwing', () => {
    expect(decodeAirports(null)).toBeNull();
    expect(decodeAirports({ v: 2, rows: [] })).toBeNull();
    expect(decodeAirports({ v: 1, rows: 'x' })).toBeNull();
    expect(decodeAirports({ v: 1, rows: [['abc', 'x', 'y', 'CA', 1, 2], [1, 2]] })).toBeNull();
    expect(decodeAirports('garbage')).toBeNull();
  });

  it('skips bad rows and bad groups', () => {
    const f = decodeAirports({ v: 1, rows: [['AAA', 'A', 'a', 'CA', 1, 2], ['BBB', 'B', 'b', 'CA', 'x', 2]], metro: [['ZZZ', 'Z', 'Z', 'CA', ['AAA', 'BBB']], 'junk'] })!;
    expect(f.airports.map(a => a.code)).toEqual(['AAA']);
    expect(f.metro).toEqual([]);
  });

  it('falls back to Air Canada airports alone', () => {
    const fb = fallbackAirports();
    expect(fb.byCode.has('YUL')).toBe(true);
    expect(fb.byCode.has('LIS')).toBe(true);
    expect(searchAirports(fb, 'lisbon').map(r => r.code)).toEqual(['LIS']);
  });
});

describe('searchAirports', () => {
  it('ranks an exact IATA code first', () => {
    expect(codes('sez')[0]).toBe('SEZ');
    expect(codes('LIS')[0]).toBe('LIS');
    expect(codes('yul')[0]).toBe('YUL');
  });

  it('finds airports by city, accent-insensitively, and by airport name', () => {
    expect(codes('lisbon')).toEqual(['LIS']);
    expect(codes('québec')).toEqual(['YQB']);
    expect(codes('quebec')).toEqual(['YQB']);
    expect(codes('heathrow')).toEqual(['LHR']);
    expect(codes('trudeau')).toEqual(['YUL']);
    expect(codes('pearson')).toEqual(['YYZ']);
  });

  it('lists a country\'s airports for its English or French name', () => {
    expect(codes('Seychelles')).toEqual(['SEZ', 'PRI']);
    expect(codes('seychelles')).toEqual(['SEZ', 'PRI']);
    expect(codes('Japon').sort()).toEqual(['HND', 'KIX', 'NRT']);
    expect(codes('japan').filter(c => c.trim() !== 'TYO').map(c => c.trim()).sort()).toEqual(['HND', 'KIX', 'NRT']);
    expect(codes('Portugal')).toEqual(['LIS']);
    expect(codes('royaume-uni').map(c => c.trim()).sort()).toEqual(['LGW', 'LHR']);
  });

  it('shows the city group first, then its airports indented, Air Canada ones first', () => {
    expect(codes('montreal')).toEqual(['YMQ', '  YUL', '  YHU']);
    expect(codes('londres')).toEqual(['LON', '  LHR', '  LGW']);
    expect(codes('paris')).toEqual(['PAR', '  CDG', '  ORY']);
    const rows = searchAirports(index, 'montréal');
    expect(rows[0]).toMatchObject({ kind: 'city', code: 'YMQ', ac: true, indent: false, airports: ['YUL', 'YHU'] });
    expect(rows[1]).toMatchObject({ kind: 'airport', code: 'YUL', indent: true, ac: true });
    expect(rows[2]).toMatchObject({ code: 'YHU', ac: false });
  });

  it('finds a group by its metro code', () => {
    expect(codes('ymq')).toEqual(['YMQ', '  YUL', '  YHU']);
    expect(codes('tyo')[0]).toBe('TYO');
  });

  it('puts Air Canada airports before others of the same tier', () => {
    // 'international' is a word of most airport names: all one tier.
    const flags = searchAirports(index, 'international', 20).map(r => r.ac);
    expect(flags).toContain(false);
    expect(flags).toEqual([...flags].sort((x, y) => Number(y) - Number(x)));
  });

  it('marks Air Canada airports and not others', () => {
    expect(searchAirports(index, 'sez')[0].ac).toBe(false);
    expect(searchAirports(index, 'lis')[0].ac).toBe(true);
    expect(isAcAirport('YYZ')).toBe(true);
    expect(isAcAirport('SEZ')).toBe(false);
  });

  it('answers in French names when the UI is French', () => {
    setLocale('fr');
    const g = searchAirports(index, 'londres')[0];
    expect(g.title).toBe('Londres');
    expect(g.country).toBe('Royaume-Uni');
    expect(searchAirports(index, 'yul')[0].country).toBe('Canada');
  });

  it('returns [] for short, empty or unmatched queries and a missing index', () => {
    expect(codes('s')).toEqual([]);
    expect(codes('')).toEqual([]);
    expect(codes('qqqqq')).toEqual([]);
    expect(searchAirports(null, 'sez')).toEqual([]);
    expect(searchAirports(index, 'sez', 0)).toEqual([]);
  });

  it('respects the limit', () => {
    expect(codes('japan', 2).length).toBe(2);
  });

  it('formats rows', () => {
    const r = searchAirports(index, 'yul')[0];
    expect(rowLabel(r, 'all airports')).toBe('YUL · Montreal–Pierre Elliott Trudeau · Montréal, Canada');
    const g = searchAirports(index, 'ymq')[0];
    expect(rowLabel(g, 'all airports')).toBe('YMQ · Montréal (all airports) · Canada');
    expect(shortAirportName('Seychelles International Airport')).toBe('Seychelles');
    expect(shortAirportName('Airport')).toBe('Airport');
  });
});

describe('searchAirports, other names and several words', () => {
  it('finds a city by its French name', () => {
    for (const [q, code] of [['Lisbonne', 'LIS'], ['Genève', 'GVA'], ['Bruxelles', 'BRU'], ['Barcelone', 'BCN'], ['Le Caire', 'CAI'], ['Venise', 'VCE'], ['Athènes', 'ATH']]) {
      expect(codes(q)[0], q).toBe(code);
      expect(codes(q.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase())[0], q).toBe(code);
    }
  });

  it('matches every word of a multi-word query', () => {
    expect(codes('montreal pierre')).toEqual(['YUL']);
    expect(codes('paris orly')).toEqual(['ORY']);
    expect(codes('lisbon qqqq')).toEqual([]);
  });

  it('never lists a city group under the code of an airport', () => {
    expect(codes('houston').sort()).toEqual(['HOU', 'IAH']);
    expect(searchAirports(index, 'hou')[0]).toMatchObject({ kind: 'airport', code: 'HOU' });
  });
});

describe('choosing an airport', () => {
  it('a city group stands for its Air Canada airport', () => {
    const g = searchAirports(index, 'montreal')[0];
    expect(airportOfRow(g, 'from')).toBe('YUL');
    expect(airportOfRow(g, 'to')).toBe('YUL');
    const lon = searchAirports(index, 'london')[0];
    expect(airportOfRow(lon, 'to')).toBe('LHR');   // LHR is an Air Canada destination
    expect(airportOfRow({ airports: ['SEZ', 'PRI'] }, 'to')).toBe('SEZ');
  });

  it('finds the nearest hub', () => {
    expect(nearestHub({ lat: 45.52, lng: -73.42 }).code).toBe('YUL');   // Saint-Hubert
    expect(nearestHub({ lat: 43.46, lng: -80.38 }).code).toBe('YYZ');   // Kitchener
  });

  it('matches an airport to the city it belongs to', () => {
    const cities = decodeCities(FIXTURE_CITIES_FILE)!;
    expect(cityForAirport(cities, index.byCode.get('SEZ')!)?.name).toBe('Victoria');
    expect(cityForAirport(cities, index.byCode.get('YUL')!)?.name).toBe('Montréal');
    expect(cityForAirport(cities, index.byCode.get('LIS')!)?.name).toBe('Lisbon');
    expect(cityForAirport(cities, index.byCode.get('PRI')!)?.name).toBe('Victoria');   // none by name: the biggest within 60 km
    expect(cityForAirport(cities, index.byCode.get('ZZZ')!)).toBeNull();
  });
});

describe('decideSearch', () => {
  const pos = (c: string) => index.byCode.get(c) ?? null;
  /** YHU (Saint-Hubert) and SEZ have no Air Canada schedules in this world; every other airport does. */
  const flies = (c: string) => c !== 'YHU' && c !== 'SEZ' && c !== 'YLW';
  const base = { dep: '2027-03-01', ret: '2027-03-08', pos, flies };

  it('sends a hub to an AC destination to the planner, with dates', () => {
    expect(decideSearch({ ...base, from: 'YUL', to: 'LIS' })).toEqual({
      kind: 'plan', to: 'LIS', origin: { hub: 'YUL', fromCode: null }, dep: '2027-03-01', ret: '2027-03-08',
    });
  });

  it('keeps no dates when none are set, and drops a return that is not after the departure', () => {
    expect(decideSearch({ ...base, from: 'YUL', to: 'LIS', dep: null, ret: '2027-03-08' })).toMatchObject({ dep: null, ret: null });
    expect(decideSearch({ ...base, from: 'YUL', to: 'LIS', ret: '2027-03-01' })).toMatchObject({ dep: '2027-03-01', ret: null });
  });

  it('sends a From that is not a hub to the results page, and keeps the nearest hub for Reach', () => {
    expect(decideSearch({ ...base, from: 'YKF', to: 'LIS' })).toEqual({ kind: 'routes', from: 'YKF', to: 'LIS', dep: '2027-03-01', ret: '2027-03-08' });
    expect(decideSearch({ ...base, from: 'LIS', to: 'CDG' })).toMatchObject({ kind: 'routes', from: 'LIS', to: 'CDG' });
    expect(decideSearch({ ...base, from: 'YKF', to: 'SEZ' })).toMatchObject({ kind: 'reach', to: 'SEZ', origin: { hub: 'YYZ', fromCode: 'YKF' } });
    expect(originFor('YKF', pos)).toEqual({ hub: 'YYZ', fromCode: 'YKF' });
    expect(originFor('XXX', pos)).toBeNull();
  });

  it('sends an airport Air Canada does not fly to to Reach, unless the route finder reaches it', () => {
    expect(decideSearch({ ...base, from: 'YUL', to: 'SEZ' })).toMatchObject({ kind: 'reach', to: 'SEZ', origin: { hub: 'YUL' } });
    const routable = (f: string, t: string, d: string | null) => f === 'YUL' && t === 'SEZ' && d === '2027-03-01';
    expect(decideSearch({ ...base, from: 'YUL', to: 'SEZ', routable })).toEqual({ kind: 'routes', from: 'YUL', to: 'SEZ', dep: '2027-03-01', ret: '2027-03-08' });
    expect(decideSearch({ ...base, from: 'YYZ', to: 'SEZ', routable })).toMatchObject({ kind: 'reach' });
  });

  it('asks the route finder for the day it will search, with a partner leg: Seychelles from a hub, a non-hub From and a return', () => {
    const seen: [string, string, string | null][] = [];
    const routable = (f: string, t: string, d: string | null) => { seen.push([f, t, d]); return true; };
    expect(decideSearch({ ...base, from: 'YUL', to: 'SEZ', ret: null, routable })).toEqual({ kind: 'routes', from: 'YUL', to: 'SEZ', dep: '2027-03-01', ret: null });
    expect(decideSearch({ ...base, from: 'YUL', to: 'SEZ', dep: null, ret: null, routable })).toEqual({ kind: 'routes', from: 'YUL', to: 'SEZ', dep: null, ret: null });
    expect(seen).toEqual([['YUL', 'SEZ', '2027-03-01'], ['YUL', 'SEZ', null]]);
    // A hub never needs the finder: it is Air Canada's own.
    seen.length = 0;
    decideSearch({ ...base, from: 'YUL', to: 'YVR', routable });
    expect(seen).toEqual([]);
    // No routing that day: Reach, as before.
    expect(decideSearch({ ...base, from: 'YUL', to: 'SEZ', routable: () => false })).toMatchObject({ kind: 'reach', to: 'SEZ', origin: { hub: 'YUL' } });
  });

  it('sends a hub as To to the results page, never to Reach or the planner', () => {
    expect(decideSearch({ ...base, from: 'YUL', to: 'YVR' })).toMatchObject({ kind: 'routes', from: 'YUL', to: 'YVR' });
    expect(decideSearch({ ...base, from: 'YUL', to: 'YYZ', dep: null })).toEqual({ kind: 'routes', from: 'YUL', to: 'YYZ', dep: null, ret: null });
    expect(decideSearch({ ...base, from: 'YKF', to: 'YUL' })).toMatchObject({ kind: 'routes', from: 'YKF', to: 'YUL' });
    expect(decideSearch({ ...base, from: 'LIS', to: 'YUL' })).toMatchObject({ kind: 'routes', from: 'LIS', to: 'YUL', dep: '2027-03-01' });
  });

  it('searches a non-hub From with no schedules from the nearest hub, as before wave 2 (and says so with fromCode)', () => {
    expect(decideSearch({ ...base, from: 'YHU', to: 'LIS' })).toEqual({
      kind: 'plan', to: 'LIS', origin: { hub: 'YUL', fromCode: 'YHU' }, dep: '2027-03-01', ret: '2027-03-08',
    });
    expect(decideSearch({ ...base, from: 'YHU', to: 'YVR' })).toEqual({
      kind: 'routes', from: 'YUL', to: 'YVR', dep: '2027-03-01', ret: '2027-03-08', fromCode: 'YHU',
    });
    expect(decideSearch({ ...base, from: 'YHU', to: 'SEZ' })).toMatchObject({ kind: 'reach', to: 'SEZ', origin: { hub: 'YUL', fromCode: 'YHU' } });
    expect(decideSearch({ ...base, from: 'YHU', to: 'YUL' })).toEqual({ kind: 'sameHub', origin: { hub: 'YUL', fromCode: 'YHU' } });
    // With schedules the airport is searched from itself; a hub never needs them.
    expect(decideSearch({ ...base, from: 'YKF', to: 'YUL' })).toMatchObject({ kind: 'routes', from: 'YKF' });
    expect(decideSearch({ ...base, from: 'YUL', to: 'LIS', flies: () => false })).toMatchObject({ kind: 'plan', origin: { hub: 'YUL', fromCode: null } });
  });

  it('refuses the same airport and empty fields', () => {
    expect(decideSearch({ ...base, from: 'LIS', to: 'LIS' })).toEqual({ kind: 'same' });
    expect(decideSearch({ ...base, from: 'YUL', to: '' })).toEqual({ kind: 'unknown' });
    expect(decideSearch({ ...base, from: 'XXX', to: 'SEZ' })).toEqual({ kind: 'unknown' });
  });
});

describe('checkDates', () => {
  it('needs a departure for a return, and the return after it', () => {
    expect(checkDates(null, '2027-03-08', '2027-03-01', null)).toEqual({ kind: 'retNoDep' });
    expect(checkDates('2027-03-08', '2027-03-01', '2027-03-01', null)).toEqual({ kind: 'retBeforeDep' });
    expect(checkDates('2027-03-08', '2027-03-08', '2027-03-01', null)).toEqual({ kind: 'retBeforeDep' });
    expect(checkDates(null, null, '2027-03-01', null)).toBeNull();
  });

  it('refuses a past departure and dates after the last published schedule', () => {
    expect(checkDates('2027-02-28', null, '2027-03-01', null)).toEqual({ kind: 'depPast', date: '2027-03-01' });
    expect(checkDates('2027-03-01', null, '2027-03-01', '2027-12-03')).toBeNull();
    expect(checkDates('2027-12-04', null, '2027-03-01', '2027-12-03')).toEqual({ kind: 'beyond', date: '2027-12-03' });
    expect(checkDates('2027-12-01', '2027-12-10', '2027-03-01', '2027-12-03')).toEqual({ kind: 'beyond', date: '2027-12-03' });
  });
});

describe('public/data/airports.json', () => {
  const text = readFileSync('public/data/airports.json', 'utf8');
  const real = decodeAirports(JSON.parse(text))!;

  it('is small, licensed, and covers every Air Canada airport', () => {
    expect(text.length).toBeLessThan(400_000);
    expect(JSON.parse(text).licence).toBe('Public domain (OurAirports)');
    expect(real.airports.length).toBeGreaterThan(2000);
    const missing = [...DESTINATIONS, ...HUBS].map(a => a.code).filter(c => !real.byCode.has(c));
    expect(missing).toEqual([]);
  });

  it('finds the airports the search is for', () => {
    expect(searchAirports(real, 'sez')[0].code).toBe('SEZ');
    expect(searchAirports(real, 'Seychelles').map(r => r.code)).toContain('SEZ');
    expect(searchAirports(real, 'Japon').map(r => r.code).length).toBeGreaterThan(3);
    expect(searchAirports(real, 'montreal').slice(0, 3).map(r => r.code)).toEqual(['YMQ', 'YUL', 'YHU']);
    expect(searchAirports(real, 'mirabel').map(r => r.code)).not.toContain('YMX');
    for (const [q, code] of [['Lisbonne', 'LIS'], ['Genève', 'GVA'], ['Bruxelles', 'BRU'], ['Barcelone', 'BCN'], ['Le Caire', 'CAI'], ['Venise', 'VCE'], ['Athènes', 'ATH']]) {
      expect(searchAirports(real, q).map(r => r.code), q).toContain(code);
    }
    expect(searchAirports(real, 'Montreal pierre')[0].code).toBe('YUL');
  });

  it('has no group sharing an airport code, and no unused country block', () => {
    const groups = real.metro.map(g => g.code);
    expect(groups.filter(c => real.byCode.has(c))).toEqual([]);
    expect(JSON.parse(text).countries).toBeUndefined();
  });
});
