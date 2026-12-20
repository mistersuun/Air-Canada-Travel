import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetScheduleSource, setScheduleSource, type ScheduleRoute } from '../data/schedule-index';
import type { TransatRow } from '../planner/transat';
import { decodeGround } from '../places/timetable';
import { setGroundTimetables } from '../places/timetable';
import { datedFlights, homeArea, homeLink, nonstopFrom, outBack, regionOf, routeRow } from './network';

const rec = (flightNumber: string, departure: string, arrival: string, days = 'Mon,Tue,Wed,Thu,Fri,Sat,Sun') => ({
  fromDate: '2027-01-01', toDate: '2027-03-31', days, flightNumber, departure, arrival, aircraft: '789',
});
const route = (o: string, d: string, ...r: ReturnType<typeof rec>[]): ScheduleRoute => ({ originCode: o, destinationCode: d, schedules: r });

// YUL: CDG daily, CUN Tue/Sat, LIS Mon; YQB: CUN Sat; YYZ: CDG daily; CDG back to YUL, YQB (Fri), YYZ; CUN back to YUL, YOW.
const ROUTES: ScheduleRoute[] = [
  route('YUL', 'CDG', rec('AC870', '21:00', '10:00')), route('YUL', 'CUN', rec('AC1', '08:00', '12:00', 'Tue,Sat')), route('YUL', 'LIS', rec('AC880', '21:00', '09:00', 'Mon')),
  route('YQB', 'CUN', rec('AC5', '09:00', '13:00', 'Sat')), route('YYZ', 'CDG', rec('AC900', '20:00', '08:00')),
  route('CDG', 'YUL', rec('AC871', '11:00', '13:30')), route('CDG', 'YQB', rec('AC875', '11:30', '13:40', 'Fri')), route('CDG', 'YYZ', rec('AC901', '12:00', '15:00')),
  route('CUN', 'YUL', rec('AC2', '13:00', '17:00', 'Tue,Sat')), route('CUN', 'YOW', rec('AC6', '14:00', '18:00', 'Sat')),
];
const TS_ROWS: TransatRow[] = [
  { from: 'YUL', to: 'FAO', validFrom: '2027-01-01', validTo: '2027-03-31', source: 'https://example.com/x', checked: '2026-12-17', confidence: 'route' },
  { from: 'YUL', to: 'LPA', days: '6', validFrom: '2027-01-01', validTo: '2027-03-31', source: 'https://example.com/x', checked: '2026-12-17', confidence: 'timed', flight: 'TS456', dep: '19:45', arr: '07:35', arrDay: 1 },
];
const WIN = { from: '2027-02-01', to: '2027-02-28' };   // Mon Feb 1

beforeEach(() => setScheduleSource(ROUTES));
afterEach(() => { resetScheduleSource(); setGroundTimetables(null); });

describe('home area', () => {
  it('is the home airport plus the Canadian hubs within about 550 km, nearest first, without the island airport', () => {
    expect(homeArea('YUL')).toEqual(['YUL', 'YOW', 'YQB', 'YYZ']);
    expect(homeArea('YYZ')).toEqual(['YYZ', 'YOW', 'YUL']);
  });
  it('uses the traveller’s own set, hubs only, home first', () => {
    expect(homeArea('YUL', ['YQB', 'YHZ', 'XXX'])).toEqual(['YUL', 'YQB', 'YHZ']);
    expect(homeArea('YUL', ['YUL', 'YTZ'])).toEqual(['YUL', 'YTZ']);
  });
});

describe('nonstop destinations', () => {
  it('lists weekdays and first day in the window, never days with no flight', () => {
    const rows = nonstopFrom('YUL', 'AC', WIN, []);
    expect(rows.map(r => r.code).sort()).toEqual(['CDG', 'CUN', 'LIS']);
    expect(rows.find(r => r.code === 'CDG')).toMatchObject({ days: [1, 2, 3, 4, 5, 6, 7], next: '2027-02-01', flights: ['AC870'], timed: true });
    expect(rows.find(r => r.code === 'CUN')).toMatchObject({ days: [2, 6], next: '2027-02-02' });
    expect(rows.find(r => r.code === 'LIS')).toMatchObject({ days: [1] });
  });
  it('drops routes that do not fly in the window', () => {
    expect(nonstopFrom('YUL', 'AC', { from: '2027-06-01', to: '2027-06-30' }, [])).toEqual([]);
  });
  it('Air Transat: weekdays from the row, "season only" (days null) for a route-only row, and never any Air Canada flight', () => {
    const rows = nonstopFrom('YUL', 'TS', WIN, TS_ROWS);
    expect(rows.map(r => r.code).sort()).toEqual(['FAO', 'LPA']);
    expect(rows.find(r => r.code === 'LPA')).toMatchObject({ days: [6], flights: ['TS456'], timed: true });
    expect(rows.find(r => r.code === 'FAO')).toMatchObject({ days: null, timed: false, flights: [] });
    expect(nonstopFrom('YUL', 'TS', WIN, [])).toEqual([]);
  });
  it('dated flights: published times only, soonest first, after the flight that just landed', () => {
    const { options } = datedFlights('YUL', 'CUN', 'AC', WIN, [], { limit: 3 });
    expect(options.map(o => `${o.dateKey} ${o.flight} ${o.dep}`)).toEqual(['2027-02-02 AC1 08:00', '2027-02-06 AC1 08:00', '2027-02-09 AC1 08:00']);
    expect(options[0].refs[0]).toMatchObject({ flightNumber: 'AC1', origin: 'YUL', dest: 'CUN', arrLocal: '12:00' });
    const after = datedFlights('YUL', 'CUN', 'AC', WIN, [], { limit: 1, after: { dateKey: '2027-02-02', hhmm: '09:00' } });
    expect(after.options[0].dateKey).toBe('2027-02-06');
  });
  it('a route-only Air Transat row has no flights to add (times not published)', () => {
    expect(datedFlights('YUL', 'FAO', 'TS', WIN, TS_ROWS)).toEqual({ options: [], untimed: true });
    expect(datedFlights('YUL', 'LPA', 'TS', WIN, TS_ROWS).options[0]).toMatchObject({ flight: 'TS456', dateKey: '2027-02-06', arrDateKey: '2027-02-07' });
  });
});

describe('out one airport, back another', () => {
  it('finds destinations flown out of one home-area airport and back to a different one', () => {
    const area = ['YUL', 'YOW', 'YQB', 'YYZ'];
    const rows = new Map(area.map(a => [a, nonstopFrom(a, 'AC', WIN, [])]));
    const ob = outBack(area, rows, 'AC', WIN, []);
    // Out YUL, back YQB or YYZ (not YUL itself).
    expect(ob.get('CDG')).toEqual(expect.arrayContaining([{ out: 'YUL', backs: ['YQB', 'YYZ'] }, { out: 'YYZ', backs: ['YUL', 'YQB'] }]));
    expect(ob.get('CUN')).toEqual([{ out: 'YUL', backs: ['YOW'] }, { out: 'YQB', backs: ['YUL', 'YOW'] }]);
    // LIS has no flight back to a home-area airport in the data: no highlight.
    expect(ob.has('LIS')).toBe(false);
  });
});

describe('regions', () => {
  it('sorts airports into Europe, Sun, Canada, US and other', () => {
    expect(regionOf('CDG')).toBe('Europe');
    expect(regionOf('CUN')).toBe('Sun');
    expect(regionOf('YQB')).toBe('Canada');
    expect(regionOf('FLL')).toBe('US');
    expect(regionOf('LPA')).toBe('Europe');
    expect(regionOf('NRT')).toBe('other');
  });
});

describe('route lookup', () => {
  it('knows whether an airline flies a pair', () => {
    expect(routeRow('CDG', 'YQB', 'AC', WIN, [])).toMatchObject({ days: [5] });
    expect(routeRow('CDG', 'YOW', 'AC', WIN, [])).toBeNull();
    expect(routeRow('CDG', 'YQB', 'TS', WIN, TS_ROWS)).toBeNull();
  });
});

describe('ground link home', () => {
  const file = JSON.parse(readFileSync('public/data/ground.json', 'utf8'));
  it('gives the timetable’s operator, ride and stations from Québec and Ottawa to Montréal', () => {
    setGroundTimetables(decodeGround(file));
    const q = homeLink('YUL', 'YQB', '2027-02-02')!;
    expect(q).toMatchObject({ scheduled: true, operator: 'VIA Rail', to: 'Montréal Central Station' });
    expect(q.from).toContain('Québec');
    expect(q.ride).toMatch(/\d/);
    expect(homeLink('YUL', 'YOW', '2027-02-02')).toMatchObject({ operator: 'VIA Rail' });
  });
  it('is null (check bus/train options) with no timetable: Toronto, the origin itself, a date outside the file', () => {
    setGroundTimetables(decodeGround(file));
    expect(homeLink('YUL', 'YYZ', '2027-02-02')).toBeNull();
    expect(homeLink('YUL', 'YUL', '2027-02-02')).toBeNull();
    expect(homeLink('YUL', 'YQB', '2031-01-01')).toBeNull();
  });
  it('is null before the timetables load', () => {
    expect(homeLink('YUL', 'YQB', '2027-02-02')).toBeNull();
  });
});
