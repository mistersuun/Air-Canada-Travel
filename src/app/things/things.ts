import { Injectable, InjectionToken, inject, signal } from '@angular/core';
import { DESTINATIONS } from '../data/destinations';
import { locale } from '../i18n/locale';
import { fetchWithTimeout, isAbortError } from '../utils/fetch-timeout';

/**
 * Things to do for a destination, from public/data/things/<CODE>.json (built by
 * scripts/build-things.py from Wikivoyage, CC BY-SA 4.0, and OpenStreetMap, ODbL).
 * Facts only: names, the sentence Wikivoyage wrote (credited), coordinates, the
 * official site. No ratings, no ranking of our own. One small file per
 * destination, fetched when its card is shown (lazy service-worker group, so it
 * works offline after the first view). Nothing about the person is sent.
 */
export type ThingKind = 'see' | 'do';

export interface ThingItem {
  kind: ThingKind;
  name: string;
  nameFr?: string;
  text?: string;
  textFr?: string;
  lat?: number;
  lon?: number;
  /** https only. */
  url?: string;
  wikidata?: string;
  src: 'wikivoyage' | 'osm';
}

export interface ThingSource {
  name: 'Wikivoyage' | 'OpenStreetMap';
  lang?: 'en' | 'fr';
  title?: string;
  url?: string;
  revid?: number;
  licence: string;
}

export interface ThingsDoc {
  code: string;
  asOf: string | null;
  items: readonly ThingItem[];
  sources: readonly ThingSource[];
}

export const WIKIVOYAGE_URL = 'https://www.wikivoyage.org/';
export const CC_BY_SA_URL = 'https://creativecommons.org/licenses/by-sa/4.0/';
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';
export const ODBL_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';

const rec = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const str = (v: unknown, max = 400): string | undefined => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined);
const httpsUrl = (v: unknown): string | undefined => {
  const s = str(v, 300);
  return s && /^https:\/\/[^\s<>"]+$/i.test(s) ? s : undefined;
};

/** Decodes a file; null when the shape is wrong or nothing usable is in it (never throws). */
export function decodeThings(raw: unknown, code: string): ThingsDoc | null {
  const f = rec(raw);
  if (!f || f['v'] !== 1 || !Array.isArray(f['items'])) return null;
  const items: ThingItem[] = [];
  for (const r of f['items']) {
    const o = rec(r);
    const name = o && str(o['name'], 120);
    const kind = o?.['kind'];
    if (!o || !name || (kind !== 'see' && kind !== 'do')) continue;
    const lat = typeof o['lat'] === 'number' && Math.abs(o['lat']) <= 90 ? o['lat'] : undefined;
    const lon = typeof o['lon'] === 'number' && Math.abs(o['lon']) <= 180 ? o['lon'] : undefined;
    items.push({
      kind, name,
      nameFr: str(o['nameFr'], 120), text: str(o['text']), textFr: str(o['textFr']),
      ...(lat !== undefined && lon !== undefined ? { lat, lon } : {}),
      url: httpsUrl(o['url']),
      wikidata: typeof o['wikidata'] === 'string' && /^Q\d+$/.test(o['wikidata']) ? o['wikidata'] : undefined,
      src: o['src'] === 'osm' ? 'osm' : 'wikivoyage',
    });
  }
  if (!items.length) return null;
  const sources: ThingSource[] = [];
  if (Array.isArray(f['sources'])) {
    for (const r of f['sources']) {
      const o = rec(r);
      if (!o || (o['name'] !== 'Wikivoyage' && o['name'] !== 'OpenStreetMap')) continue;
      sources.push({
        name: o['name'],
        lang: o['lang'] === 'fr' ? 'fr' : o['lang'] === 'en' ? 'en' : undefined,
        title: str(o['title'], 160), url: httpsUrl(o['url']),
        revid: typeof o['revid'] === 'number' ? o['revid'] : undefined,
        licence: str(o['licence'], 40) ?? (o['name'] === 'Wikivoyage' ? 'CC BY-SA 4.0' : 'ODbL'),
      });
    }
  }
  const asOf = typeof f['asOf'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f['asOf']) ? f['asOf'] : null;
  return { code, asOf, items, sources };
}

/** OpenStreetMap link centred on a place (a plain link: nothing is sent until the person taps it). */
export function mapUrl(lat: number, lon: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
}

/** The name and text to show in the UI language; `inEnglish` is true when French is shown with English text. */
export function shownItem(it: ThingItem): { name: string; text: string; inEnglish: boolean } {
  const fr = locale() === 'fr';
  return {
    name: (fr && it.nameFr) || it.name,
    text: (fr && it.textFr) || it.text || '',
    inEnglish: fr && !!it.text && !it.textFr,
  };
}

export interface WikivoyageCredit {
  lang: 'en' | 'fr';
  title: string;
  url: string;
  /** The article's page history, where its authors are listed (CC BY-SA 4.0 attribution). */
  history: string;
  licence: string;
}

/** `?action=history` of a Wikivoyage article URL. */
export function historyUrl(url: string): string {
  return url + (url.includes('?') ? '&' : '?') + 'action=history';
}

/**
 * The Wikivoyage articles to credit for what is shown: every English article the file lists (the names and any
 * English text come from them) and, in French, every French article too. In French, English articles are credited
 * only while an English description is still shown (`englishShown`).
 */
export function wikivoyageCredits(doc: ThingsDoc, englishShown = true): WikivoyageCredit[] {
  const fr = locale() === 'fr';
  const out: WikivoyageCredit[] = [];
  for (const s of doc.sources) {
    if (s.name !== 'Wikivoyage' || !s.url) continue;
    const lang = s.lang === 'fr' ? 'fr' : 'en';
    if (lang === 'fr' && !fr) continue;
    if (lang === 'en' && fr && !englishShown && doc.sources.some(x => x.name === 'Wikivoyage' && x.lang === 'fr')) continue;
    out.push({ lang, title: s.title ?? s.url, url: s.url, history: historyUrl(s.url), licence: s.licence });
  }
  return out;
}

/** True when the file has a Wikivoyage item (so the "shortened and edited" notice applies). */
export function hasWikivoyageItems(doc: ThingsDoc): boolean {
  return doc.items.some(i => i.src === 'wikivoyage');
}

const stripArticleTitle = (title: string): string => title.split('/')[0].replace(/\s*\(.*\)\s*$/, '').trim();
const plain = (v: string): string => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The place name for the heading: in French, the French Wikivoyage title of the article when `place` is the English
 * name of that same article (Lisbon -> Lisbonne), else `place` as given (the app's own French names, such as
 * airportDisplayName, are passed in by the pages that have them).
 */
export function placeInLanguage(doc: ThingsDoc | null, place: string): string {
  if (!doc || !place || locale() !== 'fr') return place;
  const wv = doc.sources.filter(s => s.name === 'Wikivoyage' && s.title);
  const en = wv.find(s => s.lang === 'en');
  const fr = wv.find(s => s.lang === 'fr');
  return en && fr && plain(stripArticleTitle(en.title!)) === plain(place) ? stripArticleTitle(fr.title!) || place : place;
}

/** Whether a file can exist for a code (so a card may offer to load it). */
export function hasThingsFile(code: string): boolean {
  return HAS_FILE.has(code.toUpperCase());
}

export function thingsUrl(code: string): string {
  return `data/things/${code.toUpperCase()}.json`;
}

/** Partner-flight airports that have a file too (hubs and other airports have none, so no request is made for them). */
const PARTNER_CODES = ['SEZ', 'MRU', 'MLE', 'ZNZ', 'DPS', 'KTM', 'CPT', 'NBO', 'CMB'];
const HAS_FILE = new Set<string>([...DESTINATIONS.map(d => d.code), ...PARTNER_CODES]);

/** Fetches one destination's file. Resolves null on a 404 or bad JSON; rejects on a network error or 5xx. Specs replace it. */
export const THINGS_FETCH = new InjectionToken<(code: string) => Promise<unknown>>('THINGS_FETCH', {
  providedIn: 'root',
  factory: () => async (code: string) => {
    if (!HAS_FILE.has(code.toUpperCase())) return null;   // no file, so no request (and no 404 in the console)
    const res = await fetchWithTimeout(thingsUrl(code));
    if (!res.ok) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (res.status >= 500 || offline) throw new Error(`things/${code}.json: HTTP ${res.status}`);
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

export type ThingsEntry = ThingsDoc | 'none' | 'error' | 'loading';

/** Loads each destination's file once, on first use (never at startup). A missing file reads as 'none'. */
@Injectable({ providedIn: 'root' })
export class ThingsService {
  private readonly fetcher = inject(THINGS_FETCH);
  private readonly entries = signal<ReadonlyMap<string, ThingsEntry>>(new Map());
  private readonly pending = new Map<string, Promise<void>>();

  /** The state for a code (a signal read); undefined before anything asked for it. */
  entry(code: string | null | undefined): ThingsEntry | undefined {
    return code ? this.entries().get(code.toUpperCase()) : undefined;
  }

  /** The file once loaded, else null. */
  doc(code: string | null | undefined): ThingsDoc | null {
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
        this.set(key, (raw === null ? null : decodeThings(raw, key)) ?? 'none');
      } catch {
        this.set(key, 'error');
      }
    })().finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  }

  private set(key: string, e: ThingsEntry): void {
    this.entries.update(m => new Map(m).set(key, e));
  }
}
