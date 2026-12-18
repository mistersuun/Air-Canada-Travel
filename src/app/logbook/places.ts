/**
 * Places I've been: countries, airports, flights and distance counted from
 * the boarded flights (logbook.ts), plus countries the person adds or removes
 * by hand. Pure apart from the small preferences record, which lives in
 * localStorage on this phone only (every access guarded). Facts and counts:
 * no rankings, no percentiles, no "X% of the world".
 */
import { intlLocale } from '../i18n/locale';
import { type AirportInfo, type BoardedFlight, airportInfo, statsOf } from './logbook';

const KEY = 'ac.places.v1';

export interface PlacesPrefs {
  /** ISO codes of countries added by hand. */
  added: string[];
  /** ISO codes of countries taken out of the count (computed from flights, but not wanted). */
  removed: string[];
  /** Leave the home airport off the map, the airport count and the shared image (flights and distance still count). On by default. */
  hideHome: boolean;
}

export const DEFAULT_PLACES_PREFS: PlacesPrefs = { added: [], removed: [], hideHome: true };

const isIso = (v: unknown): v is string => typeof v === 'string' && /^[A-Z]{2}$/.test(v);

export function loadPlacesPrefs(): PlacesPrefs {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null') as Partial<PlacesPrefs> | null;
    if (!v || typeof v !== 'object') return { ...DEFAULT_PLACES_PREFS };
    return {
      added: Array.isArray(v.added) ? [...new Set(v.added.filter(isIso))] : [],
      removed: Array.isArray(v.removed) ? [...new Set(v.removed.filter(isIso))] : [],
      hideHome: v.hideHome !== false,
    };
  } catch {
    return { ...DEFAULT_PLACES_PREFS };
  }
}

export function savePlacesPrefs(p: PlacesPrefs): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage blocked: the choice lasts until the page closes */
  }
}

/** Every ISO 3166-1 code the manual list offers. */
export const ALL_COUNTRIES: readonly string[] = ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ '
  + 'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR '
  + 'GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF '
  + 'MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA '
  + 'SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK '
  + 'YE YT ZA ZM ZW').split(' ');

let names: { tag: string; dn: Intl.DisplayNames | null } | null = null;

/** The country's name in the UI language ('ES' → 'Spain' / 'Espagne'); the code when Intl cannot tell. */
export function countryLabel(iso2: string): string {
  const tag = intlLocale();
  if (names?.tag !== tag) {
    try {
      names = { tag, dn: new Intl.DisplayNames([tag], { type: 'region' }) };
    } catch {
      names = { tag, dn: null };
    }
  }
  try {
    return names.dn?.of(iso2) ?? iso2;
  } catch {
    return iso2;
  }
}

export interface PlaceCountry { iso2: string; name: string; manual: boolean }

export interface PlacesView {
  /** Years with a boarded flight, newest first. */
  years: string[];
  flights: number;
  km: number;
  /** Airports flown from or to (home left out when asked), with a position. */
  airports: AirportInfo[];
  countries: PlaceCountry[];
}

/** The year of a 'YYYY-MM-DD' key. */
const yearOf = (k: string) => k.slice(0, 4);

/**
 * The view for one year (`year` null = all years). Manual countries belong to
 * "all years" only, since they carry no date. `home` is the home airport code, or the codes when a
 * trip started from another home than the hub.
 */
export function placesView(all: readonly BoardedFlight[], year: string | null, prefs: PlacesPrefs, home: string | readonly string[]): PlacesView {
  const years = [...new Set(all.map(f => yearOf(f.dateKey)))].sort().reverse();
  const flights = year ? all.filter(f => yearOf(f.dateKey) === year) : [...all];
  const stats = statsOf(flights);
  const hidden = new Set(prefs.hideHome ? (typeof home === 'string' ? [home] : home).map(h => h.toUpperCase()) : []);
  const codes = new Set<string>();
  for (const f of flights) for (const c of [f.origin, f.dest]) if (!hidden.has(c)) codes.add(c);
  const airports = [...codes].map(airportInfo).filter((a): a is AirportInfo => !!a).sort((a, b) => a.code.localeCompare(b.code));
  const removed = new Set(prefs.removed);
  const byIso = new Map<string, PlaceCountry>();
  for (const c of stats.countries) if (!removed.has(c.iso2)) byIso.set(c.iso2, { iso2: c.iso2, name: countryLabel(c.iso2), manual: false });
  if (!year) for (const iso2 of prefs.added) if (!byIso.has(iso2)) byIso.set(iso2, { iso2, name: countryLabel(iso2), manual: true });
  return {
    years, flights: flights.length, km: stats.km, airports,
    countries: [...byIso.values()].sort((a, b) => a.name.localeCompare(b.name, intlLocale())),
  };
}

/** Countries the flights alone give (before manual edits), for the add/remove list. */
export function flownCountries(all: readonly BoardedFlight[]): Set<string> {
  return new Set(statsOf(all).countries.map(c => c.iso2));
}

/** Toggles a country: adds it by hand, or takes it out; a tap on one already changed undoes that change. */
export function toggleCountry(prefs: PlacesPrefs, iso2: string, flown: ReadonlySet<string>): PlacesPrefs {
  const added = new Set(prefs.added);
  const removed = new Set(prefs.removed);
  const counted = flown.has(iso2) ? !removed.has(iso2) : added.has(iso2);
  if (flown.has(iso2)) {
    if (counted) removed.add(iso2); else removed.delete(iso2);
  } else if (counted) added.delete(iso2); else added.add(iso2);
  return { ...prefs, added: [...added].sort(), removed: [...removed].sort() };
}

/** True when the country is in the count under these prefs (all years). */
export function isCounted(prefs: PlacesPrefs, iso2: string, flown: ReadonlySet<string>): boolean {
  return flown.has(iso2) ? !prefs.removed.includes(iso2) : prefs.added.includes(iso2);
}
