/** A small things-to-do file for specs. */
export const THINGS_FIXTURE = {
  v: 1, code: 'TST', asOf: '2026-12-11',
  items: [
    { kind: 'see', name: 'Old Fort', nameFr: 'Vieux fort', text: 'A stone fort.', textFr: 'Un fort de pierre.', lat: 12.5, lon: -61.25, url: 'https://fort.example/', wikidata: 'Q1', src: 'wikivoyage' },
    { kind: 'see', name: 'Church', text: 'Quiet church.', src: 'wikivoyage' },
    { kind: 'do', name: 'Boat trip', lat: 12.51, lon: -61.26, src: 'osm' },
    { kind: 'do', name: 'Zoo', url: 'http://plain.example', src: 'osm' },
  ],
  sources: [
    { name: 'Wikivoyage', lang: 'en', title: 'Testville', url: 'https://en.wikivoyage.org/wiki/Testville', revid: 4, licence: 'CC BY-SA 4.0' },
    { name: 'Wikivoyage', lang: 'fr', title: 'Testville', url: 'https://fr.wikivoyage.org/wiki/Testville', revid: 5, licence: 'CC BY-SA 4.0' },
    { name: 'OpenStreetMap', licence: 'ODbL' },
  ],
};

/** Twenty-one See and Do rows, to exercise "Show more". */
export const THINGS_BIG = {
  v: 1, code: 'BIG', asOf: '2026-12-11',
  items: Array.from({ length: 21 }, (_, i) => ({ kind: i % 3 === 0 ? 'do' : 'see', name: `Place ${i + 1}`, text: i % 2 ? `Text ${i + 1}.` : undefined, src: 'wikivoyage' })),
  sources: [{ name: 'Wikivoyage', lang: 'en', title: 'Bigville', url: 'https://en.wikivoyage.org/wiki/Bigville', licence: 'CC BY-SA 4.0' }],
};
