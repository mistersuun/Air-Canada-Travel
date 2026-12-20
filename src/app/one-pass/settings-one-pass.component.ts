import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { PrefsService } from '../state/prefs.service';
import { op } from './one-pass-text';

/**
 * Settings: the default limits of a one-pass trip (8 flights, 30 days until changed). They are the traveller's own
 * numbers from their employee travel rules; the app holds no policy text. A trip can override them.
 */
@Component({
  selector: 'app-settings-one-pass',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="grp" data-onepass-settings>
      <h3 class="nm">{{ op('onepass.settings.title') }}</h3>
      <div class="two">
        <label class="fld"><span class="ui-label">{{ op('onepass.settings.flights') }}</span>
          <input type="number" inputmode="numeric" min="1" max="30" data-setting="onePassFlights" [value]="p().onePassFlights"
                 (change)="prefs.update({ onePassFlights: +$any($event.target).value })"></label>
        <label class="fld"><span class="ui-label">{{ op('onepass.settings.days') }}</span>
          <input type="number" inputmode="numeric" min="1" max="120" data-setting="onePassDays" [value]="p().onePassDays"
                 (change)="prefs.update({ onePassDays: +$any($event.target).value })"></label>
      </div>
      <span class="hint">{{ op('onepass.limitsNote') }}</span>
    </section>
  `,
  styles: [`
    .grp { display: grid; gap: 12px; padding: 14px 16px; border-radius: 18px; background: var(--fill); }
    .nm { margin: 0; font-size: 15px; font-weight: 600; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .fld { display: grid; gap: 4px; min-width: 0; }
    .fld input { width: 100%; min-height: 44px; }
    .hint { font-size: 13px; color: var(--ink-2); }
  `],
})
export class SettingsOnePassComponent {
  protected readonly op = op;
  protected readonly prefs = inject(PrefsService);
  protected readonly p = this.prefs.prefs;
}
