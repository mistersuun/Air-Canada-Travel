import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { groundTimetables } from '../places/timetable';
import { GroundTimetableService } from '../places/ground-timetable.service';
import { TransatService } from '../planner/transat.service';
import { AppStateService } from '../state/app-state.service';
import { PrefsService } from '../state/prefs.service';
import type { Trip } from '../trips/model';
import { TripsService } from '../trips/trips.service';
import { airportDisplayName, dayLabel } from '../ui/format';
import { destPath } from '../ui/links';
import { findDestination } from '../utils/airports';
import { addDays } from '../utils/time';
import { onePassState } from './count';
import { daysText, flagOf } from './labels';
import { datedFlights, homeArea, homeLink, nonstopFrom, routeRow, type Carrier, type DestRow, type FlightOption } from './network';
import { op } from './one-pass-text';

/** Lower case without accents, to match 'cancun' with 'Cancún'. */
const fold = (v: string): string => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/** Rows shown before "Show all". */
const FIRST_ROWS = 8;
/** Dated flights offered when a row is opened. */
const OPTIONS_SHOWN = 5;

interface RowView {
  code: string;
  flag: string;
  name: string;
  days: string;
  next: string | null;
  timed: boolean;
  /** The ground link home to the origin city ("Come home without closing" rows). */
  link?: string;
  known: boolean;
}

type Kind = 'next' | 'home' | 'close';

/**
 * "Where next?" on an open one-pass trip: from where you are (the last flight's arrival, or any other home-area
 * airport when you are home), (i) the nonstop destinations on your airline within the days left, (ii) "Come home
 * without closing" (flights to the other home-area airports, each with the ground link to the origin city from
 * ground.json) and (iii) "Close the trip: fly to {origin}", last and clearly labelled. Tapping a day adds the flight.
 */
@Component({
  selector: 'app-where-next',
  standalone: true,
  imports: [RouterLink, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ctx(); as c) {
      <section class="ui-card wn" data-where-next [attr.aria-label]="op('onepass.next.title')">
        <h2 class="ui-h3 wn__h">{{ op('onepass.next.title') }}</h2>
        <p class="ui-sub wn__left tn" data-wn-left>{{ op('onepass.next.left', { flights: c.flightsLeft, days: c.daysLeft }) }}</p>
        @if (c.flightsLeft === 1) { <p class="wn__warn" data-wn-last>{{ op('onepass.next.lastFlight') }}</p> }

        @if (c.fromOptions.length > 1) {
          <div class="wn__from" role="group" [attr.aria-label]="op('onepass.next.from')">
            <span class="ui-label">{{ op('onepass.next.from') }}</span>
            @for (code of c.fromOptions; track code) {
              <button type="button" class="wn__chip" [class.on]="code === c.from" [attr.aria-pressed]="code === c.from" [attr.data-wn-from]="code" (click)="leaving.set(code); open.set(null)">
                {{ code === c.here ? op('onepass.next.fromHere', { code }) : code }}
              </button>
            }
          </div>
        }

        @if (!c.hasNetwork) {
          <p class="ui-sub" role="status">{{ op('onepass.next.noNetwork') }}</p>
        } @else {
          <h3 class="wn__s">{{ op('onepass.next.nonstop', { code: c.from }) }}</h3>
          @if (c.next.length > FIRST_ROWS) {
            <input type="search" class="wn__q" data-wn-filter [placeholder]="op('onepass.next.search')" [attr.aria-label]="op('onepass.next.search')"
                   [value]="query()" (input)="query.set($any($event.target).value)">
          }
          <ul class="wn__l" data-wn-list="next">
            @for (r of shown(c.next, 'next'); track r.code) { <ng-container [ngTemplateOutlet]="rowTpl" [ngTemplateOutletContext]="{ $implicit: r, kind: 'next' }" /> }
          </ul>
          @if (!c.next.length) { <p class="ui-sub" data-wn-none>{{ op('onepass.next.none', { code: c.from }) }}</p> }
          @else if (c.next.length > FIRST_ROWS && !query().trim()) {
            <button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" data-wn-more (click)="all.set(!all())">
              {{ all() ? op('onepass.next.showLess') : op('onepass.next.showAll', { n: c.next.length }) }}
            </button>
          }

          <h3 class="wn__s">{{ op('onepass.next.home') }}</h3>
          <p class="ui-sub wn__hint">{{ op('onepass.next.homeHint', { origin: c.originName }) }}</p>
          <ul class="wn__l" data-wn-list="home">
            @for (r of c.home; track r.code) { <ng-container [ngTemplateOutlet]="rowTpl" [ngTemplateOutletContext]="{ $implicit: r, kind: 'home' }" /> }
          </ul>
          @if (!c.home.length) { <p class="ui-sub" data-wn-none-home>{{ op('onepass.next.homeNone', { code: c.from }) }}</p> }

          @if (c.from !== c.origin) {
            <h3 class="wn__s wn__s--close">{{ op('onepass.next.close', { code: c.origin }) }}</h3>
            <p class="ui-sub wn__hint">{{ op('onepass.next.closeHint', { code: c.origin }) }}</p>
            @if (c.close; as r) {
              <ul class="wn__l" data-wn-list="close">
                <ng-container [ngTemplateOutlet]="rowTpl" [ngTemplateOutletContext]="{ $implicit: r, kind: 'close' }" />
              </ul>
            } @else {
              <p class="ui-sub" data-wn-none-close>{{ op('onepass.next.closeNone', { from: c.from, code: c.origin }) }}</p>
            }
          }
        }
      </section>
    }

    <ng-template #rowTpl let-r let-kind="kind">
      <li class="wn__r" [class.is-close]="kind === 'close'" [attr.data-wn-row]="r.code">
        <button type="button" class="wn__b" [attr.aria-expanded]="open() === kind + r.code" [attr.aria-label]="op('onepass.next.open', { place: r.name })"
                (click)="toggle(kind + r.code)">
          <span class="wn__fl" aria-hidden="true">{{ r.flag }}</span>
          <span class="wn__tx">
            <b>{{ r.name }} <span class="wn__code">{{ r.code }}</span></b>
            <span class="ui-sub tn">{{ r.days }}@if (r.next) { · {{ op('onepass.days.next', { day: r.next }) }} }</span>
            @if (r.link) { <span class="ui-sub wn__link" data-wn-link>{{ r.link }}</span> }
          </span>
          <span class="wn__chev" aria-hidden="true">›</span>
        </button>
        @if (open() === kind + r.code) {
          <div class="wn__opts" data-wn-options>
            @for (o of options(); track o.dateKey + o.flight) {
              <button type="button" class="wn__opt" data-wn-add [attr.aria-label]="op('onepass.next.addAria', { flight: o.flight, day: dayText(o.dateKey) })" (click)="add(o, kind)">
                <span class="tn"><b>{{ dayText(o.dateKey) }}</b> · {{ o.flight }} · {{ o.dep }} → {{ o.arr }}</span>
                <span class="ui-btn ui-btn--sm ui-btn--dark" aria-hidden="true">{{ op('onepass.next.add') }}</span>
              </button>
            } @empty {
              <p class="ui-sub" data-wn-notimes>{{ op('onepass.next.noTimes') }}</p>
            }
            @if (r.known) {
              <a class="ui-link wn__route" [routerLink]="routeLink(r.code)" [queryParams]="state.globalParams()">{{ r.name }} ›</a>
            }
          </div>
        }
      </li>
    </ng-template>
  `,
  styles: [`
    :host { display: block; }
    .wn { padding: 14px 16px; display: grid; gap: 8px; }
    .wn__h { margin: 0; }
    .wn__left { margin: 0; }
    .wn__warn { margin: 0; padding: 8px 10px; border-radius: 12px; font-size: 13px; font-weight: 600;
      background: color-mix(in srgb, var(--red) 12%, transparent); color: var(--red-ink); }
    .wn__from { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .wn__chip { min-height: 44px; padding: 0 14px; border-radius: 999px; font-size: 13.5px; font-weight: 600; color: var(--ink-2);
      background: var(--surface); box-shadow: inset 0 0 0 1px var(--hair); }
    .wn__chip.on { color: var(--ink); box-shadow: inset 0 0 0 2px var(--teal); }
    .wn__q { min-height: 44px; width: 100%; box-sizing: border-box; padding: 8px 12px; border-radius: 12px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); font: inherit; font-size: 16px; }
    .wn__s { margin: 10px 0 0; font-size: 15px; font-weight: 700; }
    .wn__s--close { color: var(--red-ink); }
    .wn__hint { margin: 0; font-size: 12.5px; }
    .wn__l { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
    .wn__r { border-radius: 14px; background: var(--fill); }
    .wn__r.is-close { background: color-mix(in srgb, var(--red) 10%, transparent); box-shadow: inset 0 0 0 1.5px var(--red); }
    .wn__b { display: grid; grid-template-columns: 26px minmax(0, 1fr) 14px; align-items: center; gap: 10px; width: 100%; min-height: 48px; padding: 8px 12px; text-align: left; color: var(--ink); }
    .wn__fl { font-size: 20px; line-height: 1; }
    .wn__tx { display: grid; gap: 1px; min-width: 0; }
    .wn__tx b { font-size: 14.5px; font-weight: 650; }
    .wn__code { font-weight: 500; color: var(--ink-3); font-size: 12.5px; }
    .wn__link { font-size: 12.5px; }
    .wn__chev { color: var(--ink-3); font-size: 18px; }
    .wn__opts { display: grid; gap: 6px; padding: 0 12px 12px; }
    .wn__opt { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 44px; padding: 6px 10px; text-align: left;
      border-radius: 12px; background: var(--surface); box-shadow: inset 0 0 0 1px var(--hair); color: var(--ink); font-size: 13.5px; }
    .wn__route { min-height: 32px; font-size: 13px; }
  `],
})
export class WhereNextComponent {
  protected readonly op = op;
  protected readonly FIRST_ROWS = FIRST_ROWS;
  protected readonly state = inject(AppStateService);
  private readonly trips = inject(TripsService);
  private readonly prefs = inject(PrefsService);
  private readonly transat = inject(TransatService);
  private readonly ground = inject(GroundTimetableService);

  readonly trip = input.required<Trip>();

  /** The airport chosen to leave from (null = where you are). */
  protected readonly leaving = signal<string | null>(null);
  protected readonly open = signal<string | null>(null);
  protected readonly all = signal(false);
  protected readonly query = signal('');

  private readonly carrier = computed<Carrier>(() => (this.prefs.transatOn() ? 'TS' : 'AC'));

  constructor() {
    void this.ground.ensureLoaded();
    effect(() => { if (this.carrier() === 'TS') void this.transat.ensureLoaded(); });
  }

  private readonly onePass = computed(() => onePassState(this.trip(), this.state.todayKey()));

  /** Where you leave from and the window of days, or null unless the trip is open (flights added after it closes would be flagged). */
  private readonly plan = computed(() => {
    const tp = this.trip();
    const s = this.onePass();
    const o = tp.onePass;
    if (!s || !o || s.status !== 'open') return null;
    const area = homeArea(tp.homeAirport, this.prefs.prefs().homeArea);
    const here = s.here;
    const fromOptions = area.includes(here) ? [here, ...area.filter(a => a !== here)] : [here];
    const from = this.leaving() && fromOptions.includes(this.leaving()!) ? this.leaving()! : here;
    // Leaving from where you landed: after that flight. From another home airport: the day after (you travel there first).
    const arrived = s.sectors.length ? s.hereDate : o.start;
    const earliest = from === here ? arrived : addDays(arrived, 1);
    const winFrom = [this.state.todayKey(), o.start, earliest].reduce((a, b) => (a > b ? a : b));
    const win = { from: winFrom, to: s.closeBy };
    const lastRef = s.sectors[s.sectors.length - 1]?.ref;
    const after = from === here && lastRef && lastRef.arrDateKey >= winFrom ? { dateKey: lastRef.arrDateKey, hhmm: lastRef.arrLocal } : undefined;
    return { o, s, area, here, from, fromOptions, win, after };
  });

  /** Everything the section shows, or null when the trip is not open. */
  protected readonly ctx = computed(() => {
    const p = this.plan();
    if (!p) return null;
    const { o, s, area, here, from, fromOptions, win } = p;
    const today = this.state.todayKey();
    const ts = this.transat.rows();
    const hasNetwork = this.carrier() === 'AC' || this.transat.status() === 'ready';
    const rows: DestRow[] = hasNetwork && win.from <= win.to ? nonstopFrom(from, this.carrier(), win, ts) : [];
    groundTimetables();   // the ground links follow the file when it loads
    const view = (r: DestRow, link: boolean): RowView => ({
      code: r.code, flag: flagOf(r.code), name: airportDisplayName(r.code), days: daysText(r.days),
      next: r.next ? dayLabel(r.next, today) : null, timed: r.timed, known: !!findDestination(r.code),
      ...(link ? { link: this.linkText(o.origin, r.code, r.next ?? win.from) } : {}),
    });
    const byName = (a: RowView, b: RowView) => a.name.localeCompare(b.name);
    const next = rows.filter(r => !area.includes(r.code)).map(r => view(r, false)).sort(byName);
    const home = rows.filter(r => area.includes(r.code) && r.code !== o.origin).map(r => view(r, true)).sort(byName);
    const closeRow = hasNetwork && from !== o.origin ? routeRow(from, o.origin, this.carrier(), win, ts) : null;
    return {
      origin: o.origin, originName: airportDisplayName(o.origin), here, from, fromOptions, hasNetwork,
      flightsLeft: s.flightsLeft, daysLeft: s.daysLeft, next, home, close: closeRow ? view(closeRow, false) : null,
    };
  });

  protected shown(rows: RowView[], _kind: Kind): RowView[] {
    const q = fold(this.query());
    if (q) return rows.filter(r => fold(r.name).includes(q) || r.code.toLowerCase() === q);
    return this.all() ? rows : rows.slice(0, FIRST_ROWS);
  }

  /** The dated flights of the opened row. */
  protected readonly options = computed<FlightOption[]>(() => {
    const key = this.open();
    const p = this.plan();
    if (!key || !p) return [];
    const code = key.replace(/^(next|home|close)/, '');
    const { win, after, from } = p;
    return datedFlights(from, code, this.carrier(), win, this.transat.rows(), { limit: OPTIONS_SHOWN, after }).options;
  });

  private linkText(origin: string, airport: string, day: string): string {
    const l = homeLink(origin, airport, day);
    return l
      ? op('onepass.link.timetable', { op: l.operator, ride: l.ride, from: l.from, to: l.to })
      : op('onepass.link.none', { origin: airportDisplayName(origin) });
  }

  protected toggle(key: string): void {
    this.open.set(this.open() === key ? null : key);
  }

  protected dayText(key: string): string {
    return dayLabel(key, this.state.todayKey());
  }

  protected routeLink(code: string): string[] {
    return destPath(code);
  }

  protected add(o: FlightOption, kind: Kind): void {
    const s = this.onePass();
    const role = !s || s.sectors.length === 0 ? 'outbound' : kind === 'close' ? 'return' : 'onward';
    this.trips.addFlightRefs(this.trip().id, o.refs, role);
    this.state.flash(op('onepass.next.added'));
    this.query.set('');
    this.open.set(null);
  }
}
