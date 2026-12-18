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
  'meetup.sub': 'Two people, two sets of travel benefits: find where and when you could both be, with the flights for each of you.', // i18n-ignore
  'meetup.how': 'No account and no server. Your side goes into a link that only the two of you open; the matching runs on each phone.', // i18n-ignore
  'meetup.back': 'Back', // i18n-ignore
  'meetup.mine': 'My side', // i18n-ignore
  'meetup.home': 'Home airport', // i18n-ignore
  'meetup.homeHint': 'Three-letter code, like YUL or LHR', // i18n-ignore
  'meetup.homeBad': 'Enter a three-letter airport code.', // i18n-ignore
  'meetup.homeNone': 'No flights from {code} in the schedules shown here, so there would be no matches.', // i18n-ignore
  'meetup.airlines': 'Airlines I can use', // i18n-ignore
  'meetup.airlinesHint': 'Start from Settings, My travel benefits. Change it here for this search only.', // i18n-ignore
  'meetup.from': 'Earliest I can leave', // i18n-ignore
  'meetup.to': 'Latest I can be back', // i18n-ignore
  'meetup.minNights': 'Fewest nights together', // i18n-ignore
  'meetup.maxNights': 'Most nights away', // i18n-ignore
  'meetup.stops': 'Connections', // i18n-ignore
  'meetup.stops0': 'Nonstop only', // i18n-ignore
  'meetup.stops1': 'Up to one connection', // i18n-ignore
  'meetup.datesBad': 'The last day has to be on or after the first day.', // i18n-ignore
  'meetup.windowCut': 'Only the first {n} days of a long window are searched.', // i18n-ignore
  'meetup.makeInvite': 'Make invite link', // i18n-ignore
  'meetup.findMatches': 'Find where we can meet', // i18n-ignore
  'meetup.invited': 'You were invited to meet up', // i18n-ignore
  'meetup.theirSide': 'Their side: from {home}, {from} to {to}, {airlines}.', // i18n-ignore
  'meetup.inviteTitle': 'Send this link', // i18n-ignore
  'meetup.inviteHint': 'The other person opens it, adds their side and sees the matches. They can send a reply link back so you see the same list.', // i18n-ignore
  'meetup.warn': 'Anyone with this link can read the home airport, dates and airlines in it. Send it only to the person you are meeting.', // i18n-ignore
  'meetup.share': 'Share link', // i18n-ignore
  'meetup.copy': 'Copy link', // i18n-ignore
  'meetup.shared': 'Link shared', // i18n-ignore
  'meetup.copied': 'Link copied', // i18n-ignore
  'meetup.shareFailed': 'Could not share the link. Copy it from the box.', // i18n-ignore
  'meetup.qrNote': 'Anyone who scans this code can read the home airport and dates in this link.', // i18n-ignore
  'meetup.linkBox': 'Invite link', // i18n-ignore
  'meetup.replyBox': 'Reply link', // i18n-ignore
  'meetup.havereply': 'Got a reply link back?', // i18n-ignore
  'meetup.pasteReply': 'Paste the reply link', // i18n-ignore
  'meetup.showMatches': 'Show matches', // i18n-ignore
  'meetup.editMine': 'Change my side', // i18n-ignore
  'meetup.badLink': 'This link can’t be opened. It may be cut off or changed. Ask for a new one.', // i18n-ignore
  'meetup.badReply': 'That is not a reply link for this invite.', // i18n-ignore
  'meetup.replyTitle': 'Send your reply', // i18n-ignore
  'meetup.replyHint': 'This link carries both sides, so the other person sees the same list on their phone.', // i18n-ignore
  'meetup.working': 'Looking for matches…', // i18n-ignore
  'meetup.resultsTitle': 'Where you could both go', // i18n-ignore
  'meetup.summary': 'You: {mine}. Them: {theirs}.', // i18n-ignore
  'meetup.side': '{home}, {from} to {to}', // i18n-ignore
  'meetup.showing': 'Showing {shown} of {total}', // i18n-ignore
  'meetup.count': '{n, plural, one {# place} other {# places}}', // i18n-ignore
  'meetup.none': 'No place matched. Try more days, fewer nights together, or allow a connection.', // i18n-ignore
  'meetup.truncated': 'The search stopped early to keep your phone responsive. Narrow the dates to see more.', // i18n-ignore
  'meetup.untimed': 'Some options only say which day or season a flight operates. They are marked and ranked after flights with times.', // i18n-ignore
  'meetup.eligibility': 'Check each airline’s employee travel site for your own eligibility. This page lists schedules only, not seats, prices or discounts.', // i18n-ignore
  'meetup.nights': '{n, plural, one {# night} other {# nights}} together', // i18n-ignore
  'meetup.range': '{start} to {end}', // i18n-ignore
  'meetup.options': '{n, plural, one {# date option} other {# date options}}', // i18n-ignore
  'meetup.nonstop': 'Nonstop both ways', // i18n-ignore
  'meetup.stopsTotal': '{n, plural, one {# connection in all} other {# connections in all}}', // i18n-ignore
  'meetup.tag.day': 'Days only', // i18n-ignore
  'meetup.tag.season': 'Season only', // i18n-ignore
  'meetup.tag.timed': 'Flights with times', // i18n-ignore
  'meetup.open': 'Open details for {place}', // i18n-ignore
  'meetup.detailTitle': 'Meet in {place}', // i18n-ignore
  'meetup.together': 'Together {range}', // i18n-ignore
  'meetup.you': 'You', // i18n-ignore
  'meetup.them': 'Them', // i18n-ignore
  'meetup.from2': 'From {home}', // i18n-ignore
  'meetup.there': 'There {start} to {end}', // i18n-ignore
  'meetup.going': 'Going', // i18n-ignore
  'meetup.returning': 'Coming back', // i18n-ignore
  'meetup.leg': '{flight} · {from} {dep} → {to} {arr}', // i18n-ignore
  'meetup.legNext': '{day}', // i18n-ignore
  'meetup.nonstop1': 'Nonstop', // i18n-ignore
  'meetup.connect': '{n, plural, one {# connection} other {# connections}} via {via}', // i18n-ignore
  'meetup.dayOnly': 'Flies {day} · times not published', // i18n-ignore
  'meetup.seasonOnly': 'Flies this season · days not published', // i18n-ignore
  'meetup.on': 'Leaves {date}', // i18n-ignore
  'meetup.arrives': 'Arrives {date}', // i18n-ignore
  'meetup.checkTs': 'Check airtransat.com', // i18n-ignore
  'meetup.addTrip': 'Add my side to my trips', // i18n-ignore
  'meetup.addTripAria': 'Add my side of {range} in {place} to my trips', // i18n-ignore
  'meetup.added': 'Added to your trips. Pick your flights there.', // i18n-ignore
  'meetup.addedNote': 'Creates a trip with my dates; the flights are picked on the trip.', // i18n-ignore
  'meetup.carrier.AC': 'Air Canada', // i18n-ignore
  'meetup.carrier.TS': 'Air Transat', // i18n-ignore
  'meetup.moreDates': 'Other dates for {place}', // i18n-ignore
} as const;

export type MeetKey = keyof typeof MEET_EN;

export const MEET_FR: Readonly<Record<MeetKey, string>> = {
  'meetup.title': 'Rencontre', // i18n-ignore
  'meetup.sub': `Deux personnes, deux avantages voyage${NB}: trouvez où et quand vous pourriez être au même endroit, avec les vols de chacune.`, // i18n-ignore
  'meetup.how': 'Aucun compte et aucun serveur. Votre côté va dans un lien que seules vous deux ouvrez; le calcul se fait sur chaque téléphone.', // i18n-ignore
  'meetup.back': 'Retour', // i18n-ignore
  'meetup.mine': 'Mon côté', // i18n-ignore
  'meetup.home': 'Aéroport d’attache', // i18n-ignore
  'meetup.homeHint': 'Code de trois lettres, comme YUL ou LHR', // i18n-ignore
  'meetup.homeBad': 'Entrez un code d’aéroport de trois lettres.', // i18n-ignore
  'meetup.homeNone': 'Aucun vol au départ de {code} dans les horaires affichés ici; il n’y aurait donc aucune correspondance.', // i18n-ignore
  'meetup.airlines': 'Transporteurs que je peux utiliser', // i18n-ignore
  'meetup.airlinesHint': 'Point de départ : Paramètres, Mes avantages voyage. Modifiez ici pour cette recherche seulement.', // i18n-ignore
  'meetup.from': 'Départ au plus tôt', // i18n-ignore
  'meetup.to': 'Retour au plus tard', // i18n-ignore
  'meetup.minNights': 'Nuits ensemble au minimum', // i18n-ignore
  'meetup.maxNights': 'Nuits d’absence au maximum', // i18n-ignore
  'meetup.stops': 'Correspondances', // i18n-ignore
  'meetup.stops0': 'Vols directs seulement', // i18n-ignore
  'meetup.stops1': 'Jusqu’à une correspondance', // i18n-ignore
  'meetup.datesBad': 'Le dernier jour doit être le même jour que le premier ou après.', // i18n-ignore
  'meetup.windowCut': 'Seuls les {n} premiers jours d’une longue période sont recherchés.', // i18n-ignore
  'meetup.makeInvite': 'Créer le lien d’invitation', // i18n-ignore
  'meetup.findMatches': 'Trouver où nous rencontrer', // i18n-ignore
  'meetup.invited': 'On vous invite à une rencontre', // i18n-ignore
  'meetup.theirSide': `Son côté${NB}: depuis {home}, du {from} au {to}, {airlines}.`, // i18n-ignore
  'meetup.inviteTitle': 'Envoyez ce lien', // i18n-ignore
  'meetup.inviteHint': 'L’autre personne l’ouvre, ajoute son côté et voit les correspondances. Elle peut renvoyer un lien de réponse pour que vous voyiez la même liste.', // i18n-ignore
  'meetup.warn': 'Toute personne qui a ce lien peut lire l’aéroport d’attache, les dates et les transporteurs qu’il contient. Ne l’envoyez qu’à la personne que vous rencontrez.', // i18n-ignore
  'meetup.share': 'Partager le lien', // i18n-ignore
  'meetup.copy': 'Copier le lien', // i18n-ignore
  'meetup.shared': 'Lien partagé', // i18n-ignore
  'meetup.copied': 'Lien copié', // i18n-ignore
  'meetup.shareFailed': 'Impossible de partager le lien. Copiez-le depuis la zone.', // i18n-ignore
  'meetup.qrNote': 'Toute personne qui balaie ce code peut lire l’aéroport d’attache et les dates de ce lien.', // i18n-ignore
  'meetup.linkBox': 'Lien d’invitation', // i18n-ignore
  'meetup.replyBox': 'Lien de réponse', // i18n-ignore
  'meetup.havereply': 'Vous avez reçu un lien de réponse?', // i18n-ignore
  'meetup.pasteReply': 'Collez le lien de réponse', // i18n-ignore
  'meetup.showMatches': 'Voir les correspondances', // i18n-ignore
  'meetup.editMine': 'Modifier mon côté', // i18n-ignore
  'meetup.badLink': 'Ce lien ne peut pas être ouvert. Il est peut-être coupé ou modifié. Demandez-en un nouveau.', // i18n-ignore
  'meetup.badReply': 'Ce n’est pas un lien de réponse pour cette invitation.', // i18n-ignore
  'meetup.replyTitle': 'Envoyez votre réponse', // i18n-ignore
  'meetup.replyHint': 'Ce lien contient les deux côtés; l’autre personne voit donc la même liste sur son téléphone.', // i18n-ignore
  'meetup.working': 'Recherche des correspondances…', // i18n-ignore
  'meetup.resultsTitle': 'Où vous pourriez aller toutes les deux', // i18n-ignore
  'meetup.summary': `Vous${NB}: {mine}. L’autre${NB}: {theirs}.`, // i18n-ignore
  'meetup.side': '{home}, du {from} au {to}', // i18n-ignore
  'meetup.showing': '{shown} sur {total} affichés', // i18n-ignore
  'meetup.count': '{n, plural, one {# endroit} other {# endroits}}', // i18n-ignore
  'meetup.none': 'Aucun endroit ne correspond. Essayez plus de jours, moins de nuits ensemble ou permettez une correspondance.', // i18n-ignore
  'meetup.truncated': 'La recherche s’est arrêtée plus tôt pour garder votre téléphone fluide. Réduisez les dates pour en voir plus.', // i18n-ignore
  'meetup.untimed': 'Certaines options indiquent seulement le jour ou la saison d’un vol. Elles sont marquées et classées après les vols avec heures.', // i18n-ignore
  'meetup.eligibility': 'Vérifiez le site de voyages des employés de chaque transporteur pour votre propre admissibilité. Cette page n’affiche que des horaires, pas de places, de prix ni de rabais.', // i18n-ignore
  'meetup.nights': '{n, plural, one {# nuit} other {# nuits}} ensemble', // i18n-ignore
  'meetup.range': 'du {start} au {end}', // i18n-ignore
  'meetup.options': '{n, plural, one {# option de dates} other {# options de dates}}', // i18n-ignore
  'meetup.nonstop': 'Direct à l’aller et au retour', // i18n-ignore
  'meetup.stopsTotal': '{n, plural, one {# correspondance en tout} other {# correspondances en tout}}', // i18n-ignore
  'meetup.tag.day': 'Jours seulement', // i18n-ignore
  'meetup.tag.season': 'Saison seulement', // i18n-ignore
  'meetup.tag.timed': 'Vols avec heures', // i18n-ignore
  'meetup.open': 'Ouvrir les détails pour {place}', // i18n-ignore
  'meetup.detailTitle': 'Se rencontrer à {place}', // i18n-ignore
  'meetup.together': 'Ensemble {range}', // i18n-ignore
  'meetup.you': 'Vous', // i18n-ignore
  'meetup.them': 'L’autre', // i18n-ignore
  'meetup.from2': 'Depuis {home}', // i18n-ignore
  'meetup.there': 'Sur place du {start} au {end}', // i18n-ignore
  'meetup.going': 'Aller', // i18n-ignore
  'meetup.returning': 'Retour', // i18n-ignore
  'meetup.leg': '{flight} · {from} {dep} → {to} {arr}', // i18n-ignore
  'meetup.legNext': '{day}', // i18n-ignore
  'meetup.nonstop1': 'Direct', // i18n-ignore
  'meetup.connect': '{n, plural, one {# correspondance} other {# correspondances}} par {via}', // i18n-ignore
  'meetup.dayOnly': 'Vol le {day} · heures non publiées', // i18n-ignore
  'meetup.seasonOnly': 'Vol offert cette saison · jours non publiés', // i18n-ignore
  'meetup.on': 'Départ le {date}', // i18n-ignore
  'meetup.arrives': 'Arrivée le {date}', // i18n-ignore
  'meetup.checkTs': 'Vérifier sur airtransat.com', // i18n-ignore
  'meetup.addTrip': 'Ajouter mon côté à mes voyages', // i18n-ignore
  'meetup.addTripAria': 'Ajouter mon côté {range} à {place} à mes voyages', // i18n-ignore
  'meetup.added': 'Ajouté à vos voyages. Choisissez-y vos vols.', // i18n-ignore
  'meetup.addedNote': 'Crée un voyage avec mes dates; les vols se choisissent dans le voyage.', // i18n-ignore
  'meetup.carrier.AC': 'Air Canada', // i18n-ignore
  'meetup.carrier.TS': 'Air Transat', // i18n-ignore
  'meetup.moreDates': 'Autres dates pour {place}', // i18n-ignore
};

/** The meet-up message `key` in the active language. */
export function mt(key: MeetKey, params?: MsgParams): string {
  const l = locale();
  return formatMessage((l === 'fr' ? MEET_FR : MEET_EN)[key], params, INTL_TAG[l]);
}
