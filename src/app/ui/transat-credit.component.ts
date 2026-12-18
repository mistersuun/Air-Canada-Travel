import { ChangeDetectionStrategy, Component } from '@angular/core';
import { tt } from '../planner/transat-text';

/** The Air Transat line of Settings → Data credits (a lazy chunk: its text is not in the main bundle). */
@Component({
  selector: 'app-transat-credit',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<b>{{ tt('planner.transat.name') }}</b>&ngsp;{{ tt('planner.transat.notAffiliated') }} {{ tt('planner.transat.credit') }}`,
})
export class TransatCreditComponent {
  protected readonly tt = tt;
}
