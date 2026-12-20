import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '../components/shared/icons.component';
import { AppStateService } from '../state/app-state.service';
import type { Trip } from '../trips/model';
import { dayLabel } from '../ui/format';
import { onePassState, type OnePassStatus } from './count';
import { op } from './one-pass-text';

const TONE: Record<OnePassStatus, string> = { open: 'teal', closing: 'red', closed: 'neutral' };

/**
 * The one-pass counter at the top of a trip: "Flight 3 of 8 · Day 11 of 30 · Origin YUL · Closes by Jan 18", the
 * status (Open, Closes on this flight, Closed) and a link to From my airports. Facts from the trip's own legs.
 */
@Component({
  selector: 'app-one-pass-counter',
  standalone: true,
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view(); as v) {
      <section class="ui-card opc" data-onepass [attr.data-status]="v.status" [attr.aria-label]="op('onepass.name')">
        <div class="opc__top">
          <span class="ui-label">{{ op('onepass.name') }}</span>
          <span class="ui-tag" [class]="'ui-tag--' + v.tone" data-op-status [attr.aria-label]="op('onepass.statusAria') + ': ' + v.statusText">{{ v.statusText }}</span>
        </div>
        <p class="opc__line tn" data-op-counter>{{ v.line }}</p>
        <p class="ui-sub opc__note">{{ op('onepass.limitsNote') }}</p>
        <a class="ui-link opc__link" routerLink="/nearby" [queryParams]="state.globalParams()" data-link-nearby>
          <app-icon name="map" [size]="15" />{{ op('onepass.nearby.link') }} ›
        </a>
      </section>
    }
  `,
  styles: [`
    :host { display: block; }
    .opc { padding: 14px 16px; display: grid; gap: 6px; }
    .opc__top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .opc__line { margin: 0; font-size: 15px; font-weight: 650; line-height: 1.4; }
    .opc__note { margin: 0; font-size: 12.5px; }
    .opc__link { display: inline-flex; align-items: center; gap: 6px; min-height: 44px; font-weight: 600; }
  `],
})
export class OnePassCounterComponent {
  protected readonly op = op;
  protected readonly state = inject(AppStateService);
  readonly trip = input.required<Trip>();

  protected readonly view = computed(() => {
    const tp = this.trip();
    const s = onePassState(tp, this.state.todayKey());
    const o = tp.onePass;
    if (!s || !o) return null;
    const today = this.state.todayKey();
    const date = dayLabel(s.closeBy, today);
    const base = { n: s.flights, max: s.maxFlights, origin: o.origin, date };
    const line = s.status === 'closed'
      ? op('onepass.counterClosed', base)
      : s.day === 0
        ? op('onepass.counterBefore', { ...base, start: dayLabel(o.start, today) })
        : op('onepass.counter', { ...base, day: s.day, days: s.maxDays });
    return { status: s.status, tone: TONE[s.status], statusText: op(`onepass.status.${s.status}`), line };
  });
}
