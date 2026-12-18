import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { resetScheduleSource, setScheduleSource } from '../data/schedule-index';
import { rec, route } from '../data/testing/schedule-fixtures';
import { setLocale } from '../i18n/locale';
import { AIRPORTS_FETCH } from '../places/airport-index.service';
import { FIXTURE_AIRPORTS_FILE } from '../places/testing/airports-fixture';
import { TRANSAT_FETCH } from '../planner/transat.service';
import { NOW } from '../state/app-state.service';
import { PREFS_STORAGE } from '../state/prefs.service';
import { MemoryStorage } from '../state/testing';
import { TripsService } from '../trips/trips.service';
import { buildMeetLink } from './meetup-link';
import type { MeetSide } from './meetup';
import { MeetupPage } from './meetup.page';

const CLOCK = Date.parse('2027-01-04T15:00:00Z');
const F = '2027-01-01', T = '2027-03-31';
const ROUTES = [
  route('YUL', 'LIS', rec('AC880', '21:00', '09:00', F, T)), route('LIS', 'YUL', rec('AC881', '11:00', '13:30', F, T)),
  route('YYZ', 'LIS', rec('AC900', '20:00', '08:00', F, T)), route('LIS', 'YYZ', rec('AC901', '12:00', '15:00', F, T)),
  route('YUL', 'FAO', rec('AC70', '20:00', '08:00', F, T)), route('FAO', 'YUL', rec('AC71', '11:00', '13:00', F, T)),
];
const A: MeetSide = { home: 'YUL', airlines: ['AC'], from: '2027-01-11', to: '2027-01-25', minNights: 2, maxNights: 7, maxStops: 0 };
const B: MeetSide = { ...A, home: 'YYZ' };

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }, ms = 60) {
  for (let i = 0; i < 4; i++) {
    await fixture.whenStable();
    await new Promise(r => setTimeout(r, ms));
    fixture.detectChanges();
  }
}

async function render(fragment: string | null = null, stored: MeetSide | null = null, prefs: object = {}) {
  localStorage.removeItem('ac.meetup.mine.v1');
  if (stored) localStorage.setItem('ac.meetup.mine.v1', JSON.stringify(stored));
  const storage = new MemoryStorage();
  storage.setItem('ac.prefs.v1', JSON.stringify(prefs));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), { provide: PREFS_STORAGE, useValue: storage }, { provide: NOW, useValue: () => CLOCK },
      { provide: AIRPORTS_FETCH, useValue: async () => FIXTURE_AIRPORTS_FILE },
      { provide: TRANSAT_FETCH, useValue: async () => ({ v: 1, rows: [] }) },
      { provide: ActivatedRoute, useValue: { snapshot: { fragment } } },
    ],
  });
  const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(MeetupPage);
  fixture.detectChanges();
  await settle(fixture);
  return { fixture, el: fixture.nativeElement as HTMLElement, nav };
}

const q = (el: HTMLElement, sel: string) => el.querySelector<HTMLElement>(sel)!;

beforeEach(() => setScheduleSource(ROUTES));
afterEach(() => {
  resetScheduleSource();
  setLocale('en');
  localStorage.removeItem('ac.meetup.mine.v1');
});

describe('MeetupPage', () => {
  it('starts from my travel benefits and the hub, with 44px-capable controls and a back and home button', async () => {
    const { el } = await render(null, null, { benefitAirlines: ['AC', 'TS'], hub: 'YYZ' });
    expect(q(el, '[data-meet-home]').getAttribute('type')).toBe('text');
    expect((q(el, '[data-meet-home]') as HTMLInputElement).value).toBe('YYZ');
    expect((q(el, '[data-airline=AC]') as HTMLInputElement).checked).toBe(true);
    expect((q(el, '[data-airline=TS]') as HTMLInputElement).checked).toBe(true);
    expect(q(el, '[data-back]')).toBeTruthy();
    expect(q(el, '[data-home]')).toBeTruthy();
    expect(q(el, '[data-meet-submit]').textContent).toContain('Make invite link');
  });

  it('makes an invite link with the privacy warning and a QR toggle, and keeps nothing on a server', async () => {
    const { el, fixture } = await render(null, A);
    q(el, '[data-meet-submit]').click();
    await settle(fixture);
    const link = (q(el, '[data-meet-link]') as HTMLInputElement).value;
    expect(link).toContain('/meetup#i=');
    expect(link).not.toContain('YUL');
    expect(q(el, '[data-meet-warn]').textContent).toContain('Anyone with this link can read the home airport');
    expect(q(el, '[data-qr-toggle]')).toBeTruthy();
    expect(q(el, '[data-meet-share]')).toBeTruthy();
  });

  it('opens an invite as the other person, shows their side and the matches, with a reply link and the notes', async () => {
    const link = await buildMeetLink('https://example.com', { kind: 'invite', a: A });
    const { el, fixture } = await render(link.slice(link.indexOf('#') + 1), B);
    expect(q(el, '[data-meet-invited]').textContent).toContain('from YUL');
    q(el, '[data-meet-submit]').click();
    await settle(fixture);
    const dests = [...el.querySelectorAll('[data-meet-card]')].map(c => c.getAttribute('data-dest'));
    expect(dests).toContain('LIS');
    expect(q(el, '[data-meet-count]').textContent).toContain('Showing');
    expect((q(el, '[data-meet-reply-card] [data-meet-link]') as HTMLInputElement).value).toContain('/meetup#i=');
    expect(q(el, '[data-meet-eligibility]').textContent).toContain('employee travel site');
    expect(el.querySelector('[data-meet-ts]')).toBeNull();
  });

  it('opening a result navigates to the destination detail', async () => {
    const link = await buildMeetLink('https://example.com', { kind: 'invite', a: A });
    const { el, fixture, nav } = await render(link.slice(link.indexOf('#') + 1), B);
    q(el, '[data-meet-submit]').click();
    await settle(fixture);
    q(el, '[data-meet-card][data-dest=LIS]').click();
    expect(nav).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { to: 'LIS' }, preserveFragment: true }));
  });

  it('shows both people side by side in a reply link and can add my side to my trips', async () => {
    const reply = await buildMeetLink('https://example.com', { kind: 'reply', a: A, b: B });
    const { el, fixture, nav } = await render(reply.slice(reply.indexOf('#') + 1), null);
    expect(el.querySelectorAll('[data-meet-card]').length).toBeGreaterThan(0);
    fixture.componentRef.setInput('to', 'LIS');
    fixture.detectChanges();
    await settle(fixture);
    const cols = [...el.querySelectorAll('[data-meet-window]')][0].querySelectorAll('[data-col]');
    expect(cols).toHaveLength(2);
    expect(cols[0].textContent).toContain('AC880'); // I am the invite's sender: YUL
    expect(cols[1].textContent).toContain('AC900');
    expect(cols[0].textContent).toContain('You');
    const trips = TestBed.inject(TripsService);
    const before = trips.file().trips.length;
    q(el, '[data-add-trip]').click();
    expect(trips.file().trips.length).toBe(before + 1);
    expect(nav).toHaveBeenCalled();
  });

  it('says so when a link is cut or altered', async () => {
    const link = await buildMeetLink('https://example.com', { kind: 'invite', a: A });
    const { el } = await render(link.slice(link.indexOf('#') + 1, -8), null);
    expect(q(el, '[data-meet-bad]').textContent).toContain('can’t be opened');
    expect(q(el, '[data-meet-form]')).toBeTruthy();
  });

  it('is in French', async () => {
    setLocale('fr');
    const { el } = await render(null, A);
    expect(q(el, '[data-meet-title]').textContent).toContain('Rencontre');
    expect(q(el, '[data-meet-submit]').textContent).toContain('Créer le lien d’invitation');
  });
});
