import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { resetScheduleSource, setScheduleSource } from '../../data/schedule-index';
import { CITIES_FETCH } from '../../places/city-index.service';
import { GROUND_FETCH } from '../../places/ground-timetable.service';
import { setLocale } from '../../i18n/locale';
import { reachGateways } from '../../places/reach';
import { installPartners, type PartnerRow } from '../../planner/partners';
import { PARTNERS_FETCH } from '../../planner/partners.service';
import { FIXTURE_CITIES_FILE } from '../../places/testing/cities-fixture';
import { FIXTURE_GROUND_FILE } from '../../places/testing/ground-fixture';
import { decodeGround, setGroundTimetables } from '../../places/timetable';
import { NOW } from '../../state/app-state.service';
import { PREFS_STORAGE } from '../../state/prefs.service';
import { MemoryStorage } from '../../state/testing';
import { TRIPS_STORAGE } from '../../trips/storage';
import { SEVILLE_META, SEVILLE_PLACE, SEVILLE_ROUTES } from '../../trips/testing/seville-fixture';
import { TripsService } from '../../trips/trips.service';
import { toUtcMs } from '../../utils/time';
import { GatewayPage } from './gateway.page';
import {
  arrivalLine, backupItineraries, dayLabel, gatewayRow, groundDetail, groundTimetableLines, groundTitle, lastTrainWarning, partOfDay,
  readReachParams,
  reachQueryParams, startTripFromGateway,
} from './reach-model';
import { ReachPage } from './reach.page';

const NOW_MS = toUtcMs('2026-10-01', '09:41', 'America/Toronto');
const CONNECT = Object.freeze({ minConnect: 60 });
const PARAMS = readReachParams({ dep: '2026-10-08', home: '2026-10-13T22:00' }, '2026-10-01', 'YUL');
const reach = (over = {}) => reachGateways({
  place: SEVILLE_PLACE, hub: 'YUL', dateKey: '2026-10-08', includeOtherHubs: false, sort: 'onward', connect: CONNECT, ...over,
});

/** Emirates into Seychelles: the one place in cities fixture with no Air Canada airport within 900 km. */
const EK705: PartnerRow = {
  carrier: 'EK', carrierName: 'Emirates', alliance: 'none', no: 'EK705', from: 'DXB', to: 'SEZ', days: '123456', dep: '02:40', arr: '07:05', arrDay: 0,
  source: { name: 'FlightStats', url: 'https://www.flightstats.com/v2/flight-tracker/EK/705' }, checked: '2026-10-01', confidence: 'medium',
};

/** The same from London: the fixture's AC864 / AC866 land there overnight, so the route finder reaches Victoria. */
const BA2063: PartnerRow = { ...EK705, carrier: 'BA', carrierName: 'British Airways', no: 'BA2063', from: 'LHR', dep: '21:30', arr: '10:00', arrDay: 1 };

beforeEach(() => setScheduleSource(SEVILLE_ROUTES, SEVILLE_META));
afterEach(() => {
  installPartners(null);
  resetScheduleSource();
  setGroundTimetables(null);
});

describe('reach model', () => {
  it('reads the URL with defaults: a week out, home 5 days later at 22:00, the global hub', () => {
    expect(readReachParams({}, '2026-10-01', 'YYZ')).toEqual({
      dep: '2026-10-08', home: { dateKey: '2026-10-13', hhmm: '22:00' }, sort: 'onward', hubs: false, hub: 'YYZ',
    });
    const p = readReachParams({ dep: '2026-10-08', home: '2026-10-12T18:30', sort: 'flights', hubs: '1', hub: 'YVR' }, '2026-10-01', 'YUL');
    expect(p).toEqual({ dep: '2026-10-08', home: { dateKey: '2026-10-12', hhmm: '18:30' }, sort: 'flights', hubs: true, hub: 'YVR' });
    // Garbage and a home before the departure fall back.
    const bad = readReachParams({ dep: 'nope', home: '2026-09-01T10:00', hub: 'XXX' }, '2026-10-01', 'YUL');
    expect(bad.dep).toBe('2026-10-08');
    expect(bad.home).toEqual({ dateKey: '2026-10-13', hhmm: '22:00' });
    expect(bad.hub).toBe('YUL');
    expect(reachQueryParams(p)).toEqual({ dep: '2026-10-08', home: '2026-10-12T18:30', sort: 'flights', hubs: '1', hub: 'YVR' });
  });

  it('gateway rows: flights that day, the ground estimate, and a greyed row with the next date', () => {
    const { gateways } = reach();
    const rows = gateways.map(g => gatewayRow(g, '2026-10-08'));
    const mad = rows.find(r => r.code === 'MAD')!;
    expect(mad.flight).toBe('AC834 17:55 · 1 flight that day');
    expect(mad.ground).toBe('Train about 2h40');
    expect(mad.provenance).toBe('estimated');
    expect(mad.standby).toBeNull();
    expect(rows.find(r => r.code === 'LIS')!.flight).toBe('AC812 21:45 · 1 flight that day');
    const opo = rows.find(r => r.code === 'OPO')!;
    expect(opo.flight).toBeNull();
    expect(opo.idle).toBe('Not found in our schedule data Thu Oct 8 · next Fri Oct 9');
    // Never "no flights" or "cancelled".
    expect(rows.map(r => `${r.flight} ${r.idle}`).join(' ')).not.toMatch(/no flights|cancel/i);
  });

  it('via-hub itineraries say how many standby legs they take', () => {
    const lis = reach({ includeOtherHubs: true }).gateways.find(g => g.code === 'LIS')!;
    expect(gatewayRow(lis, '2026-10-08').standby).toMatch(/^\+\d+ via Toronto · 2 standby legs$/);
    // From YYZ, OPO is reached only via Montréal.
    const opo = reachGateways({
      place: SEVILLE_PLACE, hub: 'YYZ', dateKey: '2026-10-09', includeOtherHubs: true, sort: 'onward', connect: { minConnect: 30 },
    }).gateways.find(g => g.code === 'OPO')!;
    const row = gatewayRow(opo, '2026-10-09');
    expect(row.flight).toBe('AC894 + AC928 17:30 · via Montréal');
    expect(row.standby).toBe('2 standby legs');
  });

  it('door-to-door wording', () => {
    const mad = reach().gateways.find(g => g.code === 'MAD')!;
    expect(arrivalLine(SEVILLE_PLACE, mad.arriveGoalUtc, 'Europe/Madrid')).toBe('Seville around midday, Fri Oct 9');
    expect(groundTitle(mad.ground, SEVILLE_PLACE)).toBe('Train to Seville');
    expect(groundDetail(mad.ground)).toBe('about 2h40 · trains roughly hourly');
    expect(lastTrainWarning(mad)).toBeNull();
    expect(lastTrainWarning({ ...mad, lastDepMissed: true, overnightLikely: true })).toMatch(/after the last train .*Plan a night in Madrid/);
    expect(arrivalLine(SEVILLE_PLACE, null, 'Europe/Madrid')).toBe('Seville: arrival time unknown');
    expect(['04:00', '08:00', '11:00', '15:00', '17:20', '22:00'].map(partOfDay))
      .toEqual(['early morning', 'morning', 'midday', 'afternoon', 'evening', 'late evening']);
    expect(dayLabel('2026-10-08')).toBe('Thu Oct 8');
  });

  it('with a timetable: Scheduled ride, the train you would catch, trips that day, validity and the note', () => {
    setGroundTimetables(decodeGround(structuredClone(FIXTURE_GROUND_FILE)));
    const mad = reach().gateways.find(g => g.code === 'MAD')!;
    expect(mad.ground.provenance).toBe('scheduled');
    expect(gatewayRow(mad, '2026-10-08')).toMatchObject({ ground: 'Train 2h39', provenance: 'scheduled' });
    // AC834 lands Fri 06:50, out at 08:20: the 10:00 (2h40) gets in at 12:40.
    expect(arrivalLine(SEVILLE_PLACE, mad.arriveGoalUtc, 'Europe/Madrid')).toBe('Seville around midday, Fri Oct 9');
    const next = { dateKey: '2026-10-09', hhmm: '10:00', rideMin: 160, sameDay: true };
    expect(groundDetail(mad.ground, next)).toBe('2h39 · next 10:00, last 21:05');
    expect(groundDetail(mad.ground, { ...next, dateKey: '2026-10-10', hhmm: '08:00', sameDay: false })).toBe('2h39 · next Sat 08:00');
    expect(groundDetail(mad.ground)).toBe('2h39 · last 21:05');
    expect(groundTimetableLines(mad.ground)).toEqual([
      '4 Renfe trains on weekdays, 07:00 to 21:05',
      'Timetable · Renfe · valid to Dec 12',
      'Renfe trains only. Iryo and Ouigo also run this route.',
    ]);
    expect(lastTrainWarning({ ...mad, lastDepMissed: true, overnightLikely: true })).toContain('(the last one leaves at 21:05)');
  });

  it('timetable fallbacks: ended is Estimated with the end date; an empty day says not found', () => {
    const ended = structuredClone(FIXTURE_GROUND_FILE);
    ended.corridors['MAD-2510911'].out.validTo = '2026-10-08';
    ended.corridors['MAD-2510911'].back.validTo = '2026-10-08';
    setGroundTimetables(decodeGround(ended));
    let mad = reach().gateways.find(g => g.code === 'MAD')!;
    expect(mad.ground.provenance).toBe('estimated');
    expect(groundDetail(mad.ground)).toBe('about 2h40 · trains roughly hourly');
    expect(groundTimetableLines(mad.ground)).toEqual(['Timetable ends Oct 8, times estimated']);

    const empty = structuredClone(FIXTURE_GROUND_FILE);
    empty.corridors['MAD-2510911'].out.x = ['2026-10-09'];
    setGroundTimetables(decodeGround(empty));
    mad = reach().gateways.find(g => g.code === 'MAD')!;
    expect(mad.ground.provenance).toBe('estimated');
    expect(groundTimetableLines(mad.ground)[0]).toBe('Not found in our timetable data for Fri Oct 9');
    expect(groundTimetableLines(mad.ground).join(' ')).not.toMatch(/no train/i);
  });

  it('backups are the same-day best itinerary to each other gateway', () => {
    const { gateways } = reach();
    const mad = gateways.find(g => g.code === 'MAD')!;
    const nos = backupItineraries(mad, mad.itineraries[0], gateways).map(i => i.legs[0].flightNumber);
    expect(nos.sort()).toEqual(['AC812', 'AC822']);
  });
});

import { THINGS_FIXTURE } from '../../things/testing/things-fixture';
import { THINGS_FETCH } from '../../things/things';

let partnerRows: PartnerRow[] = [];

function configure(store = new MemoryStorage(), ground: unknown = null) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'reach/:place', component: ReachPage },
        { path: 'reach/:place/:code', component: GatewayPage },
        { path: 'trips/:id', children: [] },
        { path: '**', children: [] },
      ], withComponentInputBinding()),
      { provide: NOW, useValue: () => NOW_MS },
      { provide: TRIPS_STORAGE, useValue: store },
      { provide: PREFS_STORAGE, useValue: new MemoryStorage() },
      { provide: CITIES_FETCH, useValue: async () => FIXTURE_CITIES_FILE },
      { provide: GROUND_FETCH, useValue: async () => structuredClone(ground) },
      { provide: PARTNERS_FETCH, useValue: async () => ({ v: 1, rows: partnerRows }) },
      { provide: THINGS_FETCH, useValue: async (c: string) => (c === 'SEZ' || c === 'LIS' ? THINGS_FIXTURE : null) },
    ],
  });
}

async function settle(h: RouterTestingHarness) {
  for (let i = 0; i < 4; i++) {
    await new Promise(r => setTimeout(r, 0));
    h.detectChanges();
    await h.fixture.whenStable();
  }
}

const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ');

describe('ReachPage partner flights', () => {
  const URL = '/reach/gn-241131?dep=2026-10-08&home=2026-10-13T22:00&hub=YUL';

  it('offers the partner routing when no Air Canada airport is near and the route finder reaches it', async () => {
    partnerRows = [BA2063];
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl(URL);
    await settle(h);
    const el = h.routeNativeElement!;
    const card = el.querySelector('[data-partner-reach]')!;
    expect(card).not.toBeNull();
    expect(text(card)).toContain('Partner flights reach Victoria (SEZ) from London (British Airways)');
    expect(text(card)).toContain('Times listed by FlightStats, checked Oct 1, 2026');
    expect(card.querySelector('[data-partner-day]')).toBeNull();
    const go = card.querySelector<HTMLAnchorElement>('[data-partner-go]')!;
    expect(text(go)).toBe('See routings from YUL');
    expect(go.getAttribute('href')).toMatch(/^\/search\/YUL\/SEZ\?.*dep=2026-10-08/);
    // The usual "nothing near" card is still there, and no loading line is left.
    expect(text(el)).toContain('No AC airport found near Victoria');
    expect(el.querySelector('[data-partner-loading]')).toBeNull();
  });

  it('shows Things to do for the partner airport, when there is a file for it', async () => {
    partnerRows = [BA2063];
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl(URL);
    await settle(h);
    const card = h.routeNativeElement!.querySelector('[data-reach-things]')!;
    expect(card).not.toBeNull();
    expect(card.querySelector('h2')!.textContent).toBe('Things to do in Victoria');
    expect(card.querySelectorAll('[data-thing]')).toHaveLength(4);
  });

  it('links the nearest day with a routing, and says which day that is', async () => {
    partnerRows = [{ ...BA2063, days: '7' }];
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl(URL);
    await settle(h);
    const card = h.routeNativeElement!.querySelector('[data-partner-reach]')!;
    expect(text(card.querySelector('[data-partner-day]')!)).toBe('No routing from YUL on Thu, Oct 8. The nearest day with one is Sat, Oct 10.');
    expect(card.querySelector<HTMLAnchorElement>('[data-partner-go]')!.getAttribute('href')).toMatch(/dep=2026-10-10/);
  });

  it('states the facts and offers no button when Air Canada does not fly to the gateway (no dead end)', async () => {
    partnerRows = [EK705];
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl(URL);
    await settle(h);
    const el = h.routeNativeElement!;
    expect(el.querySelector('[data-partner-reach]')).toBeNull();
    expect(el.querySelector('[data-partner-go]')).toBeNull();
    const info = el.querySelector('[data-partner-info]')!;
    expect(text(info)).toBe('Emirates lists a flight from Dubai to Victoria (SEZ). Air Canada has no flight to Dubai on this date in our schedules.');
    expect(text(el)).toContain('No AC airport found near Victoria');
  });

  it('says the same in French, with the elision and the French names', async () => {
    setLocale('fr');
    partnerRows = [EK705];
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl(URL);
    await settle(h);
    const info = h.routeNativeElement!.querySelector('[data-partner-info]')!;
    expect(text(info)).toBe('Emirates indique un vol de Dubaï vers Victoria (SEZ). Air Canada n\'a pas de vol vers Dubaï à cette date dans nos horaires.');
  });

  it('shows a loading line, not the empty card, while partners.json loads; a failure says so, with Retry', async () => {
    let release!: () => void;
    let fail = true;
    partnerRows = [BA2063];
    configure();
    TestBed.overrideProvider(PARTNERS_FETCH, {
      useValue: () => new Promise((resolve, reject) => { release = () => (fail ? reject(new Error('offline')) : resolve({ v: 1, rows: partnerRows })); }),
    });
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl(URL);
    await settle(h);
    const el = h.routeNativeElement!;
    expect(el.querySelector('[data-partner-loading]')).not.toBeNull();
    expect(text(el)).not.toContain('No AC airport found near Victoria');
    release();
    await settle(h);
    expect(text(el.querySelector('[data-partner-failed]')!)).toContain('Partner flights could not be loaded. Check your connection.');
    expect(el.querySelector('[data-partner-loading]')).toBeNull();
    // Retry loads it again.
    fail = false;
    el.querySelector<HTMLButtonElement>('[data-partner-retry]')!.click();
    await settle(h);
    release();
    await settle(h);
    expect(el.querySelector('[data-partner-reach]')).not.toBeNull();
  });

  it('shows nothing extra when the file has no flight in range, or its times are older than 90 days', async () => {
    partnerRows = [{ ...EK705, to: 'MRU' }];
    configure();
    let h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-241131?dep=2026-10-08&home=2026-10-13T22:00&hub=YUL');
    await settle(h);
    expect(h.routeNativeElement!.querySelector('[data-partner-reach]')).toBeNull();
    TestBed.resetTestingModule();
    installPartners(null);
    partnerRows = [{ ...EK705, checked: '2026-06-01' }];
    configure();
    h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-241131?dep=2026-10-08&home=2026-10-13T22:00&hub=YUL');
    await settle(h);
    expect(h.routeNativeElement!.querySelector('[data-partner-reach]')).toBeNull();
    expect(text(h.routeNativeElement!)).toContain('No AC airport found near Victoria');
  });

  it('leaves Seville as it was (an Air Canada gateway is in range)', async () => {
    partnerRows = [EK705];
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-2510911?dep=2026-10-08&home=2026-10-13T22:00');
    await settle(h);
    expect(h.routeNativeElement!.querySelector('[data-partner-reach]')).toBeNull();
  });
});

describe('ReachPage', () => {
  it('opens a destination page for a city Air Canada flies to, but never links a hub (/to/<hub> goes back to Explore)', async () => {
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-2510911?dep=2026-10-08&home=2026-10-13T22:00');
    await settle(h);
    expect(h.routeNativeElement!.querySelector('[data-served] a[href^="/to/SVQ"]')).not.toBeNull();
    await h.navigateByUrl('/reach/ac-YVR?dep=2026-10-08&home=2026-10-13T22:00');
    await settle(h);
    const served = h.routeNativeElement!.querySelector('[data-served]');
    expect(served).not.toBeNull();
    expect(served!.querySelector('a')).toBeNull();
  });

  it('still shows Things to do for a served city on a day it has a nonstop (the ways-there list is hidden then)', async () => {
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-2267057?dep=2026-10-08&home=2026-10-13T22:00&hub=YUL');   // AC812 YUL-LIS flies Thursdays
    await settle(h);
    const el = h.routeNativeElement!;
    expect(text(el.querySelector('[data-served]')!)).toContain('No need to go through another airport');
    expect(el.querySelector('[data-reach-things] [data-thing]')).not.toBeNull();
  });

  it('lists the gateways for Seville with Estimated tags, the greyed OPO row and the checkbox', async () => {
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-2510911?dep=2026-10-08&home=2026-10-13T22:00');
    await settle(h);
    const el = h.routeNativeElement!;
    expect(text(el)).toContain('Leave Thu Oct 8');
    expect(text(el)).toContain('Home by Tue Oct 13');
    expect(text(el)).toContain('From YUL');
    // AC flies to Seville (SVQ, seasonal) but not that day, so the other ways still show.
    expect(text(el.querySelector('[data-served]')!)).toContain('Air Canada flies to Seville');
    expect(text(el.querySelector('[data-served]')!)).toContain('No nonstop from YUL on Thu Oct 8');
    expect(text(el)).toContain('Ways to reach Seville');
    expect(text(el)).toContain("Not in our schedule data");
    expect([...el.querySelectorAll('.row .c')].map(c => c.textContent)).toEqual(['MAD', 'BCN', 'LIS', 'OPO']);
    expect(el.querySelectorAll('a.row app-provenance-tag').length).toBe(3);
    expect(text(el.querySelector('.row.idle')!)).toContain('Not found in our schedule data Thu Oct 8 · next Fri Oct 9');
    // The idle row is not a dead end: it opens OPO on its next day with a flight.
    expect(el.querySelector('a.row.idle')!.getAttribute('href')).toMatch(/^\/reach\/gn-2510911\/OPO\?.*dep=2026-10-09/);
    expect(text(el)).toContain("Air Canada may still fly there on routes this app doesn't cover");
    expect(text(el)).toContain('Include trips via other Canadian hubs');
    expect(el.querySelector('a.row')!.getAttribute('href')).toMatch(/^\/reach\/gn-2510911\/MAD\?.*dep=2026-10-08/);

    // The checkbox and the seg write the URL.
    (el.querySelector('input[type=checkbox]') as HTMLInputElement).click();
    await settle(h);
    expect(TestBed.inject(Router).url).toContain('hubs=1');
    expect(text(el)).toContain('2 standby legs');
    const more = [...el.querySelectorAll('app-seg button')].find(b => b.textContent!.includes('More flights')) as HTMLElement;
    more.click();
    await settle(h);
    expect(TestBed.inject(Router).url).toContain('sort=flights');
    expect(el.querySelector('.row .c')!.textContent).toBe('LIS');
  });

  it('says so when the city list cannot be loaded', async () => {
    TestBed.overrideProvider(CITIES_FETCH, { useValue: async () => { throw new Error('offline'); } });
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-2510911?dep=2026-10-08');
    await settle(h);
    expect(text(h.routeNativeElement!)).toContain("City search isn't available right now");
  });
});

describe('GatewayPage', () => {
  it('shows MAD door to door and starts the trip with the flight, the ground leg and two backups', async () => {
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-2510911/MAD?dep=2026-10-08&home=2026-10-13T22:00');
    await settle(h);
    const el = h.routeNativeElement!;
    const t = text(el);
    expect(t).toContain('via Madrid');
    expect(t).toContain('YUL 17:55 → MAD 06:50⁺¹');
    expect(t).toContain('AC834 · A330-300 · Scheduled');
    expect(t).toContain('Passport, exit, get to Atocha');
    expect(t).toContain('allow about 1h30 · Estimated');
    expect(t).toContain('Train to Seville');
    expect(t).toContain('about 2h40 · trains roughly hourly · Estimated');
    expect(t).toContain('Seville around midday, Fri Oct 9');
    expect(t).toContain('Find onward transport');
    expect(t).toMatch(/Rome2Rio · Omio · Skyscanner/);
    expect(el.querySelector<HTMLAnchorElement>('a.find')!.href).toContain('google.com/maps/dir/?api=1');

    const start = [...el.querySelectorAll('button')].find(b => b.textContent!.includes('Start this trip'))!;
    start.click();
    await settle(h);
    const trips = TestBed.inject(TripsService);
    const trip = trips.trips()[0];
    expect(trip.name).toBe('Seville trip');
    expect(trip.homeBy).toEqual({ dateKey: '2026-10-13', hhmm: '22:00' });
    expect(trip.legs.length).toBe(2);
    const [flight, ground] = trip.legs;
    if (flight.kind !== 'flight' || ground.kind !== 'ground') throw new Error('leg order');
    expect(flight.refs[0].flightNumber).toBe('AC834');
    expect(flight.status).toBe('planned');
    expect(flight.alternates.map(a => a.refs[0].flightNumber).sort()).toEqual(['AC812', 'AC822']);
    expect(ground).toMatchObject({ mode: 'train', provenance: 'estimated', dateKey: '2026-10-09', estMinutes: 250 });
    expect(TestBed.inject(Router).url.split('?')[0]).toBe(`/trips/${trip.id}`);
    expect(TestBed.inject(Router).url).not.toContain('leg=');
  });

  it('with a timetable the train is Scheduled, with the next train after landing, trips that day and validity', async () => {
    configure(new MemoryStorage(), FIXTURE_GROUND_FILE);
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-2510911/MAD?dep=2026-10-08&home=2026-10-13T22:00');
    await settle(h);
    const el = h.routeNativeElement!;
    const t = text(el);
    expect(t).toContain('allow about 1h30 · Estimated');
    expect(t).toContain('2h39 · next 10:00, last 21:05 · Scheduled');
    expect([...el.querySelectorAll('[data-timetable]')].map(e => e.textContent!.trim())).toEqual([
      '4 Renfe trains on weekdays, 07:00 to 21:05',
      'Timetable · Renfe · valid to Dec 12',
      'Renfe trains only. Iryo and Ouigo also run this route.',
    ]);
    expect(t).toContain('Seville around midday, Fri Oct 9');
    expect(t).not.toMatch(/%|odds|chance/i);

    [...el.querySelectorAll('button')].find(b => b.textContent!.includes('Start this trip'))!.click();
    await settle(h);
    const ground = TestBed.inject(TripsService).trips()[0].legs.find(l => l.kind === 'ground')!;
    // The stored leg keeps its schema: Estimated door to door (exit + the timetable's ride).
    expect(ground).toMatchObject({ provenance: 'estimated', estMinutes: 249 });
  });

  it('a missing timetable file keeps the Estimated train', async () => {
    configure(new MemoryStorage(), null);
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-2510911/MAD?dep=2026-10-08');
    await settle(h);
    expect(text(h.routeNativeElement!)).toContain('about 2h40 · trains roughly hourly · Estimated');
    expect(h.routeNativeElement!.querySelectorAll('[data-timetable]').length).toBe(0);
  });

  it('"I found a train" opens the trip on the ground leg', async () => {
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-2510911/MAD?dep=2026-10-08');
    await settle(h);
    [...h.routeNativeElement!.querySelectorAll('button')].find(b => b.textContent!.includes('I found a train'))!.click();
    await settle(h);
    const trip = TestBed.inject(TripsService).trips()[0];
    const ground = trip.legs.find(l => l.kind === 'ground')!;
    expect(TestBed.inject(Router).url).toMatch(new RegExp(`^/trips/${trip.id}\\?leg=${ground.id}(&|$)`));
  });

  it('a gateway without a flight that day offers the next date and cannot start', async () => {
    configure();
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/reach/gn-2510911/OPO?dep=2026-10-08');
    await settle(h);
    const el = h.routeNativeElement!;
    expect(text(el)).toContain('Not found in our schedule data Thu Oct 8 · next Fri Oct 9');
    const start = [...el.querySelectorAll('button')].find(b => b.textContent!.includes('Start this trip')) as HTMLButtonElement;
    expect(start.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('startTripFromGateway', () => {
  it('uses the search hub and dates', () => {
    configure();
    const trips = TestBed.inject(TripsService);
    const { gateways } = reach();
    const lis = gateways.find(g => g.code === 'LIS')!;
    const r = startTripFromGateway(trips, { place: SEVILLE_PLACE, params: PARAMS, gateway: lis, itinerary: lis.itineraries[0], others: gateways });
    const trip = trips.trip(r.tripId)!;
    expect(trip.fromHub).toBe('YUL');
    expect(trip.outboundDate).toBe('2026-10-08');
    const ground = trip.legs.find(l => l.id === r.groundLegId)!;
    expect(ground).toMatchObject({ kind: 'ground', mode: 'bus', provenance: 'estimated' });
  });
});
