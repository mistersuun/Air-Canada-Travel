import { tt } from '../../planner/transat-text';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { BENEFIT_AIRLINES, PrefsService } from '../../state/prefs.service';

/**
 * Settings: the optional Air Transat switch and "My discount" (one airline). A lazy chunk
 * (the sheet defers it), so the main bundle does not carry it.
 */
@Component({
  selector: 'app-settings-transat',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
      <section class="grp" data-transat-settings>
    <p class="ui-label">{{ tt('planner.transat.name') }}</p>
    <label class="row" for="settings-transat">
      <span class="row__tx"><span class="nm">{{ tt('settings.transat') }}</span><span class="hint">{{ tt('settings.transatHint') }}</span></span>
      <input id="settings-transat" type="checkbox" role="switch" class="switch" data-setting="transat"
             [checked]="prefs.transatOn()" (change)="setTransat($event)">
    </label>
    @if (p().showTransat !== null) {
      <button type="button" class="ui-link follow" (click)="followDiscount()" data-transat-follow>{{ tt('settings.transatFollow') }}</button>
    }
    <fieldset class="field benefits">
      <legend class="nm">{{ tt('settings.benefits') }}</legend>
      @for (a of benefitList; track a) {
        <label class="row" [for]="'settings-benefit-' + a">
          <span class="row__tx"><span class="nm">{{ benefitLabel(a) }}</span></span>
          <input [id]="'settings-benefit-' + a" type="radio" name="settings-discount" class="radio" [attr.data-benefit]="a"
                 [value]="a" [checked]="p().benefitAirlines[0] === a" (change)="setBenefit(a)">
        </label>
      }
      <span class="hint">{{ tt('settings.benefitsHint') }}</span>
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
    .switch {
      appearance: none; flex: none; width: 50px; height: 30px; margin: 0; border-radius: 999px;
      background: color-mix(in srgb, var(--ink-2) 70%, var(--ink-3)); position: relative; cursor: pointer;
      transition: background var(--dur-fast) var(--ease-out);
    }
    .switch::after {
      content: ''; position: absolute; top: 3px; left: 3px; width: 24px; height: 24px; border-radius: 50%;
      background: var(--surface); box-shadow: 0 1px 3px rgba(0, 0, 0, .2);
      transition: transform var(--dur-fast) var(--ease-out);
    }
    .radio { flex: none; width: 24px; height: 24px; margin: 0 13px; accent-color: var(--teal); cursor: pointer; }
    .follow { justify-self: start; min-height: 44px; }
    .switch:checked { background: var(--teal); }
    .switch:checked::after { transform: translateX(20px); }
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

  protected setTransat(e: Event): void {
    this.prefs.update({ showTransat: (e.target as HTMLInputElement).checked });
  }

  protected followDiscount(): void {
    this.prefs.update({ showTransat: null });
  }

  /** One discount airline at a time (Air Canada and Air Transat flights are never combined). */
  protected setBenefit(code: string): void {
    this.prefs.update({ benefitAirlines: [code] });
  }
}
