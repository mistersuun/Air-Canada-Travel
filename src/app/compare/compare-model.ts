/**
 * Compare airlines: one route, Air Canada and Air Transat each from its own data, never merged.
 * Pure functions over the two sources; the page formats them.
 *  - Air Canada: the published schedule records (data/schedule-index.ts).
 *  - Air Transat: transat.json rows with their confidence, source, checked date and inferred-date flags.
 */
import { getSchedulesForRoute, isCovered, type ScheduleRecord } from '../data/schedule-index';
import { transatOperatesOn, type TransatRow } from '../planner/transat';
import { weekdayIndex } from '../utils/time';

/** Weekday tokens used by the schedule file, Monday first (index = weekdayIndex). */
export const SCHEDULE_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** One Air Canada flight pattern: the same flight, times and weekdays, with the span of dates it is published for. */
export interface AcPattern {
  flight: string;
  dep: string;
  arr: string;
  arrDayOffset: number;
  /** Weekday indexes (Monday = 0), in week order. */
  days: number[];
  from: string;
  to: string;
}

export interface AcResult {
  /** Patterns (no date) or the flights that operate on the date. */
  rows: AcPattern[];
  /** With a date: false when it is outside the published window for this origin. */
  covered: boolean;
  /** True when the route has any published Air Canada record at all (ignoring the date). */
  routeKnown: boolean;
}

function daysOf(s: ScheduleRecord): number[] {
  return s.days.split(',').map(d => SCHEDULE_DAYS.indexOf(d as (typeof SCHEDULE_DAYS)[number])).filter(i => i >= 0).sort((a, b) => a - b);
}

/**
 * Air Canada nonstops from → to. Without a date: weekly patterns still on sale on/after `today` (same flight, times
 * and weekdays merged into one row with its date span). With a date: the flights that operate that day.
 */
export function acCompare(from: string, to: string, today: string, date: string | null): AcResult {
  const all = getSchedulesForRoute(from, to);
  const covered = date === null || isCovered(date, from);
  if (date !== null) {
    const wd = weekdayIndex(date);
    const rows = all
      .filter(s => s.fromDate <= date && date <= s.toDate && daysOf(s).includes(wd))
      .map(s => ({ flight: s.flightNumber, dep: s.departure, arr: s.arrival, arrDayOffset: s.arrDayOffset ?? 0, days: daysOf(s), from: s.fromDate, to: s.toDate }))
      .sort((a, b) => a.dep.localeCompare(b.dep) || a.flight.localeCompare(b.flight));
    return { rows, covered, routeKnown: all.length > 0 };
  }
  const merged = new Map<string, AcPattern>();
  for (const s of all) {
    if (s.toDate < today) continue;
    const days = daysOf(s);
    const key = `${s.flightNumber}|${s.departure}|${s.arrival}|${days.join('')}`;
    const cur = merged.get(key);
    if (cur) {
      if (s.fromDate < cur.from) cur.from = s.fromDate;
      if (s.toDate > cur.to) cur.to = s.toDate;
    } else {
      merged.set(key, { flight: s.flightNumber, dep: s.departure, arr: s.arrival, arrDayOffset: s.arrDayOffset ?? 0, days, from: s.fromDate, to: s.toDate });
    }
  }
  const rows = [...merged.values()].sort((a, b) => a.dep.localeCompare(b.dep) || a.flight.localeCompare(b.flight));
  return { rows, covered, routeKnown: all.length > 0 };
}

const CONF_RANK = { timed: 0, pattern: 1, route: 2 } as const;

/**
 * Air Transat rows flying exactly from → to. Without a date: rows whose season has not ended. With a date: rows that
 * operate on it (a 'route' row has no weekdays, so it is listed but not confirmed for that day).
 */
export function tsCompare(rows: readonly TransatRow[], from: string, to: string, today: string, date: string | null): TransatRow[] {
  return rows
    .filter(r => r.from === from && r.to === to)
    .filter(r => (date === null ? r.validTo >= today : transatOperatesOn(r, date)))
    .sort((a, b) => CONF_RANK[a.confidence] - CONF_RANK[b.confidence] || (a.dep ?? '').localeCompare(b.dep ?? '') || a.validFrom.localeCompare(b.validFrom));
}
