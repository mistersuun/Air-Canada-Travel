/**
 * Country names for search, English and French, accent-insensitive. Built
 * lazily from Intl.DisplayNames (no data file), plus a few well-known short
 * forms ('USA', 'UK'). Pure.
 */
import { normalizeText } from '../utils/routes';

/** Short forms and older names people type. Same-language names come from Intl. */
const EXTRA: Readonly<Record<string, readonly string[]>> = {
  US: ['usa', 'united states of america', 'america', 'etats unis', 'états-unis'], // i18n-ignore
  GB: ['uk', 'great britain', 'england', 'scotland', 'wales', 'royaume uni', 'angleterre', 'ecosse'], // i18n-ignore
  AE: ['uae', 'emirates', 'emirats'], // i18n-ignore
  CZ: ['czech republic', 'tchequie'], // i18n-ignore
  TR: ['turkey', 'turquie'], // i18n-ignore
  MM: ['burma'], // i18n-ignore
  CI: ['ivory coast', 'cote d ivoire'], // i18n-ignore
  KR: ['south korea', 'coree du sud'], // i18n-ignore
  KP: ['north korea', 'coree du nord'], // i18n-ignore
  NL: ['holland', 'pays-bas', 'hollande'], // i18n-ignore
  SZ: ['swaziland'], // i18n-ignore
  MK: ['macedonia'], // i18n-ignore
  CV: ['cape verde'], // i18n-ignore
  TL: ['east timor'], // i18n-ignore
};

let names: Map<string, string[]> | null = null;

function build(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let en: Intl.DisplayNames | null = null;
  let fr: Intl.DisplayNames | null = null;
  try {
    en = new Intl.DisplayNames(['en'], { type: 'region' });
    fr = new Intl.DisplayNames(['fr-CA'], { type: 'region' });
  } catch {
    /* no Intl.DisplayNames: only the short forms match */
  }
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      const keys = new Set<string>();
      for (const dn of [en, fr]) {
        try {
          const n = dn?.of(code);
          if (n && n !== code) keys.add(normalizeText(n));
        } catch {
          /* not a region */
        }
      }
      for (const x of EXTRA[code] ?? []) keys.add(normalizeText(x));
      if (keys.size) out.set(code, [...keys]);
    }
  }
  return out;
}

/** Normalised English and French names (and short forms) of a country; [] when unknown. */
export function countryKeys(iso2: string): readonly string[] {
  names ??= build();
  return names.get((iso2 ?? '').toUpperCase()) ?? [];
}

const displayNames: Partial<Record<'en' | 'fr', Intl.DisplayNames | null>> = {};

/** One Intl.DisplayNames per language (building one is slow; a suggestion list asks for dozens of names). */
function displayNamesFor(lang: 'en' | 'fr'): Intl.DisplayNames | null {
  if (!(lang in displayNames)) {
    try {
      displayNames[lang] = new Intl.DisplayNames([lang === 'fr' ? 'fr-CA' : 'en'], { type: 'region' });
    } catch {
      displayNames[lang] = null;
    }
  }
  return displayNames[lang] ?? null;
}

/** Country name in a language ('SC', 'fr' → 'Seychelles'); the code when Intl cannot tell. */
export function countryNameIn(iso2: string, lang: 'en' | 'fr'): string {
  const code = (iso2 ?? '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return '';
  try {
    return displayNamesFor(lang)?.of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Match tier of a normalised query against a country's names: 0 exact,
 * 1 prefix, 2 a later word starts with it; -1 none. Substrings do not count
 * ('an' must not list every country that contains it).
 */
export function countryTier(iso2: string, q: string): number {
  let best = -1;
  for (const k of countryKeys(iso2)) {
    let t = -1;
    if (k === q) t = 0;
    else if (k.startsWith(q)) t = 1;
    else {
      const at = k.indexOf(q);
      if (at > 0 && /[\s\-'’.]/.test(k[at - 1])) t = 2;
    }
    if (t >= 0 && (best < 0 || t < best)) best = t;
  }
  return best;
}

/** Every ISO2 code with a name here. */
export function allCountryCodes(): string[] {
  names ??= build();
  return [...names.keys()];
}
