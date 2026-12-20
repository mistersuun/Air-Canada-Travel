import { describe, expect, it } from 'vitest';
import type { FlightLeg, FlightRef, GroundLeg, LegStatus, Trip } from '../trips/model';
import { closeByDate, countedLegs, legFlags, onePassState, opensWithoutClosing } from './count';

const ref = (origin: string, dest: string, dateKey: string, over: Partial<FlightRef> = {}): FlightRef => ({
  flightNumber: 'AC1', origin, dest, dateKey, depLocal: '10:00', arrLocal: '12:00', arrDateKey: dateKey, aircraft: null, ...over,
});
let seq = 0;
const flight = (refs: FlightRef[], status: LegStatus = 'planned'): FlightLeg => ({
  kind: 'flight', id: `f${++seq}`, role: 'onward', status, statusAt: null, note: '', refs, provenance: 'scheduled', alternates: [],
});
const bus = (dateKey: string): GroundLeg => ({
  kind: 'ground', id: `g${++seq}`, status: 'planned', statusAt: null, note: '', mode: 'bus',
  from: { name: 'Québec', lat: 46.8, lng: -71.2 }, to: { name: 'Montréal', lat: 45.5, lng: -73.6 }, dateKey, estMinutes: 200, provenance: 'estimated', userTimes: null,
});
const trip = (legs: Trip['legs'], onePass: Trip['onePass'] | null = { origin: 'YUL', start: '2027-02-01', maxFlights: 8, maxDays: 30 }): Trip => ({
  v: 1, id: 't1', name: 'Pass', createdAt: '', updatedAt: '', goal: { id: 'ac-CDG', name: 'Paris', country: 'France', iso2: 'FR', lat: 49, lng: 2, tz: null },
  party: { count: 1, stayTogether: true, splitNote: '' }, fromHub: 'YUL', homeAirport: 'YUL', outboundDate: '2027-02-01',
  homeBy: { dateKey: '2027-03-01', hhmm: '22:00' }, legs, prep: {}, customPrep: [], changes: [], scheduleGeneratedAt: null,
  offlineSavedAt: null, calendarExportedAt: null, sharedFrom: null, archived: false, ...(onePass ? { onePass } : {}),
});

// YUL→CDG, CDG→YQB, (bus), YQB→CUN, CUN→YOW
const open = () => trip([
  flight([ref('YUL', 'CDG', '2027-02-01', { arrDateKey: '2027-02-02' })]),
  flight([ref('CDG', 'YQB', '2027-02-05')]),
  bus('2027-02-05'),
  flight([ref('YQB', 'CUN', '2027-02-09')]),
  flight([ref('CUN', 'YOW', '2027-02-14')]),
]);

describe('one-pass counting', () => {
  it('is null for an ordinary trip', () => {
    expect(onePassState(trip([], null), '2027-02-01')).toBeNull();
  });

  it('counts flights, not ground legs, and lands the open trip away from the origin', () => {
    const s = onePassState(open(), '2027-02-10')!;
    expect(s.flights).toBe(4);
    expect(s.sectors.map(x => x.n)).toEqual([1, 2, 3, 4]);
    expect(s.status).toBe('open');
    expect(s.closer).toBeNull();
    expect(s.here).toBe('YOW');
    expect(s.flightsLeft).toBe(4);
  });

  it('counts each sector of a one-stop leg, and skips flights that were not flown', () => {
    const legs = [
      flight([ref('YUL', 'YYZ', '2027-02-01'), ref('YYZ', 'LHR', '2027-02-01')]),
      flight([ref('LHR', 'YQB', '2027-02-04')], 'notBoarded'),
      flight([ref('LHR', 'YOW', '2027-02-04')], 'abandoned'),
      flight([ref('LHR', 'YYZ', '2027-02-05')], 'didntTry'),
    ];
    expect(countedLegs(trip(legs))).toHaveLength(1);
    expect(onePassState(trip(legs), '2027-02-02')!.flights).toBe(2);
  });

  it('flags a flight that lands at the origin: this closes the trip, later flights are after the close', () => {
    const t = trip([
      flight([ref('YUL', 'CDG', '2027-02-01')]),
      flight([ref('CDG', 'YUL', '2027-02-06')]),
      flight([ref('YUL', 'LIS', '2027-02-09')]),
    ]);
    const s = onePassState(t, '2027-02-03')!;
    expect(s.closer).toMatchObject({ n: 2, landsAtOrigin: true });
    expect(s.status).toBe('closing');
    const flags = (i: number) => legFlags(s, t.legs[i].id).map(f => f.flag);
    expect(flags(0)).toEqual([]);
    expect(flags(1)).toEqual(['origin']);
    expect(flags(2)).toEqual(['after']);
  });

  it('is closed once the closing flight is past, or flown', () => {
    const t = trip([flight([ref('YUL', 'CDG', '2027-02-01')]), flight([ref('CDG', 'YUL', '2027-02-06')])]);
    expect(onePassState(t, '2027-02-06')!.status).toBe('closing');
    expect(onePassState(t, '2027-02-07')!.status).toBe('closed');
    const boarded = trip([flight([ref('YUL', 'CDG', '2027-02-01')]), flight([ref('CDG', 'YUL', '2027-02-06')], 'boarded')]);
    expect(onePassState(boarded, '2027-02-06')!.status).toBe('closed');
  });

  it('the 8th flight closes the trip (the limit is the trip’s own)', () => {
    const legs = Array.from({ length: 8 }, (_, i) => flight([ref(i % 2 ? 'LHR' : 'YQB', i % 2 ? 'YQB' : 'LHR', `2027-02-${String(i + 1).padStart(2, '0')}`)]));
    const s = onePassState(trip(legs), '2027-02-03')!;
    expect(s.flights).toBe(8);
    expect(s.closer).toMatchObject({ n: 8, isLast: true });
    expect(s.status).toBe('closing');
    expect(legFlags(s, legs[7].id).map(f => f.flag)).toEqual(['last']);
    expect(legFlags(s, legs[6].id)).toEqual([]);
    expect(s.flightsLeft).toBe(0);
    // A trip with its own limit of 3 closes at the third flight.
    const three = onePassState(trip(legs.slice(0, 4), { origin: 'YUL', start: '2027-02-01', maxFlights: 3, maxDays: 30 }), '2027-02-01')!;
    expect(three.closer?.n).toBe(3);
    expect(legFlags(three, legs[3].id).map(f => f.flag)).toEqual(['after']);
  });

  it('day 30 is the last day: a flight on day 31 is flagged, the day count follows today', () => {
    const t = trip([flight([ref('YUL', 'CDG', '2027-02-01')]), flight([ref('CDG', 'YQB', '2027-03-02')]), flight([ref('YQB', 'CUN', '2027-03-03')])]);
    const s = onePassState(t, '2027-02-11')!;
    expect(s.day).toBe(11);
    expect(s.closeBy).toBe('2027-03-02');
    expect(closeByDate(t.onePass!)).toBe('2027-03-02');
    expect(s.sectors.map(x => x.day)).toEqual([1, 30, 31]);
    expect(legFlags(s, t.legs[1].id)).toEqual([]);
    expect(legFlags(s, t.legs[2].id).map(f => f.flag)).toEqual(['late']);
    expect(s.daysLeft).toBe(0);   // the last flight planned is already past day 30
    expect(onePassState(open(), '2027-02-10')!.daysLeft).toBe(17);   // from the day you land (Feb 14) to Mar 2
    expect(onePassState(t, '2027-03-02')!.status).toBe('open');
    expect(onePassState(t, '2027-03-03')!.status).toBe('closed');
  });

  it('before the first flight day the day count is 0', () => {
    expect(onePassState(open(), '2027-01-20')!.day).toBe(0);
  });

  it('knows which airports let you come home without closing', () => {
    const area = ['YUL', 'YOW', 'YQB', 'YYZ'];
    expect(opensWithoutClosing('YQB', 'YUL', area)).toBe(true);
    expect(opensWithoutClosing('YUL', 'YUL', area)).toBe(false);
    expect(opensWithoutClosing('CDG', 'YUL', area)).toBe(false);
  });
});
