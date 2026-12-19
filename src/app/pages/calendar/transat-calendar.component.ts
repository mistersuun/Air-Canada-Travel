import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HomeButtonComponent } from '../../components/shared/home-button.component';
import { IconComponent } from '../../components/shared/icons.component';
import { t } from '../../i18n/t';
import { AirportIndexService } from '../../places/airport-index.service';
import { TRANSAT_HOST, TRANSAT_SITE, transatDayNames, transatLive, transatStale, type TransatRow } from '../../planner/transat';
import {
  dayFacts, dotDays, firstDotDay, rowWindow, routeRows, timedLine, transatDestinations, transatMonths,
} from '../../planner/transat-days';
import { TransatService } from '../../planner/transat.service';
import { tt } from '../../planner/transat-text';
import { AppStateService } from '../../state/app-state.service';
import { DestRowComponent } from '../../ui/dest-row.component';
import { airportDisplayName } from '../../ui/format';
import { calendarPath } from '../../ui/links';
import { SegComponent, type SegOption } from '../../ui/seg.component';
import { findDestination } from '../../utils/airports';
import { addDays, formatKey, monthKeys, weekdayLetters, weekdayShort } from '../../utils/time';
import { monthTitle, monthWeeks } from './cal-model';

interface Cell {
  key: string;
  day: number;
  past: boolean;
  /** A timed or pattern row operates on the day. */
  dot: boolean;
  aria: string;
}

/**
 * The calendar when the traveller's discount is Air Transat (/calendar, /calendar/:code). Everything here comes
 * from transat.json and nothing from Air Canada's schedules:
 *  - a dot marks a day a timed or pattern row really operates on (the weekday is published) inside that row's own
 *    dates; route rows (a season, no weekdays) give no dot, and opening the day says "Days not published";
 *  - the day panel lists the flights of the day with their source, or says honestly that nothing is listed.
 * Chooser: the destinations Air Transat flies to from the home airport.
 */
@Component({
  selector: 'app-transat-calendar',
  standalone: true,
  imports: [RouterLink, HomeButtonComponent, IconComponent, DestRowComponent, SegComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui-page ui-page--bare tc" data-transat-calendar>
      <div class="tc__top">
        @if (code(); as c) {
          <a class="ui-circ ui-circ--glass" [routerLink]="chooserPath" [queryParams]="state.globalParams()" [attr.aria-label]="t('ui.back')" data-ts-back>
            <app-icon name="arrow-left" [size]="20" />
          </a>
        } @else {
          <button type="button" class="ui-circ ui-circ--glass" [attr.aria-label]="t('ui.back')" (click)="state.goBack(['/'])">
            <app-icon name="arrow-left" [size]="20" />
          </button>
        }
        <app-home-button />
      </div>

      @if (svc.status() === 'error') {
        <section class="ui-card tc__box" role="status" data-ts-error>
          <p class="ui-sub">{{ tt('planner.transat.cal.error') }}</p>
          <button type="button" class="ui-btn ui-btn--sm" (click)="retry()">{{ t('common.retry') }}</button>
        </section>
      } @else if (svc.status() !== 'ready') {
        <p class="ui-sub tc__box" role="status" data-ts-loading>{{ tt('planner.transat.cal.loading') }}</p>
      } @else if (code(); as c) {
        <h1 class="ui-h2 tn" data-ts-title>{{ from() }} → {{ to() }}</h1>
        <p class="ui-sub">{{ nameOf(dirOut() ? to() : from()) }}</p>
        <p class="tc__tag"><span class="ui-tag ui-tag--neutral" data-transat-badge>{{ tt('planner.transat.name') }}</span></p>

        <app-seg class="tc__seg" size="sm" stretch [options]="dirOptions()" [value]="dirOut() ? 'out' : 'home'"
                 (valueChange)="dir.set($event === 'home' ? 'home' : 'out')" [ariaLabel]="tt('planner.transat.cal.dirAria')" data-ts-dir />

        @if (!rows().length) {
          <section class="ui-card tc__box" role="status" data-ts-none>
            <p class="ui-sub">{{ tt('planner.transat.cal.none', { hub: state.hub(), place: nameOf(c) }) }}</p>
            <a class="ui-btn ui-btn--sm" [routerLink]="chooserPath" [queryParams]="state.globalParams()">{{ t('calendar.title') }}</a>
          </section>
        } @else {
          <p class="tc__key" data-ts-legend>
            <span><i class="tc__dot tc__dot--key" aria-hidden="true"></i>{{ tt('planner.transat.cal.legDot') }}</span>
            <span class="ui-sub">{{ tt('planner.transat.cal.legNone') }}</span>
          </p>

          <section class="ui-card tc__day" aria-live="polite" data-ts-day>
            @if (picked(); as p) {
              <h2 class="ui-h3">{{ longDay(p.key) }}</h2>
              @if (p.timed.length || p.pattern.length || p.seasonOnly.length) {
                <ul class="tc__l">
                  @for (r of p.timed; track $index) {
                    <li data-ts-flight>
                      <b class="tn">{{ timed(r) }}</b>
                      <span class="ui-sub">{{ window(r) }}</span>
                      <span class="ui-sub tn">{{ checked(r) }} · <a class="ui-link" [href]="r.source" target="_blank" rel="noopener noreferrer">{{ tt('planner.transat.source') }}</a></span>
                      @if (stale(r)) { <span class="ui-tag ui-tag--amber">{{ tt('planner.transat.stale') }}</span> }
                    </li>
                  }
                  @for (r of p.pattern; track $index) {
                    <li data-ts-pattern>
                      <b>{{ tt('planner.transat.cal.dayFlies') }}</b>
                      <span class="ui-sub">{{ window(r) }}</span>
                      <span class="ui-sub tn">{{ checked(r) }} · <a class="ui-link" [href]="r.source" target="_blank" rel="noopener noreferrer">{{ tt('planner.transat.source') }}</a></span>
                      @if (stale(r)) { <span class="ui-tag ui-tag--amber">{{ tt('planner.transat.stale') }}</span> }
                    </li>
                  }
                  @for (r of p.seasonOnly; track $index) {
                    <li data-ts-route-note>
                      <b>{{ tt('planner.transat.cal.noteDays') }}</b>
                      <span class="ui-sub">{{ tt('planner.transat.flies') }} · {{ window(r) }}</span>
                      <span class="ui-sub tn">{{ checked(r) }} · <a class="ui-link" [href]="r.source" target="_blank" rel="noopener noreferrer">{{ tt('planner.transat.source') }}</a></span>
                      @if (stale(r)) { <span class="ui-tag ui-tag--amber">{{ tt('planner.transat.stale') }}</span> }
                    </li>
                  }
                </ul>
              } @else {
                <p class="ui-sub" data-ts-noflight>{{ tt('planner.transat.cal.noFlight') }}</p>
              }
            } @else {
              <p class="ui-sub">{{ tt('planner.transat.cal.pickDay') }}</p>
            }
          </section>

          <div class="tc__months" (keydown)="onKey($event)">
            <div class="tc__wk" aria-hidden="true">
              @for (w of weekdays; track $index) { <span>{{ w }}</span> }
            </div>
            @for (m of months(); track m.ym) {
              <section class="tc__m" [attr.aria-labelledby]="'tsm-' + m.ym">
                <h2 class="ui-h3 tc__mh" [id]="'tsm-' + m.ym">{{ m.title }}</h2>
                <div class="tc__g" role="grid" [attr.aria-labelledby]="'tsm-' + m.ym">
                  @for (row of m.weeks; track $index) {
                    <div class="tc__r" role="row">
                      @for (d of row; track $index) {
                        @if (d) {
                          <button type="button" role="gridcell" class="tc__d" [class.off]="d.past" [class.on]="d.key === selected()"
                                  [attr.data-key]="d.key" [attr.data-dot]="d.dot ? '1' : null"
                                  [attr.tabindex]="d.key === focusKey() ? 0 : -1" [attr.aria-selected]="d.key === selected()"
                                  [attr.aria-disabled]="d.past ? 'true' : null" [attr.aria-label]="d.aria" (click)="pick(d)">
                            <span class="tn">{{ d.day }}</span>
                            <i class="tc__dot" [class.tc__dot--on]="d.dot" aria-hidden="true"></i>
                          </button>
                        } @else {
                          <span></span>
                        }
                      }
                    </div>
                  }
                </div>
              </section>
            }
          </div>
        }
        <p class="ui-sub tc__n" data-transat-notice>{{ tt('planner.transat.notAffiliated') }} <a class="ui-link" [href]="site" target="_blank" rel="noopener noreferrer">{{ host }}</a></p>
      } @else {
        <h1 class="ui-h1">{{ t('calendar.title') }}</h1>
        <p class="ui-sub tc__s">{{ tt('planner.transat.cal.sub', { hub: state.hub() }) }}</p>
        <label class="ui-search ui-glass tc__q">
          <app-icon name="search" [size]="18" />
          <input type="search" data-search-input [placeholder]="t('calendar.search')" [attr.aria-label]="t('calendar.search')"
                 [value]="query()" (input)="query.set($any($event.target).value)" />
        </label>
        @if (list().length) {
          <div class="ui-card tc__list" data-ts-list>
            @for (r of list(); track r.code) {
              <app-dest-row [code]="r.code" [name]="r.name" [small]="r.code" [meta]="r.meta" thumb="mono"
                            [link]="chooserLink(r.code)" [queryParams]="state.globalParams()" />
            }
          </div>
        } @else {
          <p class="ui-sub tc__box" data-ts-empty>{{ query().trim() ? t('calendar.noMatch', { query: query() }) : tt('planner.transat.cal.noneAny', { hub: state.hub() }) }}</p>
        }
        <p class="ui-sub tc__n" data-transat-notice>{{ tt('planner.transat.notAffiliated') }} <a class="ui-link" [href]="site" target="_blank" rel="noopener noreferrer">{{ host }}</a></p>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .tc { max-width: 560px; }
    .tc__top { display: flex; justify-content: space-between; margin-bottom: 14px; }
    .tc__s { margin-top: 6px; }
    .tc__q { margin-top: 18px; }
    .tc__list { padding: 4px 14px; margin-top: 16px; }
    .tc__box { margin: 16px 0; display: grid; gap: 8px; justify-items: start; }
    .tc__box.ui-card { padding: 18px; }
    .tc__tag { margin: 6px 0 0; }
    .tc__seg { margin-top: 12px; }
    .tc__key { display: grid; gap: 4px; margin: 12px 2px 0; font-size: 13px; color: var(--ink-2); }
    .tc__key > span:first-child { display: flex; align-items: center; gap: 8px; }
    .tc__dot { display: block; width: 7px; height: 7px; border-radius: 50%; box-sizing: border-box; border: 1.5px solid transparent; }
    .tc__dot--on, .tc__dot--key { background: var(--teal, var(--blue)); border-color: var(--teal, var(--blue)); }
    .tc__dot--key { display: inline-block; flex: none; }
    .tc__day { margin: 12px 0 8px; padding: 14px 16px; display: grid; gap: 8px; }
    .tc__day .ui-h3, .tc__day .ui-sub { margin: 0; }
    .tc__l { list-style: none; margin: 0; padding: 0; display: grid; gap: 12px; }
    .tc__l li { display: grid; gap: 2px; font-size: 14px; }
    .tc__l .ui-tag { justify-self: start; }
    .tc__wk { display: grid; grid-template-columns: repeat(7, 1fr); text-align: center; font-size: 11px; font-weight: 600; color: var(--ink-3); padding: 10px 0 4px; position: sticky; top: 0; z-index: 2; background: var(--bg); }
    .tc__m { margin-top: 10px; }
    .tc__mh { padding: 0 6px 4px; font-size: 17px; }
    .tc__g { display: grid; grid-template-columns: repeat(7, 1fr); row-gap: 2px; text-align: center; }
    .tc__r { display: contents; }
    .tc__d {
      min-height: 48px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
      border-radius: 14px; color: var(--ink); font-size: 15px; font-weight: 650;
    }
    .tc__d.off { color: var(--ink-3); }
    .tc__d.on { background: color-mix(in srgb, var(--blue) 14%, transparent); box-shadow: inset 0 0 0 2px var(--blue); }
    .tc__d:focus-visible { outline-offset: -2px; }
    .tc__n { margin: 18px 0 0; font-size: 13px; }
    @media (min-width: 720px) { .tc { padding-top: 24px; } }
  `,
})
export class TransatCalendarComponent {
  protected readonly t = t;
  protected readonly tt = tt;
  protected readonly state = inject(AppStateService);
  protected readonly svc = inject(TransatService);
  private readonly airports = inject(AirportIndexService);
  private readonly host_ = inject<ElementRef<HTMLElement>>(ElementRef);

  /** :code (absent on the chooser). */
  readonly code = input<string | undefined>(undefined);

  protected readonly site = TRANSAT_SITE;
  protected readonly host = TRANSAT_HOST;
  protected readonly chooserPath = calendarPath();
  protected readonly weekdays = weekdayLetters();
  protected readonly query = signal('');
  protected readonly dir = signal<'out' | 'home'>('out');

  constructor() {
    void this.svc.ensureLoaded();
    void this.airports.ensureLoaded();
  }

  protected retry(): void {
    void this.svc.ensureLoaded(true);
  }

  protected chooserLink(code: string): string[] {
    return calendarPath(code);
  }

  protected readonly dirOut = computed(() => this.dir() === 'out');
  protected readonly to = computed(() => (this.dirOut() ? (this.code() ?? '').toUpperCase() : this.state.hub()));
  protected readonly from = computed(() => (this.dirOut() ? this.state.hub() : (this.code() ?? '').toUpperCase()));
  protected readonly dirOptions = computed<SegOption[]>(() => [
    { value: 'out', label: tt('planner.transat.cal.out', { hub: this.state.hub() }) },
    { value: 'home', label: tt('planner.transat.cal.home', { hub: this.state.hub() }) },
  ]);

  /** A city or airport name: Air Canada's own, else the airport list's (loaded lazily), else the code. */
  protected nameOf(code: string): string {
    const own = findDestination(code)?.city ?? airportDisplayName(code);
    return own !== code ? own : this.airports.airport(code)?.city ?? code;
  }

  // ── Chooser ──
  protected readonly list = computed(() => {
    const today = this.state.todayKey();
    const hub = this.state.hub();
    const rows = this.svc.rows();
    const q = this.query().trim().toLowerCase();
    return transatDestinations(rows, hub, today)
      .map(code => {
        const mine = routeRows(rows, hub, code).filter(r => r.validTo >= today);
        const days = new Set(mine.flatMap(r => (r.days ? [...r.days] : [])));
        const meta = days.size ? transatDayNames([...days].join(''), weekdayShort) : tt('planner.transat.flies');
        return { code, name: this.nameOf(code), meta };
      })
      .filter(r => !q || r.name.toLowerCase().includes(q) || r.code.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  // ── Picker ──
  /** The rows of the route in the direction shown. */
  protected readonly rows = computed(() => routeRows(this.svc.rows(), this.from(), this.to()).filter(r => r.validTo >= this.state.todayKey()));

  protected readonly months = computed(() => {
    const rows = this.rows();
    const today = this.state.todayKey();
    const dots = dotDays(rows, transatMonths(rows, today).flatMap(ym => monthKeys(ym)));
    return transatMonths(rows, today).map(ym => ({
      ym,
      title: monthTitle(ym),
      weeks: monthWeeks<Cell>(ym, monthKeys(ym).map(key => this.cell(key, today, dots.has(key), rows))),
    }));
  });

  private cell(key: string, today: string, dot: boolean, rows: readonly TransatRow[]): Cell {
    const past = key < today;
    const date = formatKey(key, { weekday: 'long', month: 'long', day: 'numeric' });
    const season = !dot && rows.some(r => r.confidence === 'route' && key >= r.validFrom && key <= r.validTo);
    return {
      key, day: +key.slice(8), past, dot: dot && !past,
      aria: tt(dot && !past ? 'planner.transat.cal.dayAriaFlies' : season && !past ? 'planner.transat.cal.dayAriaSeason' : 'planner.transat.cal.dayAriaNone', { date }),
    };
  }

  /** The day shown in the panel: the first day with a dot, until a day is tapped (reset when the route or direction changes). */
  protected readonly selected = linkedSignal<{ rows: readonly TransatRow[]; today: string }, string | null>({
    source: () => ({ rows: this.rows(), today: this.state.todayKey() }),
    computation: s => firstDotDay(s.rows, s.today),
  });

  protected readonly picked = computed(() => {
    const key = this.selected();
    return key ? { key, ...dayFacts(this.rows(), key) } : null;
  });

  protected readonly focusKey = computed(() => this.selected() ?? this.state.todayKey());

  protected pick(d: Cell): void {
    if (!d.past) this.selected.set(d.key);
  }

  protected longDay(key: string): string {
    return formatKey(key, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  }
  protected timed(r: TransatRow): string {
    return timedLine(r, this.state.timeFormat());
  }
  protected window(r: TransatRow): string {
    return rowWindow(r);
  }
  protected checked(r: TransatRow): string {
    return tt(transatLive(r) ? 'planner.transat.live' : 'planner.transat.checked', { date: formatKey(r.checked, { month: 'short', day: 'numeric', year: 'numeric' }) });
  }
  protected stale(r: TransatRow): boolean {
    return transatStale(r, this.state.todayKey());
  }

  /** Arrow keys move between days (the grid has one tab stop). */
  protected onKey(e: KeyboardEvent): void {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -7 : e.key === 'ArrowDown' ? 7 : 0;
    const from = (e.target as HTMLElement | null)?.getAttribute?.('data-key');
    if (!step || !from) return;
    const target = this.host_.nativeElement.querySelector<HTMLElement>(`[data-key="${addDays(from, step)}"]`);
    if (!target) return;
    e.preventDefault();
    target.focus();
  }
}
