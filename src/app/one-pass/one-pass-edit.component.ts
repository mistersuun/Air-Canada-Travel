import { ChangeDetectionStrategy, Component, inject, input, linkedSignal, signal } from '@angular/core';
import { PrefsService } from '../state/prefs.service';
import type { OnePass, Trip } from '../trips/model';
import { TripsService } from '../trips/trips.service';
import { AppStateService } from '../state/app-state.service';
import { isDateKey } from '../utils/time';
import { countedLegs } from './count';
import { op } from './one-pass-text';

const IATA = /^[A-Z]{3}$/;
const clamp = (v: unknown, min: number, max: number, fb: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
};

/**
 * The One-pass switch of a trip (inside the Plan tab's edit mode): on or off, with the origin airport (home airport
 * by default), the first flight's date and this trip's limits (the Settings defaults, 8 flights and 30 days, until
 * changed here). The limits are the traveller's own numbers: the app holds no policy text.
 */
@Component({
  selector: 'app-one-pass-edit',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="te opx" data-onepass-edit>
      <label class="opx__sw" for="op-switch">
        <span class="opx__tx"><b>{{ op('onepass.name') }}</b><span class="ui-sub">{{ op('onepass.switchHint') }}</span></span>
        <input id="op-switch" type="checkbox" role="switch" class="opx__box" data-onepass-switch [checked]="!!trip().onePass" (change)="toggle($any($event.target).checked)">
      </label>
      @if (trip().onePass) {
        <div class="opx__grid">
          <label class="fld"><span class="ui-label">{{ op('onepass.origin') }}</span>
            <input type="text" name="opOrigin" data-op-origin maxlength="3" autocapitalize="characters" autocomplete="off" [value]="origin()"
                   (input)="origin.set($any($event.target).value.toUpperCase().replace(/[^A-Z]/g, ''))"></label>
          <label class="fld"><span class="ui-label">{{ op('onepass.start') }}</span>
            <input type="date" name="opStart" data-op-start [value]="start()" (input)="start.set($any($event.target).value)"></label>
          <label class="fld"><span class="ui-label">{{ op('onepass.maxFlights') }}</span>
            <input type="number" inputmode="numeric" name="opFlights" data-op-flights min="1" max="30" [value]="flights()" (input)="flights.set($any($event.target).value)"></label>
          <label class="fld"><span class="ui-label">{{ op('onepass.maxDays') }}</span>
            <input type="number" inputmode="numeric" name="opDays" data-op-days min="1" max="120" [value]="days()" (input)="days.set($any($event.target).value)"></label>
        </div>
        @if (error()) { <p class="opx__err" role="alert" data-op-error>{{ error() }}</p> }
        <p class="ui-sub opx__note">{{ op('onepass.limitsNote') }}</p>
        <button type="button" class="ui-btn ui-btn--sm ui-btn--dark" data-op-save (click)="save()">{{ op('onepass.save') }}</button>
      }
    </section>
  `,
  styles: [`
    :host { display: block; }
    .opx { display: grid; gap: 10px; }
    .opx__sw { display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 44px; cursor: pointer; }
    .opx__tx { display: grid; gap: 2px; }
    .opx__box { width: 24px; height: 24px; margin: 0 6px; accent-color: var(--teal); flex: none; }
    .opx__grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .fld { display: grid; gap: 4px; min-width: 0; }
    .fld input { width: 100%; min-height: 44px; }
    .opx__err { margin: 0; color: var(--red-ink); font-size: 13px; }
    .opx__note { margin: 0; font-size: 12.5px; }
  `],
})
export class OnePassEditComponent {
  protected readonly op = op;
  private readonly trips = inject(TripsService);
  private readonly prefs = inject(PrefsService);
  private readonly state = inject(AppStateService);

  readonly trip = input.required<Trip>();

  protected readonly origin = linkedSignal(() => this.trip().onePass?.origin ?? this.trip().homeAirport);
  protected readonly start = linkedSignal(() => this.trip().onePass?.start ?? this.firstDate());
  protected readonly flights = linkedSignal(() => String(this.trip().onePass?.maxFlights ?? this.prefs.prefs().onePassFlights));
  protected readonly days = linkedSignal(() => String(this.trip().onePass?.maxDays ?? this.prefs.prefs().onePassDays));
  protected readonly error = signal<string | null>(null);

  /** The first flight's date: the first counted flight, else the trip's outbound date. */
  private firstDate(): string {
    return countedLegs(this.trip())[0]?.refs[0]?.dateKey ?? this.trip().outboundDate;
  }

  protected toggle(on: boolean): void {
    if (this.trips.readOnly()) return;
    this.error.set(null);
    const tp = this.trip();
    if (!on) {
      this.trips.setOnePass(tp.id, null);
      return;
    }
    const p = this.prefs.prefs();
    this.trips.setOnePass(tp.id, { origin: tp.homeAirport, start: this.firstDate(), maxFlights: p.onePassFlights, maxDays: p.onePassDays });
  }

  protected save(): void {
    if (this.trips.readOnly()) return;
    const origin = this.origin();
    if (!IATA.test(origin)) { this.error.set(op('onepass.originBad')); return; }
    const start = isDateKey(this.start()) ? this.start() : this.firstDate();
    const next: OnePass = {
      origin, start,
      maxFlights: clamp(this.flights(), 1, 30, this.prefs.prefs().onePassFlights),
      maxDays: clamp(this.days(), 1, 120, this.prefs.prefs().onePassDays),
    };
    this.error.set(null);
    this.trips.setOnePass(this.trip().id, next);
    this.state.flash(op('onepass.saved'));
  }
}
