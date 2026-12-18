import { DestroyRef, DOCUMENT, Injectable, InjectionToken, effect, inject, signal } from '@angular/core';
import { PrefsService } from '../state/prefs.service';
import { FETCH_TIMEOUT_BIG_MS, fetchWithTimeout } from '../utils/fetch-timeout';
import { TRANSAT_URL, decodeTransat, installTransat, type TransatRow } from './transat';

/** Fetches transat.json; specs replace it. */
export const TRANSAT_FETCH = new InjectionToken<() => Promise<unknown>>('TRANSAT_FETCH', {
  providedIn: 'root',
  factory: () => async () => {
    const res = await fetchWithTimeout(TRANSAT_URL, {}, FETCH_TIMEOUT_BIG_MS);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },
});

export type TransatStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Lazy loader for the Air Transat timetable (transat.json, a lazy service-worker group). It loads when something
 * needs it: the "also flies here" chip (Air Canada discount) or, when Air Transat is the traveller's discount,
 * everywhere (the rows are then installed as the network the route finder searches; turning that off puts Air
 * Canada back). Nothing about the traveller is sent: it is one static file.
 */
@Injectable({ providedIn: 'root' })
export class TransatService {
  private readonly fetcher = inject(TRANSAT_FETCH);
  private readonly prefs = inject(PrefsService);
  private readonly statusSig = signal<TransatStatus>('idle');
  private readonly rowsSig = signal<readonly TransatRow[]>([]);
  private pending: Promise<boolean> | null = null;

  readonly status = this.statusSig.asReadonly();
  /** True when Air Transat is the traveller's discount (its flights replace Air Canada's in searches). */
  readonly enabled = this.prefs.transatOn;
  /** The rows once loaded (empty before). */
  readonly rows = this.rowsSig.asReadonly();

  constructor() {
    effect(() => {
      if (this.enabled()) {
        installTransat(this.all ?? []);
        void this.ensureLoaded();
      } else {
        installTransat(null);
      }
    });
    const win = inject(DOCUMENT).defaultView;
    if (win) {
      const onOnline = () => { if (this.statusSig() === 'error' && (this.enabled() || this.wanted)) void this.ensureLoaded(true); };
      win.addEventListener('online', onOnline);
      inject(DestroyRef).onDestroy(() => win.removeEventListener('online', onOnline));
    }
  }

  private all: readonly TransatRow[] | null = null;
  private wanted = false;

  /** Loads the file once; resolves true when its rows are available. Never rejects. */
  ensureLoaded(retry = false): Promise<boolean> {
    this.wanted = true;
    if (this.all) return Promise.resolve(true);
    if (this.statusSig() === 'error' && !retry && !this.pending) return Promise.resolve(false);
    this.pending ??= (async () => {
      this.statusSig.set('loading');
      try {
        const file = decodeTransat(await this.fetcher());
        if (!file) throw new Error('bad transat.json');
        this.all = file.rows;
        this.rowsSig.set(file.rows);
        if (this.enabled()) installTransat(file.rows);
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
