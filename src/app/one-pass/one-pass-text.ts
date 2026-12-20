/**
 * One-pass trip text (the trip counter, "Where next?", From my airports, the Settings block). Kept out of the main
 * catalogues (i18n/en, i18n/fr) so the feature adds nothing to the initial bundle: only the lazy chunks that show it
 * import this file (same approach as meetup/meetup-text.ts). Rules as docs/i18n.md: fr-CA typography (no-break space
 * before ':', « » quotes, ’ apostrophes, no space before '?' and '!').
 *
 * No wording here states or paraphrases an employer's rules: the limits are the traveller's own settings.
 */
import { INTL_TAG, locale } from '../i18n/locale';
import { formatMessage, type MsgParams } from '../i18n/message-format';

const NB = '\u00a0';

export const ONEPASS_EN = {
  'onepass.name': 'One-pass trip', // i18n-ignore
  'onepass.switchHint': 'Keep one pass open: count flights and days, and see where you can go next.', // i18n-ignore
  'onepass.origin': 'Origin airport', // i18n-ignore
  'onepass.start': 'First flight date', // i18n-ignore
  'onepass.maxFlights': 'Most flights', // i18n-ignore
  'onepass.maxDays': 'Most days', // i18n-ignore
  'onepass.limitsNote': 'Limits come from your employee travel rules; check them on your employee travel site.', // i18n-ignore
  'onepass.originBad': 'Enter a three-letter airport code, like YUL.', // i18n-ignore
  'onepass.save': 'Save', // i18n-ignore
  'onepass.saved': 'One-pass settings saved', // i18n-ignore
  'onepass.counter': 'Flight {n} of {max} · Day {day} of {days} · Origin {origin} · Closes by {date}', // i18n-ignore
  'onepass.counterBefore': 'Flight {n} of {max} · Starts {start} · Origin {origin} · Closes by {date}', // i18n-ignore
  'onepass.counterClosed': 'Flight {n} of {max} · Origin {origin} · Closed', // i18n-ignore
  'onepass.status.open': 'Open', // i18n-ignore
  'onepass.status.closing': 'Closes on this flight', // i18n-ignore
  'onepass.status.closed': 'Closed', // i18n-ignore
  'onepass.statusAria': 'One-pass status', // i18n-ignore
  'onepass.flag.origin': 'Lands at {code}: this closes the trip', // i18n-ignore
  'onepass.flag.last': 'Flight {n} of {max}: this closes the trip', // i18n-ignore
  'onepass.flag.late': 'Day {day}: after day {max}, the trip is closed', // i18n-ignore
  'onepass.flag.after': 'This flight is after the trip closes', // i18n-ignore
  'onepass.next.title': 'Where next?', // i18n-ignore
  'onepass.next.from': 'Leaving from', // i18n-ignore
  'onepass.next.fromHere': '{code} (here)', // i18n-ignore
  'onepass.next.left': '{flights, plural, one {# flight} other {# flights}} and {days, plural, one {# day} other {# days}} left', // i18n-ignore
  'onepass.next.lastFlight': 'The next flight is your last: it closes the trip.', // i18n-ignore
  'onepass.next.nonstop': 'Nonstop from {code}', // i18n-ignore
  'onepass.next.none': 'No nonstop flights from {code} in the days left.', // i18n-ignore
  'onepass.next.noNetwork': 'Schedules are not loaded yet.', // i18n-ignore
  'onepass.next.home': 'Come home without closing', // i18n-ignore
  'onepass.next.homeHint': 'Fly to another airport near home, then take the ground link to {origin}. The trip stays open.', // i18n-ignore
  'onepass.next.homeNone': 'No nonstop from {code} to your other home airports in the days left.', // i18n-ignore
  'onepass.next.close': 'Close the trip: fly to {code}', // i18n-ignore
  'onepass.next.closeHint': 'Lands at {code}: this closes the trip and uses your pass.', // i18n-ignore
  'onepass.next.closeNone': 'No nonstop from {from} to {code} in the days left.', // i18n-ignore
  'onepass.link.timetable': '{op}: {ride}, {from} to {to}', // i18n-ignore
  'onepass.link.none': 'Ground link to {origin}: check bus/train options', // i18n-ignore
  'onepass.next.add': 'Add', // i18n-ignore
  'onepass.next.addAria': 'Add {flight} on {day} to the trip', // i18n-ignore
  'onepass.next.noTimes': 'Times are not published for these days. Open the route page to see what is known.', // i18n-ignore
  'onepass.next.showAll': 'Show all {n}', // i18n-ignore
  'onepass.next.search': 'Search a place', // i18n-ignore
  'onepass.next.showLess': 'Show fewer', // i18n-ignore
  'onepass.next.added': 'Added to your trip', // i18n-ignore
  'onepass.next.open': 'Show flights to {place}', // i18n-ignore
  'onepass.days.daily': 'daily', // i18n-ignore
  'onepass.days.season': 'season only', // i18n-ignore
  'onepass.days.next': 'next {day}', // i18n-ignore
  'onepass.nearby.link': 'From my airports', // i18n-ignore
  'onepass.nearby.title': 'From my airports', // i18n-ignore
  'onepass.nearby.sub': 'Nonstop destinations on {airline} from the airports near home.', // i18n-ignore
  'onepass.nearby.airline.AC': 'Air Canada', // i18n-ignore
  'onepass.nearby.airline.TS': 'Air Transat', // i18n-ignore
  'onepass.nearby.back': 'Back', // i18n-ignore
  'onepass.nearby.airportsNow': 'Home-area airports: {codes}', // i18n-ignore
  'onepass.nearby.airportsAuto': 'Automatic', // i18n-ignore
  'onepass.nearby.airportsHint': 'Your home airport and the Canadian hubs within about 550 km. Pick your own set instead if you like (up to {max}).', // i18n-ignore
  'onepass.nearby.region': 'Region', // i18n-ignore
  'onepass.nearby.region.all': 'All', // i18n-ignore
  'onepass.nearby.region.Europe': 'Europe', // i18n-ignore
  'onepass.nearby.region.Sun': 'Sun', // i18n-ignore
  'onepass.nearby.region.Canada': 'Canada', // i18n-ignore
  'onepass.nearby.region.US': 'US', // i18n-ignore
  'onepass.nearby.region.other': 'Other', // i18n-ignore
  'onepass.nearby.dates': 'Dates', // i18n-ignore
  'onepass.nearby.from': 'From', // i18n-ignore
  'onepass.nearby.to': 'To', // i18n-ignore
  'onepass.nearby.datesBad': 'The last day has to be on or after the first day.', // i18n-ignore
  'onepass.nearby.count': '{n, plural, one {# destination} other {# destinations}}', // i18n-ignore
  'onepass.nearby.none': 'No nonstop flights on these dates.', // i18n-ignore
  'onepass.nearby.loading': 'Loading Air Transat flights…', // i18n-ignore
  'onepass.nearby.tsFailed': 'Air Transat flights could not be loaded. Check your connection and try again.', // i18n-ignore
  'onepass.nearby.backOnly': 'Back to a different airport only', // i18n-ignore
  'onepass.nearby.backTag': 'Out {out}, back {back}', // i18n-ignore
  'onepass.nearby.backAria': 'Fly out of {out} and back to {back}', // i18n-ignore
  'onepass.nearby.foot': 'Schedules only: no seats, prices or discounts. Weekdays are the ones published for the dates above.', // i18n-ignore
  'onepass.nearby.jump': 'Jump to {code}', // i18n-ignore
  'onepass.settings.title': 'One-pass trips', // i18n-ignore
  'onepass.settings.flights': 'Most flights', // i18n-ignore
  'onepass.settings.days': 'Most days', // i18n-ignore
} as const;

export type OnePassKey = keyof typeof ONEPASS_EN;

export const ONEPASS_FR: Readonly<Record<OnePassKey, string>> = {
  'onepass.name': 'Voyage à passe unique', // i18n-ignore
  'onepass.switchHint': `Gardez une seule passe ouverte${NB}: comptez les vols et les jours, et voyez où aller ensuite.`, // i18n-ignore
  'onepass.origin': 'Aéroport d’origine', // i18n-ignore
  'onepass.start': 'Date du premier vol', // i18n-ignore
  'onepass.maxFlights': 'Nombre maximal de vols', // i18n-ignore
  'onepass.maxDays': 'Nombre maximal de jours', // i18n-ignore
  'onepass.limitsNote': 'Les limites viennent de vos règles de voyage d’employé; vérifiez-les sur votre site de voyage d’employé.', // i18n-ignore
  'onepass.originBad': 'Entrez un code d’aéroport de trois lettres, comme YUL.', // i18n-ignore
  'onepass.save': 'Enregistrer', // i18n-ignore
  'onepass.saved': 'Réglages de la passe unique enregistrés', // i18n-ignore
  'onepass.counter': `Vol {n} de {max} · Jour {day} de {days} · Origine${NB}: {origin} · Se ferme au plus tard le {date}`, // i18n-ignore
  'onepass.counterBefore': `Vol {n} de {max} · Début le {start} · Origine${NB}: {origin} · Se ferme au plus tard le {date}`, // i18n-ignore
  'onepass.counterClosed': `Vol {n} de {max} · Origine${NB}: {origin} · Fermé`, // i18n-ignore
  'onepass.status.open': 'Ouvert', // i18n-ignore
  'onepass.status.closing': 'Se ferme à ce vol', // i18n-ignore
  'onepass.status.closed': 'Fermé', // i18n-ignore
  'onepass.statusAria': 'État de la passe unique', // i18n-ignore
  'onepass.flag.origin': `Atterrit à {code}${NB}: cela ferme le voyage`, // i18n-ignore
  'onepass.flag.last': `Vol {n} de {max}${NB}: cela ferme le voyage`, // i18n-ignore
  'onepass.flag.late': `Jour {day}${NB}: après le jour {max}, le voyage est fermé`, // i18n-ignore
  'onepass.flag.after': 'Ce vol est après la fermeture du voyage', // i18n-ignore
  'onepass.next.title': 'Où aller ensuite?', // i18n-ignore
  'onepass.next.from': 'Départ de', // i18n-ignore
  'onepass.next.fromHere': '{code} (ici)', // i18n-ignore
  'onepass.next.left': '{flights, plural, one {# vol} other {# vols}} et {days, plural, one {# jour} other {# jours}} restants', // i18n-ignore
  'onepass.next.lastFlight': `Le prochain vol est votre dernier${NB}: il ferme le voyage.`, // i18n-ignore
  'onepass.next.nonstop': 'Vols directs depuis {code}', // i18n-ignore
  'onepass.next.none': 'Aucun vol direct depuis {code} dans les jours restants.', // i18n-ignore
  'onepass.next.noNetwork': 'Les horaires ne sont pas encore chargés.', // i18n-ignore
  'onepass.next.home': 'Rentrer sans fermer', // i18n-ignore
  'onepass.next.homeHint': 'Volez vers un autre aéroport près de chez vous, puis prenez la liaison terrestre vers {origin}. Le voyage reste ouvert.', // i18n-ignore
  'onepass.next.homeNone': 'Aucun vol direct depuis {code} vers vos autres aéroports d’attache dans les jours restants.', // i18n-ignore
  'onepass.next.close': `Fermer le voyage${NB}: voler vers {code}`, // i18n-ignore
  'onepass.next.closeHint': 'Atterrit à {code}, ce qui ferme le voyage et utilise votre passe.', // i18n-ignore
  'onepass.next.closeNone': 'Aucun vol direct de {from} à {code} dans les jours restants.', // i18n-ignore
  'onepass.link.timetable': `{op}${NB}: {ride}, de {from} à {to}`, // i18n-ignore
  'onepass.link.none': `Liaison vers {origin}${NB}: voir les options d’autocar et de train`, // i18n-ignore
  'onepass.next.add': 'Ajouter', // i18n-ignore
  'onepass.next.addAria': 'Ajouter le vol {flight} du {day} au voyage', // i18n-ignore
  'onepass.next.noTimes': 'Les heures ne sont pas publiées pour ces jours. Ouvrez la page de la liaison pour voir ce qu’on sait.', // i18n-ignore
  'onepass.next.showAll': 'Tout afficher ({n})', // i18n-ignore
  'onepass.next.search': 'Chercher un lieu', // i18n-ignore
  'onepass.next.showLess': 'En afficher moins', // i18n-ignore
  'onepass.next.added': 'Ajouté à votre voyage', // i18n-ignore
  'onepass.next.open': 'Afficher les vols vers {place}', // i18n-ignore
  'onepass.days.daily': 'tous les jours', // i18n-ignore
  'onepass.days.season': 'saisonnier seulement', // i18n-ignore
  'onepass.days.next': `prochain${NB}: {day}`, // i18n-ignore
  'onepass.nearby.link': 'Depuis mes aéroports', // i18n-ignore
  'onepass.nearby.title': 'Depuis mes aéroports', // i18n-ignore
  'onepass.nearby.sub': 'Destinations directes avec {airline} depuis les aéroports près de chez vous.', // i18n-ignore
  'onepass.nearby.airline.AC': 'Air Canada', // i18n-ignore
  'onepass.nearby.airline.TS': 'Air Transat', // i18n-ignore
  'onepass.nearby.back': 'Retour', // i18n-ignore
  'onepass.nearby.airportsNow': `Aéroports de la région${NB}: {codes}`, // i18n-ignore
  'onepass.nearby.airportsAuto': 'Automatique', // i18n-ignore
  'onepass.nearby.airportsHint': 'Votre aéroport d’attache et les plaques tournantes canadiennes à moins de 550 km environ. Choisissez plutôt votre propre ensemble si vous voulez (jusqu’à {max}).', // i18n-ignore
  'onepass.nearby.region': 'Région', // i18n-ignore
  'onepass.nearby.region.all': 'Toutes', // i18n-ignore
  'onepass.nearby.region.Europe': 'Europe', // i18n-ignore
  'onepass.nearby.region.Sun': 'Soleil', // i18n-ignore
  'onepass.nearby.region.Canada': 'Canada', // i18n-ignore
  'onepass.nearby.region.US': 'États-Unis', // i18n-ignore
  'onepass.nearby.region.other': 'Autres', // i18n-ignore
  'onepass.nearby.dates': 'Dates', // i18n-ignore
  'onepass.nearby.from': 'Du', // i18n-ignore
  'onepass.nearby.to': 'Au', // i18n-ignore
  'onepass.nearby.datesBad': 'Le dernier jour doit être le même jour que le premier ou après.', // i18n-ignore
  'onepass.nearby.count': '{n, plural, one {# destination} other {# destinations}}', // i18n-ignore
  'onepass.nearby.none': 'Aucun vol direct à ces dates.', // i18n-ignore
  'onepass.nearby.loading': 'Chargement des vols d’Air Transat…', // i18n-ignore
  'onepass.nearby.tsFailed': 'Impossible de charger les vols d’Air Transat. Vérifiez votre connexion et réessayez.', // i18n-ignore
  'onepass.nearby.backOnly': 'Retour vers un autre aéroport seulement', // i18n-ignore
  'onepass.nearby.backTag': 'Aller {out}, retour {back}', // i18n-ignore
  'onepass.nearby.backAria': 'Partir de {out} et revenir à {back}', // i18n-ignore
  'onepass.nearby.foot': `Horaires seulement${NB}: ni sièges, ni prix, ni rabais. Les jours sont ceux publiés pour les dates ci-dessus.`, // i18n-ignore
  'onepass.nearby.jump': 'Aller à {code}', // i18n-ignore
  'onepass.settings.title': 'Voyages à passe unique', // i18n-ignore
  'onepass.settings.flights': 'Nombre maximal de vols', // i18n-ignore
  'onepass.settings.days': 'Nombre maximal de jours', // i18n-ignore
};

/** The one-pass message `key` in the active language. */
export function op(key: OnePassKey, params?: MsgParams): string {
  const l = locale();
  return formatMessage((l === 'fr' ? ONEPASS_FR : ONEPASS_EN)[key], params, INTL_TAG[l]);
}
