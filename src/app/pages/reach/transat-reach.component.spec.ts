import { afterEach, describe, expect, it } from 'vitest';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { setLocale } from '../../i18n/locale';
import { AIRPORTS_FETCH, AirportIndexService } from '../../places/airport-index.service';
import { installTransat, type TransatRow } from '../../planner/transat';
import { TRANSAT_FETCH, TransatService } from '../../planner/transat.service';
import { NOW } from '../../state/app-state.service';
import { PREFS_STORAGE, PrefsService } from '../../state/prefs.service';
import { MemoryStorage } from '../../state/testing';
import type { Place } from '../../trips/model';
import { TransatReachComponent } from './transat-reach.component';

const src = { source: 'https://example.com/x', checked: '2026-12-17' };
// 2027-01-09 is a Saturday, 2027-01-10 a Sunday.
const LPA_PATTERN: TransatRow = { from: 'YUL', to: 'LPA', days: '6', validFrom: '2026-12-12', validTo: '2027-03-13', validToInferred: true, confidence: 'pattern', ...src };
const FAO_TIMED: TransatRow = { from: 'YUL', to: 'FAO', days: '67', validFrom: '2026-12-12', validTo: '2027-03-13', flight: 'TS510', dep: '19:00', arr: '07:00', arrDay: 1, confidence: 'timed', ...src };
const FAO_ROUTE: TransatRow = { from: 'YUL', to: 'FAO', validFrom: '2027-04-01', validTo: '2027-10-01', confidence: 'route', ...src };
const FAR: TransatRow = { from: 'YUL', to: 'AUA', days: '6', validFrom: '2026-12-12', validTo: '2027-03-13', confidence: 'pattern', ...src };
const AC_ONLY_HUB: TransatRow = { from: 'YYZ', to: 'LPA', days: '6', validFrom: '2026-12-12', validTo: '2027-03-13', confidence: 'pattern', ...src };

const PLACE = (name: string, lat: number, lng: number): Place => ({ id: 'gn-1', name, country: 'Spain', iso2: 'ES', lat, lng, tz: null });

@Component({
  standalone: true, imports: [TransatReachComponent],
  template: `<app-transat-reach [place]="place()" [hub]="hub()" [dep]="dep()" />`,
})
class Host {
  place = signal(PLACE('Las Palmas', 28.1, -15.4));
  hub = signal('YUL');
  dep = signal('2027-01-09');
}

afterEach(() => {
  installTransat(null);
  setLocale('en');
});

async function setup(rows: TransatRow[] = [LPA_PATTERN, FAO_TIMED, FAO_ROUTE, FAR, AC_ONLY_HUB]) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: PREFS_STORAGE, useValue: new MemoryStorage() },
      { provide: AIRPORTS_FETCH, useValue: async () => ({
        v: 1, source: 't', licence: 't', asOf: '2026-01-01', cols: [],
        rows: [['LPA', 'Gran Canaria', 'Las Palmas', 'ES', 27.93, -15.39, ''], ['FAO', 'Faro', 'Faro', 'PT', 37.01, -7.97, '']], metro: [],
      }) },
      { provide: TRANSAT_FETCH, useValue: async () => ({ v: 1, rows }) },
      { provide: NOW, useValue: () => Date.parse('2026-12-20T15:00:00Z') },
    ],
  });
  TestBed.inject(PrefsService).update({ hub: 'YUL', benefitAirlines: ['TS'] });
  await TestBed.inject(TransatService).ensureLoaded();
  await TestBed.inject(AirportIndexService).ensureLoaded();
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('TransatReachComponent', () => {
  it('lists the Air Transat nonstop that flies from the home airport on that date, with the airport near the place', async () => {
    const { el } = await setup();
    const on = el.querySelector('[data-ts-on]')!.textContent!.replace(/\s+/g, ' ');
    expect(on).toContain('LPA');
    expect(on).toContain('Flies on');
    expect(on).toContain('Times not published');
    expect(on).toContain('km from Las Palmas');
    expect(on).not.toContain('FAO');
    expect(on).not.toContain('AUA'); // too far from the place
    expect(el.textContent).toContain('Only Air Transat is shown');
    expect(el.textContent).toContain('Routes is not affiliated with Air Transat');
    expect(el.textContent).not.toMatch(/Air Canada|via /i);
  });

  it('a timed row shows the flight and local times; a day it does not fly lands in "other days"', async () => {
    const { el, fixture } = await setup();
    fixture.componentInstance.place.set(PLACE('Faro', 37.02, -7.93));
    fixture.componentInstance.dep.set('2027-01-10');
    fixture.detectChanges();
    const on = el.querySelector('[data-ts-on]')!.textContent!.replace(/\s+/g, ' ');
    expect(on).toContain('TS510');
    expect(on).toContain('19:00');
    expect(on).toContain('+1');
    fixture.componentInstance.dep.set('2027-01-11'); // a Monday: no flight
    fixture.detectChanges();
    expect(el.querySelector('[data-ts-on]')).toBeNull();
    expect(el.querySelector('[data-ts-none]')!.textContent).toContain('lists no nonstop from YUL');
    const other = el.querySelector('[data-ts-other]')!.textContent!.replace(/\s+/g, ' ');
    expect(other).toContain('Not on');
    expect(other).toContain('Sat, Sun');
  });

  it('a route row in season reads "Season only · days not published", never a time', async () => {
    const { el, fixture } = await setup();
    fixture.componentInstance.place.set(PLACE('Faro', 37.02, -7.93));
    fixture.componentInstance.dep.set('2027-05-04');
    fixture.detectChanges();
    const on = el.querySelector('[data-ts-on]')!.textContent!.replace(/\s+/g, ' ');
    expect(on).toContain('Season only · days not published');
    expect(on).not.toMatch(/\d\d:\d\d/);
  });

  it('only flights from the chosen home airport', async () => {
    const { el, fixture } = await setup();
    fixture.componentInstance.hub.set('YYZ');
    fixture.detectChanges();
    expect(el.querySelector('[data-ts-on]')!.textContent).toContain('LPA');
    fixture.componentInstance.hub.set('YQB');
    fixture.detectChanges();
    expect(el.querySelector('[data-ts-none]')).not.toBeNull();
  });

  it('French strings come from the Air Transat catalogue', async () => {
    setLocale('fr');
    const { el } = await setup();
    expect(el.textContent).toContain('Seul Air Transat est affiché');
  });
});
