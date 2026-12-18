import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { t } from '../i18n/t';
import { renderBarcodeSvg } from '../passes/barcode-render';

/** Past this many characters a QR code gets too dense to scan from another phone. */
export const QR_MAX_CHARS = 1200;

/** Gives the drawn QR a responsive box: width fills the holder, aspect ratio stays square. */
export function fitQr(svg: string): string {
  return svg.replace(/<svg\b/, '<svg preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false"'); // i18n-ignore
}

/**
 * "Show QR code" for a link a person can open on another phone. The code is
 * drawn here with bwip-js (loaded only when opened, works offline); nothing
 * is sent anywhere. Black on white at a large size for the quiet zone and
 * contrast a scanner needs, the link text under it and a note saying who can
 * see what the link shows.
 */
@Component({
  selector: 'app-qr-link',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button type="button" class="ui-btn ui-btn--sm ui-btn--ghost qr__btn" data-qr-toggle
            [attr.aria-expanded]="open()" (click)="open.set(!open())">
      {{ open() ? t('share.qr.hide') : t('share.qr.show') }}
    </button>
    @if (open()) {
      <div class="qr" data-qr>
        @if (tooLarge()) {
          <p class="ui-sub" role="status" data-qr-large>{{ t('share.qr.tooLarge') }}</p>
        } @else {
          @if (svg(); as s) {
            <div class="qr__code" role="img" [attr.aria-label]="t('share.qr.aria')" [innerHTML]="s" data-qr-code></div>
          } @else if (failed()) {
            <p class="ui-sub" role="status" data-qr-large>{{ t('share.qr.tooLarge') }}</p>
          } @else {
            <div class="qr__code qr__code--wait" aria-hidden="true"></div>
          }
          <p class="qr__link" data-qr-link><span class="qr__lbl">{{ t('share.qr.link') }}</span>{{ url() }}</p>
          <p class="ui-sub qr__note" data-qr-note>{{ note() }}</p>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .qr__btn { min-height: 44px; background: var(--surface); width: 100%; }
    .qr { display: grid; gap: 10px; justify-items: center; margin-top: 10px; padding: 14px; border-radius: 14px; background: var(--surface); }
    .qr__code { width: min(100%, 320px); aspect-ratio: 1 / 1; background: #fff; border-radius: 10px; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .12); }
    .qr__code ::ng-deep svg { display: block; width: 100%; height: 100%; }
    .qr__code--wait { opacity: .5; }
    .qr__link {
      margin: 0; width: 100%; font: 500 12.5px/1.4 var(--sans); color: var(--ink-2); overflow-wrap: anywhere;
      display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
    }
    .qr__lbl { display: block; font-weight: 650; color: var(--ink); }
    .qr__note { margin: 0; width: 100%; font-size: 13px; }
  `],
})
export class QrLinkComponent {
  protected readonly t = t;
  private readonly sanitizer = inject(DomSanitizer);

  readonly url = input.required<string>();
  /** What anyone who scans it can do with the link. */
  readonly note = input.required<string>();

  protected readonly open = signal(false);
  protected readonly svg = signal<SafeHtml | null>(null);
  protected readonly failed = signal(false);
  protected readonly tooLarge = computed(() => this.url().length > QR_MAX_CHARS);
  private seq = 0;

  constructor() {
    effect(() => {
      const url = this.url();
      const open = this.open();
      const seq = ++this.seq;
      untracked(() => {
        // Never leave the previous link's code above the new link text, or above a failure.
        this.svg.set(null);
        this.failed.set(false);
        if (!open || !url || url.length > QR_MAX_CHARS) return;
        renderBarcodeSvg(url, 'QRCode')
          .then(s => { if (seq === this.seq) this.svg.set(this.sanitizer.bypassSecurityTrustHtml(fitQr(s))); })
          .catch(() => { if (seq === this.seq) { this.svg.set(null); this.failed.set(true); } });
      });
    });
  }
}
