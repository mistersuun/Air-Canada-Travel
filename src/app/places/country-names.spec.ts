import { describe, expect, it } from 'vitest';
import { allCountryCodes, countryKeys, countryNameIn, countryTier } from './country-names';
import { searchPlaces } from './ui/place-search.component';

describe('country names', () => {
  it('knows English and French names, accent-insensitively', () => {
    expect(countryKeys('SC')).toContain('seychelles');
    expect(countryKeys('JP')).toEqual(expect.arrayContaining(['japan', 'japon']));
    expect(countryKeys('ES')).toEqual(expect.arrayContaining(['spain', 'espagne']));
    expect(countryKeys('XX')).toEqual([]);
    expect(allCountryCodes()).toContain('SC');
  });

  it('knows short forms', () => {
    expect(countryTier('US', 'usa')).toBe(0);
    expect(countryTier('GB', 'uk')).toBe(0);
    expect(countryTier('US', 'etats-unis')).toBeGreaterThanOrEqual(0);
  });

  it('tiers exact, prefix and word start, but not substrings', () => {
    expect(countryTier('SC', 'seychelles')).toBe(0);
    expect(countryTier('SC', 'seych')).toBe(1);
    expect(countryTier('AE', 'emirates')).toBe(0);
    expect(countryTier('SC', 'ychel')).toBe(-1);
    expect(countryTier('SC', 'japon')).toBe(-1);
  });

  it('names a country in a language', () => {
    expect(countryNameIn('SC', 'en')).toBe('Seychelles');
    expect(countryNameIn('JP', 'fr')).toBe('Japon');
    expect(countryNameIn('zz-bad', 'en')).toBe('');
  });
});

describe('searchPlaces by country', () => {
  it('lists AC destinations in a country named in English or French, after city matches', () => {
    const codes = (q: string) => searchPlaces(q, [], 20).map(p => p.acCode);
    expect(codes('portugal')).toEqual(expect.arrayContaining(['LIS', 'OPO']));
    expect(codes('espagne')).toEqual(expect.arrayContaining(['MAD', 'BCN']));
    // 'lis' is a city prefix; no country starts with it.
    expect(codes('lis')[0]).toBe('LIS');
  });

  it('does not match a country from two characters', () => {
    expect(searchPlaces('ja', [], 20).map(p => p.acCode)).not.toContain('HND');
    expect(searchPlaces('jap', [], 20).map(p => p.acCode)).toContain('HND');
  });
});
