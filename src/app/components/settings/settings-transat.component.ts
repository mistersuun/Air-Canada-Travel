import { tt } from '../../planner/transat-text';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { BENEFIT_AIRLINES, PrefsService } from '../../state/prefs.service';

/**
 * Settings: "My discount", one airline (Air Canada or Air Transat). A lazy chunk
 * (the sheet defers it), so the main bundle does not carry it.
 */
@Component({
  selector: 'app-settings-transat',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
      <section class="grp" data-transat-settings>
    <fieldset class="field benefits">
      <legend class="ui-label">{{ tt('settings.benefits') }}</legend>
      @for (a of benefitList; track a) {
        <label class="row" [for]="'settings-benefit-' + a">
          <span class="row__tx"><span class="nm">{{ benefitLabel(a) }}</span></span>
          <input [id]="'settings-benefit-' + a" type="radio" name="settings-discount" class="radio" [attr.data-benefit]="a"
                 [value]="a" [checked]="p().benefitAirlines[0] === a" (change)="setBenefit(a)">
        </label>
      }
      <span class="hint">{{ tt('settings.benefitsHint') }}</span>
      <span class="hint" data-transat-notice>{{ tt('settings.transatHint') }}</span>
    </fieldset>
  </section>
  `,
  styles: [`
    .grp { display: grid; gap: 14px; padding: 14px 16px; border-radius: 18px; background: var(--fill); }
    .field { display: grid; gap: 8px; border: 0; margin: 0; padding: 0; min-width: 0; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; cursor: pointer; width: 100%; text-align: left; }
    .row__tx { display: grid; gap: 2px; }
    .nm { font-size: 15px; font-weight: 600; }
    .hint { font-size: 13px; color: var(--ink-2); }
    .radio { flex: none; width: 24px; height: 24px; margin: 0 13px; accent-color: var(--teal); cursor: pointer; }
  `],
})
export class SettingsTransatComponent {
  protected readonly tt = tt;
  protected readonly prefs = inject(PrefsService);
  protected readonly p = this.prefs.prefs;
  protected readonly benefitList = BENEFIT_AIRLINES;

  protected benefitLabel(code: string): string {
    return code === 'TS' ? tt('settings.benefit.TS') : tt('settings.benefit.AC');
  }

  /** One discount airline at a time (Air Canada and Air Transat flights are never combined). */
  protected setBenefit(code: string): void {
    this.prefs.update({ benefitAirlines: [code] });
  }
}
