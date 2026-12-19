import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgTemplateOutlet, PlatformLocation } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HomeButtonComponent } from '../components/shared/home-button.component';
import { IconComponent } from '../components/shared/icons.component';
import { getRouteSchedules } from '../data/schedule-index';
import { HUBS } from '../data/destinations';
import { shareOrCopy } from '../group/share-link';
import { placeFromDestination } from '../places/place';
import { TRANSAT_FETCH } from '../planner/transat.service';
import { TRANSAT_HOST, TRANSAT_LIVE_SITE, TRANSAT_SITE, decodeTransat, type TransatRow } from '../planner/transat';
import { tt } from '../planner/transat-text';
import { AppStateService } from '../state/app-state.service';
import { PrefsService } from '../state/prefs.service';
import { TripsService } from '../trips/trips.service';
import { airportDisplayName, dayLabel } from '../ui/format';
import { QrLinkComponent } from '../ui/qr-link.component';
import { tripPath } from '../ui/links';
import { isHub } from '../utils/airports';
import { flagFromIso2 } from '../utils/flags';
import { addDays, formatClock, formatKey, isDateKey, weekdayIndex, weekdayLetters, weekdayShort } from '../utils/time';
import { CARRIERS, MAX_NIGHTS, MAX_WINDOW_DAYS, cityKey, computeDetail, computeMeetup, reachSet, sanitizeSide, type Carrier, type MeetDetail, type MeetPart, type MeetPlace, type MeetResult, type MeetSide, type MeetTrip, type MeetWindow, type PersonPlace } from './meetup';
import { buildMeetLink, looksLikeMeetLink, parseMeetFragment, type MeetPayload } from './meetup-link';
import { mt } from './meetup-text';

const STORE_KEY = 'ac.meetup.mine.v1';
const HOME_HHMM = '22:00';
/** Results follow the inputs after this pause (ms), so typing a code does not search on every key. */
const DEBOUNCE_MS = 200;
/** Days shown in a card's strip. */
const STRIP_DAYS = 14;
/** The default search: the next this many days. */
const DEFAULT_DAYS = MAX_WINDOW_DAYS;

/** The invite link and the form survive a reload in this tab only (sessionStorage), never across sessions. */
const INVITE_KEY = 'ac.meetup.invite.v1';
/** The form (both people, names, dates): this tab only, never sent anywhere. */
const BOTH_KEY = 'ac.meetup.both.v1';
interface BothSaved { mine?: unknown; other?: unknown; names?: unknown; dates?: unknown }
function readSession<T>(key: string): T | null {
  try { return JSON.parse(globalThis.sessionStorage?.getItem(key) ?? 'null') as T | null; } catch { return null; }
}
function writeSession(key: string, v: unknown): void {
  try { if (v === null) globalThis.sessionStorage?.removeItem(key); else globalThis.sessionStorage?.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable: fine */ }
}

/** The Air Transat rows, loaded once per fetcher (a new fetcher, e.g. in a test, loads again). */
let tsCache: { fetcher: unknown; rows: Promise<readonly TransatRow[]> } | null = null;

function readStored(): unknown {
  try { return JSON.parse(globalThis.localStorage?.getItem(STORE_KEY) ?? 'null'); } catch { return null; }
}
/** A side from storage while a form is being filled in: the home may be partial or empty, the rest must be sound. */
function looseSide(raw: unknown, fallback: MeetSide): MeetSide {
  const rec = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const home = typeof rec['home'] === 'string' ? rec['home'].toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) : fallback.home;
  const ok = sanitizeSide({ ...rec, home: 'YUL' });
  return ok ? { ...ok, home } : { ...fallback, home };
}
function cleanName(v: unknown): string {
  // eslint-disable-next-line no-control-regex
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 24) : '';
}
function writeStored(s: MeetSide): void {
  try { globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify({ ...s, from: '2000-01-01', to: '2000-01-02' })); } catch { /* storage unavailable: fine */ }
}
const IATA = /^[A-Z]{3}$/;

interface StripCol { letter: string; a: 'on' | 'off' | 'unk'; b: 'on' | 'off' | 'unk'; both: boolean }
interface CardView {
  place: MeetPlace;
  name: string;
  flag: string;
  you: string;
  them: string;
  tag: string;
  tone: 'good' | 'warn' | 'none';
  cols: StripCol[];
  caption: string;
  aria: string;
  stripAria: string;
  youShort: string;
  themShort: string;
}

/**
 * Meet up (/meetup, /meetup#<invite>): where do you both fly? Two compact rows (airport + airline), results follow
 * as you type: one card per city with a two-week strip of who flies when. Tap a card for flights and times. Everything
 * runs on the phone; the optional invite and reply links carry the sides in the URL fragment (meetup-link.ts). Facts only.
 */
@Component({
  selector: 'app-meetup-page',
  standalone: true,
  imports: [HomeButtonComponent, IconComponent, QrLinkComponent, NgTemplateOutlet, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui-page ui-page--bare mu">
      <div class="top">
        <button type="button" class="ui-circ ui-circ--glass" [attr.aria-label]="mt('meetup.back')" (click)="back()" data-back>
          <app-icon name="arrow-left" [size]="18" />
        </button>
        <span class="ui-circs"><app-home-button /></span>
      </div>

      @if (detail(); as d) {
        <h1 class="ttl" tabindex="-1" data-meet-title><span aria-hidden="true">{{ flagOf(d.key) }}</span> {{ detailTitle(d) }}</h1>
        @if (hostLabel(d); as hl) { <p class="ui-sub" data-meet-host>{{ hl }}</p> }
        @if (detailBusy()) { <p class="ui-sub" data-meet-working>{{ mt('meetup.working') }}</p> }
        @for (w of d.windows; track w.start + w.end; let i = $index) {
          <section class="ui-card win" [attr.aria-labelledby]="'w' + i" data-meet-window>
            <h2 class="ui-h3" [id]="'w' + i">{{ mt('meetup.together', { range: range(w) }) }} · {{ mt('meetup.nights', { n: w.nights }) }}</h2>
            <div class="cols">
              @for (c of columns(w); track c.who) {
                <div class="col" [attr.data-col]="c.who">
                  <h3 class="who">{{ c.title }} <span class="tn">· {{ mt('meetup.from2', { home: c.home }) }}</span></h3>
                  <p class="ui-sub tn">{{ mt('meetup.there', { start: day(c.part.arrive), end: day(c.part.leave) }) }}</p>
                  @if (c.part.stays) {
                    <p class="ui-label" data-meet-athome>{{ mt('meetup.athome') }}</p>
                  } @else {
                    <p class="ui-label">{{ mt('meetup.going') }}</p>
                    <ul class="trips">@for (o of c.part.out.slice(0, 2); track $index) { <li [attr.data-conf]="o.conf"><ng-container [ngTemplateOutlet]="tripT" [ngTemplateOutletContext]="{ $implicit: o }" /></li> }</ul>
                    <p class="ui-label">{{ mt('meetup.returning') }}</p>
                    <ul class="trips">@for (o of c.part.back.slice(0, 2); track $index) { <li [attr.data-conf]="o.conf"><ng-container [ngTemplateOutlet]="tripT" [ngTemplateOutletContext]="{ $implicit: o }" /></li> }</ul>
                  }
                </div>
              }
            </div>
            @if (canAdd(w)) {
              <button type="button" class="ui-btn ui-btn--dark add" (click)="addToTrips(d, w)" data-add-trip
                      [attr.aria-label]="mt('meetup.addTripAria', { range: range(w), place: place(d.key) })">{{ mt('meetup.addTrip') }}</button>
            }
          </section>
        } @empty {
          @if (!detailBusy()) {
            <section class="ui-card win" data-meet-flights>
              <p class="ui-sub">{{ mt('meetup.noStay', { n: minNights() }) }}</p>
              <div class="cols">
                @for (c of flightCols(d); track c.who) {
                  <div class="col" [attr.data-col]="c.who">
                    <h3 class="who">{{ c.title }} <span class="tn">· {{ mt('meetup.from2', { home: c.home }) }}</span></h3>
                    @if (c.stays) {
                      <p class="ui-label" data-meet-athome>{{ mt('meetup.athome') }}</p>
                    } @else {
                      <p class="ui-label">{{ mt('meetup.going') }}</p>
                      <ul class="trips">@for (f of c.out; track f.date) { <li [attr.data-conf]="f.trips[0].conf"><ng-container [ngTemplateOutlet]="tripT" [ngTemplateOutletContext]="{ $implicit: f.trips[0] }" /></li> }</ul>
                      <p class="ui-label">{{ mt('meetup.returning') }}</p>
                      <ul class="trips">@for (f of c.back; track f.date) { <li [attr.data-conf]="f.trips[0].conf"><ng-container [ngTemplateOutlet]="tripT" [ngTemplateOutletContext]="{ $implicit: f.trips[0] }" /></li> }</ul>
                    }
                  </div>
                }
              </div>
              @if (d.solo && canAdd(d.solo)) {
                <button type="button" class="ui-btn ui-btn--dark add" (click)="addToTrips(d, d.solo)" data-add-trip
                        [attr.aria-label]="mt('meetup.addTripAria', { range: range(d.solo), place: place(d.key) })">{{ mt('meetup.addTrip') }}</button>
              }
            </section>
          }
        }
        @if (d.windows.length || d.solo) { <p class="hint" data-meet-added-note>{{ mt('meetup.addedNote', { who: names()[0] || mt('meetup.whoYou') }) }}</p> }
        <a class="ui-btn ui-btn--ghost cmp" [routerLink]="['/compare-airlines', d.key]" [queryParams]="{ from: mine().home }" data-meet-compare>{{ mt('meetup.compare') }}</a>
      } @else {
        <h1 class="ttl" tabindex="-1" data-meet-title>{{ mt('meetup.title') }}</h1>
        <p class="ui-sub">{{ mt('meetup.sub') }}</p>
        @if (bad(); as b) { <p class="err" role="alert" data-meet-bad>{{ b === 'old' ? mt('meetup.badLinkOld') : mt('meetup.badLink') }}</p> }
        @if (incoming()) { <p class="hint" data-meet-invited>{{ mt('meetup.invited') }}</p> }

        <form class="ui-card form" (submit)="$event.preventDefault()" novalidate data-meet-form>
          @for (n of persons; track n) {
            <div class="prow" [attr.data-person]="n">
              <span class="pwho" [id]="'mu-w' + n">{{ whoLabel(n) }}</span>
              <input class="inp tn home" type="text" maxlength="3" autocapitalize="characters" autocomplete="off" spellcheck="false" list="mu-airports" [placeholder]="n === 1 ? 'YUL' : 'YYZ'"
                     [attr.aria-label]="mt('meetup.homeAria', { who: whoLabel(n) })" [attr.aria-describedby]="'mu-h' + n" [attr.aria-invalid]="homeErr(n) && sideOf(n).home ? 'true' : null"
                     [value]="sideOf(n).home" (input)="setHome(n, $event)" [attr.data-meet-home]="n">
              <div class="seg" role="radiogroup" [attr.aria-label]="mt('meetup.airlineAria', { who: whoLabel(n) })">
                @for (a of carriers; track a) {
                  <label class="opt" [class.on]="sideOf(n).carrier === a">
                    <input class="ui-visually-hidden" type="radio" [name]="'mu-al' + n" [value]="a" [checked]="sideOf(n).carrier === a" (change)="setCarrier(n, a)" [attr.data-meet-airline]="n + a">
                    <span>{{ carrierName(a) }}</span>
                  </label>
                }
              </div>
              <span class="hint ph" [id]="'mu-h' + n">@if (sideOf(n).home && homeErr(n)) { {{ homeErr(n) }} } @else if (noFlights(n)) { {{ mt('meetup.homeNone', { code: sideOf(n).home }) }} } @else if (sideOf(n).home) { {{ airportDisplayName(sideOf(n).home) }} }</span>
            </div>
          }
          <datalist id="mu-airports">@for (c of airportCodes; track c) { <option [value]="c">{{ airportDisplayName(c) }}</option> }</datalist>

          <fieldset class="dates">
            <legend class="lbl">{{ mt('meetup.dates') }}</legend>
            <label class="fld" for="mu-from"><span class="hint">{{ mt('meetup.from') }}</span>
              <input id="mu-from" class="inp" type="date" [min]="today()" [value]="mine().from" (change)="setDate('from', $event)" data-meet-from></label>
            <label class="fld" for="mu-to"><span class="hint">{{ mt('meetup.to') }}</span>
              <input id="mu-to" class="inp" type="date" [min]="mine().from" [value]="mine().to" (change)="setDate('to', $event)" data-meet-to></label>
          </fieldset>
          @if (datesError()) { <p class="err" role="alert">{{ mt('meetup.datesBad') }}</p> }
          @else if (windowCut()) { <p class="hint">{{ mt('meetup.windowCut', { n: maxDays }) }}</p> }
          @else if (isDefaultDates()) { <p class="hint" data-meet-dates-default>{{ mt('meetup.datesDefault', { n: maxDays }) }}</p> }
          @else { <button type="button" class="ui-btn ui-btn--ghost small-btn" (click)="resetDates()" data-meet-dates-reset>{{ mt('meetup.datesReset', { n: maxDays }) }}</button> }

          <details class="more" [open]="moreOpen()" (toggle)="moreOpen.set($any($event.target).open)" data-meet-more>
            <summary>{{ mt('meetup.more') }}</summary>
            <div class="more-in">
              <h2 class="ui-h3">{{ mt('meetup.names') }}</h2>
              <div class="two">
                @for (n of persons; track n) {
                  <label class="fld" [for]="'mu-name' + n">
                    <span class="lbl">{{ whoPlain(n) }}</span>
                    <input [id]="'mu-name' + n" class="inp" type="text" maxlength="24" autocomplete="off" [placeholder]="mt('meetup.name')" [value]="names()[n - 1]" (input)="setName(n, $event)" [attr.data-meet-name]="n">
                  </label>
                }
              </div>
              <div class="two">
                <label class="fld" for="mu-min"><span class="lbl">{{ mt('meetup.minNights') }}</span>
                  <input id="mu-min" class="inp tn" type="number" inputmode="numeric" min="1" [max]="maxNightsCap" [value]="mine().minNights" (change)="setNights('minNights', $event)" data-meet-min></label>
                <label class="fld" for="mu-max"><span class="lbl">{{ mt('meetup.maxNights') }}</span>
                  <input id="mu-max" class="inp tn" type="number" inputmode="numeric" min="1" [max]="maxNightsCap" [value]="mine().maxNights" (change)="setNights('maxNights', $event)" data-meet-max></label>
              </div>
              <label class="fld" for="mu-stops"><span class="lbl">{{ mt('meetup.stops') }}</span>
                <select id="mu-stops" class="inp" (change)="setStops($event)" data-meet-stops>
                  <option value="0" [selected]="mine().maxStops === 0">{{ mt('meetup.stops0') }}</option>
                  <option value="1" [selected]="mine().maxStops === 1">{{ mt('meetup.stops1') }}</option>
                </select></label>

              <h2 class="ui-h3">{{ mt('meetup.linkTitle') }}</h2>
              <p class="hint">{{ mt('meetup.linkHint') }}</p>
              @if (linkFailed()) { <p class="err" role="alert" data-meet-link-error>{{ mt('meetup.linkError') }}</p> }
              <button type="button" class="ui-btn ui-btn--ghost" (click)="makeLink()" [disabled]="!!bothError() || linkBusy()" data-meet-make-link>{{ incoming() ? mt('meetup.makeReply') : mt('meetup.makeInvite') }}</button>
              @if (link()) {
                <section class="linkbox" data-meet-invite>
                  <p class="warn" role="note" data-meet-warn>{{ mt('meetup.warn') }}</p>
                  <input class="inp link tn" type="text" readonly [value]="link()" [attr.aria-label]="incoming() ? mt('meetup.replyBox') : mt('meetup.linkBox')" (focus)="selectAll($event)" data-meet-link>
                  <div class="acts">
                    <button type="button" class="ui-btn ui-btn--dark" (click)="share(false)" data-meet-share>{{ mt('meetup.share') }}</button>
                    <button type="button" class="ui-btn ui-btn--ghost" (click)="share(true)" data-meet-copy>{{ mt('meetup.copy') }}</button>
                  </div>
                  <app-qr-link [url]="link()" [note]="mt('meetup.qrNote')" />
                </section>
              }
              <label class="fld" for="mu-reply"><span class="lbl">{{ mt('meetup.pasteReply') }}</span>
                <input id="mu-reply" class="inp tn" type="text" autocomplete="off" [value]="reply()" (input)="reply.set($any($event.target).value)" data-meet-reply></label>
              @if (replyBad()) { <p class="err" role="alert">{{ mt('meetup.badReply') }}</p> }
              <button type="button" class="ui-btn ui-btn--ghost" [disabled]="!reply()" (click)="useReply()" data-meet-use-reply>{{ mt('meetup.showMatches') }}</button>
            </div>
          </details>
        </form>

        <p class="ui-visually-hidden" role="status" aria-live="polite" data-meet-live>{{ announce() }}</p>
        @if (!ready()) {
          <p class="ui-sub" data-meet-need>{{ mt('meetup.homeNeed') }}</p>
        } @else {
          @if (working() && !result()) { <p class="ui-sub" data-meet-working>{{ mt('meetup.working') }}</p> }
          @if (result(); as r) {
            <div [attr.aria-busy]="working()" [class.busy]="working()">
              @if (r.places.length) {
                <h2 class="ui-h2 res-h" tabindex="-1" data-meet-count>{{ mt('meetup.count', { n: r.total }) }}</h2>
                <ul class="cards">
                  @for (c of cards(); track c.place.key) {
                    <li>
                      <button type="button" class="card" (click)="openDest(c.place.key)" [attr.aria-label]="c.aria" data-meet-card [attr.data-dest]="c.place.key" [attr.data-tier]="c.place.tier">
                        <span class="c-t"><span class="flag" aria-hidden="true">{{ c.flag }}</span><b>{{ c.name }}</b><span class="tag" [attr.data-tone]="c.tone">{{ c.tag }}</span></span>
                        <span class="c-s" data-line="you">{{ c.you }}</span>
                        <span class="c-s" data-line="them">{{ c.them }}</span>
                        <span class="strip" role="img" [attr.aria-label]="c.stripAria" data-strip>
                          <span class="sc lab" aria-hidden="true" data-strip-labels>
                            <span class="sl">&nbsp;</span>
                            <span class="rl" data-row-label="you">{{ c.youShort }}</span>
                            <span class="rl" data-row-label="them">{{ c.themShort }}</span>
                            <span class="bar"></span>
                          </span>
                          @for (col of c.cols; track $index) {
                            <span class="sc" [class.both]="col.both">
                              <span class="sl">{{ col.letter }}</span>
                              <span class="dot" [attr.data-s]="col.a"></span>
                              <span class="dot" [attr.data-s]="col.b"></span>
                              <span class="bar"></span>
                            </span>
                          }
                        </span>
                        <span class="cap tn" aria-hidden="true">{{ c.caption }}</span>
                      </button>
                    </li>
                  }
                </ul>
              } @else if (!working()) {
                <p class="ui-sub" [attr.data-meet-none]="r.why ?? 'none'" [attr.role]="r.why ? 'alert' : null">{{ whyText(r) }}</p>
              }
              @if (r.truncated) { <p class="hint" role="note" data-meet-truncated>{{ mt('meetup.truncated', { scanned: r.scanned, total: r.candidates }) }}</p> }
            </div>
            <p class="hint" role="note" data-meet-foot>{{ mt('meetup.foot') }}@if (r.usesTs) { <span data-meet-ts> {{ tt('planner.transat.notAffiliated') }} <a class="ui-link" [href]="tsSite" target="_blank" rel="noopener noreferrer">{{ tsHost }}</a></span> }@if (r.liveChecked; as lc) { <span data-meet-live> {{ tt('planner.transat.live', { date: liveDate(lc) }) }} (<a class="ui-link" [href]="liveSite" target="_blank" rel="noopener noreferrer">{{ liveHost }}</a>).</span> }</p>
          }
        }
      }
    </div>

    <ng-template #tripT let-o>
      @for (l of o.legs; track $index) {
        @if (l.conf === 'timed') {
          <span class="leg tn"><b>{{ l.flight }}</b> · {{ l.from }} {{ clock(l.dep) }} → {{ l.to }} {{ clock(l.arr) }}@if (l.arrDate !== l.date) { <span> ({{ day(l.arrDate) }})</span> }</span>
        } @else {
          <span class="leg tn"><b>{{ l.from }} → {{ l.to }}</b> · {{ l.conf === 'day' ? mt('meetup.dayOnly', { day: weekday(l.date) }) : mt('meetup.seasonOnly') }}</span>
        }
        <span class="ui-sub tn">{{ day(l.date) }} · {{ carrierName(l.carrier) }}
          @if (l.carrier === 'TS') { · <a class="ui-link" [href]="tsSite" target="_blank" rel="noopener noreferrer">{{ mt('meetup.checkTs') }}</a> }</span>
      }
      <span class="ui-tag ui-tag--neutral">{{ o.stops === 0 ? mt('meetup.nonstop1') : mt('meetup.connect', { n: o.stops, via: via(o) }) }}</span>
    </ng-template>
  `,
  styles: [`
    :host { display: block; }
    .mu { max-width: 560px; padding-bottom: calc(40px + env(safe-area-inset-bottom)); display: grid; gap: 12px; align-content: start; }
    .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    .ttl { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: -.02em; line-height: 1.2; }
    .small, .hint { font-size: 13px; color: var(--ink-2); margin: 0; }
    .ui-card { padding: 14px; display: grid; gap: 12px; }
    .ui-card h2, .ui-card h3, .ui-card p { margin: 0; }
    .form { gap: 10px; }
    .fld { display: grid; gap: 4px; border: 0; padding: 0; margin: 0; min-width: 0; }
    .lbl { font-size: 14px; font-weight: 600; }
    .inp { min-height: 44px; width: 100%; box-sizing: border-box; padding: 8px 12px; border-radius: 12px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); font: inherit; font-size: 16px; }
    .inp:focus-visible, .card:focus-visible, .more summary:focus-visible { outline: 2px solid var(--teal); outline-offset: 2px; }
    .link { font-size: 13px; }
    .two, .dates { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .dates { border: 0; padding: 0; margin: 0; min-width: 0; }
    .dates .fld { min-width: 0; }
    .dates .inp { padding: 8px 6px; min-width: 0; }
    .dates legend { padding: 0; margin-bottom: 4px; }
    .err { margin: 0; font-size: 14px; font-weight: 600; color: var(--red, #b3261e); }
    .warn { margin: 0; padding: 10px 12px; border-radius: 12px; font-size: 14px; background: var(--fill); border-left: 4px solid var(--amber, #b26a00); }
    .acts { display: flex; flex-wrap: wrap; gap: 10px; }
    .ui-btn { min-height: 44px; }
    .small-btn { justify-self: start; }
    .cmp { display: inline-flex; justify-content: center; align-items: center; text-decoration: none; }
    /* "You: [YUL] [Air Canada | Air Transat]" */
    .prow { display: grid; grid-template-columns: auto 64px 1fr; align-items: center; gap: 8px; }
    .pwho { font-size: 15px; font-weight: 700; min-width: 40px; max-width: 72px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .home { text-transform: uppercase; text-align: center; padding: 8px 4px; font-weight: 600; letter-spacing: .04em; }
    .ph { grid-column: 1 / -1; min-height: 0; }
    .ph:empty { display: none; }
    .seg { display: grid; grid-template-columns: 1fr 1fr; border: 1px solid var(--hair); border-radius: 12px; overflow: hidden; background: var(--surface); }
    .opt { display: flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 4px; font-size: 14px; font-weight: 600; text-align: center; cursor: pointer; position: relative; }
    .opt + .opt { border-left: 1px solid var(--hair); }
    .opt.on { background: var(--ink); color: var(--surface); }
    .opt:focus-within { outline: 2px solid var(--teal); outline-offset: -3px; }
    .more summary { min-height: 44px; display: flex; align-items: center; font-size: 15px; font-weight: 600; cursor: pointer; }
    .more-in { display: grid; gap: 12px; padding-bottom: 4px; }
    .linkbox { display: grid; gap: 10px; }
    .res-h { margin: 4px 0 0; font-size: 16px; }
    .busy { opacity: .6; }
    .cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .card { display: grid; gap: 4px; width: 100%; min-height: 44px; text-align: left; padding: 12px 14px; border-radius: 16px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); font: inherit; cursor: pointer; }
    .c-t { display: flex; align-items: center; gap: 8px; font-size: 17px; flex-wrap: wrap; }
    .flag { font-size: 20px; line-height: 1; }
    .tag { margin-left: auto; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: var(--fill); color: var(--ink-2); }
    .tag[data-tone='good'] { background: var(--ink); color: var(--surface); }
    .c-s { font-size: 14px; color: var(--ink-2); overflow-wrap: anywhere; }
    .strip { display: grid; grid-template-columns: 36px repeat(14, minmax(0, 1fr)); gap: 2px; margin-top: 6px; }
    .sc { display: grid; justify-items: center; gap: 3px; padding: 2px 0 0; border-radius: 6px; }
    .sc.both { background: var(--fill); }
    .sl { font-size: 10px; line-height: 1; color: var(--ink-3, var(--ink-2)); }
    .rl { font-size: 11px; line-height: 11px; height: 11px; max-width: 100%; justify-self: start; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink-2); font-weight: 600; }
    .dot { width: 11px; height: 11px; border-radius: 50%; box-sizing: border-box; border: 1.5px solid var(--ink-3, var(--ink-2)); }
    .dot[data-s='on'] { background: var(--ink); border-color: var(--ink); }
    .dot[data-s='off'] { border-color: var(--hair); }
    .dot[data-s='unk'] { border-style: dashed; }
    .bar { width: 100%; height: 3px; border-radius: 2px; }
    .sc.both .bar { background: var(--teal); }
    .cap { font-size: 12px; color: var(--ink-2); }
    .cols { display: grid; grid-template-columns: 1fr; gap: 16px; }
    @media (min-width: 560px) { .cols { grid-template-columns: 1fr 1fr; } }
    .col { display: grid; gap: 6px; align-content: start; min-width: 0; }
    .who { margin: 0; font-size: 16px; }
    .trips { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
    .trips li { display: grid; gap: 2px; padding: 8px 10px; border-radius: 12px; background: var(--fill); }
    .trips li[data-conf='day'], .trips li[data-conf='season'] { border: 1px dashed var(--ink-3); }
    .leg { overflow-wrap: anywhere; }
  `],
})
export class MeetupPage {
  protected readonly mt = mt;
  protected readonly tt = tt;
  private readonly state = inject(AppStateService);
  private readonly prefs = inject(PrefsService);
  private readonly trips = inject(TripsService);
  private readonly router = inject(Router);
  private readonly win = inject(DOCUMENT).defaultView;
  private readonly fetcher = inject(TRANSAT_FETCH);
  private readonly host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  /** Bumped by every search; a result from an older one is dropped. */
  private generation = 0;
  private detailGen = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** ?to=<code>: the place whose details are open. */
  readonly to = input<string | undefined>(undefined);

  protected readonly carriers = CARRIERS;
  protected readonly persons = [1, 2] as const;
  protected readonly maxNightsCap = MAX_NIGHTS;
  protected readonly maxDays = DEFAULT_DAYS;
  protected readonly tsSite = TRANSAT_SITE;
  protected readonly tsHost = TRANSAT_HOST;
  protected readonly liveSite = TRANSAT_LIVE_SITE;
  protected readonly liveHost = 'aerodatabox.com'; // i18n-ignore
  protected liveDate(key: string): string {
    return formatKey(key, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  protected readonly airportDisplayName = airportDisplayName;
  /** Airport suggestions: the hubs and every airport with published flights. */
  protected readonly airportCodes: readonly string[] = [...new Set([...HUBS.map(h => h.code), ...getRouteSchedules().map(r => r.originCode)])].sort();

  protected readonly today = this.state.todayKey;
  protected readonly incoming = signal<MeetPayload | null>(null);
  protected readonly bad = signal<'bad' | 'old' | null>(null);
  protected readonly linkFailed = signal(false);
  protected readonly linkBusy = signal(false);
  protected readonly link = signal('');
  protected readonly moreOpen = signal(false);
  protected readonly reply = signal('');
  protected readonly replyBad = signal(false);
  protected readonly result = signal<MeetResult | null>(null);
  protected readonly working = signal(false);
  /** Me (this phone) and the other traveller. Dates, nights and connections are shared (the date fields write both). */
  protected readonly mine = signal<MeetSide>(this.initialSide());
  protected readonly other = signal<MeetSide>({ ...this.initialSide(), home: '', carrier: 'AC' });
  protected readonly names = signal<readonly [string, string]>(['', '']);
  protected readonly detail = signal<MeetDetail | null>(null);
  protected readonly detailBusy = signal(false);

  private readonly noFl1 = computed(() => this.noFlightsFor(this.mine().home, this.mine().carrier));
  private readonly noFl2 = computed(() => this.noFlightsFor(this.other().home, this.other().carrier));
  protected readonly datesError = computed(() => this.mine().to < this.mine().from);
  protected readonly windowCut = computed(() => !this.datesError() && addDays(this.mine().from, MAX_WINDOW_DAYS - 1) < this.mine().to);
  protected readonly isDefaultDates = computed(() => this.mine().from === this.today() && this.mine().to === addDays(this.today(), DEFAULT_DAYS - 1));
  protected readonly ready = computed(() => IATA.test(this.mine().home) && IATA.test(this.other().home) && !this.datesError());
  protected readonly bothError = computed(() => !this.ready());
  protected readonly minNights = computed(() => Math.max(this.mine().minNights, this.other().minNights));
  /** The two sides to search, or null while the form is incomplete. */
  private readonly query = computed(() => {
    if (!this.ready()) return null;
    const a = sanitizeSide(this.mine()), b = sanitizeSide(this.other());
    return a && b ? { a, b } : null;
  });

  protected readonly cards = computed<CardView[]>(() => {
    const r = this.result();
    return r ? r.places.map(p => this.cardOf(p, r)) : [];
  });

  constructor() {
    // Read the fragment now: the app rewrites the URL (and may drop it) on its first navigation.
    const frag = inject(ActivatedRoute).snapshot.fragment ?? inject(PlatformLocation).hash.replace(/^#/, '');
    if (frag) void this.open(frag);
    else this.restore();
    this.destroyRef.onDestroy(() => { if (this.timer) clearTimeout(this.timer); });
    effect(() => {
      const saved = { mine: this.mine(), other: this.other(), names: this.names() };
      if (!untracked(() => this.incoming())) writeSession(BOTH_KEY, saved);
    });
    // Results follow the inputs: the first search runs at once, later ones after a short pause.
    let first = true;
    effect(() => {
      const q = this.query();
      this.state.connect();
      untracked(() => this.schedule(q, first ? 0 : DEBOUNCE_MS));
      first = false;
    });
    // The open place's flights follow the same sides.
    effect(() => {
      const key = this.to(), q = this.query();
      untracked(() => void this.loadDetail(key, q));
    });
    // Focus moves to the new view's heading, so a screen reader hears where it landed (not on the first load).
    let firstFocus = true;
    effect(() => {
      this.to();
      if (firstFocus) { firstFocus = false; return; }
      untracked(() => afterNextRender(() => (this.host.querySelector('[data-meet-title]') as HTMLElement | null)?.focus({ preventScroll: false }), { injector: this.injector }));
    });
  }

  /** After a reload without a fragment: the form and the invite link made in this tab. */
  private restore(): void {
    const sv = readSession<BothSaved>(BOTH_KEY);
    if (sv) {
      if (sv.mine) this.mine.set(looseSide(sv.mine, this.mine()));
      if (sv.other) this.other.set(looseSide(sv.other, this.other()));
      if (Array.isArray(sv.names)) this.names.set([cleanName(sv.names[0]), cleanName(sv.names[1])]);
    }
    const inv = readSession<{ link: string }>(INVITE_KEY);
    if (inv && typeof inv.link === 'string' && looksLikeMeetLink(inv.link)) {
      this.link.set(inv.link);
      this.moreOpen.set(true);
    }
  }

  private initialSide(): MeetSide {
    const stored = sanitizeSide(readStored());
    const today = this.state.todayKey();
    const carrier: Carrier = this.prefs.prefs().benefitAirlines[0] === 'TS' ? 'TS' : 'AC';
    const base: MeetSide = { home: this.state.hub(), carrier, from: today, to: addDays(today, DEFAULT_DAYS - 1), minNights: 2, maxNights: 7, maxStops: 1 };
    // The remembered airport, nights and connections; the dates are always the next days.
    return stored ? { ...stored, carrier: base.carrier, from: base.from, to: base.to } : base;
  }

  private async open(fragment: string): Promise<void> {
    const p = await parseMeetFragment(fragment);
    if (!p || p.kind === 'old') { this.bad.set(p ? 'old' : 'bad'); return; }
    this.moreOpen.set(false);
    if (p.kind === 'reply' && p.b) {
      this.mine.set({ ...this.mine(), ...p.a });
      this.other.set(p.b);
    } else {
      // Their side from the invite; mine stays what I use.
      this.incoming.set(p);
      this.other.set(p.a);
    }
  }

  // ── Form ──────────────────────────────────────────────────────────────────

  protected sideOf(n: number): MeetSide {
    return n === 1 ? this.mine() : this.other();
  }
  private sig(n: number) {
    return n === 1 ? this.mine : this.other;
  }
  protected whoPlain(n: number): string {
    return n === 1 ? mt('meetup.you') : mt('meetup.them');
  }
  protected whoLabel(n: number): string {
    const name = this.names()[n - 1];
    return name || this.whoPlain(n);
  }
  /** Row label for the strip: the name, cut to four letters and an ellipsis when it is longer than five. */
  protected shortWho(n: number): string {
    const w = this.names()[n - 1] || (n === 1 ? mt('meetup.you') : mt('meetup.themShort'));
    return w.length > 5 ? `${w.slice(0, 4)}…` : w;
  }
  protected setName(n: number, e: Event): void {
    const v = cleanName((e.target as HTMLInputElement).value);
    this.names.update(a => (n === 1 ? [v, a[1]] : [a[0], v]));
  }
  protected setHome(n: number, e: Event): void {
    const v = (e.target as HTMLInputElement).value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    this.sig(n).update(m => ({ ...m, home: v }));
  }
  protected setCarrier(n: number, c: Carrier): void {
    this.sig(n).update(m => ({ ...m, carrier: c }));
  }
  protected homeErr(n: number): string | null {
    return IATA.test(this.sideOf(n).home) ? null : mt('meetup.homeBad');
  }
  protected noFlights(n: number): boolean {
    return n === 1 ? this.noFl1() : this.noFl2();
  }
  private noFlightsFor(home: string, carrier: Carrier): boolean {
    // Air Canada flies from every airport in the schedules; Air Transat rows load on demand, so a TS home is not flagged.
    return IATA.test(home) && carrier !== 'TS' && reachSet({ ...this.mine(), home, carrier: 'AC', maxStops: 0 }, [], 'to').size === 0;
  }
  /** Dates, nights and connections are shared: both sides change together. */
  private both(f: (m: MeetSide) => MeetSide): void {
    this.mine.update(f);
    this.other.update(f);
  }
  protected setDate(k: 'from' | 'to', e: Event): void {
    const v = (e.target as HTMLInputElement).value;
    if (!isDateKey(v)) return;
    this.both(m => {
      const n = { ...m, [k]: v };
      return k === 'from' && n.to < v ? { ...n, to: v } : n;
    });
  }
  protected resetDates(): void {
    const from = this.today(), to = addDays(from, DEFAULT_DAYS - 1);
    this.both(m => ({ ...m, from, to }));
  }
  protected setNights(k: 'minNights' | 'maxNights', e: Event): void {
    const n = Math.min(MAX_NIGHTS, Math.max(1, Math.round(Number((e.target as HTMLInputElement).value)) || 1));
    this.both(m => {
      const next = { ...m, [k]: n };
      if (next.maxNights < next.minNights) { if (k === 'minNights') next.maxNights = n; else next.minNights = n; }
      return next;
    });
  }
  protected setStops(e: Event): void {
    const v = (e.target as HTMLSelectElement).value === '0' ? 0 : 1;
    this.both(m => ({ ...m, maxStops: v }));
  }

  // ── Links (optional) ──────────────────────────────────────────────────────

  /** An invite for the other person (my side), or, when I opened an invite, my reply carrying both sides. */
  protected async makeLink(): Promise<void> {
    const q = this.query();
    if (!q || this.linkBusy()) return;
    writeStored(q.a);
    this.linkFailed.set(false);
    this.linkBusy.set(true);
    try {
      const inc = this.incoming();
      const link = await buildMeetLink(this.origin(), inc ? { kind: 'reply', a: inc.a, b: q.a } : { kind: 'invite', a: q.a });
      this.link.set(link);
      if (!inc) writeSession(INVITE_KEY, { link });
    } catch {
      // crypto.subtle is missing on an insecure origin: say so rather than do nothing.
      this.linkFailed.set(true);
    } finally {
      this.linkBusy.set(false);
    }
  }

  protected async useReply(): Promise<void> {
    this.replyBad.set(false);
    const p = looksLikeMeetLink(this.reply()) ? await parseMeetFragment(this.reply()) : null;
    if (!p || p.kind !== 'reply' || !p.b) { this.replyBad.set(true); return; }
    this.mine.set({ ...this.mine(), ...p.a });
    this.other.set(p.b);
    this.link.set('');
    this.reply.set('');
    writeSession(INVITE_KEY, null);
  }

  private origin(): string {
    return this.win?.location.origin ?? '';
  }

  protected async share(copyOnly: boolean): Promise<void> {
    const out = await shareOrCopy(this.win, this.link(), mt('meetup.title'), mt('meetup.linkTitle'), !copyOnly);
    if (out === 'shared') this.state.flash(mt('meetup.shared'));
    else if (out === 'copied') this.state.flash(mt('meetup.copied'));
    else if (out === 'failed') this.state.flash(mt('meetup.shareFailed'));
  }

  protected selectAll(e: Event): void {
    (e.target as HTMLInputElement).select();
  }

  // ── Results ───────────────────────────────────────────────────────────────

  private async rows(a: MeetSide, b: MeetSide): Promise<{ rows: readonly TransatRow[]; failed: boolean }> {
    if (a.carrier !== 'TS' && b.carrier !== 'TS') return { rows: [], failed: false };
    if (tsCache?.fetcher !== this.fetcher) {
      tsCache = { fetcher: this.fetcher, rows: this.fetcher().then(raw => {
        const f = decodeTransat(raw);
        if (!f) throw new Error('bad transat.json');
        return f.rows;
      }) };
    }
    try {
      return { rows: await tsCache.rows, failed: false };
    } catch {
      tsCache = null;
      return { rows: [], failed: true };
    }
  }

  private schedule(q: { a: MeetSide; b: MeetSide } | null, delay: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!q) {
      this.generation++;
      this.result.set(null);
      this.working.set(false);
      return;
    }
    this.working.set(true);
    const go = () => { this.timer = null; void this.run(q.a, q.b); };
    if (delay > 0) this.timer = setTimeout(go, delay); else go();
  }

  private async run(a: MeetSide, b: MeetSide): Promise<void> {
    const gen = ++this.generation;
    try {
      const { rows, failed } = await this.rows(a, b);
      const res = await computeMeetup(a, b, { today: this.state.todayKey(), ts: rows, tsFailed: failed, connect: this.state.connect() });
      if (gen === this.generation) this.result.set(res);   // an older search that finishes last must not overwrite a newer one
    } finally {
      if (gen === this.generation) this.working.set(false);
    }
  }

  private async loadDetail(key: string | undefined, q: { a: MeetSide; b: MeetSide } | null): Promise<void> {
    const gen = ++this.detailGen;
    if (!key || !q) { this.detail.set(null); this.detailBusy.set(false); return; }
    this.detailBusy.set(true);
    try {
      const { rows } = await this.rows(q.a, q.b);
      const k = cityKey(key.toUpperCase());
      const host = cityKey(q.a.home) === k ? 'a' : cityKey(q.b.home) === k ? 'b' : undefined;
      const d = await computeDetail(q.a, q.b, 'a', k, host, { today: this.state.todayKey(), ts: rows, connect: this.state.connect() });
      if (gen === this.detailGen) this.detail.set(d);
    } finally {
      if (gen === this.detailGen) this.detailBusy.set(false);
    }
  }

  protected openDest(code: string): void {
    void this.router.navigate([], { queryParams: { to: code }, queryParamsHandling: 'merge', preserveFragment: true });
  }

  protected back(): void {
    this.state.goBack(this.to() ? ['/meetup'] : ['/trips']);
  }

  // ── Trips ─────────────────────────────────────────────────────────────────

  protected canAdd(w: MeetWindow): boolean {
    return !this.trips.readOnly() && !w.a.stays;
  }

  protected addToTrips(d: MeetDetail, w: MeetWindow): void {
    const part = w.a;
    const side = this.mine();
    const out = part.out[0], back = part.back[0];
    if (!out || !back) return;
    const last = back.legs[back.legs.length - 1];
    const trip = this.trips.create({
      goal: placeFromDestination(d.key),
      fromHub: isHub(side.home) ? side.home : this.state.hub(),
      homeAirport: side.home,
      outboundDate: out.depDate,
      homeBy: { dateKey: back.arrDate, hhmm: last.arr ?? HOME_HHMM },
    });
    // An Air Transat side saves its timed flights as seen (no Air Canada lookup or link); Air Canada trips are unchanged.
    if (side.carrier === 'TS') {
      const refs = (t: MeetTrip) => t.legs.every(l => l.carrier === 'TS' && l.flight && l.dep && l.arr)
        ? t.legs.map(l => ({ flightNumber: l.flight!, origin: l.from, dest: l.to, dateKey: l.date, depLocal: l.dep!, arrLocal: l.arr!, arrDateKey: l.arrDate, aircraft: null }))
        : [];
      const o = refs(out), b = refs(back);
      if (o.length) this.trips.addFlightRefs(trip.id, o, 'outbound');
      if (b.length) this.trips.addFlightRefs(trip.id, b, 'return');
    }
    this.state.flash(mt('meetup.added'));
    void this.router.navigate(tripPath(trip.id));
  }

  // ── View helpers ──────────────────────────────────────────────────────────

  protected place(code: string): string {
    return airportDisplayName(code);
  }
  protected flagOf(code: string): string {
    return flagFromIso2(placeFromDestination(code).iso2);
  }
  protected day(key: string): string {
    return dayLabel(key, this.today());
  }
  protected weekday(key: string): string {
    return formatKey(key, { weekday: 'long' });
  }
  protected clock(hhmm: string | null): string {
    return hhmm ? formatClock(hhmm, this.state.timeFormat()) : '';
  }
  protected range(w: MeetWindow): string {
    // Same year on both dates: say it once (at 375 px two full dates wrap).
    const sameYear = w.start.slice(0, 4) === w.end.slice(0, 4);
    const start = this.day(w.start);
    const end = sameYear && w.start.slice(0, 4) !== this.today().slice(0, 4) ? formatKey(w.end, { weekday: 'short', month: 'short', day: 'numeric' }) : this.day(w.end);
    return mt('meetup.range', { start, end });
  }
  protected carrierName(c: string): string {
    return c === 'TS' ? mt('meetup.carrier.TS') : mt('meetup.carrier.AC');
  }
  /** "Meet at {city}: only you fly / only they fly" for a meeting at someone's home city; null otherwise. */
  protected hostLabel(d: { host?: 'a' | 'b'; key: string }): string | null {
    if (!d.host) return null;
    return mt(d.host === 'b' ? 'meetup.host.you' : 'meetup.host.them', { place: this.place(d.key) });
  }
  protected detailTitle(d: MeetDetail): string {
    return mt('meetup.detailTitle', { place: this.place(d.key) });
  }
  protected whyText(r: MeetResult): string {
    return r.why === 'pastWindow' ? mt('meetup.why.past') : r.why === 'outsideData' ? mt('meetup.why.outside') : r.why === 'tsUnavailable' ? mt('meetup.why.ts') : mt('meetup.none');
  }
  /** The polite live-region text: working, then what was found. */
  protected announce(): string {
    if (this.working()) return mt('meetup.working');
    const r = this.result();
    return r ? (r.places.length ? mt('meetup.count', { n: r.total }) : this.whyText(r)) : '';
  }
  protected via(o: MeetTrip): string {
    return o.legs.slice(0, -1).map(l => l.to).join(', ');
  }
  protected columns(w: MeetWindow): { who: 'you' | 'them'; title: string; home: string; part: MeetPart }[] {
    return [
      { who: 'you', title: this.whoLabel(1), home: this.mine().home, part: w.a },
      { who: 'them', title: this.whoLabel(2), home: this.other().home, part: w.b },
    ];
  }
  protected flightCols(d: MeetDetail): { who: 'you' | 'them'; title: string; home: string; stays: boolean; out: MeetDetail['a']['out']; back: MeetDetail['a']['back'] }[] {
    return [
      { who: 'you', title: this.whoLabel(1), home: this.mine().home, ...d.a },
      { who: 'them', title: this.whoLabel(2), home: this.other().home, ...d.b },
    ];
  }

  // ── Cards ─────────────────────────────────────────────────────────────────

  /** "daily", "Tue, Sat": the weekdays a list of dates falls on. */
  private daysText(days: readonly string[]): string {
    const wd = [...new Set(days.map(d => weekdayIndex(d)))].sort((x, y) => x - y);
    return wd.length === 7 ? mt('meetup.daily') : wd.map(i => weekdayShort(i)).join(', ');
  }

  private lineOf(n: 1 | 2, p: PersonPlace): string {
    const who = this.whoLabel(n), airline = this.carrierName(p.carrier);
    let what: string;
    if (p.kind === 'home') what = mt('meetup.line.home');
    else if (p.kind === 'season') what = mt('meetup.line.season');
    else if (p.kind === 'none') what = mt('meetup.line.none');
    else {
      const days = this.daysText(p.days);
      what = p.carrier === 'TS' ? days : p.stops === 0 ? mt('meetup.pat.nonstop', { days }) : mt('meetup.pat.conn', { days, n: p.stops ?? 1 });
    }
    return p.kind === 'home' ? `${who} · ${what}` : mt('meetup.line', { who, airline, what });
  }

  private cardOf(p: MeetPlace, r: MeetResult): CardView {
    const place = placeFromDestination(p.key);
    const name = airportDisplayName(p.key);
    const first = [p.both[0], p.a.days[0], p.b.days[0]].filter((d): d is string => !!d).sort()[0] ?? r.from;
    // Start so that the strip fits inside the searched dates when it can.
    const lastStart = addDays(r.to, -(STRIP_DAYS - 1));
    const start = first > lastStart && lastStart >= r.from ? lastStart : first;
    const sa = new Set(p.a.days), sb = new Set(p.b.days), both = new Set(p.both);
    const letters = weekdayLetters();
    const state = (pp: PersonPlace, set: Set<string>, d: string): 'on' | 'off' | 'unk' => pp.kind === 'home' ? 'on' : pp.kind === 'season' ? 'unk' : set.has(d) ? 'on' : 'off';
    const cols: StripCol[] = Array.from({ length: STRIP_DAYS }, (_, i) => {
      const d = addDays(start, i);
      return { letter: letters[weekdayIndex(d)] ?? '', a: state(p.a, sa, d), b: state(p.b, sb, d), both: both.has(d) };
    });
    const you = this.lineOf(1, p.a), them = this.lineOf(2, p.b);
    const end = addDays(start, STRIP_DAYS - 1);
    const stripAria = mt('meetup.stripAria', { start: this.day(start), end: this.day(end), you: this.whoLabel(1), them: this.whoLabel(2) });
    const tag = p.tier === 0 ? mt('meetup.tag.both', { n: p.both.length }) : p.tier === 1 ? mt('meetup.tag.check') : p.tier === 2 ? mt('meetup.tag.apart') : mt('meetup.tag.none');
    return {
      place: p, name, flag: flagFromIso2(place.iso2), you, them, tag, tone: p.tier === 0 ? 'good' : p.tier === 3 ? 'none' : 'warn', cols,
      caption: mt('meetup.stripRange', { start: this.day(start), end: this.day(end) }),
      aria: mt('meetup.cardAria', { place: name, you, them, tag, strip: stripAria }),
      stripAria, youShort: this.shortWho(1), themShort: this.shortWho(2),
    };
  }
}
