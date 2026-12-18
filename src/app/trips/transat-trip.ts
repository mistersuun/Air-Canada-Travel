/**
 * Air Transat trips: a trip started from an Air Transat result keeps the flights as the snapshot the traveller saw
 * (flight number, local times, source: transat.json) and never refers to Air Canada: its legs are not looked up in
 * Air Canada's schedules (trips/engine/changes.ts skips them) and link to airtransat.com, not aircanada.com.
 */
import { isHub } from '../utils/airports';
import { addDays } from '../utils/time';
import { placeFromDestination } from '../places/place';
import { DEFAULT_NIGHTS } from '../pages/flight/flight-model';
import type { FlightRef, Trip } from './model';
import type { TripsService } from './trips.service';

/** Home by the return's arrival (22:00, or end of day when it lands later; 08:00 after a small-hours landing), else the stay's end at 22:00. */
function homeBy(out: readonly FlightRef[], back: readonly FlightRef[] | null, ret: string | null): { dateKey: string; hhmm: string } {
  if (back?.length) {
    const last = back[back.length - 1];
    if (last.arrLocal < '05:00') return { dateKey: last.arrDateKey, hhmm: '08:00' };
    return { dateKey: last.arrDateKey, hhmm: last.arrLocal > '22:00' ? '23:59' : '22:00' };
  }
  const lands = out[out.length - 1].arrDateKey;
  return { dateKey: ret && ret > lands ? ret : addDays(lands, DEFAULT_NIGHTS), hhmm: '22:00' };
}

/** A new trip with the Air Transat outbound (and return when given). `fallbackHub` is used when the origin is not one of the app's hubs. */
export function startTransatTrip(
  trips: TripsService,
  a: { fallbackHub: string; out: FlightRef[]; back?: FlightRef[] | null; ret?: string | null },
): Trip {
  const first = a.out[0];
  const dest = a.out[a.out.length - 1].dest;
  const trip = trips.create({
    goal: placeFromDestination(dest),
    fromHub: isHub(first.origin) ? first.origin : a.fallbackHub,
    homeAirport: first.origin,
    outboundDate: first.dateKey,
    homeBy: homeBy(a.out, a.back ?? null, a.ret ?? null),
  });
  trips.addFlightRefs(trip.id, a.out, 'outbound');
  if (a.back?.length) trips.addFlightRefs(trip.id, a.back, 'return');
  return trips.trip(trip.id) ?? trip;
}
