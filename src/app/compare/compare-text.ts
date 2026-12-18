/**
 * Compare-airlines text. Kept out of the main catalogues (i18n/en, i18n/fr) so the lazy compare chunk carries it
 * and the initial bundle does not (same approach as meetup/meetup-text.ts and planner/transat-text.ts).
 * Rules as docs/i18n.md: fr-CA typography (no-break space before ':', « » quotes, ’ apostrophes).
 */
import { INTL_TAG, locale } from '../i18n/locale';
import { formatMessage, type MsgParams } from '../i18n/message-format';

const NB = '\u00a0';

export const COMPARE_EN = {
  'compare.title': 'Compare airlines', // i18n-ignore
  'compare.back': 'Back', // i18n-ignore
  'compare.apart': 'Each airline is shown on its own. Air Canada and Air Transat are never combined into one trip, and comparing does not change My discount.', // i18n-ignore
  'compare.from': 'From', // i18n-ignore
  'compare.fromHint': 'Three-letter code, like YUL', // i18n-ignore
  'compare.fromBad': 'Enter a three-letter airport code.', // i18n-ignore
  'compare.same': 'Pick a starting airport other than {code}.', // i18n-ignore
  'compare.date': 'Date (optional)', // i18n-ignore
  'compare.weekly': 'Weekly patterns: leave the date empty to see every weekday each airline flies.', // i18n-ignore
  'compare.clearDate': 'Show weekly patterns', // i18n-ignore
  'compare.onDay': 'Flights on {day}', // i18n-ignore
  'compare.weeklyTitle': 'Weekly patterns', // i18n-ignore
  'compare.ac': 'Air Canada', // i18n-ignore
  'compare.ts': 'Air Transat', // i18n-ignore
  'compare.ac.source': 'Published Air Canada schedule', // i18n-ignore
  'compare.ts.source': 'Public pages; each row cites its source', // i18n-ignore
  'compare.ac.none': 'No Air Canada nonstop on this route in the published schedule', // i18n-ignore
  'compare.ac.noneDay': 'No Air Canada nonstop that day in the published schedule', // i18n-ignore
  'compare.ac.outside': 'Air Canada has not published schedules for that date yet.', // i18n-ignore
  'compare.ts.none': 'No Air Transat nonstop on this route in the published data', // i18n-ignore
  'compare.ts.noneDay': 'No Air Transat nonstop that day in the published data', // i18n-ignore
  'compare.ts.loading': 'Loading Air Transat data…', // i18n-ignore
  'compare.ts.failed': 'Air Transat data could not be loaded. Check your connection and try again.', // i18n-ignore
  'compare.ts.retry': 'Try again', // i18n-ignore
  'compare.more': 'Show all {n} Air Canada patterns', // i18n-ignore
  'compare.less': 'Show fewer', // i18n-ignore
  'compare.acRow': '{flight} · {dep} → {arr}', // i18n-ignore
  'compare.acRowPlus': '{flight} · {dep} → {arr} {plus}', // i18n-ignore
  'compare.conf.timed': 'Flight and times published', // i18n-ignore
  'compare.conf.pattern': 'Weekdays only · times not published', // i18n-ignore
  'compare.conf.route': 'Season only · days not published', // i18n-ignore
  'compare.onDate.pattern': 'Flies on that weekday · times not published', // i18n-ignore
  'compare.onDate.route': 'Listed for this season · days not published, so this day is not confirmed', // i18n-ignore
} as const;

export type CompareKey = keyof typeof COMPARE_EN;

export const COMPARE_FR: Readonly<Record<CompareKey, string>> = {
  'compare.title': 'Comparer les compagnies', // i18n-ignore
  'compare.back': 'Retour', // i18n-ignore
  'compare.apart': 'Chaque compagnie est présentée séparément. Air Canada et Air Transat ne sont jamais combinées dans un même voyage, et la comparaison ne change pas Mon rabais.', // i18n-ignore
  'compare.from': 'Depuis', // i18n-ignore
  'compare.fromHint': 'Code à trois lettres, comme YUL', // i18n-ignore
  'compare.fromBad': 'Entrez un code d’aéroport à trois lettres.', // i18n-ignore
  'compare.same': 'Choisissez un aéroport de départ autre que {code}.', // i18n-ignore
  'compare.date': 'Date (facultatif)', // i18n-ignore
  'compare.weekly': `Horaires hebdomadaires${NB}: laissez la date vide pour voir chaque jour de la semaine où chaque compagnie vole.`, // i18n-ignore
  'compare.clearDate': 'Voir les horaires hebdomadaires', // i18n-ignore
  'compare.onDay': 'Vols le {day}', // i18n-ignore
  'compare.weeklyTitle': 'Horaires hebdomadaires', // i18n-ignore
  'compare.ac': 'Air Canada', // i18n-ignore
  'compare.ts': 'Air Transat', // i18n-ignore
  'compare.ac.source': 'Horaire publié d’Air Canada', // i18n-ignore
  'compare.ts.source': 'Pages publiques; chaque ligne cite sa source', // i18n-ignore
  'compare.ac.none': 'Aucun vol direct d’Air Canada sur cette route dans l’horaire publié', // i18n-ignore
  'compare.ac.noneDay': 'Aucun vol direct d’Air Canada ce jour-là dans l’horaire publié', // i18n-ignore
  'compare.ac.outside': 'Air Canada n’a pas encore publié d’horaire pour cette date.', // i18n-ignore
  'compare.ts.none': 'Aucun vol direct d’Air Transat sur cette route dans les données publiées', // i18n-ignore
  'compare.ts.noneDay': 'Aucun vol direct d’Air Transat ce jour-là dans les données publiées', // i18n-ignore
  'compare.ts.loading': 'Chargement des données d’Air Transat…', // i18n-ignore
  'compare.ts.failed': 'Les données d’Air Transat n’ont pas pu être chargées. Vérifiez votre connexion et réessayez.', // i18n-ignore
  'compare.ts.retry': 'Réessayer', // i18n-ignore
  'compare.more': 'Voir les {n} horaires d’Air Canada', // i18n-ignore
  'compare.less': 'En voir moins', // i18n-ignore
  'compare.acRow': '{flight} · {dep} → {arr}', // i18n-ignore
  'compare.acRowPlus': '{flight} · {dep} → {arr} {plus}', // i18n-ignore
  'compare.conf.timed': 'Vol et heures publiés', // i18n-ignore
  'compare.conf.pattern': 'Jours seulement · heures non publiées', // i18n-ignore
  'compare.conf.route': 'Saison seulement · jours non publiés', // i18n-ignore
  'compare.onDate.pattern': 'Vol ce jour de la semaine · heures non publiées', // i18n-ignore
  'compare.onDate.route': 'Inscrit pour cette saison · jours non publiés, ce jour n’est donc pas confirmé', // i18n-ignore
};

/** The compare message `key` in the active language. */
export function ct(key: CompareKey, params?: MsgParams): string {
  const l = locale();
  return formatMessage((l === 'fr' ? COMPARE_FR : COMPARE_EN)[key], params, INTL_TAG[l]);
}
