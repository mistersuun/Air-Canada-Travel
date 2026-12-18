import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TransatService } from '../planner/transat.service';
import { tt } from '../planner/transat-text';

/**
 * A page that still reads Air Canada's schedules only (the round-trip planner, the flight page, the destination page,
 * the trip editor's flight list) says so while the traveller's discount is Air Transat, instead of showing Air Canada
 * flights as if they applied. Nothing renders with an Air Canada discount.
 */
@Component({
  selector: 'app-ac-only-note',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (svc.enabled()) {
      <p class="ao" role="note" data-ac-only>{{ tt('planner.transat.acOnly') }}</p>
    }
  `,
  styles: `
    :host { display: block; }
    .ao { margin: 10px 0; padding: 10px 14px; border-radius: 14px; background: color-mix(in srgb, var(--amber, #b26a00) 14%, transparent);
      border: 1px solid color-mix(in srgb, var(--amber, #b26a00) 45%, transparent); color: var(--ink); font-size: 13.5px; line-height: 1.4; }
  `,
})
export class AcOnlyNoteComponent {
  protected readonly tt = tt;
  protected readonly svc = inject(TransatService);
}
