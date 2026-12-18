import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { getSchedulesForRoute } from '../data/schedule-index';
import { TransatService } from '../planner/transat.service';
import { transatBetween } from '../planner/transat';
import { tt } from '../planner/transat-text';
import { AppStateService } from '../state/app-state.service';
import { formatClock, weekdayShort } from '../utils/time';
import { TransatCardComponent } from './transat-card.component';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * The one cross-airline hint: "Air Transat also flies this route" on an Air Canada discount, "Air Canada also flies
 * this route" on an Air Transat discount. A text chip (never colour alone); tapping it opens a short read-only list of
 * the other airline's nonstop flights for exactly this pair, with its confidence, sources and the not-affiliated
 * notice. It never adds anything to the plan, a trip or a result: the airlines are not combined. Shows only when the
 * data really has the route.
 */
@Component({
  selector: 'app-transat-also',
  standalone: true,
  imports: [TransatCardComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown()) {
      <div class="row">
        <button type="button" class="ui-tag ui-tag--neutral also" data-transat-also [attr.aria-expanded]="open()" [attr.aria-controls]="'also-' + from() + to()"
                [attr.aria-label]="label()" (click)="open.set(!open())">{{ text() }} {{ open() ? '⌃' : '⌄' }}</button>
        <a class="ui-link cmp" data-transat-compare [routerLink]="['/compare-airlines', to()]" [queryParams]="{ from: from() }"
           [attr.aria-label]="tt('planner.transat.compareAria', { route: from() + ' → ' + to() })">{{ tt('planner.transat.compare') }}</a>
      </div>
      @if (open()) {
        <div [id]="'also-' + from() + to()" data-transat-also-list>
          @if (primaryTs()) {
            <section class="ac ui-card">
              <ul class="ac__l">@for (r of acRows(); track r) { <li class="tn">{{ r }}</li> }</ul>
              <p class="ui-sub">{{ tt('planner.transat.acNote') }}</p>
            </section>
          } @else {
            <app-transat-card [code]="from()" [other]="to()" [fmt]="state.timeFormat()" />
          }
        </div>
      }
    }
  `,
  styles: `
    :host { display: block; margin: 8px 0; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; }
    .cmp { min-height: 44px; display: inline-flex; align-items: center; font-size: 14px; font-weight: 600; }
    .also { min-height: 44px; padding: 0 14px; cursor: pointer; font: inherit; font-size: 14px; }
    .ac { padding: 12px 16px; margin: 8px 0; display: grid; gap: 6px; }
    .ac__l { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; font-size: 14px; }
  `,
})
export class TransatAlsoComponent {
  protected readonly tt = tt;
  protected readonly state = inject(AppStateService);
  private readonly svc = inject(TransatService);
  readonly from = input.required<string>();
  readonly to = input.required<string>();
  protected readonly open = signal(false);
  /** The discount is Air Transat, so the other airline is Air Canada. */
  protected readonly primaryTs = this.svc.enabled;

  constructor() {
    // The Air Transat file loads here, on a page that can use it (Air Canada discount); on an Air Transat discount the service already does.
    effect(() => { void this.svc.ensureLoaded(); });
  }

  private readonly acSchedules = computed(() => getSchedulesForRoute(this.from(), this.to()));

  protected readonly shown = computed(() => {
    if (this.primaryTs()) return this.acSchedules().length > 0;
    const today = this.state.todayKey();
    return transatBetween(this.from(), this.to(), this.svc.rows()).some(r => r.validTo >= today);
  });

  protected text(): string {
    return tt(this.primaryTs() ? 'planner.transat.alsoAc' : 'planner.transat.also');
  }
  protected label(): string {
    return tt(this.primaryTs() ? 'planner.transat.alsoAcAria' : 'planner.transat.alsoAria', { route: this.from() + ' → ' + this.to() });
  }

  /** Air Canada's nonstop flights on this pair (flight, times, weekdays), the first few. */
  protected readonly acRows = computed(() => {
    const fmt = this.state.timeFormat();
    const today = this.state.todayKey();
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of this.acSchedules()) {
      if (s.toDate < today) continue;
      const days = s.days.split(',').map(d => DAY_NAMES.indexOf(d)).filter(i => i >= 0).map(i => weekdayShort(i)).join(', ');
      const line = tt('planner.transat.acRow', { flight: s.flightNumber, dep: formatClock(s.departure, fmt), arr: formatClock(s.arrival, fmt), days });
      if (!seen.has(line)) { seen.add(line); out.push(line); }
      if (out.length >= 6) break;
    }
    return out;
  });
}
