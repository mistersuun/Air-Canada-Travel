import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { HomeButtonComponent } from '../components/shared/home-button.component';
import { IconComponent } from '../components/shared/icons.component';
import { HUBS } from '../data/destinations';
import { TransatService } from '../planner/transat.service';
import { AppStateService } from '../state/app-state.service';
import { MAX_HOME_AREA, PrefsService } from '../state/prefs.service';
import { airportDisplayName } from '../ui/format';
import { destPath } from '../ui/links';
import { findDestination } from '../utils/airports';
import { addDays, diffDays, isDateKey } from '../utils/time';
import { daysText, flagOf } from './labels';
import { REGION_KEYS, homeArea, nonstopFrom, outBack, regionOf, type Carrier, type DestRow, type RegionKey } from './network';
import { op } from './one-pass-text';

/** The default range: the next this many days. */
const DEFAULT_DAYS = 30;
/** The longest range looked at (days). */
const MAX_DAYS = 400;

interface Item {
  code: string;
  flag: string;
  name: string;
  days: string;
  link: boolean;
  /** 'Out YUL, back YQB, YOW', or '' when it does not come back to another home-area airport. */
  back: string;
  backAria: string;
}
interface Section { code: string; title: string; items: Item[]; total: number }

/**
 * From my airports (/nearby): at a glance, the destinations flown nonstop on your airline from each home-area
 * airport (Montréal, Ottawa, Québec, Toronto by default), with the weekdays, a region filter and a date range.
 * A destination you can fly out of one airport and back to a different home-area airport says so ("Out YUL, back
 * YQB ✓"): the way to keep a one-pass trip open. Schedules only; nothing leaves the phone.
 */
@Component({
  selector: 'app-nearby-page',
  standalone: true,
  imports: [HomeButtonComponent, IconComponent, RouterLink, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui-page ui-page--bare nb">
      <div class="top">
        <button type="button" class="ui-circ ui-circ--glass" [attr.aria-label]="op('onepass.nearby.back')" (click)="back()" data-back>
          <app-icon name="arrow-left" [size]="18" />
        </button>
        <span class="ui-circs"><app-home-button /></span>
      </div>
      <h1 class="ttl" tabindex="-1" data-nearby-title>{{ op('onepass.nearby.title') }}</h1>
      <p class="ui-sub">{{ op('onepass.nearby.sub', { airline: airline() }) }}</p>

      <section class="ui-card ctl" [attr.aria-label]="op('onepass.nearby.dates')">
        <fieldset class="dates">
          <legend class="ui-label">{{ op('onepass.nearby.dates') }}</legend>
          <label class="fld"><span class="lbl">{{ op('onepass.nearby.from') }}</span>
            <input class="inp" type="date" data-nb-from [min]="today()" [value]="from()" (input)="from.set($any($event.target).value)"></label>
          <label class="fld"><span class="lbl">{{ op('onepass.nearby.to') }}</span>
            <input class="inp" type="date" data-nb-to [min]="from()" [value]="to()" (input)="to.set($any($event.target).value)"></label>
        </fieldset>
        @if (datesBad()) { <p class="err" role="alert">{{ op('onepass.nearby.datesBad') }}</p> }

        <div class="chips" role="group" [attr.aria-label]="op('onepass.nearby.region')">
          <button type="button" class="chip" [class.on]="region() === 'all'" [attr.aria-pressed]="region() === 'all'" data-nb-region="all" (click)="region.set('all')">{{ op('onepass.nearby.region.all') }}</button>
          @for (r of regionKeys; track r) {
            <button type="button" class="chip" [class.on]="region() === r" [attr.aria-pressed]="region() === r" [attr.data-nb-region]="r" (click)="region.set(r)">{{ regionName(r) }}</button>
          }
        </div>

        <label class="row" for="nb-back">
          <span>{{ op('onepass.nearby.backOnly') }}</span>
          <input id="nb-back" type="checkbox" class="box" data-nb-back-only [checked]="backOnly()" (change)="backOnly.set($any($event.target).checked)">
        </label>

        <details class="area">
          <summary>{{ op('onepass.nearby.airportsNow', { codes: area().join(' · ') }) }}</summary>
          <p class="ui-sub">{{ op('onepass.nearby.airportsHint', { max: maxArea }) }}</p>
          <div class="chips">
            <button type="button" class="chip" [class.on]="!custom().length" [attr.aria-pressed]="!custom().length" data-nb-area-auto (click)="setArea([])">{{ op('onepass.nearby.airportsAuto') }}</button>
            @for (h of hubs; track h.code) {
              <button type="button" class="chip" [class.on]="area().includes(h.code)" [attr.aria-pressed]="area().includes(h.code)" [attr.data-nb-area]="h.code" (click)="toggleArea(h.code)">{{ h.code }}</button>
            }
          </div>
        </details>
      </section>

      @if (carrier() === 'TS' && ts.status() === 'loading') { <p class="ui-sub" role="status">{{ op('onepass.nearby.loading') }}</p> }
      @if (carrier() === 'TS' && ts.status() === 'error') { <p class="err" role="alert">{{ op('onepass.nearby.tsFailed') }}</p> }

      <nav class="jump" [attr.aria-label]="op('onepass.nearby.title')">
        @for (s of sections(); track s.code) {
          <button type="button" class="chip" [attr.data-nb-jump]="s.code" [attr.aria-label]="op('onepass.nearby.jump', { code: s.code })" (click)="jump(s.code)">
            <b>{{ s.code }}</b> <span class="tn">{{ s.items.length }}</span>
          </button>
        }
      </nav>

      <div class="grid">
        @for (s of sections(); track s.code) {
          <section class="ui-card sec" [id]="'nb-' + s.code" [attr.data-nb-section]="s.code" [attr.aria-labelledby]="'nbh-' + s.code">
            <h2 class="ui-h3" [id]="'nbh-' + s.code" tabindex="-1">{{ s.code }} <span class="ui-sub">{{ s.title }}</span></h2>
            <p class="ui-sub tn">{{ op('onepass.nearby.count', { n: s.items.length }) }}</p>
            <ul class="list">
              @for (it of s.items; track it.code) {
                <li [attr.data-nb-dest]="it.code">
                  @if (it.link) {
                    <a class="row-l" [routerLink]="destLink(it.code)" [queryParams]="state.globalParams()">
                      <ng-container [ngTemplateOutlet]="item" [ngTemplateOutletContext]="{ $implicit: it }" />
                    </a>
                  } @else {
                    <div class="row-l"><ng-container [ngTemplateOutlet]="item" [ngTemplateOutletContext]="{ $implicit: it }" /></div>
                  }
                </li>
              } @empty {
                <li class="ui-sub" data-nb-empty>{{ op('onepass.nearby.none') }}</li>
              }
            </ul>
          </section>
        }
      </div>
      <p class="ui-sub foot">{{ op('onepass.nearby.foot') }}</p>
    </div>

    <ng-template #item let-it>
      <span class="fl" aria-hidden="true">{{ it.flag }}</span>
      <span class="tx">
        <b>{{ it.name }} <span class="code">{{ it.code }}</span></b>
        <span class="ui-sub tn">{{ it.days }}</span>
        @if (it.back) { <span class="ob" data-nb-back [attr.aria-label]="it.backAria">{{ it.back }} <span aria-hidden="true">✓</span></span> }
      </span>
    </ng-template>
  `,
  styles: [`
    :host { display: block; }
    .nb { max-width: 1040px; padding-bottom: calc(40px + env(safe-area-inset-bottom)); display: grid; gap: 12px; align-content: start; }
    .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    .ttl { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -.02em; line-height: 1.2; }
    p { margin: 0; }
    .ctl { padding: 14px; display: grid; gap: 12px; }
    .dates { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; border: 0; padding: 0; margin: 0; min-width: 0; }
    .dates legend { grid-column: 1 / -1; padding: 0; margin-bottom: 2px; }
    .fld { display: grid; gap: 4px; min-width: 0; }
    .lbl { font-size: 14px; font-weight: 600; }
    .inp { min-height: 44px; width: 100%; box-sizing: border-box; padding: 8px 6px; border-radius: 12px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); font: inherit; font-size: 16px; min-width: 0; }
    .err { font-size: 14px; font-weight: 600; color: var(--red-ink); }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { min-height: 44px; padding: 0 14px; display: inline-flex; align-items: center; gap: 6px; border-radius: 999px; font-size: 13.5px; font-weight: 600; color: var(--ink-2);
      background: var(--surface); box-shadow: inset 0 0 0 1px var(--hair); }
    .chip.on { color: var(--ink); box-shadow: inset 0 0 0 2px var(--teal); }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 44px; font-size: 15px; cursor: pointer; }
    .box { width: 24px; height: 24px; accent-color: var(--teal); flex: none; }
    .area summary { min-height: 44px; display: flex; align-items: center; font-size: 14px; font-weight: 600; cursor: pointer; }
    .area .chips { margin-top: 8px; }
    .jump { display: flex; gap: 6px; flex-wrap: wrap; }
    .grid { display: grid; gap: 12px; grid-template-columns: 1fr; align-items: start; }
    .sec { padding: 14px; display: grid; gap: 6px; scroll-margin-top: 12px; }
    .sec h2 { margin: 0; }
    .list { list-style: none; margin: 4px 0 0; padding: 0; display: grid; }
    .list li { border-top: 1px solid var(--hair); }
    .list li:first-child { border-top: 0; }
    .row-l { display: grid; grid-template-columns: 26px minmax(0, 1fr); gap: 10px; align-items: center; min-height: 48px; padding: 6px 0; color: var(--ink); text-decoration: none; }
    .fl { font-size: 20px; line-height: 1; }
    .tx { display: grid; gap: 1px; min-width: 0; }
    .tx b { font-size: 14.5px; font-weight: 650; }
    .code { font-weight: 500; color: var(--ink-3); font-size: 12.5px; }
    .ob { justify-self: start; margin-top: 2px; padding: 2px 8px; border-radius: 999px; font-size: 12.5px; font-weight: 650;
      background: color-mix(in srgb, var(--teal) 14%, transparent); color: var(--ink); box-shadow: inset 0 0 0 1px var(--teal); }
    .foot { font-size: 12.5px; }
    @media (min-width: 720px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (min-width: 1000px) { .grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
  `],
})
export class NearbyPage {
  protected readonly op = op;
  protected readonly state = inject(AppStateService);
  private readonly prefs = inject(PrefsService);
  protected readonly ts = inject(TransatService);

  protected readonly regionKeys = REGION_KEYS;
  protected readonly hubs = HUBS;
  protected readonly maxArea = MAX_HOME_AREA;

  protected readonly today = this.state.todayKey;
  protected readonly from = signal(this.state.todayKey());
  protected readonly to = signal(addDays(this.state.todayKey(), DEFAULT_DAYS - 1));
  protected readonly region = signal<RegionKey | 'all'>('all');
  protected readonly backOnly = signal(false);

  protected readonly carrier = computed<Carrier>(() => (this.prefs.transatOn() ? 'TS' : 'AC'));
  protected readonly custom = computed(() => this.prefs.prefs().homeArea);
  protected readonly area = computed(() => homeArea(this.state.hub(), this.custom()));

  constructor() {
    effect(() => { if (this.carrier() === 'TS') void this.ts.ensureLoaded(); });
  }

  protected readonly datesBad = computed(() => !isDateKey(this.from()) || !isDateKey(this.to()) || this.to() < this.from());

  private readonly win = computed(() => {
    const f = isDateKey(this.from()) ? this.from() : this.today();
    const t = isDateKey(this.to()) && this.to() >= f ? this.to() : addDays(f, DEFAULT_DAYS - 1);
    return { from: f, to: diffDays(f, t) >= MAX_DAYS ? addDays(f, MAX_DAYS - 1) : t };
  });

  /** Each airport's nonstop destinations in the dates (before the region filter). */
  private readonly rows = computed(() => {
    const carrier = this.carrier();
    const win = this.win();
    const rows = this.ts.rows();
    const map = new Map<string, DestRow[]>();
    for (const a of this.area()) map.set(a, carrier === 'TS' && this.ts.status() !== 'ready' ? [] : nonstopFrom(a, carrier, win, rows));
    return map;
  });

  private readonly ob = computed(() => outBack(this.area(), this.rows(), this.carrier(), this.win(), this.ts.rows()));

  protected readonly sections = computed<Section[]>(() => {
    const region = this.region();
    const backOnly = this.backOnly();
    const ob = this.ob();
    return this.area().map(code => {
      const all = this.rows().get(code) ?? [];
      const items = all
        .filter(r => region === 'all' || regionOf(r.code) === region)
        .map<Item>(r => {
          const mine = ob.get(r.code)?.find(o => o.out === code);
          const backs = mine?.backs.join(', ') ?? '';
          return {
            code: r.code, flag: flagOf(r.code), name: airportDisplayName(r.code), days: daysText(r.days), link: !!findDestination(r.code),
            back: mine ? op('onepass.nearby.backTag', { out: code, back: backs }) : '',
            backAria: mine ? op('onepass.nearby.backAria', { out: code, back: backs }) : '',
          };
        })
        .filter(i => !backOnly || i.back)
        .sort((a, b) => a.name.localeCompare(b.name));
      return { code, title: airportDisplayName(code), items, total: all.length };
    });
  });

  protected airline(): string {
    return op(this.carrier() === 'TS' ? 'onepass.nearby.airline.TS' : 'onepass.nearby.airline.AC');
  }

  protected regionName(r: RegionKey): string {
    return op(`onepass.nearby.region.${r}`);
  }

  protected destLink(code: string): string[] {
    return destPath(code);
  }

  protected setArea(codes: string[]): void {
    this.prefs.update({ homeArea: codes });
  }

  protected toggleArea(code: string): void {
    const cur = this.area();
    if (cur[0] === code && cur.length === 1) return;
    const next = cur.includes(code) ? cur.filter(c => c !== code) : [...cur, code].slice(0, MAX_HOME_AREA);
    // The home airport stays first and cannot be removed.
    this.prefs.update({ homeArea: next.filter(c => c !== this.state.hub()) });
  }

  protected jump(code: string): void {
    const el = document.getElementById(`nbh-${code}`);
    el?.scrollIntoView({ block: 'start' });
    el?.focus({ preventScroll: true });
  }

  protected back(): void {
    this.state.goBack(['/']);
  }
}
