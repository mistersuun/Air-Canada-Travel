/**
 * Air Transat day-level facts for the calendar, Reach and trips (the discount is Air Transat). Pure functions over
 * the decoded transat.json rows; nothing here reads Air Canada data.
 *
 * What may be shown for a day:
 *  - `timed` and `pattern` rows give real weekdays inside the row's own valid range (a dot, and for timed rows the
 *    flight and local times). A row's range is the only place a dot can land: never before its start and never past
 *    its end, including the start/end the data derived (`validFromInferred` / `validToInferred`), which the day
 *    detail words as "season end not published".
 *  - `route` rows give no weekdays, so no dot: the day only says "days not published, check airtransat.com".
 */
import { airportPos } from './route-finder';
import { transatLeg, transatOperatesOn, type TransatRow } from './transat';
import { tt } from './transat-text';
import { greatCircleKm } from '../utils/geo';
import { addDays, addMonths, formatClock, formatDayOffset, formatKey, monthOf } from '../utils/time';
import type { FlightRef } from '../trips/model';
export { isTransatFlight } from '../utils/transat-flight';
import type { RouteLeg } from './route-finder';

/** Most months the calendar lists. */
export const TRANSAT_MAX_MONTHS = 14;
/** Reach lists Air Transat airports within this distance of the place. */
export const TRANSAT_REACH_KM = 150;

/** The rows of one route (from → to). */
export function routeRows(rows: readonly TransatRow[], from: string, to: string): TransatRow[] {
  return rows.filter(r => r.from === from && r.to === to);
}

export interface TransatDayFacts {
  /** Timed rows that operate on the day (flight and local times known). */
  timed: TransatRow[];
  /** Pattern rows that operate on the day (the weekday is published, the times are not). */
  pattern: TransatRow[];
  /** Route rows whose season covers the day: the route flies this season, the days are not published. */
  seasonOnly: TransatRow[];
}

/** What the rows say about one local departure date. */
export function dayFacts(rows: readonly TransatRow[], dateKey: string): TransatDayFacts {
  const out: TransatDayFacts = { timed: [], pattern: [], seasonOnly: [] };
  for (const r of rows) {
    if (r.confidence === 'route') {
      if (dateKey >= r.validFrom && dateKey <= r.validTo) out.seasonOnly.push(r);
    } else if (transatOperatesOn(r, dateKey)) (r.confidence === 'timed' ? out.timed : out.pattern).push(r);
  }
  out.timed.sort((a, b) => (a.dep ?? '').localeCompare(b.dep ?? ''));
  return out;
}

/** True when a dot belongs on the day: a timed or pattern row operates on it. */
export function hasDot(rows: readonly TransatRow[], dateKey: string): boolean {
  return rows.some(r => r.confidence !== 'route' && transatOperatesOn(r, dateKey));
}

/** The days of `keys` that carry a dot. */
export function dotDays(rows: readonly TransatRow[], keys: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const k of keys) if (hasDot(rows, k)) out.add(k);
  return out;
}

/** Year-months from this month through the last month any row covers (at most TRANSAT_MAX_MONTHS); [] with no live row. */
export function transatMonths(rows: readonly TransatRow[], today: string): string[] {
  let last = '';
  for (const r of rows) if (r.validTo >= today && r.validTo > last) last = r.validTo;
  if (!last) return [];
  const out: string[] = [];
  for (let m = monthOf(today); m <= monthOf(last) && out.length < TRANSAT_MAX_MONTHS; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** Airports Air Transat flies to from `from` that are still on sale (season not over), as a set of codes in code order. */
export function transatDestinations(rows: readonly TransatRow[], from: string, today: string): string[] {
  return [...new Set(rows.filter(r => r.from === from && r.validTo >= today).map(r => r.to))].sort();
}

/** The first day on or after `from` with a dot on the route, within `horizon` days; null when none. */
export function firstDotDay(rows: readonly TransatRow[], from: string, horizon = 400): string | null {
  for (let i = 0; i <= horizon; i++) {
    const k = addDays(from, i);
    if (hasDot(rows, k)) return k;
  }
  return null;
}

/** Air Transat airports (the `to` of rows leaving `hub`) within `km` of a point; nearest first. */
export function transatNear(
  rows: readonly TransatRow[], hub: string, at: { lat: number; lng: number }, km = TRANSAT_REACH_KM,
  position: (code: string) => { lat: number; lng: number } | null = airportPos,
): { code: string; km: number }[] {
  const out: { code: string; km: number }[] = [];
  for (const code of new Set(rows.filter(r => r.from === hub).map(r => r.to))) {
    const pos = position(code);
    if (!pos) continue;
    const d = Math.round(greatCircleKm(at, pos));
    if (d <= km) out.push({ code, km: d });
  }
  return out.sort((a, b) => a.km - b.km || a.code.localeCompare(b.code));
}

/** A timed row on a date as the trip's saved snapshot of the flight. */
export function transatRef(r: TransatRow, dateKey: string): FlightRef {
  const l = transatLeg(r, dateKey);
  return {
    flightNumber: l.flightNumber ?? r.flight!, origin: l.origin, dest: l.dest, dateKey, depLocal: l.depLocal, arrLocal: l.arrLocal,
    arrDateKey: l.arrDateKey, aircraft: null,
  };
}

/** The saved flight of a route leg (every leg of an Air Transat itinerary is a published timed row). */
export function refFromRouteLeg(l: RouteLeg): FlightRef {
  return {
    flightNumber: l.flightNumber ?? '', origin: l.origin, dest: l.dest, dateKey: l.dateKey, depLocal: l.depLocal, arrLocal: l.arrLocal,
    arrDateKey: l.arrDateKey, aircraft: null,
  };
}

/** The operating window in words: a firm range only when the source states both ends, else what is and is not published. */
export function rowWindow(r: TransatRow): string {
  const date = (k: string) => formatKey(k, { month: 'short', day: 'numeric' });
  if (r.validToInferred && r.validFromInferred) return tt('planner.transat.windowFromOnly');
  if (r.validToInferred) return tt('planner.transat.windowFrom', { start: date(r.validFrom) });
  if (r.validFromInferred) return tt('planner.transat.windowUntil', { end: date(r.validTo) });
  return tt('planner.transat.window', { start: date(r.validFrom), end: date(r.validTo) });
}

/** A timed row's flight and local times: 'TS456 · 19:45 → 07:35 +1 (local times)'. */
export function timedLine(r: TransatRow, fmt: '12h' | '24h'): string {
  const dep = formatClock(r.dep!, fmt);
  const arr = formatClock(r.arr!, fmt);
  return (r.arrDay ?? 0) !== 0
    ? tt('planner.transat.timedPlus', { flight: r.flight!, dep, arr, plus: formatDayOffset(r.arrDay!) })
    : tt('planner.transat.timedLocal', { flight: r.flight!, dep, arr });
}
