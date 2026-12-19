/**
 * Air Transat (IATA TS), an optional second carrier. The data is the
 * hand-curated public/data/transat.json (like partners.json): one row per
 * weekly pattern, each citing the public page it came from and the date it
 * was checked. Nothing is scraped from airtransat.com.
 *
 * Three confidences:
 *  - 'route': the route operates in the stated window; days and times are not
 *    published. Shown as "Flies this season · days not published"; never legs.
 *  - 'pattern': route + weekdays + season only. Shown as day-level
 *    availability ("times not published"); never fed to the timed route
 *    finder, so no connection is ever built on a time we do not have.
 *  - 'timed': also a verified flight number and local times. With an Air Transat discount these become the
 *    legs the route finder searches (and are the only legs: Air Canada and Air Transat are never combined);
 *    with an Air Canada discount they are only listed, read-only, behind the "also flies this route" chip.
 *
 * The rows are installed as the network only while Air Transat is the traveller's discount (TransatService
 * installs and clears them), so with an Air Canada discount the route finder behaves exactly as without this file.
 */
import { airportTz } from '../utils/airports';
import { MINUTE_MS, addDays, isDateKey, toUtcMs, weekdayIndex } from '../utils/time';
import { setPrimarySource, type RouteLeg } from './route-finder';

export const TRANSAT_URL = 'data/transat.json';
export const TRANSAT_SITE = 'https://www.airtransat.com/';
export const TRANSAT_CODE = 'TS';
export const TRANSAT_HOST = 'airtransat.com';
/** A row older than this since `checked` is shown with a "check airtransat.com" nudge. */
export const TRANSAT_STALE_DAYS = 180;
/** Where live rows come from (credited in Settings → Data credits and next to every live row). */
export const TRANSAT_LIVE_SITE = 'https://aerodatabox.com/';

export interface TransatRow {
  from: string;
  to: string;
  /** ISO weekdays the flight operates, Mon = 1 … Sun = 7 ('36'). Absent on 'route' rows (days not published). */
  days?: string;
  validFrom: string;
  /** True when the source states no start date: `validFrom` is derived (shown as "start not published"). */
  validFromInferred?: boolean;
  /**
   * Last day we offer the row. When `validToInferred` is true the source states no end date and this is only a
   * horizon (a season edge, or the day before the clocks change so a fixed local time stays right); the card then
   * says "season end not published" instead of showing a firm range.
   */
  validTo: string;
  validToInferred?: boolean;
  /** Verified flight number ('TS123'); only when it was read from a public page. */
  flight?: string;
  /** 'HH:MM' local at `from` (verified only). */
  dep?: string;
  /** 'HH:MM' local at `to` (verified only). */
  arr?: string;
  /** Local arrival date minus departure date, with dep/arr. */
  arrDay?: number;
  /** https page the row was read from (it states the route operates in the window). */
  source: string;
  /** Further https pages that confirm the same row. */
  also?: string[];
  /** Date the page was read (YYYY-MM-DD). */
  checked: string;
  confidence: 'route' | 'pattern' | 'timed';
  /**
   * Only on rows the weekly job (scripts/build-transat-live.py) observed in AeroDataBox's departure boards: 'timed',
   * `validFrom` / `validTo` are the first and last date seen (never extrapolated), `checked` is the run date.
   * Absent on hand-curated rows.
   */
  origin?: 'aerodatabox';
}

export interface TransatFile {
  v: 1;
  rows: TransatRow[];
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const IATA = /^[A-Z]{3}$/;

/** Why a row is not usable; null when it is. Structure only (codes are checked against airports.json by the spec). */
export function transatRowProblem(r: unknown): string | null {
  if (!r || typeof r !== 'object') return 'not an object'; // i18n-ignore
  const o = r as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
  if (!IATA.test(s('from'))) return 'from';
  if (!IATA.test(s('to')) || s('to') === s('from')) return 'to';
  if (!isDateKey(o['validFrom'])) return 'validFrom';
  if (!isDateKey(o['validTo']) || (o['validTo'] as string) < (o['validFrom'] as string)) return 'validTo';
  for (const k of ['validFromInferred', 'validToInferred']) if (o[k] !== undefined && typeof o[k] !== 'boolean') return k;
  if (!/^https:\/\/\S+$/.test(s('source'))) return 'source';
  if (!isDateKey(o['checked'])) return 'checked';
  if (o['also'] !== undefined && !(Array.isArray(o['also']) && o['also'].every(u => typeof u === 'string' && /^https:\/\/\S+$/.test(u)))) return 'also';
  if (o['origin'] !== undefined && o['origin'] !== 'aerodatabox') return 'origin';
  const conf = o['confidence'];
  if (conf !== 'route' && conf !== 'pattern' && conf !== 'timed') return 'confidence';
  const timed = ['flight', 'dep', 'arr'].filter(k => o[k] !== undefined);
  if (conf !== 'timed' && (timed.length || o['arrDay'] !== undefined)) return 'only timed rows carry a flight or times'; // i18n-ignore
  if (conf === 'route') {
    if (o['days'] !== undefined) return 'route rows carry no days'; // i18n-ignore
  } else if (!/^[1-7]{1,7}$/.test(s('days')) || new Set(s('days')).size !== s('days').length) return 'days';
  if (o['confidence'] === 'timed') {
    if (!/^TS\d{1,4}$/.test(s('flight'))) return 'flight';
    if (!HHMM.test(s('dep'))) return 'dep';
    if (!HHMM.test(s('arr'))) return 'arr';
    if (!Number.isInteger(o['arrDay']) || (o['arrDay'] as number) < -1 || (o['arrDay'] as number) > 2) return 'arrDay';
  }
  return null;
}

/** The usable rows of a decoded file; null when the file is not a v1 Air Transat file. */
export function decodeTransat(raw: unknown): TransatFile | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o['v'] !== 1 || !Array.isArray(o['rows'])) return null;
  return { v: 1, rows: (o['rows'] as unknown[]).filter(r => transatRowProblem(r) === null) as TransatRow[] };
}

function isoDay(key: string): string {
  return String(weekdayIndex(key) + 1);
}

/** True when the row operates on local departure date `dateKey`. */
export function transatOperatesOn(r: TransatRow, dateKey: string): boolean {
  return dateKey >= r.validFrom && dateKey <= r.validTo && (r.days === undefined || r.days.includes(isoDay(dateKey)));
}

/** True for a row the weekly AeroDataBox job observed (shown as "Flight data: AeroDataBox, updated {date}"). */
export function transatLive(r: Pick<TransatRow, 'origin'>): boolean {
  return r.origin === 'aerodatabox';
}

/** True when `checked` is more than TRANSAT_STALE_DAYS before `today`. */
export function transatStale(r: Pick<TransatRow, 'checked'>, today: string): boolean {
  return today > addDays(r.checked, TRANSAT_STALE_DAYS);
}

/** A timed row on one local departure date as a nonstop flight (carrier 'TS'). */
export function transatLeg(r: TransatRow, dateKey: string): RouteLeg {
  const depUtc = toUtcMs(dateKey, r.dep!, airportTz(r.from));
  const arrDateKey = addDays(dateKey, r.arrDay ?? 0);
  const arrUtc = toUtcMs(arrDateKey, r.arr!, airportTz(r.to));
  return {
    flightNumber: r.flight!, origin: r.from, dest: r.to, dateKey, depLocal: r.dep!, arrLocal: r.arr!, arrDateKey, depUtc, arrUtc,
    arrDayOffset: r.arrDay ?? 0, durationMin: Math.round((arrUtc - depUtc) / MINUTE_MS), aircraft: null, estimated: false,
    carrier: TRANSAT_CODE, kind: 'published',
  };
}

/** Legs of the timed rows on local dates D−before … D+after. Pattern and route rows never produce legs. */
export function transatLegs(rows: readonly TransatRow[], dateKey: string, before: number, after: number): RouteLeg[] {
  const out: RouteLeg[] = [];
  for (let i = -before; i <= after; i++) {
    const k = addDays(dateKey, i);
    for (const r of rows) if (r.confidence === 'timed' && r.dep && r.arr && transatOperatesOn(r, k)) out.push(transatLeg(r, k));
  }
  return out;
}

// ── Installed rows ──────────────────────────────────────────────────────────

let installed: readonly TransatRow[] = [];
let version = 0;

/**
 * Makes Air Transat the network the route finder searches (the traveller's discount is Air Transat): its timed
 * rows are the only legs. null puts Air Canada back. An empty list (still loading) searches nothing, not Air Canada.
 */
export function installTransat(rows: readonly TransatRow[] | null): void {
  if (rows === null && installed.length === 0 && !active) return;
  installed = rows ?? [];
  active = rows !== null;
  version++;
  setPrimarySource(active ? { version: () => version, legs: (d, b, a) => transatLegs(installed, d, b, a) } : null);
}
let active = false;

export function installedTransat(): readonly TransatRow[] {
  return installed;
}

export function transatVersion(): number {
  return version;
}
/** Rows flying exactly from → to. */
export function transatBetween(from: string, to: string, rows: readonly TransatRow[] = installed): TransatRow[] {
  return rows.filter(r => r.from === from && r.to === to);
}

/** Rows into or out of `code`. */
export function transatAt(code: string, rows: readonly TransatRow[] = installed): TransatRow[] {
  return rows.filter(r => r.from === code || r.to === code);
}

/** Rows between `a` and `b` in either direction. */
export function transatPair(a: string, b: string, rows: readonly TransatRow[] = installed): TransatRow[] {
  return rows.filter(r => (r.from === a && r.to === b) || (r.from === b && r.to === a));
}

/** ISO weekday digits ('36') as short day names in the current language, in week order. */
export function transatDayNames(days: string, name: (isoIndex: number) => string): string {
  return [...days].sort().map(d => name(+d - 1)).join(', ');
}
