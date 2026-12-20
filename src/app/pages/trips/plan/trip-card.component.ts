import { ChangeDetectionStrategy, Component, booleanAttribute, computed, inject, input, output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { t } from '../../../i18n/t';
import { legFlags, onePassState, type SectorFlag } from '../../../one-pass/count';
import { op } from '../../../one-pass/one-pass-text';
import { IconComponent } from '../../../components/shared/icons.component';
import { GroupService } from '../../../group/group.service';
import { AvatarChipComponent } from '../../../group/ui/avatar-chip.component';
import { AppStateService } from '../../../state/app-state.service';
import { PrefsService } from '../../../state/prefs.service';
import type { Trip } from '../../../trips/model';
import { LegStatusTagComponent } from '../../../trips/ui/leg-status-tag.component';
import { ProvenanceTagComponent } from '../../../trips/ui/provenance-tag.component';
import { isMultiStop, stopNames } from '../../../trips/stops';
import { tripPath, tripQuery } from '../../../ui/links';
import { TriesMeterComponent } from '../return/tries-meter.component';
import { triesHomeLeft } from '../return/tries-meter';
import { compactSummary, countdown, homeLabel, legRows, needsReturn, partyLabel, tripDatesLabel } from '../trips-model';

/**
 * The trip timeline card (mockup g2): the goal, the dates, a countdown tag,
 * the party and hub chips, every leg with its status (flights) or source
 * (ground), and "Home, Montréal" at the end.
 *
 *   <app-trip-card [trip]="t" mode="link" />            list: legs link to /trips/:id?leg=
 *   <app-trip-card [trip]="t" mode="button" (legPick)="…" (partyPick)="…" />   plan tab
 *   <app-trip-card [trip]="t" compact mode="link" />    a later trip: header and one summary line
 */
function flagText(flag: SectorFlag, n: number, day: number, max: number, maxDays: number, dest: string): string {
  switch (flag) {
    case 'origin': return op('onepass.flag.origin', { code: dest });
    case 'last': return op('onepass.flag.last', { n, max });
    case 'late': return op('onepass.flag.late', { day, max: maxDays });
    default: return op('onepass.flag.after');
  }
}

@Component({
  selector: 'app-trip-card',
  standalone: true,
  imports: [RouterLink, NgTemplateOutlet, IconComponent, AvatarChipComponent, LegStatusTagComponent, ProvenanceTagComponent, TriesMeterComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="ui-card tc" [class.is-compact]="compact()">
      <div class="tc__hd">
        <div class="tc__goal">
          <div class="ui-label">{{ t('trips.card.goal') }}</div>
          @if (mode() === 'link') {
            <h2 class="ui-h2 tc__name"><a [routerLink]="tripLink()" [queryParams]="state.globalParams()">{{ heading() }}</a></h2>
          } @else {
            <h2 class="ui-h2 tc__name">{{ heading() }}</h2>
          }
          <p class="ui-sub tn tc__dates">{{ dates() }}</p>
          @if (groupNames().length) {
            <p class="tc__grp" data-group-indicator>
              <span class="tc__grpav">@for (n of groupNames(); track $index) { <app-avatar-chip [name]="n" [showName]="false" /> }</span>
              <span class="ui-sub">{{ t('trips.card.group') }}</span>
            </p>
          }
        </div>
        <span class="ui-tag tc__cd" [class]="'ui-tag--' + cd().tone" data-countdown [attr.title]="cdTitle()">{{ cd().text }}</span>
      </div>

      @if (compact()) {
        <p class="ui-sub tc__sum">{{ partyText() }} · {{ t('trips.card.from', { hub: trip().fromHub }) }} · {{ summary() }}</p>
        @if (tries() !== null) { <app-tries-meter class="tc__tries" [count]="tries()!" /> }
      } @else {
        <div class="tc__chips">
          @if (mode() === 'button') {
            <button type="button" class="tc__chip" data-party (click)="partyPick.emit()">{{ partyText() }}<span class="ui-visually-hidden">{{ t('trips.card.editTravellers') }}</span></button>
          } @else {
            <span class="tc__chip" data-party>{{ partyText() }}</span>
          }
          <span class="tc__chip">{{ t('trips.card.from', { hub: trip().fromHub }) }}</span>
          @if (tries() !== null) { <app-tries-meter class="tc__tries" [count]="tries()!" /> }
        </div>

        <ol class="tl" [attr.aria-label]="t('trips.card.legs')">
          @for (r of rows(); track r.id) {
            <li class="tl__it" [class.is-ground]="r.kind === 'ground'" [class.is-done]="r.done" [attr.data-leg]="r.id">
              <span class="tl__ic" aria-hidden="true"><b><app-icon [name]="r.icon" [size]="12" [strokeWidth]="2.2" /></b><u></u></span>
              @switch (mode()) {
                @case ('link') {
                  <a class="tl__b" [routerLink]="tripLink()" [queryParams]="legQuery(r.id)">
                    <ng-container [ngTemplateOutlet]="body" [ngTemplateOutletContext]="{ $implicit: r }" />
                  </a>
                }
                @case ('button') {
                  <button type="button" class="tl__b" (click)="legPick.emit(r.id)">
                    <ng-container [ngTemplateOutlet]="body" [ngTemplateOutletContext]="{ $implicit: r }" />
                  </button>
                }
                @default {
                  <div class="tl__b"><ng-container [ngTemplateOutlet]="body" [ngTemplateOutletContext]="{ $implicit: r }" /></div>
                }
              }
            </li>
          } @empty {
            <li class="tl__none ui-sub">{{ t('trips.card.none') }}</li>
          }
          <li class="tl__end"><i aria-hidden="true"><app-icon name="home" [size]="12" [filled]="true" /></i><span>{{ home() }}</span>
            @if (noReturn() && mode() !== 'static') {
              <a class="tl__ret ui-link" data-no-return [routerLink]="tripLink()" [queryParams]="returnQuery()">{{ t('trips.card.noReturn') }}</a>
            }
          </li>
        </ol>
      }
    </article>

    <ng-template #body let-r>
      <span class="tl__top">
        <span class="tl__t tn">{{ r.title }}</span>
        @if (r.status) { <app-leg-status-tag [status]="r.status" /> }
        @else if (r.provenance) { <app-provenance-tag [value]="r.provenance" /> }
      </span>
      @for (f of flagsOf(r.id); track f) {
        <span class="tl__flag" data-op-flag><app-icon name="warning" [size]="13" [strokeWidth]="2.4" />{{ f }}</span>
      }
      <span class="tl__m tn">{{ r.meta }}@if (r.listing && mode() === 'link') {<span class="tl__lst ui-tag" [class.ui-tag--teal]="r.listing.open" [class.ui-tag--neutral]="!r.listing.open" data-listing>{{ r.listing.label }}</span>}@if (r.status && r.provenance) {<span class="ui-visually-hidden"> · </span><app-provenance-tag class="tl__pv" [value]="r.provenance" />}</span>
    </ng-template>
  `,
  styles: [`
    :host { display: block; }
    .tc { padding: 16px; }
    .tc__hd { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
    .tc__goal { min-width: 0; }
    .tc__name { margin-top: 2px; }
    .tc__name a { color: inherit; }
    .tc__name a:hover { color: var(--blue); }
    .tc__dates { margin-top: 2px; }
    .tc__grp { display: flex; align-items: center; gap: 8px; margin: 6px 0 0; }
    .tc__grpav { display: flex; }
    .tc__cd { flex: none; margin-top: 2px; }
    .tc__chips { display: flex; gap: 6px; margin-top: 10px; flex-wrap: wrap; }
    .tc__chip {
      display: inline-flex; align-items: center; padding: 5px 10px; border-radius: 999px;
      font-size: 12.5px; font-weight: 600; color: var(--ink-2); background: var(--surface);
      box-shadow: inset 0 0 0 1px var(--hair); white-space: nowrap;
    }
    button.tc__chip { cursor: pointer; min-height: 32px; }
    button.tc__chip:hover { color: var(--ink); }
    .tc__sum { margin-top: 10px; }
    .tc__tries { margin-top: 6px; }
    .tc__chips .tc__tries { margin: 0 0 0 4px; align-self: center; }

    .tl { list-style: none; margin: 14px 0 0; padding: 0; display: grid; }
    .tl__it { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 10px; }
    .tl__ic { display: flex; flex-direction: column; align-items: center; }
    .tl__ic b {
      width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; flex: none;
      background: color-mix(in srgb, var(--blue) 14%, transparent); color: var(--blue);
    }
    .tl__ic u { flex: 1; width: 2px; background: var(--hair); min-height: 14px; }
    .is-ground .tl__ic b { background: color-mix(in srgb, var(--teal) 15%, transparent); color: var(--teal); }
    .is-ground .tl__ic u { background: repeating-linear-gradient(var(--hair) 0 4px, transparent 4px 8px); }
    .tl__b {
      display: block; width: 100%; text-align: left; padding: 0 0 12px; min-width: 0; color: var(--ink);
      border-radius: 10px; min-height: 44px;
    }
    /* Rows that open something show a chevron. */
    a.tl__b, button.tl__b { position: relative; padding-right: 22px; }
    a.tl__b::after, button.tl__b::after { content: '›'; position: absolute; right: 4px; top: 2px; font-size: 18px; line-height: 1.2; color: var(--ink-3); }
    a.tl__b:hover .tl__t, button.tl__b:hover .tl__t { color: var(--blue); }
    .tl__top { display: flex; justify-content: space-between; align-items: flex-start; gap: 6px; }
    .tl__t { font-weight: 650; font-size: 14px; line-height: 1.35; min-width: 0; }
    .tl__top > :last-child { flex: none; }
    .tl__m { display: block; font-size: 12.5px; color: var(--ink-2); margin-top: 1px; }
    .tl__pv { margin-left: 6px; vertical-align: 1px; }
    .tl__lst { margin-left: 6px; font-size: 10.5px; padding: 1px 7px; vertical-align: 1px; }
    .tl__pv ::ng-deep .ui-tag { font-size: 10.5px; padding: 1px 7px; }
    .is-done .tl__t { color: var(--ink-2); text-decoration: line-through; text-decoration-color: var(--ink-3); }
    .is-done .tl__ic b { background: var(--fill); color: var(--ink-3); }
    .tl__flag { display: flex; align-items: flex-start; gap: 5px; margin-top: 3px; font-size: 12.5px; font-weight: 650; color: var(--red-ink); }
    .tl__flag app-icon { flex: none; margin-top: 2px; color: var(--red); }
    .tl__none { padding: 0 0 12px 32px; }
    .tl__end { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; font-weight: 650; font-size: 14px; }
    .tl__ret { flex-basis: 100%; padding-left: 32px; font-size: 12.5px; font-weight: 500; }
    .tl__end i {
      width: 22px; height: 22px; border-radius: 50%; background: var(--red); color: #FFFFFF;
      display: grid; place-items: center; flex: none;
    }
  `],
})
export class TripCardComponent {
  protected readonly t = t;
  protected readonly state = inject(AppStateService);
  private readonly groups = inject(GroupService);
  /** Nicknames of the group this device started for the trip (on the trips list only). */
  protected readonly groupNames = computed(() => {
    // The list only: the detail page has its own group card.
    if (this.mode() !== 'link') return [];
    this.groups.all();
    const r = this.groups.forTrip(this.trip().id);
    return r ? (r.names?.length ? r.names : [r.name]).filter(Boolean).slice(0, 4) : [];
  });
  private readonly prefs = inject(PrefsService);

  readonly trip = input.required<Trip>();
  /** 'link': legs and the goal link to the trip; 'button': legs emit legPick; 'static': read only. */
  readonly mode = input<'link' | 'button' | 'static'>('static');
  readonly compact = input(false, { transform: booleanAttribute });

  /** Show the tries-home meter (the Trips list only). */
  readonly showTries = input(false, { transform: booleanAttribute });

  readonly legPick = output<string>();
  readonly partyPick = output<void>();

  protected readonly cd = computed(() => countdown(this.trip(), this.state.nowMs()));
  /** The goal, or all stops ('Seville, Lisbon and Porto') on a multi-stop trip. */
  protected readonly heading = computed(() => isMultiStop(this.trip()) ? stopNames(this.trip()) : this.trip().goal.name);
  protected readonly cdTitle = computed(() => (this.cd().sleeps ? t('trips.card.cdTitle', { text: this.cd().text, goal: this.trip().goal.name }) : this.cd().text));
  protected readonly dates = computed(() => tripDatesLabel(this.trip(), this.state.timeFormat()));
  protected readonly partyText = computed(() => partyLabel(this.trip().party));
  protected readonly rows = computed(() => legRows(this.trip(), this.state.timeFormat(), { nowMs: this.state.nowMs(), hours: this.prefs.listingHours() }));
  protected readonly home = computed(() => homeLabel(this.trip()));
  protected readonly summary = computed(() => compactSummary(this.trip()));
  protected readonly tripLink = computed(() => tripPath(this.trip().id));

  /** The minute: the count need not recompute on every clock tick. */
  private readonly nowMin = computed(() => Math.floor(this.state.nowMs() / 60_000) * 60_000);
  protected readonly tries = computed(() => (this.showTries() ? triesHomeLeft(this.trip(), this.state.connect(), this.nowMin()) : null));

  protected readonly noReturn = computed(() => this.trip().legs.length > 0 && !this.trip().onePass && needsReturn(this.trip()));

  /** One-pass trips: the red lines of each leg (lands at the origin, the last allowed flight, after the last day). */
  private readonly flagMap = computed(() => {
    const st = onePassState(this.trip(), this.state.todayKey());
    const map = new Map<string, string[]>();
    if (!st) return map;
    for (const l of this.trip().legs) {
      const lines = legFlags(st, l.id).map(({ flag, sector }) => flagText(flag, sector.n, sector.day, st.maxFlights, st.maxDays, sector.ref.dest));
      if (lines.length) map.set(l.id, [...new Set(lines)]);
    }
    return map;
  });
  protected flagsOf(legId: string): string[] {
    return this.flagMap().get(legId) ?? [];
  }

  protected returnQuery(): Record<string, string> {
    return { ...this.state.globalParams(), ...tripQuery('return') };
  }

  protected legQuery(legId: string): Record<string, string> {
    return { ...this.state.globalParams(), ...tripQuery(null, legId) };
  }
}
