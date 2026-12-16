import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  /** jsdom has no layout: make every clamped description look cut off (or not). */
  function layout(cut: boolean): void {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(cut ? 80 : 20);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(40);
  }

  const fetched = vi.fn(async (c: string) => files[c] ?? null);
  beforeEach(() => {
    fetched.mockClear();
    TestBed.configureTestingModule({ providers: [{ provide: THINGS_FETCH, useValue: fetched }] });
  });
  afterEach(() => vi.restoreAllMocks());

  it('lists the places with a heading, and credits the sources and the date', async () => {
    await render({ code: 'TST', place: 'Testville' });
    expect(el.querySelector('h2')!.textContent).toBe('Things to do in Testville');
    expect(rows()).toEqual(['Old Fort', 'Church', 'Boat trip', 'Zoo']);
    expect(el.querySelector('ul')!.getAttribute('aria-label')).toBe('Things to do in Testville');
    const credit = el.querySelector('[data-things-credit]')!;
    const txt = credit.textContent!.replace(/\s+/g, ' ');
    expect(txt).toContain('Descriptions shortened and lightly edited from Wikivoyage.');
    expect(txt).toContain('From Wikivoyage articles: Testville (EN, history) (CC BY-SA 4.0) · OpenStreetMap contributors (ODbL)');
    expect(txt).toContain('Data from Dec 11, 2026.');
    expect(credit.querySelector<HTMLAnchorElement>('[data-credit-wv]')!.href).toBe('https://en.wikivoyage.org/wiki/Testville');
    const hist = credit.querySelector<HTMLAnchorElement>('[data-credit-history]')!;
    expect(hist.href).toBe('https://en.wikivoyage.org/wiki/Testville?action=history');
    expect(hist.rel).toContain('noopener');
    expect(hist.getAttribute('aria-label')).toBe('Authors of Testville: page history (opens in a new tab)');
    expect(credit.querySelector<HTMLAnchorElement>('[data-credit-licence]')!.href).toBe('https://creativecommons.org/licenses/by-sa/4.0/');
  });

  it('credits every Wikivoyage article the items came from, and none for an OpenStreetMap-only file', async () => {
    files['MULTI'] = { ...THINGS_FIXTURE, code: 'MULTI', sources: [
      { name: 'Wikivoyage', lang: 'en', title: 'Bigcity', url: 'https://en.wikivoyage.org/wiki/Bigcity', licence: 'CC BY-SA 4.0' },
      { name: 'Wikivoyage', lang: 'en', title: 'Bigcity/Harbour', url: 'https://en.wikivoyage.org/wiki/Bigcity/Harbour', licence: 'CC BY-SA 4.0' },
    ] };
    files['OSMONLY'] = { v: 1, code: 'OSMONLY', asOf: '2026-12-11', items: [{ kind: 'see', name: 'Tower', src: 'osm', lat: 1, lon: 2 }],
      sources: [{ name: 'OpenStreetMap', licence: 'ODbL' }] };
    await render({ code: 'MULTI' });
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('[data-credit-wv]'));
    expect(links.map(a => a.textContent)).toEqual(['Bigcity', 'Bigcity/Harbour']);
    expect(el.querySelectorAll('[data-credit-history]')).toHaveLength(2);
    await render({ code: 'OSMONLY' });
    expect(el.querySelector('[data-things-edited]')).toBeNull();
    expect(el.querySelector('[data-credit-wv]')).toBeNull();
    expect(el.querySelector('[data-things-credit]')!.textContent).toContain('OpenStreetMap contributors');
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

  it('offers "Read more" only on a description that is cut off, and expands it', async () => {
    layout(true);
    await render({ code: 'TST' });
    const b = el.querySelector<HTMLButtonElement>('[data-thing-expand]')!;
    expect(b.getAttribute('aria-expanded')).toBe('false');
    expect(b.textContent!.trim()).toBe('Read more Old Fort');
    const target = document.getElementById(b.getAttribute('aria-controls')!) ?? el.querySelector('#' + b.getAttribute('aria-controls'));
    expect(target).toBe(el.querySelector('.it__t'));
    expect(el.querySelector('.it__t')!.classList.contains('is-open')).toBe(false);
    await click('[data-thing-expand]');
    expect(el.querySelector<HTMLButtonElement>('[data-thing-expand]')!.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('.it__t')!.classList.contains('is-open')).toBe(true);
    // the two rows with a description have a button; the rows without one have none
    expect(el.querySelectorAll('[data-thing-expand]')).toHaveLength(2);
  });

  it('has no "Read more" when the description fits', async () => {
    layout(false);
    await render({ code: 'TST' });
    expect(el.querySelectorAll('.it__t')).toHaveLength(2);
    expect(el.querySelector('[data-thing-expand]')).toBeNull();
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
    const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('[data-credit-wv]')).map(a => a.href);
    expect(links).toEqual(['https://en.wikivoyage.org/wiki/Testville', 'https://fr.wikivoyage.org/wiki/Testville']);   // an English text is shown too
    expect(el.querySelector('[data-things-edited]')!.textContent).toBe('Descriptions abrégées et légèrement modifiées à partir de Wikivoyage.');
    expect(el.querySelector('[data-credit-history]')!.textContent).toBe('historique');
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

  it('sheet variant is a button that fetches nothing until it is opened, then opens a short list', async () => {
    files['LIS'] = THINGS_BIG;
    await render({ code: 'LIS', place: 'Bigville', variant: 'sheet' });
    const tog = el.querySelector<HTMLButtonElement>('[data-things-toggle]')!;
    expect(tog.textContent).toContain('Things to do in Bigville');
    expect(tog.getAttribute('aria-expanded')).toBe('false');
    expect(tog.hasAttribute('aria-controls')).toBe(false);   // nothing to control while closed
    expect(rows()).toHaveLength(0);
    expect(fetched).not.toHaveBeenCalled();
    await click('[data-things-toggle]');
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(el.querySelector<HTMLButtonElement>('[data-things-toggle]')!.getAttribute('aria-expanded')).toBe('true');
    expect(rows()).toHaveLength(5);
    const id = el.querySelector<HTMLButtonElement>('[data-things-toggle]')!.getAttribute('aria-controls')!;
    expect(el.querySelector('#' + id)).not.toBeNull();
  });

  it('sheet variant offers no button for a code that has no file', async () => {
    await render({ code: 'YUL', place: 'Montréal', variant: 'sheet' });
    expect(el.querySelector('[data-things-toggle]')).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
  });
});
