/**
 * Trips v2 data model (spec §1). Plain JSON-safe types: everything here is
 * persisted to localStorage, exported in backups and encoded in share links.
 *
 * Times: flight times stay origin/dest-local (FlightRef local fields), user
 * timestamps are ISO instants, and `homeBy` is wall-clock at `homeAirport`.
 */
import { t, type MsgKey } from '../i18n/t';

export const TRIPS_KEY = 'ac.trips.v1';          // { schema, trips }
export const FLIGHTLOG_KEY = 'ac.flightlog.v1';  // { schema, notes, outcomes, dismissed }
export const TRIPS_CORRUPT_KEY = 'ac.trips.corrupt';
export const FLIGHTLOG_CORRUPT_KEY = 'ac.flightlog.corrupt';
/**
 * Schema history of ac.trips.v1 (a newer number than the app knows loads read-only):
 *   1: single `goal` per trip.
 *   2: optional `stops` (see Stop). Migration 1 -> 2 is the identity: a v1 trip
 *      has no stops, which means "one stop, the goal". Nothing is rewritten or
 *      dropped, so a v1 file loads losslessly and a v2 file is never overwritten
 *      by an older app (it reads it as newer, i.e. read-only). `onePass` (one-pass mode) is written the same way:
 *      a file holding one is schema 2, so an older app never drops it.
 * The flight log keeps its own schema number.
 */
export const TRIPS_SCHEMA = 2;
export const FLIGHTLOG_SCHEMA = 1;
/**
 * The schema number to write: 1 while no trip has stops (so an older app keeps
 * reading and writing the file), 2 as soon as one does.
 */
export function schemaFor(trips: readonly Pick<Trip, 'stops' | 'onePass'>[]): 1 | 2 {
  return trips.some(t => t.stops?.length || t.onePass) ? 2 : 1;
}

export type Provenance = 'scheduled' | 'estimated' | 'saved' | 'unknown';

/** A label map whose values are translated when read, so it follows a language switch. */
export function labelMap<K extends string>(keys: Record<K, MsgKey>): Record<K, string> {
  const out = {} as Record<K, string>;
  for (const k of Object.keys(keys) as K[]) Object.defineProperty(out, k, { enumerable: true, get: () => t(keys[k]) });
  return out;
}

export const PROVENANCE_LABEL: Record<Provenance, string> = labelMap({
  scheduled: 'trips.provenance.scheduled', estimated: 'trips.provenance.estimated',
  saved: 'trips.provenance.saved', unknown: 'trips.provenance.unknown',
});

export type LegStatus = 'planned' | 'listed' | 'checkedIn' | 'boarded' | 'notBoarded' | 'didntTry' | 'abandoned';
export const LEG_STATUS_LABEL: Record<LegStatus, string> = labelMap({
  planned: 'trips.status.planned', listed: 'trips.status.listed', checkedIn: 'trips.status.checkedIn', boarded: 'trips.status.boarded',
  notBoarded: 'trips.status.notBoarded', didntTry: 'trips.status.didntTry', abandoned: 'trips.status.abandoned',
});
export const LEG_STATUSES: readonly LegStatus[] =
  ['planned', 'listed', 'checkedIn', 'boarded', 'notBoarded', 'didntTry', 'abandoned'];
/** Statuses after which a leg is "done" (no more prompts, excluded from Today's "next flight"). */
export const FINAL_STATUSES: readonly LegStatus[] = ['boarded', 'notBoarded', 'didntTry', 'abandoned'];

export function isFinalStatus(s: LegStatus): boolean {
  return FINAL_STATUSES.includes(s);
}

/** A place the traveller wants to reach. id: 'gn-<geonameId>' (GeoNames) or 'ac-<IATA>' (an AC destination/hub). */
export interface Place {
  id: string;
  name: string;            // 'Seville'
  country: string;         // English country name, 'Spain'
  iso2: string;            // 'ES'
  lat: number;
  lng: number;
  tz: string | null;       // IANA, from GeoNames or the AC airport
  admin1?: string;         // region name when known ('Andalusia'); optional
  acCode?: string;         // set when AC flies to this place itself (ac-LIS → 'LIS')
}

export interface Party {
  count: number;           // 1..9
  stayTogether: boolean;   // "stay together" = same flight, not adjacent seats
  splitNote: string;       // "If we split up" note, shared with companions
}

/** A snapshot of one scheduled flight instance, enough to show it offline and to diff it later. */
export interface FlightRef {
  flightNumber: string;    // 'AC834'
  origin: string;          // 'YUL'
  dest: string;            // 'MAD'
  dateKey: string;         // local departure date at origin
  depLocal: string;        // 'HH:MM' origin-local
  arrLocal: string;        // 'HH:MM' dest-local
  arrDateKey: string;      // local arrival date
  aircraft: string | null; // IATA equipment code
}

export interface GroundTimes { depDateKey: string; depLocal: string; arrDateKey: string; arrLocal: string }
export type GroundMode = 'train' | 'bus' | 'car' | 'ferry' | 'flight' | 'other';
export const GROUND_MODES: readonly GroundMode[] = ['train', 'bus', 'car', 'ferry', 'flight', 'other'];
export interface LegEnd { name: string; lat: number; lng: number; code?: string; tz?: string | null }

interface LegBase {
  id: string;
  status: LegStatus;
  statusAt: string | null;           // ISO instant of the last status change
  note: string;                      // free text (shown as "your note")
}

export interface FlightLeg extends LegBase {
  kind: 'flight';
  role: 'outbound' | 'return' | 'positioning' | 'onward';
  /** 1 entry for a nonstop, 2 for a one-stop itinerary (each segment is its own standby leg). */
  refs: FlightRef[];
  /** 'scheduled' when resolved in current data; 'unknown' when not found / outside coverage (set by change detection). */
  provenance: 'scheduled' | 'unknown';
  /** Backups folded under this leg (each an itinerary as refs). */
  alternates: Alternate[];
}

export interface GroundLeg extends LegBase {
  kind: 'ground';
  mode: GroundMode;
  from: LegEnd;
  to: LegEnd;
  dateKey: string;                   // planned day (local at `from`)
  estMinutes: number | null;         // door-to-door estimate incl. airport exit; null = unknown
  provenance: 'estimated' | 'saved' | 'unknown';
  userTimes: GroundTimes | null;     // set when the user saved a real train/bus → provenance 'saved'
}

export type TripLeg = FlightLeg | GroundLeg;

export interface Alternate { id: string; refs: FlightRef[]; addedAt: string }

export interface PrepState { done: boolean; at: string }   // keyed by PrepItem.id

export type ChangeKind = 'retimed' | 'notFound' | 'outsideCoverage';
export interface PendingChange {
  id: string;
  legId: string;
  refIndex: number;                  // which segment of the leg
  kind: ChangeKind;
  old: FlightRef;
  next: FlightRef | null;            // null for notFound / outsideCoverage
  generatedAt: string | null;        // schedules meta.generatedAt that produced it
  detectedAt: string;
  state: 'open' | 'accepted' | 'kept';
}

/**
 * Multi-stop design note. `Trip.goal` stays the FIRST stop (every old
 * consumer, link and backup keeps working). `stops` lists the stops AFTER the
 * goal, in order; absent or empty means a single-stop trip. A stop is where
 * you are from `arriveDate` until the next stop's arriveDate (or home).
 * Per-consumer rule (see trips/stops.ts): things about getting there / the
 * trip's identity (names, cards, prep, country, outbound timeline) use the
 * first stop (goal); things about getting home (Return tab, home-by gateways,
 * recovery away from the goal) use the LAST stop; "where am I today" uses
 * currentStop(). Stops are not derived from 'onward' legs: a stop exists
 * before its flight is chosen and a leg can be removed without losing the stop.
 */
export interface Stop {
  id: string;
  place: Place;
  arriveDate: string;                // dateKey you get there
  leaveDate?: string;                // dateKey you leave, when known
}

/**
 * One-pass mode: the trip stays open until the first of (a) a flight lands at `origin`, (b) `maxDays` days after
 * `start`, (c) `maxFlights` flights. The limits come from the traveller's own employee travel rules (Settings holds
 * the defaults); nothing about those rules is kept in the app. See one-pass/count.ts.
 */
export interface OnePass {
  /** Airport code the trip is billed at when a flight lands there. */
  origin: string;
  /** Date of the first flight (local), day 1 of the day count. */
  start: string;
  maxFlights: number;
  maxDays: number;
}

export interface Trip {
  v: 1;
  id: string;                        // 10 chars base36 from crypto.getRandomValues
  name: string;                      // 'Seville trip'
  createdAt: string; updatedAt: string;
  goal: Place;                       // the first stop
  /** Stops after the goal, in order (absent = none). */
  stops?: Stop[];
  /** One-pass mode (absent = an ordinary trip). */
  onePass?: OnePass;
  party: Party;
  fromHub: string;                   // 'YUL', one of HUBS
  homeAirport: string;               // where "home" is; defaults to fromHub
  outboundDate: string;              // dateKey
  homeBy: { dateKey: string; hhmm: string };   // local at homeAirport's tz
  legs: TripLeg[];                   // chronological; replaced legs stay (status notBoarded/abandoned)
  prep: Record<string, PrepState>;
  /** `usual`: copied from the travel profile's usual items; never leaves the device in a share link. */
  customPrep: { id: string; text: string; usual?: true }[];
  changes: PendingChange[];
  scheduleGeneratedAt: string | null; // meta.generatedAt last compared against
  offlineSavedAt: string | null;
  calendarExportedAt: string | null;
  /** calendarKey() of every flight in the last calendar export (absent on trips exported before this was kept). */
  calendarRefs?: string[];
  sharedFrom: { at: string } | null; // set on an imported shared copy
  archived: boolean;
}

export interface LoadNote {
  id: string;
  flightNumber: string; origin: string; dest: string; dateKey: string;
  open: number | null;               // seats open, as the user read them
  listed: number | null;             // people listed
  text: string;
  at: string;                        // ISO instant written
}

export type OutcomeKind = 'allBoarded' | 'someBoarded' | 'noneBoarded' | 'didntTry';
export const OUTCOME_LABEL: Record<OutcomeKind, string> = labelMap({
  allBoarded: 'trips.outcome.allBoarded', someBoarded: 'trips.outcome.someBoarded',
  noneBoarded: 'trips.outcome.noneBoarded', didntTry: 'trips.outcome.didntTry',
});
export const OUTCOME_KINDS: readonly OutcomeKind[] = ['allBoarded', 'someBoarded', 'noneBoarded', 'didntTry'];

export interface Outcome {
  id: string;
  flightNumber: string; origin: string; dest: string; dateKey: string;
  kind: OutcomeKind;
  partySize: number;
  tripId: string | null;
  note: string;
  recordedAt: string;
}

export interface FlightLog { schema: typeof FLIGHTLOG_SCHEMA; notes: LoadNote[]; outcomes: Outcome[]; dismissed: string[] /* prompt keys */ }
export interface TripsFile { schema: 1 | 2; trips: Trip[] }

/** Input of TripsService.create. */
export interface NewTrip {
  goal: Place;
  fromHub: string;
  outboundDate: string;
  homeBy: { dateKey: string; hhmm: string };
  party?: Partial<Party>;
  legs?: TripLeg[];
  name?: string;
  homeAirport?: string;
}

/** A decoded share link, before the user saves it. */
export interface SharedTripPreview { trip: Trip; notes: LoadNote[]; sharedAt: string }

/** Key of a flight instance, for notes/outcomes/prompts: 'AC834|YUL|2026-10-08'. */
/** A flight as it was written to a calendar file: number, route, date and times. */
export function calendarKey(r: FlightRef): string {
  return `${r.flightNumber}|${r.origin}|${r.dest}|${r.dateKey} ${r.depLocal}|${r.arrDateKey} ${r.arrLocal}`;
}

export function instanceKey(r: { flightNumber: string; origin: string; dateKey: string }): string {
  return `${r.flightNumber}|${r.origin}|${r.dateKey}`;
}

export function emptyTripsFile(): TripsFile {
  return { schema: 1, trips: [] };
}

export function emptyFlightLog(): FlightLog {
  return { schema: FLIGHTLOG_SCHEMA, notes: [], outcomes: [], dismissed: [] };
}

/** 'Seville trip'. */
export function defaultTripName(goal: Place): string {
  return t('trips.defaultName', { name: goal.name });
}
