/**
 * Nonstop networks around home, for one-pass trips and "From my airports" (pure). Schedules only, never odds:
 * Air Canada from the published schedule, Air Transat from transat.json. The two airlines are never mixed (the
 * traveller's discount is one of them), so every function takes the carrier.
 */
import { HUBS } from '../data/destinations';
import { getDestinationCodes, getSchedulesForRoute } from '../data/schedule-index';
import { airportEnd, groundEstimate } from '../places/ground';
import { refFromInstance } from '../trips/engine/legs';
import type { FlightRef } from '../trips/model';
import { transatLeg, transatOperatesOn, type TransatRow } from '../planner/transat';
import { refFromRouteLeg } from '../planner/transat-days';
import { EXTRA_AIRPORTS, findDestination, findHub } from '../utils/airports';
import { greatCircleKm } from '../utils/geo';
import { addDays, diffDays, weekdayIndex } from '../utils/time';
import { flightsOn } from '../utils/week';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export type Carrier = 'AC' | 'TS';
/** An inclusive window of local date keys. */
export interface Win { from: string; to: string }

/** Airports within about this far of home are the automatic home area. */
export const HOME_AREA_KM = 550;
/** Toronto's island airport shares its city with Pearson: left out of the automatic set (add it in the settings). */
const AUTO_SKIP = new Set(['YTZ']);

/** The home-area airports: the traveller's own set (hubs), else home plus the Canadian hubs within about 550 km. Home is always first. */
export function homeArea(home: string, custom: readonly string[] = []): string[] {
  const hubs = new Set(HUBS.map(h => h.code));
  const chosen = custom.filter(c => hubs.has(c));
  if (chosen.length) return [home, ...chosen.filter(c => c !== home)];
  const here = findHub(home);
  if (!here) return [home];
  const near = HUBS.filter(h => h.code !== home && !AUTO_SKIP.has(h.code) && greatCircleKm(here, h) <= HOME_AREA_KM)
    .sort((a, b) => greatCircleKm(here, a) - greatCircleKm(here, b));
  return [home, ...near.map(h => h.code)];
}

export type RegionKey = 'Europe' | 'Sun' | 'Canada' | 'US' | 'other';
export const REGION_KEYS: readonly RegionKey[] = ['Europe', 'Sun', 'Canada', 'US', 'other'];
const SUN_REGIONS = new Set(['Caribbean', 'Mexico', 'Central America']);
const EUROPE_COUNTRIES = new Set(['Spain', 'Portugal', 'United Kingdom', 'Albania', 'Türkiye']);

/** Which filter a place belongs to. */
export function regionOf(code: string): RegionKey {
  if (findHub(code)) return 'Canada';
  const d = findDestination(code);
  if (d) {
    if (d.region === 'USA') return 'US';
    if (d.region === 'Europe') return 'Europe';
    if (SUN_REGIONS.has(d.region) || d.type === 'Sun') return 'Sun';
    return 'other';
  }
  const country = EXTRA_AIRPORTS[code]?.country;
  if (country === 'USA') return 'US';
  if (country && EUROPE_COUNTRIES.has(country)) return 'Europe';
  return 'other';
}

export interface DestRow {
  code: string;
  /** ISO weekdays (Mon = 1 … Sun = 7) the airline flies in the window; null when only "the route flies this season" is published. */
  days: number[] | null;
  /** Flight numbers published in the window (timed rows). */
  flights: string[];
  /** First day in the window with a published flight on a known day, or null. */
  next: string | null;
  /** True when at least one flight has published times (it can be added to a trip). */
  timed: boolean;
}

/** Calls fn for each date of [lo, hi] ∩ win, the first `cap` of them. */
function overlap(win: Win, lo: string, hi: string, cap: number, fn: (d: string) => void): void {
  const a = lo > win.from ? lo : win.from;
  const b = hi < win.to ? hi : win.to;
  if (a > b) return;
  const n = Math.min(cap, diffDays(a, b) + 1);
  for (let i = 0; i < n; i++) fn(addDays(a, i));
}

interface Acc { days: Set<number>; flights: Set<string>; next: string | null; timed: boolean; route: boolean }
const acc = (): Acc => ({ days: new Set(), flights: new Set(), next: null, timed: false, route: false });
const earlier = (a: string | null, b: string): string => (a === null || b < a ? b : a);

function rowOf(code: string, a: Acc): DestRow | null {
  if (!a.days.size && !a.route) return null;
  return {
    code, days: a.days.size ? [...a.days].sort((x, y) => x - y) : null,
    flights: [...a.flights].sort(), next: a.next, timed: a.timed,
  };
}

function acRow(from: string, to: string, win: Win): DestRow | null {
  const a = acc();
  for (const rec of getSchedulesForRoute(from, to)) {
    const set = new Set(rec.days.split(','));
    // A week of days is enough: a record's weekdays repeat for its whole range.
    overlap(win, rec.fromDate, rec.toDate, 7, d => {
      const wd = weekdayIndex(d);
      if (!set.has(DAY_NAMES[wd])) return;
      a.days.add(wd + 1);
      a.flights.add(rec.flightNumber);
      a.next = earlier(a.next, d);
      a.timed = true;
    });
  }
  return rowOf(to, a);
}

function tsRow(from: string, to: string, win: Win, rows: readonly TransatRow[]): DestRow | null {
  const a = acc();
  for (const r of rows) {
    if (r.from !== from || r.to !== to) continue;
    overlap(win, r.validFrom, r.validTo, 7, d => {
      if (!transatOperatesOn(r, d)) return;
      // A route-only row has no weekdays: it only says the route flies in the window.
      if (r.days === undefined) { a.route = true; return; }
      a.days.add(weekdayIndex(d) + 1);
      a.next = earlier(a.next, d);
      if (r.confidence === 'timed' && r.flight) { a.flights.add(r.flight); a.timed = true; }
    });
  }
  return rowOf(to, a);
}

/** The nonstop flights between two airports on the airline in the window (null: none). */
export function routeRow(from: string, to: string, carrier: Carrier, win: Win, ts: readonly TransatRow[]): DestRow | null {
  return carrier === 'TS' ? tsRow(from, to, win, ts) : acRow(from, to, win);
}

/** Every airport the airline flies to nonstop from `from` in the window. */
export function nonstopFrom(from: string, carrier: Carrier, win: Win, ts: readonly TransatRow[]): DestRow[] {
  const dests = carrier === 'TS' ? [...new Set(ts.filter(r => r.from === from).map(r => r.to))] : getDestinationCodes(from);
  const out: DestRow[] = [];
  for (const to of dests) {
    const row = routeRow(from, to, carrier, win, ts);
    if (row) out.push(row);
  }
  return out;
}

export interface FlightOption {
  dateKey: string;
  flight: string;
  dep: string;
  arr: string;
  arrDateKey: string;
  refs: FlightRef[];
}

/** After this time on this day (the flight that just landed, at the same airport). */
export interface After { dateKey: string; hhmm: string }

/**
 * The dated nonstop flights with published times from → to in the window, soonest first. `untimed` is true when
 * the airline flies the route in the window but publishes no times (Air Transat day-level or route-only rows).
 */
export function datedFlights(
  from: string, to: string, carrier: Carrier, win: Win, ts: readonly TransatRow[], opts: { limit?: number; after?: After } = {},
): { options: FlightOption[]; untimed: boolean } {
  const limit = opts.limit ?? 6;
  const options: FlightOption[] = [];
  const days = Math.min(400, diffDays(win.from, win.to) + 1);
  const afterOk = (d: string, dep: string) => !opts.after || d > opts.after.dateKey || (d === opts.after.dateKey && dep > opts.after.hhmm);
  for (let i = 0; i < days && options.length < limit; i++) {
    const d = addDays(win.from, i);
    if (carrier === 'TS') {
      for (const r of ts) {
        if (r.from !== from || r.to !== to || r.confidence !== 'timed' || !r.dep || !transatOperatesOn(r, d)) continue;
        const ref = refFromRouteLeg(transatLeg(r, d));
        if (afterOk(d, ref.depLocal)) options.push({ dateKey: d, flight: ref.flightNumber, dep: ref.depLocal, arr: ref.arrLocal, arrDateKey: ref.arrDateKey, refs: [ref] });
      }
    } else {
      for (const f of flightsOn(from, to, d)) {
        if (f.estimated || !f.flightNumber || !afterOk(d, f.depLocal)) continue;
        options.push({ dateKey: d, flight: f.flightNumber, dep: f.depLocal, arr: f.arrLocal, arrDateKey: f.arrDateKey, refs: [refFromInstance(f)] });
      }
    }
  }
  options.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.dep.localeCompare(b.dep));
  return { options: options.slice(0, limit), untimed: !options.length && !!routeRow(from, to, carrier, win, ts) };
}

/** A destination reachable from `out` and back to a different home-area airport. */
export interface OutBack { out: string; backs: string[] }

/**
 * For each destination flown from at least one home-area airport, the home-area airports it flies back to
 * (never the airport you left from). `rows` is the nonstop list of each home-area airport.
 */
export function outBack(
  area: readonly string[], rowsByAirport: ReadonlyMap<string, readonly DestRow[]>, carrier: Carrier, win: Win, ts: readonly TransatRow[],
): Map<string, OutBack[]> {
  const out = new Map<string, OutBack[]>();
  const backCache = new Map<string, boolean>();
  const flies = (from: string, to: string): boolean => {
    const k = `${from}>${to}`;
    let v = backCache.get(k);
    if (v === undefined) backCache.set(k, v = !!routeRow(from, to, carrier, win, ts));
    return v;
  };
  for (const a of area) {
    for (const row of rowsByAirport.get(a) ?? []) {
      if (area.includes(row.code)) continue;
      const backs = area.filter(b => b !== a && flies(row.code, b));
      if (!backs.length) continue;
      const list = out.get(row.code) ?? [];
      list.push({ out: a, backs });
      out.set(row.code, list);
    }
  }
  return out;
}

export interface HomeLink {
  /** True when a timetable in ground.json covers the day. */
  scheduled: boolean;
  operator: string;
  /** '3h24' or '3h10 to 3h40'. */
  ride: string;
  /** Station names of the timetable's direction. */
  from: string;
  to: string;
}

/** The ground link from home-area airport `airport` to the origin city, from the timetables (never a guess): null when there is none for that day. */
export function homeLink(origin: string, airport: string, dateKey: string): HomeLink | null {
  const a = airportEnd(airport);
  const o = airportEnd(origin);
  if (!a || !o || airport === origin) return null;
  const tt = groundEstimate(a, o, { dateKey }).timetable;
  if (!tt || tt.state !== 'ok') return null;
  return { scheduled: true, operator: tt.operator, ride: tt.rideText, from: tt.dir.from, to: tt.dir.to };
}
