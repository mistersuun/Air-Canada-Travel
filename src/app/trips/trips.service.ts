/**
 * Trips and the flight log as signals, plus every action the trip screens
 * take (spec §1.4). Persists to TRIPS_STORAGE after each change; works in
 * memory when storage is blocked; never writes a file a newer app version
 * produced (readOnly).
 *
 * Schedule changes are proposals (PendingChange): checkChanges() records
 * them, and nothing in a plan changes until acceptChange().
 */
import { DOCUMENT, Injectable, Injector, Signal, computed, inject, signal } from '@angular/core';
import { getSchedulesMeta } from '../data/schedule-index';
import { t, type MsgKey } from '../i18n/t';
import { findDestination, findHub } from '../utils/airports';
import type { Itinerary } from '../utils/connections';
import { requestPersist } from '../files/quota';
import { AppStateService, NOW } from '../state/app-state.service';
import { ProfileService } from '../recs/profile.service';
import { PrefsService } from '../state/prefs.service';
import { backupNudge } from './backup-nudge';
import { deadlineUtc } from './engine/homeby';
import { changeKey, detectChanges, looksLikeBadData, refreshAircraft, scanTrip } from './engine/changes';
import { ESTIMATED_FLIGHT, refsFromItinerary, sameRefs, sortLegs } from './engine/legs';
import { OutcomePrompt, pendingOutcomePrompts } from './engine/today';
import { backupFilename, exportBackup, mergeBackup, parseBackup } from './export';
import { newId } from './ids';
import { addDays, diffDays } from '../utils/time';
import {
  Alternate, FlightLeg, FlightLog, FlightRef, Place, Stop, GroundLeg, GroundMode, GroundTimes, LegEnd, LegStatus, LoadNote, NewTrip,
  FLIGHTLOG_KEY, Outcome, TRIPS_SCHEMA, FLIGHTLOG_SCHEMA, schemaFor, calendarKey, OutcomeKind, SharedTripPreview, TRIPS_KEY, Trip, TripLeg, TripsFile, defaultTripName, instanceKey,
  isFinalStatus, OnePass,
} from './model';
import { MAX_STOPS, withStop, withoutStop } from './stops';
import { decodeTripShare, encodeTripShare, shareUrl } from './share-codec';
import { TRIPS_STORAGE, clearCorrupt, loadCorrupt, loadFlightLog, loadTrips, storedTripsSchema, saveFlightLog, saveTrips, sanitizeLeg } from './storage';

/** What swapLeg needs from a ground estimate (places/ground GroundEstimate fits). */
export interface GroundEstimateLike {
  mode: GroundMode | 'unknown';
  totalMin: number | null;
  provenance: 'scheduled' | 'estimated' | 'unknown';
}

/** How long a download's object URL lives (iOS Safari reads it late). */
const DOWNLOAD_REVOKE_MS = 10_000;

/** Messages are kept as keys, so a notice that stays on screen follows a language switch. */
export const UNSAVED_NOTICE: MsgKey = 'trips.service.unsaved';

export const BAD_DATA_NOTICE: MsgKey = 'trips.service.badData';

/** Leg status an outcome implies for the traveller's own leg. */
export const OUTCOME_STATUS: Record<OutcomeKind, LegStatus> = {
  allBoarded: 'boarded', someBoarded: 'boarded', noneBoarded: 'notBoarded', didntTry: 'didntTry',
};

@Injectable({ providedIn: 'root' })
export class TripsService {
  private readonly storage = inject(TRIPS_STORAGE);
  private readonly now = inject(NOW);
  private readonly injector = inject(Injector);
  private readonly doc = inject(DOCUMENT);
  private readonly prefs = inject(PrefsService);
  private readonly profile = inject(ProfileService);

  private readonly file = signal<TripsFile>({ schema: 1, trips: [] });
  private readonly log = signal<FlightLog>({ schema: FLIGHTLOG_SCHEMA, notes: [], outcomes: [], dismissed: [] });
  private readonly readOnlyState = signal(false);
  /** Epoch ms of the last check (refreshes the time-based lists). */
  private readonly tick = signal(0);
  private badDataNoticeFor: string | null = null;
  private persistAsked = false;
  private readonly tripsUnsaved = signal(false);
  private readonly logUnsaved = signal(false);
  private readonly corruptState = signal(loadCorrupt(null));

  /** All trips, newest outbound first. */
  readonly trips: Signal<Trip[]> = computed(() =>
    [...this.file().trips].sort((a, b) => b.outboundDate.localeCompare(a.outboundDate) || b.createdAt.localeCompare(a.createdAt)));
  /** Not archived and the home-by deadline is less than a day ago; soonest outbound first. */
  readonly activeTrips: Signal<Trip[]> = computed(() => {
    const now = this.tick();
    return this.trips().filter(t => isActive(t, now)).reverse();
  });
  readonly pastTrips: Signal<Trip[]> = computed(() => {
    const now = this.tick();
    return this.trips().filter(t => !isActive(t, now));
  });
  readonly readOnly: Signal<boolean> = this.readOnlyState.asReadonly();
  readonly notes: Signal<LoadNote[]> = computed(() => this.log().notes);
  readonly outcomes: Signal<Outcome[]> = computed(() => this.log().outcomes);
  readonly dismissed: Signal<string[]> = computed(() => this.log().dismissed);
  readonly pendingOutcomes: Signal<OutcomePrompt[]> = computed(() =>
    pendingOutcomePrompts(this.file().trips, this.log(), this.tick()));
  /** Set while the latest schedules look incomplete (see looksLikeBadData). */
  readonly scheduleNotice = signal<MsgKey | null>(null);
  /** True while the latest change could not be written to this phone (storage full or blocked); the next change retries. */
  readonly unsaved: Signal<boolean> = computed(() => this.tripsUnsaved() || this.logUnsaved());
  /** The quiet "export a backup" reminder, or null (see backupNudge). */
  readonly backupReminder: Signal<string | null> = computed(() =>
    backupNudge(this.file().trips, this.log(), this.prefs.prefs().lastBackupAt, Math.max(this.tick(), this.now())));
  /** Which damaged copies a failed load kept (ac.trips.corrupt, ac.flightlog.corrupt), or null. */
  readonly damaged: Signal<'trips' | 'flight log' | 'trips and flight log' | null> = computed(() => { // i18n-ignore
    const c = this.corruptState();
    if (c.trips !== null && c.log !== null) return 'trips and flight log'; // i18n-ignore
    return c.trips !== null ? 'trips' : c.log !== null ? 'flight log' : null; // i18n-ignore
  });

  constructor() {
    const t = loadTrips(this.storage);
    const l = loadFlightLog(this.storage);
    this.file.set(t.file);
    this.log.set(l.file);
    this.readOnlyState.set(t.readOnly || l.readOnly);
    this.corruptState.set(loadCorrupt(this.storage));
    this.tick.set(this.now());
    this.checkChanges();
    // Another tab or window of the app saved: reload, so this tab never writes back a stale copy.
    this.doc.defaultView?.addEventListener('storage', e => this.onStorage(e));
  }

  /** Reloads the trips or the flight log after another tab wrote them. */
  onStorage(e: Pick<StorageEvent, 'key' | 'storageArea'>): void {
    if (!this.storage || (e.storageArea && e.storageArea !== this.storage)) return;
    if (e.key === null || e.key === TRIPS_KEY) {
      const t = loadTrips(this.storage);
      this.file.set(t.file);
      if (t.readOnly) this.readOnlyState.set(true);
    }
    if (e.key === null || e.key === FLIGHTLOG_KEY) {
      const l = loadFlightLog(this.storage);
      this.log.set(l.file);
      if (l.readOnly) this.readOnlyState.set(true);
    }
    this.corruptState.set(loadCorrupt(this.storage));
  }

  // ── Reads ─────────────────────────────────────────────────────────────────

  trip(id: string): Trip | null {
    return this.file().trips.find(t => t.id === id) ?? null;
  }

  /** Load notes for a flight (or every flight of that origin/date when null), newest first. */
  notesFor(flightNumber: string | null, origin: string, dateKey: string): LoadNote[] {
    return this.log().notes
      .filter(n => n.origin === origin && n.dateKey === dateKey && (flightNumber === null || n.flightNumber === flightNumber))
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  // ── Trips ─────────────────────────────────────────────────────────────────

  create(input: NewTrip): Trip {
    const at = this.iso();
    const trip: Trip = {
      v: 1,
      id: newId(),
      name: input.name?.trim() || defaultTripName(input.goal),
      createdAt: at,
      updatedAt: at,
      goal: input.goal,
      party: {
        count: Math.min(9, Math.max(1, Math.round(input.party?.count ?? 1))),
        stayTogether: input.party?.stayTogether ?? true,
        splitNote: input.party?.splitNote ?? '',
      },
      fromHub: input.fromHub,
      homeAirport: input.homeAirport ?? input.fromHub,
      outboundDate: input.outboundDate,
      homeBy: { ...input.homeBy },
      legs: sortLegs(input.legs ?? []),
      prep: {},
      customPrep: this.profile.profile().usualItems.map(text => ({ id: newId(), text, usual: true as const })),
      changes: [],
      scheduleGeneratedAt: getSchedulesMeta()?.generatedAt ?? null,
      offlineSavedAt: null,
      calendarExportedAt: null,
      sharedFrom: null,
      archived: false,
    };
    this.setTrips([...this.file().trips, trip]);
    return trip;
  }

  /** Replaces a trip with fn(trip), stamps updatedAt and persists. */
  update(id: string, fn: (t: Trip) => Trip): void {
    const cur = this.trip(id);
    if (!cur) return;
    const next = { ...fn(cur), id: cur.id, updatedAt: this.iso() };
    this.setTrips(this.file().trips.map(t => (t.id === id ? next : t)));
  }

  /** Deletes a trip, with Undo. */
  remove(id: string): void {
    const trips = this.file().trips;
    const idx = trips.findIndex(t => t.id === id);
    if (idx < 0) return;
    const removed = trips[idx];
    this.setTrips(trips.filter(t => t.id !== id));
    this.flash(t('trips.service.tripDeleted'), {
      label: t('trips.undo'),
      run: () => {
        if (this.trip(id)) return;
        const list = [...this.file().trips];
        list.splice(Math.min(idx, list.length), 0, removed);
        this.setTrips(list);
      },
    });
  }

  // ── Editing ───────────────────────────────────────────────────────────────

  rename(id: string, name: string): void {
    const clean = name.trim().slice(0, 120);
    if (!clean) return;
    this.update(id, t => (t.name === clean ? t : { ...t, name: clean }));
  }

  /**
   * Moves the outbound date. With `it` (the outbound flight found for the new
   * day) the current outbound leg is swapped to it (old one Dropped, backups
   * kept, ground legs from the gateway re-dated; the swap's Undo puts the old
   * date back too); with null the legs stay as they are. The home-by date is
   * pushed out only when it would fall before the new outbound date.
   */
  setOutboundDate(id: string, dateKey: string, it: Itinerary | null): void {
    const before = this.trip(id);
    if (!before || before.outboundDate === dateKey) return;
    const leg = before.legs.find((l): l is FlightLeg => l.kind === 'flight' && l.role === 'outbound' && !isFinalStatus(l.status));
    const firstStop = before.stops?.[0];
    if (firstStop && dateKey >= firstStop.arriveDate) {
      this.flash(t('trips.service.nextStopFirst', { place: firstStop.place.name, date: firstStop.arriveDate }));
      return;
    }
    const stay = diffDays(before.outboundDate, before.homeBy.dateKey);
    const move = (t: Trip): Trip => ({
      ...t, outboundDate: dateKey,
      homeBy: t.homeBy.dateKey < dateKey ? { ...t.homeBy, dateKey: addDays(dateKey, Math.max(0, stay)) } : t.homeBy,
    });
    if (it && leg) {
      this.swapLeg(id, leg.id, it, null, { onUndo: () => this.update(id, t => ({ ...t, outboundDate: before.outboundDate, homeBy: before.homeBy })) });
      this.update(id, move);
      return;
    }
    this.update(id, move);
    this.flash(t(leg ? 'trips.service.dateChangedNoFlight' : 'trips.service.dateChanged'));
  }

  /** Removes a leg (and the schedule changes waiting on it), with Undo. */
  removeLeg(id: string, legId: string): void {
    const trip = this.trip(id);
    const leg = trip?.legs.find(l => l.id === legId);
    if (!trip || !leg) return;
    const dropped = trip.changes.filter(c => c.legId === legId);
    this.update(id, t => ({ ...t, legs: t.legs.filter(l => l.id !== legId), changes: t.changes.filter(c => c.legId !== legId) }));
    this.flash(t('trips.service.legRemoved'), {
      label: t('trips.undo'),
      run: () => this.update(id, t => t.legs.some(l => l.id === legId) ? t
        : { ...t, legs: sortLegs([...t.legs, leg]), changes: [...t.changes, ...dropped] }),
    });
  }

  /** Adds a stop after the goal (kept in arrival order). Returns its id ('' when the trip is unknown). */
  addStop(id: string, place: Place, arriveDate: string): string {
    const trip = this.trip(id);
    if (!trip) return '';
    if ((trip.stops?.length ?? 0) >= MAX_STOPS) {
      this.flash(t('trips.service.maxStops', { n: MAX_STOPS }));
      return '';
    }
    const stop: Stop = { id: newId(), place, arriveDate };
    this.update(id, t => withStop(t, stop));
    return stop.id;
  }

  /** Removes a later stop with Undo. Its legs stay: remove them on their own. */
  removeStop(id: string, stopId: string): void {
    const stop = this.trip(id)?.stops?.find(s => s.id === stopId);
    if (!stop) return;
    this.update(id, t => withoutStop(t, stopId));
    this.flash(t('trips.service.stopRemoved', { place: stop.place.name }), {
      label: t('trips.undo'),
      run: () => this.update(id, t => t.stops?.some(s => s.id === stopId) ? t : withStop(t, stop)),
    });
  }

  // ── Legs ──────────────────────────────────────────────────────────────────

  /** Adds an itinerary as a flight leg (chronological). Returns the leg id ('' when the trip is unknown). */
  addFlightLeg(id: string, it: Itinerary, role: FlightLeg['role'], status: LegStatus = 'planned'): string {
    if (!this.trip(id) || !it.legs.length) return '';
    const leg: FlightLeg = {
      kind: 'flight', id: newId(), role, status, statusAt: status === 'planned' ? null : this.iso(), note: '',
      refs: refsFromItinerary(it), provenance: it.estimated ? 'unknown' : 'scheduled', alternates: [],
    };
    this.update(id, t => ({ ...t, legs: sortLegs([...t.legs, leg]) }));
    return leg.id;
  }

  /**
   * A flight leg from saved flights (Air Transat: its flights are not in the Air Canada schedules, so they are
   * stored as the snapshot the traveller saw and are never looked up or "changed" against those schedules).
   */
  addFlightRefs(id: string, refs: FlightRef[], role: FlightLeg['role'], status: LegStatus = 'planned'): string {
    if (!this.trip(id) || !refs.length) return '';
    const leg: FlightLeg = {
      kind: 'flight', id: newId(), role, status, statusAt: status === 'planned' ? null : this.iso(), note: '',
      refs: refs.map(r => ({ ...r })), provenance: 'scheduled', alternates: [],
    };
    this.update(id, t => ({ ...t, legs: sortLegs([...t.legs, leg]) }));
    return leg.id;
  }

  addGroundLeg(id: string, g: Omit<GroundLeg, 'id' | 'status' | 'statusAt' | 'note'> & { note?: string }): string {
    if (!this.trip(id)) return '';
    const leg: GroundLeg = { ...g, kind: 'ground', id: newId(), status: 'planned', statusAt: null, note: g.note ?? '' };
    this.update(id, t => ({ ...t, legs: sortLegs([...t.legs, leg]) }));
    return leg.id;
  }

  /** Merges a patch into a leg (its id and kind stay). Invalid results are ignored. */
  updateLeg(id: string, legId: string, patch: Partial<FlightLeg> | Partial<GroundLeg>): void {
    this.mapLeg(id, legId, leg => {
      const next = sanitizeLeg({ ...leg, ...patch, id: leg.id, kind: leg.kind });
      return next ?? leg;
    });
  }

  setLegStatus(id: string, legId: string, status: LegStatus): void {
    this.mapLeg(id, legId, leg => (leg.status === status ? leg : { ...leg, status, statusAt: this.iso() }));
  }

  /** The user found the real train/bus: the leg becomes "Saved by you". */
  saveGroundTimes(id: string, legId: string, times: GroundTimes, mode: GroundMode, note: string): void {
    this.mapLeg(id, legId, leg => leg.kind !== 'ground' ? leg : {
      ...leg, mode, note, userTimes: { ...times }, dateKey: times.depDateKey, provenance: 'saved',
    });
  }

  addAlternate(id: string, legId: string, it: Itinerary): void {
    const refs = refsFromItinerary(it);
    if (!refs.length) return;
    this.mapLeg(id, legId, leg => {
      if (leg.kind !== 'flight' || sameRefs(leg.refs, refs) || leg.alternates.some(a => sameRefs(a.refs, refs))) return leg;
      const alt: Alternate = { id: newId(), refs, addedAt: this.iso() };
      return { ...leg, alternates: [...leg.alternates, alt] };
    });
  }

  removeAlternate(id: string, legId: string, altId: string): void {
    this.mapLeg(id, legId, leg => leg.kind !== 'flight' ? leg : { ...leg, alternates: leg.alternates.filter(a => a.id !== altId) });
  }

  /**
   * Recovery: the old leg becomes Not boarded (or Dropped when it was still
   * open), `it` is inserted as a new Planned leg with the remaining backups,
   * and the ground leg that left the old gateway is re-estimated from the
   * new one. Flashes "Swapped to AC812 · Listing is still your step" with Undo
   * (`onUndo` runs after the trip is put back). Resolves to the new leg's id,
   * or null when nothing was swapped.
   */
  swapLeg(id: string, legId: string, it: Itinerary, ground: GroundEstimateLike | null, opts: { onUndo?: () => void } = {}): string | null {
    const before = this.trip(id);
    const old = before?.legs.find(l => l.id === legId);
    if (!before || !old || old.kind !== 'flight' || !it.legs.length) return null;
    const refs = refsFromItinerary(it);
    const at = this.iso();
    const oldGateway = old.refs[old.refs.length - 1].dest;
    const newGateway = it.dest;
    const fresh: FlightLeg = {
      kind: 'flight', id: newId(), role: old.role, status: 'planned', statusAt: null, note: '',
      refs, provenance: it.estimated ? 'unknown' : 'scheduled',
      alternates: old.alternates.filter(a => !sameRefs(a.refs, refs)),
    };
    const arrDate = it.arrDateKey;

    this.update(id, t => {
      const legs = t.legs.map((l): TripLeg => {
        if (l.id === legId && l.kind === 'flight') {
          return isFinalStatus(l.status)
            ? { ...l, alternates: [] }
            : { ...l, status: 'abandoned', statusAt: at, alternates: [] };
        }
        if (l.kind === 'ground' && !isFinalStatus(l.status) && l.from.code === oldGateway) {
          return regroundLeg(l, newGateway, arrDate, oldGateway === newGateway, ground);
        }
        return l;
      });
      return { ...t, legs: sortLegs([...legs, fresh]), changes: t.changes.filter(c => c.legId !== legId || c.state !== 'open') };
    });

    const label = it.legs.map(l => l.flightNumber ?? t('trips.service.estimatedLeg')).join(' + ');
    this.flash(t('trips.service.swapped', { label }), {
      label: t('trips.undo'),
      run: () => {
        this.setTrips(this.file().trips.map(t => (t.id === id ? before : t)));
        opts.onUndo?.();
      },
    });
    return fresh.id;
  }

  // ── Prep ──────────────────────────────────────────────────────────────────

  setPrep(id: string, itemId: string, done: boolean): void {
    this.update(id, t => ({ ...t, prep: { ...t.prep, [itemId]: { done, at: this.iso() } } }));
  }

  addCustomPrep(id: string, text: string): void {
    const clean = text.trim().slice(0, 300);
    if (!clean) return;
    this.update(id, t => ({ ...t, customPrep: [...t.customPrep, { id: newId(), text: clean }] }));
  }

  removeCustomPrep(id: string, itemId: string): void {
    this.update(id, t => {
      const { [`custom:${itemId}`]: _drop, ...prep } = t.prep;
      return { ...t, customPrep: t.customPrep.filter(c => c.id !== itemId), prep };
    });
  }

  // ── Schedule changes ──────────────────────────────────────────────────────

  /** Applies a retime to the leg (the user accepted it). */
  acceptChange(id: string, changeId: string): void {
    this.update(id, t => {
      const c = t.changes.find(x => x.id === changeId);
      if (!c || c.state !== 'open') return t;
      const legs = t.legs.map(l => {
        if (l.id !== c.legId || l.kind !== 'flight' || !c.next || !l.refs[c.refIndex]) return l;
        const refs = l.refs.map((r, i) => (i === c.refIndex ? { ...c.next!, flightNumber: r.flightNumber } : r));
        return { ...l, refs, provenance: 'scheduled' as const };
      });
      return { ...t, legs: sortLegs(legs), changes: t.changes.map(x => (x.id === changeId ? { ...x, state: 'accepted' as const } : x)) };
    });
  }

  /** Keeps the plan as it was; a leg not found becomes "Unknown". */
  keepChange(id: string, changeId: string): void {
    this.update(id, t => {
      const c = t.changes.find(x => x.id === changeId);
      if (!c || c.state !== 'open') return t;
      const legs = c.kind === 'retimed' ? t.legs : t.legs.map(l =>
        l.id === c.legId && l.kind === 'flight' ? { ...l, provenance: 'unknown' as const } : l);
      return { ...t, legs, changes: t.changes.map(x => (x.id === changeId ? { ...x, state: 'kept' as const } : x)) };
    });
  }

  /**
   * Compares every active trip with the current schedules. New findings are
   * stored as open changes (never applied); open ones that no longer hold are
   * dropped; aircraft are refreshed silently. When the data looks broken
   * (looksLikeBadData) nothing is stored and scheduleNotice says so.
   */
  checkChanges(): void {
    const now = this.now();
    this.tick.set(now);
    if (this.readOnlyState()) return;
    const nowIso = new Date(now).toISOString();
    const generatedAt = getSchedulesMeta()?.generatedAt ?? null;
    const active = this.file().trips.filter(t => isActive(t, now));
    if (!active.length) return;

    const found = active.flatMap(t => detectChanges(t, nowIso));
    if (looksLikeBadData(active, found)) {
      this.scheduleNotice.set(BAD_DATA_NOTICE);
      if (this.badDataNoticeFor !== generatedAt) {
        this.badDataNoticeFor = generatedAt;
        this.flash(t(BAD_DATA_NOTICE));
      }
      return;
    }
    this.scheduleNotice.set(null);

    let changed = false;
    const next = this.file().trips.map(trip => {
      if (!isActive(trip, now)) return trip;
      let t = refreshAircraft(trip);
      const { findings } = scanTrip(t);
      const current = new Set(findings.map(changeKey));
      const live = new Set(findings.map(f => `${f.legId}|${f.refIndex}`));
      // Open changes that no longer hold (data restored, or superseded by a newer finding) are dropped.
      const fresh = detectChanges(t, nowIso);
      const freshSlots = new Set(fresh.map(f => `${f.legId}|${f.refIndex}`));
      const kept = t.changes.filter(c => c.state !== 'open'
        || (current.has(changeKey(c)) && !freshSlots.has(`${c.legId}|${c.refIndex}`)));
      const changes = [...kept, ...fresh];
      const legs = t.legs.map(l => {
        if (l.kind !== 'flight' || isFinalStatus(l.status)) return l;
        const outside = findings.some(f => f.legId === l.id && f.kind === 'outsideCoverage');
        const keptNotFound = changes.some(c => c.legId === l.id && c.kind === 'notFound' && c.state === 'kept' && current.has(changeKey(c)));
        const anyLive = l.refs.some((_, i) => live.has(`${l.id}|${i}`));
        const estimated = l.refs.some(r => r.flightNumber === ESTIMATED_FLIGHT);
        const provenance = outside || keptNotFound ? 'unknown' as const : !anyLive && !estimated ? 'scheduled' as const : l.provenance;
        return provenance === l.provenance ? l : { ...l, provenance };
      });
      const sameChanges = changes.length === t.changes.length && changes.every((c, i) => c === t.changes[i]);
      const sameLegs = legs.every((l, i) => l === t.legs[i]);
      if (t === trip && sameChanges && sameLegs && trip.scheduleGeneratedAt === generatedAt) return trip;
      changed = true;
      t = { ...t, legs, changes, scheduleGeneratedAt: generatedAt };
      return t;
    });
    if (changed) this.setTrips(next);
  }

  // ── Flight log ────────────────────────────────────────────────────────────

  addLoadNote(n: Omit<LoadNote, 'id' | 'at'>): void {
    const note: LoadNote = { ...n, id: newId(), at: this.iso() };
    this.setLog({ ...this.log(), notes: [...this.log().notes, note] });
  }

  removeLoadNote(noteId: string): void {
    this.setLog({ ...this.log(), notes: this.log().notes.filter(n => n.id !== noteId) });
  }

  /**
   * Records how a flight went (replacing an earlier record for the same
   * flight and trip) and sets the matching trip leg's status. For a one-stop
   * leg, a boarding on the first segment leaves the leg open for the second.
   */
  recordOutcome(o: Omit<Outcome, 'id' | 'recordedAt'>): void {
    const key = instanceKey(o);
    const outcome: Outcome = { ...o, id: newId(), recordedAt: this.iso() };
    const outcomes = this.log().outcomes.filter(x => !(instanceKey(x) === key && x.tripId === o.tripId));
    this.setLog({ ...this.log(), outcomes: [...outcomes, outcome] });

    const status = OUTCOME_STATUS[o.kind];
    for (const trip of this.file().trips) {
      if (o.tripId && trip.id !== o.tripId) continue;
      const leg = trip.legs.find(l => l.kind === 'flight' && !isFinalStatus(l.status) && l.refs.some(r => instanceKey(r) === key));
      if (!leg || leg.kind !== 'flight') continue;
      const isLast = instanceKey(leg.refs[leg.refs.length - 1]) === key;
      if (isLast || status !== 'boarded') this.setLegStatus(trip.id, leg.id, status);
    }
  }

  removeOutcome(outcomeId: string): void {
    this.setLog({ ...this.log(), outcomes: this.log().outcomes.filter(o => o.id !== outcomeId) });
  }

  dismissOutcome(key: string): void {
    if (this.log().dismissed.includes(key)) return;
    this.setLog({ ...this.log(), dismissed: [...this.log().dismissed, key].slice(-500) });
  }

  // ── Backup ────────────────────────────────────────────────────────────────

  exportBackup(): string {
    return exportBackup(this.file(), this.log(), this.now());
  }

  /** 'routes-trips-2026-10-01.json'. */
  backupFilename(): string {
    return backupFilename(this.now());
  }

  /** Downloads the trips backup as a file and records the time. False when the browser can't make the file. */
  downloadBackup(): { filename: string } | null {
    const filename = this.backupFilename();
    if (!this.download(filename, this.exportBackup())) return null;
    this.markBackedUp();
    return { filename };
  }

  /** Downloads the damaged copies as one JSON file (the raw text of each, as strings). False when the browser can't make a file. */
  downloadDamaged(): boolean {
    const c = this.corruptState();
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const text = JSON.stringify({ kind: 'routes-damaged', savedAt: this.iso(), trips: c.trips, flightlog: c.log }, null, 1);
    return this.download(`routes-damaged-${day}.json`, text);
  }

  /** Deletes the damaged copies. */
  deleteDamaged(): void {
    clearCorrupt(this.storage);
    this.corruptState.set(loadCorrupt(this.storage));
  }

  /** Records that trips were just exported (also called after "Export backup with files"). */
  markBackedUp(): void {
    this.prefs.update({ lastBackupAt: this.iso() });
  }

  private download(filename: string, text: string): boolean {
    const win = this.doc.defaultView;
    try {
      const url = win?.URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      if (!url) return false;
      const a = this.doc.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      this.doc.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => win?.URL.revokeObjectURL(url), DOWNLOAD_REVOKE_MS);
      return true;
    } catch {
      return false;
    }
  }

  importBackup(text: string): { added: number; updated: number } | { error: string } {
    if (this.readOnlyState()) return { error: t('trips.service.newerVersion') };
    const parsed = parseBackup(text);
    if ('error' in parsed) return parsed;
    const merged = mergeBackup({ trips: this.file().trips, log: this.log() }, parsed);
    this.setTrips(merged.trips);
    this.setLog(merged.log);
    return { added: merged.added, updated: merged.updated };
  }

  // ── Sharing and offline ───────────────────────────────────────────────────

  /** The trip's load notes: every flight in its legs and backups. */
  tripNotes(trip: Trip): LoadNote[] {
    const keys = new Set<string>();
    for (const l of trip.legs) {
      if (l.kind !== 'flight') continue;
      for (const r of l.refs) keys.add(instanceKey(r));
      for (const a of l.alternates) for (const r of a.refs) keys.add(instanceKey(r));
    }
    return this.log().notes.filter(n => keys.has(instanceKey(n)));
  }

  /** `${origin}/trips/import#t=<payload>`; '' for an unknown trip. */
  async shareLink(id: string): Promise<string> {
    const trip = this.trip(id);
    if (!trip) return '';
    const payload = await encodeTripShare(trip, this.tripNotes(trip), this.now());
    const origin = this.doc.location?.origin && this.doc.location.origin !== 'null' ? this.doc.location.origin : '';
    return shareUrl(origin, payload);
  }

  decodeShared(payload: string): Promise<SharedTripPreview | null> {
    return decodeTripShare(payload);
  }

  /** Saves a shared trip as a new copy (new id, sharedFrom set) with its notes. */
  saveShared(preview: SharedTripPreview): Trip {
    const at = this.iso();
    const trip: Trip = {
      ...preview.trip,
      id: newId(),
      createdAt: at,
      updatedAt: at,
      prep: {},
      changes: [],
      offlineSavedAt: null,
      calendarExportedAt: null,
      calendarRefs: undefined,
      archived: false,
      sharedFrom: { at: preview.sharedAt },
    };
    this.setTrips([...this.file().trips, trip]);
    const ids = new Set(this.log().notes.map(n => n.id));
    const notes = preview.notes.filter(n => !ids.has(n.id));
    if (notes.length) this.setLog({ ...this.log(), notes: [...this.log().notes, ...notes] });
    this.checkChanges();
    return this.trip(trip.id) ?? trip;
  }

  markOfflineSaved(id: string): void {
    this.update(id, t => ({ ...t, offlineSavedAt: this.iso() }));
  }

  /** Records the export and exactly which flights (with their times) the calendar file holds. */
  markCalendarExported(id: string): void {
    this.update(id, t => ({ ...t, calendarExportedAt: this.iso(), calendarRefs: calendarRefsOf(t) }));
  }

  /** Switches one-pass mode on (with its origin, start date and limits) or off (null). */
  setOnePass(id: string, onePass: OnePass | null): void {
    this.update(id, t => {
      const { onePass: _drop, ...rest } = t;
      return onePass ? { ...rest, onePass: { ...onePass } } : rest;
    });
  }

  archive(id: string, archived = true): void {
    this.update(id, t => ({ ...t, archived }));
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private iso(): string {
    return new Date(this.now()).toISOString();
  }

  private mapLeg(id: string, legId: string, fn: (leg: TripLeg) => TripLeg): void {
    const trip = this.trip(id);
    const leg = trip?.legs.find(l => l.id === legId);
    if (!trip || !leg) return;
    const next = fn(leg);
    if (next === leg) return;
    this.update(id, t => ({ ...t, legs: sortLegs(t.legs.map(l => (l.id === legId ? next : l))) }));
  }

  private setTrips(trips: Trip[]): void {
    const file: TripsFile = { schema: schemaFor(trips), trips };
    this.file.set(file);
    if (this.readOnlyState()) return;
    if (!this.persistAsked) {
      this.persistAsked = true;
      void requestPersist();
    }
    this.persist('trips');
  }

  private setLog(log: FlightLog): void {
    this.log.set(log);
    if (!this.readOnlyState()) this.persist('log');
  }

  /** Writes what changed (plus whichever file failed last time); a failure raises `unsaved` (once, with a toast) and the next change tries again. */
  private persist(changed: 'trips' | 'log'): void {
    const was = this.unsaved();
    // Another tab or a newer app may have written a newer schema since we loaded: never overwrite it.
    if ((storedTripsSchema(this.storage) ?? 0) > TRIPS_SCHEMA) {
      this.readOnlyState.set(true);
    } else if (changed === 'trips' || this.tripsUnsaved()) this.tripsUnsaved.set(!saveTrips(this.storage, this.file()));
    if (changed === 'log' || this.logUnsaved()) this.logUnsaved.set(!saveFlightLog(this.storage, this.log()));
    if (this.unsaved() && !was) {
      this.flash(t(UNSAVED_NOTICE), { label: t('trips.export'), run: () => void this.downloadBackup() });
    }
  }

  private flash(message: string, action?: { label: string; run: () => void }): void {
    try {
      this.injector.get(AppStateService).flash(message, action);
    } catch {
      // No shell (unit tests without a router): the change itself still happened.
    }
  }
}

/** calendarKey() of every flight buildTripIcs writes (legs not dropped or missed). */
export function calendarRefsOf(t: Trip): string[] {
  const skip = new Set<LegStatus>(['notBoarded', 'abandoned', 'didntTry']);
  return t.legs.flatMap(l => (l.kind === 'flight' && !skip.has(l.status) ? l.refs.map(calendarKey) : []));
}

/** Not archived and the deadline is less than a day ago. */
export function isActive(t: Trip, nowMs: number): boolean {
  return !t.archived && deadlineUtc(t.homeBy, t.homeAirport) > nowMs - 86_400_000;
}

/** A ground leg after its flight leg changed gateway (see swapLeg). */
function regroundLeg(
  leg: GroundLeg, gateway: string, arrDate: string, sameGateway: boolean, ground: GroundEstimateLike | null,
): GroundLeg {
  if (sameGateway) {
    return leg.provenance === 'saved' ? leg : { ...leg, dateKey: arrDate };
  }
  const d = findDestination(gateway);
  const h = findHub(gateway);
  const from: LegEnd = {
    name: d?.city ?? h?.name ?? gateway, code: gateway,
    lat: d?.lat ?? h?.lat ?? leg.from.lat, lng: d?.lng ?? h?.lng ?? leg.from.lng,
    tz: d?.tz ?? h?.tz ?? null,
  };
  const known = ground && ground.mode !== 'unknown' && ground.totalMin !== null && ground.provenance !== 'unknown';
  return {
    ...leg,
    from,
    dateKey: arrDate,
    mode: known ? (ground!.mode as GroundMode) : 'other',
    estMinutes: known ? ground!.totalMin : null,
    provenance: known ? 'estimated' : 'unknown',
    userTimes: null,
  };
}
