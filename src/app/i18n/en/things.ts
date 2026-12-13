import type { Messages } from '../catalogue';

/** Things to do (src/app/things): Wikivoyage listings and OpenStreetMap places, built into public/data/things. Keys start with 'things.'. */
export const things = {
  'things.title': 'Things to do',
  'things.titleIn': 'Things to do in {place}',
  'things.kinds.aria': 'Kind of place',
  'things.kind.all': 'All',
  'things.kind.see': 'See',
  'things.kind.do': 'Do',
  'things.list.aria': 'Things to do in {place}',
  'things.loading': 'Loading things to do…',
  'things.none': 'No things-to-do list for {place} yet.',
  'things.error': "Couldn't load things to do. They load once online, then work offline.",
  'things.inEnglish': '(in English)',
  'things.more': 'Show {n} more',
  'things.less': 'Show fewer',
  'things.map': 'Open in Maps',
  'things.mapFor': 'Open {name} in Maps',
  'things.site': 'Official site',
  'things.siteFor': 'Official site of {name}',
  'things.newTab': '(opens in a new tab)',
  'things.credit.from': 'From',
  'things.credit.article': 'Wikivoyage article',
  'things.credit.date': 'Data from {date}.',
  'things.credit.note': 'Descriptions are quoted from Wikivoyage contributors.',
} as const satisfies Messages;
