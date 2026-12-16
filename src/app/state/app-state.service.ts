import {
  DOCUMENT, DestroyRef, Injectable, InjectionToken, Signal, computed, effect, inject, signal, untracked,
} from '@angular/core';
import { PlatformLocation } from '@angular/common';
import {
  NavigationCancel, NavigationCancellationCode, NavigationEnd, NavigationError, NavigationExtras, NavigationStart, Params, Router,
} from '@angular/router';
import { HUBS, Hub } from '../data/destinations';
import { Coverage, getCoverage, loadSchedules } from '../data/schedule-index';
import { loadRouteNetwork } from '../data/route-network';
import { airportTz, findDestination, findHub } from '../utils/airports';
import { summarizeWeek } from '../utils/connections';
import { EMPTY_FILTERS, Filters, RouteEntry, SortKey, activeFilterCount, computeRoutes, hubStats } from '../utils/routes';
import { addDays, dateKey, diffDays, formatKey, isDateKey, todayKey, weekStartKey, weekdayIndex, weekdayShort } from '../utils/time';
import { getFlightsForWeek } from '../utils/week';
import { STALE_AFTER_DAYS, STALE_COVERAGE_DAYS } from '../ui/format';
import { destPath } from '../ui/links';
import { DEFAULT_HUB, PrefsService, isHubCode, isRegion } from './prefs.service';
import { UrlState, parseUrlState } from './url-state';
import { t } from '../i18n/t';

/**
 * The schedule functions the shell calls, behind a token so specs can count
 * or replace calls (critique 22: vi.spyOn cannot intercept ESM named exports).
 */
export interface RoutesEngine {
  computeRoutes: typeof computeRoutes;
  hubStats: typeof hubStats;
  getCoverage: typeof getCoverage;
  getFlightsForWeek: typeof getFlightsForWeek;
  summarizeWeek: typeof summarizeWeek;
}

export const ROUTES_ENGINE = new InjectionToken<RoutesEngine>('ROUTES_ENGINE', {
  providedIn: 'root',
  factory: () => ({ computeRoutes, hubStats, getCoverage, getFlightsForWeek, summarizeWeek }),
});

/** Clock source; specs can pin it. Returns epoch ms. */
export const NOW = new InjectionToken<() => number>('NOW', {
  providedIn: 'root',
  factory: () => () => Date.now(),
});

/** How often `nowMs` ticks while the page is visible (countdowns). */
export const COUNTDOWN_TICK_MS = 30_000;

/** How long a notice stays up, without and with an action. */
export const NOTICE_MS = 2500;
export const NOTICE_ACTION_MS = 5000;

/** The query keys AppStateService owns; every other key belongs to a page. */
export const GLOBAL_QUERY_KEYS = ['from', 'week', 'day', 'region', 'q'] as const;
export type GlobalQueryKey = (typeof GLOBAL_QUERY_KEYS)[number];

/** One favourite with this week's operating days (Saved › Watching). */
export interface StarredItem {
  code: string;
  city: string;
  country: string;
  /** Date keys this week with a direct flight, or else a connection. */
  dayKeys: string[];
  /** 'Tue Thu Sat', or '' when nothing operates this week. */
  days: string;
  /** True when at least one day is a direct flight. */
  direct: boolean;
}

export interface Notice {
  message: string;
  actionLabel?: string;
  action?: () => void;
}

export interface DataInfo {
  /** ISO timestamp of the last scrape, when known. */
  generatedAt: string | null;
  /** Last published date for the hub. */
  to: string | null;
  /** 'Updated Sep 30 · data to Sep 26, 2027'. */
  updatedLabel: string;
  /**
   * Short tag text when the data is worth a warning, else null: the scrape is
   * older than STALE_AFTER_DAYS, or the published dates end within
   * STALE_COVERAGE_DAYS (or already ended).
   */
  staleTag: string | null;
  /** Full sentence for the tag's tap/hover detail; '' when there is no tag. */
  staleDetail: string;
}

/**
 * The app's view state as signals, plus actions. Pages are thin templates
 * over this service.
 *
 * URL contract (spec §2.3): the global keys from, week, day, region and q
 * mirror the state with replaceUrl navigations (`merge`, so page keys such as
 * ?tab= survive). The Router owns the path. Back/Forward moves between pages
 * while the global state stays as the user left it.
 */
@Injectable({ providedIn: 'root' })
export class AppStateService {
  private readonly prefs = inject(PrefsService);
  private readonly engine = inject(ROUTES_ENGINE);
  private readonly now = inject(NOW);
  private readonly doc = inject(DOCUMENT);
  private readonly platformLocation = inject(PlatformLocation);
  private readonly router = inject(Router);
  private readonly win = this.doc.defaultView;

  // ── Inputs ────────────────────────────────────────────────────────────────
  private readonly hubOverride = signal<string | null>(null);
  private readonly regionOverride = signal<string | null>(null);
  readonly selectedDateKey = signal<string | null>(null);
  readonly query = signal('');
  readonly sort = signal<SortKey>('az');
  readonly filters = signal<Filters>(EMPTY_FILTERS);
  /** True once the user (or a deep link) picked a week, so rollover leaves it alone. */
  private navigated = false;

  readonly hub = computed(() => this.hubOverride() ?? this.prefs.hub() ?? DEFAULT_HUB);
  readonly region = computed(() => this.regionOverride() ?? this.prefs.region());
  readonly showConnections = this.prefs.showConnections;
  readonly favourites = this.prefs.favourites;
  readonly connect = this.prefs.connectOptions;
  readonly timeFormat = this.prefs.timeFormat;

  /** Epoch ms, refreshed every COUNTDOWN_TICK_MS while the document is visible. */
  readonly nowMs = signal(this.now());

  /**
   * Today's date at the selected hub (its time zone, not the device's), like the pages that
   * read hubToday: a phone in Tokyo showing YVR is on YVR's date. Follows the hub and the clock.
   */
  readonly todayKey = computed(() => todayKey(airportTz(this.hub()), this.nowMs()));
  readonly weekStartKey = signal(weekStartKey(this.todayKey()));
  /** The day the week was last rolled forward for. */
  private rolledFor = this.todayKey();

  // ── Data load ─────────────────────────────────────────────────────────────
  /** 'failed' when the schedules file could not be loaded: results are empty, not cancelled. 'loading' when startup gave up waiting and it is still coming; 'ready' when it arrived late and a refresh would show it everywhere. */
  readonly dataLoad = signal<'ok' | 'loading' | 'ready' | 'failed'>('ok');
  /**
   * Bumped each time schedule data arrives after startup. The derived routes, stats and
   * coverage read it, so what is on screen updates; pages that read the schedule index
   * directly still need a reload (see the 'ready' banner).
   */
  readonly scheduleRev = signal(0);
  private retrying = false;

  // ── Shell UI state ────────────────────────────────────────────────────────
  readonly settingsOpen = signal(false);
  readonly shortcutsOpen = signal(false);
  readonly notice = signal<Notice | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  /** The current path without query or fragment ('/', '/to/LIS', '/flight/LIS/2026-10-01/AC812'). */
  readonly path = signal<string>('/');
  /**
   * Paths of the history entries this app knows about, oldest first, ending at
   * the current page. Pushes append, replaceUrl swaps the last, a popstate
   * (browser / OS Back or Forward) pops or appends. Its length minus one is the
   * in-app Back depth.
   */
  private readonly trail = signal<string[]>(['/']);
  /**
   * This app's own index of the history entry on screen, stamped into
   * history.state ('acIdx') after every navigation. It survives a reload (the
   * router's navigationId restarts) and tells Back from Forward on a popstate.
   */
  private entryIdx = 0;
  /** True while the navigation in flight is a push (decided per NavigationStart, so a guard redirect with replaceUrl is not one). */
  private pendingPush = false;
  /** Set on a popstate NavigationStart: the index of the entry being restored; kept through a guard redirect, cleared on end. */
  private pendingPop: { to: number } | null = null;

  // ── Derived ───────────────────────────────────────────────────────────────
  /** The hub, read together with scheduleRev so late-arriving schedules recompute whatever calls the engine. */
  private hubAtRev(): string {
    this.scheduleRev();
    return this.hub();
  }

  readonly hubName = computed(() => findHub(this.hub())?.name ?? this.hub());
  readonly hubInfo = computed<Hub>(() => findHub(this.hub()) ?? HUBS.find(h => h.code === DEFAULT_HUB)!);

  /** Filtered, searched and sorted routes (Home results mode). */
  readonly routes = computed<RouteEntry[]>(() =>
    this.engine.computeRoutes({
      home: this.hubAtRev(),
      weekStartKey: this.weekStartKey(),
      dateKey: this.selectedDateKey(),
      region: this.region(),
      showConnections: this.showConnections(),
      query: this.query(),
      sort: this.sort(),
      filters: this.filters(),
      favourites: this.favourites(),
      connect: this.connect(),
    }),
  );

  /**
   * routes() without the text query (region, filters, favourites and sort
   * kept): the base list for flight-number search. Lazy: only read then.
   */
  readonly unsearchedRoutes = computed<RouteEntry[]>(() =>
    this.engine.computeRoutes({
      home: this.hubAtRev(),
      weekStartKey: this.weekStartKey(),
      dateKey: this.selectedDateKey(),
      region: this.region(),
      showConnections: this.showConnections(),
      query: '',
      sort: this.sort(),
      filters: this.filters(),
      favourites: this.favourites(),
      connect: this.connect(),
    }),
  );

  /** Every route from the hub in scope (week or selected day), ignoring search, filters and region. */
  readonly allRoutes = computed<RouteEntry[]>(() =>
    this.engine.computeRoutes({
      home: this.hubAtRev(),
      weekStartKey: this.weekStartKey(),
      dateKey: this.selectedDateKey(),
      region: 'All',
      showConnections: this.showConnections(),
      favourites: this.favourites(),
      connect: this.connect(),
    }),
  );

  readonly routeByCode = computed<ReadonlyMap<string, RouteEntry>>(
    () => new Map(this.allRoutes().map(r => [r.destination.code, r])),
  );

  readonly stats = computed(() => this.engine.hubStats(this.hubAtRev(), this.weekStartKey(), this.connect()));

  readonly coverage = computed<Coverage>(() => this.engine.getCoverage(this.hubAtRev()));

  /** Active filter chips plus search; region is shown separately. */
  readonly activeFilterCount = computed(() => activeFilterCount(this.filters()) + (this.query() ? 1 : 0));
  readonly hasActiveFilters = computed(() => this.activeFilterCount() > 0 || this.region() !== 'All');

  readonly favouriteSet = computed<ReadonlySet<string>>(() => new Set(this.favourites()));

  readonly starredThisWeek = computed<StarredItem[]>(() => {
    const hub = this.hubAtRev();
    const week = this.weekStartKey();
    const withConnections = this.showConnections();
    const connect = this.connect();
    const items: StarredItem[] = [];
    for (const code of this.favourites()) {
      const d = findDestination(code);
      if (!d) continue;
      let dayKeys = this.engine.getFlightsForWeek(hub, code, week).filter(x => x.flies).map(x => x.dateKey);
      const direct = dayKeys.length > 0;
      if (!direct && withConnections) {
        dayKeys = this.engine.summarizeWeek(hub, code, week, connect).days.filter(x => x.connections > 0).map(x => x.dateKey);
      }
      items.push({
        code, city: d.city, country: d.country, dayKeys, direct,
        days: dayKeys.map(k => weekdayShort(weekdayIndex(k))).join(' '),
      });
    }
    return items.sort((a, b) => a.city.localeCompare(b.city));
  });

  readonly dataInfo = computed<DataInfo>(() => {
    const cov = this.coverage();
    const generatedAt = cov.generatedAt;
    const parts: string[] = [];
    const generatedMs = generatedAt ? Date.parse(generatedAt) : NaN;
    if (!Number.isNaN(generatedMs)) {
      parts.push(t('shell.data.updated', { date: formatKey(dateKey(new Date(generatedMs)), { month: 'short', day: 'numeric' }) }));
    }
    if (cov.to) parts.push(t('shell.data.dataTo', { date: formatKey(cov.to, { month: 'short', day: 'numeric', year: 'numeric' }) }));
    else parts.push(t('shell.data.none'));
    const today = this.todayKey();
    const left = cov.to ? diffDays(today, cov.to) : null;
    const ageDays = Number.isNaN(generatedMs) ? null : diffDays(dateKey(new Date(generatedMs)), today);
    const short = { month: 'short', day: 'numeric' } as const;
    let staleTag: string | null = null;
    let staleDetail = '';
    if (cov.to && left !== null && left < STALE_COVERAGE_DAYS) {
      const date = formatKey(cov.to, short);
      staleTag = t(left < 0 ? 'shell.data.noneAfter' : 'shell.data.publishedTo', { date });
      staleDetail = left < 0 ? t('shell.data.endedDetail', { date }) : t('shell.data.endsDetail', { date, n: left });
    } else if (ageDays !== null && ageDays > STALE_AFTER_DAYS) {
      const upd = formatKey(dateKey(new Date(generatedMs)), short);
      staleTag = t('shell.data.lastUpdated', { date: upd });
      staleDetail = t('shell.data.lastUpdatedDetail', { date: upd, n: ageDays });
    }
    const updatedLabel = parts.join(' · ');
    return {
      generatedAt,
      to: cov.to,
      updatedLabel,
      staleTag,
      staleDetail,
    };
  });

  /** The global state as URL fields; defaults are left out. */
  readonly urlState = computed<UrlState>(() => {
    const week = this.weekStartKey();
    const day = this.selectedDateKey();
    const region = this.region();
    return {
      from: this.hub(),
      week: !day && week !== weekStartKey(this.todayKey()) ? week : undefined,
      day: day ?? undefined,
      region: region !== 'All' ? region : undefined,
      q: this.query() || undefined,
    };
  });

  /**
   * The global keys as router queryParams, for links:
   *   <a [routerLink]="destPath(code)" [queryParams]="state.globalParams()">
   */
  readonly globalParams: Signal<Params> = computed(() => {
    const s = this.urlState();
    const out: Params = {};
    for (const k of GLOBAL_QUERY_KEYS) if (s[k]) out[k] = s[k];
    return out;
  });

  constructor() {
    this.applyUrl(parseUrlState(this.platformLocation.search ?? ''));
    this.path.set(this.platformLocation.pathname || '/');
    this.trail.set([this.path()]);
    this.entryIdx = readEntryIdx(this.win?.history?.state) ?? 0;

    // A different hub can mean a different date: roll an untouched week forward without waiting for the next tick.
    effect(() => {
      this.todayKey();
      untracked(() => this.rollWeek());
    });

    effect(() => {
      const params = this.globalParams();
      untracked(() => this.writeUrl(params));
    });

    const destroyRef = inject(DestroyRef);
    const sub = this.router.events.subscribe(e => {
      if (e instanceof NavigationStart) {
        const nav = this.router.currentNavigation();
        if (e.navigationTrigger === 'popstate') {
          // An entry without our stamp is one that predates it (a staged Explore, an older build): older than this one.
          this.pendingPop = { to: readEntryIdx(e.restoredState) ?? Math.max(0, this.entryIdx - 1) };
          this.pendingPush = false;
        } else {
          // A redirect of a popstate navigation keeps its pop; any other decides from the extras of the navigation that will finish.
          this.pendingPush = !this.pendingPop && e.navigationTrigger === 'imperative'
            && !nav?.extras.replaceUrl && !nav?.extras.skipLocationChange;
        }
      } else if (e instanceof NavigationCancel || e instanceof NavigationError) {
        // A guard redirect starts the next navigation; anything else leaves the history as it was.
        if (!(e instanceof NavigationCancel && e.code === NavigationCancellationCode.Redirect)) {
          this.pendingPush = false;
          this.pendingPop = null;
        }
      } else if (e instanceof NavigationEnd) {
        const url = this.router.parseUrl(e.urlAfterRedirects);
        const path = '/' + (url.root.children['primary']?.segments.map(s => s.path).join('/') ?? '');
        this.recordEntry(path);
        this.path.set(path);
        // A page link (or Back) can land on a URL without the global keys, or
        // with stale ones: the state wins, rewritten with replaceUrl once this
        // navigation has finished.
        queueMicrotask(() => this.writeUrl(untracked(() => this.globalParams())));
      }
    });
    destroyRef.onDestroy(() => sub.unsubscribe());

    if (this.win) {
      const tick = setInterval(() => {
        if (this.doc.visibilityState !== 'hidden') this.refreshToday();
      }, COUNTDOWN_TICK_MS);
      destroyRef.onDestroy(() => {
        clearInterval(tick);
        clearTimeout(this.noticeTimer);
      });
      // Back online after a failed schedules load: try again without a tap.
      const onOnline = () => { if (this.dataLoad() === 'failed') void this.retryDataLoad(); };
      this.win.addEventListener('online', onOnline);
      destroyRef.onDestroy(() => this.win?.removeEventListener('online', onOnline));
    }
  }

  reloadPage(): void {
    this.win?.location.reload();
  }

  /** Startup stopped waiting for the data: the app renders while it keeps loading. */
  reportDataPending(): void {
    if (this.dataLoad() === 'ok') this.dataLoad.set('loading');
  }

  /** Records the startup load (app initializer). */
  reportDataLoad(ok: boolean): void {
    this.dataLoad.set(ok ? 'ok' : 'failed');
    if (ok) this.scheduleRev.update(n => n + 1);
  }

  /** Data arrived after startup but the page was not reloaded: on-screen lists update, a refresh brings the rest. */
  reportDataReady(): void {
    this.dataLoad.set('ready');
    this.scheduleRev.update(n => n + 1);
  }

  /**
   * Re-runs the schedules and route-network loads. On success the page
   * reloads: most pages read the schedule index without a reactive
   * dependency, so a reload is the one way they all pick the data up.
   */
  async retryDataLoad(): Promise<void> {
    if (this.retrying) return;
    this.retrying = true;
    try {
      const [ok] = await Promise.all([loadSchedules(), loadRouteNetwork()]);
      this.reportDataLoad(ok);
      if (ok) this.reloadPage();
    } finally {
      this.retrying = false;
    }
  }

  // ── Actions ───────────────────────────────────────────────────────────────
  setHub(code: string): void {
    if (!isHubCode(code)) return;
    this.hubOverride.set(null);
    this.prefs.update({ hub: code });
  }

  /**
   * Use `code` as the hub of this visit, like a `?from=` link does, without
   * saving it as the home hub (the Home search card's From).
   */
  useHub(code: string): void {
    if (isHubCode(code)) this.hubOverride.set(code);
  }

  /**
   * Drop the URL-supplied hub/region so the saved prefs show again (Settings
   * reset). Without this a `from=`/`region=` in the URL keeps winning.
   */
  resetOverrides(): void {
    this.hubOverride.set(null);
    this.regionOverride.set(null);
  }

  setRegion(region: string): void {
    if (!isRegion(region)) return;
    this.regionOverride.set(null);
    this.prefs.update({ region });
  }

  setShowConnections(on: boolean): void {
    this.prefs.update({ showConnections: on });
  }

  setQuery(q: string): void {
    this.query.set((q ?? '').trim());
  }

  setSort(sort: SortKey): void {
    this.sort.set(sort);
  }

  setFilters(filters: Partial<Filters>): void {
    this.filters.set({ ...EMPTY_FILTERS, ...filters });
  }

  /** Clear search, filter chips and the region. */
  clearFilters(): void {
    this.filters.set(EMPTY_FILTERS);
    this.query.set('');
    this.setRegion('All');
  }

  prevWeek(): void {
    this.goToWeek(addDays(this.weekStartKey(), -7));
  }

  nextWeek(): void {
    this.goToWeek(addDays(this.weekStartKey(), 7));
  }

  /** Show the week containing `key`, with no day selected. */
  goToWeek(key: string): void {
    if (!isDateKey(key)) return;
    this.navigated = true;
    this.weekStartKey.set(weekStartKey(key));
    this.selectedDateKey.set(null);
  }

  /** Select a day of the current week, or null for the whole week. */
  selectDay(key: string | null): void {
    if (key !== null && !isDateKey(key)) return;
    this.navigated = true;
    if (key) this.weekStartKey.set(weekStartKey(key));
    this.selectedDateKey.set(key);
    if (!key && this.sort() === 'departure') this.sort.set('az');
  }

  /** Jump to any date: its week, with that day selected (Today, calendar Done). */
  jumpTo(key: string): void {
    this.selectDay(key);
  }

  /**
   * Out-of-coverage recovery: go to the week of `key`, or of the last
   * published date when no key is given.
   */
  jumpToCoverage(key?: string | null): void {
    const target = key && isDateKey(key) ? key : this.coverage().to;
    if (target) this.goToWeek(target);
  }

  toggleFavourite(code: string): void {
    this.prefs.toggleFavourite(code);
  }

  openSettings(): void {
    this.settingsOpen.set(true);
  }

  closeSettings(): void {
    this.settingsOpen.set(false);
  }

  openShortcuts(): void {
    this.shortcutsOpen.set(true);
  }

  closeShortcuts(): void {
    this.shortcutsOpen.set(false);
  }

  /** Show a toast for 2.5 s (5 s with an action). The PWA update toast takes priority. */
  flash(message: string, action?: { label: string; run: () => void }): void {
    clearTimeout(this.noticeTimer);
    this.notice.set(
      action
        ? { message, actionLabel: action.label, action: () => { this.notice.set(null); action.run(); } }
        : { message },
    );
    this.noticeTimer = setTimeout(() => this.notice.set(null), action ? NOTICE_ACTION_MS : NOTICE_MS);
  }

  dismissNotice(): void {
    clearTimeout(this.noticeTimer);
    this.notice.set(null);
  }

  /** Open /to/CODE (a new history entry), keeping the global params. */
  goToDestination(code: string): void {
    void this.router.navigate(destPath(code), { queryParams: this.globalParams() });
  }

  /** Keeps `trail` and the entry index in step with the browser history after a navigation. */
  private recordEntry(path: string): void {
    const pop = this.pendingPop;
    const push = this.pendingPush;
    this.pendingPop = null;
    this.pendingPush = false;
    const delta = pop ? pop.to - this.entryIdx : 0;
    this.trail.update(t => {
      if (pop && delta < 0) {
        const kept = t.slice(0, Math.max(1, t.length + delta));
        return [...kept.slice(0, -1), path];
      }
      if ((pop && delta > 0) || push) return [...t, path];
      return [...t.slice(0, -1), path];
    });
    this.entryIdx = pop ? pop.to : push ? this.entryIdx + 1 : this.entryIdx;
    try {
      const st = this.win?.history?.state;
      this.win?.history?.replaceState({ ...(st && typeof st === 'object' ? st : {}), acIdx: this.entryIdx }, '');
    } catch {
      // Sandboxed frames can refuse history writes: direction then falls back to "older".
    }
  }

  /**
   * True when Back would stay inside the app: an entry of ours lies beneath
   * (after a reload the trail of paths is lost, but the stamped entry index
   * says how many entries the app wrote below this one).
   */
  canGoBack(): boolean {
    return this.entryIdx > 0 || this.trail().length > 1;
  }

  /** True when the previous in-app history entry is `commands`' page (Back would land on it). */
  isPrevious(commands: readonly unknown[]): boolean {
    const t = this.trail();
    return t.length > 1 && t[t.length - 2] === commandsPath(commands);
  }

  /**
   * Go to a page that may already be the previous history entry (an ancestor we
   * came from): then step Back to it and apply the new query there in place,
   * so a cycle (plan, Change, Done) never grows the history. Else a normal push.
   */
  goUp(commands: readonly unknown[], extras: NavigationExtras = {}): Promise<boolean> {
    if (this.win && this.isPrevious(commands)) {
      return new Promise<boolean>(resolve => {
        const sub = this.router.events.subscribe(e => {
          if (e instanceof NavigationEnd) {
            sub.unsubscribe();
            void this.router.navigate(commands as unknown[], { ...extras, replaceUrl: true }).then(resolve);
          } else if (e instanceof NavigationCancel || e instanceof NavigationError) {
            sub.unsubscribe();
            resolve(false);
          }
        });
        this.win!.history.back();
      });
    }
    return this.router.navigate(commands as unknown[], extras);
  }

  /**
   * Back button / Esc on detail pages: history back when the previous entry
   * is ours, else navigate to `fallback` (a deep link opened in a new tab).
   */
  goBack(fallback: readonly unknown[] = ['/']): void {
    if (this.canGoBack() && this.win) {
      this.win.history.back();
      return;
    }
    // Nothing of ours underneath (reload, PWA reopen): replace this entry with the
    // parent page, so Back and forward links can never ping-pong between the two.
    void this.router.navigate(fallback as unknown[], { queryParams: this.globalParams(), replaceUrl: true });
  }

  /** Called once at boot when shell/deep-link.ts staged an in-app entry under the landing URL. */
  markStagedBack(): void {
    this.trail.update(t => ['/', ...t]);
    this.entryIdx = Math.max(this.entryIdx, 1);
  }

  /** Recompute today (tab became visible, possibly after midnight) and roll the week forward if untouched. */
  refreshToday(): void {
    this.nowMs.set(this.now());
    this.rollWeek();
  }

  /** Moves an untouched week forward when the hub's date changed (midnight there, or another hub chosen). */
  private rollWeek(): void {
    const t = this.todayKey();
    if (t === this.rolledFor) return;
    this.rolledFor = t;
    // A chosen week or day is kept until it is entirely in the past: an app left open for
    // days (or reopened at its last URL) comes back on the current week, not a gone one.
    if (this.navigated && !isPastSelection(this.weekStartKey(), this.selectedDateKey(), t)) return;
    this.navigated = false;
    const current = weekStartKey(t);
    if (this.weekStartKey() !== current || this.selectedDateKey() !== null) {
      this.weekStartKey.set(current);
      this.selectedDateKey.set(null);
    }
  }

  // ── URL plumbing ──────────────────────────────────────────────────────────
  private applyUrl(s: UrlState): void {
    if (s.from) this.hubOverride.set(s.from);
    if (s.region) this.regionOverride.set(s.region);
    // The hub is set first, so this is its today. A past week or day (a stale link, or
    // the last URL an installed app reopens) falls back to the current week.
    if (s.week && !isPastSelection(s.week, s.day ?? null, this.todayKey())) {
      this.navigated = true;
      this.weekStartKey.set(s.week);
      this.selectedDateKey.set(s.day ?? null);
    } else {
      this.selectedDateKey.set(null);
    }
    if (s.q !== undefined) this.query.set(s.q);
  }

  /** replaceUrl-merge the global keys, unless the URL already has them or a navigation is running. */
  private writeUrl(params: Params): void {
    // Before the first navigation, and while one runs, NavigationEnd re-syncs.
    if (!this.router.navigated || this.router.currentNavigation()) return;
    const current = this.router.parseUrl(this.router.url).queryParams;
    const patch: Params = {};
    let changed = false;
    for (const k of GLOBAL_QUERY_KEYS) {
      const want = params[k] ?? null;
      const have = current[k] ?? null;
      if (want !== have) changed = true;
      patch[k] = want;
    }
    if (!changed) return;
    void this.router.navigate([], { queryParams: patch, queryParamsHandling: 'merge', replaceUrl: true, scroll: 'manual' });
  }
}

/** True when the selected day, or else the whole week, is before `today`. */
export function isPastSelection(week: string, day: string | null, today: string): boolean {
  return day ? day < today : addDays(week, 6) < today;
}

/** Our stamp in a history.state object, when it has one. */
function readEntryIdx(state: unknown): number | null {
  const v = (state as { acIdx?: unknown } | null | undefined)?.acIdx;
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

/** '/reach/LHR' for ['/reach', 'LHR'] (the path a router link or navigate() would land on). */
function commandsPath(commands: readonly unknown[]): string {
  const p = commands.filter(c => typeof c === 'string' || typeof c === 'number').join('/').replace(/\/{2,}/g, '/');
  return p.startsWith('/') ? p : '/' + p;
}
