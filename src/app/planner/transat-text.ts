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
  'planner.transat.compare': 'Compare side by side', // i18n-ignore
  'planner.transat.compareAria': 'Compare Air Canada and Air Transat on {route}, side by side', // i18n-ignore
  'planner.transat.alsoAria': 'Air Transat also flies {route}: show its nonstop flights', // i18n-ignore
  'planner.transat.timed': '{flight} · {dep} → {arr}', // i18n-ignore
  'planner.transat.checked': 'Checked {date}', // i18n-ignore
  'planner.transat.live': 'Flight data: AeroDataBox, updated {date}', // i18n-ignore
  'planner.transat.source': 'Source', // i18n-ignore
  'planner.transat.sourceAria': 'Source for {route}, opens in a new tab', // i18n-ignore
  'planner.transat.stale': 'Checked over 180 days ago, confirm on airtransat.com', // i18n-ignore
  'planner.transat.notAffiliated': 'Routes is not affiliated with Air Transat. Check airtransat.com before you travel.', // i18n-ignore
  'planner.transat.check': 'Check airtransat.com', // i18n-ignore
  'planner.transat.checkAria': 'Check this flight on airtransat.com, opens in a new tab', // i18n-ignore
  'planner.transat.flies': 'Flies this season · days not published', // i18n-ignore
  'planner.transat.credit': 'Air Transat: sources listed per route.', // i18n-ignore
  'planner.transat.creditLive': 'Some Air Transat flight times are read every week from', // i18n-ignore
  'planner.transat.creditLiveEnd': '. Informational only: nothing about you is sent to them, the data is fetched when the app is built.', // i18n-ignore
  'settings.transatHint': 'Air Transat routes, weekdays and times come from public pages. Routes is not affiliated with Air Transat; check airtransat.com before you travel.', // i18n-ignore
  'settings.benefits': 'My discount', // i18n-ignore
  'settings.benefitsHint': 'One airline at a time: searches, results and Meet up use only this airline. Air Canada and Air Transat flights are never combined in one trip.', // i18n-ignore
  'settings.benefit.AC': 'Air Canada', // i18n-ignore
  'settings.benefit.TS': 'Air Transat', // i18n-ignore
  'planner.transat.cal.title': 'Air Transat calendar', // i18n-ignore
  'planner.transat.cal.sub': 'Days Air Transat flies from {hub}. Your discount is Air Transat, so Air Canada flights are not shown.', // i18n-ignore
  'planner.transat.cal.loading': 'Loading Air Transat flights…', // i18n-ignore
  'planner.transat.cal.error': 'Air Transat flights could not be loaded.', // i18n-ignore
  'planner.transat.cal.none': 'Air Transat lists no flights between {hub} and {place}.', // i18n-ignore
  'planner.transat.cal.noneAny': 'Air Transat lists no flights from {hub}.', // i18n-ignore
  'planner.transat.cal.out': 'From {hub}', // i18n-ignore
  'planner.transat.cal.home': 'To {hub}', // i18n-ignore
  'planner.transat.cal.dirAria': 'Direction', // i18n-ignore
  'planner.transat.cal.dayFlies': 'Flies this day · times not published', // i18n-ignore
  'planner.transat.cal.noteDays': 'Days not published, check airtransat.com', // i18n-ignore
  'planner.transat.cal.noFlight': 'No Air Transat flight listed this day', // i18n-ignore
  'planner.transat.cal.legend': 'Legend', // i18n-ignore
  'planner.transat.cal.legDot': 'Air Transat flies this day', // i18n-ignore
  'planner.transat.cal.legNone': 'No dot: no flight listed, or days not published (open the day to see)', // i18n-ignore
  'planner.transat.cal.dayAriaFlies': '{date}: Air Transat flies', // i18n-ignore
  'planner.transat.cal.dayAriaNone': '{date}: no Air Transat flight listed', // i18n-ignore
  'planner.transat.cal.dayAriaSeason': '{date}: season only, days not published', // i18n-ignore
  'planner.transat.cal.pickDay': 'Pick a day to see its Air Transat flights', // i18n-ignore
  'planner.transat.reach.title': 'Air Transat flights near {place}', // i18n-ignore
  'planner.transat.reach.sub': 'Nonstops from {hub}. Only Air Transat is shown: your discount is Air Transat.', // i18n-ignore
  'planner.transat.reach.km': '{km} km from {place}', // i18n-ignore
  'planner.transat.reach.onDate': 'Flies on {date}', // i18n-ignore
  'planner.transat.reach.notOnDate': 'Not on {date} · flies {days}', // i18n-ignore
  'planner.transat.reach.seasonOnly': 'Season only · days not published', // i18n-ignore
  'planner.transat.reach.none': 'Air Transat lists no nonstop from {hub} to an airport within {km} km of {place} on {date}.', // i18n-ignore
  'planner.transat.reach.noneAny': 'Air Transat lists no nonstop from {hub} to an airport within {km} km of {place}.', // i18n-ignore
  'planner.transat.reach.other': 'Other days and seasons', // i18n-ignore
  'planner.transat.trip.add': 'Add to trips', // i18n-ignore
  'planner.transat.trip.added': 'Added to your trips', // i18n-ignore
  'planner.transat.leg.note': 'Air Transat flight from public pages, local times. Changes to it are not tracked here.', // i18n-ignore
  'planner.transat.status': 'Check your flight on airtransat.com', // i18n-ignore
  'planner.transat.acOnly': 'This page shows Air Canada flights only. Your discount is Air Transat.', // i18n-ignore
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
  'planner.transat.compare': 'Comparer côte à côte', // i18n-ignore
  'planner.transat.compareAria': 'Comparer Air Canada et Air Transat sur {route}, côte à côte', // i18n-ignore
  'planner.transat.alsoAria': 'Air Transat dessert aussi {route} : afficher ses vols directs', // i18n-ignore
  'planner.transat.timed': '{flight} · {dep} → {arr}', // i18n-ignore
  'planner.transat.checked': 'Vérifié le {date}', // i18n-ignore
  'planner.transat.live': 'Données de vol : AeroDataBox, mises à jour le {date}', // i18n-ignore
  'planner.transat.source': 'Source', // i18n-ignore
  'planner.transat.sourceAria': 'Source pour {route}, s’ouvre dans un nouvel onglet', // i18n-ignore
  'planner.transat.stale': 'Vérifié il y a plus de 6 mois : confirmez sur airtransat.com', // i18n-ignore
  'planner.transat.notAffiliated': 'Routes n’est pas affilié à Air Transat. Vérifiez airtransat.com avant de voyager.', // i18n-ignore
  'planner.transat.check': 'Vérifier sur airtransat.com', // i18n-ignore
  'planner.transat.checkAria': 'Vérifier ce vol sur airtransat.com, s’ouvre dans un nouvel onglet', // i18n-ignore
  'planner.transat.flies': 'Vol offert cette saison · jours non publiés', // i18n-ignore
  'planner.transat.credit': 'Air Transat : sources indiquées pour chaque route.', // i18n-ignore
  'planner.transat.creditLive': 'Certains horaires d’Air Transat sont relevés chaque semaine à partir de', // i18n-ignore
  'planner.transat.creditLiveEnd': '. À titre informatif seulement : rien à votre sujet ne leur est transmis, les données sont récupérées lors de la construction de l’appli.', // i18n-ignore
  'settings.transatHint': 'Les routes, les jours et les heures d’Air Transat viennent de pages publiques. Routes n’est pas affilié à Air Transat; vérifiez airtransat.com avant de voyager.', // i18n-ignore
  'settings.benefits': 'Mon rabais', // i18n-ignore
  'settings.benefitsHint': 'Un seul transporteur à la fois : les recherches, les résultats et Rencontre n’utilisent que ce transporteur. Les vols d’Air Canada et d’Air Transat ne sont jamais combinés dans un même voyage.', // i18n-ignore
  'settings.benefit.AC': 'Air Canada', // i18n-ignore
  'settings.benefit.TS': 'Air Transat', // i18n-ignore
  'planner.transat.cal.title': 'Calendrier d’Air Transat', // i18n-ignore
  'planner.transat.cal.sub': 'Jours où Air Transat vole depuis {hub}. Votre rabais est Air Transat; les vols d’Air Canada ne sont donc pas affichés.', // i18n-ignore
  'planner.transat.cal.loading': 'Chargement des vols d’Air Transat…', // i18n-ignore
  'planner.transat.cal.error': 'Impossible de charger les vols d’Air Transat.', // i18n-ignore
  'planner.transat.cal.none': 'Air Transat n’indique aucun vol entre {hub} et {place}.', // i18n-ignore
  'planner.transat.cal.noneAny': 'Air Transat n’indique aucun vol depuis {hub}.', // i18n-ignore
  'planner.transat.cal.out': 'Depuis {hub}', // i18n-ignore
  'planner.transat.cal.home': 'Vers {hub}', // i18n-ignore
  'planner.transat.cal.dirAria': 'Direction', // i18n-ignore
  'planner.transat.cal.dayFlies': 'Vol offert ce jour · heures non publiées', // i18n-ignore
  'planner.transat.cal.noteDays': 'Jours non publiés, vérifiez airtransat.com', // i18n-ignore
  'planner.transat.cal.noFlight': 'Aucun vol d’Air Transat indiqué ce jour', // i18n-ignore
  'planner.transat.cal.legend': 'Légende', // i18n-ignore
  'planner.transat.cal.legDot': 'Air Transat vole ce jour', // i18n-ignore
  'planner.transat.cal.legNone': 'Pas de point : aucun vol indiqué, ou jours non publiés (ouvrez le jour pour voir)', // i18n-ignore
  'planner.transat.cal.dayAriaFlies': '{date} : Air Transat vole', // i18n-ignore
  'planner.transat.cal.dayAriaNone': '{date} : aucun vol d’Air Transat indiqué', // i18n-ignore
  'planner.transat.cal.dayAriaSeason': '{date} : saison seulement, jours non publiés', // i18n-ignore
  'planner.transat.cal.pickDay': 'Choisissez un jour pour voir ses vols d’Air Transat', // i18n-ignore
  'planner.transat.reach.title': 'Vols d’Air Transat près de {place}', // i18n-ignore
  'planner.transat.reach.sub': 'Vols directs depuis {hub}. Seul Air Transat est affiché : votre rabais est Air Transat.', // i18n-ignore
  'planner.transat.reach.km': '{km} km de {place}', // i18n-ignore
  'planner.transat.reach.onDate': 'Vol offert le {date}', // i18n-ignore
  'planner.transat.reach.notOnDate': 'Pas le {date} · vol offert {days}', // i18n-ignore
  'planner.transat.reach.seasonOnly': 'Saison seulement · jours non publiés', // i18n-ignore
  'planner.transat.reach.none': 'Air Transat n’indique aucun vol direct depuis {hub} vers un aéroport à moins de {km} km de {place} le {date}.', // i18n-ignore
  'planner.transat.reach.noneAny': 'Air Transat n’indique aucun vol direct depuis {hub} vers un aéroport à moins de {km} km de {place}.', // i18n-ignore
  'planner.transat.reach.other': 'Autres jours et saisons', // i18n-ignore
  'planner.transat.trip.add': 'Ajouter aux voyages', // i18n-ignore
  'planner.transat.trip.added': 'Ajouté à vos voyages', // i18n-ignore
  'planner.transat.leg.note': 'Vol d’Air Transat tiré de pages publiques, heures locales. Les changements ne sont pas suivis ici.', // i18n-ignore
  'planner.transat.status': 'Vérifiez votre vol sur airtransat.com', // i18n-ignore
  'planner.transat.acOnly': 'Cette page n’affiche que les vols d’Air Canada. Votre rabais est Air Transat.', // i18n-ignore
};

/** The Air Transat message `key` in the active language. */
export function tt(key: TransatKey, params?: MsgParams): string {
  const l = locale();
  const msg = (l === 'fr' ? TRANSAT_FR : TRANSAT_EN)[key];
  return formatMessage(msg, params, INTL_TAG[l]);
}
