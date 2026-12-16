import { afterEach, describe, expect, it } from 'vitest';
import { deName } from './elision';
import { setLocale } from './locale';

afterEach(() => setLocale('en'));

describe('deName', () => {
  it('elides before a vowel in French, with the typographic apostrophe', () => {
    setLocale('fr');
    expect(['Air Mauritius', 'Air France', 'Air India', 'Emirates', 'Edelweiss', 'Éthiopian', 'Ukraine Airlines', 'Ōtago'].map(deName)).toEqual([
      'd’Air Mauritius', 'd’Air France', 'd’Air India', 'd’Emirates', 'd’Edelweiss', 'd’Éthiopian', 'd’Ukraine Airlines', 'de Ōtago',
    ]);
  });

  it('uses "de" before a consonant, and before a foreign h', () => {
    setLocale('fr');
    expect(['Discover Airlines', 'Condor', 'Thai Airways', 'Hawaiian Airlines', 'Dubaï', 'Londres'].map(deName)).toEqual([
      'de Discover Airlines', 'de Condor', 'de Thai Airways', 'de Hawaiian Airlines', 'de Dubaï', 'de Londres',
    ]);
  });

  it('leaves the name alone in English', () => {
    expect(deName('Emirates')).toBe('Emirates');
  });
});
