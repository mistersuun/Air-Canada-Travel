import type { Translation } from '../catalogue';
import type { things as en } from '../en/things';

export const things: Translation<typeof en> = {
  'things.title': 'À voir et à faire',
  'things.titleIn': 'À voir et à faire à {place}',
  'things.kinds.aria': 'Type de lieu',
  'things.kind.all': 'Tout',
  'things.kind.see': 'À voir',
  'things.kind.do': 'À faire',
  'things.list.aria': 'À voir et à faire à {place}',
  'things.loading': 'Chargement des activités…',
  'things.none': "Aucune liste d'activités pour {place} pour l'instant.",
  'things.error': "Impossible de charger les activités. Elles se chargent une fois en ligne, puis fonctionnent hors ligne.",
  'things.inEnglish': '(en anglais)',
  'things.more': 'Afficher {n} de plus',
  'things.less': 'Afficher moins',
  'things.map': 'Ouvrir dans Cartes',
  'things.mapFor': 'Ouvrir {name} dans Cartes',
  'things.site': 'Site officiel',
  'things.siteFor': 'Site officiel\u00a0: {name}',
  'things.newTab': "(s'ouvre dans un nouvel onglet)",
  'things.credit.from': 'Source :',
  'things.credit.article': 'article Wikivoyage',
  'things.credit.date': 'Données du {date}.',
  'things.credit.note': 'Les descriptions sont citées des contributeurs de Wikivoyage.',
};
