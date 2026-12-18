import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { t } from '../../i18n/t';
import { AirportIndexService } from '../../places/airport-index.service';
import { airportPos } from '../../planner/route-finder';
import { TRANSAT_HOST, TRANSAT_SITE, transatDayNames } from '../../planner/transat';
import { TRANSAT_REACH_KM, dayFacts, routeRows, rowWindow, timedLine, transatNear } from '../../planner/transat-days';
import { TransatService } from '../../planner/transat.service';
import { tt } from '../../planner/transat-text';
import { AppStateService } from '../../state/app-state.service';
import type { Place } from '../../trips/model';
import { airportDisplayName } from '../../ui/format';
import { calendarPath } from '../../ui/links';
import { findDestination } from '../../utils/airports';
import { formatKey, weekdayShort } from '../../utils/time';

interface Line { text: string; sub: string }
interface Entry { code: string; name: string; km: string; lines: Line[]; path: string[] }

/**
 * Reach when the traveller's discount is Air Transat: only Air Transat nonstops from the home airport to airports
 * near the place (transat.json, 150 km). A day with a timed row shows the flight and local times, a pattern row
 * "Flies on this day, times not published", a route row "Season only, days not published". Nothing from Air Canada.
 */
@Component({
  selector: 'app-transat-reach',
  standalone: true,
  imports: [RouterLink, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="tr" data-transat-reach>
      <div class="tr__h">
        <h1 class="ui-h3">{{ tt('planner.transat.reach.title', { place: place().name }) }}</h1>
        <span class="ui-tag ui-tag--neutral" data-transat-badge>{{ tt('planner.transat.name') }}</span>
      </div>
      <p class="ui-sub tr__s">{{ tt('planner.transat.reach.sub', { hub: hub() }) }}</p>
      @if (svc.status() === 'error') {
        <div class="ui-card tr__box" role="status" data-ts-error>
          <p class="ui-sub">{{ tt('planner.transat.cal.error') }}</p>
          <button type="button" class="ui-btn ui-btn--sm" (click)="retry()">{{ t('common.retry') }}</button>
        </div>
      } @else if (svc.status() !== 'ready') {
        <p class="ui-sub tr__box" role="status" data-ts-loading>{{ tt('planner.transat.cal.loading') }}</p>
      } @else {
        @if (onDate().length) {
          <div class="ui-card tr__l" data-ts-on>
            @for (e of onDate(); track e.code) { <ng-container *ngTemplateOutlet="row; context: { e: e }" /> }
          </div>
        } @else {
          <div class="ui-card tr__box" role="status" data-ts-none>
            <p class="ui-sub">{{ otherDate().length
              ? tt('planner.transat.reach.none', { hub: hub(), km: radius, place: place().name, date: dateLabel() })
              : tt('planner.transat.reach.noneAny', { hub: hub(), km: radius, place: place().name }) }}</p>
          </div>
        }
        @if (otherDate().length) {
          <h2 class="ui-sec-h tr__o"><span class="ui-h3">{{ tt('planner.transat.reach.other') }}</span></h2>
          <div class="ui-card tr__l" data-ts-other>
            @for (e of otherDate(); track e.code) { <ng-container *ngTemplateOutlet="row; context: { e: e }" /> }
          </div>
        }
      }
      <p class="ui-sub tr__n" data-transat-notice>{{ tt('planner.transat.notAffiliated') }} <a class="ui-link" [href]="site" target="_blank" rel="noopener noreferrer">{{ host }}</a></p>
    </section>
    <ng-template #row let-e="e">
      <a class="tr__r" [routerLink]="e.path" [queryParams]="state.globalParams()" data-ts-row>
        <span class="tr__t"><b>{{ e.name }}</b><span class="tr__c">{{ e.code }}</span></span>
        <span class="ui-sub">{{ e.km }}</span>
        @for (l of e.lines; track $index) {
          <span class="tr__x tn">{{ l.text }}</span>
          @if (l.sub) { <span class="ui-sub tn">{{ l.sub }}</span> }
        }
      </a>
    </ng-template>
  `,
  styles: `
    :host { display: block; }
    .tr { margin-top: 18px; }
    .tr__h { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; }
    .tr__h .ui-h3 { margin: 0; font-size: 19px; }
    .tr__s, .tr__n { margin: 6px 2px; font-size: 13px; }
    .tr__box { margin: 12px 0; padding: 16px; display: grid; gap: 8px; justify-items: start; }
    .tr__box.ui-sub { padding: 0 2px; }
    .tr__l { padding: 4px 14px; margin-top: 10px; }
    .tr__o { margin: 20px 0 0; }
    .tr__r { display: grid; gap: 2px; padding: 12px 0; border-bottom: 1px solid var(--hair); color: var(--ink); min-height: 44px; }
    .tr__r:last-child { border-bottom: 0; }
    .tr__t b { font-weight: 650; font-size: 15px; }
    .tr__c { color: var(--ink-3); font-size: 12px; font-weight: 600; margin-left: 6px; }
    .tr__x { font-size: 14px; }
    a.tr__r:hover b { color: var(--blue); }
  `,
})
export class TransatReachComponent {
  protected readonly tt = tt;
  protected readonly state = inject(AppStateService);
  protected readonly svc = inject(TransatService);
  private readonly airports = inject(AirportIndexService);
  protected readonly site = TRANSAT_SITE;
  protected readonly host = TRANSAT_HOST;
  protected readonly radius = TRANSAT_REACH_KM;
  protected readonly t = t;

  readonly place = input.required<Place>();
  /** The home airport of the search. */
  readonly hub = input.required<string>();
  /** Local departure date. */
  readonly dep = input.required<string>();

  constructor() {
    void this.svc.ensureLoaded();
    void this.airports.ensureLoaded();
  }

  protected retry(): void {
    void this.svc.ensureLoaded(true);
  }

  protected readonly dateLabel = computed(() => formatKey(this.dep(), { weekday: 'short', month: 'short', day: 'numeric' }));

  private nameOf(code: string): string {
    const own = findDestination(code)?.city ?? airportDisplayName(code);
    return own !== code ? own : this.airports.airport(code)?.city ?? code;
  }

  private readonly entries = computed(() => {
    const p = this.place();
    const hub = this.hub();
    const dep = this.dep();
    const today = this.state.todayKey();
    const fmt = this.state.timeFormat();
    const all = this.svc.rows();
    if (!p.lat && !p.lng) return { on: [] as Entry[], off: [] as Entry[] };
    const near = transatNear(all, hub, p, TRANSAT_REACH_KM, c => airportPos(c) ?? this.airports.position(c));
    const date = this.dateLabel();
    const on: Entry[] = [];
    const off: Entry[] = [];
    for (const n of near) {
      const rows = routeRows(all, hub, n.code).filter(r => r.validTo >= today);
      if (!rows.length) continue;
      const f = dayFacts(rows, dep);
      const base = { code: n.code, name: this.nameOf(n.code), km: tt('planner.transat.reach.km', { km: n.km, place: p.name }), path: calendarPath(n.code) };
      const lines: Line[] = [
        ...f.timed.map(r => ({ text: timedLine(r, fmt), sub: rowWindow(r) })),
        ...f.pattern.map(r => ({ text: tt('planner.transat.reach.onDate', { date }) + ' · ' + tt('planner.transat.timesUnknown'), sub: rowWindow(r) })),
        ...f.seasonOnly.map(r => ({ text: tt('planner.transat.reach.seasonOnly'), sub: rowWindow(r) })),
      ];
      if (lines.length) {
        on.push({ ...base, lines });
        continue;
      }
      const days = new Set(rows.flatMap(r => (r.days ? [...r.days] : [])));
      off.push({
        ...base,
        lines: days.size
          ? [{ text: tt('planner.transat.reach.notOnDate', { date, days: transatDayNames([...days].join(''), weekdayShort) }), sub: rows.map(rowWindow).join(' · ') }]
          : [{ text: tt('planner.transat.flies'), sub: rows.map(rowWindow).join(' · ') }],
      });
    }
    return { on, off };
  });

  protected readonly onDate = computed(() => this.entries().on);
  protected readonly otherDate = computed(() => this.entries().off);
}
