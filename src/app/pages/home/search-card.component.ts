import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { getCoverage, getDestinationCodes, getOriginCodes } from '../../data/schedule-index';
import { partnerDestinations } from '../../planner/partners';
import { PartnersService } from '../../planner/partners.service';
import { findRoutes } from '../../planner/route-finder';
import { IconComponent } from '../../components/shared/icons.component';
import { locale } from '../../i18n/locale';
import { t } from '../../i18n/t';
import { AirportIndexService } from '../../places/airport-index.service';
import { cityForAirport, checkDates, decideSearch, originFor, type DateProblem, type SearchDecision } from '../../places/airport-search';
import { CityIndexService } from '../../places/city-index.service';
import { countryNameIn } from '../../places/country-names';
import { AirportChoice, AirportFieldComponent } from '../../places/ui/airport-field.component';
import { planParams } from '../../planner/round-trip';
import { AppStateService } from '../../state/app-state.service';
import { hubDisplayName } from '../../ui/format';
import { calendarPath, destPath, planPath, reachPath, searchPath } from '../../ui/links';
import { SegComponent, SegOption } from '../../ui/seg.component';
import { airportTz, findDestination, isHub } from '../../utils/airports';
import { addDays, formatKey, todayKey } from '../../utils/time';
import { DEFAULT_HOME_HHMM, formatHome } from '../reach/reach-model';
import { SearchDraftService } from './search-draft.service';

/**
 * The From / To / Dates search at the top of Home. Both fields take any
 * airport (code, city, airport name or country). Search goes to the round trip
 * planner from a hub to a destination Air Canada flies to, to the multi-leg
 * results page (/search) for a hub as To or a From that is not a hub, and to
 * Reach for an airport the route finder does not reach. A From that is not a
 * hub and has no schedules is replaced by the nearest hub, and a line says so. See decideSearch.
 */
@Component({
  selector: 'app-search-card',
  standalone: true,
  imports: [RouterLink, IconComponent, SegComponent, AirportFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="sc ui-card" [class.sc--open]="open()" role="search" [attr.aria-label]="t('home.find.region')" (submit)="search($event)" novalidate data-search-card>
      @if (!open()) {
        <button type="button" class="sc__sum" data-search-open aria-expanded="false" [attr.aria-label]="t('home.find.summaryAria', { summary: summary() })" (click)="expand()">
          <app-icon name="search" [size]="18" [strokeWidth]="2" />
          <span class="sc__st" data-search-summary>{{ summary() }}</span>
          <app-icon name="chevron-down" [size]="18" [strokeWidth]="2" />
        </button>
      } @else {
        <div class="sc__ft">
          <app-airport-field class="sc__from" role="from" [label]="t('home.find.from')" [value]="from()" (picked)="setFrom($event)" />
          <button type="button" class="sc__swap" (click)="swap()" [attr.aria-label]="t('home.find.swap')" data-swap>
            <app-icon name="swap" [size]="18" [strokeWidth]="2" />
          </button>
          <app-airport-field class="sc__to" role="to" [label]="t('home.find.to')" [value]="to()" (picked)="setTo($event)" />
        </div>
        @if (nearest(); as n) {
          <p class="sc__note ui-sub" data-nearest-hub>{{ t(n.noSchedules ? 'home.find.noSchedules' : 'home.find.nearestHub', { code: n.code, city: n.city, country: n.country, hub: n.hub, hubCode: n.hubCode }) }}</p>
        }
        <app-seg class="sc__trip" glass stretch [ariaLabel]="t('home.find.trip')" [options]="tripOptions()" [value]="trip()"
                 (valueChange)="trip.set($event === 'one' ? 'one' : 'round')" />
        <div class="sc__dates">
          <label class="sc__d"><span>{{ t('home.find.depart') }}</span>
            <input type="date" data-dep [min]="state.todayKey()" [value]="dep()" (input)="setDep($event)"></label>
          @if (trip() === 'round') {
            <label class="sc__d"><span>{{ t('home.find.return') }}</span>
              <input type="date" data-ret [min]="dep() || state.todayKey()" [value]="ret()" (input)="ret.set($any($event.target).value)"></label>
          }
        </div>
        @if (calendarTo(); as code) {
          <a class="ui-link sc__cal" [routerLink]="calendarPath(code)" [queryParams]="calendarParams()" data-pick-calendar>{{ t('home.find.calendar') }}</a>
        }
        <div class="sc__err" aria-live="assertive">@if (error(); as e) { <p class="ui-sub" data-search-error>{{ e }}</p> }</div>
        <div class="sc__go">
          <button type="submit" class="ui-btn ui-btn--dark ui-btn--block" data-search-go [disabled]="busy()" [attr.aria-busy]="busy() ? 'true' : null">{{ t('home.find.search') }}</button>
          <button type="button" class="ui-btn ui-btn--ghost sc__x" data-search-close (click)="collapse()">{{ t('home.find.close') }}</button>
        </div>
      }
    </form>
  `,
  styles: [`
    :host { display: block; }
    .sc { display: grid; gap: 10px; padding: 14px; }
    .sc:not(.sc--open) { padding: 4px; }
    .sc__sum {
      display: flex; align-items: center; gap: 10px; width: 100%; min-height: 48px; padding: 0 12px; border: 0; background: transparent;
      color: var(--ink); font: inherit; font-size: 15px; font-weight: 600; text-align: left; cursor: pointer; border-radius: var(--radius-field);
    }
    .sc__st { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sc__ft {
      display: grid; grid-template-columns: minmax(0, 1fr) 44px; column-gap: 8px; row-gap: 10px; align-items: center;
    }
    .sc__from { grid-column: 1; grid-row: 1; }
    .sc__to { grid-column: 1; grid-row: 2; }
    .sc__swap {
      grid-column: 2; grid-row: 1 / span 2; align-self: center; z-index: 2; width: 44px; height: 44px;
      border-radius: var(--radius-pill); border: 1px solid var(--line); background: var(--surface); color: var(--ink);
      display: grid; place-items: center; cursor: pointer; transform: rotate(90deg);
    }
    .sc__note { margin: 0; }
    .sc__dates { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .sc__d { display: grid; gap: 4px; font-size: 12px; font-weight: 600; color: var(--ink-2); min-width: 0; }
    .sc__d input {
      min-height: 48px; width: 100%; min-width: 0; padding: 0 10px; border: 1px solid var(--line); border-radius: var(--radius-field);
      background: var(--surface); color: var(--ink); font: inherit; font-size: 16px;
    }
    .sc__cal { justify-self: start; min-height: 32px; display: inline-flex; align-items: center; }
    .sc__err { min-height: 0; }
    .sc__err p { margin: 0; color: var(--red-ink); }
    .sc__go { display: grid; grid-template-columns: 1fr auto; gap: 8px; align-items: center; }
    .sc__x { min-height: 44px; }
    @media (min-width: 720px) {
      .sc__ft { grid-template-columns: 1fr auto 1fr; align-items: end; }
      .sc__from, .sc__to, .sc__swap { grid-column: auto; grid-row: auto; }
      .sc__swap { transform: none; margin-bottom: 2px; }
      .sc__dates { max-width: 420px; }
    }
  `],
})
export class SearchCardComponent {
  protected readonly state = inject(AppStateService);
  private readonly router = inject(Router);
  private readonly airports = inject(AirportIndexService);
  private readonly cities = inject(CityIndexService);
  private readonly partners = inject(PartnersService);
  private readonly draft = inject(SearchDraftService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private gone = false;

  protected readonly t = t;
  protected readonly calendarPath = calendarPath;

  /** From starts as the current hub; any airport can replace it until the hub changes. */
  readonly from = computed<AirportChoice | null>(() => {
    const hub = this.state.hub();
    const d = this.draft.from();
    return d && d.hub === hub ? d.choice : { code: hub, label: `${hub} · ${hubDisplayName(hub)}` };
  });
  readonly to = this.draft.to;
  readonly trip = this.draft.trip;
  readonly dep = this.draft.dep;
  readonly ret = this.draft.ret;
  protected readonly open = this.draft.open;
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  protected readonly tripOptions = computed<SegOption[]>(() => [
    { value: 'round', label: t('home.find.roundTrip') },
    { value: 'one', label: t('home.find.oneWay') },
  ]);

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.gone = true; });
    // Dates kept from an earlier visit that have since passed are dropped.
    const today = this.state.todayKey();
    if (this.dep() && this.dep() < today) {
      this.dep.set('');
      this.ret.set('');
    } else if (this.ret() && this.ret() < today) this.ret.set('');
  }

  private readonly pos = (code: string) => this.airports.position(code);

  /** 'YUL · Where to? · Dates', or 'YVR · LIS · Nov 10 – Nov 17' once filled in. */
  protected readonly summary = computed(() => {
    const day = (k: string) => formatKey(k, { month: 'short', day: 'numeric' });
    const dates = !this.dep() ? t('home.find.summaryDates')
      : this.trip() === 'round' && this.ret() ? `${day(this.dep())} – ${day(this.ret())}` : day(this.dep());
    return [this.from()?.code ?? '', this.to()?.code ?? t('home.find.summaryTo'), dates].join(' · ');
  });

  /** The hub a non-hub From with no schedules is searched from (a From with schedules is searched from itself). */
  protected readonly nearest = computed(() => {
    const code = this.from()?.code;
    if (!code) return null;
    const d = this.decision();
    const o = d.kind === 'reach' || d.kind === 'plan' || d.kind === 'sameHub' ? d.origin
      : d.kind === 'routes' && d.fromCode ? { hub: d.from, fromCode: d.fromCode } : null;
    if (!o?.fromCode) return null;
    const a = this.airports.airport(code);
    return {
      code, city: a?.city ?? code, country: a ? countryNameIn(a.iso2, locale()) : '', hub: hubDisplayName(o.hub), hubCode: o.hub,
      noSchedules: getDestinationCodes(code).length === 0,
    };
  });

  /** The destination the calendar picker can open for, when To is one Air Canada flies to. */
  protected readonly calendarTo = computed(() => {
    const code = this.to()?.code;
    return code && findDestination(code) ? code : null;
  });
  protected readonly calendarParams = computed(() => {
    const code = this.from()?.code;
    const o = code ? originFor(code, this.pos) : null;
    return { from: o?.hub ?? this.state.hub(), ...(this.dep() ? { dep: this.dep() } : {}), ...(this.trip() === 'round' && this.ret() ? { ret: this.ret() } : {}) };
  });

  protected expand(): void {
    this.open.set(true);
    // The To field takes the focus (it is the one still to fill in); the fields render on the next change detection.
    setTimeout(() => {
      const target = this.to() ? 'from' : 'to';
      this.host.nativeElement.querySelector<HTMLInputElement>(`input[data-field="${target}"]`)?.focus();
    });
  }

  protected collapse(): void {
    this.error.set('');
    this.open.set(false);
  }

  protected setFrom(c: AirportChoice): void {
    this.draft.from.set(c.code === this.state.hub() ? null : { choice: c, hub: this.state.hub() });
    this.error.set('');
  }

  protected setTo(c: AirportChoice): void {
    this.to.set(c);
    this.error.set('');
    // An airport Air Canada does not fly to may be reached with a partner flight (partners.json).
    if (!isHub(c.code) && !findDestination(c.code)) void this.partners.ensureLoaded();
  }

  protected setDep(e: Event): void {
    const v = (e.target as HTMLInputElement).value;
    this.dep.set(v);
    if (this.ret() && v && this.ret() <= v) this.ret.set('');
  }

  protected swap(): void {
    const f = this.from();
    const t2 = this.to();
    this.to.set(f);
    this.setFrom(t2 ?? { code: this.state.hub(), label: '' });
    this.error.set('');
  }

  /** What Search would do right now (exposed for specs). */
  decision(): SearchDecision {
    return decideSearch({
      from: this.from()?.code ?? '', to: this.to()?.code ?? '',
      dep: this.dep() || null, ret: this.trip() === 'round' ? this.ret() || null : null, pos: this.pos, routable,
    });
  }

  /** The message for a date problem, checked against the airport the search starts from (a hub, or From for /search). */
  private dateError(hub: string): string {
    const dep = this.dep() || null;
    const ret = this.trip() === 'round' ? this.ret() || null : null;
    const today = todayKey(airportTz(hub), this.state.nowMs());
    const p: DateProblem | null = checkDates(dep, ret, today, getCoverage(hub).to);
    if (!p) return '';
    const date = 'date' in p ? formatKey(p.date, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    switch (p.kind) {
      case 'retNoDep': return t('home.find.retNoDep');
      case 'retBeforeDep': return t('home.find.retBeforeDep');
      case 'depPast': return t('home.find.depPast', { date });
      case 'beyond': return t('home.find.beyond', { date });
    }
  }

  /** Makes `hub` the hub of the visit (as a ?from= link would), so the pages and the URL agree with the search. */
  private useHub(hub: string): void {
    const picked = this.draft.from();
    this.state.useHub(hub);
    // A From that is not a hub stays what the traveller picked, now for the new hub.
    if (picked) this.draft.from.set({ choice: picked.choice, hub });
  }

  protected search(e?: Event): void {
    e?.preventDefault();
    if (this.busy()) return;
    this.error.set('');
    // Partner flights decide between results and Reach for an airport Air Canada does not fly to: wait for the file
    // (at most PARTNERS_WAIT_MS; then Reach, which loads it itself), with the button disabled meanwhile.
    const to = this.to()?.code ?? '';
    if (to && !isHub(to) && !findDestination(to) && this.partners.status() !== 'ready') {
      this.busy.set(true);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<void>(resolve => { timer = setTimeout(resolve, PARTNERS_WAIT_MS); });
      void Promise.race([this.partners.ensureLoaded(this.partners.status() === 'error'), limit]).then(() => {
        clearTimeout(timer);
        this.busy.set(false);
        if (!this.gone) this.run();
      });
      return;
    }
    this.run();
  }

  private run(): void {
    const d = this.decision();
    switch (d.kind) {
      case 'unknown':
        this.error.set(t('home.find.pickTo'));
        return;
      case 'same':
        this.error.set(t('home.find.same'));
        return;
      case 'sameHub':
        this.error.set(t('home.find.sameHub', { city: this.airports.airport(this.from()?.code ?? '')?.city ?? d.origin.hub, hub: hubDisplayName(d.origin.hub) }));
        return;
      case 'routes': {
        const msg = this.dateError(d.from);
        if (msg) {
          this.error.set(msg);
          return;
        }
        if (isHub(d.from)) this.useHub(d.from);
        this.open.set(false);
        const today = todayKey(airportTz(d.from), this.state.nowMs());
        // No dates and a To only partner flights reach: the first day with a routing, not a day that has none.
        const dep = d.dep ?? (!getOriginCodes(d.to).length ? firstRoutableDay(d.from, d.to, today) : null) ?? today;
        void this.router.navigate(searchPath(d.from, d.to), {
          queryParams: { ...this.state.globalParams(), dep, ...(d.ret ? { ret: d.ret } : {}) },
        });
        return;
      }
      case 'plan': {
        const msg = this.dateError(d.origin.hub);
        if (msg) {
          this.error.set(msg);
          return;
        }
        const from = d.origin.hub;
        this.useHub(from);
        this.open.set(false);
        if (!d.dep) {
          void this.router.navigate(destPath(d.to), { queryParams: { from } });
          return;
        }
        void this.router.navigate(planPath(d.to), { queryParams: { from, ...planParams({ dep: d.dep, ret: d.ret, out: null, back: null }) } });
        return;
      }
      case 'reach': {
        const msg = this.dateError(d.origin.hub);
        if (msg) {
          this.error.set(msg);
          return;
        }
        void this.goReach(d.to, d.origin.hub, d.dep, d.ret);
      }
    }
  }

  /** Reach takes a place id: a GeoNames city near the airport ('gn-…'). */
  private async goReach(to: string, hub: string, dep: string | null, ret: string | null): Promise<void> {
    this.busy.set(true);
    try {
      let id: string | null = null;
      const a = this.airports.airport(to);
      if (a && (await this.cities.ensureLoaded())) {
        const idx = this.cities.index();
        const rec = idx ? cityForAirport(idx, a) : null;
        if (rec) id = `gn-${rec.geonameId}`;
      }
      if (!id) {
        this.error.set(t('home.find.noCity', { airport: to }));
        return;
      }
      const queryParams: Record<string, string> = { hub };
      if (dep) {
        queryParams['dep'] = dep;
        if (ret) queryParams['home'] = formatHome({ dateKey: ret, hhmm: DEFAULT_HOME_HHMM });
      }
      this.useHub(hub);
      this.open.set(false);
      await this.router.navigate(reachPath(id), { queryParams });
    } finally {
      this.busy.set(false);
    }
  }
}

/** How many days ahead a Search without dates looks for a partner routing. */
const PARTNER_LOOKAHEAD_DAYS = 14;
/** How long Go waits for partners.json before it falls back to Reach. */
export const PARTNERS_WAIT_MS = 4000;

/** The first of the next PARTNER_LOOKAHEAD_DAYS + 1 days (from `today`) on which the finder finds an itinerary; null when none. */
export function firstRoutableDay(from: string, to: string, today: string): string | null {
  for (let i = 0; i <= PARTNER_LOOKAHEAD_DAYS; i++) {
    const k = addDays(today, i);
    if (findRoutes(from, to, k).length > 0) return k;
  }
  return null;
}

/**
 * True when the route finder reaches `to` from `from`: on `dep` when given,
 * else when any published leg lands there. An airport only partner airlines
 * serve (partners.json: SEZ) is routable when the finder, with those legs
 * installed, finds an itinerary on `dep` (without dates: on one of the next
 * two weeks); otherwise it keeps Reach.
 */
export function routable(from: string, to: string, dep: string | null, today?: string): boolean {
  if (getOriginCodes(to).length) return dep ? findRoutes(from, to, dep).length > 0 : true;
  if (!partnerDestinations().includes(to)) return false;
  if (dep) return findRoutes(from, to, dep).length > 0;
  return firstRoutableDay(from, to, today ?? todayKey(airportTz(from))) !== null;
}
