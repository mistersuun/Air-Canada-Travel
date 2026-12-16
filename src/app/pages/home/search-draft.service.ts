import { Injectable, signal } from '@angular/core';
import type { AirportChoice } from '../../places/ui/airport-field.component';

export type TripType = 'round' | 'one';

/** A From picked by the traveller, and the hub that was current when it was picked (a different hub resets From to it). */
export interface PickedFrom {
  choice: AirportChoice;
  hub: string;
}

/**
 * What the Home search card holds (From, To, trip type, dates, open or
 * collapsed), kept for the session: Back from a search result lands on Home
 * with the search as it was left. In memory only; nothing is stored or sent.
 */
@Injectable({ providedIn: 'root' })
export class SearchDraftService {
  /** null: From follows the current hub. */
  readonly from = signal<PickedFrom | null>(null);
  readonly to = signal<AirportChoice | null>(null);
  readonly trip = signal<TripType>('round');
  readonly dep = signal('');
  readonly ret = signal('');
  /** The card shows its fields; collapsed it is one summary row. */
  readonly open = signal(false);
}
