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
const A: MeetSide = { home: 'YUL', carrier: 'AC', from: '2027-01-11', to: '2027-01-25', minNights: 2, maxNights: 7, maxStops: 0 };
const B: MeetSide = { ...A, home: 'YYZ' };

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }, ms = 60) {
  for (let i = 0; i < 4; i++) {
    await fixture.whenStable();
    await new Promise(r => setTimeout(r, ms));
    fixture.detectChanges();
  }
}

async function render(fragment: string | null = null, stored: MeetSide | null = null, prefs: object = {}, session: string | null = null, tsFetch: () => Promise<unknown> = async () => ({ v: 1, rows: [] }), bothSaved: object | null = { mode: 'link' }) {
  localStorage.removeItem('ac.meetup.mine.v1');
  sessionStorage.clear();
  // The link tests start on the link flow; "Plan for both" is the default when nothing is remembered.
  if (bothSaved) sessionStorage.setItem('ac.meetup.both.v1', JSON.stringify(bothSaved));
  if (session) sessionStorage.setItem('ac.meetup.invite.v1', session);
  if (stored) localStorage.setItem('ac.meetup.mine.v1', JSON.stringify(stored));
  const storage = new MemoryStorage();
  storage.setItem('ac.prefs.v1', JSON.stringify(prefs));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), { provide: PREFS_STORAGE, useValue: storage }, { provide: NOW, useValue: () => CLOCK },
      { provide: AIRPORTS_FETCH, useValue: async () => FIXTURE_AIRPORTS_FILE },
      { provide: TRANSAT_FETCH, useValue: tsFetch },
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
    const { el } = await render(null, null, { benefitAirlines: ['TS'], hub: 'YYZ' });
    expect(q(el, '[data-meet-home]').getAttribute('type')).toBe('text');
    expect((q(el, '[data-meet-home]') as HTMLInputElement).value).toBe('YYZ');
    expect((q(el, '[data-airline=AC]') as HTMLInputElement).checked).toBe(false);   // one discount: a radio, TS chosen
    expect((q(el, '[data-airline=TS]') as HTMLInputElement).checked).toBe(true);
    expect(q(el, '[data-airline=TS]').getAttribute('type')).toBe('radio');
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

  it('keeps my invite link across a reload in this tab, and "Change my side" clears it', async () => {
    const first = await render(null, A);
    q(first.el, '[data-meet-submit]').click();
    await settle(first.fixture);
    const link = (q(first.el, '[data-meet-link]') as HTMLInputElement).value;
    expect(link).toContain('/meetup#i=');
    TestBed.resetTestingModule();
    const stash = sessionStorage.getItem('ac.meetup.invite.v1');
    const again = await render(null, A, {}, stash);
    expect((q(again.el, '[data-meet-link]') as HTMLInputElement).value).toBe(link);
    q(again.el, '[data-meet-edit]').click();
    await settle(again.fixture);
    expect(sessionStorage.getItem('ac.meetup.invite.v1')).toBeNull();
    expect(q(again.el, '[data-meet-form]')).toBeTruthy();
  });

  it('says an old-format link (two airlines) was made by an older version', async () => {
    const { el } = await render('i=AAAAAAAAAAAAAAAAAAAAAA&n=AAAAAAAAAAAAAAAA&k=' + 'A'.repeat(43) + '&c=' + 'A'.repeat(40), null);
    expect(q(el, '[data-meet-bad]')).toBeTruthy();   // undecodable here; the old-format message is covered in meetup-link.spec
  });

  it('shows who flies when meeting at a home airport, and the host sees "no flight needed"', async () => {
    setScheduleSource([...ROUTES, route('YYZ', 'YUL', rec('AC400', '08:00', '09:15', F, T)), route('YUL', 'YYZ', rec('AC401', '18:00', '19:20', F, T))]);
    const reply = await buildMeetLink('https://example.com', { kind: 'reply', a: A, b: B });
    const { el, fixture } = await render(reply.slice(reply.indexOf('#') + 1), null);
    const card = q(el, '[data-meet-card][data-dest=YYZ]');
    expect(card.textContent).toContain('Meet at');
    expect(card.textContent).toContain('only you fly');
    fixture.componentRef.setInput('to', 'YYZ');
    fixture.detectChanges();
    await settle(fixture);
    expect(q(el, '[data-meet-host]').textContent).toContain('only you fly');
    expect(q(el, '[data-meet-athome]').textContent).toContain('no flight needed');
    expect(q(el, '[data-meet-window] [data-col=you]').textContent).toContain('AC401');
  });

  it('a TS load failure says so instead of "no place matched", and a past window has its own message', async () => {
    const link = await buildMeetLink('https://example.com', { kind: 'invite', a: { ...A, carrier: 'TS' } });
    sessionStorage.clear();
    const f = await render(link.slice(link.indexOf('#') + 1), { ...B, carrier: 'TS' }, {}, null, async () => { throw new Error('offline'); });
    q(f.el, '[data-meet-submit]').click();
    await settle(f.fixture);
    expect(q(f.el, '[data-meet-none]').getAttribute('data-meet-none')).toBe('tsUnavailable');
    expect(q(f.el, '[data-meet-none]').textContent).toContain('Air Transat flights could not be loaded');
    TestBed.resetTestingModule();
    const past = await buildMeetLink('https://example.com', { kind: 'invite', a: { ...A, from: '2026-11-01', to: '2026-11-20' } });
    const p = await render(past.slice(past.indexOf('#') + 1), { ...B, from: '2026-11-01', to: '2026-11-20' });
    q(p.el, '[data-meet-submit]').click();
    await settle(p.fixture);
    expect(q(p.el, '[data-meet-none]').getAttribute('data-meet-none')).toBe('pastWindow');
  });

  it('a double tap on submit runs one search, and the button is disabled while working', async () => {
    const link = await buildMeetLink('https://example.com', { kind: 'invite', a: A });
    const { el, fixture } = await render(link.slice(link.indexOf('#') + 1), B);
    const btn = q(el, '[data-meet-submit]') as HTMLButtonElement;
    btn.click(); btn.click();
    await settle(fixture);
    expect(el.querySelectorAll('[data-meet-card][data-dest=LIS]')).toHaveLength(1);
  });

  it('a stale search never overwrites a newer one (generation guard)', async () => {
    const link = await buildMeetLink('https://example.com', { kind: 'invite', a: A });
    const { el, fixture } = await render(link.slice(link.indexOf('#') + 1), B);
    const page = fixture.componentInstance as unknown as { show(a: MeetSide, b: MeetSide): Promise<void> };
    const slow = page.show(A, B);                       // started first ...
    const fast = page.show(A, { ...B, from: '2027-02-01', to: '2027-02-03' });   // ... then superseded
    await Promise.all([slow, fast]);
    await settle(fixture);
    expect(el.textContent).not.toContain('Showing');    // the newer search (no match in Feb) is what is shown
  });
});

describe('MeetupPage: plan for both on this phone', () => {
  const none = async () => ({ v: 1, rows: [] });
  const set = (el: HTMLElement, sel: string, v: string, ev = 'input') => {
    const i = q(el, sel) as HTMLInputElement;
    i.value = v; i.dispatchEvent(new Event(ev, { bubbles: true }));
  };
  async function fillBoth(f: Awaited<ReturnType<typeof render>>, h1 = 'YUL', h2 = 'YYZ') {
    set(f.el, '[data-both-home="1"]', h1);
    set(f.el, '[data-both-home="2"]', h2);
    set(f.el, '[data-meet-from]', '2027-01-11', 'change');
    set(f.el, '[data-meet-to]', '2027-01-25', 'change');
    set(f.el, '[data-meet-stops]', '0', 'change');
    await settle(f.fixture);
  }

  it('is the default: two people, name optional, home and a discount radio each; the link flow is one tap away', async () => {
    const { el } = await render(null, null, {}, null, none, null);
    expect(q(el, '[data-meet-mode=both]').getAttribute('aria-pressed')).toBe('true');
    expect(q(el, '[data-meet-mode=link]').textContent).toContain('Or send an invite link');
    expect(q(el, '[data-both-form]')).toBeTruthy();
    expect(el.querySelector('[data-meet-form]')).toBeNull();
    expect(el.querySelectorAll('[data-person]')).toHaveLength(2);
    expect(q(el, '[data-person="1"]').textContent).toContain('Me (this phone)');
    expect(q(el, '[data-both-me-note]').textContent).toContain('only this person');
    expect(q(el, '[data-both-airline="2TS"]').getAttribute('type')).toBe('radio');
    expect(q(el, '[data-both-submit]').textContent).toContain('Find where we can meet');
    expect((q(el, '[data-both-submit]') as HTMLButtonElement).disabled).toBe(true);   // the other home is still empty
  });

  it('runs the same matching on this phone with no link, and shows the shared places', async () => {
    const f = await render(null, null, {}, null, none, null);
    await fillBoth(f);
    expect((q(f.el, '[data-both-submit]') as HTMLButtonElement).disabled).toBe(false);
    q(f.el, '[data-both-submit]').click();
    await settle(f.fixture);
    const dests = [...f.el.querySelectorAll('[data-meet-card]')].map(c => c.getAttribute('data-dest'));
    expect(dests).toContain('LIS');
    expect(f.el.querySelector('[data-meet-link]')).toBeNull();
    expect(sessionStorage.getItem('ac.meetup.invite.v1')).toBeNull();
    expect(q(f.el, '[data-meet-summary]').textContent).toContain('You: YUL');
  });

  it('uses the names in the results and says Add to trips saves only my side', async () => {
    const f = await render(null, null, {}, null, none, null);
    set(f.el, '[data-both-name="1"]', 'Alex');
    set(f.el, '[data-both-name="2"]', 'Sam');
    await fillBoth(f);
    q(f.el, '[data-both-submit]').click();
    await settle(f.fixture);
    expect(q(f.el, '[data-meet-summary]').textContent).toContain('Alex (you): YUL');
    expect(q(f.el, '[data-meet-summary]').textContent).toContain('Sam: YYZ');
    f.fixture.componentRef.setInput('to', 'LIS');
    f.fixture.detectChanges();
    await settle(f.fixture);
    const w = q(f.el, '[data-meet-window]');
    expect(w.querySelector('[data-col=you]')!.textContent).toContain('Alex (you)');
    expect(w.querySelector('[data-col=them]')!.textContent).toContain('Sam');
    expect(q(w, '[data-meet-added-note]').textContent).toContain('for Alex only');
    expect(w.querySelector('[data-col=you]')!.textContent).toContain('AC880');
    const trips = TestBed.inject(TripsService);
    const before = trips.file().trips.length;
    q(w, '[data-add-trip]').click();
    expect(trips.file().trips.length).toBe(before + 1);
    expect(trips.file().trips.at(-1)!.homeAirport).toBe('YUL');   // only the phone owner's side
  });

  it('each person has their own single discount: an Air Transat side loads its rows, Air Canada stays separate', async () => {
    const rows = { v: 1, rows: [{ from: 'YUL', to: 'FAO', days: '1234567', validFrom: '2027-01-01', validTo: '2027-03-31', source: 'https://example.com/x', checked: '2026-12-17', confidence: 'pattern' }] };
    const fetched = vi.fn(async () => rows);
    const f = await render(null, null, {}, null, fetched, null);
    await fillBoth(f, 'YUL', 'YYZ');
    (q(f.el, '[data-both-airline="1TS"]') as HTMLInputElement).click();
    await settle(f.fixture);
    expect((q(f.el, '[data-both-airline="1AC"]') as HTMLInputElement).checked).toBe(false);
    expect((q(f.el, '[data-both-airline="2AC"]') as HTMLInputElement).checked).toBe(true);
    q(f.el, '[data-both-submit]').click();
    await settle(f.fixture);
    expect(fetched).toHaveBeenCalledTimes(1);   // Air Transat rows load only because one side uses them
    expect(q(f.el, '[data-meet-summary]').textContent).toContain('You: YUL');
  });

  it('survives a reload in this tab (names, homes, discounts, dates), and Change the details returns to the form', async () => {
    const f = await render(null, null, {}, null, none, null);
    set(f.el, '[data-both-name="2"]', 'Sam');
    await fillBoth(f);
    (q(f.el, '[data-both-airline="2TS"]') as HTMLInputElement).click();
    await settle(f.fixture);
    const saved = JSON.parse(sessionStorage.getItem('ac.meetup.both.v1')!);
    TestBed.resetTestingModule();
    const again = await render(null, null, {}, null, none, saved);
    expect((q(again.el, '[data-both-home="1"]') as HTMLInputElement).value).toBe('YUL');
    expect((q(again.el, '[data-both-home="2"]') as HTMLInputElement).value).toBe('YYZ');
    expect((q(again.el, '[data-both-name="2"]') as HTMLInputElement).value).toBe('Sam');
    expect((q(again.el, '[data-both-airline="2TS"]') as HTMLInputElement).checked).toBe(true);
    expect((q(again.el, '[data-meet-from]') as HTMLInputElement).value).toBe('2027-01-11');
    q(again.el, '[data-both-submit]').click();
    await settle(again.fixture);
    q(again.el, '[data-meet-edit]').click();
    await settle(again.fixture);
    expect(q(again.el, '[data-both-form]')).toBeTruthy();
    expect((q(again.el, '[data-both-home="2"]') as HTMLInputElement).value).toBe('YYZ');
  });

  it('switching to the link flow shows the existing form, and a bad home blocks the search', async () => {
    const f = await render(null, null, {}, null, none, null);
    set(f.el, '[data-both-home="2"]', 'Y');
    await settle(f.fixture);
    expect(q(f.el, '[data-person="2"]').textContent).toContain('three-letter');
    expect((q(f.el, '[data-both-submit]') as HTMLButtonElement).disabled).toBe(true);
    q(f.el, '[data-meet-mode=link]').click();
    await settle(f.fixture);
    expect(q(f.el, '[data-meet-form]')).toBeTruthy();
    expect(f.el.querySelector('[data-both-form]')).toBeNull();
  });

  it('is in French, with the no-break space before the colon', async () => {
    setLocale('fr');
    const f = await render(null, null, {}, null, none, null);
    expect(q(f.el, '[data-meet-mode=both]').textContent).toContain('Planifier pour les deux sur ce téléphone');
    expect(q(f.el, '[data-both-sub]').textContent).toContain('chiffré\u00a0:');
    await fillBoth(f);
    q(f.el, '[data-both-submit]').click();
    await settle(f.fixture);
    expect(q(f.el, '[data-meet-summary]').textContent).toContain('Vous\u00a0: YUL');
  });
});
