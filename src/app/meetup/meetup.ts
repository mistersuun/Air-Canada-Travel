/**
 * Meet up: where do two travellers, each with their own employee travel
 * benefit, both fly? Pure matching over the published schedules and the
 * optional Air Transat rows. Facts only: no odds, no prices.
 *
 * The first answer is the PLACE list: a place (a city: Paris = CDG + ORY) counts
 * when each person's own airline flies there from their home: Air Canada from the
 * published schedule (nonstop or one connection over a hub), Air Transat from any
 * row (timed, weekday pattern or route-only). Nobody ever mixes the two airlines.
 * Per place it then says what is known for the chosen dates: the days each person
 * can leave (exact for Air Canada, timed and pattern rows) or "days not published"
 * for a route-only row. The dates both fly are a bonus layer: they rank the list
 * and light up the strips, they never hide a place.
 *
 * Details for one place (flights, times, stays that fit the nights) are computed
 * on demand by `computeDetail`.
 */
import { getCoverage, getDestinationCodes, getOriginCodes } from '../data/schedule-index';
import { directItineraries, findItineraries, NO_OPTS, type ConnectOptions, type Itinerary } from '../utils/connections';
import { isHub } from '../utils/airports';
import { addDays, diffDays, isDateKey } from '../utils/time';
import { transatBetween, transatLeg, transatLive, transatOperatesOn, type TransatRow } from '../planner/transat';

export type Carrier = 'AC' | 'TS';
export const CARRIERS: readonly Carrier[] = ['AC', 'TS'];
export type Conf = 'timed' | 'day' | 'season';
const RANK: Record<Conf, number> = { timed: 0, day: 1, season: 2 };
const worst = (a: Conf, b: Conf): Conf => (RANK[a] >= RANK[b] ? a : b);

/** Longest date window searched (days); a longer one is cut to its first days. */
export const MAX_WINDOW_DAYS = 60;
export const MAX_RESULTS = 40;
export const MAX_NIGHTS = 30;
/** Stay windows kept per destination. */
export const WINDOWS_PER_DEST = 3;
const OPTIONS_PER_DAY = 3;
const IATA = /^[A-Z]{3}$/;

/** One person's side. Dates are local date keys. */
export interface MeetSide {
  home: string;
  /** The one airline this person's discount is on. */
  carrier: Carrier;
  /** Earliest day to leave. */
  from: string;
  /** Latest day to be back home. */
  to: string;
  minNights: number;
  maxNights: number;
  /** 0 = nonstop only, 1 = up to one connection. */
  maxStops: 0 | 1;
}

/** A side from untrusted input (a link, storage): null when it is not usable. */
export function sanitizeSide(raw: unknown): MeetSide | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const home = typeof o['home'] === 'string' ? o['home'].toUpperCase() : '';
  if (!IATA.test(home)) return null;
  // Exactly one airline: a list, or two airlines, is not a side (old two-airline data is rejected, never half-read).
  const carrier = o['carrier'];
  if (carrier !== 'AC' && carrier !== 'TS') return null;
  if (!isDateKey(o['from']) || !isDateKey(o['to']) || o['to'] < o['from']) return null;
  const n = (v: unknown, d: number) => Math.min(MAX_NIGHTS, Math.max(1, Number.isFinite(Number(v)) ? Math.round(Number(v)) : d));
  const minNights = n(o['minNights'], 2);
  const maxNights = Math.max(minNights, n(o['maxNights'], 7));
  return { home, carrier, from: o['from'], to: o['to'], minNights, maxNights, maxStops: o['maxStops'] === 0 ? 0 : 1 };
}

export interface MeetLeg {
  carrier: 'AC' | 'TS';
  /** Flight number; null on day-level and season-level options. */
  flight: string | null;
  from: string;
  to: string;
  /** Local departure date. */
  date: string;
  /** 'HH:MM' local; null when not published. */
  dep: string | null;
  arr: string | null;
  /** Local arrival date (day-level options: the departure date). */
  arrDate: string;
  conf: Conf;
}

export interface MeetTrip {
  legs: MeetLeg[];
  stops: number;
  conf: Conf;
  depDate: string;
  arrDate: string;
}

export interface MeetEnv {
  /** Today (local), so nothing in the past is offered. */
  today: string;
  /** Air Transat rows (only used for a TS side). */
  ts: readonly TransatRow[];
  /** The Air Transat file could not be loaded: a TS side then has no flights, which is not "no match". */
  tsFailed?: boolean;
  connect?: ConnectOptions;
  /** Stop scanning after this many ms of work (default 12 000). */
  budgetMs?: number;
  maxResults?: number;
  /** Gives the UI a turn between destinations (default: a macrotask). */
  yieldNow?: () => Promise<void>;
  now?: () => number;
}

/** One person's part of a stay window. */
export interface MeetPart {
  /** Day they are there from, and the day they leave (local at the destination). */
  arrive: string;
  leave: string;
  out: MeetTrip[];
  back: MeetTrip[];
  /** True for the person whose home airport is the meeting place: they do not fly (no `out` or `back`). */
  stays?: boolean;
}

export interface MeetWindow {
  /** Together from `start` to `end` (local dates at the destination). */
  start: string;
  end: string;
  nights: number;
  stops: number;
  conf: Conf;
  a: MeetPart;
  b: MeetPart;
}

/** One person at one place: what is known about the days they can leave home for it. */
export interface PersonPlace {
  carrier: Carrier;
  home: string;
  /**
   * 'days': exact departure days are known (Air Canada schedule, timed or weekday rows);
   * 'season': the airline flies there but the days are not published (route-only row);
   * 'none': the airline flies there but not on any day of the chosen dates;
   * 'home': the place is this person's own city, so nobody flies.
   */
  kind: 'days' | 'season' | 'none' | 'home';
  /** Local dates they can leave home on, inside the window (kind 'days'). */
  days: string[];
  /** 0 nonstop, 1 one connection, null when not known (season rows, none, home). */
  stops: 0 | 1 | null;
  conf: Conf | null;
  /** Airports used at the place. */
  codes: string[];
}

export interface MeetPlace {
  /** The place's main airport code; the place is the whole city (Paris = CDG + ORY). */
  key: string;
  codes: readonly string[];
  /** Set when the place is one person's home city: that person ('a' or 'b') stays and only the other flies. */
  host?: 'a' | 'b';
  a: PersonPlace;
  b: PersonPlace;
  /** Dates both can leave home for this place (the bonus layer). */
  both: string[];
  /** 0 = shared dates, 1 = someone's days are unknown, 2 = both known but never together, 3 = someone has no flight on these dates. */
  tier: 0 | 1 | 2 | 3;
}

export interface MeetResult {
  places: MeetPlace[];
  /** Places both airlines serve (before the cap). */
  total: number;
  candidates: number;
  /** Candidates looked at before the time budget ended the scan (= candidates when complete). */
  scanned: number;
  /** True when the time budget ended the scan early. */
  truncated: boolean;
  /** Why there is nothing, when that is not simply "no shared place". */
  why: 'pastWindow' | 'outsideData' | 'tsUnavailable' | null;
  /** True when a window was longer than MAX_WINDOW_DAYS and was cut. */
  clamped: boolean;
  /** The dates searched (after clipping to today, MAX_WINDOW_DAYS and the published schedules). */
  from: string;
  to: string;
  /** Some person flies Air Transat. */
  usesTs: boolean;
  /** Newest `checked` date of the weekly AeroDataBox rows when Air Transat is used and some of its rows are live (credited under the results), else null. */
  liveChecked: string | null;
  /** Some person's days are not published. */
  hasUntimed: boolean;
}

/** One place for the details view. */
export interface MeetDetail {
  key: string;
  codes: readonly string[];
  host?: 'a' | 'b';
  /** Stays when both are there together for at least the nights asked, best first. */
  windows: MeetWindow[];
  /** My own best round trip when there are no shared stays (for Add to trips). */
  solo: MeetWindow | null;
  /** The first flights each way for each person (dates they arrive / leave the place). */
  a: { out: { date: string; trips: MeetTrip[] }[]; back: { date: string; trips: MeetTrip[] }[]; stays: boolean };
  b: { out: { date: string; trips: MeetTrip[] }[]; back: { date: string; trips: MeetTrip[] }[]; stays: boolean };
}

// ── Options for one person on one day ───────────────────────────────────────

const timeKey = (t: MeetTrip) => t.legs[0].dep ?? '99:99';
function sortTrips(a: MeetTrip, b: MeetTrip): number {
  return RANK[a.conf] - RANK[b.conf] || a.stops - b.stops || (timeKey(a) < timeKey(b) ? -1 : timeKey(a) > timeKey(b) ? 1 : 0);
}

function acTrip(it: Itinerary): MeetTrip {
  return {
    legs: it.legs.map(l => ({
      carrier: 'AC' as const, flight: l.flightNumber, from: l.origin, to: l.dest, date: l.dateKey,
      dep: l.depLocal, arr: l.arrLocal, arrDate: l.arrDateKey, conf: 'timed' as const,
    })),
    stops: it.legs.length - 1, conf: 'timed', depDate: it.dateKey, arrDate: it.arrDateKey,
  };
}

/** Every option for `side` flying o → d, leaving o on local `day`: Air Canada published legs for an AC side, Air Transat rows for a TS side, never both. */
export function tripsOn(side: MeetSide, o: string, d: string, day: string, env: Pick<MeetEnv, 'ts' | 'connect'>): MeetTrip[] {
  const out: MeetTrip[] = [];
  if (side.carrier === 'AC') {
    for (const it of directItineraries(o, d, day)) if (!it.estimated) out.push(acTrip(it));
    if (side.maxStops >= 1) for (const it of findItineraries(o, d, day, env.connect ?? NO_OPTS)) if (!it.estimated) out.push(acTrip(it));
  }
  else {
    const fwd = transatBetween(o, d, env.ts);
    // Only the other way is listed: the route runs, but this way's days are not published, so season level at most.
    const rows = fwd.length ? fwd : transatBetween(d, o, env.ts).map(r => ({ ...r, confidence: 'route' as const }));
    for (const r of rows) {
      if (fwd.length ? !transatOperatesOn(r, day) : !(day >= r.validFrom && day <= r.validTo)) continue;
      if (r.confidence === 'timed' && r.dep && r.arr) {
        const l = transatLeg(r, day);
        out.push({
          legs: [{ carrier: 'TS', flight: l.flightNumber, from: o, to: d, date: day, dep: l.depLocal, arr: l.arrLocal, arrDate: l.arrDateKey, conf: 'timed' }],
          stops: 0, conf: 'timed', depDate: day, arrDate: l.arrDateKey,
        });
      } else {
        const conf: Conf = r.confidence === 'pattern' ? 'day' : 'season';
        out.push({ legs: [{ carrier: 'TS', flight: null, from: o, to: d, date: day, dep: null, arr: null, arrDate: day, conf }], stops: 0, conf, depDate: day, arrDate: day });
      }
    }
  }
  return out.sort(sortTrips).slice(0, OPTIONS_PER_DAY + 1);
}

/** Dates the search covers for a side: from today, at most MAX_WINDOW_DAYS days. */
export function sideWindow(side: MeetSide, today: string): { from: string; to: string; clamped: boolean } | null {
  const from = side.from > today ? side.from : today;
  if (side.to < from) return null;
  const last = addDays(from, MAX_WINDOW_DAYS - 1);
  return { from, to: side.to > last ? last : side.to, clamped: side.to > last };
}

export interface Plan {
  /** Arrival day at the destination → options. */
  out: Map<string, MeetTrip[]>;
  /** Day they leave the destination → options home. */
  back: Map<string, MeetTrip[]>;
}

/** Season-level (route-only) rows would match every day of a long season; only this many days are offered per direction. */
export const MAX_SEASON_DAYS = 7;

async function planFor(side: MeetSide, dest: string, win: { from: string; to: string }, env: MeetEnv, tick: () => Promise<void>): Promise<Plan> {
  const out = new Map<string, MeetTrip[]>();
  const back = new Map<string, MeetTrip[]>();
  const seasonDays = { out: new Set<string>(), back: new Set<string>() };
  const n = diffDays(win.from, win.to);
  const keep = (m: Map<string, MeetTrip[]>, key: string, t: MeetTrip, dir: 'out' | 'back') => {
    if (t.conf === 'season') {
      if (!seasonDays[dir].has(key) && seasonDays[dir].size >= MAX_SEASON_DAYS) return;
      seasonDays[dir].add(key);
    }
    (m.get(key) ?? m.set(key, []).get(key)!).push(t);
  };
  for (let i = 0; i <= n; i++) {
    const day = addDays(win.from, i);
    for (const t of tripsOn(side, side.home, dest, day, env)) if (t.arrDate <= win.to) keep(out, t.arrDate, t, 'out');
    for (const t of tripsOn(side, dest, side.home, day, env)) if (t.arrDate <= win.to) keep(back, day, t, 'back');
    await tick();
  }
  for (const m of [out, back]) for (const [k, v] of m) m.set(k, v.sort(sortTrips).slice(0, OPTIONS_PER_DAY));
  return { out, back };
}

const sortedKeys = (m: Map<string, unknown>) => [...m.keys()].sort();

/** The latest key ≤ day (or the earliest ≥ day) in a sorted key list. */
function latestAtOrBefore(keys: string[], day: string): string | null {
  let r: string | null = null;
  for (const k of keys) { if (k <= day) r = k; else break; }
  return r;
}
function earliestAtOrAfter(keys: string[], day: string): string | null {
  for (const k of keys) if (k >= day) return k;
  return null;
}

/** Stay windows for two plans: together from `start` (someone arrives that day) to `end` (someone leaves that day). */
export function stayWindows(a: Plan, b: Plan, minNights: number, maxNights: number): MeetWindow[] {
  const outA = sortedKeys(a.out), outB = sortedKeys(b.out), backA = sortedKeys(a.back), backB = sortedKeys(b.back);
  const arrivals = [...new Set([...outA, ...outB])].sort();
  const leaves = [...new Set([...backA, ...backB])].sort();
  const wins: MeetWindow[] = [];
  for (const s of arrivals) {
    const xa = latestAtOrBefore(outA, s), xb = latestAtOrBefore(outB, s);
    if (!xa || !xb) continue;
    for (const e of leaves) {
      const nights = diffDays(s, e);
      if (nights < minNights) continue;
      if (nights > maxNights) break;
      const ya = earliestAtOrAfter(backA, e), yb = earliestAtOrAfter(backB, e);
      if (!ya || !yb) continue;
      if (diffDays(xa, ya) > maxNights || diffDays(xb, yb) > maxNights) continue;
      const pa: MeetPart = { arrive: xa, leave: ya, out: a.out.get(xa)!, back: a.back.get(ya)! };
      const pb: MeetPart = { arrive: xb, leave: yb, out: b.out.get(xb)!, back: b.back.get(yb)! };
      const firsts = [pa.out[0], pa.back[0], pb.out[0], pb.back[0]];
      wins.push({
        start: s, end: e, nights, a: pa, b: pb,
        stops: firsts.reduce((n, t) => n + t.stops, 0),
        conf: firsts.reduce<Conf>((c, t) => worst(c, t.conf), 'timed'),
      });
    }
  }
  return wins;
}

const byWindow = (x: MeetWindow, y: MeetWindow) => RANK[x.conf] - RANK[y.conf] || y.nights - x.nights || x.stops - y.stops || (x.start < y.start ? -1 : x.start > y.start ? 1 : 0);

/** The best few windows, one per start day. */
function bestWindows(all: MeetWindow[]): MeetWindow[] {
  const out: MeetWindow[] = [];
  const seen = new Set<string>();
  for (const w of [...all].sort(byWindow)) {
    if (seen.has(w.start)) continue;
    seen.add(w.start);
    out.push(w);
    if (out.length === WINDOWS_PER_DEST) break;
  }
  return out;
}

// ── Places (cities) ─────────────────────────────────────────────────────────

/** Airports of one city; the first is the main one. Anything not listed is its own place. */
const CITY_GROUPS: readonly (readonly string[])[] = [
  ['CDG', 'ORY'], ['LHR', 'LGW', 'LCY', 'STN', 'LTN'], ['JFK', 'LGA', 'EWR'], ['MXP', 'LIN', 'BGY'], ['FCO', 'CIA'],
  ['HND', 'NRT'], ['IAD', 'DCA', 'BWI'], ['ORD', 'MDW'], ['YYZ', 'YTZ'], ['ARN', 'BMA'], ['EZE', 'AEP'], ['GRU', 'CGH', 'VCP'],
  ['IST', 'SAW'], ['ICN', 'GMP'], ['KIX', 'ITM'], ['PEK', 'PKX'], ['PVG', 'SHA'], ['BKK', 'DMK'], ['DFW', 'DAL'], ['IAH', 'HOU'],
  ['BRU', 'CRL'], ['SFO', 'OAK', 'SJC'], ['VCE', 'TSF'], ['DXB', 'DWC'],
];
const GROUP_OF = new Map<string, readonly string[]>(CITY_GROUPS.flatMap(g => g.map(c => [c, g] as const)));

/** The main airport of the city `code` is in (Paris: CDG for ORY). */
export const cityKey = (code: string): string => GROUP_OF.get(code)?.[0] ?? code;
/** Every airport of the city `code` is in. */
export const cityCodes = (code: string): readonly string[] => GROUP_OF.get(code) ?? [code];

/** Airports this side can reach (`dir` 'to') or be reached from (`dir` 'from') with Air Canada: nonstop, plus one connection over a hub. */
export function reachSet(side: MeetSide, ts: readonly TransatRow[], dir: 'to' | 'from'): Set<string> {
  const set = new Set<string>();
  const next = dir === 'to' ? getDestinationCodes : getOriginCodes;
  if (side.carrier === 'AC') {
    for (const c of next(side.home)) {
      set.add(c);
      if (side.maxStops >= 1 && isHub(c)) for (const c2 of next(c)) set.add(c2);
    }
  }
  else {
    for (const r of ts) {
      if (dir === 'to' && r.from === side.home) set.add(r.to);
      if (dir === 'from' && r.to === side.home) set.add(r.from);
    }
  }
  set.delete(side.home);
  return set;
}

/**
 * Cities this side's airline serves from home. Air Canada: the published schedule (nonstop, or one connection over a
 * hub). Air Transat: any row touching home, in either direction (a route row lists the route; the other way is the same
 * route), whatever its confidence.
 */
export function reachCities(side: MeetSide, ts: readonly TransatRow[]): Set<string> {
  const set = new Set<string>();
  if (side.carrier === 'AC') for (const c of reachSet(side, ts, 'to')) set.add(cityKey(c));
  else for (const r of ts) {
    if (r.from === side.home) set.add(cityKey(r.to));
    if (r.to === side.home) set.add(cityKey(r.from));
  }
  set.delete(cityKey(side.home));
  return set;
}

/** Most-served places first (a cheap relevance), so a budget cut drops the obscure ones, not the alphabet's tail. */
function popularity(key: string): number {
  return cityCodes(key).reduce((n, c) => n + getOriginCodes(c).length + getDestinationCodes(c).length, 0);
}

/** The dates searched for a side: from today, at most MAX_WINDOW_DAYS days, and for Air Canada only inside the published schedules. */
export function effectiveWindow(side: MeetSide, today: string): { from: string; to: string; clamped: boolean; beyond: boolean } | null {
  const w = sideWindow(side, today);
  if (!w) return null;
  if (side.carrier !== 'AC') return { ...w, beyond: false };
  const cov = getCoverage();
  if (!cov.from || !cov.to) return { ...w, beyond: false };
  const from = w.from < cov.from ? cov.from : w.from, to = w.to > cov.to ? cov.to : w.to;
  return to < from ? { ...w, beyond: true } : { from, to, clamped: w.clamped, beyond: false };
}

// ── One person at one place ─────────────────────────────────────────────────

type Tick = () => Promise<void>;

async function personPlace(side: MeetSide, key: string, codes: readonly string[], win: { from: string; to: string }, env: MeetEnv, tick: Tick): Promise<PersonPlace> {
  const base: PersonPlace = { carrier: side.carrier, home: side.home, kind: 'none', days: [], stops: null, conf: null, codes: [] };
  if (cityKey(side.home) === key) return { ...base, kind: 'home' };
  const n = diffDays(win.from, win.to);
  const dests = codes.filter(c => c !== side.home);
  if (side.carrier === 'AC') {
    const used = new Set<string>();
    const scan = async (fn: (c: string, day: string) => boolean): Promise<string[]> => {
      const days: string[] = [];
      for (let i = 0; i <= n; i++) {
        const day = addDays(win.from, i);
        for (const c of dests) if (fn(c, day)) { used.add(c); if (days[days.length - 1] !== day) days.push(day); }
        await tick();
      }
      return days;
    };
    let days = await scan((c, day) => directItineraries(side.home, c, day).some(it => !it.estimated));
    let stops: 0 | 1 = 0;
    if (!days.length && side.maxStops >= 1) {
      stops = 1;
      days = await scan((c, day) => findItineraries(side.home, c, day, env.connect ?? NO_OPTS).some(it => !it.estimated));
    }
    return days.length ? { ...base, kind: 'days', days, stops, conf: 'timed', codes: [...used] } : base;
  }
  const rows = env.ts.filter(r => (r.from === side.home && dests.includes(r.to)) || (r.to === side.home && dests.includes(r.from)));
  const fwd = rows.filter(r => r.from === side.home);
  if (fwd.some(r => r.confidence !== 'route')) {
    // Exact rows for this direction (a duplicate route-only row adds nothing): the days they operate.
    const exact = fwd.filter(r => r.confidence !== 'route');
    const days: string[] = [];
    let conf: Conf = 'timed';
    for (let i = 0; i <= n; i++) {
      const day = addDays(win.from, i);
      const ops = exact.filter(r => transatOperatesOn(r, day));
      if (!ops.length) continue;
      days.push(day);
      for (const r of ops) conf = worst(conf, r.confidence === 'timed' ? 'timed' : 'day');
    }
    return days.length ? { ...base, kind: 'days', days, stops: 0, conf, codes: [...new Set(exact.map(r => r.to))] } : base;
  }
  // Route-only (or only the other way listed): the airline flies it this season, the days are not published.
  const season = rows.filter(r => r.validTo >= win.from && r.validFrom <= win.to);
  return season.length ? { ...base, kind: 'season', conf: 'season', codes: [...new Set(season.map(r => (r.from === side.home ? r.to : r.from)))] } : base;
}

const macrotask = () => new Promise<void>(r => setTimeout(r, 0));

function ticker(env: MeetEnv): { tick: Tick; now: () => number } {
  const now = env.now ?? (() => Date.now());
  const yieldNow = env.yieldNow ?? macrotask;
  let last = now();
  return { now, tick: async () => { if (now() - last > 12) { await yieldNow(); last = now(); } } };
}

/** Where both fly, by city, with what is known for the dates. Bounded: window cut to MAX_WINDOW_DAYS, work to a time budget, list to maxResults. */
export async function computeMeetup(a: MeetSide, b: MeetSide, env: MeetEnv): Promise<MeetResult> {
  const { now, tick } = ticker(env);
  const budget = env.budgetMs ?? 12_000;
  const cap = env.maxResults ?? MAX_RESULTS;
  const wa = effectiveWindow(a, env.today), wb = effectiveWindow(b, env.today);
  const res: MeetResult = {
    places: [], total: 0, candidates: 0, scanned: 0, truncated: false, why: null, clamped: !!(wa?.clamped || wb?.clamped),
    from: wa && wb ? (wa.from < wb.from ? wa.from : wb.from) : env.today, to: wa && wb ? (wa.to > wb.to ? wa.to : wb.to) : env.today, usesTs: false, liveChecked: null, hasUntimed: false,
  };
  if (!wa || !wb) { res.why = 'pastWindow'; return res; }
  if ((a.carrier === 'TS' || b.carrier === 'TS') && env.tsFailed) { res.why = 'tsUnavailable'; return res; }
  if (wa.beyond || wb.beyond) { res.why = 'outsideData'; return res; }
  const ka = cityKey(a.home), kb = cityKey(b.home);
  const ra = reachCities(a, env.ts), rb = reachCities(b, env.ts);
  type Cand = { key: string; host?: 'a' | 'b' };
  const cands: Cand[] = [
    ...[...ra].filter(k => k !== kb && rb.has(k)).sort((x, y) => popularity(y) - popularity(x) || x.localeCompare(y)).map(key => ({ key })),
    // Meeting at someone's home city: they stay, the other flies.
    ...(ka !== kb ? [...(rb.has(ka) ? [{ key: ka, host: 'a' as const }] : []), ...(ra.has(kb) ? [{ key: kb, host: 'b' as const }] : [])] : []),
  ];
  res.candidates = cands.length;
  const t0 = now();
  const found: MeetPlace[] = [];
  for (const c of cands) {
    if (now() - t0 > budget) { res.truncated = true; break; }
    res.scanned++;
    const codes = cityCodes(c.key);
    const pa = await personPlace(a, c.key, codes, wa, env, tick);
    const pb = await personPlace(b, c.key, codes, wb, env, tick);
    const setB = new Set(pb.days);
    const both = pa.kind === 'home' ? pb.days : pb.kind === 'home' ? pa.days : pa.days.filter(d => setB.has(d));
    const kinds = [pa.kind, pb.kind];
    const tier = kinds.includes('none') ? 3 : kinds.includes('season') ? 1 : both.length ? 0 : 2;
    found.push({ key: c.key, codes, ...(c.host ? { host: c.host } : {}), a: pa, b: pb, both, tier });
  }
  // Places both fly to first; meeting at someone's home city (only one flies) after them.
  found.sort((x, y) => Number(!!x.host) - Number(!!y.host) || x.tier - y.tier || y.both.length - x.both.length || (y.a.days.length + y.b.days.length) - (x.a.days.length + x.b.days.length) || popularity(y.key) - popularity(x.key) || x.key.localeCompare(y.key));
  res.total = found.length;
  res.places = found.slice(0, cap);
  res.usesTs = res.places.length > 0 && (a.carrier === 'TS' || b.carrier === 'TS');
  res.liveChecked = res.usesTs ? env.ts.filter(transatLive).map(r => r.checked).sort().at(-1) ?? null : null;
  res.hasUntimed = res.places.some(p => [p.a, p.b].some(x => x.kind === 'season' || x.conf === 'day'));
  return res;
}

// ── One place in detail ─────────────────────────────────────────────────────

async function planForCity(side: MeetSide, codes: readonly string[], win: { from: string; to: string }, env: MeetEnv, tick: Tick): Promise<Plan> {
  const out = new Map<string, MeetTrip[]>(), back = new Map<string, MeetTrip[]>();
  for (const c of codes) {
    if (c === side.home) continue;
    const p = await planFor(side, c, win, env, tick);
    for (const [src, dst] of [[p.out, out], [p.back, back]] as const) for (const [k, v] of src) dst.set(k, [...(dst.get(k) ?? []), ...v]);
  }
  for (const m of [out, back]) for (const [k, v] of m) m.set(k, v.sort(sortTrips).slice(0, OPTIONS_PER_DAY));
  return { out, back };
}

const FLIGHT_DAYS = 4;
const firstDays = (m: Map<string, MeetTrip[]>) => sortedKeys(m).slice(0, FLIGHT_DAYS).map(date => ({ date, trips: m.get(date)! }));

/** Flights, times and stays for one place. `me` is the person holding the phone (their own best round trip becomes `solo`). */
export async function computeDetail(a: MeetSide, b: MeetSide, me: 'a' | 'b', key: string, host: 'a' | 'b' | undefined, env: MeetEnv): Promise<MeetDetail> {
  const { tick } = ticker(env);
  const wa = effectiveWindow(a, env.today), wb = effectiveWindow(b, env.today);
  const codes = cityCodes(key);
  const empty = { out: [], back: [], stays: false };
  const none: MeetDetail = { key, codes, ...(host ? { host } : {}), windows: [], solo: null, a: { ...empty, stays: host === 'a' }, b: { ...empty, stays: host === 'b' } };
  if (!wa || !wb || wa.beyond || wb.beyond) return none;
  const minN = Math.max(a.minNights, b.minNights), maxN = Math.min(a.maxNights, b.maxNights);
  const pa = host === 'a' ? null : await planForCity(a, codes, wa, env, tick);
  const pb = host === 'b' ? null : await planForCity(b, codes, wb, env, tick);
  let wins: MeetWindow[] = [];
  if (maxN >= minN) {
    if (pa && pb) wins = pa.out.size && pa.back.size && pb.out.size && pb.back.size ? stayWindows(pa, pb, minN, maxN) : [];
    else if (pa && pa.out.size && pa.back.size) wins = visitWindows(pa, 'a', wb, minN, maxN);
    else if (pb && pb.out.size && pb.back.size) wins = visitWindows(pb, 'b', wa, minN, maxN);
  }
  const mine = me === 'a' ? pa : pb, mySide = me === 'a' ? a : b, myWin = me === 'a' ? wa : wb;
  const solo = mine && mine.out.size && mine.back.size ? bestWindows(visitWindows(mine, me, myWin, mySide.minNights, mySide.maxNights))[0] ?? null : null;
  return {
    key, codes, ...(host ? { host } : {}), windows: bestWindows(wins), solo,
    a: pa ? { out: firstDays(pa.out), back: firstDays(pa.back), stays: false } : { ...empty, stays: true },
    b: pb ? { out: firstDays(pb.out), back: firstDays(pb.back), stays: false } : { ...empty, stays: true },
  };
}

/** Visit windows: the host is at home all along, the visitor's own stay (out day to back day) is the window. */
export function visitWindows(visitor: Plan, visitorIs: 'a' | 'b', hostWin: { from: string; to: string }, minNights: number, maxNights: number): MeetWindow[] {
  const outs = sortedKeys(visitor.out), backs = sortedKeys(visitor.back);
  const wins: MeetWindow[] = [];
  for (const s of outs) {
    if (s < hostWin.from) continue;
    for (const e of backs) {
      const nights = diffDays(s, e);
      if (nights < minNights) continue;
      if (nights > maxNights) break;
      if (e > hostWin.to) break;
      const pv: MeetPart = { arrive: s, leave: e, out: visitor.out.get(s)!, back: visitor.back.get(e)! };
      const ph: MeetPart = { arrive: s, leave: e, out: [], back: [], stays: true };
      const firsts = [pv.out[0], pv.back[0]];
      wins.push({ start: s, end: e, nights, a: visitorIs === 'a' ? pv : ph, b: visitorIs === 'a' ? ph : pv, stops: firsts.reduce((n, t) => n + t.stops, 0), conf: firsts.reduce<Conf>((c, t) => worst(c, t.conf), 'timed') });
    }
  }
  return wins;
}
