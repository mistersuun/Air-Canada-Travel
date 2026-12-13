import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n/locale';
import { THINGS_BIG, THINGS_FIXTURE } from './testing/things-fixture';
import { THINGS_FETCH } from './things';
import { ThingsCardComponent } from './things-card.component';

describe('ThingsCardComponent', () => {
  let fixture: ComponentFixture<ThingsCardComponent>;
  let el: HTMLElement;
  const files: Record<string, unknown> = { TST: THINGS_FIXTURE, BIG: THINGS_BIG };

  async function render(inputs: Record<string, unknown>): Promise<void> {
    fixture = TestBed.createComponent(ThingsCardComponent);
    el = fixture.nativeElement;
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    await fixture.whenStable();
    fixture.detectChanges();
  }
  const rows = () => Array.from(el.querySelectorAll('[data-thing]')).map(r => r.querySelector('.it__n')!.textContent!.trim());
  const click = async (sel: string, i = 0) => { (el.querySelectorAll<HTMLElement>(sel)[i]).click(); await fixture.whenStable(); fixture.detectChanges(); };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: THINGS_FETCH, useValue: async (c: string) => files[c] ?? null }] });
  });

  it('lists the places with a heading, and credits the sources and the date', async () => {
    await render({ code: 'TST', place: 'Testville' });
    expect(el.querySelector('h2')!.textContent).toBe('Things to do in Testville');
    expect(rows()).toEqual(['Old Fort', 'Church', 'Boat trip', 'Zoo']);
    expect(el.querySelector('ul')!.getAttribute('aria-label')).toBe('Things to do in Testville');
    const credit = el.querySelector('[data-things-credit]')!;
    expect(credit.textContent!.replace(/\s+/g, ' ')).toContain('From Wikivoyage (Testville) (CC BY-SA 4.0) · OpenStreetMap contributors (ODbL)');
    expect(credit.textContent).toContain('Data from Dec 11, 2026.');
    expect(credit.querySelector<HTMLAnchorElement>('[data-credit-wv]')!.href).toBe('https://en.wikivoyage.org/wiki/Testville');
    expect(credit.querySelector<HTMLAnchorElement>('a[rel~="license"]')!.href).toBe('https://creativecommons.org/licenses/by-sa/4.0/');
  });

  it('links to Maps and the official site, external and safe; http sites are not linked', async () => {
    await render({ code: 'TST' });
    const maps = el.querySelectorAll<HTMLAnchorElement>('[data-thing-map]');
    expect(maps).toHaveLength(2);
    expect(maps[0].href).toBe('https://www.openstreetmap.org/?mlat=12.5&mlon=-61.25#map=16/12.5/-61.25');
    expect(maps[0].target).toBe('_blank');
    expect(maps[0].rel).toContain('noopener');
    expect(maps[0].getAttribute('aria-label')).toBe('Open Old Fort in Maps (opens in a new tab)');
    const site = el.querySelectorAll<HTMLAnchorElement>('[data-thing-site]');
    expect(site).toHaveLength(1);
    expect(site[0].href).toBe('https://fort.example/');
    expect(site[0].rel).toContain('noopener');
  });

  it('filters with the See / Do chips', async () => {
    await render({ code: 'TST' });
    const chips = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-things-kinds] button'));
    expect(chips.map(c => c.textContent!.trim())).toEqual(['All', 'See', 'Do']);
    await click('[data-things-kinds] button', 1);
    expect(rows()).toEqual(['Old Fort', 'Church']);
    await click('[data-things-kinds] button', 2);
    expect(rows()).toEqual(['Boat trip', 'Zoo']);
    expect(el.querySelectorAll('[data-things-kinds] button')[2].getAttribute('aria-pressed')).toBe('true');
  });

  it('expands text with aria-expanded', async () => {
    await render({ code: 'TST' });
    const b = el.querySelector<HTMLButtonElement>('.it__b')!;
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.it__t')!.classList.contains('is-open')).toBe(false);
    await click('.it__b');
    expect(el.querySelector<HTMLButtonElement>('.it__b')!.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('.it__t')!.classList.contains('is-open')).toBe(true);
    // a row with no text has no toggle
    expect(el.querySelectorAll('.it__b')).toHaveLength(2);
  });

  it('shows eight, then more on request, then fewer', async () => {
    await render({ code: 'BIG', place: 'Bigville' });
    expect(rows()).toHaveLength(8);
    expect(el.querySelector('[data-things-more]')!.textContent!.trim()).toBe('Show 13 more');
    await click('[data-things-more]');
    expect(rows()).toHaveLength(16);
    await click('[data-things-more]');
    expect(rows()).toHaveLength(21);
    expect(el.querySelector('[data-things-more]')).toBeNull();
    await click('[data-things-less]');
    expect(rows()).toHaveLength(8);
  });

  it('shows French names and text, and marks English text', async () => {
    setLocale('fr');
    await render({ code: 'TST', place: 'Testville' });
    expect(el.querySelector('h2')!.textContent).toBe('À voir et à faire à Testville');
    expect(rows()[0]).toBe('Vieux fort');
    const texts = Array.from(el.querySelectorAll('.it__t')).map(x => x.textContent!.replace(/\s+/g, ' ').trim());
    expect(texts[0]).toBe('Un fort de pierre.');
    expect(texts[1]).toBe('Quiet church.');
    expect(el.querySelectorAll('.it__en')).toHaveLength(1);
    expect(el.querySelector('.it__en')!.textContent!.trim()).toBe('(en anglais)');
    expect((el.querySelector('[data-credit-wv]') as HTMLAnchorElement).href).toBe('https://fr.wikivoyage.org/wiki/Testville');
  });

  it('explains a missing file only when asked to', async () => {
    await render({ code: 'ZZZ', place: 'Nowhere', showEmpty: true });
    expect(el.querySelector('[data-things-empty]')!.textContent).toBe('No things-to-do list for Nowhere yet.');
    await render({ code: 'ZZZ', place: 'Nowhere' });
    expect(el.textContent!.trim()).toBe('');
  });

  it('offers a retry when the network failed', async () => {
    TestBed.resetTestingModule();
    let fail = true;
    TestBed.configureTestingModule({ providers: [{ provide: THINGS_FETCH, useValue: async () => { if (fail) throw new Error('offline'); return THINGS_FIXTURE; } }] });
    await render({ code: 'TST', showEmpty: true });
    expect(el.querySelector('[data-things-error]')).not.toBeNull();
    fail = false;
    await click('[data-things-error] button');
    expect(rows()).toHaveLength(4);
  });

  it('sheet variant is a button that opens a short list', async () => {
    await render({ code: 'BIG', place: 'Bigville', variant: 'sheet' });
    const tog = el.querySelector<HTMLButtonElement>('[data-things-toggle]')!;
    expect(tog.textContent).toContain('Things to do in Bigville');
    expect(tog.getAttribute('aria-expanded')).toBe('false');
    expect(rows()).toHaveLength(0);
    await click('[data-things-toggle]');
    expect(el.querySelector<HTMLButtonElement>('[data-things-toggle]')!.getAttribute('aria-expanded')).toBe('true');
    expect(rows()).toHaveLength(5);
    expect(document.getElementById(tog.getAttribute('aria-controls')!) ?? el.querySelector('#' + tog.getAttribute('aria-controls'))).not.toBeNull();
  });
});
