import { ChangeDetectionStrategy, Component } from '@angular/core';
import { tt } from '../planner/transat-text';
import { TRANSAT_LIVE_SITE } from '../planner/transat';

/** The Air Transat line of Settings → Data credits (a lazy chunk: its text is not in the main bundle). */
@Component({
  selector: 'app-transat-credit',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<b>{{ tt('planner.transat.name') }}</b>&ngsp;{{ tt('planner.transat.notAffiliated') }} {{ tt('planner.transat.credit') }}
    <span data-transat-live-credit>{{ tt('planner.transat.creditLive') }} <a class="ui-link" [href]="liveSite" target="_blank" rel="noopener noreferrer">{{ liveName }}</a>{{ tt('planner.transat.creditLiveEnd') }}</span>`,
})
export class TransatCreditComponent {
  protected readonly tt = tt;
  protected readonly liveSite = TRANSAT_LIVE_SITE;
  protected readonly liveName = 'AeroDataBox'; // i18n-ignore
}
