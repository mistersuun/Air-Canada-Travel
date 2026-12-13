import {
  ChangeDetectionStrategy, Component, DestroyRef, Directive, ElementRef, afterNextRender, afterRenderEffect, booleanAttribute, computed, effect,
  inject, input, output, signal, untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { t } from '../i18n/t';
import { SegComponent, SegOption } from '../ui/seg.component';
import { formatKey, isDateKey } from '../utils/time';
import {
  CC_BY_SA_URL, ODBL_URL, OSM_COPYRIGHT_URL, ThingItem, ThingKind, ThingsDoc, ThingsService, WikivoyageCredit, hasThingsFile, mapUrl, placeInLanguage,
  shownItem, wikivoyageCredits,
} from './things';

let nextId = 0;
const PAGE = 8;
const SHEET_PAGE = 5;

/**
 * Tells whether a two-line clamped description is really cut off (scrollHeight against clientHeight, measured after
 * render and again when the box resizes or the text changes). The "Read more" button only exists then.
 */
@Directive({ selector: '[appThClamp]', standalone: true })
export class ThClampDirective {
  readonly text = input.required<string>({ alias: 'appThClamp' });
  /** While open the clamp is off, so nothing is measured. */
  readonly open = input(false, { alias: 'appThClampOpen' });
  readonly clampedChange = output<boolean>();
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private last: boolean | null = null;

  constructor() {
    const measure = () => {
      if (this.open()) return;
      const clamped = this.el.scrollHeight > this.el.clientHeight + 1;
      if (clamped !== this.last) {
        this.last = clamped;
        this.clampedChange.emit(clamped);
      }
    };
    afterRenderEffect(() => { this.text(); this.open(); measure(); });
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(() => measure());
      ro.observe(this.el);
      destroy.onDestroy(() => ro.disconnect());
    });
  }
}

/**
 * "Things to do" for a destination: Wikivoyage listings (and OpenStreetMap places where Wikivoyage has
 * few), as See / Do chips and a list, eight at a time, with the sources credited under it (each Wikivoyage article
 * used, with a link to its history for the authors, and the licence). Facts only.
 * `variant="card"` (the destination page, the Reach page) is always open; `variant="sheet"` (search
 * results) is a "Things to do in {place}" button that loads the file only once it is opened. `showEmpty`
 * explains a missing file; elsewhere nothing renders without one.
 */
@Component({
  selector: 'app-things-card',
  standalone: true,
  imports: [SegComponent, NgTemplateOutlet, ThClampDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.ui-card]': "card()" },
  template: `
    @if (variant() === 'sheet') {
      @if (offered()) {
        <section class="th" data-things [attr.aria-labelledby]="hid">
          <h2 class="th__h th__h--btn" [id]="hid">
            <button type="button" class="th__tog" [attr.aria-expanded]="open()" [attr.aria-controls]="open() ? bid : null" (click)="open.set(!open())" data-things-toggle>
              {{ t('things.titleIn', { place: shownPlace() }) }}<span class="th__chev" aria-hidden="true">›</span>
            </button>
          </h2>
          @if (open()) {
            <div class="th__b" [id]="bid">
              @if (doc(); as d) {
                <ng-container [ngTemplateOutlet]="body" [ngTemplateOutletContext]="{ $implicit: d }" />
              } @else {
                <ng-container [ngTemplateOutlet]="status" />
              }
            </div>
          }
        </section>
      }
    } @else if (doc(); as d) {
      <section class="th" data-things [attr.aria-labelledby]="hid">
        <h2 class="ui-h3 th__h" [id]="hid">{{ shownPlace() ? t('things.titleIn', { place: shownPlace() }) : t('things.title') }}</h2>
        <div class="th__b" [id]="bid">
          <ng-container [ngTemplateOutlet]="body" [ngTemplateOutletContext]="{ $implicit: d }" />
        </div>
      </section>
    } @else if (showEmpty()) {
      <ng-container [ngTemplateOutlet]="status" />
    }

    <ng-template #status>
      @if (state() === 'loading' || state() === undefined) {
        <p class="ui-sub th__n" role="status" data-things-status>{{ t('things.loading') }}</p>
      } @else if (state() === 'error') {
        <div class="th__n" data-things-error>
          <p class="ui-sub" role="status">{{ t('things.error') }}</p>
          <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm" (click)="retry()">{{ t('common.retry') }}</button>
        </div>
      } @else if (state() === 'none') {
        <p class="ui-sub th__n" data-things-empty>{{ t('things.none', { place: shownPlace() || code() }) }}</p>
      }
    </ng-template>

    <ng-template #body let-d>
      @if (kindOptions().length > 1) {
        <app-seg class="th__seg" stretch [options]="kindOptions()" [value]="kind()" (valueChange)="setKind($event)"
                 [ariaLabel]="t('things.kinds.aria')" data-things-kinds />
      }
      <ul class="th__l" [attr.aria-label]="t('things.list.aria', { place: shownPlace() || d.code })">
        @for (it of shown(); track it.key) {
          <li class="it" data-thing>
            <span class="it__n">{{ it.name }}@if (it.inEnglish) { <span class="it__en"> {{ t('things.inEnglish') }}</span> }</span>
            @if (it.text) {
              <span class="it__t" [id]="textId(it.key)" [class.is-open]="isOpen(it.key)" [appThClamp]="it.text" [appThClampOpen]="isOpen(it.key)"
                    (clampedChange)="setClamped(it.key, $event)">{{ it.text }}</span>
              @if (isClamped(it.key) || isOpen(it.key)) {
                <button type="button" class="it__x" [attr.aria-expanded]="isOpen(it.key)" [attr.aria-controls]="textId(it.key)" (click)="toggle(it.key)" data-thing-expand>
                  {{ isOpen(it.key) ? t('things.collapse') : t('things.expand') }}<span class="ui-visually-hidden"> {{ it.name }}</span>
                </button>
              }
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
        @if (credits().length) {
          <span data-things-edited>{{ t('things.credit.edited') }}</span><br>
        }
        {{ t('things.credit.from') }}
        @if (credits().length) {
          {{ t('things.credit.wv') }}
          @for (c of credits(); track c.url; let last = $last) {
            <span class="th__src" data-credit-src><a [href]="c.url" target="_blank" rel="noopener" data-credit-wv>{{ c.title }}</a>
              ({{ c.tag }}, <a [href]="c.history" target="_blank" rel="noopener" [attr.aria-label]="t('things.credit.historyFor', { title: c.title }) + ' ' + t('things.newTab')" data-credit-history>{{ t('things.credit.history') }}</a>)</span>@if (!last) {; }
          }
          (<a [href]="ccbysa" target="_blank" rel="noopener license" data-credit-licence>{{ credits()[0].licence }}</a>)@if (hasOsm()) { · }
        }
        @if (hasOsm()) {
          <a [href]="osmUrl" target="_blank" rel="noopener" data-credit-osm>OpenStreetMap contributors</a>
          (<a [href]="odbl" target="_blank" rel="noopener license">ODbL</a>)
        }
        @if (dateLabel(); as dl) { <br>{{ t('things.credit.date', { date: dl }) }} }
      </p>
    </ng-template>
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
    .it__n { font-size: 15px; font-weight: 650; overflow-wrap: anywhere; }
    .it__x { justify-self: start; min-height: 44px; display: inline-flex; align-items: center; font-size: 13.5px; color: var(--blue); }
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
  protected readonly bid = `th-b-${nextId}`;
  private readonly uid = nextId++;
  protected readonly open = signal(false);
  protected readonly kind = signal<'all' | ThingKind>('all');
  protected readonly limit = signal(PAGE);
  private readonly opened = signal<ReadonlySet<string>>(new Set());
  private readonly clamped = signal<ReadonlySet<string>>(new Set());

  protected readonly state = computed(() => this.svc.entry(this.code()));
  protected readonly doc = computed(() => this.svc.doc(this.code()));
  /** The sheet offers its button only for a place that can have a file; the file is fetched when it is opened. */
  protected readonly offered = computed(() => hasThingsFile(this.code()));
  protected readonly shownPlace = computed(() => placeInLanguage(this.doc(), this.place()));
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
  /** The Wikivoyage articles behind what is shown: one credit each, with the link to its history (its authors). */
  protected readonly credits = computed<(WikivoyageCredit & { tag: string })[]>(() => {
    const d: ThingsDoc | null = this.doc();
    if (!d || !d.items.some(i => i.src === 'wikivoyage')) return [];
    return wikivoyageCredits(d, this.shown().some(i => i.inEnglish)).map(c => ({ ...c, tag: c.lang === 'fr' ? 'FR' : 'EN' }));
  });
  protected readonly hasOsm = computed(() => !!this.doc()?.sources.some(s => s.name === 'OpenStreetMap'));
  protected readonly dateLabel = computed(() => {
    const d = this.doc()?.asOf;
    return d && isDateKey(d) ? formatKey(d, { month: 'short', day: 'numeric', year: 'numeric' }) : null;
  });

  constructor() {
    effect(() => {
      const code = this.code();
      untracked(() => { this.kind.set('all'); this.limit.set(this.page()); this.opened.set(new Set()); this.clamped.set(new Set()); });
    });
    // The card always loads; the sheet variant only once it is opened (nothing is fetched for a closed button).
    effect(() => {
      const code = this.code();
      if (this.variant() === 'card' || this.open()) untracked(() => { void this.svc.ensureLoaded(code); });
    });
  }

  protected setKind(v: string | undefined): void {
    this.kind.set(v === 'see' || v === 'do' ? v : 'all');
    this.limit.set(this.page());
  }

  protected isOpen(key: string): boolean {
    return this.opened().has(key);
  }

  protected isClamped(key: string): boolean {
    return this.clamped().has(key);
  }

  protected setClamped(key: string, on: boolean): void {
    this.clamped.update(s => { const n = new Set(s); if (on) n.add(key); else n.delete(key); return n; });
  }

  protected textId(key: string): string {
    return `th-t-${this.uid}-${key}`;
  }

  protected toggle(key: string): void {
    this.opened.update(s => { const n = new Set(s); if (!n.delete(key)) n.add(key); return n; });
  }

  protected retry(): void {
    void this.svc.ensureLoaded(this.code(), true);
  }
}
