import { tt } from '../planner/transat-text';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { AirportIndexService } from '../places/airport-index.service';
import { greatCircleKm } from '../utils/geo';
import { TransatService } from '../planner/transat.service';
import {
  TRANSAT_HOST, TRANSAT_SITE, transatAt, transatDayNames, transatPair, transatStale, type TransatRow,
} from '../planner/transat';
import { AppStateService } from '../state/app-state.service';
import { formatClock, formatDayOffset, formatKey, weekdayShort } from '../utils/time';
import { airportDisplayName } from './format';

interface RowView {
  key: string;
  route: string;
  days: string;
  window: string;
  detail: string;
  checked: string;
  stale: boolean;
  url: string;
  aria: string;
}

let nextId = 0;

/** The operating window: a firm range only when the source states both ends; otherwise what is and is not published. */
function windowText(r: TransatRow, date: (k: string) => string): string {
  if (r.validToInferred && r.validFromInferred) return tt('planner.transat.windowFromOnly');
  if (r.validToInferred) return tt('planner.transat.windowFrom', { start: date(r.validFrom) });
  if (r.validFromInferred) return tt('planner.transat.windowUntil', { end: date(r.validTo) });
  return tt('planner.transat.window', { start: date(r.validFrom), end: date(r.validTo) });
}

/**
 * "Air Transat" rows for a place (`code`) or a city pair (`code` + `other`),
 * shown only while the traveller has Air Transat on. Pattern rows say the
 * weekdays and the season and that times are not published; timed rows add
 * the verified flight and times. Every row cites its public source and the
 * date it was checked. Renders nothing with the toggle off or without rows.
 */
@Component({
  selector: 'app-transat-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (views().length) {
      <section class="ts" data-transat-card tabindex="-1" [attr.aria-labelledby]="hid">
        <p class="ts__t" [id]="hid"><span class="ui-tag ui-tag--neutral" data-transat-badge>{{ tt('planner.transat.name') }}</span> <b>{{ tt('planner.transat.title') }}</b></p>
        <p class="ts__s ui-sub">{{ tt('planner.transat.sub') }}</p>
        <ul class="ts__l">
          @for (v of views(); track v.key) {
            <li class="ts__i" data-transat-row>
              <b class="tn">{{ v.route }}</b>
              <span class="tn">{{ v.days }} · {{ v.window }}</span>
              <span class="ui-sub tn">{{ v.detail }}</span>
              <span class="ui-sub tn">{{ v.checked }} · <a class="ui-link" [href]="v.url" target="_blank" rel="noopener noreferrer" [attr.aria-label]="v.aria">{{ tt('planner.transat.source') }}</a></span>
              @if (v.stale) { <span class="ui-tag ui-tag--amber" data-transat-stale>{{ tt('planner.transat.stale') }}</span> }
            </li>
          }
        </ul>
        <p class="ts__n ui-sub" data-transat-notice>{{ tt('planner.transat.notAffiliated') }} <a class="ui-link" [href]="site" target="_blank" rel="noopener noreferrer">{{ host }}</a></p>
      </section>
    }
  `,
  styles: `
    :host { display: block; }
    .ts { padding: 14px 16px; border: 1px solid var(--hair); border-radius: 16px; margin: 12px 0; }
    .ts__t { margin: 0 0 4px; display: flex; gap: 8px; align-items: center; }
    .ts__s, .ts__n { margin: 4px 0; font-size: 13px; }
    .ts__l { list-style: none; margin: 8px 0; padding: 0; display: grid; gap: 12px; }
    .ts__i { display: grid; gap: 2px; font-size: 14px; }
    .ts__i .ui-tag { justify-self: start; }
  `,
})
export class TransatCardComponent {
  protected readonly tt = tt;
  protected readonly site = TRANSAT_SITE;
  protected readonly host = TRANSAT_HOST;
  private readonly svc = inject(TransatService);
  private readonly state = inject(AppStateService);
  private readonly airports = inject(AirportIndexService);
  protected readonly hid = `ts-h-${nextId++}`;

  /** The place (airport code) whose Air Transat rows to list. */
  readonly code = input<string>('');
  /** Instead of `code`: a place; lists the rows into airports within `radiusKm` of it (Reach). */
  readonly near = input<{ lat: number; lng: number } | null>(null);
  readonly radiusKm = input(150);
  /** With `code`: only the rows between the two, either direction. */
  readonly other = input<string | null>(null);
  /** '12h' | '24h' for timed rows. */
  readonly fmt = input<'12h' | '24h'>('24h');

  constructor() {
    effect(() => { if (this.near() && this.svc.enabled()) void this.airports.ensureLoaded(); });
  }

  private readonly rows = computed<TransatRow[]>(() => {
    if (!this.svc.enabled()) return [];
    const all = this.svc.rows();
    const o = this.other();
    const today = this.state.todayKey();
    const place = this.near();
    if (place) {
      const close = new Set<string>();
      for (const r of all) {
        const pos = this.airports.position(r.to);
        if (pos && greatCircleKm(place, pos) <= this.radiusKm()) close.add(r.to);
      }
      return all.filter(r => close.has(r.to) && r.validTo >= today).sort((a, b) => a.validFrom.localeCompare(b.validFrom) || a.from.localeCompare(b.from));
    }
    return (o ? transatPair(this.code(), o, all) : transatAt(this.code(), all))
      .filter(r => r.validTo >= today)
      .sort((a, b) => a.validFrom.localeCompare(b.validFrom) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  });

  protected readonly views = computed<RowView[]>(() => {
    const today = this.state.todayKey();
    const fmt = this.fmt();
    return this.rows().map((r, i) => {
      const route = `${r.from} → ${r.to}`;
      const names = `${airportDisplayName(r.from)} → ${airportDisplayName(r.to)}`;
      const date = (k: string) => formatKey(k, { month: 'short', day: 'numeric' });
      return {
        key: `${r.from}${r.to}${r.validFrom}${i}`,
        route,
        days: r.days === undefined ? tt('planner.transat.flies') : transatDayNames(r.days, weekdayShort),
        window: windowText(r, date),
        detail: r.confidence === 'timed'
          ? (r.arrDay ?? 0) !== 0
            ? tt('planner.transat.timedPlus', { flight: r.flight!, dep: formatClock(r.dep!, fmt), arr: formatClock(r.arr!, fmt), plus: formatDayOffset(r.arrDay!) })
            : tt('planner.transat.timedLocal', { flight: r.flight!, dep: formatClock(r.dep!, fmt), arr: formatClock(r.arr!, fmt) })
          : tt('planner.transat.timesUnknown'),
        checked: tt('planner.transat.checked', { date: formatKey(r.checked, { month: 'short', day: 'numeric', year: 'numeric' }) }),
        stale: transatStale(r, today),
        url: r.source,
        aria: tt('planner.transat.sourceAria', { route: names }),
      };
    });
  });
}
