import { Directive, computed, inject, input } from '@angular/core';
import { Location } from '@angular/common';
import { Params, Router } from '@angular/router';
import { AppStateService } from '../state/app-state.service';

/**
 * Drop-in for `routerLink` on a link that may lead back to the page we came
 * from (plan ⇄ calendar, reach ⇄ gateway). When the target is the previous
 * history entry, a plain click steps Back to it and updates it in place
 * (AppStateService.goUp), so such a cycle never grows the history; otherwise
 * it is an ordinary push. Keeps a real href for new-tab and middle clicks.
 */
@Directive({
  selector: 'a[appUp]',
  host: {
    '[attr.href]': 'href()',
    '(click)': 'onClick($event)',
  },
})
export class UpLinkDirective {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly state = inject(AppStateService);

  readonly appUp = input.required<readonly unknown[]>();
  readonly queryParams = input<Params | null | undefined>(undefined);

  protected readonly href = computed(() => {
    const tree = this.router.createUrlTree(this.appUp() as unknown[], { queryParams: this.queryParams() ?? undefined });
    return this.location.prepareExternalUrl(this.router.serializeUrl(tree));
  });

  protected onClick(e: MouseEvent): boolean {
    if (e.button !== 0 || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return true;
    e.preventDefault();
    void this.state.goUp(this.appUp(), { queryParams: this.queryParams() ?? undefined });
    return false;
  }
}
