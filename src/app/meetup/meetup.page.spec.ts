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
import { MEET_EN, MEET_FR } from './meetup-text';
import { MeetupPage } from './meetup.page';

const CLOCK = Date.parse('2027-01-04T15:00:00Z');
const F = '2027-01-01', T = '2027-03-31';
const ROUTES = [
  route('YUL', 'LIS', rec('AC880', '21:00', '09:00', F, T)), route('LIS', 'YUL', rec('AC881', '11:00', '13:30', F, T)),
  route('YYZ', 'LIS', rec('AC900', '20:00', '08:00', F, T)), route('LIS', 'YYZ', rec('AC901', '12:00', '15:00', F, T)),
  route('YUL', 'FAO', rec('AC70', '20:00', '08:00', F, T)), route('FAO', 'YUL', rec('AC71', '11:00', '13:00', F, T)),
];
const A: MeetSide = { home: 'YUL', carrier: 'AC', from: '2027-01-11', to: '2027-01-25', minNights: 2, maxNights: 7, maxStops: 0 };
const NONE = async () => ({ v: 1, rows: [] });
const B: MeetSide = { ...A, home: 'YYZ' };

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }, ms = 120) {
  for (let i = 0; i < 4; i++) {
    await fixture.whenStable();
    await new Promise(r => setTimeout(r, ms));
    fixture.detectChanges();
  }
}

interface Opts { fragment?: string | null; mine?: MeetSide | null; other?: MeetSide | null; names?: [string, string]; prefs?: object; session?: string | null; ts?: () => Promise<unknown> }

async function render(o: Opts = {}) {
  localStorage.removeItem('ac.meetup.mine.v1');
  sessionStorage.clear();
  if (o.mine || o.other || o.names) sessionStorage.setItem('ac.meetup.both.v1', JSON.stringify({ mine: o.mine ?? undefined, other: o.other ?? undefined, names: o.names }));
  if (o.session) sessionStorage.setItem('ac.meetup.invite.v1', o.session);
  const storage = new MemoryStorage();
  storage.setItem('ac.prefs.v1', JSON.stringify({ hub: 'YUL', ...(o.prefs ?? {}) }));
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]), { provide: PREFS_STORAGE, useValue: storage }, { provide: NOW, useValue: () => CLOCK },
      { provide: AIRPORTS_FETCH, useValue: async () => FIXTURE_AIRPORTS_FILE },
      { provide: TRANSAT_FETCH, useValue: o.ts ?? NONE },
      { provide: ActivatedRoute, useValue: { snapshot: { fragment: o.fragment ?? null } } },
    ],
  });
  const nav = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(MeetupPage);
  fixture.detectChanges();
  await settle(fixture);
  return { fixture, el: fixture.nativeElement as HTMLElement, nav };
}
type R = Awaited<ReturnType<typeof render>>;

const q = (el: HTMLElement, sel: string) => el.querySelector<HTMLElement>(sel)!;
const set = (el: HTMLElement, sel: string, v: string, ev = 'input') => {
  const i = q(el, sel) as HTMLInputElement;
  i.value = v; i.dispatchEvent(new Event(ev, { bubbles: true }));
};
const dests = (el: HTMLElement) => [...el.querySelectorAll('[data-meet-card]')].map(c => c.getAttribute('data-dest'));
const open = async (f: R, key: string) => {
  f.fixture.componentRef.setInput('to', key);
  f.fixture.detectChanges();
  await settle(f.fixture);
};

beforeEach(() => setScheduleSource(ROUTES));
afterEach(() => {
  resetScheduleSource();
  setLocale('en');
  localStorage.removeItem('ac.meetup.mine.v1');
});

describe('MeetupPage: the simple form', () => {
  it('starts from my airline and hub: two compact rows with segmented airline choices, no submit button, options collapsed', async () => {
    const { el } = await render({ prefs: { benefitAirlines: ['TS'], hub: 'YYZ' } });
    expect((q(el, '[data-meet-home="1"]') as HTMLInputElement).value).toBe('YYZ');
    expect((q(el, '[data-meet-airline="1TS"]') as HTMLInputElement).checked).toBe(true);
    expect((q(el, '[data-meet-airline="1AC"]') as HTMLInputElement).checked).toBe(false);
    expect(q(el, '[data-meet-airline="2TS"]').getAttribute('type')).toBe('radio');
    expect(q(el, '[data-meet-airline="1TS"]').closest('[role=radiogroup]')!.getAttribute('aria-label')).toContain('You');
    expect(el.querySelectorAll('[data-person]')).toHaveLength(2);
    expect(el.querySelector('button[type=submit]')).toBeNull();
    expect((q(el, '[data-meet-more]') as HTMLDetailsElement).open).toBe(false);
    expect(q(el, '[data-meet-need]')).toBeTruthy();   // the other airport is still empty
    expect(q(el, '[data-back]')).toBeTruthy();
    expect(q(el, '[data-home]')).toBeTruthy();
    expect(q(el, '[data-meet-dates-default]').textContent).toContain('Next 60 days');
  });

  it('shows where you both fly as soon as the second airport is typed: cards with a line per person and a day strip', async () => {
    const f = await render();
    set(f.el, '[data-meet-home="2"]', 'yyz');
    await settle(f.fixture);
    expect(dests(f.el)).toContain('LIS');
    expect(dests(f.el)).not.toContain('FAO');   // only YUL flies there
    const card = q(f.el, '[data-meet-card][data-dest=LIS]');
    expect(card.querySelector('[data-line=you]')!.textContent).toBe('You · Air Canada · daily nonstop');
    expect(card.querySelector('[data-line=them]')!.textContent).toBe('Them · Air Canada · daily nonstop');
    expect(card.querySelectorAll('[data-strip] .sc:not(.lab)')).toHaveLength(14);
    expect(card.querySelectorAll('[data-strip] .sc.both').length).toBeGreaterThan(0);
    expect(card.textContent).toContain('shared days');
    expect(card.querySelector('[data-row-label=you]')!.textContent).toBe('You');
    expect(card.querySelector('[data-row-label=them]')!.textContent).toBe('Them');
    expect(card.querySelector('[data-strip]')!.getAttribute('aria-label')).toContain('Top row: You. Bottom row: Them.');
    expect(card.getAttribute('aria-label')).toContain('Lisbon');
    expect(card.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);   // the strip caption is a written date, never a raw key
    expect(q(f.el, '[data-meet-count]').textContent).toContain('you both fly to');
    expect(q(f.el, '[data-meet-live]').textContent).toContain('you both fly to');
  });

  it('a TS route-only row to Paris (no days, one way) with AC YUL–CDG lists Paris: "season only, days not published"', async () => {
    setScheduleSource([...ROUTES, route('YUL', 'CDG', rec('AC870', '21:00', '10:00', F, T)), route('CDG', 'YUL', rec('AC871', '12:00', '14:00', F, T))]);
    const ts = async () => ({ v: 1, rows: [{ from: 'YYZ', to: 'CDG', validFrom: '2026-10-25', validTo: '2027-03-27', source: 'https://example.com/x', checked: '2026-12-17', confidence: 'route' }] });
    const f = await render({ other: { ...A, home: 'YYZ', carrier: 'TS' }, ts });
    const card = q(f.el, '[data-meet-card][data-dest=CDG]');
    expect(card.textContent).toContain('Paris');
    expect(card.querySelector('[data-line=you]')!.textContent).toBe('You · Air Canada · daily nonstop');
    expect(card.querySelector('[data-line=them]')!.textContent).toBe('Them · Air Transat · season only, days not published');
    expect(card.textContent).toContain('Days to check');
    expect(q(f.el, '[data-meet-ts]').textContent).toContain('not affiliated with Air Transat');
    expect(card.querySelectorAll('.dot[data-s=unk]').length).toBeGreaterThan(0);
  });

  it('Air Transat rows load only when someone uses them', async () => {
    const fetched = vi.fn(NONE);
    const f = await render({ other: { ...A, home: 'YYZ' }, ts: fetched });
    expect(fetched).not.toHaveBeenCalled();
    (q(f.el, '[data-meet-airline="2TS"]') as HTMLInputElement).click();
    await settle(f.fixture);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect((q(f.el, '[data-meet-airline="2AC"]') as HTMLInputElement).checked).toBe(false);
  });

  it('names and nights live under More options; names label the rows and cards', async () => {
    const f = await render({ other: { ...A, home: 'YYZ' }, names: ['Alex', 'Sam'] });
    expect(q(f.el, '[data-person="1"]').textContent).toContain('Alex');
    expect(q(f.el, '[data-meet-card][data-dest=LIS] [data-line=them]').textContent).toContain('Sam ·');
    expect(q(f.el, '[data-meet-more]').contains(q(f.el, '[data-meet-name="1"]'))).toBe(true);
    expect(q(f.el, '[data-meet-more]').contains(q(f.el, '[data-meet-min]'))).toBe(true);
    expect(q(f.el, '[data-meet-more]').contains(q(f.el, '[data-meet-stops]'))).toBe(true);
  });

  it('a bad or empty airport says so briefly and shows no results', async () => {
    const f = await render();
    set(f.el, '[data-meet-home="2"]', 'Y');
    await settle(f.fixture);
    expect(q(f.el, '[data-person="2"]').textContent).toContain('three-letter');
    expect(f.el.querySelector('[data-meet-card]')).toBeNull();
    expect(q(f.el, '[data-meet-need]')).toBeTruthy();
  });

  it('dates are optional: changing them re-searches, and reset returns to the next 60 days', async () => {
    const f = await render({ other: { ...A, home: 'YYZ' } });
    set(f.el, '[data-meet-from]', '2027-01-11', 'change');
    set(f.el, '[data-meet-to]', '2027-01-12', 'change');
    await settle(f.fixture);
    expect(q(f.el, '[data-meet-card][data-dest=LIS]').textContent).toContain('2 shared days');
    q(f.el, '[data-meet-dates-reset]').click();
    await settle(f.fixture);
    expect(q(f.el, '[data-meet-dates-default]')).toBeTruthy();
    expect((q(f.el, '[data-meet-from]') as HTMLInputElement).value).toBe('2027-01-04');
  });

  it('a double change runs one search and a stale search never overwrites a newer one', async () => {
    const f = await render({ other: { ...A, home: 'YYZ' } });
    const page = f.fixture.componentInstance as unknown as { run(a: MeetSide, b: MeetSide): Promise<void> };
    const slow = page.run({ ...A, from: '2027-01-04', to: '2027-03-01' }, { ...A, home: 'YYZ', from: '2027-01-04', to: '2027-03-01' });
    const fast = page.run({ ...A, from: '2027-05-01', to: '2027-05-03' }, { ...A, home: 'YYZ', from: '2027-05-01', to: '2027-05-03' });
    await Promise.all([slow, fast]);
    await settle(f.fixture);
    expect(q(f.el, '[data-meet-none]').getAttribute('data-meet-none')).toBe('outsideData');   // the newer search is what is shown
  });

  it('says why there is nothing: Air Transat not loaded, dates past', async () => {
    const f = await render({ other: { ...A, home: 'YYZ', carrier: 'TS' }, ts: async () => { throw new Error('offline'); } });
    expect(q(f.el, '[data-meet-none]').getAttribute('data-meet-none')).toBe('tsUnavailable');
    expect(q(f.el, '[data-meet-none]').textContent).toContain('Air Transat flights could not be loaded');
    TestBed.resetTestingModule();
    const p = await render({ mine: { ...A, from: '2026-11-01', to: '2026-11-20' }, other: { ...A, home: 'YYZ', from: '2026-11-01', to: '2026-11-20' } });
    expect(q(p.el, '[data-meet-none]').getAttribute('data-meet-none')).toBe('pastWindow');
  });

  it('keeps the form across a reload in this tab', async () => {
    const f = await render({ other: { ...A, home: 'YYZ' }, names: ['', 'Sam'] });
    (q(f.el, '[data-meet-airline="2TS"]') as HTMLInputElement).click();
    await settle(f.fixture);
    const saved = JSON.parse(sessionStorage.getItem('ac.meetup.both.v1')!);
    TestBed.resetTestingModule();
    const again = await render({ ...saved });
    expect((q(again.el, '[data-meet-home="2"]') as HTMLInputElement).value).toBe('YYZ');
    expect((q(again.el, '[data-meet-airline="2TS"]') as HTMLInputElement).checked).toBe(true);
    expect((q(again.el, '[data-meet-name="2"]') as HTMLInputElement).value).toBe('Sam');
  });
});

describe('MeetupPage: details', () => {
  it('opening a card navigates to the place', async () => {
    const f = await render({ other: { ...A, home: 'YYZ' } });
    q(f.el, '[data-meet-card][data-dest=LIS]').click();
    expect(f.nav).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { to: 'LIS' }, preserveFragment: true }));
  });

  it('shows flights and times for both, Compare airlines, and adds only my side to my trips', async () => {
    const f = await render({ other: { ...A, home: 'YYZ' }, names: ['Alex', 'Sam'] });
    await open(f, 'LIS');
    expect(q(f.el, '[data-meet-title]').textContent).toContain('Lisbon');
    const w = q(f.el, '[data-meet-window]');
    expect(w.querySelector('[data-col=you]')!.textContent).toContain('AC880');
    expect(w.querySelector('[data-col=you]')!.textContent).toContain('Alex');
    expect(w.querySelector('[data-col=them]')!.textContent).toContain('AC900');
    expect(q(f.el, '[data-meet-added-note]').textContent).toContain('for Alex only');
    expect(q(f.el, '[data-meet-compare]').getAttribute('href')).toContain('/compare-airlines/LIS');
    const trips = TestBed.inject(TripsService);
    const before = trips.file().trips.length;
    q(w, '[data-add-trip]').click();
    expect(trips.file().trips.length).toBe(before + 1);
    expect(trips.file().trips.at(-1)!.homeAirport).toBe('YUL');
    expect(f.nav).toHaveBeenCalled();
  });

  it('a route-only Air Transat person: their flights say days not published, with a link to airtransat.com', async () => {
    setScheduleSource([...ROUTES, route('YUL', 'CDG', rec('AC870', '21:00', '10:00', F, T)), route('CDG', 'YUL', rec('AC871', '12:00', '14:00', F, T))]);
    const ts = async () => ({ v: 1, rows: [{ from: 'YYZ', to: 'CDG', validFrom: '2026-10-25', validTo: '2027-03-27', source: 'https://example.com/x', checked: '2026-12-17', confidence: 'route' }] });
    const f = await render({ other: { ...A, home: 'YYZ', carrier: 'TS' }, ts });
    await open(f, 'CDG');
    const them = q(f.el, '[data-meet-window] [data-col=them]');
    expect(them.textContent).toContain('Days not published');
    expect(them.textContent).toContain('airtransat.com');
  });

  it('shows who flies when meeting at a home city, and the host sees "no flight needed"', async () => {
    setScheduleSource([...ROUTES, route('YYZ', 'YUL', rec('AC400', '08:00', '09:15', F, T)), route('YUL', 'YYZ', rec('AC401', '18:00', '19:20', F, T))]);
    const f = await render({ other: { ...A, home: 'YYZ' } });
    const card = q(f.el, '[data-meet-card][data-dest=YYZ]');
    expect(card.querySelector('[data-line=them]')!.textContent).toContain('lives here');
    await open(f, 'YYZ');
    expect(q(f.el, '[data-meet-host]').textContent).toContain('only you fly');
    expect(q(f.el, '[data-meet-athome]').textContent).toContain('no flight needed');
    expect(q(f.el, '[data-meet-window] [data-col=you]').textContent).toContain('AC401');
  });
});

describe('MeetupPage: invite links (under More options)', () => {
  it('makes an invite link with the privacy warning and a QR toggle, and keeps nothing on a server', async () => {
    const f = await render({ other: { ...A, home: 'YYZ' } });
    expect(q(f.el, '[data-meet-more]').contains(q(f.el, '[data-meet-make-link]'))).toBe(true);
    q(f.el, '[data-meet-make-link]').click();
    await settle(f.fixture);
    const link = (q(f.el, '[data-meet-link]') as HTMLInputElement).value;
    expect(link).toContain('/meetup#i=');
    expect(link).not.toContain('YUL');
    expect(q(f.el, '[data-meet-warn]').textContent).toContain('Anyone with this link can read the airport');
    expect(q(f.el, '[data-qr-toggle]')).toBeTruthy();
    expect(q(f.el, '[data-meet-share]')).toBeTruthy();
    expect(sessionStorage.getItem('ac.meetup.invite.v1')).toContain('/meetup#i=');
  });

  it('keeps my invite link across a reload in this tab', async () => {
    const f = await render({ other: { ...A, home: 'YYZ' } });
    q(f.el, '[data-meet-make-link]').click();
    await settle(f.fixture);
    const link = (q(f.el, '[data-meet-link]') as HTMLInputElement).value;
    const stash = sessionStorage.getItem('ac.meetup.invite.v1');
    TestBed.resetTestingModule();
    const again = await render({ session: stash, other: { ...A, home: 'YYZ' } });
    expect((q(again.el, '[data-meet-link]') as HTMLInputElement).value).toBe(link);
  });

  it('opens an invite: their side is filled in, results show at once, and my reply link carries both sides', async () => {
    const link = await buildMeetLink('https://example.com', { kind: 'invite', a: A });
    const f = await render({ fragment: link.slice(link.indexOf('#') + 1), mine: { ...A, home: 'YYZ' } });
    expect(q(f.el, '[data-meet-invited]')).toBeTruthy();
    expect((q(f.el, '[data-meet-home="2"]') as HTMLInputElement).value).toBe('YUL');
    expect(dests(f.el)).toContain('LIS');
    q(f.el, '[data-meet-make-link]').click();
    await settle(f.fixture);
    expect((q(f.el, '[data-meet-link]') as HTMLInputElement).value).toContain('/meetup#i=');
    expect(q(f.el, '[data-meet-make-link]').textContent).toContain('reply link');
  });

  it('an old reply link still opens: both sides, same places, and a pasted reply works too', async () => {
    const reply = await buildMeetLink('https://example.com', { kind: 'reply', a: A, b: { ...A, home: 'YYZ' } });
    const f = await render({ fragment: reply.slice(reply.indexOf('#') + 1) });
    expect((q(f.el, '[data-meet-home="1"]') as HTMLInputElement).value).toBe('YUL');
    expect((q(f.el, '[data-meet-home="2"]') as HTMLInputElement).value).toBe('YYZ');
    expect(dests(f.el)).toContain('LIS');
    TestBed.resetTestingModule();
    const g = await render({ other: { ...A, home: 'SYD' } });
    set(g.el, '[data-meet-reply]', reply);
    g.fixture.detectChanges();
    q(g.el, '[data-meet-use-reply]').click();
    await settle(g.fixture);
    expect((q(g.el, '[data-meet-home="2"]') as HTMLInputElement).value).toBe('YYZ');
    set(g.el, '[data-meet-reply]', 'nope');
    g.fixture.detectChanges();
    q(g.el, '[data-meet-use-reply]').click();
    await settle(g.fixture);
    expect(g.el.textContent).toContain('not a reply link');
  });

  it('says so when a link is cut or altered, and keeps the form usable', async () => {
    const link = await buildMeetLink('https://example.com', { kind: 'invite', a: A });
    const f = await render({ fragment: link.slice(link.indexOf('#') + 1, -8) });
    expect(q(f.el, '[data-meet-bad]').textContent).toContain('can’t be opened');
    expect(q(f.el, '[data-meet-form]')).toBeTruthy();
  });

  it('says an old-format link (two airlines) cannot be read', async () => {
    const f = await render({ fragment: 'i=AAAAAAAAAAAAAAAAAAAAAA&n=AAAAAAAAAAAAAAAA&k=' + 'A'.repeat(43) + '&c=' + 'A'.repeat(40) });
    expect(q(f.el, '[data-meet-bad]')).toBeTruthy();   // undecodable here; the old-format message is covered in meetup-link.spec
  });
});

describe('MeetupPage: French', () => {
  it('is in French, with the no-break space before a colon', async () => {
    setLocale('fr');
    const f = await render({ other: { ...A, home: 'YYZ' } });
    expect(q(f.el, '[data-meet-title]').textContent).toContain('Rencontre');
    expect(q(f.el, '[data-meet-more] summary').textContent).toContain('Plus d’options');
    expect(q(f.el, '[data-meet-card][data-dest=LIS] [data-line=you]').textContent).toBe('Vous · Air Canada · tous les jours, direct');
    expect(q(f.el, '[data-meet-foot]').textContent).toContain('Horaires seulement\u00a0:');
    const lis = q(f.el, '[data-meet-card][data-dest=LIS]');
    expect(lis.querySelector('b')!.textContent).toBe('Lisbonne');
    expect(lis.querySelector('[data-row-label=you]')!.textContent).toBe('Vous');
    expect(lis.querySelector('[data-strip]')!.getAttribute('aria-label')).toContain('Rangée du haut\u00a0: Vous');
    expect(q(f.el, '[data-meet-home="1"]').closest('.prow, div')!.parentElement!.textContent).toContain('Montréal');
    await open(f, 'YYZ');
    expect(MEET_FR['meetup.host.you']).toContain('\u00a0:');
  });

  it('every message has a French twin, with fr-CA spacing before : ? ! and no hard-coded plain space', () => {
    expect(Object.keys(MEET_FR).sort()).toEqual(Object.keys(MEET_EN).sort());
    for (const [k, v] of Object.entries(MEET_FR)) {
      expect(v, k).not.toMatch(/ [:?!;]/);
      if (/[:]/.test(v.replace(/\{[^}]*\}/g, ''))) expect(v, k).toMatch(/\u00a0:/);
    }
  });
});
