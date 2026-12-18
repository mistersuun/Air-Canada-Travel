import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetScheduleSource, setScheduleSource } from '../data/schedule-index';
import { rec, route } from '../data/testing/schedule-fixtures';
import type { TransatRow } from '../planner/transat';
import { acCompare, tsCompare } from './compare-model';

const TODAY = '2027-01-04';
const row = (o: Partial<TransatRow>): TransatRow => ({
  from: 'YUL', to: 'CUN', validFrom: '2026-12-12', validTo: '2027-04-30', source: 'https://example.com/x', checked: '2026-12-17', confidence: 'route', ...o,
});

beforeEach(() => setScheduleSource([
  route('YUL', 'LIS',
    rec('AC880', '21:00', '09:00', '2027-01-01', '2027-02-28', 'Mon,Wed'),
    rec('AC880', '21:00', '09:00', '2027-03-01', '2027-03-31', 'Mon,Wed'),   // same pattern, next span: merged
    rec('AC882', '18:00', '06:00', '2027-01-01', '2027-03-31', 'Fri'),
    rec('AC800', '10:00', '22:00', '2026-10-01', '2026-12-01', 'Mon')),       // season over: not listed
]));
afterEach(() => resetScheduleSource());

describe('acCompare', () => {
  it('lists weekly patterns still on sale, merging spans of the same flight, earliest departure first', () => {
    const r = acCompare('YUL', 'LIS', TODAY, null);
    expect(r.rows.map(p => p.flight)).toEqual(['AC882', 'AC880']);
    const a = r.rows[1];
    expect(a).toMatchObject({ days: [0, 2], from: '2027-01-01', to: '2027-03-31' });
  });
  it('with a date lists only the flights that operate that weekday', () => {
    expect(acCompare('YUL', 'LIS', TODAY, '2027-01-11').rows.map(p => p.flight)).toEqual(['AC880']);   // Monday
    expect(acCompare('YUL', 'LIS', TODAY, '2027-01-15').rows.map(p => p.flight)).toEqual(['AC882']);   // Friday
    expect(acCompare('YUL', 'LIS', TODAY, '2027-01-12').rows).toEqual([]);                             // Tuesday
  });
  it('says the route is unknown with no records, and never invents flights', () => {
    const r = acCompare('YUL', 'FAO', TODAY, null);
    expect(r).toMatchObject({ rows: [], routeKnown: false });
  });
});

describe('tsCompare', () => {
  const rows = [
    row({ confidence: 'route' }),
    row({ confidence: 'pattern', days: '67' }),
    row({ confidence: 'timed', days: '7', flight: 'TS201', dep: '09:00', arr: '12:30', arrDay: 0 }),
    row({ to: 'LPA', confidence: 'timed', days: '7', flight: 'TS1', dep: '09:00', arr: '12:30', arrDay: 0 }),   // another route
    row({ validTo: '2026-12-30' }),                                                                            // season over
  ];
  it('keeps only this direction of this route, timed first, then pattern, then route', () => {
    const r = tsCompare(rows, 'YUL', 'CUN', TODAY, null);
    expect(r.map(x => x.confidence)).toEqual(['timed', 'pattern', 'route']);
    expect(tsCompare(rows, 'CUN', 'YUL', TODAY, null)).toEqual([]);
  });
  it('with a date keeps the rows that operate that day; a route row has no weekdays so it stays, unconfirmed', () => {
    // 2027-01-10 is a Sunday (7); 2027-01-11 a Monday (1).
    expect(tsCompare(rows, 'YUL', 'CUN', TODAY, '2027-01-10').map(x => x.confidence)).toEqual(['timed', 'pattern', 'route']);
    expect(tsCompare(rows, 'YUL', 'CUN', TODAY, '2027-01-11').map(x => x.confidence)).toEqual(['route']);
    expect(tsCompare(rows, 'YUL', 'CUN', TODAY, '2027-06-01')).toEqual([]);
  });
});
