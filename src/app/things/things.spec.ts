import { readdirSync, readFileSync } from 'node:fs';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { setLocale } from '../i18n/locale';
import { DESTINATIONS } from '../data/destinations';
import { THINGS_FIXTURE } from './testing/things-fixture';
import { THINGS_FETCH, ThingsService, decodeThings, hasThingsFile, historyUrl, mapUrl, placeInLanguage, shownItem, thingsUrl, wikivoyageCredits } from './things';

describe('decodeThings', () => {
  it('keeps what is valid and drops the rest', () => {
    const d = decodeThings(THINGS_FIXTURE, 'TST')!;
    expect(d.items.map(i => i.name)).toEqual(['Old Fort', 'Church', 'Boat trip', 'Zoo']);
    expect(d.items[3].url).toBeUndefined();           // http is dropped
    expect(d.items[1].lat).toBeUndefined();
    expect(d.asOf).toBe('2026-12-11');
    expect(d.sources.map(s => s.name)).toEqual(['Wikivoyage', 'Wikivoyage', 'OpenStreetMap']);
  });

  it('is defensive', () => {
    expect(decodeThings(null, 'X')).toBeNull();
    expect(decodeThings({ v: 2, items: [] }, 'X')).toBeNull();
    expect(decodeThings({ v: 1, items: [{ kind: 'eat', name: 'x' }, { kind: 'see' }, 5] }, 'X')).toBeNull();
    const d = decodeThings({ v: 1, items: [{ kind: 'see', name: 'A', lat: 999, lon: 1, url: 'javascript:alert(1)' }], sources: [{ name: 'Evil' }] }, 'X')!;
    expect(d.items[0].lat).toBeUndefined();
    expect(d.items[0].url).toBeUndefined();
    expect(d.sources).toEqual([]);
  });
});

describe('helpers', () => {
  it('builds an OpenStreetMap link', () => {
    expect(mapUrl(12.5, -61.25)).toBe('https://www.openstreetmap.org/?mlat=12.5&mlon=-61.25#map=16/12.5/-61.25');
    expect(thingsUrl('lis')).toBe('data/things/LIS.json');
  });

  it('shows French when there is French, else English with a marker', () => {
    const d = decodeThings(THINGS_FIXTURE, 'TST')!;
    expect(shownItem(d.items[0])).toEqual({ name: 'Old Fort', text: 'A stone fort.', inEnglish: false });
    setLocale('fr');
    expect(shownItem(d.items[0])).toEqual({ name: 'Vieux fort', text: 'Un fort de pierre.', inEnglish: false });
    expect(shownItem(d.items[1])).toEqual({ name: 'Church', text: 'Quiet church.', inEnglish: true });
    expect(shownItem(d.items[2]).inEnglish).toBe(false);   // no text at all: no marker
    setLocale('en');
  });

  it('credits each Wikivoyage article used, with its history for the authors', () => {
    const d = decodeThings(THINGS_FIXTURE, 'TST')!;
    expect(wikivoyageCredits(d).map(c => [c.lang, c.title, c.url, c.history])).toEqual([
      ['en', 'Testville', 'https://en.wikivoyage.org/wiki/Testville', 'https://en.wikivoyage.org/wiki/Testville?action=history'],
    ]);
    setLocale('fr');
    expect(wikivoyageCredits(d).map(c => c.lang)).toEqual(['en', 'fr']);          // English text is shown too
    expect(wikivoyageCredits(d, false).map(c => c.lang)).toEqual(['fr']);          // only French shown
    setLocale('en');
    expect(historyUrl('https://x.example/w/index.php?title=A')).toBe('https://x.example/w/index.php?title=A&action=history');
  });

  it('names the place as the French article does when it is that article', () => {
    const d = decodeThings({ ...THINGS_FIXTURE, sources: [
      { name: 'Wikivoyage', lang: 'en', title: 'Lisbon', url: 'https://en.wikivoyage.org/wiki/Lisbon', licence: 'CC BY-SA 4.0' },
      { name: 'Wikivoyage', lang: 'fr', title: 'Lisbonne', url: 'https://fr.wikivoyage.org/wiki/Lisbonne', licence: 'CC BY-SA 4.0' },
    ] }, 'LIS')!;
    expect(placeInLanguage(d, 'Lisbon')).toBe('Lisbon');
    setLocale('fr');
    expect(placeInLanguage(d, 'Lisbon')).toBe('Lisbonne');
    expect(placeInLanguage(d, 'Somewhere else')).toBe('Somewhere else');
    expect(placeInLanguage(null, 'Lisbon')).toBe('Lisbon');
    setLocale('en');
  });

  it('knows which codes can have a file', () => {
    expect(hasThingsFile('lis')).toBe(true);
    expect(hasThingsFile('SEZ')).toBe(true);
    expect(hasThingsFile('YUL')).toBe(false);
  });
});

describe('ThingsService', () => {
  function service(fetcher: (c: string) => Promise<unknown>): ThingsService {
    TestBed.configureTestingModule({ providers: [{ provide: THINGS_FETCH, useValue: fetcher }] });
    return TestBed.inject(ThingsService);
  }

  it('loads a file once and reads it as a signal', async () => {
    let calls = 0;
    const s = service(async () => { calls++; return THINGS_FIXTURE; });
    expect(s.entry('tst')).toBeUndefined();
    const p = s.ensureLoaded('TST');
    expect(s.entry('TST')).toBe('loading');
    await p;
    await s.ensureLoaded('tst');
    expect(calls).toBe(1);
    expect(s.doc('TST')?.items).toHaveLength(4);
  });

  it('reads a missing or bad file as none, a network failure as error, and retries', async () => {
    let mode: 'null' | 'throw' | 'ok' = 'null';
    const s = service(async () => { if (mode === 'throw') throw new Error('offline'); return mode === 'ok' ? THINGS_FIXTURE : null; });
    await s.ensureLoaded('AAA');
    expect(s.entry('AAA')).toBe('none');
    mode = 'throw';
    await s.ensureLoaded('BBB');
    expect(s.entry('BBB')).toBe('error');
    mode = 'ok';
    await s.ensureLoaded('BBB');            // no automatic retry
    expect(s.entry('BBB')).toBe('error');
    await s.ensureLoaded('BBB', true);
    expect(s.doc('BBB')).not.toBeNull();
  });
});

describe('public/data/things', () => {
  const dir = 'public/data/things';
  const files = readdirSync(dir).filter(f => f.endsWith('.json'));

  it('has a small, valid file per destination', () => {
    expect(files.length).toBeGreaterThan(100);
    for (const f of files) {
      const text = readFileSync(`${dir}/${f}`, 'utf8');
      expect(text.length, f).toBeLessThan(25_000);
      const d = decodeThings(JSON.parse(text), f.slice(0, 3));
      expect(d, f).not.toBeNull();
      expect(JSON.parse(text).code, f).toBe(f.slice(0, 3));
      expect(d!.sources.length, f).toBeGreaterThan(0);
      for (const it of d!.items) expect(it.text?.length ?? 0, f).toBeLessThanOrEqual(222);
    }
  });

  it('files are named after destinations', () => {
    const codes = new Set(DESTINATIONS.map(d => d.code));
    const partners = new Set(['SEZ', 'MRU', 'MLE', 'ZNZ', 'DPS', 'KTM', 'CPT', 'NBO', 'CMB']);
    for (const f of files) expect(codes.has(f.slice(0, 3)) || partners.has(f.slice(0, 3)), f).toBe(true);
  });
});
