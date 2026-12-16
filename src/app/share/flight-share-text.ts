/**
 * "Share this flight": a plain-text summary of one flight on the flight
 * page. Flight number, route, scheduled local times and the date, nothing
 * else: no booking code, no live position, no link into a booking site.
 * Pure, so every wording rule has a spec.
 */
import { t } from '../i18n/t';
import type { TimeFormat } from '../state/prefs.service';
import { prettyFlight, shortDay } from '../ui/format';
import type { Itinerary } from '../utils/connections';
import { formatClock } from '../utils/time';

/** '+1' / '' for an arrival on a later (or earlier) local date. */
function plus(offset: number): string {
  return offset > 0 ? `+${offset}` : offset < 0 ? `${offset}` : '';
}

/** One line per flight: 'AC880 YUL 18:55 → LIS 06:20+1 (Thu, Oct 8)'. */
export function flightShareLines(it: Itinerary, fmt: TimeFormat): string[] {
  return it.legs.map(l => t('share.flight.line', {
    flight: l.flightNumber ? prettyFlight(l.flightNumber) : t('share.flight.noNumber'),
    origin: l.origin, dep: formatClock(l.depLocal, fmt), dest: l.dest, arr: formatClock(l.arrLocal, fmt),
    plus: plus(l.arrDayOffset), day: shortDay(l.dateKey),
  }));
}

/** The whole text. Estimated legs say so, since no published flight stands behind them. */
export function flightShareText(it: Itinerary, fmt: TimeFormat): string {
  const lines = flightShareLines(it, fmt);
  const estimated = it.estimated ? [t('share.flight.estimated')] : [];
  return [...lines, ...estimated, t('share.flight.footer')].join('\n');
}

/** The share sheet's title: 'Flight AC880 YUL → LIS'. */
export function flightShareTitle(it: Itinerary): string {
  const nums = it.legs.map(l => (l.flightNumber ? prettyFlight(l.flightNumber) : '')).filter(Boolean).join(' + ');
  return t('share.flight.title', { flights: nums || t('share.flight.noNumber'), origin: it.origin, dest: it.dest });
}
