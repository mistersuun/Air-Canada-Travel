/** Small display helpers shared by the one-pass trip panel and From my airports. */
import { EXTRA_AIRPORTS, findDestination, findHub } from '../utils/airports';
import { flagFromIso2 } from '../utils/flags';
import { weekdayShort } from '../utils/time';
import { op } from './one-pass-text';

const COUNTRY_ISO: Readonly<Record<string, string>> = {
  USA: 'US', Spain: 'ES', Portugal: 'PT', 'United Kingdom': 'GB', Albania: 'AL', 'Türkiye': 'TR', Morocco: 'MA', Mexico: 'MX',
};

/** The flag of the airport's country ('' when unknown). */
export function flagOf(code: string): string {
  if (findHub(code)) return flagFromIso2('CA');
  const d = findDestination(code);
  if (d) return flagFromIso2(d.iso2);
  const c = EXTRA_AIRPORTS[code]?.country;
  return c && COUNTRY_ISO[c] ? flagFromIso2(COUNTRY_ISO[c]) : '';
}

/** 'daily', 'Tue, Sat' ('mar., sam.'), or 'season only' when no weekdays are published. */
export function daysText(days: readonly number[] | null): string {
  if (!days) return op('onepass.days.season');
  if (days.length === 7) return op('onepass.days.daily');
  return days.map(d => weekdayShort(d - 1)).join(', ');
}
