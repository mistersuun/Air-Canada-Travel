import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetScheduleSource, setScheduleSource, type ScheduleRoute } from '../data/schedule-index';
import type { TransatRow } from '../planner/transat';
import { candidateDests, computeMeetup, hostDests, sanitizeSide, stayWindows, tripsOn, MAX_SEASON_DAYS, MAX_WINDOW_DAYS, type MeetEnv, type MeetSide } from './meetup';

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
  home: 'YUL', carrier: 'AC', from: '2027-01-11', to: '2027-01-25', minNights: 2, maxNights: 7, maxStops: 0, ...over,
});
const env = (over: Partial<MeetEnv> = {}): MeetEnv => ({ today: '2027-01-01', ts: [], yieldNow: async () => undefined, ...over });
const tsRow = (over: Partial<TransatRow>): TransatRow => ({
  from: 'YUL', to: 'FAO', validFrom: '2027-01-01', validTo: '2027-03-31', source: 'https://example.com/x', checked: '2026-12-17', confidence: 'route', ...over,
});

beforeEach(() => setScheduleSource(ROUTES));
afterEach(() => resetScheduleSource());

describe('sanitizeSide', () => {
  it('accepts a good side and cleans odd values', () => {
    expect(sanitizeSide({ home: 'yul', carrier: 'TS', from: '2027-01-11', to: '2027-01-25', minNights: 0, maxNights: 99, maxStops: 3 }))
      .toEqual({ home: 'YUL', carrier: 'TS', from: '2027-01-11', to: '2027-01-25', minNights: 1, maxNights: 30, maxStops: 1 });
  });
  it('rejects bad airports, airlines and dates', () => {
    expect(sanitizeSide(null)).toBeNull();
    expect(sanitizeSide({ ...side(), home: 'YULX' })).toBeNull();
    expect(sanitizeSide({ ...side(), carrier: 'ZZ' })).toBeNull();
    // One airline per person: a list, two airlines or the old shape is rejected, never half-read.
    expect(sanitizeSide({ ...side(), carrier: ['AC', 'TS'] })).toBeNull();
    expect(sanitizeSide({ home: 'YUL', airlines: ['AC', 'TS'], from: '2027-01-11', to: '2027-01-25' })).toBeNull();
    expect(sanitizeSide({ ...side(), to: '2027-01-01' })).toBeNull();
    expect(sanitizeSide({ ...side(), from: 'soon' })).toBeNull();
  });
});

describe('candidates and carriers', () => {
  it('lists destinations both can fly to and back from', () => {
    expect(candidateDests(side(), side({ home: 'YYZ' }), [])).toEqual(['CUN', 'LIS']);
  });
  it('a TS person has no AC flights', () => {
    expect(tripsOn(side({ carrier: 'TS' }), 'YUL', 'LIS', '2027-01-12', { ts: [] })).toEqual([]);
    expect(tripsOn(side(), 'YUL', 'LIS', '2027-01-12', { ts: [] })[0].legs[0]).toMatchObject({ carrier: 'AC', flight: 'AC880', conf: 'timed', arrDate: '2027-01-13' });
  });
  it('Air Transat rows count only for a person with TS', () => {
    const ts = [tsRow({}), tsRow({ from: 'FAO', to: 'YUL' })];
    expect(candidateDests(side({ carrier: 'TS' }), side({ home: 'YYZ', carrier: 'TS' }), ts)).not.toContain('FAO'); // YYZ has no TS row
    const both = [...ts, tsRow({ from: 'YYZ' }), tsRow({ from: 'FAO', to: 'YYZ' })];
    expect(candidateDests(side({ carrier: 'TS' }), side({ home: 'YYZ', carrier: 'TS' }), both)).toEqual(['FAO']);
    expect(candidateDests(side({ carrier: 'AC' }), side({ home: 'YYZ', carrier: 'TS' }), both)).not.toContain('FAO');
  });
});

describe('TS confidence', () => {
  it('timed rows are flights, pattern rows are day-level, route rows are season-level', () => {
    const s = side({ carrier: 'TS' });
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
    const bcn = [0, 1].flatMap(i => [
      tsRow({ from: i ? 'YYZ' : 'YUL', to: 'BCN', confidence: 'timed', days: '1234567', flight: 'TS260', dep: '21:00', arr: '09:30', arrDay: 1 }),
      tsRow({ from: 'BCN', to: i ? 'YYZ' : 'YUL', confidence: 'timed', days: '1234567', flight: 'TS261', dep: '11:00', arr: '13:30', arrDay: 0 }),
    ]);
    const both: Partial<MeetSide> = { carrier: 'TS' };
    const r = await computeMeetup(side(both), side({ ...both, home: 'YYZ' }), env({ ts: [...ts, ...bcn] }));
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
    const r = await computeMeetup(side({ carrier: 'TS' }), side({ home: 'YYZ' }), env());
    expect(r.dests).toEqual([]);   // no Air Canada + Air Transat mixing: a TS person and an AC person share no flights
  });
});

describe('stayWindows', () => {
  it('is empty when the plans never overlap', () => {
    const t = { legs: [], stops: 0, conf: 'timed' as const, depDate: '', arrDate: '' };
    const p = (out: string, back: string) => ({ out: new Map([[out, [t]]]), back: new Map([[back, [t]]]) });
    expect(stayWindows(p('2027-01-12', '2027-01-14'), p('2027-01-20', '2027-01-25'), 1, 7)).toEqual([]);
  });
});

describe('one airline per person', () => {
  it('never mixes carriers inside a person\'s round trip, in any window', async () => {
    // YUL -> BCN has both an Air Canada and an Air Transat service; a TS person only ever sees TS, an AC person only AC.
    setScheduleSource([...ROUTES, route('YUL', 'BCN', rec('AC60', '20:00', '08:00')), route('BCN', 'YUL', rec('AC61', '11:00', '13:00'))]);
    const ts = [
      tsRow({ from: 'YUL', to: 'BCN', confidence: 'timed', days: '1234567', flight: 'TS260', dep: '18:30', arr: '07:40', arrDay: 1 }),
      tsRow({ from: 'BCN', to: 'YUL', confidence: 'timed', days: '1234567', flight: 'TS261', dep: '09:30', arr: '12:30', arrDay: 0 }),
      tsRow({ from: 'YYZ', to: 'BCN', confidence: 'timed', days: '1234567', flight: 'TS262', dep: '18:30', arr: '07:40', arrDay: 1 }),
      tsRow({ from: 'BCN', to: 'YYZ', confidence: 'timed', days: '1234567', flight: 'TS263', dep: '09:30', arr: '12:30', arrDay: 0 }),
    ];
    for (const carrier of ['AC', 'TS'] as const) {
      const r = await computeMeetup(side({ carrier }), side({ carrier, home: 'YYZ' }), env({ ts }));
      for (const d of r.dests) for (const w of d.windows) for (const part of [w.a, w.b]) {
        if (part.stays) continue;
        const used = new Set([...part.out, ...part.back].flatMap(t => t.legs.map(l => l.carrier)));
        expect([...used], `${d.dest} ${w.start}`).toEqual([carrier]);
      }
    }
    const tsRes = await computeMeetup(side({ carrier: 'TS' }), side({ carrier: 'TS', home: 'YYZ' }), env({ ts }));
    expect(tsRes.dests.map(d => d.dest)).toEqual(['BCN']);
    expect(tsRes.dests[0].windows[0].a.out[0].legs[0].flight).toBe('TS260');
  });

  it('a link or store holding two airlines is not a side', () => {
    expect(sanitizeSide({ ...side(), carrier: 'AC,TS' })).toBeNull();
  });
});

describe('meet at the other person\'s home airport', () => {
  it('lists each home the other can fly to and back from, with only the visitor flying', async () => {
    const a = side(), b = side({ home: 'YYZ' });
    setScheduleSource([...ROUTES, route('YYZ', 'YUL', rec('AC400', '08:00', '09:15')), route('YUL', 'YYZ', rec('AC401', '18:00', '19:20'))]);
    expect(hostDests(a, b, [])).toEqual([{ dest: 'YUL', host: 'a' }, { dest: 'YYZ', host: 'b' }]);
    const r = await computeMeetup(a, b, env());
    const atYyz = r.dests.find(d => d.dest === 'YYZ')!;
    expect(atYyz.host).toBe('b');
    const w = atYyz.windows[0];
    expect(w.a.out[0].legs[0].flight).toBe('AC401');     // the visitor (a) flies YUL -> YYZ
    expect(w.b.stays).toBe(true);                          // the host stays
    expect(w.b.out).toEqual([]);
    expect(w.nights).toBeGreaterThanOrEqual(2);
    expect(r.dests.find(d => d.dest === 'YUL')!.host).toBe('a');
  });

  it('is not offered when the visitor cannot fly both ways, or both live at the same airport', async () => {
    expect(hostDests(side(), side({ home: 'YUL' }), [])).toEqual([]);
    const r = await computeMeetup(side(), side({ home: 'YYZ' }), env());
    expect(r.dests.some(d => d.host)).toBe(false);   // ROUTES has no YUL<->YYZ flights
  });

  it('a TS visitor reaches a TS host\'s home only over TS rows', () => {
    const ts = [tsRow({ from: 'YUL', to: 'YYZ' }), tsRow({ from: 'YYZ', to: 'YUL' })];
    expect(hostDests(side({ carrier: 'TS' }), side({ home: 'YYZ', carrier: 'TS' }), ts)).toHaveLength(2);
    expect(hostDests(side({ carrier: 'TS' }), side({ home: 'YYZ', carrier: 'AC' }), ts)).toEqual([{ dest: 'YYZ', host: 'b' }]);   // only the visitor's airline matters, not the host's
  });
});

describe('why there is nothing', () => {
  it('says when the Air Transat file could not be loaded (not "no match")', async () => {
    const r = await computeMeetup(side({ carrier: 'TS' }), side({ carrier: 'TS', home: 'YYZ' }), env({ tsFailed: true }));
    expect(r.why).toBe('tsUnavailable');
  });
  it('says when a whole window is in the past', async () => {
    const r = await computeMeetup(side({ from: '2026-12-01', to: '2026-12-20' }), side({ home: 'YYZ' }), env());
    expect(r.why).toBe('pastWindow');
  });
  it('says when the window is beyond the published schedules', async () => {
    const r = await computeMeetup(side({ from: '2028-01-11', to: '2028-01-25' }), side({ home: 'YYZ', from: '2028-01-11', to: '2028-01-25' }), env());
    expect(r.why).toBe('outsideData');
    expect(r.dests).toEqual([]);
  });
  it('plain no-match has no reason', async () => {
    const r = await computeMeetup(side({ from: '2027-01-11', to: '2027-01-14', minNights: 4 }), side({ home: 'YYZ', from: '2027-01-11', to: '2027-01-14', minNights: 4 }), env());
    expect(r.why).toBeNull();
  });
});

describe('scan order, budget and options', () => {
  it('scans the most served places first, so a budget cut does not just drop the alphabet\'s tail', async () => {
    let t = 0;
    const r = await computeMeetup(side(), side({ home: 'YYZ' }), env({ budgetMs: 15, now: () => (t += 10) }));
    expect(r.truncated).toBe(true);
    expect(r.scanned).toBeLessThan(r.candidates);
    expect(r.scanned).toBeGreaterThan(0);
  });
  it('counts distinct date combinations once', async () => {
    const r = await computeMeetup(side(), side({ home: 'YYZ' }), env());
    for (const d of r.dests) {
      const keys = new Set<string>();
      for (const w of d.windows) keys.add(`${w.a.arrive}|${w.a.leave}|${w.b.arrive}|${w.b.leave}`);
      expect(d.count).toBeGreaterThanOrEqual(keys.size);
    }
  });
  it('offers season-level (route only) options on at most a week of days', async () => {
    const rt = tsRow({ from: 'YUL', to: 'FAO' }), back = tsRow({ from: 'FAO', to: 'YUL' });
    const rt2 = tsRow({ from: 'YYZ', to: 'FAO' }), back2 = tsRow({ from: 'FAO', to: 'YYZ' });
    const r = await computeMeetup(side({ carrier: 'TS', maxNights: 14 }), side({ carrier: 'TS', home: 'YYZ', maxNights: 14 }), env({ ts: [rt, back, rt2, back2] }));
    const fao = r.dests.find(d => d.dest === 'FAO')!;
    expect(MAX_SEASON_DAYS).toBe(7);
    const days = new Set(fao.windows.flatMap(w => [w.a.arrive, w.a.leave]));
    expect(days.size).toBeLessThanOrEqual(2 * MAX_SEASON_DAYS);
  });
  it('a +1 overnight arrival counts as arriving the next local day, and a return that lands after the window is dropped', async () => {
    const r = await computeMeetup(side({ from: '2027-01-11', to: '2027-01-14', minNights: 1 }), side({ home: 'YYZ', from: '2027-01-11', to: '2027-01-14', minNights: 1 }), env());
    const lis = r.dests.find(d => d.dest === 'LIS')!;
    for (const w of lis.windows) {
      expect(w.start > '2027-01-11').toBe(true);                 // leaving the 11th at 21:00 lands the 12th
      for (const t of [...w.a.back, ...w.b.back]) expect(t.arrDate <= '2027-01-14').toBe(true);
    }
  });
});
