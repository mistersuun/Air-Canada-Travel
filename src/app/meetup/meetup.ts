/**
 * Meet up: where could two travellers, each with their own employee travel
 * benefits, be on the same dates? Pure matching over the published schedules
 * and the optional Air Transat rows. Facts only: no odds, no prices.
 *
 * Each side names a home airport, the airlines that person can use and a date
 * window. A destination is a candidate when both can fly there and back with
 * their own airlines. Per destination the module finds the stay windows where
 * both are there together for at least `minNights`, and lists each person's
 * outbound and return options for the best few.
 *
 * Confidence is never hidden: a timed Air Transat row is a real flight, a
 * weekday pattern is "day" level (times not published), a route row is "season"
 * level (days not published). Day and season options never rank above timed ones.
 *
 * Scope kept simple: Air Canada published legs (nonstop, or one connection over
 * an Air Canada hub) for a person whose airlines include AC; Air Transat
 * nonstop rows for a person whose airlines include TS. No partner legs.
 */
import { getDestinationCodes, getOriginCodes } from '../data/schedule-index';
import { BENEFIT_AIRLINES } from '../state/prefs.service';
import { directItineraries, findItineraries, NO_OPTS, type ConnectOptions, type Itinerary } from '../utils/connections';
import { isHub } from '../utils/airports';
import { addDays, diffDays, isDateKey } from '../utils/time';
import { transatBetween, transatLeg, transatOperatesOn, type TransatRow } from '../planner/transat';

export type Conf = 'timed' | 'day' | 'season';
const RANK: Record<Conf, number> = { timed: 0, day: 1, season: 2 };
const worst = (a: Conf, b: Conf): Conf => (RANK[a] >= RANK[b] ? a : b);

/** Longest date window searched (days); a longer one is cut to its first days. */
export const MAX_WINDOW_DAYS = 45;
export const MAX_RESULTS = 20;
export const MAX_NIGHTS = 30;
/** Stay windows kept per destination. */
export const WINDOWS_PER_DEST = 3;
const OPTIONS_PER_DAY = 3;
const IATA = /^[A-Z]{3}$/;

/** One person's side. Dates are local date keys. */
export interface MeetSide {
  home: string;
  /** IATA codes of the airlines this person can use ('AC', 'TS'). */
  airlines: string[];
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
  const airlines = Array.isArray(o['airlines']) ? BENEFIT_AIRLINES.filter(c => (o['airlines'] as unknown[]).includes(c)) : [];
  if (!airlines.length) return null;
  if (!isDateKey(o['from']) || !isDateKey(o['to']) || o['to'] < o['from']) return null;
  const n = (v: unknown, d: number) => Math.min(MAX_NIGHTS, Math.max(1, Number.isFinite(Number(v)) ? Math.round(Number(v)) : d));
  const minNights = n(o['minNights'], 2);
  const maxNights = Math.max(minNights, n(o['maxNights'], 7));
  return { home, airlines: [...airlines], from: o['from'], to: o['to'], minNights, maxNights, maxStops: o['maxStops'] === 0 ? 0 : 1 };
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
  /** Air Transat rows (only used for a side whose airlines include TS). */
  ts: readonly TransatRow[];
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

export interface MeetDest {
  dest: string;
  conf: Conf;
  nights: number;
  stops: number;
  /** Date combinations found (all stay windows), of which `windows` are the best few. */
  count: number;
  windows: MeetWindow[];
}

export interface MeetResult {
  dests: MeetDest[];
  /** Destinations that matched (before the cap). */
  total: number;
  candidates: number;
  /** True when the time budget ended the scan early. */
  truncated: boolean;
  /** True when a window was longer than MAX_WINDOW_DAYS and was cut. */
  clamped: boolean;
  /** Some option uses Air Transat. */
  usesTs: boolean;
  /** Some option is day-level or season-level. */
  hasUntimed: boolean;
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

/** Every option for `side` flying o → d, leaving o on local `day`. Air Canada published legs and the side's Air Transat rows. */
export function tripsOn(side: MeetSide, o: string, d: string, day: string, env: Pick<MeetEnv, 'ts' | 'connect'>): MeetTrip[] {
  const out: MeetTrip[] = [];
  if (side.airlines.includes('AC')) {
    for (const it of directItineraries(o, d, day)) if (!it.estimated) out.push(acTrip(it));
    if (side.maxStops >= 1) for (const it of findItineraries(o, d, day, env.connect ?? NO_OPTS)) if (!it.estimated) out.push(acTrip(it));
  }
  if (side.airlines.includes('TS')) {
    for (const r of transatBetween(o, d, env.ts)) {
      if (!transatOperatesOn(r, day)) continue;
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

interface Plan {
  /** Arrival day at the destination → options. */
  out: Map<string, MeetTrip[]>;
  /** Day they leave the destination → options home. */
  back: Map<string, MeetTrip[]>;
}

function planFor(side: MeetSide, dest: string, win: { from: string; to: string }, env: MeetEnv): Plan {
  const out = new Map<string, MeetTrip[]>();
  const back = new Map<string, MeetTrip[]>();
  const n = diffDays(win.from, win.to);
  for (let i = 0; i <= n; i++) {
    const day = addDays(win.from, i);
    for (const t of tripsOn(side, side.home, dest, day, env)) {
      if (t.arrDate > win.to) continue;
      (out.get(t.arrDate) ?? out.set(t.arrDate, []).get(t.arrDate)!).push(t);
    }
    for (const t of tripsOn(side, dest, side.home, day, env)) {
      if (t.arrDate > win.to) continue;
      (back.get(day) ?? back.set(day, []).get(day)!).push(t);
    }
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

// ── Candidates ──────────────────────────────────────────────────────────────

/** Airports this side can reach (`dir` 'to') or be reached from (`dir` 'from'): nonstop, plus one connection over a hub. */
export function reachSet(side: MeetSide, ts: readonly TransatRow[], dir: 'to' | 'from'): Set<string> {
  const set = new Set<string>();
  const next = dir === 'to' ? getDestinationCodes : getOriginCodes;
  if (side.airlines.includes('AC')) {
    for (const c of next(side.home)) {
      set.add(c);
      if (side.maxStops >= 1 && isHub(c)) for (const c2 of next(c)) set.add(c2);
    }
  }
  if (side.airlines.includes('TS')) {
    for (const r of ts) {
      if (dir === 'to' && r.from === side.home) set.add(r.to);
      if (dir === 'from' && r.to === side.home) set.add(r.from);
    }
  }
  set.delete(side.home);
  return set;
}

/** Destinations both can fly to and back from. */
export function candidateDests(a: MeetSide, b: MeetSide, ts: readonly TransatRow[]): string[] {
  const sets = [reachSet(a, ts, 'to'), reachSet(a, ts, 'from'), reachSet(b, ts, 'to'), reachSet(b, ts, 'from')];
  return [...sets[0]].filter(c => c !== b.home && sets.every(s => s.has(c))).sort();
}

const macrotask = () => new Promise<void>(r => setTimeout(r, 0));

/** Matches two sides. Bounded: the window is cut to MAX_WINDOW_DAYS, the work to a time budget, the list to MAX_RESULTS. */
export async function computeMeetup(a: MeetSide, b: MeetSide, env: MeetEnv): Promise<MeetResult> {
  const now = env.now ?? (() => Date.now());
  const yieldNow = env.yieldNow ?? macrotask;
  const budget = env.budgetMs ?? 12_000;
  const cap = env.maxResults ?? MAX_RESULTS;
  const wa = sideWindow(a, env.today), wb = sideWindow(b, env.today);
  const res: MeetResult = { dests: [], total: 0, candidates: 0, truncated: false, clamped: !!(wa?.clamped || wb?.clamped), usesTs: false, hasUntimed: false };
  if (!wa || !wb) return res;
  const minN = Math.max(a.minNights, b.minNights), maxN = Math.min(a.maxNights, b.maxNights);
  if (maxN < minN) return res;
  const cands = candidateDests(a, b, env.ts);
  res.candidates = cands.length;
  const t0 = now();
  let lastYield = t0;
  const found: MeetDest[] = [];
  for (const dest of cands) {
    if (now() - t0 > budget) { res.truncated = true; break; }
    const pa = planFor(a, dest, wa, env);
    if (pa.out.size && pa.back.size) {
      const pb = planFor(b, dest, wb, env);
      if (pb.out.size && pb.back.size) {
        const wins = stayWindows(pa, pb, minN, maxN);
        if (wins.length) {
          const best = bestWindows(wins);
          found.push({ dest, conf: best[0].conf, nights: best[0].nights, stops: best[0].stops, count: wins.length, windows: best });
        }
      }
    }
    if (now() - lastYield > 12) { await yieldNow(); lastYield = now(); }
  }
  found.sort((x, y) => RANK[x.conf] - RANK[y.conf] || y.nights - x.nights || x.stops - y.stops || (x.windows[0].start < y.windows[0].start ? -1 : x.windows[0].start > y.windows[0].start ? 1 : 0) || x.dest.localeCompare(y.dest));
  res.total = found.length;
  res.dests = found.slice(0, cap);
  for (const d of res.dests) for (const w of d.windows) for (const p of [w.a, w.b]) for (const t of [...p.out, ...p.back]) {
    if (t.legs.some(l => l.carrier === 'TS')) res.usesTs = true;
    if (t.conf !== 'timed') res.hasUntimed = true;
  }
  return res;
}
