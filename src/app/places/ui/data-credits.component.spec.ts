import { afterEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { DataCreditsComponent } from './data-credits.component';
import { resetRouteNetworkSource, setRouteNetworkSource } from '../../data/route-network';
import { ROUTE_NETWORK_FIXTURE } from '../../data/testing/route-network-fixtures';

describe('DataCreditsComponent', () => {
  it('credits GeoNames under CC BY 4.0 and the AC Vacations schedules', () => {
    const f = TestBed.createComponent(DataCreditsComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('summary')!.textContent).toContain('Data credits');
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('City search GeoNames (geonames.org), CC BY 4.0, compacted to names, coordinates, population and time zones.');
    expect(text).toContain("Air Canada Vacations 'Where We Fly' (published schedules, not seat availability)");
    const links = [...el.querySelectorAll('a')];
    expect(links.every(a => a.target === '_blank' && a.rel.includes('noopener'))).toBe(true);
    expect(links.map(a => a.href)).toContain('https://creativecommons.org/licenses/by/4.0/');
  });

  it('credits Wikivoyage (CC BY-SA 4.0) and OpenStreetMap (ODbL) for Things to do', () => {
    const f = TestBed.createComponent(DataCreditsComponent);
    f.detectChanges();
    const li = (f.nativeElement as HTMLElement).querySelector('[data-things-credit]')!;
    const text = li.textContent!.replace(/\s+/g, ' ').trim();
    expect(text).toContain('Things to do The places and descriptions on each destination page are from Wikivoyage (contributors, CC BY-SA 4.0)');
    expect(text).toContain('OpenStreetMap contributors (ODbL 1.0)');
    expect([...li.querySelectorAll('a')].map(a => a.href)).toEqual([
      'https://www.wikivoyage.org/', 'https://creativecommons.org/licenses/by-sa/4.0/',
      'https://www.openstreetmap.org/copyright', 'https://opendatacommons.org/licenses/odbl/1-0/',
    ]);
  });

  it('credits Wikidata (CC0), Que faire à Paris (ODbL), Ticketmaster and Nager.Date', () => {
    const f = TestBed.createComponent(DataCreditsComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const fest = el.querySelector('[data-credit-festivals]')!;
    expect(fest.textContent!.replace(/\s+/g, ' ')).toContain('Festivals and events Festivals from Wikidata (CC0) and events in Paris, data: Ville de Paris, Que faire à Paris, Open Database License (ODbL 1.0). The events extract is shared under the same licence.');
    expect([...fest.querySelectorAll('a')].map(a => a.href)).toEqual([
      'https://www.wikidata.org/', 'https://creativecommons.org/publicdomain/zero/1.0/',
      'https://opendata.paris.fr/explore/dataset/que-faire-a-paris-/', 'https://opendatacommons.org/licenses/odbl/1-0/',
    ]);
    expect(el.querySelector('[data-live-events-credit] a')!.getAttribute('href')).toBe('https://developer.ticketmaster.com/');
    expect(el.querySelector('[data-holidays-credit] a')!.getAttribute('href')).toBe('https://date.nager.at/');
  });

  afterEach(() => resetRouteNetworkSource());

  it('credits the route list to Wikipedia (CC BY-SA 4.0) and OurAirports, with the checked date', () => {
    setRouteNetworkSource(ROUTE_NETWORK_FIXTURE);
    const f = TestBed.createComponent(DataCreditsComponent);
    f.detectChanges();
    const li = (f.nativeElement as HTMLElement).querySelector('[data-route-list]')!;
    const text = li.textContent!.replace(/\s+/g, ' ').trim();
    expect(text).toContain('Route list Wikipedia airport articles');
    expect(text).toContain('CC BY-SA 4.0');
    expect(text).toContain('OurAirports (public domain)');
    expect(text).toContain('Says a route is flown, not when');
    expect(text).toContain('Checked Oct 1, 2026.');
    expect([...li.querySelectorAll('a')].map(a => a.href)).toContain('https://creativecommons.org/licenses/by-sa/4.0/');
  });

  it('leaves out the checked date when no route list is loaded', () => {
    setRouteNetworkSource(null);
    const f = TestBed.createComponent(DataCreditsComponent);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('[data-route-list]')!.textContent).not.toContain('Checked');
  });
});
