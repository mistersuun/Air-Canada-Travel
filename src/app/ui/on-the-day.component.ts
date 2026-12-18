import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TRANSAT_SITE } from '../planner/transat';
import { tt } from '../planner/transat-text';
import { locale } from '../i18n/locale';
import { t } from '../i18n/t';
import { onDayLinks, type DayLink } from './on-the-day';

/** "On the day": plain outbound links to official status pages. Nothing is fetched. */
@Component({
  selector: 'app-on-the-day',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="otd" [attr.aria-label]="t('flight.onDay.title')">
      <h2 class="ui-label">{{ t('flight.onDay.title') }}</h2>
      <ul>
        @for (l of links(); track l.id) {
          <li><a class="ui-link" [href]="l.href" target="_blank" rel="noopener" [attr.data-link]="l.id">{{ l.label ?? t(l.labelKey!) }}</a></li>
        }
      </ul>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .otd { margin-top: 18px; padding: 0 4px; }
    .otd h2 { margin: 0 0 4px; }
    ul { list-style: none; margin: 0; padding: 0; }
    a { display: inline-flex; align-items: center; min-height: 44px; font-size: 14px; }
  `],
})
export class OnTheDayComponent {
  protected readonly t = t;
  /** Airports on the trip (hub and destination codes). */
  readonly codes = input.required<readonly string[]>();
  /** An Air Transat flight: its status is checked on airtransat.com, never on Air Canada's page. */
  readonly transat = input(false);
  protected readonly links = computed<{ id: string; href: string; labelKey?: DayLink['labelKey']; label?: string }[]>(() => {
    const links = onDayLinks(this.codes(), locale());
    return this.transat()
      ? [{ id: 'ts', href: TRANSAT_SITE, label: tt('planner.transat.status') }, ...links.filter(l => l.id !== 'ac')]
      : links;
  });
}
