import { Injectable, InjectionToken, inject, signal } from '@angular/core';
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

  readonly status = this.statusSig.asReadonly();
  /** The loaded index, or null until then. */
  readonly index = this.indexSig.asReadonly();

  /** Loads the index once; resolves true when ready. Never rejects; a failure can be retried. */
  ensureLoaded(): Promise<boolean> {
    if (this.indexSig()) return Promise.resolve(true);
    this.pending ??= (async () => {
      this.statusSig.set('loading');
      try {
        const idx = decodeAirports(await this.fetcher());
        if (!idx) throw new Error('bad airports.json');
        this.indexSig.set(idx);
        this.statusSig.set('ready');
        return true;
      } catch {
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
    return this.indexSig() ?? (this.statusSig() === 'error' ? (this.fallback ??= fallbackAirports()) : null);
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
