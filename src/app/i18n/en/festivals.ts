import type { Messages } from '../catalogue';

/** Festivals and events (src/app/festivals): Wikidata festivals and Que faire à Paris events, built into public/data/events. Keys start with 'festivals.'. */
export const festivals = {
  'festivals.title': 'Festivals & events',
  'festivals.recurring': 'Annual festivals',
  'festivals.note': 'The month is the usual one. Check the festival site for this year’s dates.',
  'festivals.dated': 'Events on your dates',
  'festivals.datedAll': 'Upcoming events',
  'festivals.sameMonth': 'Same month as your dates',
  'festivals.monthUnknown': 'Month not listed',
  'festivals.noEvents': 'No listed events on your dates.',
  'festivals.listedUntil': 'Events are listed up to {date}.',
  'festivals.titlesFrench': 'Titles are in French.',
  'festivals.titlesEnglish': 'Some names are in English.',
  'festivals.more': 'Show {n} more',
  'festivals.less': 'Show fewer',
  'festivals.newTab': '(opens in a new tab)',
  'festivals.cat.music': 'Music',
  'festivals.cat.film': 'Film',
  'festivals.cat.arts': 'Arts',
  'festivals.cat.food': 'Food',
  'festivals.wikivoyage': 'Festivals and events on Wikivoyage',
  'festivals.credit.festivals': 'Festivals from',
  'festivals.credit.events': 'Events: Ville de Paris,',
  'festivals.credit.odbl': 'Open Database License (ODbL)',
  'festivals.credit.share': 'This extract is shared under the same licence.',
  'festivals.credit.date': 'Data from {date}.',
} as const satisfies Messages;
