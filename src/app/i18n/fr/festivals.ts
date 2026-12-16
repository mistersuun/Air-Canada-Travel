import type { Translation } from '../catalogue';
import type { festivals as en } from '../en/festivals';

export const festivals: Translation<typeof en> = {
  'festivals.title': 'Festivals et événements',
  'festivals.recurring': 'Festivals annuels',
  'festivals.note': 'Le mois indiqué est le mois habituel. Consultez le site du festival pour les dates de cette année.',
  'festivals.dated': 'Événements à vos dates',
  'festivals.datedAll': 'Événements à venir',
  'festivals.during': 'Pendant vos dates',
  'festivals.monthUnknown': 'Mois non précisé',
  'festivals.noEvents': 'Aucun événement répertorié à vos dates.',
  'festivals.inFrench': '(en français)',
  'festivals.inEnglish': '(en anglais)',
  'festivals.more': 'Afficher {n} de plus',
  'festivals.less': 'Afficher moins',
  'festivals.newTab': '(s’ouvre dans un nouvel onglet)',
  'festivals.cat.music': 'Musique',
  'festivals.cat.film': 'Cinéma',
  'festivals.cat.arts': 'Arts',
  'festivals.cat.food': 'Gastronomie',
  'festivals.wikivoyage': 'Festivals et événements sur Wikivoyage',
  'festivals.credit.festivals': 'Festivals tirés de',
  'festivals.credit.events': 'Événements tirés de',
  'festivals.credit.date': 'Données du {date}.',
};
