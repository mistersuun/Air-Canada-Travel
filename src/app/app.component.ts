import { ChangeDetectionStrategy, Component, DOCUMENT, Injector, computed, effect, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SettingsComponent } from './components/settings/settings.component';
import { ToastComponent } from './components/toast/toast.component';
import { AppStateService } from './state/app-state.service';
import { AppBadgeService } from './state/app-badge.service';
import { PwaUpdateService } from './state/pwa-update.service';
import { OnboardingSheetComponent } from './shell/onboarding-sheet.component';
import { OnboardingService } from './shell/onboarding.service';
import { ShortcutsSheetComponent } from './shell/shortcuts-sheet.component';
import { ShellShortcutsDirective } from './shell/shortcuts';
import { TabBarComponent } from './shell/tab-bar.component';
import { TopNavComponent } from './shell/top-nav.component';
import { PrefsService } from './state/prefs.service';
import { TripsService } from './trips/trips.service';
import { ListingNotifierService } from './trips/listing-notifier.service';
import { hasSkywash, isPassView } from './shell/nav-model';
import { LocaleService } from './i18n/locale.service';
import { t } from './i18n/t';

interface ToastView {
  message: string;
  actionLabel: string | null;
  onAction: () => void;
  onDismiss: () => void;
}

/**
 * App shell: top nav (≥ 720px), the routed page, the floating tab bar
 * (< 720px), the settings and shortcuts sheets and the toast. View state
 * lives in AppStateService; this component only wires the chrome.
 */
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, TopNavComponent, TabBarComponent, SettingsComponent, ShortcutsSheetComponent, ToastComponent, OnboardingSheetComponent],
  hostDirectives: [ShellShortcutsDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.ui-skywash]': 'skywash()',
    '(document:visibilitychange)': 'onVisibilityChange()',
  },
  template: `
    <!-- Handled in code: with <base href="/"> a bare #main resolves to /#main and would leave the page. -->
    <a class="skip-link" href="#main" (click)="skipToMain($event, main)">{{ t('shell.skip') }}</a>
    @if (state.dataLoad() === 'failed') {
      <div class="data-banner" role="alert">
        <span>{{ t('shell.data.failed') }}</span>
        <button type="button" class="ui-tag ui-tag--amber" (click)="state.retryDataLoad()">{{ t('common.retry') }}</button>
      </div>
    }
    @if (state.dataLoad() === 'loading') {
      <div class="data-banner" role="status">
        <span>{{ t('shell.data.loading') }}</span>
      </div>
    }
    @if (state.dataLoad() === 'ready') {
      <div class="data-banner" role="status">
        <span>{{ t('shell.data.ready') }}</span>
        <button type="button" class="ui-tag ui-tag--amber" (click)="state.reloadPage()">{{ t('common.refresh') }}</button>
      </div>
    }
    <app-top-nav />
    <main #main id="main" tabindex="-1"><router-outlet /></main>
    <app-tab-bar />

    @if (state.settingsOpen()) {
      @defer (on immediate) {
        <app-settings (closed)="state.closeSettings()" />
      } @placeholder {
        <div class="settings-wait" role="status" data-settings-loading>{{ t('shell.settings.loading') }}</div>
      } @error {
        <div class="settings-wait" role="alert" data-settings-error>
          <span>{{ t('shell.settings.failed') }}</span>
          <button type="button" class="ui-tag ui-tag--amber" (click)="retrySettings()" data-settings-retry>{{ t('common.retry') }}</button>
          <button type="button" class="ui-tag ui-tag--neutral" (click)="state.closeSettings()">{{ t('common.close') }}</button>
        </div>
      }
    }
    @if (state.shortcutsOpen()) {
      <app-shortcuts-sheet (closed)="state.closeShortcuts()" />
    }
    @if (onboarding.visible()) {
      @defer (when onboarding.visible()) {
        <app-onboarding-sheet (closed)="onboarding.finish()" />
      }
    }
    @if (toast(); as n) {
      <app-toast [message]="n.message" [actionLabel]="n.actionLabel" (action)="n.onAction()" (dismiss)="n.onDismiss()" />
    }
  `,
  styles: [`
    :host { display: block; position: relative; min-height: 100vh; min-height: 100dvh; background-color: var(--bg); color: var(--ink); }
    main { display: block; outline: none; }
    .data-banner {
      display: flex; align-items: center; justify-content: center; gap: 12px; flex-wrap: wrap;
      padding: 10px 16px; font-size: 13.5px; font-weight: 600;
      background: color-mix(in srgb, var(--amber) 15%, var(--bg)); color: var(--amber-ink);
    }
    .settings-wait {
      position: fixed; inset: auto 12px calc(12px + env(safe-area-inset-bottom)) 12px; z-index: 60; display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
      padding: 12px 16px; border-radius: 16px; background: var(--surface); color: var(--ink); border: 1px solid var(--hair); font-size: 14px; font-weight: 600;
    }
    .settings-wait button { min-height: 44px; padding: 0 14px; }
    .data-banner button { font-size: 13px; padding: 5px 12px; }
  `],
})
export class AppComponent {
  /** Opens the deferred Settings chunk again after a failed load. */
  protected retrySettings(): void {
    this.state.closeSettings();
    setTimeout(() => this.state.openSettings(), 50);
  }

  protected readonly t = t;
  // Set by the app initializer already; injected here too so the shell never renders before it.
  private readonly i18n = inject(LocaleService);
  protected readonly state = inject(AppStateService);
  protected readonly pwa = inject(PwaUpdateService);
  protected readonly onboarding = inject(OnboardingService);
  private readonly trips = inject(TripsService);
  private readonly prefs = inject(PrefsService);
  private readonly injector = inject(Injector);
  private readonly doc = inject(DOCUMENT);
  private readonly badge = inject(AppBadgeService);   // keeps the app-icon badge in step
  private readonly listing = inject(ListingNotifierService);

  constructor() {
    // The Air Transat loader is a lazy chunk, created only once the traveller has Air Transat on (nothing is fetched before).
    effect(() => {
      if (this.prefs.transatOn()) void import('./planner/transat.service').then(m => this.injector.get(m.TransatService));
    });
    this.listing.check(this.state.nowMs());   // local notification only if permission was already granted
  }

  protected skipToMain(e: Event, main: HTMLElement): void {
    e.preventDefault();
    main.focus();
    main.scrollIntoView?.({ block: 'start' });
  }

  protected readonly skywash = computed(() => hasSkywash(this.state.path()));

  /** The PWA update toast wins over transient notices. */
  protected readonly toast = computed<ToastView | null>(() => {
    if (this.pwa.broken()) {
      return {
        message: t('shell.update.broken'),
        actionLabel: t('common.reload'),
        onAction: () => this.pwa.reload(),
        onDismiss: () => this.pwa.dismissBroken(),
      };
    }
    // Never interrupt a boarding pass with a reload prompt; it shows once the user leaves.
    if (this.pwa.ready() && !isPassView(this.state.path())) {
      return {
        message: t('shell.update.ready'),
        actionLabel: t('common.reload'),
        onAction: () => this.pwa.reload(),
        onDismiss: () => this.pwa.dismiss(),
      };
    }
    const n = this.state.notice();
    if (!n) return null;
    return {
      message: n.message,
      actionLabel: n.actionLabel ?? null,
      onAction: () => n.action?.(),
      onDismiss: () => this.state.dismissNotice(),
    };
  });

  onVisibilityChange(): void {
    if (this.doc.visibilityState !== 'visible') {
      this.pwa.noteHidden();
      return;
    }
    if (this.pwa.reloadOnResume(this.state.path())) return;
    this.state.refreshToday();
    this.listing.check(this.state.nowMs());
    this.pwa.check();
    this.trips.checkChanges();
  }
}
