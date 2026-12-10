import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HomeButtonComponent } from '../../components/shared/home-button.component';
import { IconComponent } from '../../components/shared/icons.component';
import { t } from '../../i18n/t';
import { AirportIndexService } from '../../places/airport-index.service';
import { stripKeys } from '../../planner/round-trip';
import { DEFAULT_MAX_LEGS, MIN_CONNECT, type RouteSort } from '../../planner/route-finder';
import { AppStateService } from '../../state/app-state.service';
import { PrefsService } from '../../state/prefs.service';
import { DayCountStripComponent } from '../../ui/day-count-strip.component';
import { longDay } from '../../ui/format';
import { planPath, searchPath } from '../../ui/links';
import { SegComponent, type SegOption } from '../../ui/seg.component';
import { airportTz, findDestination } from '../../utils/airports';
import { formatKm } from '../../utils/geo';
import { formatKey, todayKey } from '../../utils/time';
import {
  type CardView, anyPartner, cardOf, coverageFor, dayCounts, emptyView, nearestDays, placeOf, readSearch, resultsOn, routeOptionsFor,
  searchParams,
} from './search-model';

/** Cards listed before "Show all". */
export const CARDS_SHOWN = 8;
/** Days either side of the picked day on each strip. */
const STRIP_SPAN = 3;

interface Section {
  id: 'out' | 'home';
  from: string;
  to: string;
  day: string;
  cards: CardView[];
  heading: string;
}

/**
 * From → To results, /search/:orig/:dest?dep&ret&sort (docs/route-finder.md).
 *
 * Every itinerary of up to four flights in the published schedules for the
 * day, from the multi-leg route finder, with a ±3-day strip of counts and a
 * sort (earliest arrival, fewest flights, fewest partner flights when any
 * result has one). With ?ret, a second section lists the ways home. Facts
 * only: times, flights and counts; no prices, no odds. A hub → destination
 * leg opens its flight page.
 */
@Component({
  selector: 'app-search-page',
  standalone: true,
  imports: [HomeButtonComponent, IconComponent, RouterLink, DayCountStripComponent, SegComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui-page ui-page--bare sr">
      <div class="top">
        <button type="button" class="ui-circ ui-circ--glass" [attr.aria-label]="t('ui.back')" (click)="back()" data-back>
          <app-icon name="arrow-left" [size]="18" />
        </button>
        <span class="ui-circs"><app-home-button /></span>
      </div>

      @if (query(); as q) {
        <h1 class="ttl tn" data-search-title>
          <span class="nw">{{ t('planner.search.titleRoute', { from: q.from, to: q.to }) }}</span>
          <span class="ttl__d"> · {{ shortDate(q.dep) }}</span>
        </h1>
        <p class="ctx ui-sub">{{ place(q.from) }} → {{ place(q.to) }}</p>

        @if (sortOptions().length > 1 && hasResults()) {
          <app-seg class="sort" size="sm" stretch [ariaLabel]="t('planner.search.sortAria')" [options]="sortOptions()" [value]="q.sort"
                   (valueChange)="setSort($event)" data-sort />
        }
        <p class="ui-visually-hidden" aria-live="polite">{{ announce() }}</p>

        @for (s of sections(); track s.id) {
          <section class="sec" [attr.aria-labelledby]="'sr-' + s.id" [attr.data-section]="s.id">
            <div class="ui-sec-h">
              <h2 class="ui-h3" [id]="'sr-' + s.id">{{ s.heading }}</h2>
              <span class="ui-tag ui-tag--blue tn">{{ s.from }} → {{ s.to }}</span>
            </div>
            <app-day-count-strip class="strip" [attr.data-strip]="s.id" variant="routes" [days]="strip(s.id)" [selected]="s.day"
                                 [label]="t('planner.search.stripAria', { from: s.from, to: s.to, date: longDate(s.day) })"
                                 (pick)="pickDay(s.id, $event)" (extend)="extend(s.id, $event)" />
            @if (s.cards.length) {
              <p class="cnt ui-sub" [attr.data-count]="s.id">{{ t('planner.search.count', { n: s.cards.length }) }}</p>
              <ol class="cards" [attr.data-list]="s.id">
                @for (c of visible(s); track c.key) {
                  <li class="ui-card rc" [attr.data-card]="c.key">
                    <h3 class="rc__h tn" [attr.aria-label]="c.aria">
                      <span class="rc__tm">{{ c.dep }} → {{ c.arr }}@if (c.plus) {<sup class="rc__plus">{{ c.plus }}</sup>}</span>
                      <span class="rc__tot">{{ c.total }}</span>
                    </h3>
                    <ol class="legs">
                      @for (l of c.legs; track $index) {
                        <li class="leg">
                          @if (l.link; as lk) {
                            <a class="leg__b is-link" [routerLink]="lk.path" [queryParams]="lk.query" [attr.aria-label]="l.aria" data-leg-link>
                              <span class="leg__l1 tn"><b>{{ l.flight }}</b> · {{ l.carrier }}</span>
                              <span class="leg__l2 tn">{{ l.from }} {{ l.dep }} → {{ l.to }} {{ l.arr }}@if (l.plus) {<sup>{{ l.plus }}</sup>}</span>
                              <span class="ui-tag" [class.ui-tag--teal]="l.kind === 'published'" [class.ui-tag--amber]="l.kind !== 'published'">{{ l.badge }}</span>
                              <span class="leg__chev" aria-hidden="true">›</span>
                            </a>
                          } @else {
                            <div class="leg__b" [attr.aria-label]="l.aria" role="group">
                              <span class="leg__l1 tn"><b>{{ l.flight }}</b> · {{ l.carrier }}</span>
                              <span class="leg__l2 tn">{{ l.from }} {{ l.dep }} → {{ l.to }} {{ l.arr }}@if (l.plus) {<sup>{{ l.plus }}</sup>}</span>
                              <span class="ui-tag" [class.ui-tag--teal]="l.kind === 'published'" [class.ui-tag--amber]="l.kind !== 'published'">{{ l.badge }}</span>
                            </div>
                          }
                        </li>
                        @if (c.stops[$index]; as st) {
                          <li class="stop tn" [class.is-night]="st.overnight" [attr.data-stop]="st.overnight ? 'overnight' : 'connect'">
                            @if (st.overnight) { <app-icon name="moon" [size]="14" /> } @else { <app-icon name="clock" [size]="14" /> }
                            {{ st.text }}
                          </li>
                        }
                      }
                    </ol>
                    <p class="rc__f tn" data-facts>{{ c.facts }}</p>
                  </li>
                }
              </ol>
              @if (s.cards.length > visible(s).length) {
                <button type="button" class="ui-link more" (click)="showAll(s.id)">{{ t('planner.plan.showAll', { n: s.cards.length }) }}</button>
              }
            } @else {
              @let e = empty(s);
              <div class="ui-card empty" [attr.data-empty]="e.why" role="status">
                <p>{{ e.text }}</p>
                @if (e.routeOnly) { <p class="ui-sub">{{ e.routeOnly }}</p> }
                @if (e.nearestHub; as h) {
                  <p class="ui-sub">{{ t('planner.search.empty.nearestHub', { name: h.name, code: h.code, km: km(h.km) }) }}</p>
                  <button type="button" class="ui-btn ui-btn--sm" (click)="searchFrom(h.code)" data-from-hub>{{ t('planner.search.empty.fromHub', { code: h.code }) }}</button>
                }
                @if (overnightMore(s); as n) {
                  <p class="ui-sub">{{ t('planner.search.empty.overnight', { n }) }}</p>
                  <button type="button" class="ui-btn ui-btn--sm" (click)="includeOvernight()" data-include-overnight>{{ t('planner.search.empty.includeOvernight') }}</button>
                }
                @if (suggest(s).length) {
                  <p class="near">
                    <span class="ui-sub">{{ t('planner.search.empty.days') }}</span>
                    @for (d of suggest(s); track d.key) {
                      <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm tn" (click)="pickDay(s.id, d.key)" data-suggest>
                        {{ shortDate(d.key) }} · {{ t('planner.search.count', { n: d.total }) }}</button>
                    }
                  </p>
                }
              </div>
            }
          </section>
        }
        <p class="foot ui-sub">{{ t('planner.search.note', { n: maxLegs, dom: mct().domestic, intl: mct().international }) }}</p>
        <p class="foot ui-sub">{{ t('flight.footer') }}</p>
      } @else {
        <div class="ui-card empty" role="status" data-empty="bad">
          <p>{{ t('planner.search.bad') }}</p>
          <a class="ui-btn ui-btn--sm" routerLink="/" [queryParams]="state.globalParams()">{{ t('planner.search.searchAgain') }}</a>
        </div>
      }

    </div>
  `,
  styles: [`
    :host { display: block; }
    .sr { max-width: 560px; padding-bottom: calc(40px + env(safe-area-inset-bottom)); }
    .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; }
    .ttl { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -.02em; line-height: 1.2; }
    .ttl__d { font-weight: 600; color: var(--ink-2); font-size: 17px; }
    .nw { white-space: nowrap; }
    .ctx { margin: 2px 0 12px; font-size: 13px; }
    .sort { display: block; margin-bottom: 4px; }
    .sec { margin-top: 18px; min-width: 0; }
    .sec .ui-sec-h { margin-bottom: 8px; align-items: center; gap: 8px; flex-wrap: wrap; }
    .sec h2 { margin: 0; }
    .strip { display: block; margin-bottom: 8px; }
    .cnt { margin: 0 0 8px; font-size: 12.5px; }
    .cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .rc { padding: 12px 14px; min-width: 0; }
    .rc__h { margin: 0 0 6px; display: flex; justify-content: space-between; align-items: baseline; gap: 10px; font-size: 18px; font-weight: 700; }
    .rc__plus { font-size: 11px; font-weight: 700; color: var(--red-ink); margin-left: 2px; }
    .rc__tot { font-size: 13px; font-weight: 600; color: var(--ink-2); white-space: nowrap; }
    .legs { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
    .leg__b {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; row-gap: 2px; align-items: center;
      padding: 8px 10px; border-radius: 12px; background: var(--fill); color: var(--ink); min-height: 44px;
    }
    .leg__b.is-link { grid-template-columns: minmax(0, 1fr) auto 12px; }
    @media (hover: hover) { .leg__b.is-link:hover .leg__l1 b { color: var(--blue); } }
    .leg__l1 { grid-column: 1; font-size: 14px; overflow-wrap: anywhere; }
    .leg__l2 { grid-column: 1; font-size: 13px; color: var(--ink-2); overflow-wrap: anywhere; }
    .leg__l2 sup { font-size: 10px; color: var(--red-ink); }
    .leg__b .ui-tag { grid-column: 2; grid-row: 1 / span 2; }
    .leg__chev { grid-column: 3; grid-row: 1 / span 2; color: var(--ink-3); font-size: 18px; }
    .stop { display: flex; align-items: center; gap: 6px; padding: 4px 10px; font-size: 12.5px; color: var(--ink-2); }
    .stop.is-night { color: var(--amber-ink); font-weight: 600; }
    .rc__f { margin: 8px 0 0; font-size: 12.5px; color: var(--ink-2); }
    .more { margin-top: 10px; font-size: 13px; min-height: 44px; }
    .empty { padding: 14px 16px; display: grid; gap: 8px; justify-items: start; }
    .empty p { margin: 0; font-size: 14px; }
    .near { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .foot { margin: 16px 0 0; font-size: 12px; text-align: center; }
  `],
})
export class SearchPage {
  protected readonly t = t;
  protected readonly state = inject(AppStateService);
  private readonly prefs = inject(PrefsService);
  private readonly router = inject(Router);
  private readonly airports = inject(AirportIndexService);

  /** Path params (component input binding). */
  readonly orig = input<string>();
  readonly dest = input<string>();
  /** Query params. */
  readonly dep = input<string>();
  readonly ret = input<string>();
  readonly sort = input<string>();

  protected readonly maxLegs = DEFAULT_MAX_LEGS;
  protected readonly mct = computed(() => {
    const buffer = routeOptionsFor(this.state.connect()).standbyBuffer ?? 0;
    return { domestic: MIN_CONNECT.domestic + buffer, international: MIN_CONNECT.international + buffer };
  });
  private readonly all = signal<Record<'out' | 'home', boolean>>({ out: false, home: false });
  private readonly ext = signal<Record<'out' | 'home', { before: number; after: number }>>({
    out: { before: 0, after: 0 }, home: { before: 0, after: 0 },
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  constructor() {
    // Names and positions of airports Air Canada does not fly to (the empty state's nearest hub).
    void this.airports.ensureLoaded();
    // Keep the picked days in view: the strips start days before them, wider than a phone.
    effect(() => {
      this.strips();
      afterNextRender(() => this.centerStrips(), { injector: this.injector });
    });
  }

  /** Scrolls each strip so its selected day sits in the middle (no page scroll). */
  private centerStrips(): void {
    for (const sel of Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('app-day-count-strip [aria-selected="true"]'))) {
      const track = sel.parentElement;
      if (!track) continue;
      const a = sel.getBoundingClientRect(), b = track.getBoundingClientRect();
      track.scrollLeft += a.left - b.left - (b.width - a.width) / 2;
    }
  }

  /** Today at the From airport (the airport's zone; UTC when unknown). */
  private readonly todayFrom = computed(() => {
    const from = (this.orig() ?? '').toUpperCase();
    return todayKey(this.tzOf(from), this.state.nowMs());
  });

  protected readonly query = computed(() =>
    readSearch(this.orig(), this.dest(), { dep: this.dep(), ret: this.ret(), sort: this.sort() }, this.todayFrom()));

  private readonly opts = computed(() => routeOptionsFor(this.state.connect()));
  private readonly loading = computed(() => this.state.dataLoad() === 'loading');
  private readonly fmt = computed(() => this.state.timeFormat());

  private readonly name = (code: string) => this.airports.airport(code)?.city ?? null;

  protected place(code: string): string {
    return placeOf(code, this.name);
  }

  private tzOf(code: string): string {
    return airportTz(code);
  }

  protected readonly sections = computed<Section[]>(() => {
    const q = this.query();
    if (!q) return [];
    const opts = this.opts();
    const fmt = this.fmt();
    const out: Section[] = [];
    const mk = (id: Section['id'], from: string, to: string, day: string): Section => {
      const today = todayKey(this.tzOf(from), this.state.nowMs());
      const its = this.loading() ? [] : resultsOn(from, to, day, opts, q.sort, today, coverageFor(from));
      return {
        id, from, to, day,
        cards: its.map(it => cardOf(it, fmt, this.name)),
        heading: t(id === 'out' ? 'planner.search.outHeading' : 'planner.search.homeHeading', { date: this.shortDate(day) }),
      };
    };
    out.push(mk('out', q.from, q.to, q.dep));
    if (q.ret) out.push(mk('home', q.to, q.from, q.ret));
    return out;
  });

  /** Some section lists an itinerary (the sort is hidden otherwise). */
  protected readonly hasResults = computed(() => this.sections().some(s => s.cards.length > 0));

  /** The partner sort is offered only when some result has a partner flight. */
  protected readonly sortOptions = computed<SegOption[]>(() => {
    const base: SegOption[] = [
      { value: 'arrival', label: t('planner.search.sort.arrival') },
      { value: 'legs', label: t('planner.search.sort.legs') },
    ];
    return anyPartner(...this.sections().map(s => s.cards.map(c => c.it)))
      ? [...base, { value: 'partner', label: t('planner.search.sort.partner') }]
      : base;
  });

  protected readonly announce = computed(() => this.sections().map(s => `${s.heading}: ${t('planner.search.count', { n: s.cards.length })}`).join('. '));

  private readonly strips = computed(() => {
    const q = this.query();
    const res: Record<'out' | 'home', ReturnType<typeof dayCounts>> = { out: [], home: [] };
    if (!q) return res;
    const opts = this.opts();
    const ext = this.ext();
    const mk = (from: string, to: string, center: string, e: { before: number; after: number }, min: string | null) => {
      const today = todayKey(this.tzOf(from), this.state.nowMs());
      const keys = stripKeys(center, STRIP_SPAN + e.before, STRIP_SPAN + e.after, today);
      return dayCounts(from, to, keys, opts, { today, coverage: coverageFor(from), loading: this.loading(), fmt: this.fmt(), min });
    };
    res.out = mk(q.from, q.to, q.dep, ext.out, null);
    if (q.ret) res.home = mk(q.to, q.from, q.ret, ext.home, q.dep);
    return res;
  });

  protected strip(id: 'out' | 'home') {
    return this.strips()[id];
  }

  protected visible(s: Section): CardView[] {
    return this.all()[s.id] ? s.cards : s.cards.slice(0, CARDS_SHOWN);
  }

  protected empty(s: Section) {
    return emptyView(s.from, s.to, s.day, {
      today: todayKey(this.tzOf(s.from), this.state.nowMs()),
      coverage: coverageFor(s.from),
      dateLabel: k => this.shortDate(k),
      pos: c => this.airports.position(c),
    });
  }

  protected suggest(s: Section) {
    return nearestDays(this.strip(s.id), s.day);
  }

  /** With overnight connections off: how many more itineraries allowing them would show. */
  protected overnightMore(s: Section): number {
    const o = this.opts();
    if (o.allowOvernight) return 0;
    const today = todayKey(this.tzOf(s.from), this.state.nowMs());
    return resultsOn(s.from, s.to, s.day, { ...o, allowOvernight: true }, 'arrival', today, coverageFor(s.from)).length;
  }

  protected shortDate(key: string): string {
    return formatKey(key, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  protected longDate(key: string): string {
    return longDay(key);
  }

  protected km(n: number): string {
    return formatKm(n);
  }

  private go(patch: Partial<{ dep: string; ret: string | null; sort: RouteSort }>, from?: string): void {
    const q = this.query();
    if (!q) return;
    const next = { ...q, ...patch };
    if (next.ret && next.ret <= next.dep) next.ret = null;
    void this.router.navigate(searchPath(from ?? q.from, q.to), {
      queryParams: { ...this.state.globalParams(), ...searchParams(next) }, replaceUrl: !from,
    });
  }

  protected setSort(v: string | null | undefined): void {
    if (v === 'arrival' || v === 'legs' || v === 'partner') this.go({ sort: v });
  }

  protected pickDay(id: 'out' | 'home', key: string): void {
    this.all.update(a => ({ ...a, [id]: false }));
    this.go(id === 'out' ? { dep: key } : { ret: key });
  }

  protected extend(id: 'out' | 'home', dir: -1 | 1): void {
    this.ext.update(e => ({ ...e, [id]: dir < 0 ? { ...e[id], before: e[id].before + 7 } : { ...e[id], after: e[id].after + 7 } }));
  }

  protected showAll(id: 'out' | 'home'): void {
    this.all.update(a => ({ ...a, [id]: true }));
  }

  /** The empty state's "Search from YVR": the planner when To is a destination, else these results from the hub. */
  protected searchFrom(hub: string): void {
    const q = this.query();
    if (!q) return;
    if (findDestination(q.to)) {
      this.state.useHub(hub);
      void this.router.navigate(planPath(q.to), { queryParams: { from: hub, dep: q.dep, ...(q.ret ? { ret: q.ret } : {}) } });
      return;
    }
    this.go({}, hub);
  }

  protected includeOvernight(): void {
    this.prefs.update({ allowOvernight: true });
  }

  protected back(): void {
    this.state.goBack(['/']);
  }
}
