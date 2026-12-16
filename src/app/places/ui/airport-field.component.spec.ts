import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { setLocale } from '../../i18n/locale';
import { AIRPORTS_FETCH } from '../airport-index.service';
import { FIXTURE_AIRPORTS_FILE } from '../testing/airports-fixture';
import { AirportChoice, AirportFieldComponent } from './airport-field.component';

let fetches = 0;

function setup(role: 'from' | 'to' = 'to', value: AirportChoice | null = null, fetcher?: () => Promise<unknown>) {
  fetches = 0;
  TestBed.configureTestingModule({
    providers: [{ provide: AIRPORTS_FETCH, useValue: fetcher ?? (async () => { fetches++; return FIXTURE_AIRPORTS_FILE; }) }],
  });
  const fixture = TestBed.createComponent(AirportFieldComponent);
  fixture.componentRef.setInput('role', role);
  fixture.componentRef.setInput('label', 'To');
  fixture.componentRef.setInput('value', value);
  const picked: AirportChoice[] = [];
  fixture.componentInstance.picked.subscribe(c => picked.push(c));
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const input = el.querySelector<HTMLInputElement>('input')!;
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const type = async (text: string) => {
    input.dispatchEvent(new FocusEvent('focus'));
    await settle();
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await settle();
  };
  const key = async (k: string) => {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
    input.dispatchEvent(ev);
    await settle();
    return ev;
  };
  const options = () => Array.from(el.querySelectorAll<HTMLElement>('[role=option]'));
  return { fixture, el, input, type, key, options, picked, settle };
}

beforeEach(() => setLocale('en'));

describe('AirportFieldComponent', () => {
  it('is an ARIA combobox that loads airports on focus and lists matches', async () => {
    const { input, type, options, el } = setup();
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('[role=listbox]')).toBeNull();
    await type('sez');
    expect(fetches).toBe(1);
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-controls')).toBe(el.querySelector('[role=listbox]')!.id);
    expect(options()[0].textContent).toContain('SEZ · Seychelles · Victoria, Seychelles');
    expect(el.querySelector('[role=status]')!.textContent).toContain('suggestion');
  });

  it('lists a country\'s airports and marks Air Canada ones with a text badge', async () => {
    const { type, options } = setup();
    await type('Seychelles');
    expect(options().map(o => o.dataset['code'])).toEqual(['SEZ', 'PRI']);
    await type('lisbon');
    expect(options()[0].textContent).toContain('Air Canada');
    expect(options()[0].textContent).toContain('LIS · Lisbon Humberto Delgado · Lisbon, Portugal');
  });

  it('indents a city group\'s airports under it', async () => {
    const { type, options } = setup();
    await type('montreal');
    expect(options().map(o => o.dataset['code'])).toEqual(['YMQ', 'YUL', 'YHU']);
    expect(options().map(o => o.classList.contains('in'))).toEqual([false, true, true]);
    expect(options()[0].textContent).toContain('all airports');
  });

  it('moves with Down / Up (wrapping), tracks aria-activedescendant, and picks with Enter', async () => {
    const { input, type, key, options, picked } = setup('to');
    await type('seychelles');
    expect(options()[0].getAttribute('aria-selected')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[0].id);
    await key('ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[1].id);
    await key('ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[0].id);
    await key('ArrowUp');
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[1].id);
    const enter = await key('Enter');
    expect(enter.defaultPrevented).toBe(true);
    expect(picked).toEqual([{ code: 'PRI', label: 'PRI · Praslin' }]);
    expect(input.value).toBe('PRI · Praslin');
    expect(options()).toEqual([]);
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('Enter picks the first row when typing; a click picks a row too', async () => {
    const a = setup('to');
    await a.type('lis');
    await a.key('Enter');
    expect(a.picked).toEqual([{ code: 'LIS', label: 'LIS · Lisbon' }]);
    TestBed.resetTestingModule();
    const b = setup('to');
    await b.type('seychelles');
    b.options()[1].click();
    await b.settle();
    expect(b.picked).toEqual([{ code: 'PRI', label: 'PRI · Praslin' }]);
  });

  it('Escape closes the list and puts the held airport back; Enter then does nothing', async () => {
    const held = { code: 'YUL', label: 'YUL · Montréal' };
    const { input, type, key, options, picked } = setup('from', held);
    expect(input.value).toBe('YUL · Montréal');
    await type('lisb');
    expect(options().length).toBe(1);
    const esc = await key('Escape');
    expect(esc.defaultPrevented).toBe(true);
    expect(options()).toEqual([]);
    expect(input.value).toBe('YUL · Montréal');
    await key('Enter');
    expect(picked).toEqual([]);
  });

  it('ArrowDown with nothing typed neither opens a list nor throws', async () => {
    const { input, key, options } = setup();
    const ev = await key('ArrowDown');
    expect(ev.defaultPrevented).toBe(false);
    expect(options()).toEqual([]);
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('a group chosen as To resolves to its Air Canada airport but shows the city', async () => {
    const { type, key, picked } = setup('to');
    await type('london');
    await key('Enter');
    expect(picked).toEqual([{ code: 'LHR', label: 'LON · London' }]);
  });

  it('says so when nothing matches', async () => {
    const { el, type } = setup();
    await type('qqqqq');
    expect(el.querySelector('[data-airport-none]')!.textContent).toContain('No airport found');
  });

  it('follows the held value (a swap) and French names', async () => {
    const { fixture, input, settle, type, options } = setup('from', { code: 'YUL', label: 'YUL · Montréal' });
    fixture.componentRef.setInput('value', { code: 'LIS', label: 'LIS · Lisbonne' });
    await settle();
    expect(input.value).toBe('LIS · Lisbonne');
    setLocale('fr');
    await type('japon');
    expect(options().length).toBe(3);
  });

  it('keeps working on Air Canada airports when airports.json cannot load', async () => {
    const { type, options, el } = setup('to', null, async () => { throw new Error('offline'); });
    await type('lisbon');
    await new Promise(r => setTimeout(r));
    await type('lisbon');
    expect(options().map(o => o.dataset['code'])).toEqual(['LIS']);
    expect(el.querySelector('[data-airport-none]')).toBeNull();
    expect(el.querySelector('[data-airport-offline]')!.textContent).toContain('Full airport list unavailable offline');
    vi.restoreAllMocks();
  });

  it('after a failed load it fetches once per focus, not per keystroke, and keeps the fallback rows during the retry', async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    let gate: Promise<void> | null = null;
    const fetcher = async () => {
      calls++;
      if (gate) await gate;
      throw new Error('offline');
    };
    const { type, options, input, settle } = setup('to', null, fetcher);
    await type('lisbon');
    await new Promise(r => setTimeout(r));
    await settle();
    expect(calls).toBe(1);
    for (const text of ['lisbo', 'lisb', 'lisbon']) {
      input.value = text;
      input.dispatchEvent(new Event('input'));
      await settle();
    }
    expect(calls).toBe(1);
    // A new focus retries; while it runs the Air Canada rows stay.
    gate = new Promise<void>(r => { release = r; });
    input.dispatchEvent(new FocusEvent('focus'));
    await settle();
    expect(calls).toBe(2);
    expect(options().map(o => o.dataset['code'])).toEqual(['LIS']);
    release();
    await new Promise(r => setTimeout(r));
  });

  it('a typed exact code is kept when the field loses focus; so is the only suggestion; an ambiguous text is put back', async () => {
    const a = setup('to');
    await a.type('lhr');
    a.input.dispatchEvent(new FocusEvent('blur'));
    await a.settle();
    expect(a.picked).toEqual([{ code: 'LHR', label: 'LHR · London' }]);
    TestBed.resetTestingModule();
    const b = setup('to');
    await b.type('lisbonne');
    b.input.dispatchEvent(new FocusEvent('blur'));
    await b.settle();
    expect(b.picked).toEqual([{ code: 'LIS', label: 'LIS · Lisbon' }]);
    TestBed.resetTestingModule();
    const c = setup('to', { code: 'YUL', label: 'YUL · Montréal' });
    await c.type('seychelles');
    c.input.dispatchEvent(new FocusEvent('blur'));
    await c.settle();
    expect(c.picked).toEqual([]);
    expect(c.input.value).toBe('YUL · Montréal');
  });

  it('points aria-controls at the list only while it exists, and keeps the badge apart from the text', async () => {
    const { input, type, el, options } = setup();
    expect(input.hasAttribute('aria-controls')).toBe(false);
    await type('lisbon');
    expect(input.getAttribute('aria-controls')).toBe(el.querySelector('[role=listbox]')!.id);
    expect(options()[0].textContent).toMatch(/Portugal\. Air Canada$/);
    await type('qqqqq');
    expect(input.hasAttribute('aria-controls')).toBe(false);
  });
});
