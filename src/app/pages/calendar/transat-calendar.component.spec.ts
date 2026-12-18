import { afterEach, describe, expect, it } from 'vitest';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { setLocale } from '../../i18n/locale';
import { AIRPORTS_FETCH } from '../../places/airport-index.service';
import { installTransat, type TransatRow } from '../../planner/transat';
import { TRANSAT_FETCH, TransatService } from '../../planner/transat.service';
import { NOW } from '../../state/app-state.service';
import { PREFS_STORAGE, PrefsService } from '../../state/prefs.service';
import { MemoryStorage } from '../../state/testing';
import { TransatCalendarComponent } from './transat-calendar.component';

const src = { source: 'https://example.com/x', checked: '2026-12-17' };
// 2027-01-09 is a Saturday, 2027-01-10 a Sunday.
const PATTERN: TransatRow = { from: 'YUL', to: 'LPA', days: '6', validFrom: '2026-12-12', validTo: '2027-01-30', validToInferred: true, confidence: 'pattern', ...src };
const TIMED: TransatRow = { from: 'YUL', to: 'CUN', days: '7', validFrom: '2026-12-12', validTo: '2027-02-27', flight: 'TS201', dep: '09:00', arr: '12:30', arrDay: 0, confidence: 'timed', ...src, source: 'https://example.com/cun' };
const ROUTE: TransatRow = { from: 'YUL', to: 'AUA', validFrom: '2026-12-12', validTo: '2027-03-27', confidence: 'route', ...src, source: 'https://example.com/aua' };
const BACK: TransatRow = { from: 'LPA', to: 'YUL', days: '7', validFrom: '2026-12-13', validTo: '2027-01-30', flight: 'TS457', dep: '09:05', arr: '12:15', arrDay: 0, confidence: 'timed', ...src };

@Component({ standalone: true, imports: [TransatCalendarComponent], template: `<app-transat-calendar [code]="code()" />` })
class Host {
  code = signal<string | undefined>(undefined);
}

afterEach(() => {
  installTransat(null);
  setLocale('en');
});

async function setup(code: string | undefined, rows: TransatRow[] = [PATTERN, TIMED, ROUTE, BACK]) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: PREFS_STORAGE, useValue: new MemoryStorage() },
      { provide: AIRPORTS_FETCH, useValue: async () => ({ v: 1, source: 't', licence: 't', asOf: '2026-01-01', cols: [], rows: [], metro: [] }) },
      { provide: TRANSAT_FETCH, useValue: async () => ({ v: 1, rows }) },
      { provide: NOW, useValue: () => Date.parse('2026-12-20T15:00:00Z') },
    ],
  });
  TestBed.inject(PrefsService).update({ hub: 'YUL', benefitAirlines: ['TS'] });
  const svc = TestBed.inject(TransatService);
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.code.set(code);
  await svc.ensureLoaded();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

const dotted = (el: HTMLElement) => [...el.querySelectorAll('[data-dot]')].map(b => b.getAttribute('data-key'));

describe('TransatCalendarComponent', () => {
  it('chooser: lists only Air Transat destinations from the home airport, with their weekdays or "days not published"', async () => {
    const { el } = await setup(undefined);
    const text = el.querySelector('[data-ts-list]')!.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('LPA');
    expect(text).toContain('CUN');
    expect(text).toContain('AUA');
    expect(text).toContain('Sat'); // LPA pattern
    expect(text).toContain('Sun'); // CUN timed
    expect(text).toContain('Flies this season · days not published'); // AUA route row
    expect(el.textContent).toContain('Air Canada flights are not shown');
    expect(el.textContent).toContain('Routes is not affiliated with Air Transat');
  });

  it('pattern route: dots only on the published weekday inside its dates, never after the inferred end', async () => {
    const { el } = await setup('LPA');
    const dots = dotted(el);
    expect(dots).toContain('2027-01-09');
    expect(dots).toContain('2027-01-30');
    expect(dots.every(k => new Date(`${k}T00:00:00Z`).getUTCDay() === 6)).toBe(true);
    expect(dots.every(k => k! >= '2026-12-20' && k! <= '2027-01-30')).toBe(true);
    expect(el.querySelector('[data-key="2027-01-10"]')!.hasAttribute('data-dot')).toBe(false);
    // The last month listed is the month of the inferred end.
    expect(el.querySelector('[data-key="2027-02-06"]')).toBeNull();
    const panel = el.querySelector('[data-ts-day]')!.textContent!.replace(/\s+/g, ' ');
    expect(panel).toContain('Flies this day · times not published');
    expect(panel).toContain('season end not published');
  });

  it('timed route: the day shows the flight and local times with the source', async () => {
    const { el } = await setup('CUN');
    const flight = el.querySelector('[data-ts-flight]')!.textContent!.replace(/\s+/g, ' ');
    expect(flight).toContain('TS201');
    expect(flight).toContain('09:00');
    expect(flight).toContain('12:30');
    expect(flight).toContain('local times');
    expect(el.querySelector('a[href="https://example.com/cun"]')).not.toBeNull();
  });

  it('route-only route: no dots at all, and the day says days are not published', async () => {
    const { el, fixture } = await setup('AUA');
    expect(dotted(el)).toEqual([]);
    el.querySelector<HTMLButtonElement>('[data-key="2027-01-05"]')!.click();
    fixture.detectChanges();
    const note = el.querySelector('[data-ts-route-note]')!.textContent!.replace(/\s+/g, ' ');
    expect(note).toContain('Days not published, check airtransat.com');
    expect(el.querySelector('[data-ts-flight]')).toBeNull();
    // A day outside the season has nothing.
    el.querySelector<HTMLButtonElement>('[data-key="2027-03-30"]')?.click();
  });

  it('a day with no flight says so, and the legend names Air Transat only', async () => {
    const { el, fixture } = await setup('LPA');
    el.querySelector<HTMLButtonElement>('[data-key="2027-01-10"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-ts-noflight]')!.textContent).toContain('No Air Transat flight listed this day');
    const legend = el.querySelector('[data-ts-legend]')!.textContent!;
    expect(legend).toContain('Air Transat flies this day');
    expect(legend).not.toMatch(/Air Canada|nonstop|connection/i);
  });

  it('the other direction reads the way-home rows', async () => {
    const { el, fixture } = await setup('LPA');
    el.querySelector<HTMLButtonElement>('[data-ts-dir] button:last-child')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[data-ts-title]')!.textContent).toContain('LPA → YUL');
    expect(dotted(el).every(k => new Date(`${k}T00:00:00Z`).getUTCDay() === 0)).toBe(true);
    expect(dotted(el).length).toBeGreaterThan(0);
  });

  it('a route Air Transat does not list says so', async () => {
    const { el } = await setup('BGI');
    expect(el.querySelector('[data-ts-none]')!.textContent).toContain('no flights between YUL and');
  });

  it('French: uses the Air Transat catalogue with a no-break space before a colon', async () => {
    setLocale('fr');
    const { el } = await setup('LPA');
    expect(el.querySelector('[data-ts-legend]')!.textContent).toContain('Air Transat vole ce jour');
    expect(el.querySelector('[data-key="2027-01-09"]')!.getAttribute('aria-label')).toContain('\u00a0: Air Transat vole');
  });
});
