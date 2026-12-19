import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { HomeButtonComponent } from '../components/shared/home-button.component';
import { IconComponent } from '../components/shared/icons.component';
import { HUBS } from '../data/destinations';
import { TransatService } from '../planner/transat.service';
import { TRANSAT_HOST, TRANSAT_SITE, transatDayNames, transatLive, transatStale, type TransatRow } from '../planner/transat';
import { tt } from '../planner/transat-text';
import { AppStateService } from '../state/app-state.service';
import { airportDisplayName, dayLabel } from '../ui/format';
import { airportName } from '../utils/airports';
import { formatClock, formatDayOffset, formatKey, isDateKey, weekdayShort } from '../utils/time';
import { acCompare, tsCompare, type AcPattern } from './compare-model';
import { ct } from './compare-text';

interface AcView { key: string; main: string; sub: string }
interface TsView {
  key: string; conf: TransatRow['confidence']; confLabel: string; main: string; sub: string; detail: string;
  checked: string; stale: boolean; url: string; aria: string;
}

/**
 * Compare airlines (/compare-airlines/:code?from=&date=): Air Canada and Air Transat for one route, each in its own section
 * from its own data. They are never combined into one itinerary, and the page never touches "My discount".
 * No date: weekly patterns. With a date: the flights that day. Facts only.
 */
@Component({
  selector: 'app-airline-compare-page',
  standalone: true,
  imports: [HomeButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui-page ui-page--bare cp">
      <div class="top">
        <button type="button" class="ui-circ ui-circ--glass" [attr.aria-label]="ct('compare.back')" (click)="back()" data-back>
          <app-icon name="arrow-left" [size]="18" />
        </button>
        <span class="ui-circs"><app-home-button /></span>
      </div>
      <h1 class="ttl" data-compare-title>{{ ct('compare.title') }}</h1>
      <p class="route tn" data-compare-route><b>{{ origin() }} → {{ dest() }}</b> · {{ names() }}</p>
      <p class="ui-sub small" data-compare-apart>{{ ct('compare.apart') }}</p>

      <div class="ui-card ctl">
        <label class="fld" for="cp-from">
          <span class="lbl">{{ ct('compare.from') }}</span>
          <input id="cp-from" class="inp tn" type="text" maxlength="3" autocapitalize="characters" autocomplete="off" spellcheck="false" list="cp-airports"
                 [value]="fromText()" (change)="setFrom($event)" [attr.aria-invalid]="fromBad() ? 'true' : null" aria-describedby="cp-from-h" data-compare-from>
          <datalist id="cp-airports">@for (h of hubs; track h) { <option [value]="h">{{ airportName(h) }}</option> }</datalist>
          <span class="hint" id="cp-from-h">{{ fromBad() ? ct('compare.fromBad') : ct('compare.fromHint') }}</span>
        </label>
        <label class="fld" for="cp-date">
          <span class="lbl">{{ ct('compare.date') }}</span>
          <input id="cp-date" class="inp" type="date" [value]="day() ?? ''" (change)="setDate($event)" data-compare-date>
        </label>
        @if (day()) {
          <button type="button" class="ui-btn ui-btn--ghost" (click)="clearDate()" data-compare-clear>{{ ct('compare.clearDate') }}</button>
        } @else {
          <p class="ui-sub small" data-compare-weekly>{{ ct('compare.weekly') }}</p>
        }
      </div>

      <h2 class="ui-h2 mode" data-compare-mode>{{ day() ? ct('compare.onDay', { day: dayText() }) : ct('compare.weeklyTitle') }}</h2>

      @if (same()) {
        <p class="ui-sub" role="alert" data-compare-same>{{ ct('compare.same', { code: dest() }) }}</p>
      } @else {
        <div class="sides">
          <section class="ui-card side" data-side="AC" aria-labelledby="cp-ac">
            <h3 class="side__h" id="cp-ac"><span class="ui-tag ui-tag--neutral">{{ ct('compare.ac') }}</span></h3>
            <p class="ui-sub small">{{ ct('compare.ac.source') }}</p>
            @if (acViews().length) {
              <ul class="rows">
                @for (v of acShown(); track v.key) {
                  <li data-compare-row><b class="tn">{{ v.main }}</b><span class="tn">{{ v.sub }}</span></li>
                }
              </ul>
              @if (acViews().length > acCap) {
                <button type="button" class="ui-btn ui-btn--ghost" (click)="showAll.set(!showAll())" [attr.aria-expanded]="showAll()" data-compare-more>{{ showAll() ? ct('compare.less') : ct('compare.more', { n: acViews().length }) }}</button>
              }
            } @else {
              <p class="none" data-compare-none="AC">{{ acNone() }}</p>
            }
          </section>

          <section class="ui-card side" data-side="TS" aria-labelledby="cp-ts">
            <h3 class="side__h" id="cp-ts"><span class="ui-tag ui-tag--neutral">{{ ct('compare.ts') }}</span></h3>
            <p class="ui-sub small">{{ ct('compare.ts.source') }}</p>
            @if (tsStatus() === 'loading' || tsStatus() === 'idle') {
              <p class="ui-sub" role="status" data-compare-ts-loading>{{ ct('compare.ts.loading') }}</p>
            } @else if (tsStatus() === 'error') {
              <p class="none" role="alert" data-compare-ts-failed>{{ ct('compare.ts.failed') }}</p>
              <button type="button" class="ui-btn ui-btn--ghost" (click)="retry()" data-compare-retry>{{ ct('compare.ts.retry') }}</button>
            } @else if (tsViews().length) {
              <ul class="rows">
                @for (v of tsViews(); track v.key) {
                  <li data-compare-row [attr.data-conf]="v.conf">
                    <span class="ui-tag ui-tag--neutral" data-compare-conf>{{ v.confLabel }}</span>
                    <b class="tn">{{ v.main }}</b>
                    <span class="tn">{{ v.sub }}</span>
                    @if (v.detail) { <span class="ui-sub tn">{{ v.detail }}</span> }
                    <span class="ui-sub tn">{{ v.checked }} · <a class="ui-link" [href]="v.url" target="_blank" rel="noopener noreferrer" [attr.aria-label]="v.aria">{{ tt('planner.transat.source') }}</a></span>
                    @if (v.stale) { <span class="ui-tag ui-tag--amber" data-compare-stale>{{ tt('planner.transat.stale') }}</span> }
                  </li>
                }
              </ul>
            } @else {
              <p class="none" data-compare-none="TS">{{ day() ? ct('compare.ts.noneDay') : ct('compare.ts.none') }}</p>
            }
            <p class="ui-sub small" data-compare-notice>{{ tt('planner.transat.notAffiliated') }} <a class="ui-link" [href]="site" target="_blank" rel="noopener noreferrer">{{ host }}</a></p>
          </section>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .cp { max-width: 760px; padding-bottom: calc(40px + env(safe-area-inset-bottom)); display: grid; gap: 12px; align-content: start; }
    .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    .ttl { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -.02em; line-height: 1.2; }
    .route, .small, .hint { margin: 0; font-size: 14px; color: var(--ink-2); }
    .small, .hint { font-size: 13px; }
    .ui-card { padding: 16px; display: grid; gap: 12px; align-content: start; }
    .ui-card p { margin: 0; }
    .side .ui-btn, .ctl .ui-btn { min-height: 44px; }
    .fld { display: grid; gap: 4px; min-width: 0; }
    .lbl { font-size: 14px; font-weight: 600; }
    .inp { min-height: 44px; width: 100%; box-sizing: border-box; padding: 8px 12px; border-radius: 12px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); font: inherit; font-size: 16px; }
    .inp:focus-visible { outline: 2px solid var(--teal); outline-offset: 2px; }
    .mode { margin: 4px 0 0; }
    .sides { display: grid; grid-template-columns: 1fr; gap: 12px; }
    @media (min-width: 720px) { .sides { grid-template-columns: 1fr 1fr; align-items: start; } }
    .side { border: 1px solid var(--hair); }
    .side__h { margin: 0; font-size: 16px; }
    .side__h .ui-tag { font-size: 15px; font-weight: 700; padding: 6px 12px; }
    .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .rows li { display: grid; gap: 2px; padding: 8px 10px; border-radius: 12px; background: var(--fill); font-size: 14px; overflow-wrap: anywhere; }
    .rows li[data-conf='pattern'], .rows li[data-conf='route'] { border: 1px dashed var(--ink-3); }
    .rows li .ui-tag { justify-self: start; }
    .none { font-weight: 600; font-size: 15px; }
  `,
})
export class AirlineComparePage {
  protected readonly ct = ct;
  protected readonly tt = tt;
  protected readonly site = TRANSAT_SITE;
  protected readonly host = TRANSAT_HOST;
  protected readonly airportName = airportName;
  protected readonly hubs = HUBS.map(h => h.code);
  private readonly state = inject(AppStateService);
  private readonly svc = inject(TransatService);
  private readonly router = inject(Router);

  /** :code, the destination. */
  readonly code = input.required<string>();
  /** ?from=, the origin (default: my home hub). */
  readonly from = input<string | undefined>(undefined);
  /** ?date=, one day (default: weekly patterns). */
  readonly date = input<string | undefined>(undefined);

  protected readonly dest = computed(() => this.code().toUpperCase());
  protected readonly fromText = computed(() => (this.from() ?? this.state.hub()).toUpperCase());
  protected readonly fromBad = computed(() => !/^[A-Z]{3}$/.test(this.fromText()));
  protected readonly origin = computed(() => (this.fromBad() ? this.state.hub() : this.fromText()));
  protected readonly same = computed(() => this.origin() === this.dest());
  protected readonly day = computed(() => { const d = this.date(); return isDateKey(d) ? d : null; });
  protected readonly dayText = computed(() => { const d = this.day(); return d ? dayLabel(d, this.state.todayKey()) : ''; });
  protected readonly names = computed(() => `${airportDisplayName(this.origin())} → ${airportDisplayName(this.dest())}`);
  protected readonly tsStatus = this.svc.status;

  constructor() {
    // The Air Transat file loads here whatever the discount; loading it never changes My discount (the service only
    // installs its rows as the search network while Air Transat is the discount).
    void this.svc.ensureLoaded();
  }

  private readonly ac = computed(() => acCompare(this.origin(), this.dest(), this.state.todayKey(), this.day()));

  protected readonly acViews = computed<AcView[]>(() => {
    const fmt = this.state.timeFormat();
    const date = (k: string) => formatKey(k, { month: 'short', day: 'numeric' });
    return this.ac().rows.map((p: AcPattern, i) => {
      const main = p.arrDayOffset
        ? ct('compare.acRowPlus', { flight: p.flight, dep: formatClock(p.dep, fmt), arr: formatClock(p.arr, fmt), plus: formatDayOffset(p.arrDayOffset) })
        : ct('compare.acRow', { flight: p.flight, dep: formatClock(p.dep, fmt), arr: formatClock(p.arr, fmt) });
      const days = p.days.map(d => weekdayShort(d)).join(', ');
      return { key: `${p.flight}${p.dep}${i}`, main, sub: this.day() ? '' : `${days} · ${tt('planner.transat.window', { start: date(p.from), end: date(p.to) })}` };
    });
  });

  /** A long route has many dated patterns: the first few, the rest one tap away. */
  protected readonly acCap = 6;
  protected readonly showAll = signal(false);
  protected readonly acShown = computed(() => (this.showAll() ? this.acViews() : this.acViews().slice(0, this.acCap)));

  protected acNone(): string {
    if (!this.day()) return ct('compare.ac.none');
    return this.ac().covered ? ct('compare.ac.noneDay') : ct('compare.ac.outside');
  }

  protected readonly tsViews = computed<TsView[]>(() => {
    const fmt = this.state.timeFormat();
    const today = this.state.todayKey();
    const date = (k: string) => formatKey(k, { month: 'short', day: 'numeric' });
    const day = this.day();
    return tsCompare(this.svc.rows(), this.origin(), this.dest(), today, day).map((r, i) => {
      const window = r.validToInferred && r.validFromInferred ? tt('planner.transat.windowFromOnly')
        : r.validToInferred ? tt('planner.transat.windowFrom', { start: date(r.validFrom) })
        : r.validFromInferred ? tt('planner.transat.windowUntil', { end: date(r.validTo) })
        : tt('planner.transat.window', { start: date(r.validFrom), end: date(r.validTo) });
      const days = r.days === undefined ? tt('planner.transat.flies') : transatDayNames(r.days, weekdayShort);
      const main = r.confidence === 'timed'
        ? ((r.arrDay ?? 0) !== 0
          ? tt('planner.transat.timedPlus', { flight: r.flight!, dep: formatClock(r.dep!, fmt), arr: formatClock(r.arr!, fmt), plus: formatDayOffset(r.arrDay!) })
          : tt('planner.transat.timedLocal', { flight: r.flight!, dep: formatClock(r.dep!, fmt), arr: formatClock(r.arr!, fmt) }))
        : r.confidence === 'pattern' ? tt('planner.transat.timesUnknown') : tt('planner.transat.flies');
      return {
        key: `${r.from}${r.to}${r.validFrom}${i}`,
        conf: r.confidence,
        confLabel: ct(`compare.conf.${r.confidence}`),
        main,
        sub: `${days} · ${window}`,
        detail: day && r.confidence !== 'timed' ? ct(`compare.onDate.${r.confidence}`) : '',
        checked: tt(transatLive(r) ? 'planner.transat.live' : 'planner.transat.checked', { date: formatKey(r.checked, { month: 'short', day: 'numeric', year: 'numeric' }) }),
        stale: transatStale(r, today),
        url: r.source,
        aria: tt('planner.transat.sourceAria', { route: `${airportDisplayName(r.from)} → ${airportDisplayName(r.to)}` }),
      };
    });
  });

  protected setFrom(e: Event): void {
    const v = (e.target as HTMLInputElement).value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    this.go({ from: /^[A-Z]{3}$/.test(v) ? v : null });
  }
  protected setDate(e: Event): void {
    const v = (e.target as HTMLInputElement).value;
    this.go({ date: isDateKey(v) ? v : null });
  }
  protected clearDate(): void {
    this.go({ date: null });
  }
  protected retry(): void {
    void this.svc.ensureLoaded(true);
  }
  private go(q: { from?: string | null; date?: string | null }): void {
    void this.router.navigate([], { queryParams: q, queryParamsHandling: 'merge', replaceUrl: true });
  }
  protected back(): void {
    this.state.goBack(['/to', this.dest()]);
  }
}
