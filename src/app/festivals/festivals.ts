import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import { locale } from '../i18n/locale';
import { hasThingsFile, type ThingsDoc } from '../things/things';
import { fetchWithTimeout, isAbortError } from '../utils/fetch-timeout';
import { isDateKey } from '../utils/time';

/**
 * Festivals and events for a destination, from public/data/events/<CODE>.json (built by
 * scripts/build-events.py): recurring festivals from Wikidata (CC0), found by coordinates, and for
 * Paris dated events from "Que faire à Paris" (ODbL). Facts only: a name, the month when a source
 * states it (never guessed), a link. One small file per destination, fetched when its card is shown
 * (lazy service-worker group, so it works offline after the first view). Nothing about the person is sent.
 */
export interface Bilingual { en: string | null; fr: string | null }

export interface RecurringFestival {
  id: string;
  name: Bilingual;
  /** 1 to 12, or null when no source states it. */
  month: number | null;
  category: string | null;
  /** Official site, https only. */
  url: string | null;
  wikipedia: string | null;
  wikipediaFr: string | null;
}

export interface DatedEvent {
  id: string;
  name: Bilingual;
  start: string;
  end: string | null;
  venue: string | null;
  category: string | null;
  url: string;
}

export interface FestivalSource { id: 'wikidata' | 'paris' }

export interface FestivalsDoc {
  code: string;
  generatedAt: string | null;
  /** Last day the dated list covers (date key), from the file or six months after generatedAt; null when there are no dated events. */
  datedUntil: string | null;
  sources: readonly FestivalSource[];
  recurring: readonly RecurringFestival[];
  dated: readonly DatedEvent[];
}

export const WIKIDATA_URL = 'https://www.wikidata.org/';
export const CC0_URL = 'https://creativecommons.org/publicdomain/zero/1.0/';
export const PARIS_DATA_URL = 'https://opendata.paris.fr/explore/dataset/que-faire-a-paris-/';
export const ODBL_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';

const rec = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const str = (v: unknown, max = 300): string | null => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);
const https = (v: unknown): string | null => {
  const s = str(v);
  return s && /^https:\/\/[^\s<>"]+$/i.test(s) ? s : null;
};
const bilingual = (v: unknown): Bilingual | null => {
  const r = rec(v);
  const en = str(r?.['en']);
  const fr = str(r?.['fr']);
  return en || fr ? { en, fr } : null;
};

function decodeRecurring(v: unknown): RecurringFestival | null {
  const r = rec(v);
  const id = str(r?.['id'], 20);
  const name = bilingual(r?.['name']);
  if (!r || !id || !name) return null;
  const m = r['month'];
  return {
    id, name,
    month: typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= 12 ? m : null,
    category: str(r['category'], 60),
    url: https(r['url']), wikipedia: https(r['wikipedia']), wikipediaFr: https(r['wikipediaFr']),
  };
}

function decodeDated(v: unknown): DatedEvent | null {
  const r = rec(v);
  const id = str(r?.['id'], 40);
  const name = bilingual(r?.['name']);
  const start = r?.['start'];
  const end = r?.['end'];
  const url = https(r?.['url']);
  if (!r || !id || !name || !url || !isDateKey(start)) return null;
  return {
    id, name, start, end: isDateKey(end) && end >= start ? end : null,
    venue: str(r['venue'], 120), category: str(r['category'], 60), url,
  };
}

/** Days of dated events a file holds (scripts/build-events.py HORIZON_DAYS): the fallback for a file without datedUntil. */
const DATED_HORIZON_DAYS = 183;

function addDays(key: string, n: number): string {
  const d = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)) + n));
  return d.toISOString().slice(0, 10);
}

/** Whether a trip's last day is after the dates the dated list covers (so "nothing listed" would not be a fact). */
export function beyondDatedHorizon(doc: FestivalsDoc, to: string | null | undefined): boolean {
  return !!doc.datedUntil && isDateKey(to) && to > doc.datedUntil;
}

/** Decodes a file; null when the shape is wrong or nothing usable is in it (never throws). */
export function decodeFestivals(raw: unknown, code: string): FestivalsDoc | null {
  const r = rec(raw);
  if (!r || r['v'] !== 1) return null;
  const list = (k: string): unknown[] => (Array.isArray(r[k]) ? r[k] as unknown[] : []);
  const recurring = list('recurring').map(decodeRecurring).filter((x): x is RecurringFestival => !!x);
  const dated = list('dated').map(decodeDated).filter((x): x is DatedEvent => !!x);
  if (!recurring.length && !dated.length) return null;
  const sources = list('sources').flatMap((s): FestivalSource[] => {
    const id = rec(s)?.['id'];
    return id === 'wikidata' || id === 'paris' ? [{ id }] : [];
  });
  const gen = str(r['generatedAt'], 40);
  const generatedAt = gen && isDateKey(gen.slice(0, 10)) ? gen.slice(0, 10) : null;
  const until = r['datedUntil'];
  const datedUntil = !dated.length ? null : isDateKey(until) ? until : generatedAt ? addDays(generatedAt, DATED_HORIZON_DAYS) : null;
  return { code, generatedAt, datedUntil, sources, recurring, dated };
}

/** Months (1 to 12) a range of date keys touches; empty when the range is unknown or reversed. */
export function monthsOfRange(from: string | null | undefined, to: string | null | undefined): ReadonlySet<number> {
  const out = new Set<number>();
  if (!isDateKey(from) || !isDateKey(to) || to < from) return out;
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  const endIdx = Number(to.slice(0, 4)) * 12 + Number(to.slice(5, 7));
  for (let i = 0; i < 24 && y * 12 + m <= endIdx; i++) {
    out.add(m);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

/** Whether a festival's month is in the months of the range (false when either is unknown). */
export function duringRange(f: RecurringFestival, months: ReadonlySet<number>): boolean {
  return f.month !== null && months.has(f.month);
}

/** Festivals whose month is one of the range's months first, then the rest in file order (most-linked first). */
export function sortRecurring(list: readonly RecurringFestival[], months: ReadonlySet<number>): RecurringFestival[] {
  const during = list.filter(f => duringRange(f, months));
  return [...during, ...list.filter(f => !duringRange(f, months))];
}

/** Dated events that overlap the range; with no known range, the ones not over by `today`. */
export function datedInRange(list: readonly DatedEvent[], from: string | null | undefined, to: string | null | undefined, today: string): DatedEvent[] {
  const known = isDateKey(from) && isDateKey(to) && to >= from;
  return list.filter(e => {
    const end = e.end ?? e.start;
    return known ? e.start <= to! && end >= from! : end >= today;
  });
}

/** A name in the UI language, falling back to the other one; `other` is true when the shown name is not in the UI language. */
export function shownName(n: Bilingual): { name: string; other: boolean } {
  const want = locale();
  const mine = n[want];
  if (mine) return { name: mine, other: false };
  return { name: (want === 'fr' ? n.en : n.fr) ?? '', other: true };
}

/** Broad kind of a festival from its Wikidata type label, for a small tag. Null when it is none of these. */
export function categoryKey(category: string | null): 'music' | 'film' | 'arts' | 'food' | null {
  const c = (category ?? '').toLowerCase();
  if (/music|jazz|rock|concert|blues|opera/.test(c)) return 'music';   // "folk festival" is a fair; only "folk music" is music
  if (/film|cinema|movie/.test(c)) return 'film';
  if (/food|wine|beer|culinary|gastronom/.test(c)) return 'food';
  if (/art|theat|dance|comedy|literar|book|fashion|photo/.test(c)) return 'arts';
  return null;
}

/** The link for a festival: its official site, else its Wikipedia article (French one in French), else Wikidata. */
export function festivalLink(f: RecurringFestival): string {
  if (f.url) return f.url;
  const wiki = locale() === 'fr' ? f.wikipediaFr ?? f.wikipedia : f.wikipedia;
  return wiki ?? `https://www.wikidata.org/wiki/${f.id}`;
}

/**
 * The destination's Wikivoyage article, as a link-out to its festivals section, only when the things file
 * already carries the article URL. The French article (no anchor: its section names vary) in French.
 */
export function wikivoyageEventsLink(things: ThingsDoc | null): string | null {
  const wv = (things?.sources ?? []).filter(s => s.name === 'Wikivoyage' && s.url && /^https:\/\/[a-z]+\.wikivoyage\.org\//.test(s.url));
  const fr = locale() === 'fr' ? wv.find(s => s.lang === 'fr') : undefined;
  if (fr) return fr.url!;
  const en = wv.find(s => s.lang !== 'fr');
  return en ? `${en.url}#Festivals_and_events` : null;
}

export function festivalsUrl(code: string): string {
  return `data/events/${code.toUpperCase()}.json`;
}

/** Fetches one destination's file. Resolves null on a 404 or bad JSON; rejects on a network error or 5xx. Specs replace it. */
export const FESTIVALS_FETCH = new InjectionToken<(code: string) => Promise<unknown>>('FESTIVALS_FETCH', {
  providedIn: 'root',
  factory: () => async (code: string) => {
    if (!hasThingsFile(code)) return null;   // same destination list as Things to do: no file, so no request
    const res = await fetchWithTimeout(festivalsUrl(code));
    if (!res.ok) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (res.status >= 500 || offline) throw new Error(`events/${code}.json: HTTP ${res.status}`);
      return null;
    }
    try {
      return await res.json();
    } catch (err) {
      if (isAbortError(err)) throw err;
      return null;
    }
  },
});

export type FestivalsEntry = FestivalsDoc | 'none' | 'error' | 'loading';

/** Loads each destination's file once, on first use (never at startup). A missing file reads as 'none'. */
@Injectable({ providedIn: 'root' })
export class FestivalsService {
  private readonly fetcher = inject(FESTIVALS_FETCH);
  private readonly entries = signal<ReadonlyMap<string, FestivalsEntry>>(new Map());
  private readonly pending = new Map<string, Promise<void>>();

  entry(code: string | null | undefined): FestivalsEntry | undefined {
    return code ? this.entries().get(code.toUpperCase()) : undefined;
  }

  doc(code: string | null | undefined): FestivalsDoc | null {
    const e = this.entry(code);
    return e && typeof e === 'object' ? e : null;
  }

  ensureLoaded(code: string, retry = false): Promise<void> {
    const key = code.toUpperCase();
    const cur = this.entries().get(key);
    if (cur && cur !== 'error') return this.pending.get(key) ?? Promise.resolve();
    if (cur === 'error' && !retry) return Promise.resolve();
    this.set(key, 'loading');
    const p = (async () => {
      try {
        const raw = await this.fetcher(key);
        this.set(key, (raw === null ? null : decodeFestivals(raw, key)) ?? 'none');
      } catch {
        this.set(key, 'error');
      }
    })().finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  }

  private set(key: string, e: FestivalsEntry): void {
    this.entries.update(m => new Map(m).set(key, e));
  }
}
