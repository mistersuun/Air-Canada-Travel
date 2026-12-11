import { locale } from './locale';

/**
 * French "de" before a name: "de Dubaï", "d’Emirates", "d’Air France" (the
 * apostrophe is the typographic one, as in the planner catalogue). A name that
 * starts with a vowel elides; names starting with "h" are foreign here
 * (Hawaiian, Hainan: aspirated) and do not. English gets the name unchanged,
 * so a message can take `{x}` for English and `{xDe}` for French.
 */
export function deName(name: string): string {
  if (locale() !== 'fr') return name;
  return /^[aeiouyàâäéèêëîïôöùûüœæ]/i.test(name) ? `d’${name}` : `de ${name}`;
}
