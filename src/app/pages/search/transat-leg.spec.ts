import { describe, expect, it } from 'vitest';
import { transatLeg, type TransatRow } from '../../planner/transat';
import { legLink, legView } from './search-model';

const TIMED: TransatRow = {
  from: 'YUL', to: 'CUN', days: '2', validFrom: '2026-12-01', validTo: '2027-04-30', flight: 'TS201', dep: '09:00', arr: '12:30', arrDay: 0,
  source: 'https://example.com/b', checked: '2026-12-17', confidence: 'timed',
};

describe('Air Transat legs in search results', () => {
  const leg = transatLeg(TIMED, '2026-12-15');

  it('is labelled Air Transat in text and checks airtransat.com, never Air Canada flight pages', () => {
    const v = legView(leg, '24h');
    expect(v.carrier).toBe('Air Transat');
    expect(v.flight).toContain('TS');
    expect(legLink(leg)).toBeNull();
    expect(v.link).toBeNull();
    expect(v.ext!.url).toBe('https://www.airtransat.com/');
    expect(v.ext!.text).toBe('Check airtransat.com');
  });

  it('gives Air Canada legs no external link', () => {
    expect(legView({ ...leg, carrier: 'AC', flightNumber: 'AC40' }, '24h').ext).toBeNull();
  });
});
