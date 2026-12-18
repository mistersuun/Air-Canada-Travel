import { afterEach, describe, expect, it } from 'vitest';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { setLocale } from '../i18n/locale';
import { TRANSAT_FETCH, TransatService } from '../planner/transat.service';
import { installTransat, installedTransat, type TransatRow } from '../planner/transat';
import { AIRPORTS_FETCH } from '../places/airport-index.service';
import { PREFS_STORAGE, PrefsService } from '../state/prefs.service';
import { MemoryStorage } from '../state/testing';
import { TransatCardComponent } from './transat-card.component';

const ROW: TransatRow = {
  from: 'YUL', to: 'LPA', days: '6', validFrom: '2026-12-12', validTo: '2099-04-04',
  source: 'https://example.com/lpa', checked: '2026-12-17', confidence: 'pattern',
};
const TIMED: TransatRow = {
  from: 'YUL', to: 'CUN', days: '7', validFrom: '2026-12-12', validTo: '2099-04-04', flight: 'TS201', dep: '09:00', arr: '12:30', arrDay: 0,
  source: 'https://example.com/cun', checked: '2026-12-17', confidence: 'timed',
};

const ROUTE: TransatRow = {
  from: 'YUL', to: 'AUA', validFrom: '2026-12-12', validTo: '2099-03-27',
  source: 'https://example.com/aua', checked: '2026-12-17', confidence: 'route',
};

@Component({
  standalone: true,
  imports: [TransatCardComponent],
  template: `<app-transat-card [code]="code()" [other]="other()" [near]="near()" />`,
})
class Host {
  code = signal('LPA');
  other = signal<string | null>(null);
  near = signal<{ lat: number; lng: number } | null>(null);
}

afterEach(() => {
  installTransat(null);
  setLocale('en');
});

function setup() {
  const fetched: number[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: PREFS_STORAGE, useValue: new MemoryStorage() },
      { provide: AIRPORTS_FETCH, useValue: async () => ({ v: 1, source: 't', licence: 't', asOf: '2026-01-01', cols: [], rows: [['AUA', 'Queen Beatrix', 'Oranjestad', 'AW', 12.5, -70.0, '']], metro: [] }) },
      { provide: TRANSAT_FETCH, useValue: async () => { fetched.push(1); return { v: 1, rows: [ROW, TIMED, ROUTE] }; } },
    ],
  });
  const prefs = TestBed.inject(PrefsService);
  const svc = TestBed.inject(TransatService);
  const fixture = TestBed.createComponent(Host);
  return { prefs, svc, fixture, fetched, el: fixture.nativeElement as HTMLElement };
}

describe('TransatCardComponent', () => {
  it('shows nothing and fetches nothing while Air Transat is off', async () => {
    const { fixture, el, fetched } = setup();
    await fixture.whenStable();
    expect(el.querySelector('[data-transat-card]')).toBeNull();
    expect(fetched).toEqual([]);
    expect(installedTransat()).toEqual([]);
  });

  it('lists the rows with the Air Transat label, days, "times not published", the source and the notice once on', async () => {
    const { prefs, fixture, el, fetched } = setup();
    prefs.update({ showTransat: true });
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fetched).toHaveLength(1);
    const card = el.querySelector('[data-transat-card]')!;
    expect(card).not.toBeNull();
    expect(card.querySelector('[data-transat-badge]')!.textContent).toContain('Air Transat');
    const text = card.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('YUL → LPA');
    expect(text).toContain('Sat');
    expect(text).toContain('Times not published');
    expect(text).toContain('Routes is not affiliated with Air Transat');
    const a = card.querySelector<HTMLAnchorElement>('a[href="https://example.com/lpa"]')!;
    expect(a.getAttribute('aria-label')).toContain('opens in a new tab');
    expect(installedTransat()).toHaveLength(3);
  });

  it('shows verified times for a timed row, and only the pair when both ends are given', async () => {
    const { prefs, fixture, el } = setup();
    prefs.update({ showTransat: true });
    await fixture.whenStable();
    fixture.componentInstance.code.set('YUL');
    fixture.componentInstance.other.set('CUN');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const rows = el.querySelectorAll('[data-transat-row]');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('TS201');
    expect(rows[0].textContent).toContain('09:00');
  });

  it('says a route row flies this season with the days not published, and has no weekdays or times', async () => {
    const { prefs, fixture, el } = setup();
    prefs.update({ showTransat: true });
    await fixture.whenStable();
    fixture.componentInstance.code.set('AUA');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const row = el.querySelector('[data-transat-row]')!;
    expect(row.textContent).toContain('YUL → AUA');
    expect(row.textContent!.replace(/\s+/g, ' ')).toContain('Flies this season · days not published');
    expect(row.textContent).toContain('Times not published');
  });

  it('on Reach lists the rows into airports near the place, and nothing far away', async () => {
    const { prefs, fixture, el } = setup();
    prefs.update({ showTransat: true });
    await fixture.whenStable();
    fixture.componentInstance.code.set('');
    fixture.componentInstance.near.set({ lat: 12.52, lng: -70.03 });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelectorAll('[data-transat-row]')).toHaveLength(1);
    expect(el.textContent).toContain('YUL → AUA');
    fixture.componentInstance.near.set({ lat: 48.85, lng: 2.35 });
    fixture.detectChanges();
    expect(el.querySelector('[data-transat-card]')).toBeNull();
  });

  it('turning it off again clears the rows and the installed legs', async () => {
    const { prefs, fixture, el } = setup();
    prefs.update({ showTransat: true });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(installedTransat().length).toBeGreaterThan(0);
    prefs.update({ showTransat: false });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(installedTransat()).toEqual([]);
    expect(el.querySelector('[data-transat-card]')).toBeNull();
  });

  it('follows "my travel benefits" when the toggle was never touched', async () => {
    const { prefs, fixture, el } = setup();
    prefs.update({ benefitAirlines: ['AC', 'TS'] });
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('[data-transat-card]')).not.toBeNull();
  });

  it('speaks fr-CA', async () => {
    setLocale('fr');
    const { prefs, fixture, el } = setup();
    prefs.update({ showTransat: true });
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const text = el.textContent!;
    expect(text).toContain('Heures non publiées');
    expect(text).toContain('Routes n’est pas affilié à Air Transat');
  });
});
