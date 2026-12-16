import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppStateService } from '../../state/app-state.service';
import { t } from '../../i18n/t';
import { IconComponent } from './icons.component';

/**
 * A house button for the header of detail pages, where the tab bar is hidden
 * and Back is the only other way out: one tap to Explore.
 */
@Component({
  selector: 'app-home-button',
  imports: [IconComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="ui-circ" [class.ui-circ--glass]="glass()" routerLink="/" [queryParams]="state.globalParams()"
       [attr.aria-label]="t('shell.nav.explore')" data-home>
      <app-icon name="home" [size]="18" />
    </a>
  `,
})
export class HomeButtonComponent {
  protected readonly state = inject(AppStateService);
  protected readonly t = t;
  /** Glass style off photos (default); false on a photo hero. */
  readonly glass = input(true);
}
