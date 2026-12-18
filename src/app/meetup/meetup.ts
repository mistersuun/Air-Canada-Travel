/**
 * Meet up: where could two travellers, each with their own employee travel
 * benefits, be on the same dates? Pure matching over the published schedules
 * and the optional Air Transat rows. Facts only: no odds, no prices.
 *
 * Each side names a home airport, the ONE airline that person's discount is on
 * (Air Canada or Air Transat; people have one, so the two are never combined
 * for a person) and a date window. A destination is a candidate when both can
 * fly there and back with their own airline, or when one person's home airport
 * is the meeting place and only the other flies. Per destination the module finds the stay windows where
 * both are there together for at least `minNights`, and lists each person's
 * outbound and return options for the best few.
 *
 * Confidence is never hidden: a timed Air Transat row is a real flight, a
 * weekday pattern is "day" level (times not published), a route row is "season"
 * level (days not published). Day and season options never rank above timed ones.
 *
 * Scope kept simple: Air Canada published legs (nonstop, or one connection over
 * an Air Canada hub) for an AC person; Air Transat nonstop rows for a TS person.
 * No partner legs, and no Air Canada + Air Transat connections.
 */
import { getCoverage, getDestinationCodes, getOriginCodes } from '../data/schedule-index';
import { directItineraries, findItineraries, NO_OPTS, type ConnectOptions, type Itinerary } from '../utils/connections';
import { isHub } from '../utils/airports';
import { addDays, diffDays, isDateKey } from '../utils/time';
import { transatBetween, transatLeg, transatOperatesOn, type TransatRow } from '../planner/transat';

export type Carrier = 'AC' | 'TS';
export const CARRIERS: readonly Carrier[] = ['AC', 'TS'];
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

export interface MeetDest {
  dest: string;
  /** Set when the meeting place is one person's home airport: that person ('a' or 'b') stays and only the other flies. */
  host?: 'a' | 'b';
  conf: Conf;
  nights: number;
  stops: number;
  /** Distinct date combinations found (different arrival and leave days for each person), of which `windows` are the best few. */
  count: number;
  windows: MeetWindow[];
}

export interface MeetResult {
  dests: MeetDest[];
  /** Destinations that matched (before the cap). */
  total: number;
  candidates: number;
  /** Candidates looked at before the time budget ended the scan (= candidates when complete). */
  scanned: number;
  /** True when the time budget ended the scan early. */
  truncated: boolean;
  /** Why there is nothing, when that is not simply "no match". */
  why: 'pastWindow' | 'outsideData' | 'tsUnavailable' | null;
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

/** Every option for `side` flying o → d, leaving o on local `day`: Air Canada published legs for an AC side, Air Transat rows for a TS side, never both. */
export function tripsOn(side: MeetSide, o: string, d: string, day: string, env: Pick<MeetEnv, 'ts' | 'connect'>): MeetTrip[] {
  const out: MeetTrip[] = [];
  if (side.carrier === 'AC') {
    for (const it of directItineraries(o, d, day)) if (!it.estimated) out.push(acTrip(it));
    if (side.maxStops >= 1) for (const it of findItineraries(o, d, day, env.connect ?? NO_OPTS)) if (!it.estimated) out.push(acTrip(it));
  }
  else {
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

// ── Candidates ──────────────────────────────────────────────────────────────

/** Airports this side can reach (`dir` 'to') or be reached from (`dir` 'from'): nonstop, plus one connection over a hub. */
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

/** Destinations both can fly to and back from. */
export function candidateDests(a: MeetSide, b: MeetSide, ts: readonly TransatRow[]): string[] {
  const sets = [reachSet(a, ts, 'to'), reachSet(a, ts, 'from'), reachSet(b, ts, 'to'), reachSet(b, ts, 'from')];
  return [...sets[0]].filter(c => c !== b.home && sets.every(s => s.has(c))).sort();
}

/**
 * Meeting at someone's home airport: `host` stays, the other flies there and back. Listed for each person whose
 * home the other can reach and return from.
 */
export function hostDests(a: MeetSide, b: MeetSide, ts: readonly TransatRow[]): { dest: string; host: 'a' | 'b' }[] {
  if (a.home === b.home) return [];
  const out: { dest: string; host: 'a' | 'b' }[] = [];
  if (reachSet(b, ts, 'to').has(a.home) && reachSet(b, ts, 'from').has(a.home)) out.push({ dest: a.home, host: 'a' });
  if (reachSet(a, ts, 'to').has(b.home) && reachSet(a, ts, 'from').has(b.home)) out.push({ dest: b.home, host: 'b' });
  return out;
}

/** Most-served places first (a cheap relevance), so a budget cut drops the obscure ones, not the alphabet's tail. */
function popularity(code: string): number {
  return getOriginCodes(code).length + getDestinationCodes(code).length;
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

const macrotask = () => new Promise<void>(r => setTimeout(r, 0));

/** Matches two sides. Bounded: the window is cut to MAX_WINDOW_DAYS, the work to a time budget, the list to MAX_RESULTS. */
export async function computeMeetup(a: MeetSide, b: MeetSide, env: MeetEnv): Promise<MeetResult> {
  const now = env.now ?? (() => Date.now());
  const yieldNow = env.yieldNow ?? macrotask;
  const budget = env.budgetMs ?? 12_000;
  const cap = env.maxResults ?? MAX_RESULTS;
  const wa = sideWindow(a, env.today), wb = sideWindow(b, env.today);
  const res: MeetResult = { dests: [], total: 0, candidates: 0, scanned: 0, truncated: false, why: null, clamped: !!(wa?.clamped || wb?.clamped), usesTs: false, hasUntimed: false };
  if (!wa || !wb) { res.why = 'pastWindow'; return res; }
  if ((a.carrier === 'TS' || b.carrier === 'TS') && env.tsFailed) { res.why = 'tsUnavailable'; return res; }
  const cov = getCoverage();
  // An Air Canada side whose whole window lies beyond the published schedules: "not published yet", not "no match".
  const beyond = (s: MeetSide, w: { from: string; to: string }) => s.carrier === 'AC' && !!cov.from && !!cov.to && (w.from > cov.to || w.to < cov.from);
  if (beyond(a, wa) || beyond(b, wb)) { res.why = 'outsideData'; return res; }
  const minN = Math.max(a.minNights, b.minNights), maxN = Math.min(a.maxNights, b.maxNights);
  if (maxN < minN) return res;
  type Cand = { dest: string; host?: 'a' | 'b' };
  const cands: Cand[] = [
    ...candidateDests(a, b, env.ts).sort((x, y) => popularity(y) - popularity(x) || x.localeCompare(y)).map(dest => ({ dest })),
    ...hostDests(a, b, env.ts),
  ];
  res.candidates = cands.length;
  const t0 = now();
  let lastYield = t0;
  const tick = async () => { if (now() - lastYield > 12) { await yieldNow(); lastYield = now(); } };
  const found: MeetDest[] = [];
  for (const c of cands) {
    if (now() - t0 > budget) { res.truncated = true; break; }
    res.scanned++;
    let wins: MeetWindow[] = [];
    if (c.host) {
      // The host stays home; the other flies out and back inside their own window and the host's dates.
      const visitorIsA = c.host === 'b';
      const vs = visitorIsA ? a : b, vw = visitorIsA ? wa : wb, hw = visitorIsA ? wb : wa;
      const pv = await planFor(vs, c.dest, vw, env, tick);
      if (pv.out.size && pv.back.size) {
        wins = visitWindows(pv, visitorIsA ? 'a' : 'b', hw, minN, maxN);
      }
    } else {
      const pa = await planFor(a, c.dest, wa, env, tick);
      if (pa.out.size && pa.back.size) {
        const pb = await planFor(b, c.dest, wb, env, tick);
        if (pb.out.size && pb.back.size) wins = stayWindows(pa, pb, minN, maxN);
      }
    }
    if (wins.length) {
      const best = bestWindows(wins);
      const distinct = new Set(wins.map(w => `${w.a.arrive}|${w.a.leave}|${w.b.arrive}|${w.b.leave}`)).size;
      found.push({ dest: c.dest, ...(c.host ? { host: c.host } : {}), conf: best[0].conf, nights: best[0].nights, stops: best[0].stops, count: distinct, windows: best });
    }
    await tick();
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
