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
 * Lazy loader for the optional Air Transat timetable (transat.json, a lazy
 * service-worker group). Nothing is fetched while the traveller has Air
 * Transat off (Settings, or "Air Transat" among their benefit airlines).
 * While it is on the rows are installed for the route finder; turning it off
 * clears them, so the app behaves exactly as before.
 */
@Injectable({ providedIn: 'root' })
export class TransatService {
  private readonly fetcher = inject(TRANSAT_FETCH);
  private readonly prefs = inject(PrefsService);
  private readonly statusSig = signal<TransatStatus>('idle');
  private readonly rowsSig = signal<readonly TransatRow[]>([]);
  private pending: Promise<boolean> | null = null;

  readonly status = this.statusSig.asReadonly();
  /** True when the traveller wants Air Transat flights. */
  readonly enabled = this.prefs.transatOn;
  /** The rows to show: empty while off. */
  readonly rows = this.rowsSig.asReadonly();

  constructor() {
    effect(() => {
      if (this.enabled()) void this.ensureLoaded();
      else {
        installTransat(null);
        this.rowsSig.set([]);
      }
    });
    const win = inject(DOCUMENT).defaultView;
    if (win) {
      const onOnline = () => { if (this.enabled() && this.statusSig() === 'error') void this.ensureLoaded(true); };
      win.addEventListener('online', onOnline);
      inject(DestroyRef).onDestroy(() => win.removeEventListener('online', onOnline));
    }
  }

  private all: readonly TransatRow[] | null = null;

  /** Loads the file once (only while on); resolves true when its rows are installed. Never rejects. */
  ensureLoaded(retry = false): Promise<boolean> {
    if (!this.enabled()) return Promise.resolve(false);
    if (this.all) {
      installTransat(this.all);
      this.rowsSig.set(this.all);
      return Promise.resolve(true);
    }
    if (this.statusSig() === 'error' && !retry && !this.pending) return Promise.resolve(false);
    this.pending ??= (async () => {
      this.statusSig.set('loading');
      try {
        const file = decodeTransat(await this.fetcher());
        if (!file) throw new Error('bad transat.json');
        this.all = file.rows;
        if (this.enabled()) {
          installTransat(file.rows);
          this.rowsSig.set(file.rows);
        }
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
