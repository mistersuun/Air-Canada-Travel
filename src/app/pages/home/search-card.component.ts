import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IconComponent } from '../../components/shared/icons.component';
import { t } from '../../i18n/t';
import { AirportIndexService } from '../../places/airport-index.service';
import { cityForAirport, decideSearch, originFor, type SearchDecision } from '../../places/airport-search';
import { CityIndexService } from '../../places/city-index.service';
import { AirportChoice, AirportFieldComponent } from '../../places/ui/airport-field.component';
import { planParams } from '../../planner/round-trip';
import { AppStateService } from '../../state/app-state.service';
import { hubDisplayName } from '../../ui/format';
import { calendarPath, destPath, planPath, reachPath } from '../../ui/links';
import { SegComponent, SegOption } from '../../ui/seg.component';
import { findDestination, isHub } from '../../utils/airports';
import { DEFAULT_HOME_HHMM, formatHome } from '../reach/reach-model';

type TripType = 'round' | 'one';

/**
 * The From / To / Dates search at the top of Home. Both fields take any
 * airport (code, city, airport name or country). Search goes to the round trip
 * planner for a destination Air Canada flies to, and to Reach for any other
 * airport. The planner only knows schedules out of a hub, so a From that is
 * not a hub is replaced by the nearest hub, and a line says so.
 */
@Component({
  selector: 'app-search-card',
  standalone: true,
  imports: [RouterLink, IconComponent, SegComponent, AirportFieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="sc ui-card" role="search" [attr.aria-label]="t('home.find.region')" (submit)="search($event)" novalidate data-search-card>
      <div class="sc__ft">
        <app-airport-field role="from" [label]="t('home.find.from')" [value]="from()" (picked)="setFrom($event)" />
        <button type="button" class="sc__swap" (click)="swap()" [attr.aria-label]="t('home.find.swap')" data-swap>
          <app-icon name="swap" [size]="18" [strokeWidth]="2" />
        </button>
        <app-airport-field role="to" [label]="t('home.find.to')" [value]="to()" (picked)="setTo($event)" />
      </div>
      @if (nearest(); as n) {
        <p class="sc__note ui-sub" data-nearest-hub>{{ t('home.find.nearestHub', { city: n.city, hub: n.hub }) }}</p>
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
      <button type="submit" class="ui-btn ui-btn--dark ui-btn--block" data-search-go [disabled]="busy()">{{ t('home.find.search') }}</button>
    </form>
  `,
  styles: [`
    :host { display: block; }
    .sc { display: grid; gap: 10px; padding: 14px; }
    .sc__ft { display: grid; gap: 10px; position: relative; }
    .sc__swap {
      position: absolute; right: 10px; top: calc(50% - 20px); z-index: 2; width: 44px; height: 44px;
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
    @media (min-width: 720px) {
      .sc__ft { grid-template-columns: 1fr auto 1fr; align-items: end; }
      .sc__swap { position: static; transform: none; margin-bottom: 2px; }
      .sc__dates { max-width: 420px; }
    }
  `],
})
export class SearchCardComponent {
  protected readonly state = inject(AppStateService);
  private readonly router = inject(Router);
  private readonly airports = inject(AirportIndexService);
  private readonly cities = inject(CityIndexService);

  protected readonly t = t;
  protected readonly calendarPath = calendarPath;

  /** From starts as the current hub; any airport can replace it. */
  readonly from = linkedSignal<AirportChoice | null>(() => {
    const hub = this.state.hub();
    return { code: hub, label: `${hub} · ${hubDisplayName(hub)}` };
  });
  readonly to = signal<AirportChoice | null>(null);
  readonly trip = signal<TripType>('round');
  readonly dep = signal('');
  readonly ret = signal('');
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  protected readonly tripOptions = computed<SegOption[]>(() => [
    { value: 'round', label: t('home.find.roundTrip') },
    { value: 'one', label: t('home.find.oneWay') },
  ]);

  private readonly pos = (code: string) => this.airports.position(code);

  /** The hub a non-hub From is searched from. */
  protected readonly nearest = computed(() => {
    const code = this.from()?.code;
    if (!code) return null;
    const o = originFor(code, this.pos);
    if (!o?.fromCode) return null;
    return { city: this.airports.airport(code)?.city ?? code, hub: hubDisplayName(o.hub) };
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

  protected setFrom(c: AirportChoice): void {
    this.from.set(c);
    this.error.set('');
  }

  protected setTo(c: AirportChoice): void {
    this.to.set(c);
    this.error.set('');
  }

  protected setDep(e: Event): void {
    const v = (e.target as HTMLInputElement).value;
    this.dep.set(v);
    if (this.ret() && v && this.ret() <= v) this.ret.set('');
  }

  protected swap(): void {
    const f = this.from();
    this.from.set(this.to());
    this.to.set(f);
    this.error.set('');
  }

  /** What Search would do right now (exposed for specs). */
  decision(): SearchDecision {
    return decideSearch({
      from: this.from()?.code ?? '', to: this.to()?.code ?? '',
      dep: this.dep() || null, ret: this.trip() === 'round' ? this.ret() || null : null, pos: this.pos,
    });
  }

  protected search(e?: Event): void {
    e?.preventDefault();
    this.error.set('');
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
      case 'plan': {
        const from = d.origin.hub;
        if (!d.dep) {
          void this.router.navigate(destPath(d.to), { queryParams: { from } });
          return;
        }
        void this.router.navigate(planPath(d.to), { queryParams: { from, ...planParams({ dep: d.dep, ret: d.ret, out: null, back: null }) } });
        return;
      }
      case 'reach':
        void this.goReach(d.to, d.origin.hub, d.dep, d.ret);
    }
  }

  /** Reach takes a place id: a GeoNames city near the airport ('gn-…'), or the hub itself ('ac-…'). */
  private async goReach(to: string, hub: string, dep: string | null, ret: string | null): Promise<void> {
    this.busy.set(true);
    try {
      let id: string | null = isHub(to) ? `ac-${to}` : null;
      if (!id) {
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
      }
      const queryParams: Record<string, string> = { hub };
      if (dep) {
        queryParams['dep'] = dep;
        if (ret) queryParams['home'] = formatHome({ dateKey: ret, hhmm: DEFAULT_HOME_HHMM });
      }
      await this.router.navigate(reachPath(id), { queryParams });
    } finally {
      this.busy.set(false);
    }
  }
}
