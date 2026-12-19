import { afterEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { setLocale } from '../i18n/locale';
import { messageArgs } from '../i18n/message-format';
import { TransatCreditComponent } from '../ui/transat-credit.component';
import { TRANSAT_EN, TRANSAT_FR, tt, type TransatKey } from './transat-text';

afterEach(() => setLocale('en'));

describe('Air Transat text', () => {
  const keys = Object.keys(TRANSAT_EN) as TransatKey[];

  it('has the same keys and arguments in French, none empty', () => {
    expect(Object.keys(TRANSAT_FR).sort()).toEqual([...keys].sort());
    for (const k of keys) {
      expect(TRANSAT_FR[k].trim(), k).not.toBe('');
      expect(messageArgs(TRANSAT_FR[k]).sort(), k).toEqual(messageArgs(TRANSAT_EN[k]).sort());
    }
  });

  it('follows fr-CA typography: no-break space before a colon, no straight apostrophe', () => {
    for (const k of keys) {
      expect(TRANSAT_FR[k], k).not.toMatch(/\S:(\s|$)/);
      expect(TRANSAT_FR[k], k).not.toContain("'");
    }
  });

  it('says it is not affiliated in both languages', () => {
    expect(tt('planner.transat.notAffiliated')).toBe('Routes is not affiliated with Air Transat. Check airtransat.com before you travel.');
    setLocale('fr');
    expect(tt('planner.transat.notAffiliated')).toContain('n’est pas affilié à Air Transat');
  });
});

describe('TransatCreditComponent', () => {
  it('credits Air Transat with the notice and "sources listed per route"', () => {
    const f = TestBed.createComponent(TransatCreditComponent);
    f.detectChanges();
    const text = (f.nativeElement as HTMLElement).textContent!;
    expect(text).toContain('Air Transat');
    expect(text).toContain('not affiliated');
    expect(text).toContain('sources listed per route');
  });

  it('credits AeroDataBox with a link, in both languages', () => {
    const f = TestBed.createComponent(TransatCreditComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-transat-live-credit]')!.textContent).toContain('AeroDataBox');
    expect(el.querySelector('a[href="https://aerodatabox.com/"]')).not.toBeNull();
    expect(el.textContent).toContain('not affiliated');
    setLocale('fr');
    const g = TestBed.createComponent(TransatCreditComponent);
    g.detectChanges();
    expect((g.nativeElement as HTMLElement).textContent).toContain('relevés chaque semaine');
    expect((g.nativeElement as HTMLElement).textContent).toContain('n’est pas affilié');
  });

  it('words the live line in EN and fr-CA', () => {
    expect(tt('planner.transat.live', { date: 'Dec 19, 2026' })).toBe('Flight data: AeroDataBox, updated Dec 19, 2026');
    setLocale('fr');
    expect(tt('planner.transat.live', { date: '19 déc. 2026' })).toBe('Données de vol\u00a0: AeroDataBox, mises à jour le 19 déc. 2026');
  });
});
