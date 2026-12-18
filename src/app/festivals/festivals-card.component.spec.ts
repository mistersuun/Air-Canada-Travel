import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n/locale';
import { THINGS_FIXTURE } from '../things/testing/things-fixture';
import { THINGS_FETCH, ThingsService } from '../things/things';
import { FESTIVALS_FETCH } from './festivals';
import { FestivalsCardComponent } from './festivals-card.component';
import { FESTIVALS_FIXTURE } from './testing/festivals-fixture';

describe('FestivalsCardComponent', () => {
  let fixture: ComponentFixture<FestivalsCardComponent>;
  let el: HTMLElement;
  const files: Record<string, unknown> = { TST: FESTIVALS_FIXTURE };

  async function render(inputs: Record<string, unknown>): Promise<void> {
    fixture = TestBed.createComponent(FestivalsCardComponent);
    el = fixture.nativeElement;
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    await fixture.whenStable();
    fixture.detectChanges();
  }
  const rows = () => Array.from(el.querySelectorAll('[data-festival]')).map(r => r.textContent!.replace(/\s+/g, ' ').trim());

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        { provide: FESTIVALS_FETCH, useValue: async (c: string) => files[c] ?? null },
        { provide: THINGS_FETCH, useValue: async () => THINGS_FIXTURE },
      ],
    });
  });

  it('shows month, name and link for each festival, and "Month not listed" when no source gives one', async () => {
    await render({ code: 'TST' });
    expect(rows()).toEqual([
      'July · Harbour Jazz Festival (opens in a new tab)Music',
      'January · Winter Lights (opens in a new tab)',
      'Month not listed · Film Days (opens in a new tab)Film',
    ]);
    expect(el.querySelector<HTMLAnchorElement>('[data-festival] a')!.href).toBe('https://jazz.example/');
    expect(el.querySelector('[data-festival-samemonth]')).toBeNull();   // no dates known, nothing marked
    expect(el.querySelector('[data-dated-event]')!.textContent).toContain('Salon du livre');
  });

  it('lists festivals in the months of the dates first and says so in words', async () => {
    await render({ code: 'TST', from: '2027-01-10', to: '2027-01-14' });
    expect(rows()[0]).toContain('January · Winter Lights');
    expect(rows()[0]).toContain('Same month as your dates');
    expect(el.querySelectorAll('[data-festival-samemonth]').length).toBe(1);
    expect(el.querySelector('[data-festivals]')!.textContent).toContain('Events on your dates');
    expect(el.querySelectorAll('[data-dated-event]').length).toBe(1);
    expect(el.querySelector('[data-dated-event]')!.textContent).toContain('Jan 10 – Jan 12');
    expect(el.querySelector('[data-dated-event]')!.textContent).toContain('Grand Palais');
    expect(el.querySelector('[data-dated-event]')!.textContent).not.toContain('(in French)');   // one note for the section, not a flag per row
    expect(el.querySelector('[data-dated-lang]')!.textContent).toContain('Titles are in French');
    expect(el.querySelector('[data-dated-until]')).toBeNull();
  });

  it('says so when no dated event falls on the dates', async () => {
    await render({ code: 'TST', from: '2027-06-01', to: '2027-06-05' });
    expect(el.querySelector('[data-dated-list]')).toBeNull();
    expect(el.querySelector('[data-dated-none]')!.textContent).toContain('No listed events on your dates.');
  });

  it('says the list ends instead of "none" when the dates run past the dated data', async () => {
    await render({ code: 'TST', from: '2027-08-01', to: '2027-08-05' });
    expect(el.querySelector('[data-dated-none]')).toBeNull();
    expect(el.querySelector('[data-dated-until]')!.textContent).toContain('Events are listed up to Jun 17, 2027.');
  });

  it('without datedUntil the horizon is six months after the build date', async () => {
    const { datedUntil: _omit, ...old } = FESTIVALS_FIXTURE;
    files['OLD'] = { ...old, generatedAt: '2026-12-20T05:20:00Z' };
    await render({ code: 'OLD', from: '2027-08-01', to: '2027-08-05' });
    expect(el.querySelector('[data-dated-until]')!.textContent).toContain('Jun 21, 2027');
  });

  it('credits each source with its licence, and links Wikivoyage once the things file is loaded', async () => {
    await render({ code: 'TST' });
    const credit = el.querySelector('[data-festivals-credit]')!;
    const txt = credit.textContent!.replace(/\s+/g, ' ');
    expect(txt).toContain('Festivals from Wikidata (CC0).');
    expect(txt).toContain('Events: Ville de Paris, Que faire à Paris, Open Database License (ODbL). This extract is shared under the same licence.');
    expect(txt).toContain('Data from Dec 16, 2026.');
    expect(Array.from(credit.querySelectorAll('a')).map(a => a.getAttribute('href'))).toEqual([
      'https://www.wikidata.org/', 'https://creativecommons.org/publicdomain/zero/1.0/',
      'https://opendata.paris.fr/explore/dataset/que-faire-a-paris-/', 'https://opendatacommons.org/licenses/odbl/1-0/',
    ]);
    expect(el.querySelector('[data-festivals-wikivoyage]')).toBeNull();   // the card fetches nothing it was not asked for
    await TestBed.inject(ThingsService).ensureLoaded('TST');
    fixture.detectChanges();
    expect(el.querySelector<HTMLAnchorElement>('[data-festivals-wikivoyage]')!.href).toBe('https://en.wikivoyage.org/wiki/Testville#Festivals_and_events');
  });

  it('renders nothing without a file', async () => {
    await render({ code: 'NOP' });
    expect(el.querySelector('[data-festivals]')).toBeNull();
  });

  it('shows more than five with a toggle', async () => {
    files['BIG'] = { ...FESTIVALS_FIXTURE, dated: [], recurring: Array.from({ length: 8 }, (_, i) => ({ ...FESTIVALS_FIXTURE.recurring[0], id: `Q${i + 10}`, name: { en: `Fest ${i}`, fr: null } })) };
    await render({ code: 'BIG' });
    expect(rows().length).toBe(5);
    (el.querySelector('[data-festivals-more]') as HTMLElement).click();
    fixture.detectChanges();
    expect(rows().length).toBe(8);
    expect((el.querySelector('[data-festivals-more]') as HTMLElement).getAttribute('aria-expanded')).toBe('true');
  });

  it('speaks Canadian French', async () => {
    setLocale('fr');
    await render({ code: 'TST', from: '2027-01-10', to: '2027-01-14' });
    expect(rows()[0]).toContain('janvier · Winter Lights');
    expect(rows()[0]).toContain('Même mois que vos dates');
    expect(rows()[0]).not.toContain('(en anglais)');
    expect(el.querySelector('[data-festivals]')!.textContent).toContain('Certains noms sont en anglais');
    expect(el.querySelector('[data-dated-lang]')).toBeNull();   // the Paris titles are French already
    expect(rows()[1]).toContain('juillet · Festival de jazz du port');
    expect(el.querySelector('[data-festivals]')!.textContent).toContain('Événements à vos dates');
    expect(el.querySelector('[data-festivals-credit]')!.textContent).toContain('Festivals tirés de');
  });
});
