import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject, input } from '@angular/core';
import { TransatService } from '../planner/transat.service';
import { transatBetween } from '../planner/transat';
import { tt } from '../planner/transat-text';
import { AppStateService } from '../state/app-state.service';

/**
 * "Air Transat also flies this route": a small text chip on Air Canada views, shown only while Air Transat is on and
 * a current row flies exactly `from` → `to`. It moves to the Air Transat card on the same page. Air Canada results
 * are never changed: the two airlines are separate (one discount per person).
 */
@Component({
  selector: 'app-transat-also',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown()) {
      <button type="button" class="ui-tag ui-tag--neutral also" data-transat-also (click)="go()"
              [attr.aria-label]="tt('planner.transat.alsoAria', { route: from() + ' → ' + to() })">{{ tt('planner.transat.also') }} ›</button>
    }
  `,
  styles: `
    :host { display: block; margin: 8px 0; }
    .also { min-height: 44px; padding: 0 14px; cursor: pointer; font: inherit; font-size: 14px; }
  `,
})
export class TransatAlsoComponent {
  protected readonly tt = tt;
  private readonly svc = inject(TransatService);
  private readonly state = inject(AppStateService);
  private readonly doc = inject(DOCUMENT);
  readonly from = input.required<string>();
  readonly to = input.required<string>();

  protected readonly shown = computed(() => {
    if (!this.svc.enabled()) return false;
    const today = this.state.todayKey();
    return transatBetween(this.from(), this.to(), this.svc.rows()).some(r => r.validTo >= today);
  });

  protected go(): void {
    const el = this.doc.querySelector<HTMLElement>('[data-transat-card]');
    el?.scrollIntoView({ block: 'start' });
    el?.focus({ preventScroll: true });
  }
}
