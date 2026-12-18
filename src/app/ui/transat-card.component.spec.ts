import { afterEach, describe, expect, it } from 'vitest';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { setLocale } from '../i18n/locale';
import { TRANSAT_FETCH, TransatService } from '../planner/transat.service';
import { installTransat, installedTransat, type TransatRow } from '../planner/transat';
import { AIRPORTS_FETCH } from '../places/airport-index.service';
import { NOW } from '../state/app-state.service';
import { PREFS_STORAGE, PrefsService } from '../state/prefs.service';
import { MemoryStorage } from '../state/testing';
import { TransatCardComponent } from './transat-card.component';
import { TransatAlsoComponent } from './transat-also.component';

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

function setup(rows: TransatRow[] = [ROW, TIMED, ROUTE], now = Date.parse('2026-12-20T15:00:00Z')) {
  const fetched: number[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: PREFS_STORAGE, useValue: new MemoryStorage() },
      { provide: AIRPORTS_FETCH, useValue: async () => ({ v: 1, source: 't', licence: 't', asOf: '2026-01-01', cols: [], rows: [['AUA', 'Queen Beatrix', 'Oranjestad', 'AW', 12.5, -70.0, '']], metro: [] }) },
      { provide: TRANSAT_FETCH, useValue: async () => { fetched.push(1); return { v: 1, rows }; } },
      { provide: NOW, useValue: () => now },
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

  it('follows "my discount" when the toggle was never touched', async () => {
    const { prefs, fixture, el } = setup();
    prefs.update({ benefitAirlines: ['TS'] });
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

  const flush = async (fixture: { whenStable(): Promise<unknown>; detectChanges(): void }) => {
    for (let i = 0; i < 3; i++) { await fixture.whenStable(); fixture.detectChanges(); }
  };

  it('shows "from … · season end not published" for an inferred end, not a firm range', async () => {
    const { prefs, fixture, el } = setup([{ ...ROW, validToInferred: true }, { ...TIMED, validTo: '2099-04-04', validFromInferred: true, validToInferred: true }, { ...ROW, to: 'DSS', days: '5' }]);
    prefs.update({ showTransat: true });
    fixture.componentInstance.code.set('YUL');
    await flush(fixture);
    const rows = [...el.querySelectorAll('[data-transat-row]')].map(r => r.textContent!.replace(/\s+/g, ' '));
    expect(rows.find(r => r.includes('LPA'))).toContain('From Dec 12 · season end not published');
    expect(rows.find(r => r.includes('LPA'))).not.toContain('–');
    expect(rows.find(r => r.includes('CUN'))).toContain('Season dates not published');
    expect(rows.find(r => r.includes('DSS'))).toContain('Dec 12 – ');   // sourced both ends: a firm range
  });

  it('says the end is not published in French too', async () => {
    setLocale('fr');
    const { prefs, fixture, el } = setup([{ ...ROW, validToInferred: true }]);
    prefs.update({ showTransat: true });
    await flush(fixture);
    expect(el.textContent).toContain('fin de saison non publiée');
  });

  it('marks an overnight arrival +1 and says the times are local', async () => {
    const { prefs, fixture, el } = setup([{ ...TIMED, arrDay: 1, arr: '07:35' }]);
    prefs.update({ showTransat: true });
    fixture.componentInstance.code.set('YUL');
    await flush(fixture);
    const t = el.querySelector('[data-transat-row]')!.textContent!;
    expect(t).toContain('+1');
    expect(t).toContain('local times');
  });

  it('tags a row checked over 180 days ago, against a pinned clock', async () => {
    const stale = setup([ROW], Date.parse('2027-06-20T15:00:00Z'));   // 185 days after 2026-12-17
    stale.prefs.update({ showTransat: true });
    await flush(stale.fixture);
    expect(stale.el.querySelector('[data-transat-stale]')!.textContent).toContain('Checked over 180 days ago, confirm on airtransat.com');
  });

  it('has no stale tag the day it was checked', async () => {
    const { prefs, fixture, el } = setup([ROW]);
    prefs.update({ showTransat: true });
    await flush(fixture);
    expect(el.querySelector('[data-transat-stale]')).toBeNull();
  });
});

@Component({ standalone: true, imports: [TransatAlsoComponent], template: `<app-transat-also from="YUL" [to]="to()" />` })
class AlsoHost { to = signal('CUN'); }

describe('TransatAlsoComponent', () => {
  function also(rows: TransatRow[]) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]), { provide: PREFS_STORAGE, useValue: new MemoryStorage() }, { provide: NOW, useValue: () => Date.parse('2026-12-20T15:00:00Z') },
        { provide: AIRPORTS_FETCH, useValue: async () => ({ v: 1, source: 't', licence: 't', asOf: '2026-01-01', cols: [], rows: [], metro: [] }) },
        { provide: TRANSAT_FETCH, useValue: async () => ({ v: 1, rows }) },
      ],
    });
    const prefs = TestBed.inject(PrefsService);
    TestBed.inject(TransatService);
    const fixture = TestBed.createComponent(AlsoHost);
    return { prefs, fixture, el: fixture.nativeElement as HTMLElement };
  }
  const settle = async (f: { whenStable(): Promise<unknown>; detectChanges(): void }) => { for (let i = 0; i < 3; i++) { await f.whenStable(); f.detectChanges(); } };

  it('shows a text chip only with Air Transat on and a current row on exactly this pair', async () => {
    const off = also([TIMED]);
    await settle(off.fixture);
    expect(off.el.querySelector('[data-transat-also]')).toBeNull();
    TestBed.resetTestingModule();
    const on = also([TIMED]);
    on.prefs.update({ showTransat: true });
    await settle(on.fixture);
    const chip = on.el.querySelector('[data-transat-also]')!;
    expect(chip.textContent).toContain('Air Transat also flies this route');
    expect(chip.getAttribute('aria-label')).toContain('YUL → CUN');
    on.fixture.componentInstance.to.set('LPA');
    await settle(on.fixture);
    expect(on.el.querySelector('[data-transat-also]')).toBeNull();
  });
});
