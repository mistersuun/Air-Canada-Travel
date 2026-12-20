import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n/locale';
import { messageArgs } from '../i18n/message-format';
import { schemaFor } from '../trips/model';
import { sanitizeOnePass, sanitizeTrip } from '../trips/storage';
import { sanitizePrefs } from '../state/prefs.service';
import { ONEPASS_EN, ONEPASS_FR, op, type OnePassKey } from './one-pass-text';

afterEach(() => setLocale('en'));

describe('one-pass text', () => {
  const keys = Object.keys(ONEPASS_EN) as OnePassKey[];

  it('has the same keys and arguments in French, none empty', () => {
    expect(Object.keys(ONEPASS_FR).sort()).toEqual([...keys].sort());
    for (const k of keys) {
      expect(ONEPASS_FR[k].trim(), k).not.toBe('');
      expect(messageArgs(ONEPASS_FR[k]).sort(), k).toEqual(messageArgs(ONEPASS_EN[k]).sort());
    }
  });

  it('follows fr-CA typography: no-break space before a colon, no space before ? or !, no straight apostrophe', () => {
    for (const k of keys) {
      expect(ONEPASS_FR[k], k).not.toMatch(/\S:(\s|$)/);
      expect(ONEPASS_FR[k], k).not.toMatch(/\s[?!]/);
      expect(ONEPASS_FR[k], k).not.toContain("'");
    }
  });

  it('says the limits come from the traveller’s own rules and holds no employer policy text', () => {
    expect(op('onepass.limitsNote')).toBe('Limits come from your employee travel rules; check them on your employee travel site.');
    setLocale('fr');
    expect(op('onepass.limitsNote')).toContain('règles de voyage d’employé');
    for (const k of keys) expect(ONEPASS_EN[k], k).not.toMatch(/\b(policy|ZED|pass rider|standby)\b/i);
  });

  it('words the counter and the flags in both languages', () => {
    expect(op('onepass.counter', { n: 3, max: 8, day: 11, days: 30, origin: 'YUL', date: 'Jan 30' }))
      .toBe('Flight 3 of 8 · Day 11 of 30 · Origin YUL · Closes by Jan 30');
    expect(op('onepass.flag.origin', { code: 'YUL' })).toBe('Lands at YUL: this closes the trip');
    setLocale('fr');
    expect(op('onepass.counter', { n: 3, max: 8, day: 11, days: 30, origin: 'YUL', date: '30 janv.' }))
      .toBe('Vol 3 de 8 · Jour 11 de 30 · Origine\u00a0: YUL · Se ferme au plus tard le 30 janv.');
    expect(op('onepass.flag.origin', { code: 'YUL' })).toBe('Atterrit à YUL\u00a0: cela ferme le voyage');
    expect(op('onepass.next.title')).toBe('Où aller ensuite?');
  });
});

describe('one-pass storage', () => {
  it('a trip keeps its one-pass setting through storage, and a file holding one is schema 2 (an older app reads it read-only)', () => {
    const raw = { id: 't', name: 'x', goal: { id: 'ac-CUN', name: 'Cancún', country: 'Mexico', iso2: 'MX', lat: 21, lng: -86, tz: null }, fromHub: 'YUL', outboundDate: '2027-02-01',
      homeBy: { dateKey: '2027-03-01', hhmm: '22:00' }, onePass: { origin: 'YUL', start: '2027-02-01', maxFlights: 8, maxDays: 30 } };
    const trip = sanitizeTrip(raw)!;
    expect(trip.onePass).toEqual({ origin: 'YUL', start: '2027-02-01', maxFlights: 8, maxDays: 30 });
    expect(sanitizeTrip({ ...raw, onePass: 'yes' })!.onePass).toBeUndefined();
    expect(schemaFor([trip])).toBe(2);
    expect(schemaFor([{ ...trip, onePass: undefined }])).toBe(1);
  });
  it('keeps a good setting and clamps the limits', () => {
    expect(sanitizeOnePass({ origin: 'YUL', start: '2027-02-01', maxFlights: 8, maxDays: 30 })).toEqual({ origin: 'YUL', start: '2027-02-01', maxFlights: 8, maxDays: 30 });
    expect(sanitizeOnePass({ origin: 'YUL', start: '2027-02-01', maxFlights: 99, maxDays: 0 })).toMatchObject({ maxFlights: 30, maxDays: 1 });
    expect(sanitizeOnePass({ origin: 'YUL', start: '2027-02-01' })).toMatchObject({ maxFlights: 8, maxDays: 30 });
  });
  it('rejects anything that is not a setting', () => {
    expect(sanitizeOnePass(null)).toBeNull();
    expect(sanitizeOnePass({ origin: 'Montreal', start: '2027-02-01' })).toBeNull();
    expect(sanitizeOnePass({ origin: 'YUL', start: 'soon' })).toBeNull();
  });
  it('the default limits are 8 flights and 30 days, and the home-area choice keeps hubs only', () => {
    expect(sanitizePrefs(null)).toMatchObject({ onePassFlights: 8, onePassDays: 30, homeArea: [] });
    expect(sanitizePrefs({ onePassFlights: 99, onePassDays: -4, homeArea: ['YQB', 'CDG', 'YQB'] })).toMatchObject({ onePassFlights: 30, onePassDays: 1, homeArea: ['YQB'] });
  });
});
