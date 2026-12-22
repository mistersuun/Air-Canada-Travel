import { DESTINATIONS, Destination, HUBS, Hub } from '../data/destinations';
import { getOriginCodes } from '../data/schedule-index';
import { isValidTimeZone } from './time';

/**
 * Airports that appear in the schedules but are neither a hub nor a listed
 * destination. Needed for time zones and names; the data-integrity spec fails
 * when a schedule code is in none of HUBS, DESTINATIONS or this table.
 * (Toronto Billy Bishop, YTZ, used to live here; it is a hub now.)
 */
export const EXTRA_AIRPORTS: Record<string, { name: string; tz: string; country: string; lat?: number; lng?: number }> = {
  // First seen in the 2026-10-19 schedules (no destination page yet).
  SDF: { name: 'Louisville', tz: 'America/Kentucky/Louisville', country: 'USA' },
  // Places Air Canada does not fly to that partner airlines do (public/data/partners.json): zones and positions for the route finder.
  SEZ: { name: 'Victoria', tz: 'Indian/Mahe', country: 'Seychelles', lat: -4.67, lng: 55.52 },
  MRU: { name: 'Mauritius', tz: 'Indian/Mauritius', country: 'Mauritius', lat: -20.43, lng: 57.68 },
  MLE: { name: 'Malé', tz: 'Indian/Maldives', country: 'Maldives', lat: 4.19, lng: 73.53 },
  ZNZ: { name: 'Zanzibar', tz: 'Africa/Dar_es_Salaam', country: 'Tanzania', lat: -6.22, lng: 39.22 },
  DPS: { name: 'Bali (Denpasar)', tz: 'Asia/Makassar', country: 'Indonesia', lat: -8.75, lng: 115.17 },
  KTM: { name: 'Kathmandu', tz: 'Asia/Kathmandu', country: 'Nepal', lat: 27.7, lng: 85.36 },
  RAK: { name: 'Marrakesh', tz: 'Africa/Casablanca', country: 'Morocco', lat: 31.6, lng: -8.04 },
  CPT: { name: 'Cape Town', tz: 'Africa/Johannesburg', country: 'South Africa', lat: -33.97, lng: 18.6 },
  NBO: { name: 'Nairobi', tz: 'Africa/Nairobi', country: 'Kenya', lat: -1.32, lng: 36.93 },
  CMB: { name: 'Colombo', tz: 'Asia/Colombo', country: 'Sri Lanka', lat: 7.18, lng: 79.88 },
  // Air Transat's timed flights (public/data/transat.json) need the airport's own zone: without it the times fall back to UTC.
  IST: { name: 'Istanbul', tz: 'Europe/Istanbul', country: 'Türkiye', lat: 41.26, lng: 28.74 },
  LPA: { name: 'Gran Canaria', tz: 'Atlantic/Canary', country: 'Spain', lat: 27.93, lng: -15.39 },
  BHX: { name: 'Birmingham', tz: 'Europe/London', country: 'United Kingdom', lat: 52.45, lng: -1.75 },
  FAO: { name: 'Faro', tz: 'Europe/Lisbon', country: 'Portugal', lat: 37.01, lng: -7.97 },
  AGA: { name: 'Agadir', tz: 'Africa/Casablanca', country: 'Morocco', lat: 30.32, lng: -9.41 },
  TIA: { name: 'Tirana', tz: 'Europe/Tirane', country: 'Albania', lat: 41.41, lng: 19.72 },
};

const DEST_BY_CODE = new Map<string, Destination>(DESTINATIONS.map(d => [d.code, d]));
const HUB_BY_CODE = new Map<string, Hub>(HUBS.map(h => [h.code, h]));

/** Codes added by registerExtraAirports (replaced on the next call). */
let registered = new Set<string>();

/**
 * Adds airports from a data file (the route network's regional airports such
 * as YDF Deer Lake) so airportName/airportTz know them. Replaces the previous
 * registration; never overrides a hub, a destination or a hand-written entry.
 */
export function registerExtraAirports(
  airports: Readonly<Record<string, { name: string; tz: string; country: string }>>,
): void {
  for (const code of registered) delete EXTRA_AIRPORTS[code];
  registered = new Set();
  for (const [code, a] of Object.entries(airports)) {
    if (HUB_BY_CODE.has(code) || DEST_BY_CODE.has(code) || code in EXTRA_AIRPORTS) continue;
    if (!a?.name || !a.tz || !isValidTimeZone(a.tz)) continue;
    EXTRA_AIRPORTS[code] = { name: a.name, tz: a.tz, country: a.country };
    registered.add(code);
  }
}

export function findDestination(code: string | null | undefined): Destination | null {
  return (code && DEST_BY_CODE.get(code)) || null;
}

export function findHub(code: string | null | undefined): Hub | null {
  return (code && HUB_BY_CODE.get(code)) || null;
}

export function isHub(code: string): boolean {
  return HUB_BY_CODE.has(code);
}

/** IANA zone for any known airport; 'UTC' when unknown (keeps math defined). */
export function airportTz(code: string): string {
  return HUB_BY_CODE.get(code)?.tz ?? DEST_BY_CODE.get(code)?.tz ?? EXTRA_AIRPORTS[code]?.tz ?? 'UTC';
}

/** True when the airport has a real (non-fallback) time zone. */
export function hasKnownTz(code: string): boolean {
  return HUB_BY_CODE.has(code) || DEST_BY_CODE.has(code) || code in EXTRA_AIRPORTS;
}

/** Display name: hub name, destination city, extra-airport name, else the code. */
export function airportName(code: string): string {
  return HUB_BY_CODE.get(code)?.name ?? DEST_BY_CODE.get(code)?.city ?? EXTRA_AIRPORTS[code]?.name ?? code;
}

export interface OriginInfo {
  code: string;
  name: string;
  /** True when this origin is one of the selectable home hubs. */
  isHub: boolean;
}

/**
 * Airports with published flights to `destCode`, derived from the schedule
 * index (replaces the static fromCities list). Hubs first in HUBS order, then
 * other origins alphabetically. Codes are mapped to names
 * (critique 18).
 */
export function getOrigins(destCode: string): OriginInfo[] {
  const codes = getOriginCodes(destCode);
  const hubOrder = new Map(HUBS.map((h, i) => [h.code, i]));
  return [...codes]
    .map(code => ({ code, name: airportName(code), isHub: hubOrder.has(code) }))
    .sort((a, b) => {
      if (a.isHub !== b.isHub) return a.isHub ? -1 : 1;
      if (a.isHub) return hubOrder.get(a.code)! - hubOrder.get(b.code)!;
      return a.name.localeCompare(b.name);
    });
}
