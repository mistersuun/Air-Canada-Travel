import { DestroyRef, DOCUMENT, Injectable, InjectionToken, inject, signal } from '@angular/core';
import { FETCH_TIMEOUT_BIG_MS, fetchWithTimeout } from '../utils/fetch-timeout';
import { PARTNERS_URL, decodePartners, installPartners } from './partners';

/** Fetches partners.json; specs replace it. */
export const PARTNERS_FETCH = new InjectionToken<() => Promise<unknown>>('PARTNERS_FETCH', {
  providedIn: 'root',
  factory: () => async () => {
    const res = await fetchWithTimeout(PARTNERS_URL, {}, FETCH_TIMEOUT_BIG_MS);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },
});

export type PartnersStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Lazy loader for the partner timetable (partners.json, a lazy service-worker
 * group). Nothing is fetched until a page that can show partner flights asks
 * (the results page, Reach, Home once a To that Air Canada does not fly to is
 * picked). The decoded rows are installed for the route finder; /plan and the
 * flight and destination pages never load it. When the file is missing or
 * broken, status is 'error' and the search simply has no partner legs.
 */
@Injectable({ providedIn: 'root' })
export class PartnersService {
  private readonly fetcher = inject(PARTNERS_FETCH);
  private readonly statusSig = signal<PartnersStatus>('idle');
  private pending: Promise<boolean> | null = null;

  constructor() {
    const win = inject(DOCUMENT).defaultView;
    if (win) {
      const onOnline = () => { if (this.statusSig() === 'error') void this.ensureLoaded(true); };
      win.addEventListener('online', onOnline);
      inject(DestroyRef).onDestroy(() => win.removeEventListener('online', onOnline));
    }
  }

  readonly status = this.statusSig.asReadonly();

  /** Loads the file once; resolves true when its rows are installed. Never rejects. A failure is retried on `retry` or when back online. */
  ensureLoaded(retry = false): Promise<boolean> {
    if (this.statusSig() === 'ready') return Promise.resolve(true);
    if (this.statusSig() === 'error' && !retry && !this.pending) return Promise.resolve(false);
    this.pending ??= (async () => {
      this.statusSig.set('loading');
      try {
        const file = decodePartners(await this.fetcher());
        if (!file) throw new Error('bad partners.json');
        installPartners(file);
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
}
