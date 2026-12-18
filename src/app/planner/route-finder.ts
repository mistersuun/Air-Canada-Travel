/**
 * Multi-leg route finder (docs/route-finder.md).
 *
 * A trip-based, round-by-round search (RAPTOR / McRAPTOR family) over concrete
 * flight instances: round k holds journeys of k flights, labels are kept
 * Pareto-optimal per (flight instance, round) on (origin departure later,
 * fewer legs, fewer partner legs, fewer estimated legs). Legs come from any
 * number of sources (the published schedules, the estimated hub table, and in
 * wave 3 a partner timetable), each tagged with a carrier and a kind.
 *
 * The search core (searchRoutes) is pure over a LegNetwork; findRoutes() is
 * the memoised entry point over the installed schedules.
 */
import { DESTINATIONS, HUBS } from '../data/destinations';
import { getDestinationCodes, getOriginCodes, scheduleVersion } from '../data/schedule-index';
import { EXTRA_AIRPORTS, isHub } from '../utils/airports';
import { installedPartners, partnerLegs, partnersVersion, type PartnerInfo } from './partners';
import {
  DEFAULT_MAX_LAYOVER, DEFAULT_MIN_CONNECT, HUB_FLIGHTS, Itinerary, OVERNIGHT_MAX_LAYOVER, estimatesAllowed, segmentFlights,
} from '../utils/connections';
import { greatCircleKm, type LatLng } from '../utils/geo';
import { MINUTE_MS, addDays, diffDays } from '../utils/time';
import type { FlightInstance } from '../utils/week';

// ── Legs and networks ───────────────────────────────────────────────────────

/** Where a leg comes from: a published schedule, an invented hub leg, or a partner timetable. */
export type LegKind = 'published' | 'estimated' | 'partner';

/** A dated flight from any source. */
export interface RouteLeg extends FlightInstance {
  /** Two-character airline code ('AC', 'LH'). */
  carrier: string;
  kind: LegKind;
  /** Partner legs only: who lists the time and when it was checked (partners.json). */
  partner?: PartnerInfo;
}

/** The legs a search may use. */
export interface LegNetwork {
  /** Every leg departing `airport` in the search window, sorted by depUtc. Shared: never mutate. */
  departures(airport: string): readonly RouteLeg[];
  /** Airports with at least one leg into `airport` (any day). */
  originsOf(airport: string): readonly string[];
}

/**
 * Airline code of a flight number ('AC864' → 'AC', 'TS123' → 'TS'). 'AC' only when there is no number at all
 * (estimated hub legs are Air Canada's); a number that has no airline prefix has no carrier ('').
 */
export function carrierOf(flightNumber: string | null | undefined): string {
  if (!flightNumber) return 'AC';
  const m = /^([A-Z0-9]{2})\s?\d/.exec(flightNumber);
  return m ? m[1] : '';
}

/** Tags a flight instance as a route leg. */
export function toRouteLeg(f: FlightInstance, kind?: LegKind, carrier?: string): RouteLeg {
  return { ...f, carrier: carrier ?? carrierOf(f.flightNumber), kind: kind ?? (f.estimated ? 'estimated' : 'published') };
}

const byDep = (a: RouteLeg, b: RouteLeg) =>
  a.depUtc - b.depUtc || a.dest.localeCompare(b.dest) || String(a.flightNumber).localeCompare(String(b.flightNumber));

/** A network over plain legs (specs; wave 3's partner timetable). */
export function listNetwork(legs: readonly RouteLeg[]): LegNetwork {
  const dep = new Map<string, RouteLeg[]>();
  const into = new Map<string, Set<string>>();
  for (const l of legs) {
    let a = dep.get(l.origin);
    if (!a) dep.set(l.origin, (a = []));
    a.push(l);
    let s = into.get(l.dest);
    if (!s) into.set(l.dest, (s = new Set()));
    s.add(l.origin);
  }
  for (const a of dep.values()) a.sort(byDep);
  const origins = new Map([...into].map(([k, v]) => [k, [...v].sort()]));
  return {
    departures: a => dep.get(a) ?? [],
    originsOf: a => origins.get(a) ?? [],
  };
}

/** Several networks as one (departures merged by time). */
export function mergeNetworks(...nets: readonly LegNetwork[]): LegNetwork {
  if (nets.length === 1) return nets[0];
  const dep = new Map<string, readonly RouteLeg[]>();
  const org = new Map<string, readonly string[]>();
  return {
    departures(a) {
      let out = dep.get(a);
      if (!out) dep.set(a, (out = nets.flatMap(n => n.departures(a)).sort(byDep)));
      return out;
    },
    originsOf(a) {
      let out = org.get(a);
      if (!out) org.set(a, (out = [...new Set(nets.flatMap(n => n.originsOf(a)))].sort()));
      return out;
    },
  };
}

/**
 * An optional extra source of legs (Air Transat, registered by planner/transat.ts when its lazy chunk loads).
 * `version()` changes whenever its legs change, so the memoised networks and results are dropped.
 */
export interface LegSource {
  version(): number;
  legs(dateKey: string, before: number, after: number): RouteLeg[];
}
const extraSources: LegSource[] = [];

export function registerLegSource(s: LegSource): void {
  if (!extraSources.includes(s)) extraSources.push(s);
}

const extrasVersion = (): number => extraSources.reduce((n, s) => n * 31 + s.version(), 0);

/** Local dates either side of the departure day that a search window spans. */
export const WINDOW_BEFORE = 1;
export const WINDOW_AFTER = 3;

/**
 * The installed schedules (and, when the data has no hub-to-hub legs, the
 * estimated hub table) for a search departing on `dateKey`: legs on local
 * dates D−1 … D+3 at each airport, built lazily per airport.
 */
export function scheduleNetwork(dateKey: string): LegNetwork {
  const days: string[] = [];
  for (let i = -WINDOW_BEFORE; i <= WINDOW_AFTER; i++) days.push(addDays(dateKey, i));
  const est = estimatesAllowed();
  const dep = new Map<string, readonly RouteLeg[]>();
  const org = new Map<string, readonly string[]>();
  return {
    departures(a) {
      let out = dep.get(a);
      if (!out) {
        const dests = new Set(getDestinationCodes(a));
        if (est) for (const d of Object.keys(HUB_FLIGHTS[a] ?? {})) dests.add(d);
        const legs: RouteLeg[] = [];
        for (const d of dests) for (const k of days) for (const f of segmentFlights(a, d, k)) legs.push(toRouteLeg(f));
        dep.set(a, (out = legs.sort(byDep)));
      }
      return out;
    },
    originsOf(a) {
      let out = org.get(a);
      if (!out) {
        const s = new Set(getOriginCodes(a));
        if (est) for (const [from, tos] of Object.entries(HUB_FLIGHTS)) if (tos[a]) s.add(from);
        org.set(a, (out = [...s].sort()));
      }
      return out;
    },
  };
}

// ── Airports ────────────────────────────────────────────────────────────────

const POS = new Map<string, LatLng & { canada: boolean }>([
  ...HUBS.map(h => [h.code, { lat: h.lat, lng: h.lng, canada: true }] as const),
  ...DESTINATIONS.map(d => [d.code, { lat: d.lat, lng: d.lng, canada: d.iso2 === 'CA' }] as const),
]);

/** Position of a hub or destination; null when unknown (no detour pruning then). */
export function airportPos(code: string): LatLng | null {
  const p = POS.get(code);
  if (p) return p;
  const e = EXTRA_AIRPORTS[code];
  return e?.lat !== undefined && e.lng !== undefined ? { lat: e.lat, lng: e.lng } : null;
}

/** True for an airport in Canada (hubs, Canadian destinations, extra airports listed in Canada). */
export function isCanadian(code: string): boolean {
  return isHub(code) || POS.get(code)?.canada === true || EXTRA_AIRPORTS[code]?.country === 'Canada';
}

/** A leg with both ends in Canada. */
export function isDomestic(l: Pick<RouteLeg, 'origin' | 'dest'>): boolean {
  return isCanadian(l.origin) && isCanadian(l.dest);
}

// ── Options ─────────────────────────────────────────────────────────────────

/** Minimum connection by kind of change (minutes). */
export const MIN_CONNECT = Object.freeze({
  /** Same carrier, both legs domestic. */
  domestic: DEFAULT_MIN_CONNECT,
  /** Either leg international (customs, security, gates far apart). */
  international: 90,
  /** A partner leg, or a change of carrier (interline: re-check, new standby list). */
  partner: 90,
});

/** Default number of flights in one itinerary. */
export const DEFAULT_MAX_LEGS = 4;
/** Default detour cap: distance flown ≤ this × the great circle (+ DETOUR_SLACK_KM). */
export const DEFAULT_MAX_DETOUR = 2.0;
/** Added to the detour cap so short trips can still connect (YTZ→YUL→YQB). */
export const DETOUR_SLACK_KM = 500;
/** After the first flight, a leg may end at most this much farther from the goal (great circle). */
export const DEFAULT_BACKTRACK_KM = 250;
/**
 * Longest wait before a partner flight. Partner airlines fly once a day into these places (EK705 leaves Dubai at
 * 02:40), so the layover cap is lifted to a day, overnight included, when the next flight is a partner flight.
 */
export const PARTNER_MAX_LAYOVER = 24 * 60;
/** Longest itinerary from first departure to last arrival. */
export const DEFAULT_MAX_TOTAL_MIN = 48 * 60;

export interface RouteOptions {
  /** Most flights in one itinerary (default 4). */
  maxLegs?: number;
  /**
   * The traveller's minimum connection (Settings): used flat between Air Canada flights; any connection
   * involving a partner or another carrier uses max(this, 90). Overrides the MIN_CONNECT table.
   */
  minConnect?: number;
  /** Maximum same-day layover (default 360). */
  maxLayover?: number;
  /** Allow layovers that cross midnight locally, up to max(maxLayover, 14 h) (default false). */
  allowOvernight?: boolean;
  /** Detour cap as a multiple of the direct distance (default 2.0; Infinity disables). */
  maxDetour?: number;
  /** After the first flight, how much farther from the goal a leg may end, in km (default 250; Infinity disables). */
  backtrackKm?: number;
  /**
   * Never connect abroad between two Canadian airports (YTZ→LGA→YYZ, YUL→MEX→YVR):
   * a hub-to-hub trip with a foreign stop and a second customs check (default true).
   */
  noForeignStopover?: boolean;
  /** Longest first-departure-to-last-arrival time (default 48 h; Infinity disables). */
  maxTotalMin?: number;
  /** When non-empty, only connect at these airports. */
  via?: readonly string[];
  /** Never connect at these airports. */
  avoid?: readonly string[];
  /** Per final flight: every Pareto prefix ('pareto', default) or the latest-departing one ('best'). */
  collapse?: 'pareto' | 'best';
  /** Drop an itinerary when one with fewer legs departs no later, arrives no later and is no worse on partner / estimated legs (default true). */
  pruneExtraLegs?: boolean;
}

interface Resolved {
  maxLegs: number;
  flat: number | null;
  maxLayover: number;
  allowOvernight: boolean;
  maxDetour: number;
  backtrackKm: number;
  noForeignStopover: boolean;
  maxTotalMin: number;
  via: Set<string>;
  avoid: Set<string>;
  best: boolean;
  pruneExtraLegs: boolean;
  key: string;
}

function resolve(o: RouteOptions): Resolved {
  const r = {
    maxLegs: Math.max(1, Math.min(6, o.maxLegs ?? DEFAULT_MAX_LEGS)),
    flat: o.minConnect ?? null,
    maxLayover: o.maxLayover ?? DEFAULT_MAX_LAYOVER,
    allowOvernight: o.allowOvernight ?? false,
    maxDetour: o.maxDetour ?? DEFAULT_MAX_DETOUR,
    backtrackKm: o.backtrackKm ?? DEFAULT_BACKTRACK_KM,
    noForeignStopover: o.noForeignStopover ?? true,
    maxTotalMin: o.maxTotalMin ?? DEFAULT_MAX_TOTAL_MIN,
    via: new Set(o.via ?? []),
    avoid: new Set(o.avoid ?? []),
    best: o.collapse === 'best',
    pruneExtraLegs: o.pruneExtraLegs ?? true,
  };
  const key = [r.maxLegs, r.flat, r.maxLayover, r.allowOvernight, r.maxDetour, r.backtrackKm, r.noForeignStopover, r.maxTotalMin,
    [...r.via].sort().join(','), [...r.avoid].sort().join(','), r.best, r.pruneExtraLegs].join('|');
  return { ...r, key };
}

/**
 * Minimum connection from leg `a` to leg `b`. With a Settings value (`minConnect`): that value between Air
 * Canada flights, max(value, 90) when a partner leg or a change of carrier is involved. Without: the MIN_CONNECT table.
 */
export function minConnectFor(a: RouteLeg, b: RouteLeg, opts: Pick<RouteOptions, 'minConnect'> = {}): number {
  const partner = a.kind === 'partner' || b.kind === 'partner' || a.carrier !== b.carrier;
  if (opts.minConnect !== undefined) return partner ? Math.max(opts.minConnect, MIN_CONNECT.partner) : opts.minConnect;
  if (partner) return MIN_CONNECT.partner;
  if (!isDomestic(a) || !isDomestic(b)) return MIN_CONNECT.international;
  return MIN_CONNECT.domestic;
}

// ── Itineraries ─────────────────────────────────────────────────────────────

export interface RouteItinerary extends Itinerary {
  legs: RouteLeg[];
  /** Minutes in the air (sum of block times). */
  flyingMin: number;
  /** Minutes on the ground between flights (sum of layovers). */
  layoverMin: number;
  /** Per layover: true when it crosses midnight at the connection airport. */
  overnight: boolean[];
  /** Number of legs of each kind. */
  counts: Record<LegKind, number>;
  /** 'AC300+AC1' style key (unique per itinerary on a day). */
  key: string;
}

/** True when the connection from `a` to `b` crosses midnight locally (as findItineraries). */
function isOvernight(a: FlightInstance, b: FlightInstance): boolean {
  return b.dateKey !== a.arrDateKey;
}

/** Builds the itinerary record for a chain of legs. */
export function routeItinerary(legs: RouteLeg[]): RouteItinerary {
  const first = legs[0];
  const last = legs[legs.length - 1];
  const layovers: number[] = [];
  const overnight: boolean[] = [];
  for (let i = 1; i < legs.length; i++) {
    layovers.push(Math.round((legs[i].depUtc - legs[i - 1].arrUtc) / MINUTE_MS));
    overnight.push(isOvernight(legs[i - 1], legs[i]));
  }
  const counts: Record<LegKind, number> = { published: 0, estimated: 0, partner: 0 };
  for (const l of legs) counts[l.kind]++;
  return {
    legs,
    layovers,
    totalMin: Math.round((last.arrUtc - first.depUtc) / MINUTE_MS),
    departUtc: first.depUtc,
    arriveUtc: last.arrUtc,
    estimated: legs.some(l => l.estimated),
    hubs: legs.slice(0, -1).map(l => l.dest),
    origin: first.origin,
    dest: last.dest,
    dateKey: first.dateKey,
    arrDateKey: last.arrDateKey,
    arrDayOffset: diffDays(first.dateKey, last.arrDateKey),
    flyingMin: legs.reduce((s, l) => s + l.durationMin, 0),
    layoverMin: layovers.reduce((s, m) => s + m, 0),
    overnight,
    counts,
    key: legs.map(l => (l.flightNumber ? l.flightNumber.replace(/\s+/g, '') : `EST-${l.origin}${l.dest}${l.depLocal}`)).join('+'),
  };
}

export type RouteSort = 'arrival' | 'legs' | 'partner';
export const ROUTE_SORTS: readonly RouteSort[] = ['arrival', 'legs', 'partner'];

const tie = (a: RouteItinerary, b: RouteItinerary) =>
  b.departUtc - a.departUtc || a.counts.estimated - b.counts.estimated || a.key.localeCompare(b.key);

/** Comparators for the three orders. Deterministic: ties fall back to later departure, then the key. */
export const ROUTE_COMPARATORS: Readonly<Record<RouteSort, (a: RouteItinerary, b: RouteItinerary) => number>> = {
  arrival: (a, b) => a.arriveUtc - b.arriveUtc || a.legs.length - b.legs.length || a.counts.partner - b.counts.partner || tie(a, b),
  legs: (a, b) => a.legs.length - b.legs.length || a.arriveUtc - b.arriveUtc || a.counts.partner - b.counts.partner || tie(a, b),
  partner: (a, b) => a.counts.partner - b.counts.partner || a.legs.length - b.legs.length || a.arriveUtc - b.arriveUtc || tie(a, b),
};

/** A sorted copy. */
export function sortRoutes(its: readonly RouteItinerary[], sort: RouteSort): RouteItinerary[] {
  return [...its].sort(ROUTE_COMPARATORS[sort]);
}

// ── Search ──────────────────────────────────────────────────────────────────

interface Label {
  leg: RouteLeg;
  prev: Label | null;
  n: number;
  partner: number;
  est: number;
  /** Origin departure instant. */
  dep: number;
  /** km flown so far (great circle per leg; 0 when a position is unknown). */
  km: number;
}

/** True when `code` is an airport the label's journey has already been at (origin, connections or now). */
function visited(l: Label, code: string): boolean {
  for (let p: Label | null = l; p; p = p.prev) {
    if (p.leg.dest === code || p.leg.origin === code) return true;
  }
  return false;
}

/** Connection airports of a label (every leg's arrival but the current one). */
function viaSet(l: Label): string[] {
  const out: string[] = [];
  for (let p = l.prev; p; p = p.prev) out.push(p.leg.dest);
  return out;
}

/** a's connection airports ⊆ b's: a can go wherever b can (the "never revisit" rule stays exact). */
function viaSubset(a: Label, b: Label): boolean {
  const bs = viaSet(b);
  return viaSet(a).every(c => bs.includes(c));
}

/** Arrival of the leg before the current one (−∞ for a first leg): earlier is a longer, safer connection. */
const prevArr = (l: Label) => l.prev?.leg.arrUtc ?? -Infinity;

/** Tie-break between labels on the same flight: later origin departure, fewer legs, longer connection, fewer estimated, fewer partner. */
function better(a: Label, b: Label): number {
  return b.dep - a.dep || a.n - b.n || prevArr(a) - prevArr(b) || a.est - b.est || a.partner - b.partner;
}

function dominates(a: Label, b: Label): boolean {
  return a.dep >= b.dep && a.n <= b.n && a.partner <= b.partner && a.est <= b.est && viaSubset(a, b);
}

/** First index in `legs` (sorted by depUtc) departing at or after `t`. */
function lowerBound(legs: readonly RouteLeg[], t: number): number {
  let lo = 0, hi = legs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (legs[mid].depUtc < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Fewest legs from each airport to `goal` over the network's route graph (BFS on originsOf), up to `max`. */
function hopsTo(net: LegNetwork, goal: string, max: number): Map<string, number> {
  const hops = new Map<string, number>([[goal, 0]]);
  let frontier = [goal];
  for (let d = 1; d <= max && frontier.length; d++) {
    const next: string[] = [];
    for (const a of frontier) {
      for (const o of net.originsOf(a)) {
        if (!hops.has(o)) {
          hops.set(o, d);
          next.push(o);
        }
      }
    }
    frontier = next;
  }
  return hops;
}

export interface RouteQuery {
  from: string;
  to: string;
  /** Local departure date at `from`. */
  dateKey: string;
}

/** Search statistics (specs and perf notes). */
export interface RouteSearchStats {
  labels: number;
  scanned: number;
}

/**
 * Every itinerary from → to leaving `from` on local `dateKey`, with up to
 * maxLegs flights, sorted by arrival. Pure over `net`.
 */
export function searchRoutes(q: RouteQuery, net: LegNetwork, opts: RouteOptions = {}, stats?: RouteSearchStats): RouteItinerary[] {
  const { from, to, dateKey } = q;
  if (!from || !to || from === to) return [];
  const o = resolve(opts);
  const hops = hopsTo(net, to, o.maxLegs);
  if (!hops.has(from)) return [];

  const goalPos = airportPos(to);
  const fromPos = airportPos(from);
  const direct = fromPos && goalPos ? greatCircleKm(fromPos, goalPos) : null;
  const kmCap = direct !== null && Number.isFinite(o.maxDetour) ? direct * o.maxDetour + DETOUR_SLACK_KM : Infinity;
  const legKm = (l: RouteLeg) => {
    const a = airportPos(l.origin), b = airportPos(l.dest);
    return a && b ? greatCircleKm(a, b) : 0;
  };
  /** Great circle to the goal; null when either position is unknown (no pruning then). */
  const toGoal = (code: string): number | null => {
    const p = airportPos(code);
    return p && goalPos ? greatCircleKm(p, goalPos) : null;
  };
  const maxLay = o.allowOvernight ? Math.max(o.maxLayover, OVERNIGHT_MAX_LAYOVER) : o.maxLayover;
  const minMct = o.flat !== null ? o.flat : Math.min(MIN_CONNECT.domestic, MIN_CONNECT.international, MIN_CONNECT.partner);

  /** Labels per flight instance (all rounds). */
  const bags = new Map<RouteLeg, Label[]>();
  const finals: RouteLeg[] = [];
  let labels = 0, scanned = 0;

  /** Adds a label to its flight's bag; true when it survives (and should be expanded). */
  const insert = (l: Label): boolean => {
    labels++;
    let bag = bags.get(l.leg);
    if (!bag) {
      bags.set(l.leg, [l]);
      if (l.leg.dest === to) finals.push(l.leg);
      return true;
    }
    if (o.best) {
      if (better(l, bag[0]) < 0) {
        bag[0] = l;
        return true;
      }
      return false;
    }
    for (const b of bag) {
      if (dominates(b, l) && (!dominates(l, b) || better(b, l) <= 0)) return false;
    }
    bag = bag.filter(b => !dominates(l, b));
    bag.push(l);
    bags.set(l.leg, bag);
    return true;
  };

  let frontier: Label[] = [];
  for (const leg of net.departures(from)) {
    if (leg.dateKey !== dateKey) continue;
    const h = hops.get(leg.dest);
    if (h === undefined || h > o.maxLegs - 1 || leg.dest === from) continue;
    scanned++;
    const km = legKm(leg);
    if (km + (toGoal(leg.dest) ?? 0) > kmCap) continue;
    if (leg.arrUtc - leg.depUtc > o.maxTotalMin * MINUTE_MS) continue;
    const l: Label = {
      leg, prev: null, n: 1, partner: leg.kind === 'partner' ? 1 : 0, est: leg.kind === 'estimated' ? 1 : 0, dep: leg.depUtc, km,
    };
    if (insert(l) && leg.dest !== to) frontier.push(l);
  }

  for (let round = 2; round <= o.maxLegs && frontier.length; round++) {
    const next: Label[] = [];
    for (const l of frontier) {
      // A label replaced in its bag since it was queued has nothing new to offer.
      if (!bags.get(l.leg)?.includes(l)) continue;
      const at = l.leg.dest;
      if (o.avoid.has(at) || (o.via.size && !o.via.has(at))) continue;
      const deps = net.departures(at);
      const start = l.leg.arrUtc + minMct * MINUTE_MS;
      const end = l.leg.arrUtc + Math.max(maxLay, PARTNER_MAX_LAYOVER) * MINUTE_MS;
      for (let i = lowerBound(deps, start); i < deps.length && deps[i].depUtc <= end; i++) {
        const b = deps[i];
        scanned++;
        const h = hops.get(b.dest);
        if (h === undefined || h > o.maxLegs - round) continue;
        if (b.kind === 'estimated' && l.leg.kind === 'estimated') continue; // never chain two invented legs
        if (visited(l, b.dest)) continue;
        const lay = (b.depUtc - l.leg.arrUtc) / MINUTE_MS;
        if (lay < minConnectFor(l.leg, b, { minConnect: o.flat ?? undefined })) continue;
        const overnight = isOvernight(l.leg, b);
        if (b.kind === 'partner') {
          if (lay > Math.max(maxLay, PARTNER_MAX_LAYOVER)) continue;
        } else if (overnight ? !o.allowOvernight || lay > maxLay : lay > o.maxLayover) continue;
        if (b.arrUtc - l.dep > o.maxTotalMin * MINUTE_MS) continue;
        if (o.noForeignStopover && !isCanadian(at) && isCanadian(l.leg.origin) && isCanadian(b.dest)) continue;
        const left = toGoal(b.dest);
        const here = toGoal(at);
        if (left !== null && here !== null && left > here + o.backtrackKm) continue;
        const km = l.km + legKm(b);
        if (km + (left ?? 0) > kmCap) continue;
        const nl: Label = {
          leg: b, prev: l, n: round,
          partner: l.partner + (b.kind === 'partner' ? 1 : 0), est: l.est + (b.kind === 'estimated' ? 1 : 0), dep: l.dep, km,
        };
        if (insert(nl) && b.dest !== to) next.push(nl);
      }
    }
    frontier = next;
  }

  const out: RouteItinerary[] = [];
  for (const f of finals) {
    for (const l of bags.get(f)!) {
      const legs: RouteLeg[] = [];
      for (let p: Label | null = l; p; p = p.prev) legs.unshift(p.leg);
      out.push(routeItinerary(legs));
    }
  }
  if (stats) {
    stats.labels = labels;
    stats.scanned = scanned;
  }
  const kept = o.pruneExtraLegs ? out.filter(x => !out.some(y => extraLegsBuyNothing(x, y))) : out;
  return kept.sort(ROUTE_COMPARATORS.arrival);
}

/**
 * True when `y` has fewer flights than `x`, departs no later and arrives no later, and is no worse on partner
 * and estimated legs. An itinerary that leaves earlier than every shorter one stays: it is a standby fallback.
 */
function extraLegsBuyNothing(x: RouteItinerary, y: RouteItinerary): boolean {
  return y.legs.length < x.legs.length && y.departUtc <= x.departUtc && y.arriveUtc <= x.arriveUtc
    && y.counts.partner <= x.counts.partner && y.counts.estimated <= x.counts.estimated;
}

// ── Over the installed schedules ────────────────────────────────────────────

const NET_MAX = 16;
const MEMO_MAX = 500;
let memoVersion = -1;
let memoPartners = -1;
let memoExtras = -1;
const nets = new Map<string, LegNetwork>();
const memo = new Map<string, readonly RouteItinerary[]>();

function invalidate(): void {
  if (memoVersion !== scheduleVersion() || memoPartners !== partnersVersion() || memoExtras !== extrasVersion()) {
    nets.clear();
    memo.clear();
    memoVersion = scheduleVersion();
    memoPartners = partnersVersion();
    memoExtras = extrasVersion();
  }
}

/** The schedule network (plus the installed partner legs, partners.json) for a departure day, cached per (scheduleVersion, partnersVersion, day). */
export function networkFor(dateKey: string): LegNetwork {
  invalidate();
  let n = nets.get(dateKey);
  if (!n) {
    n = scheduleNetwork(dateKey);
    const partners = installedPartners();
    if (partners.length) n = mergeNetworks(n, listNetwork(partnerLegs(partners, dateKey, WINDOW_BEFORE, WINDOW_AFTER)));
    for (const x of extraSources) {
      const legs = x.legs(dateKey, WINDOW_BEFORE, WINDOW_AFTER);
      if (legs.length) n = mergeNetworks(n, listNetwork(legs));
    }
    nets.set(dateKey, n);
    if (nets.size > NET_MAX) nets.delete(nets.keys().next().value!);
  }
  return n;
}

/**
 * searchRoutes over the installed schedules, memoised per
 * (from, to, day, options, scheduleVersion) in an LRU of 500. The arrays are
 * shared and frozen: never mutate them.
 */
export function findRoutes(from: string, to: string, dateKey: string, opts: RouteOptions = {}): readonly RouteItinerary[] {
  invalidate();
  const id = `${from}|${to}|${dateKey}|${resolve(opts).key}`;
  const hit = memo.get(id);
  if (hit) {
    memo.delete(id);
    memo.set(id, hit);
    return hit;
  }
  const out = Object.freeze(searchRoutes({ from, to, dateKey }, networkFor(dateKey), opts)) as readonly RouteItinerary[];
  memo.set(id, out);
  if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
  return out;
}

/** Empties the memo and the network cache (specs, perf checks). */
export function resetRouteMemo(): void {
  nets.clear();
  memo.clear();
}

/**
 * Options that make the engine reproduce findItineraries (one connection
 * through a hub, flat minimum connection, no detour or total-time cap, the
 * latest feeder per onward flight). Used by the regression spec.
 */
export function findItinerariesOptions(c: { minConnect?: number; maxLayover?: number; allowOvernight?: boolean; avoidHubs?: readonly string[]; viaHubs?: readonly string[] } = {}): RouteOptions {
  const hubs = HUBS.map(h => h.code);
  return {
    maxLegs: 2,
    minConnect: c.minConnect ?? DEFAULT_MIN_CONNECT,
    maxLayover: c.maxLayover,
    allowOvernight: c.allowOvernight,
    maxDetour: Infinity,
    backtrackKm: Infinity,
    noForeignStopover: false,
    maxTotalMin: Infinity,
    via: c.viaHubs?.length ? c.viaHubs : hubs,
    avoid: c.avoidHubs,
    collapse: 'best',
    pruneExtraLegs: false,
  };
}
