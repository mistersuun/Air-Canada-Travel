/**
 * One-pass counting rules (pure). On the traveller's employee travel program a trip is billed, and the one limited
 * pass used, when the FIRST of these happens:
 *   (a) a flight lands back at the trip's origin airport;
 *   (b) `maxDays` days have passed since the first flight (day 1 = the first flight's date);
 *   (c) `maxFlights` flights (sectors) have been flown.
 * The numbers are the traveller's own settings (see OnePass in trips/model.ts); this file only counts. Facts only:
 * it counts what is on the trip and never guesses what is not.
 *
 * What counts as a flight: every sector (one entry of a leg's `refs`; a one-stop itinerary is two sectors) of a flight
 * leg that is not abandoned, missed or skipped. Planned legs count too, so the counter shows the trip as planned.
 * Ground legs (bus, train, car, ferry) are never flights.
 */
import type { FlightLeg, FlightRef, LegStatus, OnePass, Trip } from '../trips/model';
import { addDays, diffDays } from '../utils/time';

/** Statuses of a leg that was not flown, so it is not one of the flights. */
const NOT_FLOWN: readonly LegStatus[] = ['abandoned', 'notBoarded', 'didntTry'];

export type OnePassStatus = 'open' | 'closing' | 'closed';
export type SectorFlag = 'origin' | 'last' | 'late' | 'after';

export interface Sector {
  legId: string;
  refIndex: number;
  ref: FlightRef;
  /** 1-based number in the trip's flights. */
  n: number;
  /** Day of the one-pass count the flight leaves on (day 1 = `start`). */
  day: number;
  /** Lands at the origin: this closes the trip. */
  landsAtOrigin: boolean;
  /** Flight number `maxFlights`: this closes the trip. */
  isLast: boolean;
  /** Leaves after the last day. */
  late: boolean;
  /** Comes after the sector that closes the trip. */
  afterClose: boolean;
  /** The leg was boarded. */
  flown: boolean;
}

export interface OnePassState {
  sectors: Sector[];
  /** Flights counted so far (planned and flown). */
  flights: number;
  maxFlights: number;
  maxDays: number;
  /** Day of the count today (1 = first flight's day), 0 before the first flight's day. */
  day: number;
  /** The last day of the count (day `maxDays`), local date key. */
  closeBy: string;
  status: OnePassStatus;
  /** The sector that closes the trip, when the plan has one. */
  closer: Sector | null;
  /** Airport the traveller is at after the last counted flight (the origin before any). */
  here: string;
  /** Local date the last counted flight lands (the start date before any). */
  hereDate: string;
  /** Flights still allowed before the one that closes the trip. */
  flightsLeft: number;
  /** Days left, today included, up to and including the last day. */
  daysLeft: number;
}

/** Counted flight legs of a trip, in order. */
export function countedLegs(trip: Trip): FlightLeg[] {
  return trip.legs.filter((l): l is FlightLeg => l.kind === 'flight' && l.refs.length > 0 && !NOT_FLOWN.includes(l.status));
}

/** Date key of the last day of the count. */
export function closeByDate(op: OnePass): string {
  return addDays(op.start, op.maxDays - 1);
}

/** The state of a one-pass trip on `today` (local date key); null when the trip is not one-pass. */
export function onePassState(trip: Trip, today: string): OnePassState | null {
  const op = trip.onePass;
  if (!op) return null;
  const sectors: Sector[] = [];
  for (const leg of countedLegs(trip)) {
    leg.refs.forEach((ref, refIndex) => {
      const n = sectors.length + 1;
      const day = diffDays(op.start, ref.dateKey) + 1;
      sectors.push({
        legId: leg.id, refIndex, ref, n, day,
        landsAtOrigin: ref.dest === op.origin,
        isLast: n === op.maxFlights,
        late: day > op.maxDays,
        afterClose: false,
        flown: leg.status === 'boarded',
      });
    });
  }
  const closeIdx = sectors.findIndex(s => s.landsAtOrigin || s.isLast);
  if (closeIdx >= 0) for (let i = closeIdx + 1; i < sectors.length; i++) sectors[i].afterClose = true;
  const closer = closeIdx >= 0 ? sectors[closeIdx] : null;
  const closeBy = closeByDate(op);
  const day = Math.max(0, diffDays(op.start, today) + 1);
  const past = (s: Sector) => s.flown || s.ref.arrDateKey < today;
  const status: OnePassStatus = day > op.maxDays || (closer !== null && past(closer)) ? 'closed' : closer ? 'closing' : 'open';
  const last = sectors[sectors.length - 1] ?? null;
  const hereDate = last?.ref.arrDateKey ?? op.start;
  const from = hereDate > today ? hereDate : today;
  return {
    sectors, flights: sectors.length, maxFlights: op.maxFlights, maxDays: op.maxDays, day, closeBy, status, closer,
    here: last?.ref.dest ?? op.origin, hereDate,
    flightsLeft: Math.max(0, op.maxFlights - sectors.length),
    daysLeft: Math.max(0, diffDays(from, closeBy) + 1),
  };
}

/** Why a leg is flagged red (every flagged sector of it, in order, no repeats). */
export function legFlags(state: OnePassState, legId: string): { flag: SectorFlag; sector: Sector }[] {
  const out: { flag: SectorFlag; sector: Sector }[] = [];
  for (const s of state.sectors) {
    if (s.legId !== legId) continue;
    if (s.landsAtOrigin) out.push({ flag: 'origin', sector: s });
    if (s.isLast) out.push({ flag: 'last', sector: s });
    if (s.late) out.push({ flag: 'late', sector: s });
    else if (s.afterClose) out.push({ flag: 'after', sector: s });
  }
  return out;
}

/** True when `code` is one of the home-area airports other than the origin: landing there does not close the trip. */
export function opensWithoutClosing(code: string, origin: string, area: readonly string[]): boolean {
  return code !== origin && area.includes(code);
}
