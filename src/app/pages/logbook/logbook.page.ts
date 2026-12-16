import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { placesPath } from '../../extras/links';
import { formatNumber, t } from '../../i18n/t';
import { IconComponent } from '../../components/shared/icons.component';
import { scheduleDetail } from '../../logbook/resolve';
import { aroundEarthLabel, boardedFlights, statsOf } from '../../logbook/logbook';
import { milestones } from '../../logbook/milestones';
import { canStoreSeen, loadSeen, saveSeen, unseen } from '../../logbook/seen';
import { achievements, inspirationStamps, placeStamps, stampAngle } from '../../logbook/stamps';
import { AppStateService } from '../../state/app-state.service';
import { PrefsService } from '../../state/prefs.service';
import { TripsService } from '../../trips/trips.service';
import { hubDisplayName } from '../../ui/format';
import { airportName } from '../../utils/airports';
import { regionVar } from '../../utils/region-color';
import { formatKey } from '../../utils/time';
import { HomeButtonComponent } from '../../components/shared/home-button.component';

/**
 * Logbook (/logbook): what you have flown, counted from boarded flights
 * only, and a passport-style page of stamps. Everything is computed from the
 * trips and flight log on this phone each time; nothing extra is stored.
 * Facts and counts only: no streaks, points or targets. Achievement stamps
 * are listed apart, and only once earned.
 */
@Component({
  selector: 'app-logbook-page',
  standalone: true,
  imports: [HomeButtonComponent, IconComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui-page ui-page--bare lb">
      <header class="lb__head">
        <button type="button" class="ui-circ ui-circ--glass" [attr.aria-label]="t('trips.detail.back')" (click)="back()"><app-icon name="arrow-left" [size]="18" /></button>
        <h1 class="ui-h3">{{ t('logbook.title') }}</h1>
        <app-home-button />
      </header>

      <a class="lb__places" [routerLink]="placesLink" [queryParams]="state.globalParams()" data-link-places>{{ t('logbook.places.title') }} <span aria-hidden="true">›</span></a>

      @let s = stats();
      @if (s.flights === 0) {
        <section class="ui-card lb__empty" data-empty>
          <h2 class="ui-h3">{{ t('logbook.emptyTitle') }}</h2>
          <p class="ui-sub">{{ t('logbook.emptyText') }}</p>
        </section>
      } @else {
        <section class="tiles" [attr.aria-label]="t('logbook.totals')" data-stats>
          <div class="tile" data-flights><b class="tn">{{ s.flights }}</b>{{ ' ' }}<span>{{ t('logbook.unit.flights', { n: s.flights }) }}</span></div>
          <div class="tile" data-km>
            <b class="tn">{{ num(s.km) }}</b>{{ ' ' }}<span>{{ km }}</span>
            @if (earth()) { <small data-earth>{{ earth() }}</small> }
          </div>
          <div class="tile" data-countries><b class="tn">{{ s.countries.length }}</b>{{ ' ' }}<span>{{ t('logbook.unit.countries', { n: s.countries.length }) }}</span></div>
          <div class="tile" data-cities><b class="tn">{{ s.cities.length }}</b>{{ ' ' }}<span>{{ t('logbook.unit.cities', { n: s.cities.length }) }}</span></div>
        </section>

        <section class="ui-card facts">
          @if (s.longest; as l) {
            <div class="fact" data-longest>
              <span class="fact__k">{{ t('logbook.longest') }}</span>
              <span class="fact__v tn">{{ l.origin }} → {{ l.dest }} · {{ t('logbook.recap.km', { km: num(l.km) }) }}</span>
            </div>
          }
          @if (s.mostFlownRoute; as r) {
            <div class="fact" data-route>
              <span class="fact__k">{{ t('logbook.mostFlown') }}</span>
              <span class="fact__v tn">{{ r.a }} – {{ r.b }} · {{ t('logbook.times', { n: r.count }) }}</span>
            </div>
          }
          @if (s.aircraft.length) {
            <div class="fact fact--col" data-aircraft>
              <span class="fact__k">{{ t('logbook.aircraft') }}</span>
              <ul class="air">
                @for (a of s.aircraft; track a.code) {
                  <li><span>{{ a.name }}</span><span class="tn">{{ a.count }}</span></li>
                }
              </ul>
            </div>
          }
        </section>
      }

      <h2 class="ui-label lb__lbl">{{ t('logbook.stamps') }}</h2>
      @if (stamps().length) {
        <ul class="grid" data-stamps>
          @for (st of stamps(); track st.code) {
            <li class="stamp" [class.stamp--new]="fresh().has('stamp:' + st.code)" [attr.data-new]="fresh().has('stamp:' + st.code) ? '' : null" [style.color]="color(st.region)">
              <svg viewBox="0 0 120 120" width="112" height="112" role="img"
                   [attr.aria-label]="st.count > 1 ? t('logbook.stampTimes', { city: st.city, n: st.count }) : st.city"
                   [style.transform]="'rotate(' + angle(st.code) + 'deg)'">
                <rect x="4" y="4" width="112" height="112" rx="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="7 5" />
                <text x="60" y="62" text-anchor="middle" class="code">{{ st.code }}</text>
                <text x="60" y="82" text-anchor="middle" class="city">{{ st.city }}</text>
                <text x="60" y="100" text-anchor="middle" class="meta">{{ stampMeta(st) }}</text>
              </svg>
            </li>
          }
        </ul>
      } @else {
        <p class="ui-sub lb__ideas" data-ideas-caption>
          {{ t('logbook.ideas', { hub: hubName() }) }}
        </p>
        <ul class="grid grid--faint" data-ideas>
          @for (st of ideas(); track st.code) {
            <li class="stamp stamp--faint" [style.color]="color(st.region)">
              <svg viewBox="0 0 120 120" width="112" height="112" role="img" [attr.aria-label]="t('logbook.ideaAria', { city: st.city })"
                   [style.transform]="'rotate(' + angle(st.code) + 'deg)'">
                <rect x="4" y="4" width="112" height="112" rx="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="7 5" />
                <text x="60" y="66" text-anchor="middle" class="code">{{ st.code }}</text>
                <text x="60" y="88" text-anchor="middle" class="city">{{ st.city }}</text>
              </svg>
            </li>
          }
        </ul>
      }

      @if (marks().length) {
        <h2 class="ui-label lb__lbl">{{ t('logbook.marks') }}</h2>
        <ul class="ach" data-achievements>
          @for (a of marks(); track a.id) {
            <li class="ach__i" [attr.data-ach]="a.id"><b>{{ a.label }}</b><span class="tn">{{ a.detail }}</span></li>
          }
        </ul>
      }

      @if (earned().length) {
        <h2 class="ui-label lb__lbl">{{ t('logbook.milestones') }}</h2>
        <ul class="ach" data-milestones>
          @for (m of earned(); track m.id) {
            <li class="ach__i" [class.ach__i--new]="fresh().has('ms:' + m.id)" [attr.data-ms]="m.id">
              <b>{{ m.label }}</b><span class="tn">{{ m.detail }} · {{ when(m.dateKey) }}</span>
            </li>
          }
        </ul>
      }

      <p class="lb__foot">{{ t('logbook.foot') }}</p>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .lb { max-width: 600px; margin-inline: auto; display: flex; flex-direction: column; }
    .lb__head { display: grid; grid-template-columns: 44px 1fr 44px; align-items: center; gap: 12px; margin-bottom: 4px; }
    .lb__head h1 { margin: 0; text-align: center; }
    .lb__places { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; font-weight: 600; color: var(--blue); align-self: flex-start; }
    .lb__lbl { margin: 22px 4px 8px; font-size: 10.5px; }
    .lb__empty { padding: 16px; margin-top: 12px; display: grid; gap: 4px; }
    .tiles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
    .tile {
      background: var(--surface); border-radius: var(--radius-card); box-shadow: var(--shadow); padding: 14px 16px;
      display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px;
    }
    .tile b { font-family: var(--cond); font-size: 40px; line-height: 1; font-weight: 700; letter-spacing: -.01em; }
    .tile span { font-size: 13.5px; color: var(--ink-2); }
    .tile small { flex-basis: 100%; font-size: 12px; color: var(--ink-2); }
    .facts { margin-top: 10px; padding: 4px 16px; }
    .fact { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--hair); }
    .fact:last-child { border-bottom: 0; }
    .fact--col { display: grid; gap: 6px; justify-content: stretch; }
    .fact__k { font-size: 13.5px; color: var(--ink-2); }
    .fact__v { font-size: 14.5px; font-weight: 650; text-align: right; }
    .air { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; font-size: 14.5px; font-weight: 600; }
    .air li { display: flex; justify-content: space-between; gap: 12px; }
    .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 6px 4px; justify-items: center; }
    .stamp { display: grid; place-items: center; padding: 6px 0; }
    .stamp svg { display: block; overflow: visible; }
    .stamp .code { font-family: var(--cond); font-size: 34px; font-weight: 700; fill: currentColor; letter-spacing: .02em; }
    .stamp .city { font-family: var(--sans); font-size: 10.5px; font-weight: 600; fill: var(--ink); }
    .stamp .meta { font-family: var(--sans); font-size: 9px; fill: var(--ink-2); }
    .stamp--new svg { animation: ink-in 400ms cubic-bezier(.2, .9, .3, 1.2) both; }
    .ach__i--new { animation: ink-in-flat 400ms var(--ease-out) both; }
    @keyframes ink-in { from { opacity: 0; transform: scale(1.5) rotate(-14deg); } }
    @keyframes ink-in-flat { from { opacity: 0; transform: scale(1.12); } }
    @media (prefers-reduced-motion: reduce) { .stamp--new svg, .ach__i--new { animation: none; } }
    .stamp--faint { opacity: .38; }
    .lb__ideas { margin: 0 4px 6px; }
    .ach { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
    .ach__i {
      display: grid; gap: 1px; padding: 9px 14px; border-radius: 14px; background: var(--fill); font-size: 12.5px; color: var(--ink-2);
    }
    .ach__i b { font-size: 14px; color: var(--ink); font-weight: 650; }
    .lb__foot { margin: 20px 8px 0; font-size: 12px; color: var(--ink-2); text-align: center; }
    @media (min-width: 720px) {
      .lb { padding-top: 24px; }
      .tiles { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    }
  `],
})
export class LogbookPage {
  protected readonly t = t;
  protected readonly num = formatNumber;
  /** The unit symbol, the same in both languages. */
  protected readonly km = 'km';
  private readonly trips = inject(TripsService);
  protected readonly state = inject(AppStateService);
  protected readonly placesLink = placesPath();
  private readonly prefs = inject(PrefsService);

  private readonly flights = computed(() => boardedFlights({ outcomes: this.trips.outcomes() }, this.trips.trips(), scheduleDetail));
  protected readonly stats = computed(() => statsOf(this.flights()));
  protected readonly earth = computed(() => aroundEarthLabel(this.stats().aroundEarth));
  protected readonly stamps = computed(() => placeStamps(this.flights()));
  protected readonly marks = computed(() => achievements(this.flights()));
  protected readonly earned = computed(() => milestones(this.flights()));
  /** Stamps and milestones not shown before; fixed when the page opens so they ink in once. */
  protected readonly fresh = signal<ReadonlySet<string>>(new Set());
  protected readonly hubName = computed(() => hubDisplayName(this.prefs.hub()) || airportName(this.prefs.hub()));
  protected readonly ideas = computed(() => inspirationStamps(this.prefs.hub(), 8));

  constructor() {
    let first = true;
    effect(() => {
      const ids = [...this.stamps().map(x => 'stamp:' + x.code), ...this.earned().map(m => 'ms:' + m.id)];
      untracked(() => {
        if (!ids.length) return;
        const seen = loadSeen();
        const storable = canStoreSeen();
        if (first) this.fresh.set(unseen(ids, seen, storable));
        else this.fresh.set(new Set([...this.fresh(), ...unseen(ids, seen, storable)]));
        first = false;
        saveSeen(ids);
      });
    });
  }

  protected when(k: string): string {
    return formatKey(k, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  protected color(region: string): string {
    return regionVar(region);
  }

  protected angle(code: string): number {
    return stampAngle(code);
  }

  protected stampMeta(st: { count: number; firstDateKey: string }): string {
    const when = formatKey(st.firstDateKey, { month: 'short', year: 'numeric' });
    return st.count > 1 ? `${when} · ×${st.count}` : when;
  }

  protected back(): void {
    this.state.goBack(['/profile']);
  }
}
