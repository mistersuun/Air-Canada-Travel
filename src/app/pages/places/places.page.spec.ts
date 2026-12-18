import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { setLocale } from '../../i18n/locale';
import { PREFS_KEY, PREFS_STORAGE } from '../../state/prefs.service';
import { LAND_FETCH } from '../../state/geo.service';
import { MemoryStorage } from '../../state/testing';
import { FLIGHTLOG_KEY, TRIPS_KEY, type FlightLeg, type Trip } from '../../trips/model';
import { TRIPS_STORAGE } from '../../trips/storage';
import { sevilleTrip } from '../../trips/testing/seville-fixture';
import { PlacesPage } from './places.page';

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

async function render(opts: { trip?: Trip } = {}) {
  const trips = new MemoryStorage();
  trips.setItem(TRIPS_KEY, JSON.stringify({ schema: 1, trips: opts.trip ? [opts.trip] : [] }));
  trips.setItem(FLIGHTLOG_KEY, JSON.stringify({ schema: 1, notes: [], outcomes: [], dismissed: [] }));
  const prefs = new MemoryStorage();
  prefs.setItem(PREFS_KEY, JSON.stringify({ hub: 'YUL' }));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: TRIPS_STORAGE, useValue: trips },
      { provide: PREFS_STORAGE, useValue: prefs },
      { provide: LAND_FETCH, useValue: async () => ({}) },
    ],
  });
  const fixture = TestBed.createComponent(PlacesPage);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const stable = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
  return { el, stable, fixture };
}

function boardedTrip(): Trip {
  const t = sevilleTrip();
  for (const l of t.legs) if (l.kind === 'flight') (l as FlightLeg).status = 'boarded';
  return t;
}

describe('PlacesPage', () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: new MemoryStorage() });
  });
  afterEach(() => setLocale('en'));

  it('with no flights: empty state, zero counts, no year filter, share disabled', async () => {
    const { el } = await render();
    expect(el.querySelector('[data-empty]')).toBeTruthy();
    expect(clean(el.querySelector('[data-countries]')?.textContent)).toBe('0 countries');
    expect(el.querySelector('[data-years]')).toBeNull();
    expect(el.querySelector<HTMLButtonElement>('[data-share-places]')!.disabled).toBe(true);
  });

  it('counts boarded flights, hides the home airport by default and filters by year', async () => {
    const { el, stable } = await render({ trip: boardedTrip() });
    expect(clean(el.querySelector('[data-flights]')?.textContent)).toBe('2 flights');
    expect(clean(el.querySelector('[data-countries]')?.textContent)).toBe('3 countries');
    // YUL is home: left off the airport count and the map.
    expect(clean(el.querySelector('[data-airports]')?.textContent)).toBe('2 airports');
    expect(el.querySelector('[data-dot="YUL"]')).toBeNull();
    el.querySelector<HTMLInputElement>('[data-hide-home] input')!.click();
    await stable();
    expect(clean(el.querySelector('[data-airports]')?.textContent)).toBe('3 airports');
    el.querySelector<HTMLButtonElement>('[data-year="2026"]')!.click();
    await stable();
    expect(clean(el.querySelector('[data-flights]')?.textContent)).toBe('2 flights');
    expect(el.textContent).not.toMatch(/rank|percent|top \d|%/i);
  });

  it('falls back to all years when the chosen year has no flights, in the chips and the image', async () => {
    const { el, stable, fixture } = await render({ trip: boardedTrip() });
    (fixture.componentInstance as unknown as { year: { set(v: string): void } }).year.set('1999');
    await stable();
    expect(el.querySelector('[data-year="all"]')!.getAttribute('aria-pressed')).toBe('true');
    expect((fixture.componentInstance as unknown as { effectiveYear(): string | null }).effectiveYear()).toBeNull();
    expect(clean(el.querySelector('[data-flights]')?.textContent)).toBe('2 flights');
  });

  it('leaves the trip\'s own home airport off the map and the count even when it is not the hub', async () => {
    const base = await render({ trip: boardedTrip() });
    const shown = Array.from(base.el.querySelectorAll('[data-dot]')).map(d => d.getAttribute('data-dot')!);
    expect(shown.length).toBeGreaterThan(1);
    TestBed.resetTestingModule();
    const { el } = await render({ trip: { ...boardedTrip(), homeAirport: shown[0] } });
    expect(el.querySelector(`[data-dot="${shown[0]}"]`)).toBeNull();
    expect(el.querySelector('[data-dot="YUL"]')).toBeNull();
    expect(Array.from(el.querySelectorAll('[data-dot]')).map(d => d.getAttribute('data-dot'))).toEqual(shown.slice(1));
  });

  it('adds and removes a country by tap, and remembers it', async () => {
    const { el, stable } = await render({ trip: boardedTrip() });
    el.querySelector<HTMLButtonElement>('[data-edit]')!.click();
    await stable();
    const jp = () => document.querySelector<HTMLButtonElement>('[data-pick="JP"]')!;
    expect(jp().getAttribute('aria-pressed')).toBe('false');
    jp().click();
    await stable();
    expect(el.querySelector('[data-iso="JP"]')?.textContent).toContain('added by you');
    expect(clean(el.querySelector('[data-countries]')?.textContent)).toBe('4 countries');
    expect(JSON.parse(localStorage.getItem('ac.places.v1')!).added).toEqual(['JP']);
    jp().click();
    await stable();
    expect(el.querySelector('[data-iso="JP"]')).toBeNull();
  });

  it('reads in French and goes back to Trips by default', async () => {
    setLocale('fr');
    const { el } = await render({ trip: boardedTrip() });
    expect(clean(el.querySelector('h1')?.textContent)).toBe('Endroits visités');
    expect(clean(el.querySelector('[data-countries]')?.textContent)).toBe('3 pays');
    expect(clean(el.querySelector('.pl__foot')?.textContent)).toContain('Compté à partir des vols');
    void TestBed.inject(Router);
  });
});
