import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { setLocale } from '../i18n/locale';
import { FESTIVALS_FIXTURE } from './testing/festivals-fixture';
import { THINGS_FIXTURE } from '../things/testing/things-fixture';
import { decodeThings } from '../things/things';
import {
  FESTIVALS_FETCH, FestivalsService, beyondDatedHorizon, categoryKey, datedInRange, decodeFestivals, duringRange, festivalLink, festivalsUrl, monthsOfRange,
  shownName, sortRecurring, wikivoyageEventsLink,
} from './festivals';

const doc = () => decodeFestivals(FESTIVALS_FIXTURE, 'TST')!;

describe('decodeFestivals', () => {
  it('keeps what is valid', () => {
    const d = doc();
    expect(d.recurring.map(f => f.id)).toEqual(['Q1', 'Q2', 'Q3']);
    expect(d.recurring[2].month).toBeNull();
    expect(d.dated.map(e => e.end)).toEqual(['2027-01-12', null]);
    expect(d.sources.map(s => s.id)).toEqual(['wikidata', 'paris']);
    expect(d.generatedAt).toBe('2026-12-16');
    expect(d.datedUntil).toBe('2027-06-17');
  });

  it('is defensive', () => {
    expect(decodeFestivals(null, 'X')).toBeNull();
    expect(decodeFestivals({ v: 2, recurring: [] }, 'X')).toBeNull();
    expect(decodeFestivals({ v: 1, recurring: [{ id: 'Q1' }, 5], dated: [] }, 'X')).toBeNull();
    const d = decodeFestivals({
      v: 1, sources: [{ id: 'evil' }],
      recurring: [{ id: 'Q9', name: { en: 'A', fr: null }, month: 13, url: 'javascript:alert(1)', wikipedia: 'http://plain.example' }],
      dated: [{ id: 'p', name: { en: 'B' }, start: '2027-02-01', end: '2027-01-01', url: 'http://x.example' }, { id: 'q', name: { en: 'C' }, start: 'soon', url: 'https://x.example' }],
    }, 'X')!;
    expect(d.recurring[0].month).toBeNull();
    expect(d.recurring[0].url).toBeNull();
    expect(d.recurring[0].wikipedia).toBeNull();
    expect(d.dated).toEqual([]);
    expect(d.sources).toEqual([]);
  });
});

describe('ranges', () => {
  it('lists the months a range touches', () => {
    expect([...monthsOfRange('2027-01-28', '2027-02-03')]).toEqual([1, 2]);
    expect([...monthsOfRange('2026-12-30', '2027-01-02')]).toEqual([12, 1]);
    expect([...monthsOfRange('2027-07-01', '2027-07-01')]).toEqual([7]);
    expect(monthsOfRange('', '').size).toBe(0);
    expect(monthsOfRange('2027-02-03', '2027-01-01').size).toBe(0);
  });

  it('puts festivals during the dates first and never marks an unknown month', () => {
    const d = doc();
    const months = monthsOfRange('2027-01-05', '2027-01-12');
    expect(sortRecurring(d.recurring, months).map(f => f.id)).toEqual(['Q2', 'Q1', 'Q3']);
    expect(d.recurring.map(f => duringRange(f, months))).toEqual([false, true, false]);
    expect(sortRecurring(d.recurring, new Set()).map(f => f.id)).toEqual(['Q1', 'Q2', 'Q3']);
  });

  it('filters dated events to the range, or to the ones not over', () => {
    const d = doc();
    expect(datedInRange(d.dated, '2027-01-11', '2027-01-20', '2026-12-16').map(e => e.id)).toEqual(['paris:1']);
    expect(datedInRange(d.dated, '2027-01-13', '2027-03-01', '2026-12-16')).toEqual([]);
    expect(datedInRange(d.dated, '2027-03-05', '2027-03-05', '2026-12-16').map(e => e.id)).toEqual(['paris:2']);
    expect(datedInRange(d.dated, '', '', '2027-02-01').map(e => e.id)).toEqual(['paris:2']);
  });
});

describe('dated horizon', () => {
  it('uses the file value, else six months after the build date, and is null without dated events', () => {
    expect(doc().datedUntil).toBe('2027-06-17');
    const { datedUntil: _u, ...old } = FESTIVALS_FIXTURE;
    expect(decodeFestivals({ ...old, generatedAt: '2026-12-20T05:20:00Z' }, 'X')!.datedUntil).toBe('2027-06-21');
    expect(decodeFestivals({ ...FESTIVALS_FIXTURE, dated: [] }, 'X')!.datedUntil).toBeNull();
  });

  it('is beyond only when the dates end after it', () => {
    const d = doc();
    expect(beyondDatedHorizon(d, '2027-06-17')).toBe(false);
    expect(beyondDatedHorizon(d, '2027-06-18')).toBe(true);
    expect(beyondDatedHorizon(d, '')).toBe(false);
  });
});

describe('names, links and kinds', () => {
  it('names a festival in the language, else the other one with a flag', () => {
    const [jazz, lights] = doc().recurring;
    expect(shownName(jazz.name)).toEqual({ name: 'Harbour Jazz Festival', other: false });
    expect(shownName(lights.name)).toEqual({ name: 'Winter Lights', other: false });
    setLocale('fr');
    expect(shownName(jazz.name)).toEqual({ name: 'Festival de jazz du port', other: false });
    expect(shownName(lights.name)).toEqual({ name: 'Winter Lights', other: true });
    expect(shownName(doc().dated[0].name)).toEqual({ name: 'Salon du livre', other: false });
    setLocale('en');
    expect(shownName(doc().dated[0].name)).toEqual({ name: 'Salon du livre', other: true });
  });

  it('links the official site, else Wikipedia, else Wikidata', () => {
    const [jazz, lights, film] = doc().recurring;
    expect(festivalLink(jazz)).toBe('https://jazz.example/');
    expect(festivalLink(lights)).toBe('https://en.wikipedia.org/wiki/Winter_Lights');
    expect(festivalLink(film)).toBe('https://www.wikidata.org/wiki/Q3');
  });

  it('groups a few kinds and leaves the rest untagged', () => {
    expect(categoryKey('jazz festival')).toBe('music');
    expect(categoryKey('film festival')).toBe('film');
    expect(categoryKey('wine festival')).toBe('food');
    expect(categoryKey('comedy festival')).toBe('arts');
    expect(categoryKey('matsuri')).toBeNull();
    expect(categoryKey('folk festival')).toBeNull();   // a Volksfest is a fair, not music
    expect(categoryKey('folk music festival')).toBe('music');
    expect(categoryKey(null)).toBeNull();
  });

  it('links the Wikivoyage festivals section only when the things file has the article', () => {
    const things = decodeThings(THINGS_FIXTURE, 'TST');
    expect(wikivoyageEventsLink(things)).toBe('https://en.wikivoyage.org/wiki/Testville#Festivals_and_events');
    setLocale('fr');
    expect(wikivoyageEventsLink(things)).toBe('https://fr.wikivoyage.org/wiki/Testville');
    setLocale('en');
    expect(wikivoyageEventsLink(null)).toBeNull();
    expect(wikivoyageEventsLink(decodeThings({ ...THINGS_FIXTURE, sources: [{ name: 'OpenStreetMap', licence: 'ODbL' }] }, 'TST'))).toBeNull();
  });

  it('builds the file URL', () => {
    expect(festivalsUrl('lis')).toBe('data/events/LIS.json');
  });
});

describe('FestivalsService', () => {
  function service(fetcher: (c: string) => Promise<unknown>): FestivalsService {
    TestBed.configureTestingModule({ providers: [{ provide: FESTIVALS_FETCH, useValue: fetcher }] });
    return TestBed.inject(FestivalsService);
  }

  it('loads a file once, and reads a missing one as none', async () => {
    let calls = 0;
    const svc = service(async c => { calls++; return c === 'TST' ? FESTIVALS_FIXTURE : null; });
    await Promise.all([svc.ensureLoaded('tst'), svc.ensureLoaded('TST')]);
    await svc.ensureLoaded('TST');
    expect(calls).toBe(1);
    expect(svc.doc('TST')?.recurring.length).toBe(3);
    await svc.ensureLoaded('NOP');
    expect(svc.entry('NOP')).toBe('none');
  });

  it('records an error and retries only when asked', async () => {
    let calls = 0;
    const svc = service(async () => { calls++; throw new Error('offline'); });
    await svc.ensureLoaded('TST');
    await svc.ensureLoaded('TST');
    expect(svc.entry('TST')).toBe('error');
    expect(calls).toBe(1);
    await svc.ensureLoaded('TST', true);
    expect(calls).toBe(2);
  });
});
