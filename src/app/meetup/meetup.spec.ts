import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetScheduleSource, setScheduleSource, type ScheduleRoute } from '../data/schedule-index';
import type { TransatRow } from '../planner/transat';
import { cityCodes, cityKey, computeDetail, computeMeetup, reachCities, sanitizeSide, stayWindows, tripsOn, MAX_WINDOW_DAYS, type MeetEnv, type MeetPlace, type MeetSide } from './meetup';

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

describe('carriers', () => {
  it('a TS person has no AC flights, an AC person no TS flights', () => {
    expect(tripsOn(side({ carrier: 'TS' }), 'YUL', 'LIS', '2027-01-12', { ts: [] })).toEqual([]);
    expect(tripsOn(side(), 'YUL', 'LIS', '2027-01-12', { ts: [] })[0].legs[0]).toMatchObject({ carrier: 'AC', flight: 'AC880', conf: 'timed', arrDate: '2027-01-13' });
    expect(tripsOn(side(), 'YUL', 'FAO', '2027-01-12', { ts: [tsRow({})] })).toEqual([]);
  });
  it('a route listed only the other way is season level, never a made-up timed flight', () => {
    const back = tsRow({ from: 'FAO', to: 'YUL', confidence: 'timed', days: '1234567', flight: 'TS1', dep: '10:00', arr: '12:00', arrDay: 0 });
    expect(tripsOn(side({ carrier: 'TS' }), 'YUL', 'FAO', '2027-01-12', { ts: [back] })[0]).toMatchObject({ conf: 'season', legs: [{ flight: null, dep: null }] });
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

describe('city grouping', () => {
  it('groups the airports of one city and leaves the rest alone', () => {
    expect(cityKey('ORY')).toBe('CDG');
    expect(cityKey('LGW')).toBe('LHR');
    expect(cityCodes('CDG')).toEqual(['CDG', 'ORY']);
    expect(cityKey('LIS')).toBe('LIS');
    expect(cityCodes('LIS')).toEqual(['LIS']);
  });
});

const keys = (r: { places: MeetPlace[] }) => r.places.map(p => p.key);
const place = (r: { places: MeetPlace[] }, k: string) => r.places.find(p => p.key === k)!;
const a = () => side();
const b = () => side({ home: 'YYZ' });

describe('computeMeetup: where both fly', () => {
  it('lists the places both airlines serve, with the days each person can leave and the shared days', async () => {
    const r = await computeMeetup(a(), b(), env());
    expect(keys(r)).toEqual(['LIS', 'CUN']);   // shared dates first, most days first
    const lis = place(r, 'LIS');
    expect(lis.a).toMatchObject({ kind: 'days', stops: 0, carrier: 'AC' });
    expect(lis.a.days).toHaveLength(15);       // daily over 2027-01-11 .. 2027-01-25
    expect(lis.both).toHaveLength(15);
    const cun = place(r, 'CUN');
    expect(cun.a.days).toEqual(['2027-01-16', '2027-01-23']);   // Saturdays only
    expect(cun.both).toEqual(['2027-01-16', '2027-01-23']);
    expect(r.why).toBeNull();
    expect(r.usesTs).toBe(false);
  });

  it('shared days are a bonus layer: a place with no shared day still shows, after the ones with shared days', async () => {
    setScheduleSource([...ROUTES, route('YUL', 'BCN', rec('AC11', '21:00', '09:00', 'Mon')), route('YYZ', 'BCN', rec('AC12', '21:00', '09:00', 'Tue'))]);
    const r = await computeMeetup(a(), b(), env());
    const bcn = place(r, 'BCN');
    expect(bcn.both).toEqual([]);
    expect(bcn.tier).toBe(2);
    expect(keys(r).indexOf('BCN')).toBeGreaterThan(keys(r).indexOf('CUN'));
  });

  it('a place only one airline serves is not shared; a person with no shared airline sees only their own places', async () => {
    const r = await computeMeetup(a(), b(), env());
    expect(keys(r)).not.toContain('NCE');   // only YUL flies there
    const ac = await computeMeetup(side({ carrier: 'TS' }), side({ home: 'YYZ' }), env());
    expect(ac.places).toEqual([]);          // no Air Canada + Air Transat mixing, and no TS rows
  });

  it('Air Transat route-only rows (days not published) never make a shared place vanish', async () => {
    // AC YUL <-> CDG daily; TS YYZ -> CDG as ONE route-only row, no return row, no days.
    setScheduleSource([...ROUTES, route('YUL', 'CDG', rec('AC870', '21:00', '10:00')), route('CDG', 'YUL', rec('AC871', '12:00', '14:00'))]);
    const ts = [tsRow({ from: 'YYZ', to: 'CDG' })];
    const r = await computeMeetup(side(), side({ home: 'YYZ', carrier: 'TS' }), env({ ts }));
    const paris = place(r, 'CDG');
    expect(paris).toBeTruthy();
    expect(paris.a).toMatchObject({ kind: 'days', carrier: 'AC' });
    expect(paris.a.days).toHaveLength(15);
    expect(paris.b).toMatchObject({ kind: 'season', carrier: 'TS', days: [], conf: 'season' });
    expect(paris.both).toEqual([]);            // never invent days
    expect(paris.tier).toBe(1);
    expect(r.hasUntimed).toBe(true);
    expect(r.usesTs).toBe(true);
    expect(r.liveChecked).toBeNull();          // a curated row: no AeroDataBox credit
    const live = await computeMeetup(side(), side({ home: 'YYZ', carrier: 'TS' }), env({ ts: [tsRow({ from: 'YYZ', to: 'CDG', origin: 'aerodatabox', checked: '2026-12-19' }), tsRow({ from: 'YYZ', to: 'CDG', origin: 'aerodatabox', checked: '2026-12-12' })] }));
    expect(live.liveChecked).toBe('2026-12-19');   // the newest live date is the one credited
  });

  it('works for Air Transat out of YUL too, and when the TS row is listed only the other way', async () => {
    setScheduleSource([...ROUTES, route('YYZ', 'CDG', rec('AC872', '20:00', '10:00')), route('CDG', 'YYZ', rec('AC873', '12:00', '14:00'))]);
    const r = await computeMeetup(side({ carrier: 'TS' }), side({ home: 'YYZ' }), env({ ts: [tsRow({ from: 'CDG', to: 'YUL' })] }));
    expect(place(r, 'CDG').a.kind).toBe('season');
    expect(place(r, 'CDG').b.kind).toBe('days');
  });

  it('one place per city: AC to LHR and TS to LGW both show London, ORY counts for Paris', async () => {
    setScheduleSource([...ROUTES, route('YUL', 'LHR', rec('AC864', '19:00', '07:00')), route('LHR', 'YUL', rec('AC865', '10:00', '12:00')), route('YUL', 'ORY', rec('AC9', '19:00', '08:00'))]);
    const ts = [
      tsRow({ from: 'YYZ', to: 'LGW', confidence: 'pattern', days: '37' }),
      tsRow({ from: 'YYZ', to: 'ORY', confidence: 'pattern', days: '1' }),
    ];
    const r = await computeMeetup(side(), side({ home: 'YYZ', carrier: 'TS' }), env({ ts }));
    expect(keys(r)).toContain('LHR');
    expect(keys(r)).not.toContain('LGW');
    expect(place(r, 'LHR').b.days).toEqual(['2027-01-13', '2027-01-17', '2027-01-20', '2027-01-24']);   // Wed, Sun
    expect(place(r, 'LHR').codes).toContain('LGW');
    // YUL has no nonstop to CDG, only ORY: still Paris (key CDG), with the ORY days.
    const paris = place(r, 'CDG');
    expect(paris.a.codes).toEqual(['ORY']);
    expect(paris.both).toEqual(['2027-01-11', '2027-01-18', '2027-01-25']);   // Mondays: AC daily meets TS Monday pattern
  });

  it('a route row outside the chosen dates is "no flight on these dates", still listed, last', async () => {
    const r = await computeMeetup(a(), side({ home: 'YYZ', carrier: 'TS' }), env({ ts: [tsRow({ from: 'YYZ', to: 'LIS', validTo: '2027-01-05' })] }));
    expect(place(r, 'LIS')).toMatchObject({ tier: 3, b: { kind: 'none' } });
  });

  it('timed and pattern rows give exact days; route rows do not', async () => {
    const ts = [
      tsRow({ from: 'YUL', to: 'BCN', confidence: 'timed', days: '2', flight: 'TS260', dep: '21:00', arr: '09:30', arrDay: 1 }),
      tsRow({ from: 'YYZ', to: 'BCN', confidence: 'pattern', days: '26' }),
      tsRow({ from: 'YUL', to: 'FAO' }), tsRow({ from: 'YYZ', to: 'FAO' }),
    ];
    const r = await computeMeetup(side({ carrier: 'TS' }), side({ home: 'YYZ', carrier: 'TS' }), env({ ts }));
    expect(place(r, 'BCN').a).toMatchObject({ kind: 'days', conf: 'timed', days: ['2027-01-12', '2027-01-19'] });
    expect(place(r, 'BCN').b).toMatchObject({ kind: 'days', conf: 'day' });
    expect(place(r, 'BCN').both).toEqual(['2027-01-12', '2027-01-19']);
    expect(place(r, 'FAO')).toMatchObject({ tier: 1, both: [] });
    expect(keys(r)).toEqual(['BCN', 'FAO']);
  });

  it('meeting at someone\'s home city: they stay, the other flies', async () => {
    setScheduleSource([...ROUTES, route('YYZ', 'YUL', rec('AC400', '08:00', '09:15')), route('YUL', 'YYZ', rec('AC401', '18:00', '19:20'))]);
    const r = await computeMeetup(a(), b(), env());
    const atYyz = place(r, 'YYZ');
    expect(atYyz.host).toBe('b');
    expect(atYyz.b.kind).toBe('home');
    expect(atYyz.a.kind).toBe('days');
    expect(atYyz.both).toEqual(atYyz.a.days);
    expect(place(r, 'YUL').host).toBe('a');
    expect(r.places.slice(-2).map(p => p.host)).toEqual(['a', 'b']);   // the home-city meetings come after the places both fly to
    // The same city never lists itself: both at YUL and YTZ/YYZ is one city.
    const same = await computeMeetup(side({ home: 'YYZ' }), side({ home: 'YTZ' }), env());
    expect(same.places.some(p => p.host)).toBe(false);
  });

  it('a window past the published schedules is clipped to them, so a shared place does not vanish', async () => {
    const r = await computeMeetup(side({ from: '2027-03-20', to: '2027-06-30' }), b(), env());
    expect(r.why).toBeNull();
    expect(r.to).toBe('2027-03-31');
    expect(keys(r)).toContain('LIS');
  });

  it('says why there is nothing: past dates, beyond the schedules, Air Transat not loaded', async () => {
    expect((await computeMeetup(side({ from: '2026-11-01', to: '2026-11-20' }), b(), env())).why).toBe('pastWindow');
    const far = side({ from: '2028-01-11', to: '2028-01-25' });
    expect((await computeMeetup(far, { ...far, home: 'YYZ' }, env())).why).toBe('outsideData');
    expect((await computeMeetup(side({ carrier: 'TS' }), side({ carrier: 'TS', home: 'YYZ' }), env({ tsFailed: true }))).why).toBe('tsUnavailable');
    expect((await computeMeetup(side({ home: 'YUL' }), side({ home: 'SYD' }), env())).why).toBeNull();
  });

  it('cuts a very long window, caps the list and stops at the time budget', async () => {
    const wide = side({ from: '2027-01-01', to: '2027-03-31' });
    const r = await computeMeetup(wide, { ...wide, home: 'YYZ' }, env());
    expect(r.clamped).toBe(true);
    expect(MAX_WINDOW_DAYS).toBe(60);
    expect(r.to <= '2027-03-01').toBe(true);
    expect((await computeMeetup(a(), b(), env({ maxResults: 1 }))).places).toHaveLength(1);
    let t = 0;
    const slow = await computeMeetup(a(), b(), env({ budgetMs: 15, now: () => (t += 10) }));
    expect(slow.truncated).toBe(true);
    expect(slow.scanned).toBeLessThan(slow.candidates);
    expect(slow.scanned).toBeGreaterThan(0);
  });

  it('never offers days before today', async () => {
    const r = await computeMeetup(side({ from: '2026-12-01', to: '2027-01-05' }), side({ home: 'YYZ', from: '2026-12-01', to: '2027-01-05' }), env({ today: '2027-01-02' }));
    for (const p of r.places) for (const d of [...p.a.days, ...p.b.days]) expect(d >= '2027-01-02').toBe(true);
  });

  it('reachCities reads Air Transat rows in either direction, and a connection over a hub for Air Canada', () => {
    expect([...reachCities(side({ carrier: 'TS' }), [tsRow({ from: 'FAO', to: 'YUL' }), tsRow({ from: 'YUL', to: 'ORY' })])].sort()).toEqual(['CDG', 'FAO']);
    expect([...reachCities(side(), [])].sort()).toEqual(['CUN', 'LIS', 'NCE']);
  });
});

describe('computeDetail', () => {
  it('lists flights for each person and the stays that fit the nights', async () => {
    const d = await computeDetail(side({ minNights: 3 }), side({ home: 'YYZ', minNights: 3 }), 'a', 'LIS', undefined, env());
    expect(d.windows[0].nights).toBeGreaterThanOrEqual(3);
    expect(d.windows[0].a.out[0].legs[0].flight).toBe('AC880');
    expect(d.windows[0].b.out[0].legs[0].flight).toBe('AC900');
    expect(d.a.out[0].date).toBe('2027-01-12');   // the 21:00 flight lands the next day
    expect(d.solo).toBeTruthy();
  });

  it('with a route-only Air Transat person: season-level flights, my own trip still addable', async () => {
    setScheduleSource([...ROUTES, route('YUL', 'CDG', rec('AC870', '21:00', '10:00')), route('CDG', 'YUL', rec('AC871', '12:00', '14:00'))]);
    const d = await computeDetail(side(), side({ home: 'YYZ', carrier: 'TS' }), 'a', 'CDG', undefined, env({ ts: [tsRow({ from: 'YYZ', to: 'CDG' })] }));
    expect(d.windows.length).toBeGreaterThan(0);
    expect(d.windows[0].conf).toBe('season');
    expect(d.b.out[0].trips[0].legs[0]).toMatchObject({ carrier: 'TS', flight: null, conf: 'season' });
    expect(d.solo?.a.out[0].legs[0].flight).toBe('AC870');
  });

  it('a host stays, the visitor flies', async () => {
    setScheduleSource([...ROUTES, route('YYZ', 'YUL', rec('AC400', '08:00', '09:15')), route('YUL', 'YYZ', rec('AC401', '18:00', '19:20'))]);
    const d = await computeDetail(a(), b(), 'a', 'YYZ', 'b', env());
    expect(d.windows[0].a.out[0].legs[0].flight).toBe('AC401');
    expect(d.windows[0].b.stays).toBe(true);
    expect(d.b.stays).toBe(true);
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
  it('a link or store holding two airlines is not a side', () => {
    expect(sanitizeSide({ ...side(), carrier: 'AC,TS' })).toBeNull();
  });
  it('never mixes carriers inside a person\'s details', async () => {
    setScheduleSource([...ROUTES, route('YUL', 'BCN', rec('AC60', '20:00', '08:00')), route('BCN', 'YUL', rec('AC61', '11:00', '13:00'))]);
    const ts = [
      tsRow({ from: 'YUL', to: 'BCN', confidence: 'timed', days: '1234567', flight: 'TS260', dep: '18:30', arr: '07:40', arrDay: 1 }),
      tsRow({ from: 'BCN', to: 'YUL', confidence: 'timed', days: '1234567', flight: 'TS261', dep: '09:30', arr: '12:30', arrDay: 0 }),
      tsRow({ from: 'YYZ', to: 'BCN', confidence: 'timed', days: '1234567', flight: 'TS262', dep: '18:30', arr: '07:40', arrDay: 1 }),
      tsRow({ from: 'BCN', to: 'YYZ', confidence: 'timed', days: '1234567', flight: 'TS263', dep: '09:30', arr: '12:30', arrDay: 0 }),
    ];
    for (const carrier of ['AC', 'TS'] as const) {
      const d = await computeDetail(side({ carrier }), side({ carrier, home: 'YYZ' }), 'a', 'BCN', undefined, env({ ts }));
      for (const w of d.windows) for (const part of [w.a, w.b]) {
        const used = new Set([...part.out, ...part.back].flatMap(t => t.legs.map(l => l.carrier)));
        expect([...used]).toEqual([carrier]);
      }
    }
  });
});
