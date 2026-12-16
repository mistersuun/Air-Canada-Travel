import { DestroyRef, DOCUMENT, Injectable, InjectionToken, computed, inject, signal } from '@angular/core';
import { AIRPORTS_URL, AirportIndex, SearchRow, decodeAirports, fallbackAirports, searchAirports } from './airport-search';
import { FETCH_TIMEOUT_BIG_MS, fetchWithTimeout } from '../utils/fetch-timeout';

/** Fetches airports.json; specs replace it. */
export const AIRPORTS_FETCH = new InjectionToken<() => Promise<unknown>>('AIRPORTS_FETCH', {
  providedIn: 'root',
  factory: () => async () => {
    const res = await fetchWithTimeout(AIRPORTS_URL, {}, FETCH_TIMEOUT_BIG_MS);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },
});

export type AirportIndexStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Lazy airport index for the From / To fields. Nothing is fetched until the
 * first ensureLoaded() (focusing a field); the service worker caches the file
 * lazily. When the file is missing or broken, status is 'error' and the search
 * still offers Air Canada's own airports.
 */
@Injectable({ providedIn: 'root' })
export class AirportIndexService {
  private readonly fetcher = inject(AIRPORTS_FETCH);
  private readonly statusSig = signal<AirportIndexStatus>('idle');
  private readonly indexSig = signal<AirportIndex | null>(null);
  private pending: Promise<boolean> | null = null;
  private fallback: AirportIndex | null = null;
  /** A load has failed and the full list has not arrived since: Air Canada's own airports stay on offer, also while a retry runs. */
  private readonly failedSig = signal(false);

  constructor() {
    const win = inject(DOCUMENT).defaultView;
    if (win) {
      const onOnline = () => { if (this.failedSig()) void this.ensureLoaded(true); };
      win.addEventListener('online', onOnline);
      inject(DestroyRef).onDestroy(() => win.removeEventListener('online', onOnline));
    }
  }

  readonly status = this.statusSig.asReadonly();
  /** The loaded index, or null until then. */
  readonly index = this.indexSig.asReadonly();
  /** True while only Air Canada's airports are on offer because the full list could not be loaded. */
  readonly offline = computed(() => this.failedSig() && !this.indexSig());

  /**
   * Loads the index once; resolves true when ready. Never rejects. After a
   * failure it does not fetch again on every call (every keystroke asks): the
   * caller passes `retry` once per focus, and the browser's 'online' event retries too.
   */
  ensureLoaded(retry = false): Promise<boolean> {
    if (this.indexSig()) return Promise.resolve(true);
    if (this.failedSig() && !retry && !this.pending) return Promise.resolve(false);
    this.pending ??= (async () => {
      this.statusSig.set('loading');
      try {
        const idx = decodeAirports(await this.fetcher());
        if (!idx) throw new Error('bad airports.json');
        this.indexSig.set(idx);
        this.failedSig.set(false);
        this.statusSig.set('ready');
        return true;
      } catch {
        this.failedSig.set(true);
        this.statusSig.set('error');
        return false;
      } finally {
        this.pending = null;
      }
    })();
    return this.pending;
  }

  /** The loaded index, or Air Canada's airports alone when it could not load. Reactive. */
  private current(): AirportIndex | null {
    return this.indexSig() ?? (this.failedSig() ? (this.fallback ??= fallbackAirports()) : null);
  }

  /** Matching rows (empty until loaded). Reactive. */
  search(q: string, limit = 8): SearchRow[] {
    return searchAirports(this.current(), q, limit);
  }

  /** Position of an airport, when known. */
  position(code: string): { lat: number; lng: number } | null {
    const a = this.current()?.byCode.get(code);
    return a ? { lat: a.lat, lng: a.lng } : null;
  }

  /** The airport record, when known. */
  airport(code: string) {
    return this.current()?.byCode.get(code) ?? null;
  }
}
