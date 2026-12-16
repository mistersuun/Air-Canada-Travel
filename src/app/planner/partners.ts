/**
 * Partner flights (wave 3, docs/route-finder.md "Partner flights"): the
 * hand-kept timetable in public/data/partners.json, one row per weekly
 * pattern of another airline's flight into a place Air Canada does not fly
 * to (Emirates DXB → SEZ). Each row says who lists it and when it was
 * checked; a row applies to dates from `checked` to `checked` + 90 days and
 * not outside (after that there are no partner legs).
 *
 * Pure: decoding, the validity window, and the legs for a search day. The
 * installed rows live in a module signal-free slot (installPartners) read by
 * the route finder; PartnersService loads the file lazily.
 */
import { airportTz } from '../utils/airports';
import { greatCircleKm, type LatLng } from '../utils/geo';
import { MINUTE_MS, addDays, isDateKey, toUtcMs, weekdayIndex } from '../utils/time';
import type { RouteLeg } from './route-finder';

export const PARTNERS_URL = 'data/partners.json';
/** A row applies from its `checked` date for this many days. */
export const PARTNER_VALID_DAYS = 90;

export type PartnerAlliance = 'none' | 'star' | 'skyteam' | 'oneworld';

export interface PartnerSource {
  name: string;
  url: string;
}

export interface PartnerRow {
  carrier: string;
  carrierName: string;
  alliance: PartnerAlliance;
  /** Airline group when it is not an alliance ('Lufthansa Group': Discover, Edelweiss); shown as text. */
  group?: string;
  no: string;
  from: string;
  to: string;
  /** ISO weekdays the flight operates, Mon = 1 … Sun = 7 ('123456'). */
  days: string;
  /** 'HH:MM' local at `from`. */
  dep: string;
  /** 'HH:MM' local at `to`. */
  arr: string;
  /** Local arrival date minus local departure date, in days. */
  arrDay: number;
  aircraft?: string;
  /** Other flight numbers the same flight is sold under ('AC7618'). */
  codeshares?: string[];
  source: PartnerSource;
  /** Date the times were last looked up (YYYY-MM-DD). */
  checked: string;
  confidence: 'low' | 'medium' | 'high';
}

export interface PartnerFile {
  v: 1;
  rows: PartnerRow[];
}

/** What a partner leg carries for the page (names, alliance, codeshares, where the time comes from). */
export interface PartnerInfo {
  carrierName: string;
  alliance: PartnerAlliance;
  group?: string | null;
  codeshares: string[];
  source: PartnerSource;
  checked: string;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const IATA = /^[A-Z]{3}$/;
const ALLIANCES: readonly string[] = ['none', 'star', 'skyteam', 'oneworld'];

/** Why a row is not usable; null when it is. Structure only (codes are checked against airports.json by the spec). */
export function rowProblem(r: unknown): string | null {
  if (!r || typeof r !== 'object') return 'not an object'; // i18n-ignore
  const o = r as Record<string, unknown>;
  const str = (k: string) => typeof o[k] === 'string' ? (o[k] as string) : '';
  if (!/^[A-Z0-9]{2}$/.test(str('carrier'))) return 'carrier';
  if (!str('carrierName')) return 'carrierName';
  if (!ALLIANCES.includes(str('alliance'))) return 'alliance';
  if (o['group'] !== undefined && !(typeof o['group'] === 'string' && o['group'].trim())) return 'group';
  if (!new RegExp(`^${str('carrier')}\\d{1,4}$`).test(str('no'))) return 'no';
  if (!IATA.test(str('from'))) return 'from';
  if (!IATA.test(str('to')) || str('to') === str('from')) return 'to';
  if (!/^[1-7]{1,7}$/.test(str('days')) || new Set(str('days')).size !== str('days').length) return 'days';
  if (!HHMM.test(str('dep'))) return 'dep';
  if (!HHMM.test(str('arr'))) return 'arr';
  if (!Number.isInteger(o['arrDay']) || (o['arrDay'] as number) < -1 || (o['arrDay'] as number) > 2) return 'arrDay';
  if (o['codeshares'] !== undefined && !(Array.isArray(o['codeshares']) && o['codeshares'].every(c => typeof c === 'string' && /^[A-Z0-9]{2}\d{1,4}$/.test(c)))) return 'codeshares';
  const src = o['source'] as Record<string, unknown> | undefined;
  if (!src || typeof src['name'] !== 'string' || !src['name'] || typeof src['url'] !== 'string' || !/^https:\/\/\S+$/.test(src['url'])) return 'source';
  if (!isDateKey(o['checked'])) return 'checked';
  if (!['low', 'medium', 'high'].includes(str('confidence'))) return 'confidence';
  return null;
}

/** The rows of a decoded file; null when the file is not a v1 partner file. Rows that fail rowProblem are dropped. */
export function decodePartners(raw: unknown): PartnerFile | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o['v'] !== 1 || !Array.isArray(o['rows'])) return null;
  return { v: 1, rows: (o['rows'] as unknown[]).filter(r => rowProblem(r) === null) as PartnerRow[] };
}

/** True when `dateKey` is inside the row's window: `checked` … `checked` + 90 days. */
export function rowValidOn(r: Pick<PartnerRow, 'checked'>, dateKey: string): boolean {
  return dateKey >= r.checked && dateKey <= addDays(r.checked, PARTNER_VALID_DAYS);
}

/** Last day any row of the file applies; null for no rows. */
export function validUntil(rows: readonly PartnerRow[]): string | null {
  return rows.length ? addDays(rows.map(r => r.checked).sort().pop()!, PARTNER_VALID_DAYS) : null;
}

/** The newest `checked` date among the rows; null for no rows. */
export function checkedOn(rows: readonly PartnerRow[]): string | null {
  return rows.length ? rows.map(r => r.checked).sort().pop()! : null;
}

/** ISO weekday (Mon = 1 … Sun = 7) of a date key. */
function isoDay(key: string): string {
  return String(weekdayIndex(key) + 1);
}

/** One row on one local departure date as a route leg. */
export function partnerLeg(r: PartnerRow, dateKey: string): RouteLeg {
  const depUtc = toUtcMs(dateKey, r.dep, airportTz(r.from));
  const arrDateKey = addDays(dateKey, r.arrDay);
  const arrUtc = toUtcMs(arrDateKey, r.arr, airportTz(r.to));
  const info: PartnerInfo = { carrierName: r.carrierName, alliance: r.alliance, group: r.group ?? null, codeshares: r.codeshares ?? [], source: r.source, checked: r.checked };
  return {
    flightNumber: r.no, origin: r.from, dest: r.to, dateKey, depLocal: r.dep, arrLocal: r.arr, arrDateKey, depUtc, arrUtc,
    arrDayOffset: r.arrDay, durationMin: Math.round((arrUtc - depUtc) / MINUTE_MS), aircraft: null, estimated: false,
    carrier: r.carrier, kind: 'partner', partner: info,
  };
}

/** Legs of the rows that operate on local dates D−before … D+after, inside each row's validity window. */
export function partnerLegs(rows: readonly PartnerRow[], dateKey: string, before: number, after: number): RouteLeg[] {
  const out: RouteLeg[] = [];
  for (let i = -before; i <= after; i++) {
    const k = addDays(dateKey, i);
    const d = isoDay(k);
    for (const r of rows) if (r.days.includes(d) && rowValidOn(r, k) && r.dep && r.arr) out.push(partnerLeg(r, k));
  }
  return out;
}

// ── Installed rows ──────────────────────────────────────────────────────────

let installed: readonly PartnerRow[] = [];
let version = 0;

/** Installs the loaded rows (null: none). Bumps the version the route finder's caches watch. */
export function installPartners(file: PartnerFile | null): void {
  installed = file?.rows ?? [];
  version++;
}

export function installedPartners(): readonly PartnerRow[] {
  return installed;
}

export function partnersVersion(): number {
  return version;
}

/** Airports a partner flight lands at (the places AC does not fly to) within the rows. */
export function partnerDestinations(rows: readonly PartnerRow[] = installed): string[] {
  return [...new Set(rows.map(r => r.to))].sort();
}

/** Rows into `code` that apply on `dateKey` (any weekday pattern, inside the window). Facts for Reach. */
export function rowsInto(code: string, dateKey: string, rows: readonly PartnerRow[] = installed): PartnerRow[] {
  return rows.filter(r => r.to === code && rowValidOn(r, dateKey));
}

/** Distance from a place to the airports partners fly to, nearest first, within `radiusKm`. */
export function partnerAirportsNear(
  place: LatLng, pos: (code: string) => LatLng | null, radiusKm: number, rows: readonly PartnerRow[] = installed,
): { code: string; km: number }[] {
  const out: { code: string; km: number }[] = [];
  for (const code of partnerDestinations(rows)) {
    const p = pos(code);
    if (!p) continue;
    const km = greatCircleKm(place, p);
    if (km <= radiusKm) out.push({ code, km: Math.round(km) });
  }
  return out.sort((a, b) => a.km - b.km || a.code.localeCompare(b.code));
}
