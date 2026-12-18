import { beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NOW } from '../state/app-state.service';
import { PROFILE_STORAGE } from '../recs/profile.service';
import { PREFS_STORAGE } from '../state/prefs.service';
import { MemoryStorage } from '../state/testing';
import { toUtcMs } from '../utils/time';
import { scanTrip } from './engine/changes';
import type { FlightLeg, FlightRef } from './model';
import { startTransatTrip } from './transat-trip';
import { TRIPS_STORAGE } from './storage';
import { TripsService } from './trips.service';

const OUT: FlightRef = { flightNumber: 'TS456', origin: 'YUL', dest: 'LPA', dateKey: '2027-01-09', depLocal: '19:45', arrLocal: '07:35', arrDateKey: '2027-01-10', aircraft: null };
const BACK: FlightRef = { flightNumber: 'TS457', origin: 'LPA', dest: 'YUL', dateKey: '2027-01-16', depLocal: '09:05', arrLocal: '12:15', arrDateKey: '2027-01-16', aircraft: null };

function make(): TripsService {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: NOW, useValue: () => toUtcMs('2026-12-20', '10:00', 'America/Toronto') },
      { provide: TRIPS_STORAGE, useValue: new MemoryStorage() },
      { provide: PREFS_STORAGE, useValue: new MemoryStorage() },
      { provide: PROFILE_STORAGE, useValue: new MemoryStorage() },
    ],
  });
  return TestBed.inject(TripsService);
}

describe('Air Transat trips', () => {
  let trips: TripsService;
  beforeEach(() => (trips = make()));

  it('saves the Air Transat flights as seen, with no Air Canada number or link anywhere', () => {
    const trip = startTransatTrip(trips, { fallbackHub: 'YUL', out: [OUT], back: [BACK] });
    expect(trip.goal.name).not.toBe('');
    expect(trip.outboundDate).toBe('2027-01-09');
    expect(trip.homeBy).toEqual({ dateKey: '2027-01-16', hhmm: '22:00' });
    const legs = trip.legs.filter((l): l is FlightLeg => l.kind === 'flight');
    expect(legs.map(l => l.role)).toEqual(['outbound', 'return']);
    expect(legs.flatMap(l => l.refs.map(r => r.flightNumber))).toEqual(['TS456', 'TS457']);
    expect(JSON.stringify(trip)).not.toMatch(/aircanada|AC\d/i);
  });

  it('a one-way start is home by the default stay after landing', () => {
    const trip = startTransatTrip(trips, { fallbackHub: 'YUL', out: [OUT] });
    expect(trip.homeBy).toEqual({ dateKey: '2027-01-14', hhmm: '22:00' });
    expect(trip.legs.filter(l => l.kind === 'flight')).toHaveLength(1);
  });

  it('the home-by after a small-hours return landing is 08:00', () => {
    const trip = startTransatTrip(trips, { fallbackHub: 'YUL', out: [OUT], back: [{ ...BACK, arrLocal: '02:10', arrDateKey: '2027-01-17' }] });
    expect(trip.homeBy).toEqual({ dateKey: '2027-01-17', hhmm: '08:00' });
  });

  it('change detection never looks an Air Transat flight up in Air Canada schedules', () => {
    const trip = startTransatTrip(trips, { fallbackHub: 'YUL', out: [OUT], back: [BACK] });
    expect(scanTrip(trip)).toEqual({ checked: 0, findings: [] });
  });

  it('an origin that is not one of the hubs falls back to the chosen hub', () => {
    const trip = startTransatTrip(trips, { fallbackHub: 'YUL', out: [{ ...OUT, origin: 'YFC', dest: 'LPA' }] });
    expect(trip.homeAirport).toBe('YFC');
    expect(trip.fromHub).toBe('YUL');
  });
});
