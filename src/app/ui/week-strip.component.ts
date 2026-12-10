import { tap } from './haptics';
import {
  ChangeDetectionStrategy, booleanAttribute, Component, DOCUMENT, ElementRef, computed, inject, input, output, viewChild,
} from '@angular/core';
import type { Coverage } from '../data/schedule-index';
import { t } from '../i18n/t';
import { formatWeekLabel } from '../utils/week';
import {
  addDays, dateKey, formatKey, isDateKey, weekKeys, weekStartKey as mondayOf, weekdayShort,
} from '../utils/time';
import { IconComponent } from '../components/shared/icons.component';
import { shortcutAllowed } from '../shell/keyboard';
import { isOutside, weekRangeLabel } from './format';
import { type DayCount, countWords } from '../planner/round-trip';
import { dayMarker } from '../pages/calendar/cal-model';

export interface StripDay {
  key: string;
  dow: string;
  date: number;
  label: string;
  today: boolean;
  outside: boolean;
  /** Before today: shown dimmed, like the calendar's past days. */
  past: boolean;
}

/** Horizontal swipe distance (px) that changes the week on touch. */
export const SWIPE_PX = 50;

/**
 * Week strip (`.wk` in the mockup): seven day cells on a glass track with one
 * sliding red pill. Tapping the selected day again returns to the whole week
 * (the pill hides). Desktop shows circular chevrons outside the track; below
 * desktop a caption row under the track carries the week label (opens the
 * native date picker) and small chevrons, and touch swipes also change the
 * week. Off the current week the caption adds "This week" (on desktop it only
 * shows then).
 *
 * With [shortcuts]="true" (Home only): ←/→ weeks, 1–7 days, 0 all week,
 * T today (ignored in fields and while a dialog is open).
 */
@Component({
  selector: 'app-week-strip',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <div class="ws" role="group" [attr.aria-label]="t('ui.week.aria', { week: fullLabel() })">
      <button type="button" class="nav nav--prev ui-circ ui-circ--glass" (click)="prev.emit()" [disabled]="prevDisabled()"
              [attr.aria-label]="t('ui.week.prev', { range: weekRange(-7) })">
        <app-icon name="chevron-left" [size]="18" [strokeWidth]="2" />
      </button>
      <div class="wk" [class.ui-glass]="glass()" (pointerdown)="swipeStart($event)" (pointerup)="swipeEnd($event)"
           (pointercancel)="swipeFrom = null">
        <span class="pill" aria-hidden="true" [class.is-hidden]="activeIndex() < 0"
              [style.left]="'calc(5px + ' + max0(activeIndex()) + ' * (100% - 10px) / 7)'"></span>
        @for (d of days(); track d.key) {
          <button type="button" class="d" [class.on]="selectedDateKey() === d.key" [class.is-today]="d.today"
                  [class.is-out]="d.outside" [class.is-past]="d.past" [attr.aria-pressed]="selectedDateKey() === d.key"
                  [attr.aria-label]="d.label" [attr.title]="d.outside ? outsideTitle() : null"
                  (click)="onDay(d.key)">
            <span class="dow">{{ d.dow }}</span>
            <b class="tn">{{ d.date }}</b>
            @if (counts(); as cs) {
              <span class="ct tn" [class.dm--hatch]="cs[$index]?.state === 'unpublished'">{{ countText(cs[$index]) }}</span>
              @if (marker(cs[$index]); as m) { <i [class]="'dm dm--' + m" aria-hidden="true"></i> }
            } @else {
              <i class="dt" [class.is-on]="hasDot($index, d)"></i>
            }
          </button>
        }
      </div>
      <button type="button" class="nav nav--next ui-circ ui-circ--glass" (click)="next.emit()" [disabled]="nextDisabled()"
              [attr.aria-label]="t('ui.week.next', { range: weekRange(7) })">
        <app-icon name="chevron-right" [size]="18" [strokeWidth]="2" />
      </button>
    </div>
    <div class="cap" [class.is-current]="isCurrentWeek()">
      <button type="button" class="cap__label" (click)="openPicker()"
              [attr.aria-label]="t('ui.week.choose', { week: fullLabel() })">
        <app-icon name="calendar" [size]="15" /><span class="tn">{{ rangeLabel() }}</span>
      </button>
      <span class="cap__end">
        @if (!isCurrentWeek()) {
          <button type="button" class="ui-link cap__today" (click)="jumpTo.emit(todayKey())">{{ t('ui.week.thisWeek') }}</button>
        }
        <button type="button" class="cap__nav" (click)="prev.emit()" [disabled]="prevDisabled()"
                [attr.aria-label]="t('ui.week.prev', { range: weekRange(-7) })">
          <app-icon name="chevron-left" [size]="16" [strokeWidth]="2" />
        </button>
        <button type="button" class="cap__nav" (click)="next.emit()" [disabled]="nextDisabled()"
                [attr.aria-label]="t('ui.week.next', { range: weekRange(7) })">
          <app-icon name="chevron-right" [size]="16" [strokeWidth]="2" />
        </button>
      </span>
    </div>
    <input #picker type="date" class="picker" tabindex="-1" [attr.aria-label]="t('ui.week.jump')"
           [min]="coverage()?.from ?? ''" [max]="coverage()?.to ?? ''"
           [value]="selectedDateKey() ?? weekStartKey()" (change)="onPick($event)">
  `,
  styles: [`
    :host { display: block; position: relative; }
    .ws { display: flex; align-items: center; gap: 10px; }
    .wk { position: relative; display: flex; flex: 1; min-width: 0; padding: 5px; border-radius: 18px; touch-action: pan-y; }
    .wk:not(.ui-glass) { background: var(--fill); }
    .pill {
      position: absolute; top: 5px; bottom: 5px; width: calc((100% - 10px) / 7);
      border-radius: 14px; background: var(--red-fill);
      box-shadow: 0 6px 16px -6px color-mix(in srgb, var(--red) 70%, transparent);
      transition: left var(--dur) var(--ease-out), opacity var(--dur-fast);
    }
    .pill.is-hidden { opacity: 0; }
    .d {
      flex: 1; min-width: 0; position: relative; z-index: 1; padding: 8px 0; text-align: center; line-height: 1.2;
      border-radius: 14px; color: var(--ink);
    }
    .d:focus-visible { outline-offset: -2px; }
    .dow { display: block; font-size: 11px; font-weight: 600; color: var(--ink-3); text-transform: uppercase; letter-spacing: .04em; }
    .d.is-today:not(.on) .dow { color: var(--blue); }
    .d b { font-size: 18px; font-weight: 650; }
    .dt { display: block; width: 4px; height: 4px; border-radius: 50%; margin: 3px auto 0; background: transparent; }
    .dt.is-on { background: var(--teal); }
    .ct { display: block; min-height: 14px; margin-top: 1px; font-size: 11px; font-weight: 650; color: var(--ink-2); border-radius: 4px; }
    .d.on .ct { color: #FFFFFF; }
    .d.on .dm { --dm-c: #FFFFFF; }
    .d.is-past:not(.on) .dm { opacity: .5; }
    .ct + .dm { margin-top: 2px; }
    .d.is-past:not(.on) .ct { color: var(--ink-3); }
    .d.is-out b, .d.is-past:not(.on) b { color: var(--ink-3); }
    .d.is-past:not(.on) .dt.is-on { opacity: .45; }
    .d.on { color: #FFFFFF; }
    .d.on .dow { color: #FFFFFF; }
    .d.on .dt.is-on { background: #FFFFFF; }
    .nav { width: 44px; height: 44px; display: none; }
    .cap { display: flex; justify-content: space-between; align-items: center; margin-top: 6px; font-size: 13px; }
    .cap__label {
      display: inline-flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 4px; margin-left: -4px;
      color: var(--ink-2); font-weight: 600;
    }
    .cap__label app-icon { color: var(--blue); }
    .cap__end { display: inline-flex; align-items: center; gap: 4px; }
    .cap__today { padding: 12px 8px; margin-right: 2px; }
    /* Below desktop the chevrons live here, so every pointer, keyboard and AT user can change week. */
    .cap__nav {
      position: relative; display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: 50%;
      color: var(--ink-2); background: var(--fill);
    }
    .cap__nav::after { content: ''; position: absolute; inset: -6px -2px; }
    .cap__nav:disabled { opacity: .4; cursor: default; }
    .cap__nav:hover:not(:disabled) { color: var(--ink); }
    .picker { position: absolute; left: 0; bottom: 0; width: 1px; height: 1px; opacity: 0; pointer-events: none; border: 0; }
    @media (min-width: 1024px) {
      .nav { display: inline-grid; }
      .cap { padding: 0 42px; }
      .cap.is-current, .cap__nav { display: none; }
    }
  `],
})
export class WeekStripComponent {
  protected readonly t = t;
  private readonly doc = inject(DOCUMENT);

  readonly weekStartKey = input.required<string>();
  readonly selectedDateKey = input<string | null>(null);
  readonly todayKey = input<string>(dateKey(new Date()));
  readonly coverage = input<Coverage | null>(null);
  /** Seven flags (Mon–Sun): a teal dot under days with a departure. Null hides the dots. */
  readonly dots = input<readonly boolean[] | null>(null);
  /**
   * Seven day counts (Mon–Sun, flights out): a count line under each day
   * ('3', '–', hatched when not yet published) and the count in its label.
   * Replaces the dots when set; null hides it.
   */
  readonly counts = input<readonly (DayCount | null)[] | null>(null);
  readonly glass = input(true, { transform: booleanAttribute });
  /** Bind the page-level keyboard shortcuts (Home only). */
  readonly shortcuts = input(false, { transform: booleanAttribute });

  readonly prev = output<void>();
  readonly next = output<void>();
  readonly selectDay = output<string | null>();
  readonly jumpTo = output<string>();

  private readonly picker = viewChild.required<ElementRef<HTMLInputElement>>('picker');
  protected swipeFrom: { x: number; y: number } | null = null;

  readonly days = computed<StripDay[]>(() => {
    const today = this.todayKey();
    const cov = this.coverage();
    return weekKeys(this.weekStartKey()).map((key, i) => {
      const outside = !!cov && (isOutside(key, cov) || (!cov.from && !cov.to));
      let label = formatKey(key, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      if (key === today) label = t('ui.week.today', { label });
      if (outside) label = t('ui.week.outsideSuffix', { label });
      const c = this.counts()?.[i];
      if (c && c.state !== 'unpublished' && c.state !== 'past' && c.state !== 'loading') label = `${label}, ${countWords(c, 'out')}`;
      return { key, dow: weekdayShort(i), date: +key.slice(8), label, today: key === today, outside, past: key < today };
    });
  });

  /** 0–6 for Mon–Sun, −1 for the whole week (pill hidden). */
  readonly activeIndex = computed(() => {
    const sel = this.selectedDateKey();
    return sel ? this.days().findIndex(d => d.key === sel) : -1;
  });

  readonly rangeLabel = computed(() => weekRangeLabel(this.weekStartKey()));
  readonly fullLabel = computed(() => formatWeekLabel(this.weekStartKey()));
  readonly isCurrentWeek = computed(() => mondayOf(this.todayKey()) === this.weekStartKey());

  /** Arrows stop one week beyond the hub's published window. */
  readonly prevDisabled = computed(() => {
    const from = this.coverage()?.from;
    return !!from && addDays(this.weekStartKey(), -7) < addDays(mondayOf(from), -7);
  });
  readonly nextDisabled = computed(() => {
    const to = this.coverage()?.to;
    return !!to && addDays(this.weekStartKey(), 7) > addDays(mondayOf(to), 7);
  });

  readonly outsideTitle = computed(() => {
    const to = this.coverage()?.to;
    return to
      ? t('ui.week.outsideThrough', { date: formatKey(to, { month: 'short', day: 'numeric', year: 'numeric' }) })
      : t('ui.week.outside');
  });

  protected max0(n: number): number {
    return Math.max(0, n);
  }

  protected hasDot(i: number, d: StripDay): boolean {
    const dots = this.dots();
    return !!dots && !!dots[i] && !d.outside;
  }

  /** '3', '–' (none, past, not yet published) or '·' (loading); '' with no count for that day. */
  protected countText(c: DayCount | null | undefined): string {
    if (!c) return '';
    if (c.state === 'loading') return '·';
    return c.state === 'ok' ? String(c.total) : '–';
  }

  /** The nonstop / connections bar under a published count (the calendar's markers). */
  protected marker(c: DayCount | null | undefined): 'solid' | 'dotted' | null {
    const m = c ? dayMarker(c) : null;
    return m === 'solid' || m === 'dotted' ? m : null;
  }

  protected weekRange(offset: number): string {
    return weekRangeLabel(addDays(this.weekStartKey(), offset));
  }

  protected onDay(key: string): void {
    tap();
    this.selectDay.emit(this.selectedDateKey() === key ? null : key);
  }

  protected swipeStart(e: PointerEvent): void {
    this.swipeFrom = e.pointerType === 'mouse' ? null : { x: e.clientX, y: e.clientY };
  }

  protected swipeEnd(e: PointerEvent): void {
    const from = this.swipeFrom;
    this.swipeFrom = null;
    if (!from) return;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0 && !this.nextDisabled()) this.next.emit();
    else if (dx > 0 && !this.prevDisabled()) this.prev.emit();
  }

  openPicker(): void {
    const el = this.picker().nativeElement as HTMLInputElement & { showPicker?: () => void };
    try {
      if (typeof el.showPicker === 'function') {
        el.showPicker();
        return;
      }
    } catch {
      // showPicker throws without user activation: fall back to focusing the input.
    }
    el.focus();
  }

  onPick(e: Event): void {
    const v = (e.target as HTMLInputElement).value;
    if (!isDateKey(v)) return;
    const cov = this.coverage();
    if (cov?.from && v < cov.from) return this.jumpTo.emit(cov.from);
    if (cov?.to && v > cov.to) return this.jumpTo.emit(cov.to);
    this.jumpTo.emit(v);
  }

  onKey(e: KeyboardEvent): void {
    if (!this.shortcuts() || !shortcutAllowed(e, this.doc)) return;
    const k = e.key;
    if (k === 'ArrowLeft' && !this.prevDisabled()) this.prev.emit();
    else if (k === 'ArrowRight' && !this.nextDisabled()) this.next.emit();
    else if (k === '0') this.selectDay.emit(null);
    else if (k >= '1' && k <= '7' && k.length === 1) this.selectDay.emit(this.days()[+k - 1].key);
    else if (k === 't' || k === 'T') this.jumpTo.emit(this.todayKey());
    else return;
    e.preventDefault();
  }
}
