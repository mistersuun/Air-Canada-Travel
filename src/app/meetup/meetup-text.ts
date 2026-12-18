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
  'meetup.sub': 'Two people, each with their own travel discount: find where and when you could both be, with the flights for each of you.', // i18n-ignore
  'meetup.how': 'No account and no server. Your side goes into a link that only the two of you open; the matching runs on each phone.', // i18n-ignore
  'meetup.back': 'Back', // i18n-ignore
  'meetup.mine': 'My side', // i18n-ignore
  'meetup.home': 'Home airport', // i18n-ignore
  'meetup.homeHint': 'Three-letter code, like YUL or LHR', // i18n-ignore
  'meetup.homeBad': 'Enter a three-letter airport code.', // i18n-ignore
  'meetup.homeNone': 'No flights from {code} in the schedules shown here, so there would be no matches.', // i18n-ignore
  'meetup.airlines': 'My discount', // i18n-ignore
  'meetup.airlinesHint': 'One airline per person: Air Canada and Air Transat flights are never combined. Starts from Settings, My discount; change it here for this search only.', // i18n-ignore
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
  'meetup.badLinkOld': 'This link was made by an older version of Meet up, where one person could use two airlines. Ask for a new link.', // i18n-ignore
  'meetup.linkError': 'Could not make the link on this device. Open Routes over a secure (https) connection and try again.', // i18n-ignore
  'meetup.why.past': 'Those dates are already past. Choose dates from today on.', // i18n-ignore
  'meetup.why.outside': 'Air Canada has not published schedules for those dates yet. Try earlier dates.', // i18n-ignore
  'meetup.why.ts': 'Air Transat flights could not be loaded, so no match can be shown. Check your connection and try again.', // i18n-ignore
  'meetup.host.you': 'Meet at {place}: only you fly', // i18n-ignore
  'meetup.host.them': 'Meet at {place}: only they fly', // i18n-ignore
  'meetup.athome': 'At home: no flight needed', // i18n-ignore
  'meetup.badReply': 'That is not a reply link for this invite.', // i18n-ignore
  'meetup.replyTitle': 'Send your reply', // i18n-ignore
  'meetup.replyHint': 'This link carries both sides, so the other person sees the same list on their phone.', // i18n-ignore
  'meetup.working': 'Looking for matches…', // i18n-ignore
  'meetup.resultsTitle': 'Where you could both go', // i18n-ignore
  'meetup.summary': 'You: {mine}. Them: {theirs}.', // i18n-ignore
  'meetup.side': '{home}, {from} to {to}', // i18n-ignore
  'meetup.showing': 'Showing {shown} of {total}', // i18n-ignore
  'meetup.none': 'No place matched. Try more days, fewer nights together, or allow a connection.', // i18n-ignore
  'meetup.truncated': 'The search stopped early to keep your phone responsive: it looked at {scanned} of {total} places, the most served first. Narrow the dates to see the rest.', // i18n-ignore
  'meetup.untimed': 'Some options only say which day or season a flight operates. They are marked and ranked after flights with times.', // i18n-ignore
  'meetup.eligibility': 'Check each airline’s employee travel site for your own eligibility. This page lists schedules only, not seats, prices or discounts.', // i18n-ignore
  'meetup.nights': '{n, plural, one {# night} other {# nights}} together', // i18n-ignore
  'meetup.range': '{start} to {end}', // i18n-ignore
  'meetup.options': '{n, plural, one {# date combination} other {# date combinations}}', // i18n-ignore
  'meetup.nonstop': 'Nonstop both ways', // i18n-ignore
  'meetup.stopsTotal': '{n, plural, one {# connection in all} other {# connections in all}}', // i18n-ignore
  'meetup.tag.day': 'Days only', // i18n-ignore
  'meetup.tag.season': 'Season only', // i18n-ignore
  'meetup.open': 'Open details for {place}', // i18n-ignore
  'meetup.detailTitle': 'Meet in {place}', // i18n-ignore
  'meetup.together': 'Together {range}', // i18n-ignore
  'meetup.you': 'You', // i18n-ignore
  'meetup.them': 'Them', // i18n-ignore
  'meetup.from2': 'From {home}', // i18n-ignore
  'meetup.there': 'There {start} to {end}', // i18n-ignore
  'meetup.going': 'Going', // i18n-ignore
  'meetup.returning': 'Coming back', // i18n-ignore
  'meetup.nonstop1': 'Nonstop', // i18n-ignore
  'meetup.connect': '{n, plural, one {# connection} other {# connections}} via {via}', // i18n-ignore
  'meetup.dayOnly': 'Flies {day} · times not published', // i18n-ignore
  'meetup.seasonOnly': 'Flies this season · days not published', // i18n-ignore
  'meetup.checkTs': 'Check airtransat.com', // i18n-ignore
  'meetup.addTrip': 'Add my side to my trips', // i18n-ignore
  'meetup.addTripAria': 'Add my side of {range} in {place} to my trips', // i18n-ignore
  'meetup.added': 'Added to your trips. Pick your flights there.', // i18n-ignore
  'meetup.addedNote': 'Creates a trip with my dates; the flights are picked on the trip.', // i18n-ignore
  'meetup.carrier.AC': 'Air Canada', // i18n-ignore
  'meetup.carrier.TS': 'Air Transat', // i18n-ignore
  'meetup.mode.aria': 'How to plan', // i18n-ignore
  'meetup.mode.both': 'Plan for both on this phone', // i18n-ignore
  'meetup.mode.link': 'Or send an invite link', // i18n-ignore
  'meetup.bothSub': 'Enter both travellers here and see where and when you could both go. Nothing is sent or encrypted: the matching runs on this phone.', // i18n-ignore
  'meetup.p1': 'Me (this phone)', // i18n-ignore
  'meetup.p1Note': 'Add to trips saves only this person’s side.', // i18n-ignore
  'meetup.p2': 'The other person', // i18n-ignore
  'meetup.name': 'Name (optional)', // i18n-ignore
  'meetup.discount': 'Discount', // i18n-ignore
  'meetup.discountHint': 'One airline per person: Air Canada and Air Transat are never mixed.', // i18n-ignore
  'meetup.when': 'Dates for both', // i18n-ignore
  'meetup.youNamed': '{name} (you)', // i18n-ignore
  'meetup.whoYou': 'you', // i18n-ignore
  'meetup.summaryBoth': '{me}: {mine}. {other}: {theirs}.', // i18n-ignore
  'meetup.editBoth': 'Change the details', // i18n-ignore
  'meetup.addedNoteBoth': 'Saves a trip for {who} only, the person holding this phone. The other person adds theirs on their own phone.', // i18n-ignore
} as const;

export type MeetKey = keyof typeof MEET_EN;

export const MEET_FR: Readonly<Record<MeetKey, string>> = {
  'meetup.title': 'Rencontre', // i18n-ignore
  'meetup.sub': `Deux personnes, chacune avec son rabais voyage${NB}: trouvez où et quand vous pourriez être au même endroit, avec les vols de chaque personne.`, // i18n-ignore
  'meetup.how': 'Aucun compte et aucun serveur. Votre côté va dans un lien que seules les deux personnes concernées ouvrent; le calcul se fait sur chaque téléphone.', // i18n-ignore
  'meetup.back': 'Retour', // i18n-ignore
  'meetup.mine': 'Mon côté', // i18n-ignore
  'meetup.home': 'Aéroport d’attache', // i18n-ignore
  'meetup.homeHint': 'Code de trois lettres, comme YUL ou LHR', // i18n-ignore
  'meetup.homeBad': 'Entrez un code d’aéroport de trois lettres.', // i18n-ignore
  'meetup.homeNone': 'Aucun vol au départ de {code} dans les horaires affichés ici; il n’y aurait donc aucune correspondance.', // i18n-ignore
  'meetup.airlines': 'Mon rabais', // i18n-ignore
  'meetup.airlinesHint': `Un seul transporteur par personne${NB}: les vols d’Air Canada et d’Air Transat ne sont jamais combinés. Point de départ${NB}: Paramètres, Mon rabais; modifiez ici pour cette recherche seulement.`, // i18n-ignore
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
  'meetup.badLinkOld': 'Ce lien a été créé par une ancienne version de Rencontre, où une personne pouvait utiliser deux transporteurs. Demandez-en un nouveau.', // i18n-ignore
  'meetup.linkError': 'Impossible de créer le lien sur cet appareil. Ouvrez Routes par une connexion sécurisée (https) et réessayez.', // i18n-ignore
  'meetup.why.past': 'Ces dates sont déjà passées. Choisissez des dates à partir d’aujourd’hui.', // i18n-ignore
  'meetup.why.outside': 'Air Canada n’a pas encore publié d’horaires pour ces dates. Essayez des dates plus rapprochées.', // i18n-ignore
  'meetup.why.ts': 'Impossible de charger les vols d’Air Transat; aucune correspondance ne peut donc être affichée. Vérifiez votre connexion et réessayez.', // i18n-ignore
  'meetup.host.you': `Rencontre à {place}${NB}: c’est vous qui voyagez`, // i18n-ignore
  'meetup.host.them': `Rencontre à {place}${NB}: c’est l’autre personne qui voyage`, // i18n-ignore
  'meetup.athome': `Sur place${NB}: aucun vol à prévoir`, // i18n-ignore
  'meetup.badReply': 'Ce n’est pas un lien de réponse pour cette invitation.', // i18n-ignore
  'meetup.replyTitle': 'Envoyez votre réponse', // i18n-ignore
  'meetup.replyHint': 'Ce lien contient les deux côtés; l’autre personne voit donc la même liste sur son téléphone.', // i18n-ignore
  'meetup.working': 'Recherche des correspondances…', // i18n-ignore
  'meetup.resultsTitle': 'Où vous pourriez aller ensemble', // i18n-ignore
  'meetup.summary': `Vous${NB}: {mine}. L’autre${NB}: {theirs}.`, // i18n-ignore
  'meetup.side': '{home}, du {from} au {to}', // i18n-ignore
  'meetup.showing': '{shown} sur {total} affichés', // i18n-ignore
  'meetup.none': 'Aucun endroit ne correspond. Essayez plus de jours, moins de nuits ensemble ou permettez une correspondance.', // i18n-ignore
  'meetup.truncated': `La recherche s’est arrêtée plus tôt pour garder votre téléphone fluide${NB}: {scanned} endroits sur {total} regardés, les plus desservis d’abord. Réduisez les dates pour voir le reste.`, // i18n-ignore
  'meetup.untimed': 'Certaines options indiquent seulement le jour ou la saison d’un vol. Elles sont marquées et classées après les vols avec heures.', // i18n-ignore
  'meetup.eligibility': 'Vérifiez le site de voyages des employés de chaque transporteur pour votre propre admissibilité. Cette page n’affiche que des horaires, pas de places, de prix ni de rabais.', // i18n-ignore
  'meetup.nights': '{n, plural, one {# nuit} other {# nuits}} sur place', // i18n-ignore
  'meetup.range': 'du {start} au {end}', // i18n-ignore
  'meetup.options': '{n, plural, one {# combinaison de dates} other {# combinaisons de dates}}', // i18n-ignore
  'meetup.nonstop': 'Direct à l’aller et au retour', // i18n-ignore
  'meetup.stopsTotal': '{n, plural, one {# correspondance en tout} other {# correspondances en tout}}', // i18n-ignore
  'meetup.tag.day': 'Jours seulement', // i18n-ignore
  'meetup.tag.season': 'Saison seulement', // i18n-ignore
  'meetup.open': 'Ouvrir les détails pour {place}', // i18n-ignore
  'meetup.detailTitle': 'Se rencontrer à {place}', // i18n-ignore
  'meetup.together': 'Ensemble {range}', // i18n-ignore
  'meetup.you': 'Vous', // i18n-ignore
  'meetup.them': 'L’autre', // i18n-ignore
  'meetup.from2': 'Depuis {home}', // i18n-ignore
  'meetup.there': 'Sur place du {start} au {end}', // i18n-ignore
  'meetup.going': 'Aller', // i18n-ignore
  'meetup.returning': 'Retour', // i18n-ignore
  'meetup.nonstop1': 'Direct', // i18n-ignore
  'meetup.connect': '{n, plural, one {# correspondance} other {# correspondances}} par {via}', // i18n-ignore
  'meetup.dayOnly': 'Vol le {day} · heures non publiées', // i18n-ignore
  'meetup.seasonOnly': 'Vol offert cette saison · jours non publiés', // i18n-ignore
  'meetup.checkTs': 'Vérifier sur airtransat.com', // i18n-ignore
  'meetup.addTrip': 'Ajouter mon côté à mes voyages', // i18n-ignore
  'meetup.addTripAria': 'Ajouter mon côté {range} à {place} à mes voyages', // i18n-ignore
  'meetup.added': 'Ajouté à vos voyages. Choisissez-y vos vols.', // i18n-ignore
  'meetup.addedNote': 'Crée un voyage avec mes dates; les vols se choisissent dans le voyage.', // i18n-ignore
  'meetup.carrier.AC': 'Air Canada', // i18n-ignore
  'meetup.carrier.TS': 'Air Transat', // i18n-ignore
  'meetup.mode.aria': 'Façon de planifier', // i18n-ignore
  'meetup.mode.both': 'Planifier pour les deux sur ce téléphone', // i18n-ignore
  'meetup.mode.link': 'Ou envoyer un lien d’invitation', // i18n-ignore
  'meetup.bothSub': `Entrez les deux voyageurs ici pour voir où et quand vous pourriez voyager ensemble. Rien n’est envoyé ni chiffré${NB}: la recherche se fait sur ce téléphone.`, // i18n-ignore
  'meetup.p1': 'Moi (ce téléphone)', // i18n-ignore
  'meetup.p1Note': 'Ajouter aux voyages n’enregistre que le côté de cette personne.', // i18n-ignore
  'meetup.p2': 'L’autre personne', // i18n-ignore
  'meetup.name': 'Nom (facultatif)', // i18n-ignore
  'meetup.discount': 'Rabais', // i18n-ignore
  'meetup.discountHint': `Une seule compagnie par personne${NB}: Air Canada et Air Transat ne sont jamais combinées.`, // i18n-ignore
  'meetup.when': 'Dates pour les deux', // i18n-ignore
  'meetup.youNamed': '{name} (vous)', // i18n-ignore
  'meetup.whoYou': 'vous', // i18n-ignore
  'meetup.summaryBoth': `{me}${NB}: {mine}. {other}${NB}: {theirs}.`, // i18n-ignore
  'meetup.editBoth': 'Modifier les détails', // i18n-ignore
  'meetup.addedNoteBoth': 'Enregistre un voyage pour {who} seulement, la personne qui tient ce téléphone. L’autre ajoute le sien sur son propre téléphone.', // i18n-ignore
};

/** The meet-up message `key` in the active language. */
export function mt(key: MeetKey, params?: MsgParams): string {
  const l = locale();
  return formatMessage((l === 'fr' ? MEET_FR : MEET_EN)[key], params, INTL_TAG[l]);
}
