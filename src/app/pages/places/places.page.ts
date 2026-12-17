import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { HomeButtonComponent } from '../../components/shared/home-button.component';
import { IconComponent } from '../../components/shared/icons.component';
import { intlLocale } from '../../i18n/locale';
import { formatNumber, t } from '../../i18n/t';
import { scheduleDetail } from '../../logbook/resolve';
import { boardedFlights } from '../../logbook/logbook';
import {
  type PlacesPrefs, ALL_COUNTRIES, countryLabel, flownCountries, isCounted, loadPlacesPrefs, placesView, savePlacesPrefs, toggleCountry,
} from '../../logbook/places';
import { flagsOf, placesFilename, renderPlacesCard } from '../../share/places-card';
import { SHARE_ENV, shareImage } from '../../share/share-out';
import { AppStateService } from '../../state/app-state.service';
import { GeoService } from '../../state/geo.service';
import { PrefsService } from '../../state/prefs.service';
import { TripsService } from '../../trips/trips.service';
import { GlassSheetComponent } from '../../ui/glass-sheet.component';
import { flagFromIso2 } from '../../utils/flags';

const MAP_W = 640;
const MAP_H = 330;

/**
 * Places I've been (/places): countries, airports, flights and distance from
 * the flights you boarded, a world map with a dot per airport, a year filter,
 * countries you add or remove by hand and a shareable image. All computed on
 * this phone; the only thing stored is the small preferences record
 * (logbook/places.ts). Counts only: no rankings, no percentiles.
 */
@Component({
  selector: 'app-places-page',
  standalone: true,
  imports: [HomeButtonComponent, IconComponent, GlassSheetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui-page ui-page--bare pl">
      <header class="pl__head">
        <button type="button" class="ui-circ ui-circ--glass" [attr.aria-label]="t('trips.detail.back')" data-back (click)="back()"><app-icon name="arrow-left" [size]="18" /></button>
        <h1 class="ui-h3">{{ t('logbook.places.title') }}</h1>
        <app-home-button />
      </header>

      @if (view().years.length) {
        <div class="pl__years" role="group" [attr.aria-label]="t('logbook.places.year')" data-years>
          <button type="button" class="chip" [attr.aria-pressed]="effectiveYear() === null" data-year="all" (click)="year.set(null)">{{ t('logbook.places.allYears') }}</button>
          @for (y of view().years; track y) {
            <button type="button" class="chip" [attr.aria-pressed]="effectiveYear() === y" [attr.data-year]="y" (click)="year.set(y)">{{ y }}</button>
          }
        </div>
      }

      <section class="tiles" [attr.aria-label]="t('logbook.totals')" data-stats>
        <div class="tile" data-countries><b class="tn">{{ view().countries.length }}</b>{{ ' ' }}<span>{{ t('logbook.places.unit.countries', { n: view().countries.length }) }}</span></div>
        <div class="tile" data-airports><b class="tn">{{ view().airports.length }}</b>{{ ' ' }}<span>{{ t('logbook.places.unit.airports', { n: view().airports.length }) }}</span></div>
        <div class="tile" data-flights><b class="tn">{{ view().flights }}</b>{{ ' ' }}<span>{{ t('logbook.unit.flights', { n: view().flights }) }}</span></div>
        <div class="tile" data-km><b class="tn">{{ num(view().km) }}</b>{{ ' ' }}<span>km</span></div>
      </section>

      @if (!view().flights && !view().countries.length) {
        <section class="ui-card pl__empty" data-empty>
          <h2 class="ui-h3">{{ t('logbook.places.emptyTitle') }}</h2>
          <p class="ui-sub">{{ t('logbook.places.emptyText') }}</p>
        </section>
      }

      <figure class="map" data-map>
        <svg [attr.viewBox]="'0 0 ' + mapW + ' ' + mapH" role="img" [attr.aria-label]="t('logbook.places.map')">
          <rect class="sea" [attr.width]="mapW" [attr.height]="mapH" />
          @if (landPath(); as d) { <path class="land" [attr.d]="d" /> }
          @for (p of dots(); track p.code) {
            <circle class="dot" [attr.cx]="p.x" [attr.cy]="p.y" r="6" [attr.data-dot]="p.code" />
          }
        </svg>
      </figure>

      <label class="hide" data-hide-home>
        <input type="checkbox" [checked]="prefs().hideHome" (change)="setHideHome($any($event.target).checked)" />
        <span><b>{{ t('logbook.places.hideHome') }}</b><small>{{ t('logbook.places.hideHomeHint') }}</small></span>
      </label>

      <h2 class="ui-label pl__lbl">{{ t('logbook.places.countriesH') }}</h2>
      @if (view().countries.length) {
        <ul class="flags" data-countries-list>
          @for (c of view().countries; track c.iso2) {
            <li [attr.data-iso]="c.iso2"><span aria-hidden="true">{{ flag(c.iso2) }}</span> {{ c.name }}@if (c.manual) { <small>{{ t('logbook.places.byYou') }}</small> }</li>
          }
        </ul>
      } @else {
        <p class="ui-sub pl__none">{{ t('logbook.places.none') }}</p>
      }

      <div class="acts">
        <button type="button" class="ui-btn ui-btn--ghost" data-edit (click)="editing.set(true)">{{ t('logbook.places.edit') }}</button>
        <button type="button" class="ui-btn ui-btn--dark" data-share-places [disabled]="busy() || !view().countries.length" (click)="share()">
          <app-icon name="share" [size]="17" /> {{ t('logbook.places.share') }}</button>
      </div>

      @if (editing()) {
        <app-glass-sheet [title]="t('logbook.places.edit')" [open]="true" (closed)="editing.set(false)">
          <p class="ui-sub">{{ t('logbook.places.editHint') }}</p>
          <label class="find"><span class="ui-label">{{ t('logbook.places.search') }}</span>
            <input type="search" autocomplete="off" data-country-search [value]="query()" (input)="query.set($any($event.target).value)" /></label>
          <ul class="pick" data-country-pick>
            @for (c of pickList(); track c.iso2) {
              <li>
                <button type="button" class="row" [attr.aria-pressed]="c.on" [attr.data-pick]="c.iso2" (click)="toggle(c.iso2)">
                  <span aria-hidden="true">{{ flag(c.iso2) }}</span>
                  <span class="row__n">{{ c.name }}</span>
                  <span class="row__s">{{ c.on ? t('logbook.places.counted') : t('logbook.places.notCounted') }}</span>
                  <span class="row__t" aria-hidden="true">{{ c.on ? '✓' : '+' }}</span>
                </button>
              </li>
            }
          </ul>
          <button type="button" class="ui-btn ui-btn--sm ui-btn--dark done" (click)="editing.set(false)">{{ t('logbook.places.done') }}</button>
        </app-glass-sheet>
      }

      <p class="pl__foot">{{ t('logbook.places.foot') }}</p>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .pl { max-width: 600px; margin-inline: auto; display: flex; flex-direction: column; }
    .pl__head { display: grid; grid-template-columns: 44px 1fr 44px; align-items: center; gap: 12px; margin-bottom: 4px; }
    .pl__head h1 { margin: 0; text-align: center; }
    .pl__lbl { margin: 20px 4px 8px; font-size: 10.5px; }
    .pl__empty { padding: 16px; margin-top: 12px; display: grid; gap: 4px; }
    .pl__none { margin: 0 4px; }
    .pl__years { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .chip {
      min-height: 44px; padding: 0 16px; border-radius: 22px; border: 0; background: var(--fill); color: var(--ink);
      font: 600 14px/1 var(--sans); cursor: pointer;
    }
    .chip[aria-pressed='true'] { background: var(--ink); color: var(--surface); }
    .tiles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 12px; }
    .tile {
      background: var(--surface); border-radius: var(--radius-card); box-shadow: var(--shadow); padding: 14px 16px;
      display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px;
    }
    .tile b { font-family: var(--cond); font-size: 40px; line-height: 1; font-weight: 700; letter-spacing: -.01em; }
    .tile span { font-size: 13.5px; color: var(--ink-2); }
    .map { margin: 12px 0 0; border-radius: var(--radius-card); overflow: hidden; box-shadow: var(--shadow); background: var(--sea); }
    .map svg { display: block; width: 100%; height: auto; }
    .sea { fill: var(--sea); }
    .land { fill: var(--land); stroke: var(--surface); stroke-width: .6; }
    .dot { fill: var(--red); stroke: var(--surface); stroke-width: 2; }
    .hide { display: flex; align-items: center; gap: 12px; min-height: 44px; margin-top: 12px; padding: 8px 4px; cursor: pointer; }
    .hide input { width: 24px; height: 24px; flex: none; accent-color: var(--blue); }
    .hide b { display: block; font-size: 14.5px; font-weight: 650; }
    .hide small { display: block; font-size: 12.5px; color: var(--ink-2); }
    .flags { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
    .flags li { padding: 9px 14px; border-radius: 14px; background: var(--fill); font-size: 14px; font-weight: 600; }
    .flags small { margin-left: 6px; font-size: 12px; font-weight: 500; color: var(--ink-2); }
    .acts { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
    .acts .ui-btn { flex: 1 1 auto; min-height: 44px; }
    .find { display: grid; gap: 4px; background: var(--fill); border-radius: 14px; padding: 10px 12px; margin: 10px 0; }
    .find input { border: 0; background: none; color: var(--ink); font: 400 16px/1.4 var(--sans); padding: 0; outline: none; min-height: 28px; }
    .find:focus-within { box-shadow: 0 0 0 2px var(--blue); }
    .pick { list-style: none; margin: 0 0 12px; padding: 0; max-height: 44vh; overflow: auto; display: grid; gap: 4px; }
    .row {
      display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; padding: 6px 12px; border: 0; border-radius: 12px;
      background: var(--fill); color: var(--ink); font: 500 15px/1.2 var(--sans); text-align: left; cursor: pointer;
    }
    .row[aria-pressed='true'] { background: var(--blue-soft, var(--fill)); box-shadow: inset 0 0 0 2px var(--blue); }
    .row__n { flex: 1; }
    .row__s { font-size: 12.5px; color: var(--ink-2); }
    .row__t { width: 20px; text-align: center; font-weight: 700; }
    .done { min-height: 44px; width: 100%; }
    .pl__foot { margin: 20px 8px 0; font-size: 12px; color: var(--ink-2); text-align: center; }
    @media (min-width: 720px) { .pl { padding-top: 24px; } .tiles { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  `],
})
export class PlacesPage {
  protected readonly t = t;
  protected readonly num = formatNumber;
  protected readonly mapW = MAP_W;
  protected readonly mapH = MAP_H;
  private readonly trips = inject(TripsService);
  private readonly state = inject(AppStateService);
  private readonly appPrefs = inject(PrefsService);
  private readonly geo = inject(GeoService);
  private readonly env = inject(SHARE_ENV);

  protected readonly prefs = signal<PlacesPrefs>(loadPlacesPrefs());
  protected readonly year = signal<string | null>(null);
  protected readonly editing = signal(false);
  protected readonly query = signal('');
  protected readonly busy = signal(false);

  private readonly flights = computed(() => boardedFlights({ outcomes: this.trips.outcomes() }, this.trips.trips(), scheduleDetail));
  private readonly flown = computed(() => flownCountries(this.flights()));
  /** The hub, and the home airport of every trip (a trip can start from somewhere else), to leave off when asked. */
  private readonly homes = computed(() => [...new Set([this.appPrefs.hub(), ...this.trips.trips().map(t => t.homeAirport)].filter(Boolean))]);
  private readonly allYears = computed(() => placesView(this.flights(), null, this.prefs(), this.homes()));
  /** The selected year, or null (all years) when it no longer has flights: what the page and the image show. */
  protected readonly effectiveYear = computed(() => {
    const y = this.year();
    return y && this.allYears().years.includes(y) ? y : null;
  });
  protected readonly view = computed(() => {
    const y = this.effectiveYear();
    return y ? placesView(this.flights(), y, this.prefs(), this.homes()) : this.allYears();
  });

  private readonly projection = computed(() => geoNaturalEarth1().rotate([-10, 0]).fitExtent([[4, 4], [MAP_W - 4, MAP_H - 4]], { type: 'Sphere' }));
  protected readonly landPath = computed(() => {
    const land = this.geo.land();
    return land ? geoPath(this.projection())(land) : null;
  });
  protected readonly dots = computed(() => {
    const proj = this.projection();
    return this.view().airports.flatMap(a => {
      const p = proj([a.lng, a.lat]);
      return p ? [{ code: a.code, x: Math.round(p[0] * 10) / 10, y: Math.round(p[1] * 10) / 10 }] : [];
    });
  });

  /** Every country, filtered by the search, with whether it is counted in All years. */
  protected readonly pickList = computed(() => {
    const q = this.query().trim().toLowerCase();
    const flown = this.flown();
    const prefs = this.prefs();
    return ALL_COUNTRIES
      .map(iso2 => ({ iso2, name: countryLabel(iso2), on: isCounted(prefs, iso2, flown) }))
      .filter(c => !q || c.name.toLowerCase().includes(q) || c.iso2.toLowerCase() === q)
      .sort((a, b) => Number(b.on) - Number(a.on) || a.name.localeCompare(b.name, intlLocale()));
  });

  constructor() {
    void this.geo.ensureLoaded();
  }

  protected flag(iso2: string): string {
    return flagFromIso2(iso2);
  }

  protected setHideHome(on: boolean): void {
    this.update({ ...this.prefs(), hideHome: on });
  }

  protected toggle(iso2: string): void {
    this.update(toggleCountry(this.prefs(), iso2, this.flown()));
  }

  private update(p: PlacesPrefs): void {
    this.prefs.set(p);
    savePlacesPrefs(p);
  }

  protected async share(): Promise<void> {
    const v = this.view();
    const year = this.effectiveYear();
    const { flags, codes } = flagsOf(v.countries.map(c => c.iso2));
    this.busy.set(true);
    try {
      const blob = await renderPlacesCard({
        period: year ?? t('logbook.places.allYears'),
        line1: `${t('logbook.places.nCountries', { n: v.countries.length })} · ${t('logbook.places.nAirports', { n: v.airports.length })}`,
        line2: `${t('logbook.places.nFlights', { n: v.flights })} · ${formatNumber(v.km)} km`,
        points: v.airports.map(a => [a.lng, a.lat] as [number, number]),
        flags, codes,
      });
      const r = await shareImage(blob, placesFilename(year), t('logbook.places.shareTitle'), this.env());
      if (r === 'downloaded') this.state.flash(t('logbook.places.shareSaved'));
      else if (r === 'failed') this.state.flash(t('logbook.places.shareFailed'));
    } catch {
      this.state.flash(t('logbook.places.shareFailed'));
    } finally {
      this.busy.set(false);
    }
  }

  protected back(): void {
    this.state.goBack(['/trips']);
  }
}
