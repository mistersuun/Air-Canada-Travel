import { ChangeDetectionStrategy, Component, booleanAttribute, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { t } from '../i18n/t';
import { SegComponent, SegOption } from '../ui/seg.component';
import { formatKey, isDateKey } from '../utils/time';
import {
  CC_BY_SA_URL, ODBL_URL, OSM_COPYRIGHT_URL, ThingItem, ThingKind, ThingsService, mainWikivoyage, mapUrl, shownItem,
} from './things';

let nextId = 0;
const PAGE = 8;
const SHEET_PAGE = 5;

/**
 * "Things to do" for a destination: Wikivoyage listings (and OpenStreetMap places where Wikivoyage has
 * few), as See / Do chips and a list, eight at a time, with the sources credited under it. Facts only.
 * `variant="card"` (the destination page, the Reach page) is always open; `variant="sheet"` (search
 * results) is a "Things to do in {place}" button that opens the same list. `showEmpty` explains a missing
 * file; elsewhere nothing renders without one.
 */
@Component({
  selector: 'app-things-card',
  standalone: true,
  imports: [SegComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.ui-card]': "card()" },
  template: `
    @if (doc(); as d) {
      <section class="th" data-things [attr.aria-labelledby]="hid">
        @if (variant() === 'sheet') {
          <h2 class="th__h th__h--btn" [id]="hid">
            <button type="button" class="th__tog" [attr.aria-expanded]="open()" [attr.aria-controls]="bid" (click)="open.set(!open())" data-things-toggle>
              {{ t('things.titleIn', { place: place() }) }}<span class="th__chev" aria-hidden="true">›</span>
            </button>
          </h2>
        } @else {
          <h2 class="ui-h3 th__h" [id]="hid">{{ place() ? t('things.titleIn', { place: place() }) : t('things.title') }}</h2>
        }
        @if (variant() === 'card' || open()) {
          <div class="th__b" [id]="bid">
            @if (kindOptions().length > 1) {
              <app-seg class="th__seg" stretch [options]="kindOptions()" [value]="kind()" (valueChange)="setKind($event)"
                       [ariaLabel]="t('things.kinds.aria')" data-things-kinds />
            }
            <ul class="th__l" [attr.aria-label]="t('things.list.aria', { place: place() || d.code })">
              @for (it of shown(); track it.key) {
                <li class="it" data-thing>
                  @if (it.text) {
                    <button type="button" class="it__b" [attr.aria-expanded]="isOpen(it.key)" (click)="toggle(it.key)">
                      <span class="it__n">{{ it.name }}@if (it.inEnglish) { <span class="it__en"> {{ t('things.inEnglish') }}</span> }</span>
                      <span class="it__t" [class.is-open]="isOpen(it.key)">{{ it.text }}</span>
                    </button>
                  } @else {
                    <span class="it__n it__n--plain">{{ it.name }}</span>
                  }
                  @if (it.map || it.url) {
                    <span class="it__a">
                      @if (it.map; as m) {
                        <a [href]="m" target="_blank" rel="noopener" [attr.aria-label]="t('things.mapFor', { name: it.name }) + ' ' + t('things.newTab')" data-thing-map>{{ t('things.map') }}</a>
                      }
                      @if (it.url; as u) {
                        <a [href]="u" target="_blank" rel="noopener" [attr.aria-label]="t('things.siteFor', { name: it.name }) + ' ' + t('things.newTab')" data-thing-site>{{ t('things.site') }}</a>
                      }
                    </span>
                  }
                </li>
              }
            </ul>
            @if (hidden() > 0) {
              <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm th__more" (click)="limit.set(limit() + page())" data-things-more>
                {{ t('things.more', { n: hidden() }) }}
              </button>
            } @else if (limit() > page() && filtered().length > page()) {
              <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm th__more" (click)="limit.set(page())" data-things-less>{{ t('things.less') }}</button>
            }
            <p class="th__c ui-sub" data-things-credit>
              {{ t('things.credit.from') }}
              @if (wv(); as w) {
                <a [href]="w.url" target="_blank" rel="noopener" data-credit-wv>Wikivoyage<span class="ui-visually-hidden"> ({{ w.title }})</span></a>
                (<a [href]="ccbysa" target="_blank" rel="noopener license">{{ w.licence }}</a>)@if (hasOsm()) { · }
              }
              @if (hasOsm()) {
                <a [href]="osmUrl" target="_blank" rel="noopener" data-credit-osm>OpenStreetMap contributors</a>
                (<a [href]="odbl" target="_blank" rel="noopener license">ODbL</a>)
              }
              @if (dateLabel(); as dl) { <br>{{ t('things.credit.date', { date: dl }) }} }
            </p>
          </div>
        }
      </section>
    } @else if (state() === 'loading' && showEmpty()) {
      <p class="ui-sub th__n" role="status" data-things-status>{{ t('things.loading') }}</p>
    } @else if (state() === 'error' && showEmpty()) {
      <div class="th__n" data-things-error>
        <p class="ui-sub" role="status">{{ t('things.error') }}</p>
        <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" (click)="retry()">{{ t('common.retry') }}</button>
      </div>
    } @else if (state() === 'none' && showEmpty()) {
      <p class="ui-sub th__n" data-things-empty>{{ t('things.none', { place: place() || code() }) }}</p>
    }
  `,
  styles: [`
    :host { display: block; }
    :host:empty { display: none; }
    .th { display: grid; gap: 10px; }
    .th__h { margin: 0; }
    .th__h--btn { font-size: 15px; font-weight: 650; }
    .th__tog { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; min-height: 44px; text-align: left; color: var(--blue); font-weight: 600; }
    .th__chev { font-size: 18px; color: var(--ink-3); transition: transform var(--dur-fast) var(--ease-out); }
    .th__tog[aria-expanded='true'] .th__chev { transform: rotate(90deg); }
    .th__b { display: grid; gap: 10px; }
    .th__l { list-style: none; margin: 0; padding: 0; display: grid; }
    .it { display: grid; gap: 2px; padding: 10px 0; border-top: 1px solid var(--hair); }
    .it:first-child { border-top: 0; }
    .it__b { display: grid; gap: 2px; text-align: left; width: 100%; min-height: 44px; align-content: center; }
    .it__n { font-size: 15px; font-weight: 650; overflow-wrap: anywhere; }
    .it__n--plain { min-height: 24px; }
    .it__t { font-size: 13.5px; color: var(--ink-2); display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
    .it__t.is-open { display: block; overflow: visible; }
    .it__en { color: var(--ink-3); font-size: 12px; font-weight: 500; }
    .it__a { display: flex; flex-wrap: wrap; gap: 4px 16px; }
    .it__a a { display: inline-flex; align-items: center; min-height: 44px; font-size: 13.5px; color: var(--blue); }
    .th__more { justify-self: start; min-height: 44px; }
    .th__c { margin: 0; font-size: 11.5px; line-height: 1.5; }
    .th__c a { color: var(--blue); white-space: normal; font-size: inherit; }
    .th__n { margin: 0; font-size: 13px; }
  `],
})
export class ThingsCardComponent {
  protected readonly t = t;
  private readonly svc = inject(ThingsService);

  readonly code = input.required<string>();
  /** The place name for the heading ("Things to do in Lisbon"); omitted, the heading is "Things to do". */
  readonly place = input<string>('');
  readonly variant = input<'card' | 'sheet'>('card');
  /** Wears the card surface (`ui-card`); the destination page supplies its own. */
  readonly card = input(false, { transform: booleanAttribute });
  /** Say why when there is no list (otherwise nothing renders). */
  readonly showEmpty = input(false, { transform: booleanAttribute });

  protected readonly hid = `th-h-${nextId}`;
  protected readonly bid = `th-b-${nextId++}`;
  protected readonly open = signal(false);
  protected readonly kind = signal<'all' | ThingKind>('all');
  protected readonly limit = signal(PAGE);
  private readonly opened = signal<ReadonlySet<string>>(new Set());

  protected readonly state = computed(() => this.svc.entry(this.code()));
  protected readonly doc = computed(() => this.svc.doc(this.code()));
  protected readonly page = computed(() => (this.variant() === 'sheet' ? SHEET_PAGE : PAGE));
  protected readonly ccbysa = CC_BY_SA_URL;
  protected readonly odbl = ODBL_URL;
  protected readonly osmUrl = OSM_COPYRIGHT_URL;

  private readonly all = computed(() => {
    const d = this.doc();
    return (d?.items ?? []).map((it: ThingItem, i) => {
      const s = shownItem(it);
      return {
        key: `${i}`, kind: it.kind, name: s.name, text: s.text, inEnglish: s.inEnglish,
        map: it.lat !== undefined && it.lon !== undefined ? mapUrl(it.lat, it.lon) : null,
        url: it.url ?? null,
      };
    });
  });
  protected readonly kindOptions = computed<SegOption[]>(() => {
    const items = this.all();
    const see = items.filter(i => i.kind === 'see').length;
    const doo = items.length - see;
    if (!see || !doo) return [];
    return [
      { value: 'all', label: t('things.kind.all') },
      { value: 'see', label: t('things.kind.see') },
      { value: 'do', label: t('things.kind.do') },
    ];
  });
  protected readonly filtered = computed(() => {
    const k = this.kind();
    return k === 'all' ? this.all() : this.all().filter(i => i.kind === k);
  });
  protected readonly shown = computed(() => this.filtered().slice(0, Math.max(this.limit(), this.page())));
  protected readonly hidden = computed(() => Math.max(0, this.filtered().length - this.shown().length));
  protected readonly wv = computed(() => { const d = this.doc(); return d ? mainWikivoyage(d) : null; });
  protected readonly hasOsm = computed(() => !!this.doc()?.sources.some(s => s.name === 'OpenStreetMap'));
  protected readonly dateLabel = computed(() => {
    const d = this.doc()?.asOf;
    return d && isDateKey(d) ? formatKey(d, { month: 'short', day: 'numeric', year: 'numeric' }) : null;
  });

  constructor() {
    effect(() => {
      const code = this.code();
      untracked(() => { this.kind.set('all'); this.limit.set(this.page()); this.opened.set(new Set()); void this.svc.ensureLoaded(code); });
    });
  }

  protected setKind(v: string | undefined): void {
    this.kind.set(v === 'see' || v === 'do' ? v : 'all');
    this.limit.set(this.page());
  }

  protected isOpen(key: string): boolean {
    return this.opened().has(key);
  }

  protected toggle(key: string): void {
    this.opened.update(s => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  }

  protected retry(): void {
    void this.svc.ensureLoaded(this.code(), true);
  }
}
