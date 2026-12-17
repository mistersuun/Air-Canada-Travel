import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n/locale';
import { MemoryStorage } from '../state/testing';
import { type BoardedFlight } from './logbook';
import {
  ALL_COUNTRIES, DEFAULT_PLACES_PREFS, countryLabel, flownCountries, isCounted, loadPlacesPrefs, placesView, savePlacesPrefs, toggleCountry,
} from './places';

function flight(origin: string, dest: string, dateKey: string, km: number | null = 1000): BoardedFlight {
  return { key: `${origin}${dest}${dateKey}`, flightNumber: 'AC1', origin, dest, dateKey, depLocal: null, arrLocal: null, arrDateKey: null, aircraft: null, km };
}

const FLIGHTS = [flight('YUL', 'LIS', '2025-05-01', 5000), flight('LIS', 'YUL', '2025-05-09', 5000), flight('YUL', 'CUN', '2026-02-01', 3000)];

describe('placesView', () => {
  afterEach(() => setLocale('en'));

  it('counts countries, airports, flights and km over all years; years newest first', () => {
    const v = placesView(FLIGHTS, null, { ...DEFAULT_PLACES_PREFS, hideHome: false }, 'YUL');
    expect(v.years).toEqual(['2026', '2025']);
    expect(v.flights).toBe(3);
    expect(v.km).toBe(13000);
    expect(v.airports.map(a => a.code)).toEqual(['CUN', 'LIS', 'YUL']);
    expect(v.countries.map(c => c.iso2).sort()).toEqual(['CA', 'MX', 'PT']);
  });

  it('filters by year', () => {
    const v = placesView(FLIGHTS, '2026', DEFAULT_PLACES_PREFS, 'YUL');
    expect(v.flights).toBe(1);
    expect(v.km).toBe(3000);
    expect(v.countries.map(c => c.iso2).sort()).toEqual(['CA', 'MX']);
  });

  it('hides the home airport from the airport list by default, and shows it when asked', () => {
    expect(placesView(FLIGHTS, null, DEFAULT_PLACES_PREFS, 'YUL').airports.map(a => a.code)).toEqual(['CUN', 'LIS']);
    expect(placesView(FLIGHTS, null, { ...DEFAULT_PLACES_PREFS, hideHome: false }, 'YUL').airports.map(a => a.code)).toContain('YUL');
    expect(DEFAULT_PLACES_PREFS.hideHome).toBe(true);
    // Several homes (the hub and a trip's own home airport) are all left off.
    expect(placesView(FLIGHTS, null, DEFAULT_PLACES_PREFS, ['LIS', 'yul']).airports.map(a => a.code)).toEqual(['CUN']);
  });

  it('manual countries add to All years only; removed ones drop out', () => {
    const prefs = { added: ['JP'], removed: ['CA'], hideHome: true };
    const all = placesView(FLIGHTS, null, prefs, 'YUL');
    expect(all.countries.map(c => c.iso2).sort()).toEqual(['JP', 'MX', 'PT']);
    expect(all.countries.find(c => c.iso2 === 'JP')?.manual).toBe(true);
    expect(placesView(FLIGHTS, '2026', prefs, 'YUL').countries.map(c => c.iso2)).toEqual(['MX']);
  });

  it('names countries in the UI language', () => {
    expect(countryLabel('ES')).toBe('Spain');
    setLocale('fr');
    expect(countryLabel('ES')).toBe('Espagne');
  });

  it('has no ranking or percentile fields', () => {
    expect(Object.keys(placesView(FLIGHTS, null, DEFAULT_PLACES_PREFS, 'YUL')).sort()).toEqual(['airports', 'countries', 'flights', 'km', 'years']);
  });
});

describe('toggleCountry', () => {
  const flown = flownCountries(FLIGHTS);

  it('adds a country not flown, then takes it out again', () => {
    let p = toggleCountry(DEFAULT_PLACES_PREFS, 'JP', flown);
    expect(p.added).toEqual(['JP']);
    expect(isCounted(p, 'JP', flown)).toBe(true);
    p = toggleCountry(p, 'JP', flown);
    expect(p.added).toEqual([]);
    expect(isCounted(p, 'JP', flown)).toBe(false);
  });

  it('removes a flown country, and a second tap brings it back', () => {
    let p = toggleCountry(DEFAULT_PLACES_PREFS, 'PT', flown);
    expect(p.removed).toEqual(['PT']);
    expect(isCounted(p, 'PT', flown)).toBe(false);
    p = toggleCountry(p, 'PT', flown);
    expect(p.removed).toEqual([]);
    expect(isCounted(p, 'PT', flown)).toBe(true);
  });
});

describe('ALL_COUNTRIES', () => {
  it('is unique, two letters each, and every code has a name', () => {
    expect(new Set(ALL_COUNTRIES).size).toBe(ALL_COUNTRIES.length);
    expect(ALL_COUNTRIES.every(c => /^[A-Z]{2}$/.test(c) && countryLabel(c) !== c)).toBe(true);
  });
});

describe('preferences storage', () => {
  let store: MemoryStorage;
  beforeEach(() => {
    store = new MemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });
  });

  it('defaults, round-trips and survives junk', () => {
    expect(loadPlacesPrefs()).toEqual({ added: [], removed: [], hideHome: true });
    savePlacesPrefs({ added: ['JP'], removed: ['CA'], hideHome: false });
    expect(loadPlacesPrefs()).toEqual({ added: ['JP'], removed: ['CA'], hideHome: false });
    store.setItem('ac.places.v1', '{"added":["zz",1,"FR"],"removed":"x"}');
    expect(loadPlacesPrefs()).toEqual({ added: ['FR'], removed: [], hideHome: true });
    store.setItem('ac.places.v1', 'not json');
    expect(loadPlacesPrefs().hideHome).toBe(true);
  });
});
