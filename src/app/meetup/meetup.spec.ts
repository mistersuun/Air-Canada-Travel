import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetScheduleSource, setScheduleSource, type ScheduleRoute } from '../data/schedule-index';
import type { TransatRow } from '../planner/transat';
import { candidateDests, computeMeetup, sanitizeSide, stayWindows, tripsOn, MAX_WINDOW_DAYS, type MeetEnv, type MeetSide } from './meetup';

const rec = (flightNumber: string, departure: string, arrival: string, days = 'Mon,Tue,Wed,Thu,Fri,Sat,Sun') => ({
  fromDate: '2027-01-01', toDate: '2027-03-31', days, flightNumber, departure, arrival, aircraft: '789',
});
const route = (o: string, d: string, ...r: ReturnType<typeof rec>[]): ScheduleRoute => ({ originCode: o, destinationCode: d, schedules: r });

// YUL and YYZ both fly to LIS (daily), YYZ->YUL; LIS->YUL / LIS->YYZ daily; YUL->CUN only; YYZ->CUN only; NCE only from YUL.
const ROUTES: ScheduleRoute[] = [
  route('YUL', 'LIS', rec('AC880', '21:00', '09:00')), route('LIS', 'YUL', rec('AC881', '11:00', '13:30')),
  route('YYZ', 'LIS', rec('AC900', '20:00', '08:00')), route('LIS', 'YYZ', rec('AC901', '12:00', '15:00')),
  route('YUL', 'CUN', rec('AC1', '08:00', '12:00', 'Sat')), route('CUN', 'YUL', rec('AC2', '13:00', '17:00', 'Sat')),
  route('YYZ', 'CUN', rec('AC3', '08:00', '11:00', 'Sat')), route('CUN', 'YYZ', rec('AC4', '12:00', '15:00', 'Sat')),
  route('YUL', 'NCE', rec('AC70', '20:00', '08:00')), route('NCE', 'YUL', rec('AC71', '11:00', '13:00')),
];

const side = (over: Partial<MeetSide> = {}): MeetSide => ({
  home: 'YUL', airlines: ['AC'], from: '2027-01-11', to: '2027-01-25', minNights: 2, maxNights: 7, maxStops: 0, ...over,
});
const env = (over: Partial<MeetEnv> = {}): MeetEnv => ({ today: '2027-01-01', ts: [], yieldNow: async () => undefined, ...over });
const tsRow = (over: Partial<TransatRow>): TransatRow => ({
  from: 'YUL', to: 'FAO', validFrom: '2027-01-01', validTo: '2027-03-31', source: 'https://example.com/x', checked: '2026-12-17', confidence: 'route', ...over,
});

beforeEach(() => setScheduleSource(ROUTES));
afterEach(() => resetScheduleSource());

describe('sanitizeSide', () => {
  it('accepts a good side and cleans odd values', () => {
    expect(sanitizeSide({ home: 'yul', airlines: ['TS', 'XX', 'AC'], from: '2027-01-11', to: '2027-01-25', minNights: 0, maxNights: 99, maxStops: 3 }))
      .toEqual({ home: 'YUL', airlines: ['AC', 'TS'], from: '2027-01-11', to: '2027-01-25', minNights: 1, maxNights: 30, maxStops: 1 });
  });
  it('rejects bad airports, airlines and dates', () => {
    expect(sanitizeSide(null)).toBeNull();
    expect(sanitizeSide({ ...side(), home: 'YULX' })).toBeNull();
    expect(sanitizeSide({ ...side(), airlines: ['ZZ'] })).toBeNull();
    expect(sanitizeSide({ ...side(), to: '2027-01-01' })).toBeNull();
    expect(sanitizeSide({ ...side(), from: 'soon' })).toBeNull();
  });
});

describe('candidates and carriers', () => {
  it('lists destinations both can fly to and back from', () => {
    expect(candidateDests(side(), side({ home: 'YYZ' }), [])).toEqual(['CUN', 'LIS']);
  });
  it('a person without AC in their airlines has no AC flights', () => {
    expect(tripsOn(side({ airlines: ['TS'] }), 'YUL', 'LIS', '2027-01-12', { ts: [] })).toEqual([]);
    expect(tripsOn(side(), 'YUL', 'LIS', '2027-01-12', { ts: [] })[0].legs[0]).toMatchObject({ carrier: 'AC', flight: 'AC880', conf: 'timed', arrDate: '2027-01-13' });
  });
  it('Air Transat rows count only for a person with TS', () => {
    const ts = [tsRow({}), tsRow({ from: 'FAO', to: 'YUL' })];
    expect(candidateDests(side({ airlines: ['AC', 'TS'] }), side({ home: 'YYZ', airlines: ['AC', 'TS'] }), ts)).not.toContain('FAO'); // YYZ has no TS row
    const both = [...ts, tsRow({ from: 'YYZ' }), tsRow({ from: 'FAO', to: 'YYZ' })];
    expect(candidateDests(side({ airlines: ['TS'] }), side({ home: 'YYZ', airlines: ['TS'] }), both)).toEqual(['FAO']);
    expect(candidateDests(side({ airlines: ['AC'] }), side({ home: 'YYZ', airlines: ['AC', 'TS'] }), both)).not.toContain('FAO');
  });
});

describe('TS confidence', () => {
  it('timed rows are flights, pattern rows are day-level, route rows are season-level', () => {
    const s = side({ airlines: ['TS'] });
    const timed = tsRow({ to: 'BCN', confidence: 'timed', days: '2', flight: 'TS260', dep: '21:00', arr: '09:30', arrDay: 1 });
    expect(tripsOn(s, 'YUL', 'BCN', '2027-01-12', { ts: [timed] })[0]).toMatchObject({ conf: 'timed', arrDate: '2027-01-13', legs: [{ flight: 'TS260', dep: '21:00', carrier: 'TS' }] });
    expect(tripsOn(s, 'YUL', 'BCN', '2027-01-13', { ts: [timed] })).toEqual([]);
    const pat = tsRow({ to: 'BCN', confidence: 'pattern', days: '2' });
    expect(tripsOn(s, 'YUL', 'BCN', '2027-01-12', { ts: [pat] })[0]).toMatchObject({ conf: 'day', legs: [{ flight: null, dep: null }] });
    expect(tripsOn(s, 'YUL', 'BCN', '2027-01-13', { ts: [pat] })).toEqual([]);
    const rt = tsRow({ to: 'BCN' });
    expect(tripsOn(s, 'YUL', 'BCN', '2027-01-13', { ts: [rt] })[0]).toMatchObject({ conf: 'season' });
    expect(tripsOn(s, 'YUL', 'BCN', '2027-04-13', { ts: [rt] })).toEqual([]);
  });
});

describe('computeMeetup', () => {
  it('finds shared stays with overlap nights and options for both people', async () => {
    const r = await computeMeetup(side({ minNights: 3 }), side({ home: 'YYZ', minNights: 3 }), env());
    const lis = r.dests.find(d => d.dest === 'LIS')!;
    expect(lis).toBeTruthy();
    const w = lis.windows[0];
    expect(w.nights).toBeGreaterThanOrEqual(3);
    expect(w.a.out[0].legs[0].flight).toBe('AC880');
    expect(w.b.out[0].legs[0].flight).toBe('AC900');
    expect(w.a.back[0].legs[0].flight).toBe('AC881');
    expect(w.start).toBe('2027-01-12'); // both arrive on the 12th (leave on the 11th overnight)
    expect(lis.count).toBeGreaterThan(1);
    expect(r.usesTs).toBe(false);
    expect(r.hasUntimed).toBe(false);
  });

  it('respects min nights, max nights and each window', async () => {
    const tight = await computeMeetup(side({ from: '2027-01-11', to: '2027-01-14', minNights: 4 }), side({ home: 'YYZ', from: '2027-01-11', to: '2027-01-14', minNights: 4 }), env());
    expect(tight.dests).toEqual([]);
    const r = await computeMeetup(side({ maxNights: 3 }), side({ home: 'YYZ' }), env());
    for (const d of r.dests) for (const w of d.windows) expect(w.nights).toBeLessThanOrEqual(3);
  });

  it('weekly flights only match on their weekday, and CUN needs both on Saturdays', async () => {
    const r = await computeMeetup(side({ from: '2027-01-11', to: '2027-01-31', minNights: 7, maxNights: 7 }), side({ home: 'YYZ', from: '2027-01-11', to: '2027-01-31', minNights: 7, maxNights: 7 }), env());
    const cun = r.dests.find(d => d.dest === 'CUN')!;
    expect(cun.windows[0]).toMatchObject({ start: '2027-01-16', end: '2027-01-23', nights: 7 });
  });

  it('ranks by nights, then fewer stops, then earlier', async () => {
    const r = await computeMeetup(side({ from: '2027-01-11', to: '2027-01-31', maxNights: 7 }), side({ home: 'YYZ', from: '2027-01-11', to: '2027-01-31', maxNights: 7 }), env());
    expect(r.dests.map(d => d.dest)).toEqual(['LIS', 'CUN']); // LIS reaches 7 nights too but starts earlier
    for (let i = 1; i < r.dests.length; i++) expect(r.dests[i - 1].nights).toBeGreaterThanOrEqual(r.dests[i].nights);
  });

  it('puts timed options above day-level and season-level, and says so', async () => {
    const ts = [
      tsRow({ from: 'YUL', to: 'FAO' }), tsRow({ from: 'FAO', to: 'YUL' }), tsRow({ from: 'YYZ', to: 'FAO' }), tsRow({ from: 'FAO', to: 'YYZ' }),
    ];
    const both: Partial<MeetSide> = { airlines: ['AC', 'TS'] };
    const r = await computeMeetup(side(both), side({ ...both, home: 'YYZ' }), env({ ts }));
    const fao = r.dests.find(d => d.dest === 'FAO')!;
    expect(fao.conf).toBe('season');
    expect(r.dests.findIndex(d => d.dest === 'FAO')).toBe(r.dests.length - 1);
    expect(r.dests[0].conf).toBe('timed');
    expect(r.usesTs).toBe(true);
    expect(r.hasUntimed).toBe(true);
    expect(fao.windows[0].a.out[0].legs[0]).toMatchObject({ flight: null, dep: null, carrier: 'TS' });
  });

  it('caps the list and reports the total', async () => {
    const r = await computeMeetup(side(), side({ home: 'YYZ' }), env({ maxResults: 1 }));
    expect(r.dests).toHaveLength(1);
    expect(r.total).toBe(2);
  });

  it('cuts a very long window and stops at the time budget', async () => {
    const wide = side({ from: '2027-01-01', to: '2027-03-31' });
    const r = await computeMeetup(wide, side({ ...wide, home: 'YYZ' }), env());
    expect(r.clamped).toBe(true);
    for (const d of r.dests) for (const w of d.windows) expect(w.end <= '2027-02-14').toBe(true);
    expect(MAX_WINDOW_DAYS).toBe(45);
    let t = 0;
    const slow = await computeMeetup(side(), side({ home: 'YYZ' }), env({ budgetMs: 5, now: () => (t += 10) }));
    expect(slow.truncated).toBe(true);
  });

  it('never offers days before today', async () => {
    const r = await computeMeetup(side({ from: '2026-12-01', to: '2027-01-05' }), side({ home: 'YYZ', from: '2026-12-01', to: '2027-01-05' }), env({ today: '2027-01-02' }));
    for (const d of r.dests) for (const w of d.windows) expect(w.start >= '2027-01-02').toBe(true);
  });

  it('a person with no shared airline gets no matches', async () => {
    const r = await computeMeetup(side({ airlines: ['TS'] }), side({ home: 'YYZ' }), env());
    expect(r.dests).toEqual([]);
  });
});

describe('stayWindows', () => {
  it('is empty when the plans never overlap', () => {
    const t = { legs: [], stops: 0, conf: 'timed' as const, depDate: '', arrDate: '' };
    const p = (out: string, back: string) => ({ out: new Map([[out, [t]]]), back: new Map([[back, [t]]]) });
    expect(stayWindows(p('2027-01-12', '2027-01-14'), p('2027-01-20', '2027-01-25'), 1, 7)).toEqual([]);
  });
});
