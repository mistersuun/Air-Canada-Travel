/**
 * Meet-up text. Kept out of the main catalogues (i18n/en, i18n/fr) so the optional feature adds nothing to the
 * initial bundle: only the lazy meet-up chunk imports this file (same approach as planner/transat-text.ts).
 * Rules as docs/i18n.md: fr-CA typography (no-break space before ':' and '?', « » quotes, ’ apostrophes).
 */
import { INTL_TAG, locale } from '../i18n/locale';
import { formatMessage, type MsgParams } from '../i18n/message-format';

const NB = '\u00a0';

export const MEET_EN = {
  'meetup.title': 'Meet up', // i18n-ignore
  'meetup.sub': 'Pick two airports and airlines to see where you both fly.', // i18n-ignore
  'meetup.back': 'Back', // i18n-ignore
  'meetup.you': 'You', // i18n-ignore
  'meetup.them': 'Them', // i18n-ignore
  'meetup.themShort': 'Them', // i18n-ignore
  'meetup.whoYou': 'you', // i18n-ignore
  'meetup.homeAria': '{who}: home airport', // i18n-ignore
  'meetup.airlineAria': '{who}: airline', // i18n-ignore
  'meetup.homeBad': 'Enter a three-letter airport code, like YUL.', // i18n-ignore
  'meetup.homeNone': 'No flights from {code} in the schedules shown here.', // i18n-ignore
  'meetup.homeNeed': 'Enter both airports to see where you both fly.', // i18n-ignore
  'meetup.carrier.AC': 'Air Canada', // i18n-ignore
  'meetup.carrier.TS': 'Air Transat', // i18n-ignore
  'meetup.dates': 'Dates (optional)', // i18n-ignore
  'meetup.from': 'From', // i18n-ignore
  'meetup.to': 'To', // i18n-ignore
  'meetup.datesDefault': 'Next {n} days, or as far as the schedules go.', // i18n-ignore
  'meetup.datesReset': 'Next {n} days', // i18n-ignore
  'meetup.datesBad': 'The last day has to be on or after the first day.', // i18n-ignore
  'meetup.windowCut': 'Only the first {n} days are searched.', // i18n-ignore
  'meetup.more': 'More options', // i18n-ignore
  'meetup.names': 'Names', // i18n-ignore
  'meetup.name': 'Name (optional)', // i18n-ignore
  'meetup.minNights': 'Fewest nights together', // i18n-ignore
  'meetup.maxNights': 'Most nights away', // i18n-ignore
  'meetup.stops': 'Connections', // i18n-ignore
  'meetup.stops0': 'Nonstop only', // i18n-ignore
  'meetup.stops1': 'Up to one connection', // i18n-ignore
  'meetup.linkTitle': 'Share by link', // i18n-ignore
  'meetup.linkHint': 'Send your side in a link instead of typing both. It stays on the two phones.', // i18n-ignore
  'meetup.makeInvite': 'Make invite link', // i18n-ignore
  'meetup.makeReply': 'Make reply link', // i18n-ignore
  'meetup.invited': 'Opened from an invite: their side is filled in from the link.', // i18n-ignore
  'meetup.warn': 'Anyone with this link can read the airport, dates and airline in it. Send it only to the person you are meeting.', // i18n-ignore
  'meetup.share': 'Share link', // i18n-ignore
  'meetup.copy': 'Copy link', // i18n-ignore
  'meetup.shared': 'Link shared', // i18n-ignore
  'meetup.copied': 'Link copied', // i18n-ignore
  'meetup.shareFailed': 'Could not share the link. Copy it from the box.', // i18n-ignore
  'meetup.qrNote': 'Anyone who scans this code can read the airport and dates in this link.', // i18n-ignore
  'meetup.linkBox': 'Invite link', // i18n-ignore
  'meetup.replyBox': 'Reply link', // i18n-ignore
  'meetup.pasteReply': 'Paste a reply link', // i18n-ignore
  'meetup.showMatches': 'Use it', // i18n-ignore
  'meetup.badReply': 'That is not a reply link.', // i18n-ignore
  'meetup.badLink': 'This link can’t be opened. It may be cut off or changed. Ask for a new one.', // i18n-ignore
  'meetup.badLinkOld': 'This link was made by an older version of Meet up, where one person could use two airlines. Ask for a new link.', // i18n-ignore
  'meetup.linkError': 'Could not make the link on this device. Open Routes over a secure (https) connection and try again.', // i18n-ignore
  'meetup.working': 'Looking…', // i18n-ignore
  'meetup.count': '{n, plural, one {# place} other {# places}} you both fly to', // i18n-ignore
  'meetup.none': 'No place in common. Try other airports, or allow a connection.', // i18n-ignore
  'meetup.why.past': 'Those dates are already past. Choose dates from today on.', // i18n-ignore
  'meetup.why.outside': 'Air Canada has not published schedules for those dates yet. Try earlier dates.', // i18n-ignore
  'meetup.why.ts': 'Air Transat flights could not be loaded. Check your connection and try again.', // i18n-ignore
  'meetup.truncated': 'Stopped early to keep your phone responsive: {scanned} of {total} places looked at. Narrow the dates to see the rest.', // i18n-ignore
  'meetup.foot': 'Schedules only: no seats, prices or discounts.', // i18n-ignore
  'meetup.line': '{who} · {airline} · {what}', // i18n-ignore
  'meetup.daily': 'daily', // i18n-ignore
  'meetup.pat.nonstop': '{days} nonstop', // i18n-ignore
  'meetup.pat.conn': '{days}, {n, plural, one {# connection} other {# connections}}', // i18n-ignore
  'meetup.line.season': 'season only, days not published', // i18n-ignore
  'meetup.line.none': 'no flights on these dates', // i18n-ignore
  'meetup.line.home': 'lives here, no flight needed', // i18n-ignore
  'meetup.tag.both': '{n, plural, one {# shared day} other {# shared days}}', // i18n-ignore
  'meetup.tag.check': 'Days to check', // i18n-ignore
  'meetup.tag.apart': 'No shared day', // i18n-ignore
  'meetup.tag.none': 'Not on these dates', // i18n-ignore
  'meetup.stripRange': '{start} to {end}', // i18n-ignore
  'meetup.stripAria': 'Days {start} to {end}. Top row: {you}. Bottom row: {them}. A filled dot is a day that person flies. A shaded day is a day you both fly.', // i18n-ignore
  'meetup.cardAria': '{place}. {you}. {them}. {tag}. {strip} Open details.', // i18n-ignore
  'meetup.detailTitle': 'Meet in {place}', // i18n-ignore
  'meetup.host.you': 'Meet at {place}: only you fly', // i18n-ignore
  'meetup.host.them': 'Meet at {place}: only they fly', // i18n-ignore
  'meetup.athome': 'At home: no flight needed', // i18n-ignore
  'meetup.together': 'Together {range}', // i18n-ignore
  'meetup.nights': '{n, plural, one {# night} other {# nights}}', // i18n-ignore
  'meetup.range': '{start} to {end}', // i18n-ignore
  'meetup.from2': 'From {home}', // i18n-ignore
  'meetup.there': 'There {start} to {end}', // i18n-ignore
  'meetup.going': 'Going', // i18n-ignore
  'meetup.returning': 'Coming back', // i18n-ignore
  'meetup.noStay': 'No stay of {n} nights or more fits both. Each person’s flights:', // i18n-ignore
  'meetup.nonstop1': 'Nonstop', // i18n-ignore
  'meetup.connect': '{n, plural, one {# connection} other {# connections}} via {via}', // i18n-ignore
  'meetup.dayOnly': 'Flies {day} · times not published', // i18n-ignore
  'meetup.seasonOnly': 'Days not published', // i18n-ignore
  'meetup.checkTs': 'Check airtransat.com', // i18n-ignore
  'meetup.compare': 'Compare airlines', // i18n-ignore
  'meetup.addTrip': 'Add my side to my trips', // i18n-ignore
  'meetup.addTripAria': 'Add my side of {range} in {place} to my trips', // i18n-ignore
  'meetup.added': 'Added to your trips. Pick your flights there.', // i18n-ignore
  'meetup.addedNote': 'Saves a trip for {who} only. The other person adds theirs on their own phone.', // i18n-ignore
} as const;

export type MeetKey = keyof typeof MEET_EN;

export const MEET_FR: Readonly<Record<MeetKey, string>> = {
  'meetup.title': 'Rencontre', // i18n-ignore
  'meetup.sub': 'Choisissez deux aéroports et deux transporteurs pour voir où vous voyagez tous les deux.', // i18n-ignore
  'meetup.back': 'Retour', // i18n-ignore
  'meetup.you': 'Vous', // i18n-ignore
  'meetup.them': 'L’autre', // i18n-ignore
  'meetup.themShort': 'Autre', // i18n-ignore
  'meetup.whoYou': 'vous', // i18n-ignore
  'meetup.homeAria': `{who}${NB}: aéroport d’attache`, // i18n-ignore
  'meetup.airlineAria': `{who}${NB}: transporteur`, // i18n-ignore
  'meetup.homeBad': 'Entrez un code d’aéroport de trois lettres, comme YUL.', // i18n-ignore
  'meetup.homeNone': 'Aucun vol au départ de {code} dans les horaires affichés ici.', // i18n-ignore
  'meetup.homeNeed': 'Entrez les deux aéroports pour voir où vous voyagez tous les deux.', // i18n-ignore
  'meetup.carrier.AC': 'Air Canada', // i18n-ignore
  'meetup.carrier.TS': 'Air Transat', // i18n-ignore
  'meetup.dates': 'Dates (facultatif)', // i18n-ignore
  'meetup.from': 'Du', // i18n-ignore
  'meetup.to': 'Au', // i18n-ignore
  'meetup.datesDefault': 'Les {n} prochains jours, ou aussi loin que vont les horaires.', // i18n-ignore
  'meetup.datesReset': 'Les {n} prochains jours', // i18n-ignore
  'meetup.datesBad': 'Le dernier jour doit être le même jour que le premier ou après.', // i18n-ignore
  'meetup.windowCut': 'Seuls les {n} premiers jours sont recherchés.', // i18n-ignore
  'meetup.more': 'Plus d’options', // i18n-ignore
  'meetup.names': 'Noms', // i18n-ignore
  'meetup.name': 'Nom (facultatif)', // i18n-ignore
  'meetup.minNights': 'Nuits ensemble au minimum', // i18n-ignore
  'meetup.maxNights': 'Nuits d’absence au maximum', // i18n-ignore
  'meetup.stops': 'Correspondances', // i18n-ignore
  'meetup.stops0': 'Vols directs seulement', // i18n-ignore
  'meetup.stops1': 'Jusqu’à une correspondance', // i18n-ignore
  'meetup.linkTitle': 'Partager par lien', // i18n-ignore
  'meetup.linkHint': 'Envoyez votre côté dans un lien au lieu de saisir les deux. Il reste sur les deux téléphones.', // i18n-ignore
  'meetup.makeInvite': 'Créer le lien d’invitation', // i18n-ignore
  'meetup.makeReply': 'Créer le lien de réponse', // i18n-ignore
  'meetup.invited': `Ouvert depuis une invitation${NB}: son côté est rempli à partir du lien.`, // i18n-ignore
  'meetup.warn': 'Toute personne qui a ce lien peut lire l’aéroport, les dates et le transporteur qu’il contient. Ne l’envoyez qu’à la personne que vous rencontrez.', // i18n-ignore
  'meetup.share': 'Partager le lien', // i18n-ignore
  'meetup.copy': 'Copier le lien', // i18n-ignore
  'meetup.shared': 'Lien partagé', // i18n-ignore
  'meetup.copied': 'Lien copié', // i18n-ignore
  'meetup.shareFailed': 'Impossible de partager le lien. Copiez-le depuis la zone.', // i18n-ignore
  'meetup.qrNote': 'Toute personne qui balaie ce code peut lire l’aéroport et les dates de ce lien.', // i18n-ignore
  'meetup.linkBox': 'Lien d’invitation', // i18n-ignore
  'meetup.replyBox': 'Lien de réponse', // i18n-ignore
  'meetup.pasteReply': 'Collez un lien de réponse', // i18n-ignore
  'meetup.showMatches': 'Utiliser', // i18n-ignore
  'meetup.badReply': 'Ce n’est pas un lien de réponse.', // i18n-ignore
  'meetup.badLink': 'Ce lien ne peut pas être ouvert. Il est peut-être coupé ou modifié. Demandez-en un nouveau.', // i18n-ignore
  'meetup.badLinkOld': 'Ce lien a été créé par une ancienne version de Rencontre, où une personne pouvait utiliser deux transporteurs. Demandez-en un nouveau.', // i18n-ignore
  'meetup.linkError': 'Impossible de créer le lien sur cet appareil. Ouvrez Routes par une connexion sécurisée (https) et réessayez.', // i18n-ignore
  'meetup.working': 'Recherche…', // i18n-ignore
  'meetup.count': '{n, plural, one {# endroit} other {# endroits}} où vous allez tous les deux', // i18n-ignore
  'meetup.none': 'Aucun endroit en commun. Essayez d’autres aéroports ou permettez une correspondance.', // i18n-ignore
  'meetup.why.past': 'Ces dates sont déjà passées. Choisissez des dates à partir d’aujourd’hui.', // i18n-ignore
  'meetup.why.outside': 'Air Canada n’a pas encore publié d’horaires pour ces dates. Essayez des dates plus rapprochées.', // i18n-ignore
  'meetup.why.ts': 'Impossible de charger les vols d’Air Transat. Vérifiez votre connexion et réessayez.', // i18n-ignore
  'meetup.truncated': `Recherche arrêtée plus tôt pour garder votre téléphone fluide${NB}: {scanned} endroits sur {total} regardés. Réduisez les dates pour voir le reste.`, // i18n-ignore
  'meetup.foot': `Horaires seulement${NB}: pas de places, de prix ni de rabais.`, // i18n-ignore
  'meetup.line': '{who} · {airline} · {what}', // i18n-ignore
  'meetup.daily': 'tous les jours', // i18n-ignore
  'meetup.pat.nonstop': '{days}, direct', // i18n-ignore
  'meetup.pat.conn': '{days}, {n, plural, one {# correspondance} other {# correspondances}}', // i18n-ignore
  'meetup.line.season': 'saison seulement, jours non publiés', // i18n-ignore
  'meetup.line.none': 'aucun vol à ces dates', // i18n-ignore
  'meetup.line.home': 'habite sur place, aucun vol à prévoir', // i18n-ignore
  'meetup.tag.both': '{n, plural, one {# jour en commun} other {# jours en commun}}', // i18n-ignore
  'meetup.tag.check': 'Jours à vérifier', // i18n-ignore
  'meetup.tag.apart': 'Aucun jour en commun', // i18n-ignore
  'meetup.tag.none': 'Pas à ces dates', // i18n-ignore
  'meetup.stripRange': 'du {start} au {end}', // i18n-ignore
  'meetup.stripAria': 'Jours du {start} au {end}. Rangée du haut : {you}. Rangée du bas : {them}. Un point plein est un jour où la personne voyage. Un jour ombré est un jour où vous voyagez tous les deux.', // i18n-ignore
  'meetup.cardAria': '{place}. {you}. {them}. {tag}. {strip} Ouvrir les détails.', // i18n-ignore
  'meetup.detailTitle': 'Se rencontrer à {place}', // i18n-ignore
  'meetup.host.you': `Rencontre à {place}${NB}: c’est vous qui voyagez`, // i18n-ignore
  'meetup.host.them': `Rencontre à {place}${NB}: c’est l’autre personne qui voyage`, // i18n-ignore
  'meetup.athome': `Sur place${NB}: aucun vol à prévoir`, // i18n-ignore
  'meetup.together': 'Ensemble {range}', // i18n-ignore
  'meetup.nights': '{n, plural, one {# nuit} other {# nuits}}', // i18n-ignore
  'meetup.range': 'du {start} au {end}', // i18n-ignore
  'meetup.from2': 'Depuis {home}', // i18n-ignore
  'meetup.there': 'Sur place du {start} au {end}', // i18n-ignore
  'meetup.going': 'Aller', // i18n-ignore
  'meetup.returning': 'Retour', // i18n-ignore
  'meetup.noStay': `Aucun séjour de {n} nuits ou plus ne convient aux deux. Les vols de chaque personne${NB}:`, // i18n-ignore
  'meetup.nonstop1': 'Direct', // i18n-ignore
  'meetup.connect': '{n, plural, one {# correspondance} other {# correspondances}} par {via}', // i18n-ignore
  'meetup.dayOnly': 'Vol le {day} · heures non publiées', // i18n-ignore
  'meetup.seasonOnly': 'Jours non publiés', // i18n-ignore
  'meetup.checkTs': 'Vérifier sur airtransat.com', // i18n-ignore
  'meetup.compare': 'Comparer les transporteurs', // i18n-ignore
  'meetup.addTrip': 'Ajouter mon côté à mes voyages', // i18n-ignore
  'meetup.addTripAria': 'Ajouter mon côté {range} à {place} à mes voyages', // i18n-ignore
  'meetup.added': 'Ajouté à vos voyages. Choisissez-y vos vols.', // i18n-ignore
  'meetup.addedNote': 'Enregistre un voyage pour {who} seulement. L’autre personne ajoute le sien sur son propre téléphone.', // i18n-ignore
};

/** The meet-up message `key` in the active language. */
export function mt(key: MeetKey, params?: MsgParams): string {
  const l = locale();
  return formatMessage((l === 'fr' ? MEET_FR : MEET_EN)[key], params, INTL_TAG[l]);
}
