import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HomeButtonComponent } from '../../components/shared/home-button.component';
import { ThingsCardComponent } from '../../things/things-card.component';
import { IconComponent } from '../../components/shared/icons.component';
import { t } from '../../i18n/t';
import { AirportIndexService } from '../../places/airport-index.service';
import { getOriginCodes } from '../../data/schedule-index';
import { partnerDestinations } from '../../planner/partners';
import { tt } from '../../planner/transat-text';
import { TransatAlsoComponent } from '../../ui/transat-also.component';
import { TransatService } from '../../planner/transat.service';
import { PartnersService } from '../../planner/partners.service';
import { stripKeys, type DayCount } from '../../planner/round-trip';
import { DEFAULT_MAX_LEGS, type RouteOptions, type RouteSort } from '../../planner/route-finder';
import { AppStateService } from '../../state/app-state.service';
import { PrefsService } from '../../state/prefs.service';
import { refFromRouteLeg } from '../../planner/transat-days';
import { startTransatTrip } from '../../trips/transat-trip';
import { TripsService } from '../../trips/trips.service';
import { DayCountStripComponent } from '../../ui/day-count-strip.component';
import { longDayLabel } from '../../ui/format';
import { planPath, searchPath, tripPath } from '../../ui/links';
import { SegComponent, type SegOption } from '../../ui/seg.component';
import { airportTz, findDestination } from '../../utils/airports';
import { formatKm } from '../../utils/geo';
import { formatKey, todayKey } from '../../utils/time';
import {
  type CardView, type TimeFormat, anyPartner, cardOf, connectNumbers, coverageFor, dayCounts, emptyView, longerOn, nearestDays, placeOf, readSearch, resultsOn,
  routeOptionsFor, searchParams,
} from './search-model';

/** Cards listed before "Show N more". */
export const CARDS_SHOWN = 12;
/** Days either side of the picked day on each strip. */
const STRIP_SPAN = 3;

interface Section {
  id: 'out' | 'home';
  from: string;
  to: string;
  day: string;
  cards: CardView[];
  /** Only when cards is empty on an open day: itineraries with no detour cap ("Longer routings"). */
  longer: CardView[];
  heading: string;
}

/** Everything a strip's counts depend on. */
interface StripPlan {
  from: string;
  to: string;
  keys: string[];
  center: string;
  today: string;
  min: string | null;
  token: string;
  opts: RouteOptions;
  loading: boolean;
  fmt: TimeFormat;
}

/** A day whose count is not computed yet (the strip shows a dot). */
function placeholderDay(key: string): DayCount {
  return { key, state: 'loading', total: 0, direct: 0, connecting: 0, hidden: 0, first: null, last: null };
}

/** Runs `fn` when the browser is idle (soon after, without requestIdleCallback); returns the cancel. */
function idle(fn: () => void): () => void {
  const w = globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
  if (w.requestIdleCallback) {
    const h = w.requestIdleCallback(fn, { timeout: 120 });
    return () => w.cancelIdleCallback?.(h);
  }
  const h = setTimeout(fn, 0);
  return () => clearTimeout(h);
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
  imports: [HomeButtonComponent, IconComponent, RouterLink, DayCountStripComponent, SegComponent, NgTemplateOutlet, ThingsCardComponent, TransatAlsoComponent],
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
            @let e = loading() || !noCards(s) ? null : empty(s);
            @if (!e || (e.why !== 'noFrom' && e.why !== 'noTo')) {
              <app-day-count-strip class="strip" [attr.data-strip]="s.id" variant="routes" [days]="strip(s.id)" [selected]="s.day" [year]="year()"
                                   [label]="t('planner.search.stripAria', { from: s.from, to: s.to, date: longDate(s.day) })"
                                   (pick)="pickDay(s.id, $event)" (extend)="extend(s.id, $event)" />
            }
            @if (loading()) {
              <div class="skels" role="status" aria-busy="true" data-loading>
                <span class="ui-visually-hidden">{{ t('planner.search.loading') }}</span>
                @for (i of skeleton; track i) { <div class="skel"></div> }
              </div>
            } @else if (s.cards.length) {
              <p class="cnt ui-sub" [attr.data-count]="s.id">{{ t('planner.search.count', { n: s.cards.length }) }}</p>
              <ng-container *ngTemplateOutlet="list; context: { s: s, cards: s.cards, longer: false }" />
            } @else if (s.longer.length) {
              <div class="ui-card empty" [attr.data-empty]="empty(s).why" role="status">
                <p>{{ empty(s).text }}</p>
              </div>
              <div class="longer" [attr.data-longer]="s.id">
                <p class="longer__h" data-longer-note>{{ t('planner.search.longer') }}</p>
                <p class="cnt ui-sub" [attr.data-count]="s.id">{{ t('planner.search.count', { n: s.longer.length }) }}</p>
                <ng-container *ngTemplateOutlet="list; context: { s: s, cards: s.longer, longer: true }" />
              </div>
            } @else if (partnersDown(s)) {
              <div class="ui-card empty" role="status" data-partners-failed>
                <p>{{ t('planner.search.partnersFailed') }}</p>
                <button type="button" class="ui-btn ui-btn--sm" (click)="retryPartners()" data-partners-retry>{{ t('common.retry') }}</button>
              </div>
            } @else {
              @let e2 = empty(s);
              <div class="ui-card empty" [attr.data-empty]="e2.why" role="status">
                <p>{{ e2.text }}</p>
                @if (e2.routeOnly) { <p class="ui-sub">{{ e2.routeOnly }}</p> }
                @if (e2.nearestHub; as h) {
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
        <ng-template #list let-s="s" let-cards="cards" let-longer="longer">
          <ol class="cards" [attr.data-list]="longer ? null : s.id" [attr.data-list-longer]="longer ? s.id : null">
            @for (c of visible(s, cards); track c.key) {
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
                      @if (l.ext; as x) {
                        <p class="leg__n" data-transat-leg>{{ tt('planner.transat.notAffiliated') }} <a class="ui-link" [href]="x.url" target="_blank" rel="noopener noreferrer"
                          [attr.aria-label]="x.aria">{{ x.text }}</a></p>
                      }
                      @if (l.partner; as p) {
                        <div class="leg__p" data-partner>
                          @if (p.alliance) { <span class="ui-tag ui-tag--neutral" data-alliance>{{ p.alliance }}</span> }
                          @if (p.group) { <span class="ui-tag ui-tag--neutral" data-group>{{ p.group }}</span> }
                          @if (p.codeshare) { <p class="leg__n tn" data-codeshare>{{ p.codeshare }}</p> }
                          <p class="leg__n" data-source>{{ p.before }}<a class="ui-link" [href]="p.url" target="_blank" rel="noopener noreferrer"
                            [attr.aria-label]="p.sourceAria" data-source-link>{{ p.source }}</a>{{ p.after }}</p>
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
                @if (s.id === 'out' && canAdd(c)) {
                  <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm rc__add" [disabled]="trips.readOnly()" (click)="addTrip(c)" data-add-trip>{{ tt('planner.transat.trip.add') }}</button>
                }
              </li>
            }
          </ol>
          @if (cards.length > visible(s, cards).length) {
            <button type="button" class="ui-link more" (click)="showAll(s.id)" data-show-more>{{ t('planner.search.showMore', { n: cards.length - visible(s, cards).length }) }}</button>
          }
        </ng-template>
        <app-transat-also [from]="q.from" [to]="q.to" />
        <app-things-card class="things" variant="sheet" [code]="q.to" [place]="place(q.to)" data-search-things />
        <p class="foot ui-sub">{{ t('planner.search.note', { n: maxLegs, ac: mct().ac, partner: mct().partner }) }}</p>
        @if (partnerShown()) { <p class="foot ui-sub" data-partner-note>{{ t('planner.search.partnerNote') }}</p> }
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
    .sort ::ng-deep .seg__b { min-height: 44px; white-space: normal; text-align: center; line-height: 1.15; }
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
    .leg__p { display: grid; justify-items: start; gap: 4px; padding: 4px 10px 6px; }
    .leg__n { margin: 0; font-size: 12.5px; color: var(--ink-2); overflow-wrap: anywhere; }
    .leg__n a { text-decoration: underline; text-underline-offset: 2px; display: inline-block; padding: 4px 0; }
    .stop { display: flex; align-items: center; gap: 6px; padding: 4px 10px; font-size: 12.5px; color: var(--ink-2); }
    .stop.is-night { color: var(--amber-ink); font-weight: 600; }
    .rc__f { margin: 8px 0 0; font-size: 12.5px; color: var(--ink-2); }
    .rc__add { margin-top: 10px; }
    .more { margin-top: 10px; font-size: 13px; min-height: 44px; }
    .longer { margin-top: 14px; }
    .longer__h { margin: 0 0 4px; font-size: 14px; font-weight: 650; color: var(--amber-ink); }
    .empty { padding: 14px 16px; display: grid; gap: 8px; justify-items: start; }
    .empty p { margin: 0; font-size: 14px; }
    .near { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .skels { display: grid; gap: 10px; }
    .skel { height: 96px; border-radius: var(--radius-card, 16px); background: var(--fill); }
    .things { margin-top: 16px; }
    .foot { margin: 16px 0 0; font-size: 12px; text-align: center; }
  `],
})
export class SearchPage {
  protected readonly t = t;
  protected readonly tt = tt;
  protected readonly state = inject(AppStateService);
  private readonly prefs = inject(PrefsService);
  private readonly router = inject(Router);
  private readonly airports = inject(AirportIndexService);
  private readonly partners = inject(PartnersService);
  private readonly transat = inject(TransatService);
  protected readonly trips = inject(TripsService);

  /** Path params (component input binding). */
  readonly orig = input<string>();
  readonly dest = input<string>();
  /** Query params. */
  readonly dep = input<string>();
  readonly ret = input<string>();
  readonly sort = input<string>();

  protected readonly maxLegs = DEFAULT_MAX_LEGS;
  protected readonly mct = computed(() => connectNumbers(this.state.connect()));
  private readonly all = signal<Record<'out' | 'home', boolean>>({ out: false, home: false });
  private readonly ext = signal<Record<'out' | 'home', { before: number; after: number }>>({
    out: { before: 0, after: 0 }, home: { before: 0, after: 0 },
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  constructor() {
    // Names and positions of airports Air Canada does not fly to (the empty state's nearest hub).
    void this.airports.ensureLoaded();
    // Partner flights (partners.json) join the search as soon as the file is in.
    void this.partners.ensureLoaded();
    // Keep the picked days in view: the strips start days before them, wider than a phone.
    effect(() => {
      this.stripPlan();
      afterNextRender(() => this.centerStrips(), { injector: this.injector });
    });
    // The ±3-day strips count itineraries for seven days: after the cards have painted, one day per idle slice.
    effect(() => {
      const plan = this.stripPlan();
      untracked(() => this.startStrips(plan));
    });
    // ?sort=partner when no result has a partner flight: back to the default order.
    effect(() => {
      const q = this.query();
      if (!q || q.sort !== 'partner' || this.loading()) return;
      const lists = this.sections().flatMap(s => [s.cards, s.longer]).map(l => l.map(c => c.it));
      if (!anyPartner(...lists)) untracked(() => this.go({ sort: 'arrival' }));
    });
    inject(DestroyRef).onDestroy(() => {
      this.gen++;
      this.cancelSlice?.();
    });
  }

  /** An Air Transat itinerary (every leg a published Air Transat flight) can be saved to trips; Air Canada results are unchanged. */
  protected canAdd(c: CardView): boolean {
    return c.it.legs.length > 0 && c.it.legs.every(l => l.carrier === 'TS' && l.kind === 'published' && !!l.flightNumber);
  }

  /** Starts a trip from an Air Transat result: its flights are saved as seen, with no Air Canada lookup or link. */
  protected addTrip(c: CardView): void {
    const q = this.query();
    if (!q || !this.canAdd(c) || this.trips.readOnly()) return;
    const trip = startTransatTrip(this.trips, { fallbackHub: this.state.hub(), out: c.it.legs.map(refFromRouteLeg), ret: q.ret });
    this.state.flash(tt('planner.transat.trip.added'), { label: t('common.open'), run: () => void this.router.navigate(tripPath(trip.id), { queryParams: this.state.globalParams() }) });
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
  protected readonly skeleton = [0, 1, 2];

  /**
   * The page waits on partners.json only when the To it lists may need partner flights: an airport Air Canada does not
   * fly to, or one the file lists. A plain Air Canada route paints at once and picks the partner legs up when the file is in.
   */
  private readonly waitsOnPartners = computed(() => {
    const q = this.query();
    const st = this.partners.status();
    if (!q || (st !== 'idle' && st !== 'loading')) return false;
    return !getOriginCodes(q.to).length || partnerDestinations().includes(q.to);
  });
  protected readonly loading = computed(() => this.state.dataLoad() === 'loading' || this.waitsOnPartners());

  /** partners.json failed and this To may need it: the page says so instead of claiming there is no routing. */
  protected partnersDown(s: Section): boolean {
    return this.partners.status() === 'error' && !getOriginCodes(s.to).length;
  }

  protected retryPartners(): void {
    void this.partners.ensureLoaded(true);
  }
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
    // The cards follow the partner legs once the file is installed (also on an Air Canada route, which painted before).
    this.partners.status();
    const opts = this.opts();
    const fmt = this.fmt();
    const out: Section[] = [];
    const mk = (id: Section['id'], from: string, to: string, day: string): Section => {
      const today = todayKey(this.tzOf(from), this.state.nowMs());
      const its = this.loading() ? [] : resultsOn(from, to, day, opts, q.sort, today, coverageFor(from));
      const longer = this.loading() || its.length ? [] : longerOn(from, to, day, opts, q.sort, today, coverageFor(from));
      return {
        id, from, to, day,
        cards: its.map(it => cardOf(it, fmt, this.name)),
        longer: longer.map(it => cardOf(it, fmt, this.name)),
        heading: t(id === 'out' ? 'planner.search.outHeading' : 'planner.search.homeHeading', { date: this.shortDate(day) }),
      };
    };
    out.push(mk('out', q.from, q.to, q.dep));
    if (q.ret) out.push(mk('home', q.to, q.from, q.ret));
    return out;
  });

  /** Some card has a partner flight: the footer explains their terms. */
  protected readonly partnerShown = computed(() => anyPartner(...this.sections().flatMap(s => [s.cards, s.longer]).map(l => l.map(c => c.it))));

  /** Some section lists an itinerary (the sort is hidden otherwise). */
  protected readonly hasResults = computed(() => this.sections().some(s => s.cards.length > 0 || s.longer.length > 0));

  /** The partner sort is offered only when some result has a partner flight. */
  protected readonly sortOptions = computed<SegOption[]>(() => {
    const base: SegOption[] = [
      { value: 'arrival', label: t('planner.search.sort.arrival') },
      { value: 'legs', label: t('planner.search.sort.legs') },
    ];
    return anyPartner(...this.sections().flatMap(s => [s.cards, s.longer]).map(l => l.map(c => c.it)))
      ? [...base, { value: 'partner', label: t('planner.search.sort.partner') }]
      : base;
  });

  protected readonly announce = computed(() => this.loading() ? '' : this.sections().map(s => `${s.heading}: ${t('planner.search.count', { n: s.cards.length || s.longer.length })}`).join('. '));

  /** What each strip counts: its days and the inputs that decide the counts (the token changes when they do). */
  private readonly stripPlan = computed(() => {
    const q = this.query();
    const out: Record<'out' | 'home', StripPlan | null> = { out: null, home: null };
    if (!q) return out;
    const opts = this.opts();
    const ext = this.ext();
    const loading = this.loading();
    const fmt = this.fmt();
    const partners = this.partners.status();
    const mk = (from: string, to: string, center: string, e: { before: number; after: number }, min: string | null): StripPlan => {
      const today = todayKey(this.tzOf(from), this.state.nowMs());
      const keys = stripKeys(center, STRIP_SPAN + e.before, STRIP_SPAN + e.after, today);
      const token = [from, to, today, min, loading, fmt, opts.minConnect, opts.maxLayover, opts.allowOvernight, partners].join('|');
      return { from, to, keys, center, today, min, token, opts, loading, fmt };
    };
    out.out = mk(q.from, q.to, q.dep, ext.out, null);
    if (q.ret) out.home = mk(q.to, q.from, q.ret, ext.home, q.dep);
    return out;
  });

  /** Counts computed so far, per strip (reset when the token changes). */
  private readonly stripDone = signal<Record<'out' | 'home', { token: string; days: Record<string, DayCount> }>>({
    out: { token: '', days: {} }, home: { token: '', days: {} },
  });
  private gen = 0;
  private cancelSlice: (() => void) | null = null;

  private readonly strips = computed(() => {
    const plan = this.stripPlan();
    const done = this.stripDone();
    const res: Record<'out' | 'home', DayCount[]> = { out: [], home: [] };
    for (const id of ['out', 'home'] as const) {
      const p = plan[id];
      if (!p) continue;
      const d = done[id].token === p.token ? done[id].days : {};
      res[id] = p.keys.map(key => d[key] ?? placeholderDay(key));
    }
    return res;
  });

  /** Computes the missing strip days one per idle slice, the picked day's neighbours first. */
  private startStrips(plan: Record<'out' | 'home', StripPlan | null>): void {
    this.cancelSlice?.();
    const gen = ++this.gen;
    this.stripDone.update(d => ({
      out: plan.out && d.out.token === plan.out.token ? d.out : { token: plan.out?.token ?? '', days: {} },
      home: plan.home && d.home.token === plan.home.token ? d.home : { token: plan.home?.token ?? '', days: {} },
    }));
    const queue: { id: 'out' | 'home'; key: string }[] = [];
    for (const id of ['out', 'home'] as const) {
      const p = plan[id];
      if (!p) continue;
      const have = this.stripDone()[id].days;
      const dist = (k: string) => Math.abs(Date.parse(k) - Date.parse(p.center));
      for (const key of [...p.keys].sort((a, b) => dist(a) - dist(b))) if (!have[key]) queue.push({ id, key });
    }
    const step = () => {
      this.cancelSlice = null;
      if (gen !== this.gen) return;
      const job = queue.shift();
      if (!job) return;
      const p = plan[job.id]!;
      const day = dayCounts(p.from, p.to, [job.key], p.opts, { today: p.today, coverage: coverageFor(p.from), loading: p.loading, fmt: p.fmt, min: p.min })[0];
      this.stripDone.update(d => ({ ...d, [job.id]: { token: p.token, days: { ...d[job.id].days, [job.key]: day } } }));
      if (queue.length) this.cancelSlice = idle(step);
    };
    if (queue.length) afterNextRender(() => { if (gen === this.gen) this.cancelSlice = idle(step); }, { injector: this.injector });
  }

  /** Four-digit year of today at the From airport: dates in other years carry their year. */
  protected readonly year = computed(() => this.todayFrom().slice(0, 4));

  protected strip(id: 'out' | 'home') {
    return this.strips()[id];
  }

  protected noCards(s: Section): boolean {
    return !s.cards.length && !s.longer.length;
  }

  protected visible(s: Section, cards: CardView[]): CardView[] {
    return this.all()[s.id] ? cards : cards.slice(0, CARDS_SHOWN);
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
    return formatKey(key, { weekday: 'short', month: 'short', day: 'numeric', ...(key.slice(0, 4) !== this.year() ? { year: 'numeric' } : {}) });
  }

  protected longDate(key: string): string {
    return longDayLabel(key, this.todayFrom());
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
