/**
 * Airport search for the From / To fields (public/data/airports.json, built by
 * scripts/build-airports.py from OurAirports, public domain): decoding,
 * accent-insensitive search by IATA code, city, airport name and country name
 * (English and French), and the routing decision of the Search button. Pure.
 */
import { DESTINATIONS, HUBS } from '../data/destinations';
import { getDestinationCodes } from '../data/schedule-index';
import { locale } from '../i18n/locale';
import { hubDisplayName } from '../ui/format';
import { findDestination, isHub } from '../utils/airports';
import { greatCircleKm } from '../utils/geo';
import { matchesQuery, normalizeText } from '../utils/routes';
import type { CityIndex, CityRecord } from './city-index';
import { countryNameIn, countryTier } from './country-names';

export const AIRPORTS_URL = 'data/airports.json';
/** Country names are matched from this many characters. */
export const COUNTRY_MIN = 3;
/** A city within this distance of an airport is "its city" for Reach. */
export const AIRPORT_CITY_KM = 60;

export interface Airport {
  code: string;
  name: string;
  city: string;
  iso2: string;
  lat: number;
  lng: number;
  /** Other names of the city (French, Spanish, ...), as built from GeoNames; [] when none. */
  alt?: string[];
}

/** A multi-airport city (IATA metropolitan code: YMQ, LON, NYC). */
export interface MetroGroup {
  code: string;
  nameEn: string;
  nameFr: string;
  iso2: string;
  members: string[];
}

export interface AirportIndex {
  airports: Airport[];
  byCode: ReadonlyMap<string, Airport>;
  metro: MetroGroup[];
  asOf: string | null;
  /** Normalised city and airport name per airport, same order as airports. */
  keys: { city: string; name: string; alt: string[] }[];
}

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function indexOf(airports: Airport[], metro: MetroGroup[], asOf: string | null): AirportIndex {
  return {
    airports,
    byCode: new Map(airports.map(a => [a.code, a])),
    metro,
    asOf,
    keys: airports.map(a => ({ city: normalizeText(a.city), name: normalizeText(a.name), alt: (a.alt ?? []).map(normalizeText) })),
  };
}

/** Decodes airports.json; null when the shape is wrong (never throws). */
export function decodeAirports(raw: unknown): AirportIndex | null {
  try {
    const f = raw as { v?: number; asOf?: unknown; rows?: unknown; metro?: unknown };
    if (!f || f.v !== 1 || !Array.isArray(f.rows)) return null;
    const airports: Airport[] = [];
    for (const r of f.rows as unknown[]) {
      if (!Array.isArray(r)) continue;
      const [code, name, city, iso2, lat, lng, alt] = r as unknown[];
      if (typeof code !== 'string' || !/^[A-Z]{3}$/.test(code) || typeof name !== 'string' || typeof city !== 'string') continue;
      if (typeof iso2 !== 'string' || !isNum(lat) || !isNum(lng)) continue;
      const names = typeof alt === 'string' && alt ? alt.split('|').filter(Boolean) : [];
      airports.push({ code, name, city, iso2, lat, lng, ...(names.length ? { alt: names } : {}) });
    }
    if (!airports.length) return null;
    const have = new Set(airports.map(a => a.code));
    const metro: MetroGroup[] = [];
    for (const g of Array.isArray(f.metro) ? (f.metro as unknown[]) : []) {
      if (!Array.isArray(g)) continue;
      const [code, nameEn, nameFr, iso2, members] = g as unknown[];
      if (typeof code !== 'string' || have.has(code) || typeof nameEn !== 'string' || typeof nameFr !== 'string' || typeof iso2 !== 'string' || !Array.isArray(members)) continue;
      const present = members.filter((m): m is string => typeof m === 'string' && have.has(m));
      if (present.length >= 2) metro.push({ code, nameEn, nameFr, iso2, members: present });
    }
    return indexOf(airports, metro, typeof f.asOf === 'string' ? f.asOf : null);
  } catch {
    return null;
  }
}

/** Air Canada's own airports (destinations and hubs): what the search still offers when airports.json cannot load. */
export function fallbackAirports(): AirportIndex {
  const rows: Airport[] = [
    ...DESTINATIONS.map(d => ({ code: d.code, name: d.city, city: d.city, iso2: d.iso2, lat: d.lat, lng: d.lng })),
    ...HUBS.map(h => ({ code: h.code, name: h.name, city: h.name, iso2: 'CA', lat: h.lat, lng: h.lng })),
  ];
  const seen = new Set<string>();
  return indexOf(rows.filter(a => (seen.has(a.code) ? false : !!seen.add(a.code))), [], null);
}

/** True when Air Canada flies to or from the airport (a destination or a hub). */
export function isAcAirport(code: string): boolean {
  return !!findDestination(code) || isHub(code);
}

/** One line of the suggestion list. */
export interface SearchRow {
  kind: 'city' | 'airport';
  /** IATA code (an airport) or metropolitan code (a city group). */
  code: string;
  /** Airport name (short) or city name. */
  title: string;
  city: string;
  country: string;
  iso2: string;
  /** An airport shown under its city group. */
  indent: boolean;
  /** Air Canada serves it (any member, for a group). */
  ac: boolean;
  /** The airport codes this row stands for. */
  airports: string[];
}

/** 'Montreal / Pierre Elliott Trudeau International Airport' → 'Montreal–Pierre Elliott Trudeau'. */
export function shortAirportName(name: string): string {
  const n = name.replace(/\s+(International\s+|Intl\.?\s+)?Airport$/i, '').replace(/\s+\/\s+/g, '–').trim();
  return n || name;
}

function cityOf(a: Airport): string {
  return isHub(a.code) ? hubDisplayName(a.code) : a.city;
}

const countryNames = new Map<string, string>();

/** Country name in the UI language; Intl.DisplayNames is built once per language and code. */
function countryOf(iso2: string, lang: 'en' | 'fr'): string {
  const key = `${lang}:${iso2}`;
  let v = countryNames.get(key);
  if (v === undefined) countryNames.set(key, (v = countryNameIn(iso2, lang)));
  return v;
}

function airportRow(a: Airport, indent: boolean): SearchRow {
  return {
    kind: 'airport', code: a.code, title: shortAirportName(a.name), city: cityOf(a), country: countryOf(a.iso2, locale()),
    iso2: a.iso2, indent, ac: isAcAirport(a.code), airports: [a.code],
  };
}

/** 'YUL · Montreal–Trudeau · Montréal, Canada'; a city group reads 'YMQ · Montréal (all airports) · Canada'. */
export function rowLabel(r: SearchRow, allAirports: string): string {
  if (r.kind === 'city') return `${r.code} · ${r.title} (${allAirports}) · ${r.country}`;
  return `${r.code} · ${r.title} · ${r.city}, ${r.country}`;
}

/** Match tier of a normalised query against a name: 0 exact, 1 prefix, 2 a later word starts with it, 3 substring; -1 none. */
function tier(key: string, q: string): number {
  if (key === q) return 0;
  if (key.startsWith(q)) return 1;
  const at = key.indexOf(q);
  if (at > 0) return /[\s\-'’./]/.test(key[at - 1]) ? 2 : 3;
  return -1;
}

interface Rank {
  /** 0 code, 1 city or airport name, 2 country. */
  cls: number;
  tier: number;
}

function rankAirport(a: Airport, k: { city: string; name: string; alt: string[] }, q: string): Rank | null {
  if (q.length === 3 && a.code.toLowerCase() === q) return { cls: 0, tier: 0 };
  const c = tier(k.city, q);
  const n = tier(k.name, q);
  let al = -1;
  for (const x of k.alt) {
    const t = tier(x, q);
    if (t >= 0 && (al < 0 || t < al)) al = t;
  }
  let best = c < 0 ? 99 : c;
  if (n >= 0) best = Math.min(best, n + 0.5);
  if (al >= 0) best = Math.min(best, al + 0.25);
  if (best < 99) return { cls: 1, tier: best };
  if (q.length >= COUNTRY_MIN) {
    const ct = countryTier(a.iso2, q);
    if (ct >= 0) return { cls: 2, tier: ct };
    // Words the home search knows for AC destinations (state, island, airport nickname): 'hawaii', 'heathrow'.
    const d = findDestination(a.code);
    if (d && matchesQuery(d, q)) return { cls: 1, tier: 3.5 };
  }
  return null;
}

/** Several words ('montreal pierre'): every word must match the city, an other name of it, the airport name or the country. */
function rankWords(a: Airport, k: { city: string; name: string; alt: string[] }, words: string[]): Rank | null {
  for (const w of words) {
    const hit = [k.city, k.name, ...k.alt].some(x => tier(x, w) >= 0) || (w.length >= COUNTRY_MIN && countryTier(a.iso2, w) >= 0);
    if (!hit) return null;
  }
  return { cls: 1, tier: 4 };
}

function rankGroup(g: MetroGroup, q: string): Rank | null {
  if (q.length === 3 && g.code.toLowerCase() === q) return { cls: 0, tier: 0 };
  const t = Math.min(...[g.nameEn, g.nameFr].map(n => tier(normalizeText(n), q)).map(x => (x < 0 ? 99 : x)));
  return t < 99 ? { cls: 1, tier: t } : null;
}

interface Unit {
  rank: Rank;
  ac: boolean;
  sort: string;
  rows: SearchRow[];
}

/**
 * Matching airports and city groups, best first. Order: an exact IATA code,
 * then city / airport name (exact, prefix, word start, substring), then a
 * country name ('Seychelles', 'Japon'); Air Canada airports first within a
 * tier. A matching city group comes first with its airports indented under it.
 * Queries under 2 characters give [].
 */
export function searchAirports(index: AirportIndex | null, query: string, limit = 8): SearchRow[] {
  const q = normalizeText(query ?? '').replace(/\s+/g, ' ');
  if (!index || q.length < 2 || limit <= 0) return [];
  const lang = locale();
  const words = q.split(' ').filter(w => w.length >= 2);
  const grouped = new Set<string>();
  const units: Unit[] = [];

  for (const g of index.metro) {
    const rank = rankGroup(g, q);
    if (!rank) continue;
    const members = g.members.map(m => index.byCode.get(m)!).filter(Boolean)
      .sort((a, b) => Number(isAcAirport(b.code)) - Number(isAcAirport(a.code)));
    members.forEach(m => grouped.add(m.code));
    const name = lang === 'fr' ? g.nameFr : g.nameEn;
    const head: SearchRow = {
      kind: 'city', code: g.code, title: name, city: name, country: countryOf(g.iso2, lang), iso2: g.iso2,
      indent: false, ac: members.some(m => isAcAirport(m.code)), airports: members.map(m => m.code),
    };
    units.push({ rank, ac: head.ac, sort: normalizeText(name), rows: [head, ...members.map(m => airportRow(m, true))] });
  }

  for (let i = 0; i < index.airports.length; i++) {
    const a = index.airports[i];
    if (grouped.has(a.code)) continue;
    const rank = rankAirport(a, index.keys[i], q) ?? (words.length > 1 ? rankWords(a, index.keys[i], words) : null);
    if (rank) units.push({ rank, ac: isAcAirport(a.code), sort: `${index.keys[i].city} ${a.code}`, rows: [airportRow(a, false)] });
  }

  units.sort((x, y) =>
    x.rank.cls - y.rank.cls || x.rank.tier - y.rank.tier || Number(y.ac) - Number(x.ac) || x.sort.localeCompare(y.sort));
  const out: SearchRow[] = [];
  for (const u of units) {
    for (const r of u.rows) if (out.length < limit) out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

// ── Choosing an airport ──────────────────────────────────────────────────────

/** The airport code a selection stands for: a city group picks its Air Canada member (a hub for From, a destination for To), else its first. */
export function airportOfRow(row: Pick<SearchRow, 'airports'>, role: 'from' | 'to'): string {
  const acFirst = row.airports.find(c => (role === 'from' ? isHub(c) : !!findDestination(c)))
    ?? row.airports.find(c => isAcAirport(c));
  return acFirst ?? row.airports[0];
}

/** The hub nearest to a position. */
export function nearestHub(pos: { lat: number; lng: number }): { code: string; km: number } {
  let best = { code: HUBS[0].code, km: Infinity };
  for (const h of HUBS) {
    const km = greatCircleKm(pos, h);
    if (km < best.km) best = { code: h.code, km };
  }
  return { code: best.code, km: Math.round(best.km) };
}

/**
 * The GeoNames city an airport belongs to, for the Reach page: same country,
 * within AIRPORT_CITY_KM; the one named like the airport's city, else the
 * biggest. Null when none.
 */
export function cityForAirport(cities: CityIndex, a: Pick<Airport, 'city' | 'iso2' | 'lat' | 'lng'>): CityRecord | null {
  const want = normalizeText(a.city);
  let named: CityRecord | null = null;
  let big: CityRecord | null = null;
  for (let i = 0; i < cities.rows.length; i++) {
    const c = cities.rows[i];
    if (c.iso2 !== a.iso2 || greatCircleKm(a, c) > AIRPORT_CITY_KM) continue;
    if (!big || c.population > big.population) big = c;
    if (cities.keys[i].includes(want) && (!named || c.population > named.population)) named = c;
  }
  return named ?? big;
}

// ── The Search button ────────────────────────────────────────────────────────

export interface SearchInput {
  from: string;
  to: string;
  /** Date keys; ret only with dep. */
  dep: string | null;
  ret: string | null;
  /** Positions for airports that are not Air Canada's (nearest hub). */
  pos: (code: string) => { lat: number; lng: number } | null;
  /**
   * True when the route finder has itineraries from → to (on dep, else on any
   * day): an airport Air Canada does not fly to then gets the results page
   * instead of Reach (partner legs, wave 3). Absent: never.
   */
  routable?: (from: string, to: string, dep: string | null) => boolean;
  /**
   * True when Air Canada's schedules have flights out of the airport (default: the installed schedules).
   * A From that is not a hub and has none is searched from the nearest hub.
   */
  flies?: (code: string) => boolean;
}

/** The hub the trip starts from, and whether it was chosen for the traveller. */
export interface Origin {
  hub: string;
  /** The From airport when it is not a hub (the line "From X: nearest Air Canada hub is Y"). */
  fromCode: string | null;
}

export type SearchDecision =
  | { kind: 'same' }
  | { kind: 'unknown' }
  /** A From with no schedules whose nearest hub is To. */
  | { kind: 'sameHub'; origin: Origin }
  /** From a hub to a destination Air Canada flies to: /plan/:to (dates) or /to/:to (none). */
  | { kind: 'plan'; to: string; origin: Origin; dep: string | null; ret: string | null }
  /** Any other From / To the route finder serves (a hub as To, a From that is not a hub): /search/:from/:to. */
  | { kind: 'routes'; from: string; to: string; dep: string | null; ret: string | null; fromCode?: string }
  /** Not an airport the route finder reaches: the Reach page of the place it serves, from the (nearest) hub. */
  | { kind: 'reach'; to: string; origin: Origin; dep: string | null; ret: string | null };

const defaultFlies = (code: string) => getDestinationCodes(code).length > 0;

/** Origin hub for a From airport: itself when it is a hub, else the nearest hub. */
export function originFor(from: string, pos: SearchInput['pos']): Origin | null {
  if (isHub(from)) return { hub: from, fromCode: null };
  const p = pos(from);
  return p ? { hub: nearestHub(p).code, fromCode: from } : null;
}

/**
 * What Search does (docs/route-finder.md):
 * - From a hub to a destination Air Canada flies to: the round trip planner
 *   (or the destination page without dates), as before.
 * - A hub as To, or a From that is not a hub that has schedules, with a To
 *   Air Canada flies to: the multi-leg results page (/search).
 * - A From that is not a hub and has no schedules in the data (YLW): from the
 *   nearest hub, as before wave 2, and a line says so.
 * - Any other To: the results page when the route finder reaches it
 *   (`routable`, partner legs from wave 3), else Reach from the From hub (a
 *   From that is not a hub is replaced by the nearest one, and a line says so).
 */
export function decideSearch(i: SearchInput): SearchDecision {
  if (!i.from || !i.to) return { kind: 'unknown' };
  if (i.from === i.to) return { kind: 'same' };
  const dep = i.dep || null;
  const ret = dep && i.ret && i.ret > dep ? i.ret : null;
  const acTo = isHub(i.to) || !!findDestination(i.to);
  // An origin with no schedules at all (YLW, SEZ): nothing to list from it, so search from the nearest hub, and say so.
  if (!isHub(i.from) && !(i.flies ?? defaultFlies)(i.from)) {
    const o = originFor(i.from, i.pos);
    if (!o) return { kind: 'unknown' };
    if (o.hub === i.to) return { kind: 'sameHub', origin: o };
    if (findDestination(i.to)) return { kind: 'plan', to: i.to, origin: o, dep, ret };
    if (isHub(i.to)) return { kind: 'routes', from: o.hub, to: i.to, dep, ret, fromCode: i.from };
    return { kind: 'reach', to: i.to, origin: o, dep, ret };
  }
  if (isHub(i.from) && findDestination(i.to)) return { kind: 'plan', to: i.to, origin: { hub: i.from, fromCode: null }, dep, ret };
  if (acTo || i.routable?.(i.from, i.to, dep)) return { kind: 'routes', from: i.from, to: i.to, dep, ret };
  const origin = originFor(i.from, i.pos);
  if (!origin) return { kind: 'unknown' };
  return { kind: 'reach', to: i.to, origin, dep, ret };
}

/** Why the dates cannot be searched; null when they can. */
export type DateProblem =
  | { kind: 'retNoDep' }
  | { kind: 'retBeforeDep' }
  | { kind: 'depPast'; date: string }
  | { kind: 'beyond'; date: string };

/**
 * Checks the Depart and Return keys against today (at the origin hub) and the
 * last published schedule date of that hub (null: unknown, not checked).
 * Return needs a Depart and must be after it.
 */
export function checkDates(dep: string | null, ret: string | null, today: string, coverageTo: string | null): DateProblem | null {
  if (ret && !dep) return { kind: 'retNoDep' };
  if (dep && dep < today) return { kind: 'depPast', date: today };
  if (dep && ret && ret <= dep) return { kind: 'retBeforeDep' };
  const last = ret ?? dep;
  if (last && coverageTo && last > coverageTo) return { kind: 'beyond', date: coverageTo };
  return null;
}
