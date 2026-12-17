/** A small festivals-and-events file for specs (like public/data/events/<CODE>.json). */
export const FESTIVALS_FIXTURE = {
  v: 1, code: 'TST', generatedAt: '2026-12-16T05:20:00Z', datedUntil: '2027-06-17',
  sources: [
    { id: 'wikidata', name: 'Wikidata', license: 'CC0', url: 'https://www.wikidata.org/' },
    { id: 'paris', name: 'Que faire à Paris', license: 'ODbL', url: 'https://opendata.paris.fr/explore/dataset/que-faire-a-paris-/' },
  ],
  recurring: [
    { id: 'Q1', name: { en: 'Harbour Jazz Festival', fr: 'Festival de jazz du port' }, month: 7, category: 'jazz festival', lat: 1, lng: 1, url: 'https://jazz.example/', wikipedia: null, wikipediaFr: null, source: 'wikidata' },
    { id: 'Q2', name: { en: 'Winter Lights', fr: null }, month: 1, category: 'festival', lat: 1, lng: 1, url: null, wikipedia: 'https://en.wikipedia.org/wiki/Winter_Lights', wikipediaFr: null, source: 'wikidata' },
    { id: 'Q3', name: { en: 'Film Days', fr: 'Journées du cinéma' }, month: null, category: 'film festival', lat: 1, lng: 1, url: null, wikipedia: null, wikipediaFr: null, source: 'wikidata' },
  ],
  dated: [
    { id: 'paris:1', name: { en: null, fr: 'Salon du livre' }, start: '2027-01-10', end: '2027-01-12', category: 'salon', venue: 'Grand Palais', lat: 48.8, lng: 2.3, url: 'https://www.paris.fr/evenements/1', source: 'paris' },
    { id: 'paris:2', name: { en: null, fr: 'Concert d’hiver' }, start: '2027-03-05', end: null, category: 'concert', venue: null, lat: null, lng: null, url: 'https://www.paris.fr/evenements/2', source: 'paris' },
  ],
};
