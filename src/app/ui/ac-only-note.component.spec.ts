import { afterEach, describe, expect, it } from 'vitest';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { setLocale } from '../i18n/locale';
import { installTransat } from '../planner/transat';
import { TRANSAT_FETCH, TransatService } from '../planner/transat.service';
import { PREFS_STORAGE, PrefsService } from '../state/prefs.service';
import { MemoryStorage } from '../state/testing';
import { AcOnlyNoteComponent } from './ac-only-note.component';
import { OnTheDayComponent } from './on-the-day.component';

@Component({
  standalone: true, imports: [AcOnlyNoteComponent, OnTheDayComponent],
  template: `<app-ac-only-note /><app-on-the-day [codes]="['YUL', 'LPA']" [transat]="ts()" />`,
})
class Host {
  ts = signal(false);
}

afterEach(() => {
  installTransat(null);
  setLocale('en');
});

function setup(discount: 'AC' | 'TS') {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: PREFS_STORAGE, useValue: new MemoryStorage() },
      { provide: TRANSAT_FETCH, useValue: async () => ({ v: 1, rows: [] }) },
    ],
  });
  TestBed.inject(PrefsService).update({ benefitAirlines: [discount] });
  TestBed.inject(TransatService);
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('AcOnlyNoteComponent', () => {
  it('says the page shows Air Canada flights only while the discount is Air Transat', () => {
    const { el } = setup('TS');
    expect(el.querySelector('[data-ac-only]')!.textContent).toBe('This page shows Air Canada flights only. Your discount is Air Transat.');
  });

  it('is silent with an Air Canada discount', () => {
    const { el } = setup('AC');
    expect(el.querySelector('[data-ac-only]')).toBeNull();
  });

  it('French', () => {
    setLocale('fr');
    const { el } = setup('TS');
    expect(el.querySelector('[data-ac-only]')!.textContent).toContain('Votre rabais est Air Transat.');
  });
});

describe('OnTheDayComponent for an Air Transat flight', () => {
  it('links to airtransat.com and never to Air Canada flight status', () => {
    const { el, fixture } = setup('TS');
    fixture.componentInstance.ts.set(true);
    fixture.detectChanges();
    const hrefs = [...el.querySelectorAll<HTMLAnchorElement>('app-on-the-day a')].map(a => a.href);
    expect(hrefs).toContain('https://www.airtransat.com/');
    expect(hrefs.some(h => h.includes('aircanada.com'))).toBe(false);
    expect(el.querySelector('[data-link="ac"]')).toBeNull();
  });

  it('an Air Canada flight keeps its Air Canada status link', () => {
    const { el } = setup('AC');
    expect(el.querySelector('[data-link="ac"]')).not.toBeNull();
  });
});
