import { tt } from '../../planner/transat-text';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { BENEFIT_AIRLINES, PrefsService } from '../../state/prefs.service';

/**
 * Settings: the optional Air Transat switch and "My travel benefits: airlines I can use". A lazy chunk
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
    <fieldset class="field benefits">
      <legend class="nm">{{ tt('settings.benefits') }}</legend>
      @for (a of benefitList; track a) {
        <label class="row" [for]="'settings-benefit-' + a">
          <span class="row__tx"><span class="nm">{{ benefitLabel(a) }}</span></span>
          <input [id]="'settings-benefit-' + a" type="checkbox" class="switch" [attr.data-benefit]="a"
                 [checked]="p().benefitAirlines.includes(a)" (change)="setBenefit(a, $event)">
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

  protected setBenefit(code: string, e: Event): void {
    const on = (e.target as HTMLInputElement).checked;
    const cur = this.p().benefitAirlines;
    const next = BENEFIT_AIRLINES.filter(c => (c === code ? on : cur.includes(c)));
    // Nothing chosen falls back to Air Canada (sanitizePrefs does the same), so the boxes never show an empty set.
    this.prefs.update({ benefitAirlines: next.length ? next : ['AC'] });
  }
}
