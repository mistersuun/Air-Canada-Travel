import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { t } from '../../i18n/t';
import { AirportIndexService } from '../airport-index.service';
import { SearchRow, airportOfRow, rowLabel } from '../airport-search';

/** What a field holds: the airport code to route with, and the text shown in the field. */
export interface AirportChoice {
  code: string;
  label: string;
}

/** The field text for a picked row: 'YUL · Montréal', or 'YMQ · Montréal' for a city group. */
export function choiceOf(row: SearchRow, role: 'from' | 'to'): AirportChoice {
  return { code: airportOfRow(row, role), label: `${row.code} · ${row.kind === 'city' ? row.title : row.city}` };
}

/** Suggestions start at this many characters. */
export const AIRPORT_FIELD_MIN = 2;

let seq = 0;

/**
 * An airport field with a suggestion list: an accessible combobox (role
 * combobox, listbox, aria-activedescendant; Up / Down / Enter / Escape).
 * Search is by IATA code, city, airport name or country in English and French
 * (places/airport-search.ts). Emits the chosen airport.
 */
@Component({
  selector: 'app-airport-field',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label class="af__l" [attr.for]="inputId">{{ label() }}</label>
    <input class="af__i" type="text" role="combobox" [id]="inputId" autocomplete="off" autocapitalize="off" spellcheck="false"
           enterkeyhint="search" [attr.data-field]="role()" [placeholder]="t('home.find.placeholder')"
           aria-autocomplete="list" [attr.aria-expanded]="expanded()" [attr.aria-controls]="expanded() ? listId : null"
           [attr.aria-activedescendant]="activeId()" [value]="text()"
           (focus)="onFocus($event)" (input)="onInput($event)" (keydown)="onKey($event)" (blur)="onBlur()">
    @if (expanded()) {
      <ul class="af__list" role="listbox" [id]="listId" [attr.aria-label]="label()" data-airport-list>
        @for (r of rows(); track r.code + (r.indent ? '-' : '') + r.kind; let i = $index) {
          <li role="option" class="af__o" [id]="optionId(i)" [class.on]="i === active()" [class.in]="r.indent"
              [attr.aria-selected]="i === active()" [attr.data-code]="r.code" (mousedown)="$event.preventDefault()" (click)="pick(r)">
            <span class="af__t">{{ rowLabel(r) }}</span>
            @if (r.ac) { <span class="ui-visually-hidden">. </span><span class="af__ac">{{ t('home.find.badge') }}</span> }
          </li>
        }
      </ul>
    }
    <div class="ui-visually-hidden" role="status" aria-live="polite">{{ status() }}</div>
    @if (typed() && !rows().length && query().length >= min) {
      <p class="af__none ui-sub" data-airport-none>{{ loading() ? t('home.find.loading') : t('home.find.noMatch') }}</p>
    }
    @if (typed() && airports.offline() && query().length >= min) {
      <p class="af__none ui-sub" data-airport-offline>{{ t('home.find.offline') }}</p>
    }
  `,
  styles: [`
    :host { display: block; position: relative; min-width: 0; }
    .af__l { display: block; font-size: 12px; font-weight: 600; color: var(--ink-2); margin: 0 0 4px 2px; }
    .af__i {
      width: 100%; min-height: 48px; padding: 0 12px; border: 1px solid var(--line); border-radius: var(--radius-field);
      background: var(--surface); color: var(--ink); font: inherit; font-size: 16px; font-weight: 600;
    }
    .af__i::placeholder { color: var(--ink-3); font-weight: 400; }
    .af__list {
      list-style: none; margin: 6px 0 0; padding: 4px; position: absolute; left: 0; right: 0; z-index: 30;
      background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-field); box-shadow: var(--shadow-l);
      max-height: 320px; overflow-y: auto; overscroll-behavior: contain;
    }
    .af__o {
      display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 6px 10px; border-radius: 10px;
      cursor: pointer; font-size: 14px; color: var(--ink);
    }
    .af__o.in { padding-left: 26px; }
    .af__o.on { background: var(--fill); outline: 2px solid var(--blue); outline-offset: -2px; }
    .af__t { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .af__ac {
      flex: none; font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: var(--radius-tag);
      color: var(--red-ink); border: 1px solid currentColor;
    }
    .af__none { margin: 6px 2px 0; }
  `],
})
export class AirportFieldComponent {
  protected readonly airports = inject(AirportIndexService);

  readonly role = input.required<'from' | 'to'>();
  readonly label = input.required<string>();
  /** The airport the field holds. */
  readonly value = input<AirportChoice | null>(null);
  readonly picked = output<AirportChoice>();

  protected readonly t = t;
  protected readonly min = AIRPORT_FIELD_MIN;
  private readonly id = ++seq;
  protected readonly inputId = `af-${this.id}-in`;
  protected readonly listId = `af-${this.id}-list`;

  /** The text in the box: the held airport until the traveller types. */
  protected readonly text = linkedSignal(() => this.value()?.label ?? '');
  protected readonly typed = signal(false);
  protected readonly open = signal(false);
  protected readonly active = signal(-1);

  protected readonly query = computed(() => this.text().trim());
  protected readonly loading = computed(() => this.airports.status() === 'loading' || this.airports.status() === 'idle');
  protected readonly rows = computed<SearchRow[]>(() =>
    this.typed() && this.query().length >= AIRPORT_FIELD_MIN ? this.airports.search(this.query(), 8) : []);
  protected readonly expanded = computed(() => this.open() && this.rows().length > 0);
  protected readonly activeId = computed(() => (this.expanded() && this.active() >= 0 ? this.optionId(this.active()) : null));
  protected readonly status = computed(() => (this.expanded() ? t('home.find.count', { n: this.rows().length }) : ''));

  protected optionId(i: number): string {
    return `af-${this.id}-o${i}`;
  }

  protected rowLabel(r: SearchRow): string {
    return rowLabel(r, t('home.find.allAirports'));
  }

  protected onFocus(e: FocusEvent): void {
    void this.airports.ensureLoaded(true); // one retry per focus after a failed load
    (e.target as HTMLInputElement).select();
  }

  protected onInput(e: Event): void {
    this.text.set((e.target as HTMLInputElement).value);
    this.typed.set(true);
    this.open.set(true);
    this.active.set(0);
    void this.airports.ensureLoaded();
  }

  protected onKey(e: KeyboardEvent): void {
    const n = this.rows().length;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (!n) return;
        e.preventDefault();
        if (!this.open()) {
          this.open.set(true);
          this.active.set(e.key === 'ArrowDown' ? 0 : n - 1);
          return;
        }
        const step = e.key === 'ArrowDown' ? 1 : -1;
        this.active.set((this.active() + step + n) % n);
        this.scrollActive();
        return;
      }
      case 'Enter': {
        if (!this.expanded()) return;
        e.preventDefault();
        this.pick(this.rows()[Math.max(0, this.active())]);
        return;
      }
      case 'Escape': {
        if (!this.expanded()) return;
        e.preventDefault();
        e.stopPropagation();
        this.close(true);
        return;
      }
    }
  }

  /** Leaving the field keeps what was typed when it is unambiguous: an exact IATA or city code ('lhr'), or the only suggestion. */
  protected onBlur(): void {
    const r = this.typed() ? this.rows() : [];
    if (r.length && (r.length === 1 || r[0].code.toLowerCase() === this.query().toLowerCase())) {
      this.pick(r[0]);
      return;
    }
    this.close(true);
  }

  protected pick(r: SearchRow): void {
    const choice = choiceOf(r, this.role());
    this.text.set(choice.label);
    this.close(false);
    this.picked.emit(choice);
  }

  private close(restore: boolean): void {
    this.open.set(false);
    this.typed.set(false);
    this.active.set(-1);
    if (restore) this.text.set(this.value()?.label ?? '');
  }

  private scrollActive(): void {
    queueMicrotask(() => document.getElementById(this.optionId(this.active()))?.scrollIntoView?.({ block: 'nearest' }));
  }
}
