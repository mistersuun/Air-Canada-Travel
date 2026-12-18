import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { resetScheduleSource, setScheduleSource } from '../data/schedule-index';
import { addDays, todayKey } from '../utils/time';
import { greatCircleKm } from '../utils/geo';
import { carrierOf, findRoutes, resetRouteMemo } from './route-finder';
import {
  TRANSAT_STALE_DAYS, decodeTransat, installTransat, installedTransat, transatAt, transatBetween, transatDayNames, transatLeg,
  transatLegs, transatOperatesOn, transatPair, transatRowProblem, transatStale, transatVersion, type TransatRow,
} from './transat';

afterEach(() => {
  installTransat(null);
  resetScheduleSource();
  resetRouteMemo();
});

const raw = JSON.parse(readFileSync('public/data/transat.json', 'utf8')) as { v: number; rows: TransatRow[] };
const airports = JSON.parse(readFileSync('public/data/airports.json', 'utf8')) as { rows: string[][] };
const IATA = new Set(airports.rows.map(r => r[0]));
const pos = (code: string) => { const r = airports.rows.find(x => x[0] === code)!; return { lat: +r[4], lng: +r[5] }; };

describe('public/data/transat.json', () => {
  it('is a v1 file whose every row passes the schema', () => {
    expect(raw.v).toBe(1);
    expect(raw.rows.length).toBeGreaterThan(0);
    expect(raw.rows.map(r => [`${r.from}-${r.to}`, transatRowProblem(r)]).filter(([, p]) => p)).toEqual([]);
    expect(decodeTransat(raw)!.rows).toHaveLength(raw.rows.length);
  });

  it('uses airports that exist, https sources and dates checked within 180 days', () => {
    const today = todayKey();
    for (const r of raw.rows) {
      const id = `${r.from}-${r.to}`;
      expect(IATA.has(r.from), id).toBe(true);
      expect(IATA.has(r.to), id).toBe(true);
      expect(r.source.startsWith('https://'), id).toBe(true);
      expect(r.checked <= today, `${id} checked in the future`).toBe(true);
      expect(transatStale(r, today), `${id} was last checked ${r.checked}: re-check it`).toBe(false);
      expect((r.days ?? '').split('').every(d => '1234567'.includes(d)), id).toBe(true);
      expect(r.confidence === 'route' ? r.days === undefined : !!r.days, id).toBe(true);
    }
  });

  it('never invents times: only timed rows carry a flight or times', () => {
    for (const r of raw.rows.filter(x => x.confidence !== 'timed')) {
      expect([r.flight, r.dep, r.arr, r.arrDay]).toEqual([undefined, undefined, undefined, undefined]);
    }
  });

  it('starts every single-day row on a weekday it operates', () => {
    for (const r of raw.rows) expect(transatOperatesOn(r, r.validFrom) || (r.days ?? '').length !== 1, `${r.from}-${r.to}`).toBe(true);
  });

  it('has all three confidence levels, and a published window for each route row', () => {
    const by = (c: string) => raw.rows.filter(r => r.confidence === c);
    expect(by('route').length).toBeGreaterThan(0);
    expect(by('pattern').length).toBeGreaterThan(0);
    expect(by('timed').length).toBeGreaterThan(0);
    for (const r of by('route')) expect(r.validTo > r.validFrom, `${r.from}-${r.to}`).toBe(true);
  });

  it('has timed rows whose block times fit the distance at the real time zones', () => {
    for (const r of raw.rows.filter(x => x.confidence === 'timed')) {
      const leg = transatLeg(r, r.validFrom);
      const km = greatCircleKm(pos(r.from), pos(r.to));
      expect(leg.durationMin, `${r.flight} ${r.from}-${r.to}: ${leg.durationMin} min over ${Math.round(km)} km`).toBeGreaterThan((km / 950) * 60 + 20);
      expect(leg.durationMin, `${r.flight} ${r.from}-${r.to}: ${leg.durationMin} min over ${Math.round(km)} km`).toBeLessThan((km / 520) * 60 + 70);
    }
  });

  it('keeps timed rows clear of the clock changes (a fixed local time is only right inside one offset)', () => {
    for (const r of raw.rows.filter(x => x.confidence === 'timed')) {
      for (const k of ['2026-11-01', '2027-03-14', '2027-03-28']) expect(r.validFrom <= k && k <= r.validTo, `${r.flight} spans ${k}`).toBe(false);
    }
  });
});

const PATTERN: TransatRow = {
  from: 'YUL', to: 'LPA', days: '6', validFrom: '2026-12-12', validTo: '2027-04-04',
  source: 'https://example.com/a', checked: '2026-12-17', confidence: 'pattern',
};
const TIMED: TransatRow = {
  from: 'YUL', to: 'CUN', days: '27', validFrom: '2026-12-01', validTo: '2027-04-30', flight: 'TS201', dep: '09:00', arr: '12:30', arrDay: 0,
  source: 'https://example.com/b', checked: '2026-12-17', confidence: 'timed',
};

describe('rows', () => {
  it('rejects bad rows and keeps good ones', () => {
    expect(transatRowProblem(PATTERN)).toBeNull();
    expect(transatRowProblem(TIMED)).toBeNull();
    expect(transatRowProblem({ ...PATTERN, flight: 'TS1' })).not.toBeNull();
    expect(transatRowProblem({ ...TIMED, flight: 'AC201' })).toBe('flight');
    expect(transatRowProblem({ ...TIMED, dep: undefined })).toBe('dep');
    const ROUTE: TransatRow = { from: 'YUL', to: 'AUA', validFrom: '2026-12-12', validTo: '2027-03-27', source: 'https://example.com/r', checked: '2026-12-17', confidence: 'route' };
    expect(transatRowProblem(ROUTE)).toBeNull();
    expect(transatRowProblem({ ...ROUTE, days: '6' })).not.toBeNull();
    expect(transatRowProblem({ ...ROUTE, flight: 'TS1' })).not.toBeNull();
    expect(transatRowProblem({ ...PATTERN, days: undefined })).toBe('days');
    expect(transatRowProblem({ ...PATTERN, also: ['http://x'] })).toBe('also');
    expect(transatOperatesOn(ROUTE, '2026-12-14')).toBe(true);
    expect(transatOperatesOn(ROUTE, '2027-04-01')).toBe(false);
    expect(transatRowProblem({ ...PATTERN, days: '8' })).toBe('days');
    expect(transatRowProblem({ ...PATTERN, days: '66' })).toBe('days');
    expect(transatRowProblem({ ...PATTERN, source: 'http://x' })).toBe('source');
    expect(transatRowProblem({ ...PATTERN, validTo: '2026-01-01' })).toBe('validTo');
    expect(transatRowProblem({ ...PATTERN, to: 'YUL' })).toBe('to');
    expect(decodeTransat({ v: 2, rows: [] })).toBeNull();
    expect(decodeTransat({ v: 1, rows: [PATTERN, { nope: 1 }] })!.rows).toEqual([PATTERN]);
  });

  it('knows its weekdays and window', () => {
    expect(transatOperatesOn(PATTERN, '2026-12-12')).toBe(true);   // a Saturday
    expect(transatOperatesOn(PATTERN, '2026-12-13')).toBe(false);
    expect(transatOperatesOn(PATTERN, '2027-04-10')).toBe(false);  // after the window
    expect(transatDayNames('72', i => ['M', 'T', 'W', 'T', 'F', 'S', 'S'][i])).toBe('T, S');
  });

  it('flags a row last checked over 180 days ago', () => {
    expect(transatStale(PATTERN, addDays(PATTERN.checked, TRANSAT_STALE_DAYS))).toBe(false);
    expect(transatStale(PATTERN, addDays(PATTERN.checked, TRANSAT_STALE_DAYS + 1))).toBe(true);
  });

  it('selects rows by place and pair', () => {
    const rows = [PATTERN, TIMED];
    expect(transatAt('LPA', rows)).toEqual([PATTERN]);
    expect(transatAt('YUL', rows)).toHaveLength(2);
    expect(transatBetween('YUL', 'LPA', rows)).toEqual([PATTERN]);
    expect(transatBetween('LPA', 'YUL', rows)).toEqual([]);
    expect(transatPair('LPA', 'YUL', rows)).toEqual([PATTERN]);
  });
});

describe('legs', () => {
  it('makes legs only from timed rows, as Air Transat published legs', () => {
    expect(transatLegs([PATTERN], '2026-12-14', 1, 3)).toEqual([]);
    const legs = transatLegs([TIMED], '2026-12-14', 1, 3);
    expect(legs.map(l => l.dateKey)).toEqual(['2026-12-13', '2026-12-15']);   // the Sunday before and the Tuesday
    expect(legs.every(l => l.carrier === 'TS' && l.kind === 'published' && l.flightNumber === 'TS201')).toBe(true);
    const leg = transatLeg(TIMED, '2026-12-15');
    expect(leg.depLocal).toBe('09:00');
    expect(leg.durationMin).toBeGreaterThan(0);
  });
});

describe('route finder', () => {
  const opts = { maxLegs: 1 };

  it('carrierOf: a prefix is the carrier; only a missing number defaults to Air Canada', () => {
    expect(carrierOf('TS201')).toBe('TS');
    expect(carrierOf('AC864')).toBe('AC');
    expect(carrierOf(null)).toBe('AC');
    expect(carrierOf('Z')).toBe('');
  });

  it('adds a timed Air Transat direct only while installed, and leaves everything else unchanged', () => {
    setScheduleSource([]);
    const before = findRoutes('YUL', 'CUN', '2026-12-15', opts);
    expect(before.every(i => i.legs.every(l => l.carrier !== 'TS'))).toBe(true);
    const v = transatVersion();
    installTransat([TIMED]);
    expect(transatVersion()).toBe(v + 1);
    const on = findRoutes('YUL', 'CUN', '2026-12-15', opts);
    expect(on.some(i => i.legs.length === 1 && i.legs[0].carrier === 'TS' && i.key === 'TS201')).toBe(true);
    installTransat(null);
    expect(installedTransat()).toEqual([]);
    expect(findRoutes('YUL', 'CUN', '2026-12-15', opts).map(i => i.key)).toEqual(before.map(i => i.key));
  });

  it('never builds legs from route rows', () => {
    setScheduleSource([]);
    installTransat([{ from: 'YUL', to: 'AUA', validFrom: '2026-12-12', validTo: '2027-03-27', source: 'https://example.com/r', checked: '2026-12-17', confidence: 'route' }]);
    expect(findRoutes('YUL', 'AUA', '2026-12-14', opts).filter(i => i.legs.some(l => l.carrier === 'TS'))).toEqual([]);
  });

  it('never builds legs from pattern rows', () => {
    setScheduleSource([]);
    installTransat([PATTERN]);
    expect(findRoutes('YUL', 'LPA', '2026-12-12', opts).filter(i => i.legs.some(l => l.carrier === 'TS'))).toEqual([]);
  });
});
