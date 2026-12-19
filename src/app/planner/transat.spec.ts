import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { resetScheduleSource, setScheduleSource } from '../data/schedule-index';
import { addDays } from '../utils/time';
import { greatCircleKm } from '../utils/geo';
import { rec, route } from '../data/testing/schedule-fixtures';
import { findRoutes, resetRouteMemo } from './route-finder';
import {
  TRANSAT_STALE_DAYS, decodeTransat, installTransat, installedTransat, transatAt, transatBetween, transatDayNames, transatLeg,
  transatLegs, transatLive, transatOperatesOn, transatPair, transatRowProblem, transatStale, transatVersion, type TransatRow,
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

  it('uses airports that exist, https sources and sane check dates (against the file\'s own newest date, not the clock)', () => {
    // No real clock: the 180-day staleness is a UI tag (transat-card), so this suite never goes red with time.
    // Live rows (weekly AeroDataBox job) are re-dated each run, so the file's age is that of its curated rows.
    const newest = raw.rows.filter(r => !r.origin).map(r => r.checked).sort().at(-1)!;
    const today = raw.rows.map(r => r.checked).sort().at(-1)!;
    for (const r of raw.rows) {
      const id = `${r.from}-${r.to}`;
      expect(IATA.has(r.from), id).toBe(true);
      expect(IATA.has(r.to), id).toBe(true);
      expect(r.source.startsWith('https://'), id).toBe(true);
      expect(r.checked <= today, `${id} checked in the future`).toBe(true);
      expect(r.origin === 'aerodatabox' || transatStale(r, addDays(newest, 30)), `${id} was checked ${r.checked}: rows in one file are checked together`).toBe(false);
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
    // Live rows are split by the job at the offsets it observed, so they may start on a change day.
    for (const r of raw.rows.filter(x => x.confidence === 'timed' && !x.origin)) {
      // Barcelona starts 27 Oct (the source's effective date) and so spans Canada's 1 Nov change: the page publishes
      // local times and the conversion uses each airport's own zone, so only the block time shifts (checked above).
      const keys = r.to === 'BCN' || r.from === 'BCN' ? ['2027-03-14', '2027-03-28'] : ['2026-11-01', '2027-03-14', '2027-03-28'];
      for (const k of keys) expect(r.validFrom <= k && k <= r.validTo, `${r.flight} spans ${k}`).toBe(false);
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
    expect(transatRowProblem({ ...TIMED, origin: 'aerodatabox' })).toBeNull();
    expect(transatRowProblem({ ...TIMED, origin: 'other' as 'aerodatabox' })).toBe('origin');
    expect(transatLive({ origin: 'aerodatabox' })).toBe(true);
    expect(transatLive({})).toBe(false);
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
  it('makes a nonstop flight from a timed row', () => {
    const leg = transatLeg(TIMED, '2026-12-15');
    expect(leg.carrier).toBe('TS');
    expect(leg.flightNumber).toBe('TS201');
    expect(leg.depLocal).toBe('09:00');
    expect(leg.durationMin).toBeGreaterThan(0);
  });
  it('makes legs only from timed rows, on the days they operate', () => {
    expect(transatLegs([PATTERN], '2026-12-14', 1, 3)).toEqual([]);
    expect(transatLegs([TIMED], '2026-12-14', 1, 3).map(l => l.dateKey)).toEqual(['2026-12-13', '2026-12-15']);
  });
});

describe('route finder', () => {
  const ac = route('YUL', 'CUN', rec('AC1', '08:00', '12:00', '2026-12-01', '2027-04-30'));
  const opts = { maxLegs: 3 };

  it('with an Air Transat discount only Air Transat timed flights are searched; with Air Canada, only Air Canada', () => {
    setScheduleSource([ac, route('CUN', 'YYZ', rec('AC2', '14:00', '17:00', '2026-12-01', '2027-04-30'))]);
    const base = findRoutes('YUL', 'CUN', '2026-12-15', opts);
    expect(base.every(i => i.legs.every(l => l.carrier === 'AC'))).toBe(true);
    installTransat([TIMED, PATTERN]);
    const v = transatVersion();
    const ts = findRoutes('YUL', 'CUN', '2026-12-15', opts);
    expect(ts.map(i => i.key)).toEqual(['TS201']);
    expect(ts.every(i => i.legs.every(l => l.carrier === 'TS'))).toBe(true);
    // AC flights are not offered, and a TS flight never joins an AC one (YUL-CUN-YYZ would need AC2).
    expect(findRoutes('YUL', 'YYZ', '2026-12-15', opts)).toEqual([]);
    installTransat(null);
    expect(transatVersion()).toBe(v + 1);
    expect(findRoutes('YUL', 'CUN', '2026-12-15', opts).map(i => i.key)).toEqual(base.map(i => i.key));
  });

  it('an empty Air Transat list (still loading) searches nothing, not Air Canada', () => {
    setScheduleSource([ac]);
    installTransat([]);
    expect(findRoutes('YUL', 'CUN', '2026-12-15', opts)).toEqual([]);
  });

  it('never builds legs from route or pattern rows', () => {
    setScheduleSource([]);
    installTransat([PATTERN, { from: 'YUL', to: 'AUA', validFrom: '2026-12-12', validTo: '2027-03-27', source: 'https://example.com/r', checked: '2026-12-17', confidence: 'route' }]);
    expect(findRoutes('YUL', 'LPA', '2026-12-12', opts)).toEqual([]);
    expect(findRoutes('YUL', 'AUA', '2026-12-14', opts)).toEqual([]);
  });
});

describe('inferred dates', () => {
  it('accepts the optional flags only as booleans', () => {
    expect(transatRowProblem({ ...PATTERN, validToInferred: true, validFromInferred: true })).toBeNull();
    expect(transatRowProblem({ ...PATTERN, validToInferred: 'yes' })).toBe('validToInferred');
  });
  it('every row whose source gives no end date is flagged (clock-change eves and season edges are our horizon, not the source\'s)', () => {
    const curated = raw.rows.filter(r => !r.origin); // live rows state observed dates
    const noEnd = curated.filter(r => r.validToInferred);
    expect(noEnd.length).toBeGreaterThan(10);
    // A row that stops the day before Canada's March clock change, or a route row that runs to the season edge we chose, is never a stated end.
    for (const r of curated.filter(x => x.validTo === '2027-03-13' || (x.confidence === 'route' && x.validTo === '2027-03-27'))) expect(r.validToInferred, `${r.from}-${r.to} ${r.flight ?? r.confidence}`).toBe(true);
    // A row that starts on the day after a clock change is a continuation of a stated row.
    for (const r of curated.filter(x => ['2027-03-14', '2027-03-15'].includes(x.validFrom))) expect(r.validFromInferred, `${r.from}-${r.to}`).toBe(true);
    // Québec–Nantes states both ends (16 Dec–13 Jan), so it is not flagged.
    expect(raw.rows.filter(r => r.flight === 'TS604' || r.flight === 'TS605').every(r => !r.validToInferred)).toBe(true);
    expect(raw.rows.filter(r => r.to === 'DSS').every(r => r.validTo === '2027-03-26' && !r.validToInferred)).toBe(true);
  });
  it('starts Montréal–Barcelona on the source effective date, 27 Oct 2026', () => {
    const out = raw.rows.find(r => r.flight === 'TS260')!;
    expect(out.validFrom).toBe('2026-10-27');
    expect(transatOperatesOn(out, '2026-10-27')).toBe(true);   // a Tuesday
    expect(raw.rows.find(r => r.flight === 'TS261')!.validFrom).toBe('2026-10-28');
  });
  it('Aruba, Barbados and Los Cabos carry the day codes of the cited page', () => {
    const days = (to: string) => raw.rows.find(r => r.from === 'YUL' && r.to === to)!;
    expect([days('AUA').days, days('BGI').days, days('SJD').days]).toEqual(['6', '37', '4']);
  });
});
