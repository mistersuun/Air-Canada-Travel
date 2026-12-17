import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { intlLocale } from '../i18n/locale';
import { t } from '../i18n/t';
import { AppStateService } from '../state/app-state.service';
import { ThingsService } from '../things/things';
import { airportTz } from '../utils/airports';
import { formatKey, todayKey } from '../utils/time';
import {
  CC0_URL, FestivalsService, ODBL_URL, PARIS_DATA_URL, WIKIDATA_URL, beyondDatedHorizon, categoryKey, datedInRange, duringRange, festivalLink, monthsOfRange,
  shownName, sortRecurring, wikivoyageEventsLink,
} from './festivals';

let nextId = 0;
const PAGE = 5;

/**
 * "Festivals & events" for a destination: annual festivals from Wikidata (the month where a source states it,
 * the ones in the same month as the dates first and marked in words), and for Paris dated events on the dates.
 * Renders nothing without a file (unavailable is not an error). Each source is credited under the list.
 * Reads the Wikivoyage link from the Things to do file only if it is already loaded (it fetches nothing else).
 */
@Component({
  selector: 'app-festivals-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (doc(); as d) {
      <section class="fe" data-festivals [attr.aria-labelledby]="hid">
        <p class="fe__t" [id]="hid"><b>{{ t('festivals.title') }}</b></p>

        @if (rows().length) {
          <p class="fe__h ui-sub">{{ t('festivals.recurring') }}</p>
          <ul class="fe__l" data-festival-list>
            @for (r of shownRows(); track r.id) {
              <li class="fe__i" data-festival [attr.data-during]="r.during ? '' : null">
                <span class="fe__m" [class.is-unknown]="!r.month" data-festival-month>{{ r.month || t('festivals.monthUnknown') }}</span>
                <span aria-hidden="true"> · </span>
                <a class="fe__a" [href]="r.url" target="_blank" rel="noopener" [attr.lang]="r.other ? r.lang : null">{{ r.name }}<span class="ui-visually-hidden"> {{ t('festivals.newTab') }}</span></a>
                @if (r.during) { <span class="fe__tag" data-festival-samemonth>{{ t('festivals.sameMonth') }}</span> }
                @if (r.category) { <span class="fe__x ui-sub">{{ r.category }}</span> }
              </li>
            }
          </ul>
          @if (rows().length > PAGE) {
            <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm fe__more" (click)="allRows.set(!allRows())" [attr.aria-expanded]="allRows()" data-festivals-more>
              {{ allRows() ? t('festivals.less') : t('festivals.more', { n: rows().length - PAGE }) }}
            </button>
          }
          <p class="fe__n ui-sub">{{ t('festivals.note') }}@if (recurringLangNote(); as ln) { {{ ln }} }</p>
        }

        @if (datedRows().length) {
          <p class="fe__h ui-sub">{{ rangeKnown() ? t('festivals.dated') : t('festivals.datedAll') }}</p>
          <ul class="fe__l" data-dated-list>
            @for (e of shownDated(); track e.id) {
              <li class="fe__i" data-dated-event>
                <span class="fe__m tn">{{ e.when }}</span>
                <span aria-hidden="true"> · </span>
                <a class="fe__a" [href]="e.url" target="_blank" rel="noopener" [attr.lang]="e.other ? e.lang : null">{{ e.name }}<span class="ui-visually-hidden"> {{ t('festivals.newTab') }}</span></a>
                @if (e.venue) { <span class="fe__x ui-sub">{{ e.venue }}</span> }
              </li>
            }
          </ul>
          @if (datedLangNote(); as ln) { <p class="fe__n ui-sub" data-dated-lang>{{ ln }}</p> }
          @if (pastHorizon(); as until) { <p class="fe__n ui-sub" data-dated-until>{{ t('festivals.listedUntil', { date: until }) }}</p> }
          @if (datedRows().length > PAGE) {
            <button type="button" class="ui-btn ui-btn--ghost ui-btn--sm fe__more" (click)="allDated.set(!allDated())" [attr.aria-expanded]="allDated()" data-dated-more>
              {{ allDated() ? t('festivals.less') : t('festivals.more', { n: datedRows().length - PAGE }) }}
            </button>
          }
        } @else if (d.dated.length && rangeKnown()) {
          @if (pastHorizon(); as until) {
            <p class="fe__n ui-sub" data-dated-until>{{ t('festivals.listedUntil', { date: until }) }}</p>
          } @else {
            <p class="fe__n ui-sub" data-dated-none>{{ t('festivals.noEvents') }}</p>
          }
        }

        @if (wikivoyage(); as wv) {
          <a class="fe__wv" [href]="wv" target="_blank" rel="noopener" data-festivals-wikivoyage>{{ t('festivals.wikivoyage') }}<span class="ui-visually-hidden"> {{ t('festivals.newTab') }}</span></a>
        }

        <p class="fe__c ui-sub" data-festivals-credit>
          @for (s of d.sources; track s.id) {
            @if (s.id === 'wikidata') {
              {{ t('festivals.credit.festivals') }} <a [href]="wikidata" target="_blank" rel="noopener">{{ wikidataName }}</a> (<a [href]="cc0" target="_blank" rel="noopener license">{{ cc0Name }}</a>).
            } @else {
              {{ t('festivals.credit.events') }} <a [href]="paris" target="_blank" rel="noopener">{{ parisName }}</a>, <a [href]="odbl" target="_blank" rel="noopener license">{{ t('festivals.credit.odbl') }}</a>. {{ t('festivals.credit.share') }}
            }
          }
          @if (dateLabel(); as dl) { {{ t('festivals.credit.date', { date: dl }) }} }
        </p>
      </section>
    }
  `,
  styles: [`
    :host { display: block; }
    :host:empty { display: none; }
    .fe { display: grid; gap: 8px; margin-top: 12px; }
    .fe__t { margin: 0; font-size: 13.5px; color: var(--ink-2); }
    .fe__t b { color: var(--ink); font-weight: 650; }
    .fe__h { margin: 4px 0 0; font-size: 12.5px; font-weight: 600; }
    .fe__l { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
    .fe__i { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; min-height: 44px; font-size: 14px; }
    .fe__m { font-weight: 650; color: var(--ink); text-transform: capitalize; }
    .fe__m.is-unknown { font-weight: 500; color: var(--ink-3); }
    .fe__a { color: var(--blue); overflow-wrap: anywhere; }
    .fe__x { font-size: 12px; }
    .fe__tag { font-size: 12px; font-weight: 650; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--blue); color: var(--blue); }
    .fe__more { justify-self: start; min-height: 44px; }
    .fe__n { margin: 0; font-size: 12.5px; }
    .fe__wv { display: inline-flex; align-items: center; min-height: 44px; font-size: 13.5px; color: var(--blue); }
    .fe__c { margin: 0; font-size: 11.5px; line-height: 1.5; }
    .fe__c a { color: var(--blue); }
  `],
})
export class FestivalsCardComponent {
  protected readonly t = t;
  protected readonly PAGE = PAGE;
  private readonly svc = inject(FestivalsService);
  private readonly things = inject(ThingsService);
  private readonly appState = inject(AppStateService);

  readonly code = input.required<string>();
  /** First and last day (date keys) of the trip or the day shown; empty when unknown. */
  readonly from = input<string>('');
  readonly to = input<string>('');

  protected readonly hid = `fe-h-${nextId++}`;
  protected readonly wikidata = WIKIDATA_URL;
  protected readonly cc0 = CC0_URL;
  protected readonly paris = PARIS_DATA_URL;
  protected readonly odbl = ODBL_URL;
  /** Source and licence names, the same in both languages. */
  protected readonly wikidataName = 'Wikidata';
  protected readonly cc0Name = 'CC0';
  protected readonly parisName = 'Que faire à Paris';   // i18n-ignore
  protected readonly allRows = signal(false);
  protected readonly allDated = signal(false);

  protected readonly doc = computed(() => this.svc.doc(this.code()));
  private readonly months = computed(() => monthsOfRange(this.from(), this.to()));
  protected readonly rangeKnown = computed(() => this.months().size > 0);
  protected readonly wikivoyage = computed(() => wikivoyageEventsLink(this.things.doc(this.code())));
  protected readonly dateLabel = computed(() => {
    const g = this.doc()?.generatedAt;
    return g ? formatKey(g, { month: 'short', day: 'numeric', year: 'numeric' }) : null;
  });

  protected readonly rows = computed(() => {
    const d = this.doc();
    if (!d) return [];
    const months = this.months();
    return sortRecurring(d.recurring, months).map(f => {
      const n = shownName(f.name);
      const ck = categoryKey(f.category);
      return {
        id: f.id, name: n.name, other: n.other, lang: n.name === f.name.fr ? 'fr' : 'en',
        month: f.month ? monthName(f.month) : null,
        during: duringRange(f, months),
        category: ck ? t(`festivals.cat.${ck}`) : null,
        url: festivalLink(f),
      };
    });
  });
  protected readonly shownRows = computed(() => (this.allRows() ? this.rows() : this.rows().slice(0, PAGE)));

  protected readonly datedRows = computed(() => {
    const d = this.doc();
    if (!d) return [];
    const today = todayKey(airportTz(this.code()), this.appState.nowMs());
    return datedInRange(d.dated, this.from(), this.to(), today).map(e => {
      const n = shownName(e.name);
      return {
        id: e.id, name: n.name, other: n.other, lang: n.name === e.name.fr ? 'fr' : 'en',
        when: whenLabel(e.start, e.end), venue: e.venue, url: e.url,
      };
    });
  });
  /** One section note instead of a flag on every row: the titles shown in the other language. */
  protected readonly recurringLangNote = computed(() => langNote(this.rows()));
  protected readonly datedLangNote = computed(() => langNote(this.datedRows()));
  /** The last day the dated list covers, when the dates end after it (so "nothing listed" would be wrong). */
  protected readonly pastHorizon = computed(() => {
    const d = this.doc();
    return d?.datedUntil && beyondDatedHorizon(d, this.to()) ? formatKey(d.datedUntil, { month: 'short', day: 'numeric', year: 'numeric' }) : null;
  });
  protected readonly shownDated = computed(() => (this.allDated() ? this.datedRows() : this.datedRows().slice(0, PAGE)));

  constructor() {
    effect(() => {
      const code = this.code();
      untracked(() => { this.allRows.set(false); this.allDated.set(false); void this.svc.ensureLoaded(code); });
    });
  }
}

function langNote(rows: readonly { other: boolean; lang: string }[]): string | null {
  const other = rows.filter(r => r.other);
  if (!other.length) return null;
  return t(other.every(r => r.lang === 'fr') ? 'festivals.titlesFrench' : 'festivals.titlesEnglish');
}

function monthName(m: number): string {
  return new Intl.DateTimeFormat(intlLocale(), { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2001, m - 1, 15));
}

function whenLabel(start: string, end: string | null): string {
  const f = (k: string) => formatKey(k, { month: 'short', day: 'numeric' });
  return end && end !== start ? `${f(start)} – ${f(end)}` : f(start);
}
