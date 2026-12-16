import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n/locale';
import type { Itinerary } from '../utils/connections';
import { flightShareText, flightShareTitle } from './flight-share-text';

function it1(over: Partial<Itinerary['legs'][number]> = {}): Itinerary {
  const leg = {
    flightNumber: 'AC 880', origin: 'YUL', dest: 'LIS', dateKey: '2026-10-08', depLocal: '18:55', arrLocal: '06:20', arrDateKey: '2026-10-09',
    depUtc: 0, arrUtc: 0, arrDayOffset: 1, durationMin: 385, aircraft: '333', estimated: false, ...over,
  } as Itinerary['legs'][number];
  return { legs: [leg], layovers: [], totalMin: 385, departUtc: 0, arriveUtc: 0, estimated: !!leg.estimated, hubs: [], origin: 'YUL', dest: 'LIS', dateKey: '2026-10-08', arrDateKey: '2026-10-09', arrDayOffset: 1 };
}

describe('flightShareText', () => {
  afterEach(() => setLocale('en'));

  it('has flight number, route, local times, date and a plain footer: nothing else', () => {
    const text = flightShareText(it1(), '24h');
    expect(text).toBe('AC880 YUL 18:55 → LIS 06:20+1 · Thu, Oct 8\nScheduled local times. Not a booking, not live status.');
    expect(text).not.toMatch(/https?:|PNR|booking code|lat|lng/i);
  });

  it('honours the 12-hour clock', () => {
    expect(flightShareText(it1(), '12h')).toContain('6:55 PM');
  });

  it('says so when a leg is estimated', () => {
    const text = flightShareText(it1({ flightNumber: null, estimated: true }), '24h');
    expect(text).toContain('Estimated flight YUL');
    expect(text).toContain('Estimated: not from published schedules.');
  });

  it('lists each leg of a connection', () => {
    const a = it1();
    const b = it1({ flightNumber: 'AC 870', origin: 'YYZ', dest: 'LHR', depLocal: '21:00', arrLocal: '09:00', arrDayOffset: 1 });
    a.legs.push(b.legs[0]);
    expect(flightShareText(a, '24h').split('\n').length).toBe(3);
    expect(flightShareTitle(a)).toBe('Flight AC880 + AC870 YUL → LIS');
  });

  it('reads in French', () => {
    setLocale('fr');
    expect(flightShareText(it1(), '24h')).toContain('Heures locales prévues');
  });
});
