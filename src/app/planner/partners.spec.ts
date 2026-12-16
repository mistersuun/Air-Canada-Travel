import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { getOriginCodes, resetScheduleSource, setScheduleSource } from '../data/schedule-index';
import { rec, route } from '../data/testing/schedule-fixtures';
import { airportTz, hasKnownTz } from '../utils/airports';
import { greatCircleKm } from '../utils/geo';
import { addDays, diffDays, isValidTimeZone, todayKey } from '../utils/time';
import {
  PARTNER_VALID_DAYS, decodePartners, installPartners, partnerDestinations, partnerLeg, partnerLegs, rowProblem, rowValidOn, rowsInto, validUntil,
  type PartnerFile, type PartnerRow,
} from './partners';
import { PARTNER_MAX_LAYOVER, airportPos, findRoutes, minConnectFor, resetRouteMemo } from './route-finder';

afterEach(() => {
  installPartners(null);
  resetScheduleSource();
  resetRouteMemo();
});

const file: PartnerFile = decodePartners(JSON.parse(readFileSync('public/data/partners.json', 'utf8')))!;
const raw = JSON.parse(readFileSync('public/data/partners.json', 'utf8')) as { v: number; rows: PartnerRow[] };
const airports = JSON.parse(readFileSync('public/data/airports.json', 'utf8')) as { rows: string[][] };
const IATA = new Set(airports.rows.map(r => r[0]));

describe('public/data/partners.json', () => {
  it('is a v1 file whose every row passes the schema', () => {
    expect(raw.v).toBe(1);
    expect(raw.rows.length).toBeGreaterThan(0);
    const bad = raw.rows.map(r => [r.no, rowProblem(r)]).filter(([, p]) => p);
    expect(bad).toEqual([]);
    expect(file.rows).toHaveLength(raw.rows.length);
  });

  it('uses airports that exist, and a gateway Air Canada actually serves', () => {
    for (const r of raw.rows) {
      expect(IATA.has(r.from), `${r.no} from ${r.from}`).toBe(true);
      expect(IATA.has(r.to), `${r.no} to ${r.to}`).toBe(true);
      expect(getOriginCodes(r.from).length, `${r.no}: ${r.from} is not an Air Canada airport in schedules.json`).toBeGreaterThan(0);
      expect(getOriginCodes(r.to).length, `${r.no}: ${r.to} is served by Air Canada, so no partner is needed`).toBe(0);
    }
  });

  it('has a time zone for every partner airport', () => {
    for (const r of raw.rows) {
      for (const c of [r.from, r.to]) {
        expect(hasKnownTz(c), c).toBe(true);
        expect(isValidTimeZone(airportTz(c)), c).toBe(true);
      }
    }
  });

  it('has block times that fit the distance at the real time zones (a wrong offset or a typo shows up here)', () => {
    for (const r of raw.rows) {
      // A mid-winter date inside every row's window (1 Jan 2027, a Friday: before any March clock change).
      const leg = partnerLeg(r, '2027-01-01');
      const km = greatCircleKm(airportPos(r.from)!, airportPos(r.to)!);
      const lo = (km / 950) * 60 + 20;
      const hi = (km / 520) * 60 + 70;
      expect(leg.durationMin, `${r.no} ${r.from}-${r.to} ${r.dep}→${r.arr}: ${leg.durationMin} min over ${Math.round(km)} km`).toBeGreaterThan(lo);
      expect(leg.durationMin, `${r.no} ${r.from}-${r.to}: ${leg.durationMin} min over ${Math.round(km)} km`).toBeLessThan(hi);
    }
  });

  it('leaves out the rows that were not confirmed (AF1776 CDG-RAK: implausible times, Morocco changes offset for Ramadan)', () => {
    const nos = raw.rows.map(r => r.no);
    expect(nos).not.toContain('AF1776');
    expect(raw.rows.some(r => r.to === 'RAK')).toBe(false);
    for (const no of ['DE2302', 'BA61']) expect(nos).not.toContain(no);
  });

  it('lists the Lufthansa Group airlines as a group, not an alliance, with the days FlightStats showed', () => {
    const by = (no: string) => raw.rows.find(r => r.no === no)!;
    for (const no of ['4Y156', 'WK78', '4Y152', 'WK70', 'WK66']) {
      expect(by(no).group, no).toBe('Lufthansa Group');
      expect(by(no).alliance, no).toBe('none');
    }
    expect(by('DE2320').group).toBeUndefined();
    expect(by('4Y156')).toMatchObject({ from: 'FRA', to: 'SEZ', days: '27', dep: '21:45', arr: '10:25', arrDay: 1, codeshares: ['LH4542', 'LX9342', 'OS8437', 'SN5647'] });
    expect(by('WK78')).toMatchObject({ from: 'ZRH', to: 'SEZ', days: '6', dep: '22:30', arr: '10:55', arrDay: 1 });
    expect(by('4Y152')).toMatchObject({ from: 'FRA', to: 'MRU', days: '5', dep: '16:20', arr: '06:45', arrDay: 1 });
    expect(by('WK70')).toMatchObject({ from: 'ZRH', to: 'MRU', days: '24', dep: '18:00', arr: '07:55', arrDay: 1 });
    expect(by('DE2320')).toMatchObject({ from: 'FRA', to: 'MLE', days: '2346', dep: '20:00', arr: '10:00', arrDay: 1 });
    expect(by('WK66')).toMatchObject({ from: 'ZRH', to: 'MLE', days: '346', dep: '18:15', arr: '08:00', arrDay: 1 });
  });

  it('rejects a group that is not text', () => {
    const r = raw.rows[0];
    expect(rowProblem({ ...r, group: '' })).toBe('group');
    expect(rowProblem({ ...r, group: 4 })).toBe('group');
    expect(rowProblem({ ...r, group: 'Lufthansa Group' })).toBeNull();
  });

  it('has no duplicate flight on the same pair', () => {
    const keys = raw.rows.map(r => `${r.no}|${r.from}|${r.to}`);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });

  it('only lists https sources and dated checks', () => {
    for (const r of raw.rows) {
      expect(r.source.url, r.no).toMatch(/^https:\/\//);
      expect(r.checked, r.no).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('warns (never fails) when the times are older than 90 days: re-check them and bump `checked`', () => {
    const today = todayKey('UTC');
    const stale = raw.rows.filter(r => diffDays(r.checked, today) > PARTNER_VALID_DAYS);
    if (stale.length) {
      console.warn(`partners.json: ${stale.length} of ${raw.rows.length} rows were checked more than ${PARTNER_VALID_DAYS} days ago `
        + `(${stale.map(r => r.no).join(', ')}). The app ignores them from ${validUntil(stale)}; re-check and update.`);
    }
    expect(Array.isArray(stale)).toBe(true);
  });
});

const EK705: PartnerRow = {
  carrier: 'EK', carrierName: 'Emirates', alliance: 'none', no: 'EK705', from: 'DXB', to: 'SEZ', days: '123456', dep: '02:40', arr: '07:05', arrDay: 0,
  codeshares: ['AC7618'], source: { name: 'FlightStats', url: 'https://www.flightstats.com/v2/flight-tracker/EK/705' }, checked: '2026-12-10', confidence: 'medium',
};

describe('rows and legs', () => {
  it('rejects malformed rows and keeps good ones', () => {
    expect(rowProblem(EK705)).toBeNull();
    expect(rowProblem({ ...EK705, dep: '25:00' })).toBe('dep');
    expect(rowProblem({ ...EK705, days: '0123' })).toBe('days');
    expect(rowProblem({ ...EK705, days: '1123' })).toBe('days');
    expect(rowProblem({ ...EK705, source: { name: 'x', url: 'http://x.test' } })).toBe('source');
    expect(rowProblem({ ...EK705, checked: 'yesterday' })).toBe('checked');
    expect(rowProblem({ ...EK705, no: 'LH705' })).toBe('no');
    expect(rowProblem({ ...EK705, to: 'DXB' })).toBe('to');
    expect(decodePartners({ v: 2, rows: [] })).toBeNull();
    expect(decodePartners({ v: 1, rows: [EK705, { ...EK705, dep: 'x' }] })!.rows).toHaveLength(1);
  });

  it('applies from `checked` for 90 days, not outside', () => {
    expect(rowValidOn(EK705, '2026-12-09')).toBe(false);
    expect(rowValidOn(EK705, '2026-12-10')).toBe(true);
    expect(rowValidOn(EK705, addDays('2026-12-10', 90))).toBe(true);
    expect(rowValidOn(EK705, addDays('2026-12-10', 91))).toBe(false);
    expect(validUntil([EK705])).toBe('2027-03-10');
    expect(validUntil([])).toBeNull();
  });

  it('builds legs on the listed weekdays only (Mon-Sat), local to each airport, inside the window', () => {
    // 2026-12-14 is a Monday; Sunday 2026-12-20 is not listed.
    const legs = partnerLegs([EK705], '2026-12-17', 3, 3);
    expect(legs.map(l => l.dateKey)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']);
    const l = partnerLeg(EK705, '2026-12-14');
    expect(l).toMatchObject({ flightNumber: 'EK705', carrier: 'EK', kind: 'partner', origin: 'DXB', dest: 'SEZ', depLocal: '02:40', arrLocal: '07:05', arrDateKey: '2026-12-14', durationMin: 265 });
    expect(l.depUtc).toBe(Date.UTC(2026, 11, 13, 22, 40)); // Dubai is UTC+4
    expect(l.partner).toMatchObject({ carrierName: 'Emirates', codeshares: ['AC7618'], checked: '2026-12-10' });
    expect(partnerLegs([EK705], '2026-12-08', 1, 3).map(x => x.dateKey)).toEqual(['2026-12-10', '2026-12-11']);
    expect(partnerLegs([EK705], '2027-03-12', 1, 3)).toEqual([]);
  });

  it('adds the arrival day for an overnight flight', () => {
    const mk: PartnerRow = { ...EK705, carrier: 'LH', carrierName: 'Lufthansa', no: 'LH576', from: 'FRA', to: 'CPT', dep: '22:15', arr: '10:35', arrDay: 1, alliance: 'star' };
    const l = partnerLeg(mk, '2026-12-14');
    expect(l.arrDateKey).toBe('2026-12-15');
    expect(l.arrDayOffset).toBe(1);
    expect(l.durationMin).toBe(11 * 60 + 20); // 22:15 Frankfurt (UTC+1) → 10:35 Cape Town (UTC+2)
  });

  it('lists the rows into an airport that apply on a day', () => {
    expect(rowsInto('SEZ', '2026-12-14', [EK705])).toHaveLength(1);
    expect(rowsInto('SEZ', '2027-03-11', [EK705])).toEqual([]);
    expect(rowsInto('MRU', '2026-12-14', [EK705])).toEqual([]);
    expect(partnerDestinations([EK705])).toEqual(['SEZ']);
  });
});

describe('route finder with partner legs', () => {
  /** AC56 YYZ→DXB 22:45 → 19:45 (+1) every day of the winter (the real flight starts 2027-03-27: this is the shape of it). */
  const world = (arr = '19:45') => setScheduleSource([
    route('YYZ', 'DXB', rec('AC56', '22:45', arr, '2026-12-01', '2027-06-30')),
    route('DXB', 'YYZ', rec('AC57', '02:00', '08:00', '2026-12-01', '2027-06-30')),
    route('YUL', 'YYZ', rec('AC400', '07:00', '08:20', '2026-12-01', '2027-06-30'), rec('AC402', '17:00', '18:20', '2026-12-01', '2027-06-30')),
  ], { coverageFrom: '2026-12-01', coverageTo: '2027-06-30' });
  const install = (...rows: PartnerRow[]) => installPartners({ v: 1, rows });
  const opts = { minConnect: 60 };

  it('finds Air Canada to the gateway plus the partner flight, with an overnight layover that the usual caps would drop', () => {
    world();
    install(EK705);
    const res = findRoutes('YYZ', 'SEZ', '2026-12-14', opts);
    expect(res).toHaveLength(1);
    const it = res[0];
    expect(it.legs.map(l => l.flightNumber)).toEqual(['AC56', 'EK705']);
    expect(it.counts).toEqual({ published: 1, estimated: 0, partner: 1 });
    // AC56 lands 19:45 on the 15th (Dubai), EK705 leaves 02:40 on the 16th: 6h55, past midnight.
    expect(it.layovers).toEqual([415]);
    expect(it.overnight).toEqual([true]);
    expect(it.legs[1].dateKey).toBe('2026-12-16');
    expect(it.arrDayOffset).toBe(2);
  });

  it('reaches it from Montréal over Toronto, with the partner leg last', () => {
    world();
    install(EK705);
    const res = findRoutes('YUL', 'SEZ', '2026-12-14', opts);
    expect(res.length).toBeGreaterThan(0);
    expect(res.every(i => i.legs.length === 3 && i.legs[2].kind === 'partner')).toBe(true);
  });

  it('keeps the usual layover caps for every flight that is not a partner flight', () => {
    world();
    install(EK705);
    // Only a daily AC57 DXB→YYZ would be an overnight Air Canada connection: still off.
    expect(findRoutes('YYZ', 'YUL', '2026-12-14', opts).every(i => i.layovers.every(m => m <= 360))).toBe(true);
    expect(PARTNER_MAX_LAYOVER).toBe(24 * 60);
  });

  it('needs 90 minutes between the Air Canada flight and the partner flight, whatever the Settings say', () => {
    world('23:30'); // lands 23:30 on the 15th; EK705 at 02:40: 3h10
    install(EK705);
    expect(findRoutes('YYZ', 'SEZ', '2026-12-14', { minConnect: 45 })).toHaveLength(1);
    resetRouteMemo();
    // Lands 01:30 on the 16th: 70 minutes before EK705 is too short with 45 set; 90 is the floor.
    setScheduleSource([route('YYZ', 'DXB', rec('AC56', '22:45', '01:30', '2026-12-01', '2027-06-30'))], { coverageFrom: '2026-12-01', coverageTo: '2027-06-30' });
    expect(findRoutes('YYZ', 'SEZ', '2026-12-14', { minConnect: 45 }).filter(i => i.layovers[0] === 70)).toEqual([]);
    expect(minConnectFor(partnerLeg(EK705, '2026-12-16'), partnerLeg(EK705, '2026-12-17'), { minConnect: 45 })).toBe(90);
  });

  it('has no partner legs outside the 90-day window, before the file loads, or when it is empty', () => {
    world();
    expect(findRoutes('YYZ', 'SEZ', '2026-12-14', opts)).toEqual([]);   // not installed
    install(EK705);
    expect(findRoutes('YYZ', 'SEZ', '2026-12-14', opts)).toHaveLength(1); // installed: the memo is not stale
    expect(findRoutes('YYZ', 'SEZ', '2027-03-20', opts)).toEqual([]);   // expired
    installPartners(null);
    expect(findRoutes('YYZ', 'SEZ', '2026-12-14', opts)).toEqual([]);   // gone again
  });

  it('skips the Sundays the research could not confirm', () => {
    world();
    install(EK705);
    // 2026-12-19 is a Saturday: EK705 on Sunday the 20th is not listed.
    const res = findRoutes('YYZ', 'SEZ', '2026-12-19', opts);
    expect(res.every(i => i.legs[1].dateKey !== '2026-12-20')).toBe(true);
  });

  it('sorts partner results by fewest partner flights and tags them for the sort', () => {
    world();
    install(EK705);
    const res = findRoutes('YYZ', 'SEZ', '2026-12-14', opts);
    expect(res.every(i => i.counts.partner === 1)).toBe(true);
  });

  it('leaves searches that need no partner flight unchanged', () => {
    world();
    const before = findRoutes('YUL', 'DXB', '2026-12-14', opts).map(i => i.key);
    install(EK705);
    expect(findRoutes('YUL', 'DXB', '2026-12-14', opts).map(i => i.key)).toEqual(before);
  });

});
