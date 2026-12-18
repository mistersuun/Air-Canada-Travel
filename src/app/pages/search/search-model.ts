/**
 * The From → To results page (/search/:orig/:dest, docs/route-finder.md):
 * pure helpers over the route finder. Facts only: schedules, counts, times.
 * No prices, no odds.
 */
import { isRouteOnly, routeOnlyText } from '../../data/route-network';
import { getCoverage, getDestinationCodes, getOriginCodes, type Coverage } from '../../data/schedule-index';
import { deName } from '../../i18n/elision';
import { t } from '../../i18n/t';
import { nearestHub } from '../../places/airport-search';
import { TRANSAT_SITE } from '../../planner/transat';
import { tt } from '../../planner/transat-text';
import { installedPartners, partnerDestinations, validUntil } from '../../planner/partners';
import type { DayCount } from '../../planner/round-trip';
import {
  ROUTE_SORTS, DEFAULT_MAX_LEGS, MIN_CONNECT, findRoutes, sortRoutes, type LegKind, type RouteItinerary, type RouteLeg, type RouteOptions, type RouteSort,
} from '../../planner/route-finder';
import { airportDisplayName, hm, hubDisplayName, isOutside, prettyFlight } from '../../ui/format';
import { flightPath } from '../../ui/links';
import { airportTz, findDestination, isHub } from '../../utils/airports';
import { DEFAULT_MIN_CONNECT, type ConnectOptions } from '../../utils/connections';
import type { LatLng } from '../../utils/geo';
import { formatClock, formatDayOffset, formatKey, isDateKey } from '../../utils/time';

export type TimeFormat = '12h' | '24h';

export interface SearchQuery {
  from: string;
  to: string;
  /** Local departure date at `from`. */
  dep: string;
  /** Local departure date of the way home (to → from), after dep. */
  ret: string | null;
  sort: RouteSort;
}

const IATA = /^[A-Z]{3}$/;

/** The page's query from its URL; null when the airports are not codes or dep is not a real date. A missing dep is `today`. */
export function readSearch(
  orig: string | null | undefined, dest: string | null | undefined,
  q: { dep?: string | null; ret?: string | null; sort?: string | null }, today: string,
): SearchQuery | null {
  const from = (orig ?? '').toUpperCase();
  const to = (dest ?? '').toUpperCase();
  if (!IATA.test(from) || !IATA.test(to) || from === to) return null;
  if (q.dep && !isDateKey(q.dep)) return null;
  const dep = q.dep || today;
  const ret = isDateKey(q.ret) && q.ret > dep ? q.ret : null;
  const sort = (ROUTE_SORTS as readonly string[]).includes(q.sort ?? '') ? (q.sort as RouteSort) : 'arrival';
  return { from, to, dep, ret, sort };
}

/** Query params for a search (dep always; ret and a non-default sort when set). */
export function searchParams(s: Pick<SearchQuery, 'dep' | 'ret' | 'sort'>): Record<string, string> {
  const p: Record<string, string> = { dep: s.dep };
  if (s.ret) p['ret'] = s.ret;
  if (s.sort !== 'arrival') p['sort'] = s.sort;
  return p;
}

/**
 * Engine options from the Settings: the layover limits as set and the minimum
 * connection flat between Air Canada flights (45 / 60 / 90 / 120, as /plan and
 * the flight pages); a connection involving a partner or another carrier uses
 * max(setting, 90) (see minConnectFor).
 */
export function routeOptionsFor(c: ConnectOptions): RouteOptions {
  return {
    minConnect: c.minConnect ?? DEFAULT_MIN_CONNECT,
    maxLayover: c.maxLayover,
    allowOvernight: c.allowOvernight ?? false,
  };
}

/** The minimum connections the footer states: between Air Canada flights, and with a partner airline. */
export function connectNumbers(c: ConnectOptions): { ac: number; partner: number } {
  const ac = c.minConnect ?? DEFAULT_MIN_CONNECT;
  return { ac, partner: Math.max(ac, MIN_CONNECT.partner) };
}

/** What the longer-routings fallback relaxes: the detour cap, the 250 km backtrack rule and the foreign-stop rule. */
export function longerOptions(o: RouteOptions): RouteOptions {
  return { ...o, maxDetour: Infinity, backtrackKm: Infinity, noForeignStopover: false };
}

/** The published window that applies to a search out of `from` (its own, else the global one). */
export function coverageFor(from: string): Coverage {
  return getCoverage(from);
}

/** Itineraries from → to on `day`, sorted; [] on a closed day (past or not published). */
export function resultsOn(from: string, to: string, day: string, opts: RouteOptions, sort: RouteSort, today: string, coverage: Coverage | null): RouteItinerary[] {
  if (day < today || isOutside(day, coverage)) return [];
  return sortRoutes(findRoutes(from, to, day, opts), sort);
}

/**
 * When the default search finds nothing on an open day: the itineraries with no detour cap, no backtrack rule and
 * foreign stops allowed (AKL → HNL via Vancouver, LHR → CDG via Toronto), sorted. [] when there are none either.
 */
export function longerOn(from: string, to: string, day: string, opts: RouteOptions, sort: RouteSort, today: string, coverage: Coverage | null): RouteItinerary[] {
  if (day < today || isOutside(day, coverage)) return [];
  return sortRoutes(findRoutes(from, to, day, longerOptions(opts)), sort);
}

/** One strip cell per key: counts of itineraries (nonstop and with connections) and the first departure. */
export function dayCounts(
  from: string, to: string, keys: readonly string[], opts: RouteOptions,
  ctx: { today: string; coverage: Coverage | null; loading: boolean; fmt: TimeFormat; min?: string | null },
): DayCount[] {
  return keys.map(key => {
    const base: DayCount = { key, state: 'ok', total: 0, direct: 0, connecting: 0, hidden: 0, first: null, last: null };
    if (ctx.loading) return { ...base, state: 'loading' };
    if (key < ctx.today) return { ...base, state: 'past' };
    if (ctx.min && key <= ctx.min) return { ...base, state: 'before-dep' };
    if (isOutside(key, ctx.coverage)) return { ...base, state: 'unpublished' };
    const its = findRoutes(from, to, key, opts);
    if (!its.length) return { ...base, state: 'none' };
    const direct = its.filter(i => i.legs.length === 1).length;
    const deps = its.map(i => i.legs[0].depLocal).sort();
    return {
      ...base, total: its.length, direct, connecting: its.length - direct,
      first: formatClock(deps[0], ctx.fmt), last: formatClock(deps[deps.length - 1], ctx.fmt),
    };
  });
}

/** Days with results, nearest to `around` first (the empty state's suggestions). */
export function nearestDays(counts: readonly DayCount[], around: string, max = 3): DayCount[] {
  const dist = (k: string) => Math.abs(Date.parse(k) - Date.parse(around));
  return counts.filter(c => c.state === 'ok' && c.key !== around).sort((a, b) => dist(a.key) - dist(b.key) || a.key.localeCompare(b.key)).slice(0, max);
}

// ── Cards ───────────────────────────────────────────────────────────────────

/** Airline names for the codes the data uses; other codes show as they are. */
const CARRIERS: Readonly<Record<string, string>> = { AC: 'Air Canada', TS: 'Air Transat' }; // i18n-ignore

export function carrierName(code: string): string {
  return CARRIERS[code] ?? code;
}

/** City (or airport) name for a code: Air Canada's own airports, else `name(code)`, else the code. */
export type NameOf = (code: string) => string | null;

export function placeOf(code: string, name?: NameOf): string {
  if (isHub(code)) return hubDisplayName(code);
  const own = airportDisplayName(code);
  return own !== code ? own : name?.(code) ?? code;
}

/** What a partner leg shows besides its times: alliance, codeshares and where the time is listed. */
export interface PartnerView {
  /** 'Star Alliance' for a member; null for an airline outside the three alliances. */
  alliance: string | null;
  /** The airline group when it is not in an alliance ('Lufthansa Group'); null otherwise. */
  group: string | null;
  /** 'Also sold as AC7618'; null when there is none. */
  codeshare: string | null;
  /** The source line, split around the linked source name. */
  before: string;
  source: string;
  after: string;
  url: string;
  sourceAria: string;
}

export interface LegView {
  flight: string;
  carrier: string;
  from: string;
  to: string;
  dep: string;
  arr: string;
  /** '+1' when the leg lands on a later local date than it left. */
  plus: string;
  kind: LegKind;
  badge: string;
  /** Partner legs only. */
  partner: PartnerView | null;
  /** The flight page (hub → destination legs of Air Canada with a number), else null. */
  link: { path: string[]; query: Record<string, string> } | null;
  /** Air Transat legs (the discount is Air Transat): where to check the flight, never Air Canada's flight status. */
  ext: { url: string; text: string; aria: string } | null;
  aria: string;
}

export interface StopView {
  text: string;
  overnight: boolean;
}

export interface CardView {
  key: string;
  dep: string;
  arr: string;
  /** '+1' for a later arrival date than the departure date (local at each end). */
  plus: string;
  plusAria: string;
  total: string;
  facts: string;
  legs: LegView[];
  /** stops[i] sits between legs[i] and legs[i + 1]. */
  stops: StopView[];
  aria: string;
  it: RouteItinerary;
}

function plusAria(n: number): string {
  if (!n) return '';
  return n > 0 ? t('planner.search.later', { n }) : t('planner.search.earlier', { n: -n });
}

/** The flight page for a leg, when there is one (hub → Air Canada destination, published, numbered). */
export function legLink(l: RouteLeg): LegView['link'] {
  if (l.kind !== 'published' || l.carrier !== 'AC' || !l.flightNumber) return null;
  if (!isHub(l.origin) || !findDestination(l.dest)) return null;
  return { path: [...flightPath(l.dest, l.dateKey), l.flightNumber.replace(/\s+/g, '')], query: { from: l.origin } };
}

/** The partner facts of a leg: alliance chip, codeshare line and the "Times listed by …" line with its link. */
export function partnerView(l: RouteLeg): PartnerView | null {
  const p = l.partner;
  if (l.kind !== 'partner' || !p) return null;
  const date = formatKey(p.checked, { month: 'short', day: 'numeric', year: 'numeric' });
  const text = t('planner.search.partner.source', { source: p.source.name, date, carrier: p.carrierName, carrierDe: deName(p.carrierName) });
  const at = text.indexOf(p.source.name);
  return {
    alliance: p.alliance === 'none' ? null : t(`planner.search.alliance.${p.alliance}`),
    group: p.group ?? null,
    codeshare: p.codeshares.length ? t('planner.search.partner.codeshare', { numbers: p.codeshares.map(prettyFlight).join(', ') }) : null,
    before: at < 0 ? text : text.slice(0, at),
    source: at < 0 ? '' : p.source.name,
    after: at < 0 ? '' : text.slice(at + p.source.name.length),
    url: p.source.url,
    sourceAria: t('planner.search.partner.sourceOpens', { source: p.source.name }),
  };
}

export function legView(l: RouteLeg, fmt: TimeFormat): LegView {
  const flight = l.flightNumber ? prettyFlight(l.flightNumber) : t('flight.est');
  const carrier = l.partner?.carrierName ?? carrierName(l.carrier);
  const dep = formatClock(l.depLocal, fmt);
  const arr = formatClock(l.arrLocal, fmt);
  const badge = t(`planner.search.kind.${l.kind}`);
  return {
    flight, carrier, from: l.origin, to: l.dest, dep, arr, plus: formatDayOffset(l.arrDayOffset), kind: l.kind, badge,
    partner: partnerView(l),
    link: legLink(l),
    ext: l.carrier === 'TS' ? { url: TRANSAT_SITE, text: tt('planner.transat.check'), aria: tt('planner.transat.checkAria') } : null,
    aria: t('planner.search.legAria', { flight, carrier, from: l.origin, dep, to: l.dest, arr, kind: badge }),
  };
}

export function cardOf(it: RouteItinerary, fmt: TimeFormat, name?: NameOf): CardView {
  const first = it.legs[0];
  const last = it.legs[it.legs.length - 1];
  const dep = formatClock(first.depLocal, fmt);
  const arr = formatClock(last.arrLocal, fmt);
  const total = t('planner.search.total', { dur: hm(it.totalMin) });
  const facts = it.counts.partner
    ? t('planner.search.factsPartner', { flights: it.legs.length, partner: it.counts.partner })
    : t('planner.search.facts', { flights: it.legs.length });
  const stops = it.layovers.map((min, i) => {
    const place = `${placeOf(it.legs[i].dest, name)} (${it.legs[i].dest})`;
    return it.overnight[i]
      ? { text: t('planner.search.overnight', { place, dur: hm(min) }), overnight: true }
      : { text: t('planner.search.layover', { place, dur: hm(min) }), overnight: false };
  });
  const pa = plusAria(it.arrDayOffset);
  return {
    key: it.key, dep, arr, plus: formatDayOffset(it.arrDayOffset), plusAria: pa,
    total, facts,
    legs: it.legs.map(l => legView(l, fmt)),
    stops,
    aria: t('planner.search.cardAria', { dep, arr: pa ? `${arr}, ${pa}` : arr, total, facts }),
    it,
  };
}

// ── Empty state ─────────────────────────────────────────────────────────────

export type EmptyWhy = 'past' | 'unpublished' | 'stale' | 'noFrom' | 'noTo' | 'none';

export interface EmptyView {
  why: EmptyWhy;
  text: string;
  /** 'Air Canada lists this route; its times are not in our data.' */
  routeOnly: string | null;
  /** For noFrom: the hub nearest to the From airport. */
  nearestHub: { code: string; name: string; km: number } | null;
}

/** Why a day has no itinerary, in words. */
export function emptyView(
  from: string, to: string, day: string,
  ctx: { today: string; coverage: Coverage | null; dateLabel: (k: string) => string; pos?: (code: string) => LatLng | null },
): EmptyView {
  const routeOnly = isRouteOnly(from, to) ? routeOnlyText() : null;
  const out = (why: EmptyWhy, text: string, nearestHub: EmptyView['nearestHub'] = null): EmptyView => ({ why, text, routeOnly, nearestHub });
  if (day < ctx.today) return out('past', t('planner.search.empty.past'));
  if (isOutside(day, ctx.coverage)) {
    return out('unpublished', ctx.coverage?.to && day > ctx.coverage.to
      ? t('planner.search.empty.unpublished', { date: ctx.dateLabel(ctx.coverage.to) })
      : t('planner.search.empty.notYet'));
  }
  if (!getDestinationCodes(from).length) {
    const p = ctx.pos?.(from) ?? null;
    const n = p ? nearestHub(p) : null;
    return out('noFrom', t('planner.search.empty.noFrom', { code: from }),
      n && n.code !== to ? { code: n.code, name: placeOf(n.code), km: n.km } : null);
  }
  const partnerTo = partnerDestinations().includes(to);
  // Partner times are listed for 90 days from their check: after that the page says so rather than "no routing".
  const until = partnerTo ? validUntil(installedPartners()) : null;
  if (until && day > until) return out('stale', t('planner.search.empty.partnerStale', { date: ctx.dateLabel(until) }));
  if (!getOriginCodes(to).length && !partnerTo) return out('noTo', t('planner.search.empty.noTo', { code: to }));
  return out('none', t(partnerTo ? 'planner.search.empty.nonePartner' : 'planner.search.empty.none', { n: DEFAULT_MAX_LEGS, from, to, date: ctx.dateLabel(day) }));
}

/** Today at an airport (UTC for one we have no zone for). */
export function todayAt(code: string, todayKey: (tz: string) => string): string {
  return todayKey(airportTz(code));
}

/** True when any itinerary has a partner leg (the partner sort is offered only then). */
export function anyPartner(...lists: readonly (readonly RouteItinerary[])[]): boolean {
  return lists.some(l => l.some(i => i.counts.partner > 0));
}
