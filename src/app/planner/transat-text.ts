/**
 * Air Transat text (the card, Settings block, data credit, legend). Kept out of the main catalogues
 * (i18n/en, i18n/fr) so the optional feature adds nothing to the initial bundle: only the lazy chunks that
 * show it import this file. Same rules as docs/i18n.md (fr-CA typography, no-break space before ':').
 */
import { INTL_TAG, locale } from '../i18n/locale';
import { formatMessage, type MsgParams } from '../i18n/message-format';

export const TRANSAT_EN = {
  'planner.transat.name': 'Air Transat', // i18n-ignore
  'planner.transat.title': 'Air Transat flights', // i18n-ignore
  'planner.transat.sub': 'Weekdays and season as listed on public pages. Air Transat times are not published here unless shown.', // i18n-ignore
  'planner.transat.window': '{start} – {end}', // i18n-ignore
  'planner.transat.timesUnknown': 'Times not published', // i18n-ignore
  'planner.transat.windowFrom': 'From {start} · season end not published', // i18n-ignore
  'planner.transat.windowFromOnly': 'Season dates not published', // i18n-ignore
  'planner.transat.windowUntil': 'Until {end} · start not published', // i18n-ignore
  'planner.transat.timedPlus': '{flight} · {dep} → {arr} {plus} (local times)', // i18n-ignore
  'planner.transat.timedLocal': '{flight} · {dep} → {arr} (local times)', // i18n-ignore
  'planner.transat.also': 'Air Transat also flies this route', // i18n-ignore
  'planner.transat.alsoAc': 'Air Canada also flies this route', // i18n-ignore
  'planner.transat.alsoAcAria': 'Air Canada also flies {route}: show its nonstop flights', // i18n-ignore
  'planner.transat.acRow': '{flight} · {dep} → {arr} · {days}', // i18n-ignore
  'planner.transat.acNote': 'Air Canada schedules, read-only. Not part of your plan.', // i18n-ignore
  'planner.transat.alsoAria': 'Air Transat also flies {route}: show its nonstop flights', // i18n-ignore
  'planner.transat.timed': '{flight} · {dep} → {arr}', // i18n-ignore
  'planner.transat.checked': 'Checked {date}', // i18n-ignore
  'planner.transat.source': 'Source', // i18n-ignore
  'planner.transat.sourceAria': 'Source for {route}, opens in a new tab', // i18n-ignore
  'planner.transat.stale': 'Checked over 180 days ago, confirm on airtransat.com', // i18n-ignore
  'planner.transat.notAffiliated': 'Routes is not affiliated with Air Transat. Check airtransat.com before you travel.', // i18n-ignore
  'planner.transat.check': 'Check airtransat.com', // i18n-ignore
  'planner.transat.checkAria': 'Check this flight on airtransat.com, opens in a new tab', // i18n-ignore
  'planner.transat.flies': 'Flies this season · days not published', // i18n-ignore
  'planner.transat.credit': 'Air Transat: sources listed per route.', // i18n-ignore
  'settings.transatHint': 'Air Transat routes, weekdays and times come from public pages. Routes is not affiliated with Air Transat; check airtransat.com before you travel.', // i18n-ignore
  'settings.benefits': 'My discount', // i18n-ignore
  'settings.benefitsHint': 'One airline at a time: searches, results and Meet up use only this airline. Air Canada and Air Transat flights are never combined in one trip.', // i18n-ignore
  'settings.benefit.AC': 'Air Canada', // i18n-ignore
  'settings.benefit.TS': 'Air Transat', // i18n-ignore
} as const;

export type TransatKey = keyof typeof TRANSAT_EN;

export const TRANSAT_FR: Readonly<Record<TransatKey, string>> = {
  'planner.transat.name': 'Air Transat', // i18n-ignore
  'planner.transat.title': 'Vols d’Air Transat', // i18n-ignore
  'planner.transat.sub': 'Jours de la semaine et saison tels qu’affichés sur des pages publiques. Les heures d’Air Transat ne sont pas publiées ici, sauf si elles sont indiquées.', // i18n-ignore
  'planner.transat.window': '{start} – {end}', // i18n-ignore
  'planner.transat.timesUnknown': 'Heures non publiées', // i18n-ignore
  'planner.transat.windowFrom': 'À partir du {start} · fin de saison non publiée', // i18n-ignore
  'planner.transat.windowFromOnly': 'Dates de la saison non publiées', // i18n-ignore
  'planner.transat.windowUntil': 'Jusqu’au {end} · début non publié', // i18n-ignore
  'planner.transat.timedPlus': '{flight} · {dep} → {arr} {plus} (heures locales)', // i18n-ignore
  'planner.transat.timedLocal': '{flight} · {dep} → {arr} (heures locales)', // i18n-ignore
  'planner.transat.also': 'Air Transat dessert aussi cette route', // i18n-ignore
  'planner.transat.alsoAc': 'Air Canada dessert aussi cette route', // i18n-ignore
  'planner.transat.alsoAcAria': 'Air Canada dessert aussi {route} : afficher ses vols directs', // i18n-ignore
  'planner.transat.acRow': '{flight} · {dep} → {arr} · {days}', // i18n-ignore
  'planner.transat.acNote': 'Horaires d’Air Canada, en lecture seule. Ne fait pas partie de votre plan.', // i18n-ignore
  'planner.transat.alsoAria': 'Air Transat dessert aussi {route} : afficher ses vols directs', // i18n-ignore
  'planner.transat.timed': '{flight} · {dep} → {arr}', // i18n-ignore
  'planner.transat.checked': 'Vérifié le {date}', // i18n-ignore
  'planner.transat.source': 'Source', // i18n-ignore
  'planner.transat.sourceAria': 'Source pour {route}, s’ouvre dans un nouvel onglet', // i18n-ignore
  'planner.transat.stale': 'Vérifié il y a plus de 6 mois : confirmez sur airtransat.com', // i18n-ignore
  'planner.transat.notAffiliated': 'Routes n’est pas affilié à Air Transat. Vérifiez airtransat.com avant de voyager.', // i18n-ignore
  'planner.transat.check': 'Vérifier sur airtransat.com', // i18n-ignore
  'planner.transat.checkAria': 'Vérifier ce vol sur airtransat.com, s’ouvre dans un nouvel onglet', // i18n-ignore
  'planner.transat.flies': 'Vol offert cette saison · jours non publiés', // i18n-ignore
  'planner.transat.credit': 'Air Transat : sources indiquées pour chaque route.', // i18n-ignore
  'settings.transatHint': 'Les routes, les jours et les heures d’Air Transat viennent de pages publiques. Routes n’est pas affilié à Air Transat; vérifiez airtransat.com avant de voyager.', // i18n-ignore
  'settings.benefits': 'Mon rabais', // i18n-ignore
  'settings.benefitsHint': 'Un seul transporteur à la fois : les recherches, les résultats et Rencontre n’utilisent que ce transporteur. Les vols d’Air Canada et d’Air Transat ne sont jamais combinés dans un même voyage.', // i18n-ignore
  'settings.benefit.AC': 'Air Canada', // i18n-ignore
  'settings.benefit.TS': 'Air Transat', // i18n-ignore
};

/** The Air Transat message `key` in the active language. */
export function tt(key: TransatKey, params?: MsgParams): string {
  const l = locale();
  const msg = (l === 'fr' ? TRANSAT_FR : TRANSAT_EN)[key];
  return formatMessage(msg, params, INTL_TAG[l]);
}
