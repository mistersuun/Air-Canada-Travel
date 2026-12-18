import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n/locale';
import { weekdayIndex } from '../utils/time';
import type { TransatRow } from './transat';
import {
  dayFacts, dotDays, firstDotDay, hasDot, isTransatFlight, refFromRouteLeg, rowWindow, routeRows, timedLine, transatDestinations,
  transatMonths, transatNear, transatRef,
} from './transat-days';
import { transatLeg } from './transat';

const src = { source: 'https://example.com/x', checked: '2026-12-17' };
// 2027-01-09 is a Saturday (ISO 6), 2027-01-10 a Sunday (7).
const PATTERN: TransatRow = { from: 'YUL', to: 'LPA', days: '6', validFrom: '2026-12-12', validTo: '2027-03-13', validToInferred: true, confidence: 'pattern', ...src };
const TIMED: TransatRow = { from: 'YUL', to: 'LPA', days: '67', validFrom: '2027-01-02', validFromInferred: true, validTo: '2027-02-28', flight: 'TS456', dep: '19:45', arr: '07:35', arrDay: 1, confidence: 'timed', ...src };
const ROUTE: TransatRow = { from: 'YUL', to: 'AUA', validFrom: '2026-12-12', validTo: '2027-03-27', confidence: 'route', ...src };
const ROWS = [PATTERN, TIMED, ROUTE];

afterEach(() => setLocale('en'));

describe('transat day facts (the calendar dots)', () => {
  it('the fixture dates are the weekdays the specs name', () => {
    expect(weekdayIndex('2027-01-09') + 1).toBe(6);
    expect(weekdayIndex('2027-01-10') + 1).toBe(7);
  });

  it('a pattern row dots only its published weekday inside its dates', () => {
    expect(hasDot([PATTERN], '2027-01-09')).toBe(true);
    expect(hasDot([PATTERN], '2027-01-10')).toBe(false);
    expect(hasDot([PATTERN], '2026-12-05')).toBe(false); // a Saturday before the start
  });

  it('never dots past an inferred end or before an inferred start', () => {
    // PATTERN ends 2027-03-13 (inferred): Saturday 2027-03-20 is past it. TIMED starts 2027-01-02 (inferred): Sat 2026-12-26 is before.
    expect(hasDot([PATTERN], '2027-03-20')).toBe(false);
    expect(hasDot([TIMED], '2026-12-26')).toBe(false);
    expect(hasDot([TIMED], '2027-03-06')).toBe(false); // past its end 2027-02-28
    expect(hasDot([TIMED], '2027-01-02')).toBe(true);
  });

  it('a route row never gives a dot, only a season note on the day', () => {
    expect(hasDot([ROUTE], '2027-01-09')).toBe(false);
    const f = dayFacts([ROUTE], '2027-01-09');
    expect(f.seasonOnly).toEqual([ROUTE]);
    expect(f.timed).toEqual([]);
    expect(f.pattern).toEqual([]);
    expect(dayFacts([ROUTE], '2027-04-10').seasonOnly).toEqual([]);
  });

  it('dayFacts splits timed, pattern and season-only rows', () => {
    const f = dayFacts(ROWS.filter(r => r.to === 'LPA'), '2027-01-09');
    expect(f.timed.map(r => r.flight)).toEqual(['TS456']);
    expect(f.pattern).toEqual([PATTERN]);
  });

  it('dotDays lists exactly the operating days', () => {
    const keys = ['2027-01-08', '2027-01-09', '2027-01-10', '2027-01-16'];
    expect([...dotDays([PATTERN], keys)]).toEqual(['2027-01-09', '2027-01-16']);
  });

  it('firstDotDay finds the first operating day, null when there is none', () => {
    expect(firstDotDay([PATTERN], '2026-12-18')).toBe('2026-12-19');
    expect(firstDotDay([ROUTE], '2026-12-18')).toBeNull();
    expect(firstDotDay([], '2026-12-18')).toBeNull();
  });

  it('months run from today to the last month any row covers, none without a live row', () => {
    expect(transatMonths([PATTERN], '2026-12-18')).toEqual(['2026-12', '2027-01', '2027-02', '2027-03']);
    expect(transatMonths([PATTERN], '2027-06-01')).toEqual([]);
  });

  it('destinations are the airports still on sale from the home airport, sorted', () => {
    expect(transatDestinations(ROWS, 'YUL', '2026-12-18')).toEqual(['AUA', 'LPA']);
    expect(transatDestinations(ROWS, 'YUL', '2027-03-20')).toEqual(['AUA']);
    expect(transatDestinations(ROWS, 'YYZ', '2026-12-18')).toEqual([]);
  });

  it('routeRows keeps one direction', () => {
    expect(routeRows(ROWS, 'YUL', 'LPA')).toHaveLength(2);
    expect(routeRows(ROWS, 'LPA', 'YUL')).toHaveLength(0);
  });
});

describe('transat Reach nearness', () => {
  it('lists the airports within the radius of a point, nearest first, using the given positions', () => {
    const pos: Record<string, { lat: number; lng: number }> = { LPA: { lat: 27.93, lng: -15.39 }, AUA: { lat: 12.5, lng: -70 } };
    const near = transatNear(ROWS, 'YUL', { lat: 28.1, lng: -15.4 }, 150, c => pos[c] ?? null);
    expect(near.map(n => n.code)).toEqual(['LPA']);
    expect(near[0].km).toBeLessThan(30);
    expect(transatNear(ROWS, 'YUL', { lat: 0, lng: 0 }, 150, () => null)).toEqual([]);
  });
});

describe('transat words and saved flights', () => {
  it('words the window: inferred ends are never a firm range', () => {
    expect(rowWindow(PATTERN)).toContain('season end not published');
    expect(rowWindow(TIMED)).toContain('Until');
    expect(rowWindow({ ...ROUTE, validFrom: '2026-12-12' })).toContain('–');
  });

  it('words a timed row with the next-day marker, in French with a no-break space handled by the catalogue', () => {
    expect(timedLine(TIMED, '24h')).toContain('TS456');
    expect(timedLine(TIMED, '24h')).toContain('+1');
    setLocale('fr');
    expect(timedLine(TIMED, '24h')).toContain('heures locales');
  });

  it('saves a timed row as the snapshot the traveller saw', () => {
    const ref = transatRef(TIMED, '2027-01-09');
    expect(ref).toMatchObject({ flightNumber: 'TS456', origin: 'YUL', dest: 'LPA', dateKey: '2027-01-09', depLocal: '19:45', arrLocal: '07:35', arrDateKey: '2027-01-10', aircraft: null });
    expect(refFromRouteLeg(transatLeg(TIMED, '2027-01-09'))).toEqual(ref);
  });

  it('knows an Air Transat flight number', () => {
    expect(isTransatFlight('TS456')).toBe(true);
    expect(isTransatFlight('ts 12')).toBe(true);
    expect(isTransatFlight('AC812')).toBe(false);
    expect(isTransatFlight('EST')).toBe(false);
    expect(isTransatFlight(null)).toBe(false);
  });
});
