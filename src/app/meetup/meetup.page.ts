import { ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgTemplateOutlet, PlatformLocation } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { HomeButtonComponent } from '../components/shared/home-button.component';
import { IconComponent } from '../components/shared/icons.component';
import { t } from '../i18n/t';
import { getRouteSchedules } from '../data/schedule-index';
import { HUBS } from '../data/destinations';
import { shareOrCopy } from '../group/share-link';
import { placeFromDestination } from '../places/place';
import { TRANSAT_FETCH } from '../planner/transat.service';
import { TRANSAT_HOST, TRANSAT_SITE, decodeTransat, type TransatRow } from '../planner/transat';
import { tt } from '../planner/transat-text';
import { AppStateService } from '../state/app-state.service';
import { PrefsService } from '../state/prefs.service';
import { TripsService } from '../trips/trips.service';
import { dayLabel } from '../ui/format';
import { QrLinkComponent } from '../ui/qr-link.component';
import { tripPath } from '../ui/links';
import { airportName, isHub } from '../utils/airports';
import { addDays, formatClock, formatKey, isDateKey } from '../utils/time';
import { CARRIERS, MAX_NIGHTS, MAX_WINDOW_DAYS, computeMeetup, reachSet, sanitizeSide, type Carrier, type MeetDest, type MeetPart, type MeetResult, type MeetSide, type MeetTrip, type MeetWindow } from './meetup';
import { buildMeetLink, looksLikeMeetLink, parseMeetFragment, type MeetPayload } from './meetup-link';
import { mt } from './meetup-text';

type Phase = 'form' | 'invite' | 'results';
type Mode = 'both' | 'link';
const STORE_KEY = 'ac.meetup.mine.v1';
const HOME_HHMM = '22:00';

/** The invite link and the two sides survive a reload in this tab only (sessionStorage), never across sessions. */
const INVITE_KEY = 'ac.meetup.invite.v1';
const SIDES_KEY = 'ac.meetup.sides.v1';
/** Plan-for-both form (mode, both people, names): this tab only, never sent anywhere. */
const BOTH_KEY = 'ac.meetup.both.v1';
interface BothSaved { mode?: unknown; mine?: unknown; other?: unknown; names?: unknown }
function readSession<T>(key: string): T | null {
  try { return JSON.parse(globalThis.sessionStorage?.getItem(key) ?? 'null') as T | null; } catch { return null; }
}
function writeSession(key: string, v: unknown): void {
  try { if (v === null) globalThis.sessionStorage?.removeItem(key); else globalThis.sessionStorage?.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable: fine */ }
}

let tsCache: Promise<readonly TransatRow[]> | null = null;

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
  try { globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* storage unavailable: fine */ }
}

/**
 * Meet up (/meetup, /meetup#<invite>): two people with their own employee
 * travel benefits find where and when they could both travel, with the flights
 * for each. Everything runs on the phone; the invite and reply links carry the
 * sides in the URL fragment (meetup-link.ts). Facts only.
 */
@Component({
  selector: 'app-meetup-page',
  standalone: true,
  imports: [HomeButtonComponent, IconComponent, QrLinkComponent, NgTemplateOutlet],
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
        <h1 class="ttl" tabindex="-1" data-meet-title>{{ detailTitle(d) }} @if (place(d.dest) !== d.dest) { <span class="code tn">{{ d.dest }}</span> }</h1>
        @if (hostLabel(d); as hl) { <p class="ui-sub" data-meet-host>{{ hl }}</p> }
        <p class="ui-sub">{{ mt('meetup.options', { n: d.count }) }}</p>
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
                    <ul class="trips">@for (o of c.part.out; track $index) { <li [attr.data-conf]="o.conf"><ng-container [ngTemplateOutlet]="tripT" [ngTemplateOutletContext]="{ $implicit: o }" /></li> }</ul>
                    <p class="ui-label">{{ mt('meetup.returning') }}</p>
                    <ul class="trips">@for (o of c.part.back; track $index) { <li [attr.data-conf]="o.conf"><ng-container [ngTemplateOutlet]="tripT" [ngTemplateOutletContext]="{ $implicit: o }" /></li> }</ul>
                  }
                </div>
              }
            </div>
            @if (canAdd(w)) {
              <button type="button" class="ui-btn ui-btn--dark add" (click)="addToTrips(d, w)" data-add-trip
                      [attr.aria-label]="mt('meetup.addTripAria', { range: range(w), place: place(d.dest) })">{{ mt('meetup.addTrip') }}</button>
              <p class="ui-sub small" data-meet-added-note>{{ both() ? mt('meetup.addedNoteBoth', { who: names()[0] || mt('meetup.whoYou') }) : mt('meetup.addedNote') }}</p>
            }
          </section>
        }
      } @else {
        <h1 class="ttl" tabindex="-1" data-meet-title>{{ mt('meetup.title') }}</h1>
        @if (phase() === 'form') {
          @if (!incoming()) {
            <div class="modes" role="group" [attr.aria-label]="mt('meetup.mode.aria')">
              <button type="button" class="mode" [class.on]="mode() === 'both'" [attr.aria-pressed]="mode() === 'both'" (click)="setMode('both')" data-meet-mode="both">{{ mt('meetup.mode.both') }}</button>
              <button type="button" class="mode" [class.on]="mode() === 'link'" [attr.aria-pressed]="mode() === 'link'" (click)="setMode('link')" data-meet-mode="link">{{ mt('meetup.mode.link') }}</button>
            </div>
          }
          @if (both()) {
            <p class="ui-sub" data-both-sub>{{ mt('meetup.bothSub') }}</p>
          } @else {
            <p class="ui-sub">{{ mt('meetup.sub') }}</p>
            <p class="ui-sub small">{{ mt('meetup.how') }}</p>
          }
          @if (bad(); as b) { <p class="err" role="alert" data-meet-bad>{{ b === 'old' ? mt('meetup.badLinkOld') : mt('meetup.badLink') }}</p> }
          @if (incoming(); as inc) {
            <section class="ui-card inv" data-meet-invited>
              <h2 class="ui-h3">{{ mt('meetup.invited') }}</h2>
              <p class="ui-sub tn">{{ mt('meetup.theirSide', { home: inc.a.home, from: day(inc.a.from), to: day(inc.a.to), airlines: airlines(inc.a) }) }}</p>
            </section>
          }
          @if (both()) {
            <form class="form-both" (submit)="submitBoth($event)" novalidate data-both-form>
              @for (n of persons; track n) {
                <section class="ui-card form" [attr.data-person]="n" [attr.aria-labelledby]="'mb-h' + n">
                  <h2 class="ui-h3" [id]="'mb-h' + n">{{ n === 1 ? mt('meetup.p1') : mt('meetup.p2') }}</h2>
                  @if (n === 1) { <p class="ui-sub small" data-both-me-note>{{ mt('meetup.p1Note') }}</p> }
                  <label class="fld" [for]="'mb-name' + n">
                    <span class="lbl">{{ mt('meetup.name') }}</span>
                    <input [id]="'mb-name' + n" class="inp" type="text" maxlength="24" autocomplete="off" [value]="names()[n - 1]" (input)="setName(n, $event)" [attr.data-both-name]="n">
                  </label>
                  <label class="fld" [for]="'mb-home' + n">
                    <span class="lbl">{{ mt('meetup.home') }}</span>
                    <input [id]="'mb-home' + n" class="inp tn" type="text" maxlength="3" autocapitalize="characters" autocomplete="off" spellcheck="false" list="mu-airports"
                           [value]="sideOf(n).home" (input)="setHomeOf(n, $event)" [attr.aria-describedby]="'mb-home-h' + n" [attr.aria-invalid]="homeErr(n) ? 'true' : null" [attr.data-both-home]="n">
                    <span class="hint" [id]="'mb-home-h' + n">@if (homeErr(n); as he) { {{ he }} } @else if (noFlights(n)) { {{ mt('meetup.homeNone', { code: sideOf(n).home }) }} } @else { {{ airportName(sideOf(n).home) }} · {{ mt('meetup.homeHint') }} }</span>
                  </label>
                  <fieldset class="fld grp">
                    <legend class="lbl">{{ mt('meetup.discount') }}</legend>
                    @for (a of carriers; track a) {
                      <label class="chk" [for]="'mb-al' + n + a">
                        <input type="radio" [name]="'mb-carrier' + n" [id]="'mb-al' + n + a" [value]="a" [checked]="sideOf(n).carrier === a" (change)="setCarrierOf(n, a)" [attr.data-both-airline]="n + a">
                        <span>{{ carrierName(a) }}</span>
                      </label>
                    }
                    <span class="hint">{{ mt('meetup.discountHint') }}</span>
                  </fieldset>
                </section>
              }
              <section class="ui-card form">
                <h2 class="ui-h3">{{ mt('meetup.when') }}</h2>
                <ng-container [ngTemplateOutlet]="windowT" />
                <button type="submit" class="ui-btn ui-btn--dark" [disabled]="!!bothError() || working()" data-both-submit>{{ mt('meetup.findMatches') }}</button>
              </section>
            </form>
          } @else {
          <form class="ui-card form" (submit)="submit($event)" novalidate data-meet-form>
            <h2 class="ui-h3">{{ mt('meetup.mine') }}</h2>
            <label class="fld" for="mu-home">
              <span class="lbl">{{ mt('meetup.home') }}</span>
              <input id="mu-home" class="inp tn" type="text" maxlength="3" autocapitalize="characters" autocomplete="off" spellcheck="false" list="mu-airports"
                     [value]="mine().home" (input)="setHome($event)" [attr.aria-describedby]="'mu-home-h'" [attr.aria-invalid]="homeError() ? 'true' : null" data-meet-home>
              <datalist id="mu-airports">@for (c of airportCodes; track c) { <option [value]="c">{{ airportName(c) }}</option> }</datalist>
              <span class="hint" id="mu-home-h">@if (homeError(); as he) { {{ he }} } @else if (homeNoFlights()) { {{ mt('meetup.homeNone', { code: mine().home }) }} } @else { {{ airportName(mine().home) }} · {{ mt('meetup.homeHint') }} }</span>
            </label>
            <fieldset class="fld grp">
              <legend class="lbl">{{ mt('meetup.airlines') }}</legend>
              @for (a of carriers; track a) {
                <label class="chk" [for]="'mu-al-' + a">
                  <input type="radio" name="mu-carrier" [id]="'mu-al-' + a" [value]="a" [checked]="mine().carrier === a" (change)="setCarrier(a)" [attr.data-airline]="a">
                  <span>{{ carrierName(a) }}</span>
                </label>
              }
              <span class="hint">{{ mt('meetup.airlinesHint') }}</span>
            </fieldset>
            <ng-container [ngTemplateOutlet]="windowT" />
            @if (linkFailed()) { <p class="err" role="alert" data-meet-link-error>{{ mt('meetup.linkError') }}</p> }
            <button type="submit" class="ui-btn ui-btn--dark" [disabled]="!!formError() || working()" data-meet-submit>{{ incoming() ? mt('meetup.findMatches') : mt('meetup.makeInvite') }}</button>
          </form>
          }
        }

        @if (phase() === 'invite') {
          <section class="ui-card" data-meet-invite>
            <h2 class="ui-h3">{{ mt('meetup.inviteTitle') }}</h2>
            <p class="ui-sub">{{ mt('meetup.inviteHint') }}</p>
            <p class="warn" role="note" data-meet-warn>{{ mt('meetup.warn') }}</p>
            <p class="ui-label">{{ mt('meetup.linkBox') }}</p>
            <input class="inp link tn" type="text" readonly [value]="link()" [attr.aria-label]="mt('meetup.linkBox')" (focus)="selectAll($event)" data-meet-link>
            <div class="acts">
              <button type="button" class="ui-btn ui-btn--dark" (click)="share(false)" data-meet-share>{{ mt('meetup.share') }}</button>
              <button type="button" class="ui-btn ui-btn--ghost" (click)="share(true)" data-meet-copy>{{ mt('meetup.copy') }}</button>
            </div>
            <app-qr-link [url]="link()" [note]="mt('meetup.qrNote')" />
          </section>
          <section class="ui-card" data-meet-paste>
            <h2 class="ui-h3">{{ mt('meetup.havereply') }}</h2>
            <label class="fld" for="mu-reply"><span class="lbl">{{ mt('meetup.pasteReply') }}</span>
              <input id="mu-reply" class="inp tn" type="text" autocomplete="off" (input)="reply.set($any($event.target).value)" data-meet-reply></label>
            @if (replyBad()) { <p class="err" role="alert">{{ mt('meetup.badReply') }}</p> }
            <div class="acts"><button type="button" class="ui-btn ui-btn--dark" [disabled]="!reply()" (click)="useReply()" data-meet-use-reply>{{ mt('meetup.showMatches') }}</button></div>
          </section>
          <button type="button" class="ui-btn ui-btn--ghost" (click)="editMine()" data-meet-edit>{{ mt('meetup.editMine') }}</button>
        }

        @if (phase() === 'results') {
          @if (sides(); as s) {
            <p class="ui-sub tn" data-meet-summary>{{ both() ? mt('meetup.summaryBoth', { me: meLabel(), other: otherLabel(), mine: sideText(mySide()), theirs: sideText(theirSide()) }) : mt('meetup.summary', { mine: sideText(mySide()), theirs: sideText(theirSide()) }) }}</p>
          }
          @if (link() && me() === 'b') {
            <section class="ui-card" data-meet-reply-card>
              <h2 class="ui-h3">{{ mt('meetup.replyTitle') }}</h2>
              <p class="ui-sub">{{ mt('meetup.replyHint') }}</p>
              <p class="warn" role="note">{{ mt('meetup.warn') }}</p>
              <input class="inp link tn" type="text" readonly [value]="link()" [attr.aria-label]="mt('meetup.replyBox')" (focus)="selectAll($event)" data-meet-link>
              <div class="acts">
                <button type="button" class="ui-btn ui-btn--dark" (click)="share(false)" data-meet-share>{{ mt('meetup.share') }}</button>
                <button type="button" class="ui-btn ui-btn--ghost" (click)="share(true)" data-meet-copy>{{ mt('meetup.copy') }}</button>
              </div>
              <app-qr-link [url]="link()" [note]="mt('meetup.qrNote')" />
            </section>
          }
          <h2 class="ui-h2 res-h" tabindex="-1" data-meet-results-h>{{ mt('meetup.resultsTitle') }}</h2>
          <p class="ui-visually-hidden" role="status" aria-live="polite" data-meet-live>{{ announce() }}</p>
          @if (working()) { <p class="ui-sub" data-meet-working>{{ mt('meetup.working') }}</p> }
          @if (result(); as r) {
            @if (r.dests.length) {
              <p class="ui-sub tn" data-meet-count>{{ mt('meetup.showing', { shown: r.dests.length, total: r.total }) }}</p>
              <ul class="cards">
                @for (d of r.dests; track d.dest) {
                  <li>
                    <button type="button" class="card" (click)="openDest(d.dest)" [attr.aria-label]="mt('meetup.open', { place: place(d.dest) })" data-meet-card [attr.data-dest]="d.dest">
                      <span class="c-t"><b>{{ place(d.dest) }}</b>@if (place(d.dest) !== d.dest) { <span class="code tn">{{ d.dest }}</span> }</span>
                      @if (hostLabel(d); as hl) { <span class="c-s" data-meet-host>{{ hl }}</span> }
                      <span class="c-s tn">{{ mt('meetup.nights', { n: d.nights }) }} · {{ range(d.windows[0]) }}</span>
                      <span class="tags">
                        @if (d.conf === 'day') { <span class="ui-tag ui-tag--amber">{{ mt('meetup.tag.day') }}</span> }
                        @else if (d.conf === 'season') { <span class="ui-tag ui-tag--amber">{{ mt('meetup.tag.season') }}</span> }
                        <span class="ui-tag ui-tag--neutral">{{ d.stops === 0 ? mt('meetup.nonstop') : mt('meetup.stopsTotal', { n: d.stops }) }}</span>
                        <span class="ui-tag ui-tag--neutral tn">{{ mt('meetup.options', { n: d.count }) }}</span>
                      </span>
                    </button>
                  </li>
                }
              </ul>
            } @else if (!working()) {
              <p class="ui-sub" [attr.data-meet-none]="r.why ?? 'none'" [attr.role]="r.why ? 'alert' : null">{{ whyText(r) }}</p>
            }
            @if (r.truncated) { <p class="hint" role="note" data-meet-truncated>{{ mt('meetup.truncated', { scanned: r.scanned, total: r.candidates }) }}</p> }
            @if (r.hasUntimed) { <p class="hint" role="note" data-meet-untimed>{{ mt('meetup.untimed') }}</p> }
            @if (r.usesTs) {
              <p class="hint" role="note" data-meet-ts>{{ tt('planner.transat.notAffiliated') }} <a class="ui-link" [href]="tsSite" target="_blank" rel="noopener noreferrer">{{ tsHost }}</a></p>
            }
          }
          <p class="hint" role="note" data-meet-eligibility>{{ mt('meetup.eligibility') }}</p>
          <button type="button" class="ui-btn ui-btn--ghost" (click)="editMine()" data-meet-edit>{{ both() ? mt('meetup.editBoth') : mt('meetup.editMine') }}</button>
        }
      }
    </div>

    <ng-template #windowT>
      <div class="two">
        <label class="fld" for="mu-from"><span class="lbl">{{ mt('meetup.from') }}</span>
          <input id="mu-from" class="inp" type="date" [min]="today()" [value]="mine().from" (change)="setDate('from', $event)" data-meet-from></label>
        <label class="fld" for="mu-to"><span class="lbl">{{ mt('meetup.to') }}</span>
          <input id="mu-to" class="inp" type="date" [min]="mine().from" [value]="mine().to" (change)="setDate('to', $event)" data-meet-to></label>
      </div>
      @if (datesError()) { <p class="err" role="alert">{{ mt('meetup.datesBad') }}</p> }
      @if (windowCut()) { <p class="hint">{{ mt('meetup.windowCut', { n: maxDays }) }}</p> }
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
    </ng-template>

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
    .code { margin-left: 6px; font-weight: 600; color: var(--ink-2); font-size: 15px; }
    .small, .hint { font-size: 13px; color: var(--ink-2); margin: 0; }
    .ui-card { padding: 16px; display: grid; gap: 12px; }
    .ui-card h2, .ui-card h3, .ui-card p { margin: 0; }
    .form { gap: 14px; }
    .fld { display: grid; gap: 4px; border: 0; padding: 0; margin: 0; min-width: 0; }
    .lbl { font-size: 14px; font-weight: 600; }
    .inp { min-height: 44px; width: 100%; box-sizing: border-box; padding: 8px 12px; border-radius: 12px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); font: inherit; font-size: 16px; }
    .inp:focus-visible, .card:focus-visible, .chk input:focus-visible { outline: 2px solid var(--teal); outline-offset: 2px; }
    .link { font-size: 13px; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .grp { gap: 2px; }
    .chk { display: flex; align-items: center; gap: 10px; min-height: 44px; font-size: 15px; }
    .chk input { width: 22px; height: 22px; }
    .err { margin: 0; font-size: 14px; font-weight: 600; color: var(--red, #b3261e); }
    .warn { margin: 0; padding: 10px 12px; border-radius: 12px; font-size: 14px; background: var(--fill); border-left: 4px solid var(--amber, #b26a00); }
    .acts { display: flex; flex-wrap: wrap; gap: 10px; }
    .acts .ui-btn, .add, .mu > .ui-btn, .form .ui-btn { min-height: 44px; }
    .res-h { margin-top: 4px; }
    .cards { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .card { display: grid; gap: 6px; width: 100%; min-height: 44px; text-align: left; padding: 14px 16px; border-radius: 16px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); font: inherit; cursor: pointer; }
    .c-t { font-size: 17px; }
    .c-s { font-size: 14px; color: var(--ink-2); }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; }
    .cols { display: grid; grid-template-columns: 1fr; gap: 16px; }
    @media (min-width: 560px) { .cols { grid-template-columns: 1fr 1fr; } }
    .col { display: grid; gap: 6px; align-content: start; min-width: 0; }
    .who { margin: 0; font-size: 16px; }
    .trips { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
    .trips li { display: grid; gap: 2px; padding: 8px 10px; border-radius: 12px; background: var(--fill); }
    .trips li[data-conf='day'], .trips li[data-conf='season'] { border: 1px dashed var(--ink-3); }
    .leg { overflow-wrap: anywhere; }
    .modes { display: grid; gap: 8px; }
    .mode { min-height: 44px; padding: 8px 14px; border-radius: 14px; border: 1px solid var(--hair); background: var(--surface); color: var(--ink); font: inherit; font-size: 15px; font-weight: 600; text-align: left; cursor: pointer; }
    .mode.on { background: var(--ink); color: var(--surface); border-color: var(--ink); }
    .mode:focus-visible { outline: 2px solid var(--teal); outline-offset: 2px; }
    .form-both { display: grid; gap: 12px; }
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
  /** Bumped by every search; a result from an older one is dropped. */
  private generation = 0;

  /** ?to=<code>: the destination whose details are open. */
  readonly to = input<string | undefined>(undefined);

  protected readonly carriers = CARRIERS;
  protected readonly maxNightsCap = MAX_NIGHTS;
  protected readonly maxDays = MAX_WINDOW_DAYS;
  protected readonly tsSite = TRANSAT_SITE;
  protected readonly tsHost = TRANSAT_HOST;
  protected readonly airportName = airportName;
  /** Airport suggestions: the hubs and every airport with published flights. */
  protected readonly airportCodes: readonly string[] = [...new Set([...HUBS.map(h => h.code), ...getRouteSchedules().map(r => r.originCode)])].sort();

  protected readonly today = this.state.todayKey;
  protected readonly phase = signal<Phase>('form');
  protected readonly incoming = signal<MeetPayload | null>(null);
  protected readonly bad = signal<'bad' | 'old' | null>(null);
  protected readonly linkFailed = signal(false);
  protected readonly link = signal('');
  protected readonly result = signal<MeetResult | null>(null);
  protected readonly working = signal(false);
  protected readonly reply = signal('');
  protected readonly replyBad = signal(false);
  protected readonly sides = signal<{ a: MeetSide; b: MeetSide } | null>(null);
  protected readonly me = signal<'a' | 'b'>('a');
  protected readonly mine = signal<MeetSide>(this.initialSide());

  // ── Plan for both on this phone ───────────────────────────────────────────
  /** 'both': one person enters both travellers and nothing is sent; 'link': the invite-link flow. */
  protected readonly mode = signal<Mode>('both');
  protected readonly both = computed(() => this.mode() === 'both' && !this.incoming());
  protected readonly persons = [1, 2] as const;
  /** The other traveller: home, discount. Dates, nights and connections are shared with `mine`. */
  protected readonly other = signal<MeetSide>({ ...this.initialSide(), home: '', carrier: 'AC' });
  protected readonly names = signal<readonly [string, string]>(['', '']);
  private readonly noFl1 = computed(() => this.noFlightsFor(this.mine().home, this.mine().carrier));
  private readonly noFl2 = computed(() => this.noFlightsFor(this.other().home, this.other().carrier));
  protected readonly bothError = computed(() => !/^[A-Z]{3}$/.test(this.mine().home) || !/^[A-Z]{3}$/.test(this.other().home) || this.datesError());
  protected readonly meLabel = computed(() => (this.both() && this.names()[0] ? mt('meetup.youNamed', { name: this.names()[0] }) : mt('meetup.you')));
  protected readonly otherLabel = computed(() => (this.both() && this.names()[1]) || mt('meetup.them'));

  protected readonly mySide = computed(() => { const s = this.sides(); return s ? (this.me() === 'a' ? s.a : s.b) : this.mine(); });
  protected readonly theirSide = computed(() => { const s = this.sides(); return s ? (this.me() === 'a' ? s.b : s.a) : this.mine(); });
  protected readonly detail = computed<MeetDest | null>(() => {
    const code = this.to();
    return (code && this.phase() === 'results' && this.result()?.dests.find(d => d.dest === code)) || null;
  });

  protected readonly homeError = computed(() => {
    const h = this.mine().home;
    return /^[A-Z]{3}$/.test(h) ? null : mt('meetup.homeBad');
  });
  protected readonly datesError = computed(() => this.mine().to < this.mine().from);
  protected readonly windowCut = computed(() => !this.datesError() && addDays(this.mine().from, MAX_WINDOW_DAYS - 1) < this.mine().to);
  protected readonly formError = computed(() => this.homeError() || this.datesError());

  constructor() {
    // Read the fragment now: the app rewrites the URL (and may drop it) on its first navigation.
    const frag = inject(ActivatedRoute).snapshot.fragment ?? inject(PlatformLocation).hash.replace(/^#/, '');
    if (frag) { this.mode.set('link'); void this.open(frag); }
    else this.restore();
    effect(() => {
      const saved = { mode: this.mode(), mine: this.mine(), other: this.other(), names: this.names() };
      if (!untracked(() => this.incoming())) writeSession(BOTH_KEY, saved);
    });
    // Focus moves to the new phase's heading, so a screen reader hears where it landed (not on the first load).
    let first = true;
    effect(() => {
      this.phase(); this.detail();
      if (first) { first = false; return; }
      untracked(() => afterNextRender(() => (this.host.querySelector('[data-meet-results-h], [data-meet-title]') as HTMLElement | null)?.focus({ preventScroll: false }), { injector: this.injector }));
    });
  }

  /** After a reload without a fragment: the invite link made in this tab, or the last results when a destination is open. */
  private restore(): void {
    const sv = readSession<BothSaved>(BOTH_KEY);
    if (sv) {
      if (sv.mode === 'link') this.mode.set('link');
      if (sv.mine) this.mine.set(looseSide(sv.mine, this.mine()));
      if (sv.other) this.other.set(looseSide(sv.other, this.other()));
      if (Array.isArray(sv.names)) this.names.set([cleanName(sv.names[0]), cleanName(sv.names[1])]);
    }
    const inv = readSession<{ link: string }>(INVITE_KEY);
    if (inv && typeof inv.link === 'string' && looksLikeMeetLink(inv.link)) {
      this.me.set('a');
      this.mode.set('link');
      this.link.set(inv.link);
      this.phase.set('invite');
      return;
    }
    const saved = readSession<{ a: unknown; b: unknown; me: unknown }>(SIDES_KEY);
    const a = sanitizeSide(saved?.a), b = sanitizeSide(saved?.b);
    if (this.to() && a && b) {
      this.me.set(saved?.me === 'b' ? 'b' : 'a');
      void this.show(a, b);
    }
  }

  private initialSide(): MeetSide {
    const stored = sanitizeSide(readStored());
    const today = this.state.todayKey();
    const carrier: Carrier = this.prefs.prefs().benefitAirlines[0] === 'TS' ? 'TS' : 'AC';
    const base: MeetSide = { home: this.state.hub(), carrier, from: addDays(today, 7), to: addDays(today, 28), minNights: 2, maxNights: 7, maxStops: 1 };
    if (!stored) return base;
    // The remembered airports, nights and connections; dates only while they are still ahead.
    return { ...stored, carrier: base.carrier, from: stored.from >= today ? stored.from : base.from, to: stored.to >= today && stored.to >= (stored.from >= today ? stored.from : base.from) ? stored.to : base.to };
  }

  private async open(fragment: string): Promise<void> {
    const p = await parseMeetFragment(fragment);
    if (!p || p.kind === 'old') { this.bad.set(p ? 'old' : 'bad'); return; }
    if (p.kind === 'reply' && p.b) {
      this.me.set('a');
      await this.show(p.a, p.b);
    } else {
      this.incoming.set(p);
    }
  }

  // ── Form ──────────────────────────────────────────────────────────────────

  protected setHome(e: Event): void {
    const v = (e.target as HTMLInputElement).value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    this.mine.update(m => ({ ...m, home: v }));
    this.homeNoFlights.set(/^[A-Z]{3}$/.test(v) && !this.hasFlightsFrom(v));
  }
  protected readonly homeNoFlights = signal(false);
  private hasFlightsFrom(code: string): boolean {
    // Air Canada flies from every airport in the schedules; Air Transat rows only load on demand, so a TS-only home is not flagged.
    return reachSet({ ...this.mine(), home: code, carrier: 'AC', maxStops: 0 }, [], 'to').size > 0 || this.mine().carrier === 'TS';
  }
  protected setMode(m: Mode): void {
    this.mode.set(m);
  }
  protected sideOf(n: number): MeetSide {
    return n === 1 ? this.mine() : this.other();
  }
  protected setName(n: number, e: Event): void {
    const v = cleanName((e.target as HTMLInputElement).value);
    this.names.update(a => (n === 1 ? [v, a[1]] : [a[0], v]));
  }
  protected setHomeOf(n: number, e: Event): void {
    const v = (e.target as HTMLInputElement).value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    (n === 1 ? this.mine : this.other).update(m => ({ ...m, home: v }));
  }
  protected setCarrierOf(n: number, c: Carrier): void {
    (n === 1 ? this.mine : this.other).update(m => ({ ...m, carrier: c }));
  }
  protected homeErr(n: number): string | null {
    return /^[A-Z]{3}$/.test(this.sideOf(n).home) ? null : mt('meetup.homeBad');
  }
  protected noFlights(n: number): boolean {
    return n === 1 ? this.noFl1() : this.noFl2();
  }
  private noFlightsFor(home: string, carrier: Carrier): boolean {
    return /^[A-Z]{3}$/.test(home) && carrier !== 'TS' && reachSet({ ...this.mine(), home, carrier: 'AC', maxStops: 0 }, [], 'to').size === 0;
  }
  protected setCarrier(c: Carrier): void {
    this.mine.update(m => ({ ...m, carrier: c }));
  }
  protected setDate(k: 'from' | 'to', e: Event): void {
    const v = (e.target as HTMLInputElement).value;
    if (!isDateKey(v)) return;
    this.mine.update(m => {
      const n = { ...m, [k]: v };
      return k === 'from' && n.to < v ? { ...n, to: v } : n;
    });
  }
  protected setNights(k: 'minNights' | 'maxNights', e: Event): void {
    const n = Math.min(MAX_NIGHTS, Math.max(1, Math.round(Number((e.target as HTMLInputElement).value)) || 1));
    this.mine.update(m => {
      const next = { ...m, [k]: n };
      if (next.maxNights < next.minNights) { if (k === 'minNights') next.maxNights = n; else next.minNights = n; }
      return next;
    });
  }
  protected setStops(e: Event): void {
    this.mine.update(m => ({ ...m, maxStops: (e.target as HTMLSelectElement).value === '0' ? 0 : 1 }));
  }

  protected async submit(e: Event): Promise<void> {
    e.preventDefault();
    if (this.working()) return;
    const side = sanitizeSide(this.mine());
    if (!side || this.formError()) return;
    writeStored(side);
    this.mine.set(side);
    this.linkFailed.set(false);
    const inc = this.incoming();
    try {
      if (inc) {
        this.me.set('b');
        const link = await buildMeetLink(this.origin(), { kind: 'reply', a: inc.a, b: side });
        this.link.set(link);
        await this.show(inc.a, side);
      } else {
        this.me.set('a');
        const link = await buildMeetLink(this.origin(), { kind: 'invite', a: side });
        this.link.set(link);
        writeSession(INVITE_KEY, { link });
        this.phase.set('invite');
      }
    } catch {
      // crypto.subtle is missing on an insecure origin: say so rather than do nothing.
      this.linkFailed.set(true);
    }
  }

  /** Both travellers on this phone: no link, nothing encrypted or sent. The first person is "me" (Add to trips). */
  protected async submitBoth(e: Event): Promise<void> {
    e.preventDefault();
    if (this.working() || this.bothError()) return;
    const m = this.mine();
    const a = sanitizeSide(m);
    const b = sanitizeSide({ ...this.other(), from: m.from, to: m.to, minNights: m.minNights, maxNights: m.maxNights, maxStops: m.maxStops });
    if (!a || !b) return;
    writeStored(a);
    this.me.set('a');
    this.link.set('');
    writeSession(INVITE_KEY, null);
    await this.show(a, b);
  }

  protected async useReply(): Promise<void> {
    this.replyBad.set(false);
    const p = looksLikeMeetLink(this.reply()) ? await parseMeetFragment(this.reply()) : null;
    if (!p || p.kind !== 'reply' || !p.b) { this.replyBad.set(true); return; }
    this.me.set('a');
    this.link.set('');
    writeSession(INVITE_KEY, null);
    await this.show(p.a, p.b);
  }

  private origin(): string {
    return this.win?.location.origin ?? '';
  }

  // ── Results ───────────────────────────────────────────────────────────────

  private async rows(a: MeetSide, b: MeetSide): Promise<{ rows: readonly TransatRow[]; failed: boolean }> {
    if (a.carrier !== 'TS' && b.carrier !== 'TS') return { rows: [], failed: false };
    tsCache ??= this.fetcher().then(raw => {
      const f = decodeTransat(raw);
      if (!f) throw new Error('bad transat.json');
      return f.rows;
    });
    try {
      return { rows: await tsCache, failed: false };
    } catch {
      tsCache = null;
      return { rows: [], failed: true };
    }
  }

  private async show(a: MeetSide, b: MeetSide): Promise<void> {
    const gen = ++this.generation;
    this.sides.set({ a, b });
    writeSession(SIDES_KEY, { a, b, me: this.me() });
    this.result.set(null);
    this.phase.set('results');
    this.working.set(true);
    try {
      const { rows, failed } = await this.rows(a, b);
      const res = await computeMeetup(a, b, { today: this.state.todayKey(), ts: rows, tsFailed: failed, connect: this.state.connect() });
      if (gen === this.generation) this.result.set(res);   // an older search that finishes last must not overwrite a newer one
    } finally {
      if (gen === this.generation) this.working.set(false);
    }
  }

  protected editMine(): void {
    this.generation++;
    this.working.set(false);
    this.phase.set('form');
    this.result.set(null);
    this.link.set('');
    writeSession(INVITE_KEY, null);
    writeSession(SIDES_KEY, null);
  }

  protected openDest(code: string): void {
    void this.router.navigate([], { queryParams: { to: code }, queryParamsHandling: 'merge', preserveFragment: true });
  }

  protected back(): void {
    this.state.goBack(this.to() ? ['/meetup'] : ['/trips']);
  }

  // ── Sharing ───────────────────────────────────────────────────────────────

  protected async share(copyOnly: boolean): Promise<void> {
    const out = await shareOrCopy(this.win, this.link(), mt('meetup.title'), mt('meetup.inviteTitle'), !copyOnly);
    if (out === 'shared') this.state.flash(mt('meetup.shared'));
    else if (out === 'copied') this.state.flash(mt('meetup.copied'));
    else if (out === 'failed') this.state.flash(mt('meetup.shareFailed'));
  }

  protected selectAll(e: Event): void {
    (e.target as HTMLInputElement).select();
  }

  // ── Trips ─────────────────────────────────────────────────────────────────

  protected canAdd(w: MeetWindow): boolean {
    return !this.trips.readOnly() && !(this.me() === 'a' ? w.a : w.b).stays;
  }

  protected addToTrips(d: MeetDest, w: MeetWindow): void {
    const part = this.me() === 'a' ? w.a : w.b;
    const side = this.mySide();
    const out = part.out[0], back = part.back[0];
    if (!out || !back) return;
    const last = back.legs[back.legs.length - 1];
    const trip = this.trips.create({
      goal: placeFromDestination(d.dest),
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
    return placeFromDestination(code).name;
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
  protected airlines(s: MeetSide): string {
    return this.carrierName(s.carrier);
  }
  /** "Meet at {city}: only you fly / only they fly" for a meeting at someone's home airport; null otherwise. */
  protected hostLabel(d: MeetDest): string | null {
    if (!d.host) return null;
    const iFly = d.host !== this.me();
    return mt(iFly ? 'meetup.host.you' : 'meetup.host.them', { place: this.place(d.dest) });
  }
  protected detailTitle(d: MeetDest): string {
    return this.hostLabel(d) ?? mt('meetup.detailTitle', { place: this.place(d.dest) });
  }
  protected whyText(r: MeetResult): string {
    return r.why === 'pastWindow' ? mt('meetup.why.past') : r.why === 'outsideData' ? mt('meetup.why.outside') : r.why === 'tsUnavailable' ? mt('meetup.why.ts') : mt('meetup.none');
  }
  /** The polite live-region text: working, then what was found. */
  protected announce(): string {
    if (this.working()) return mt('meetup.working');
    const r = this.result();
    return r ? (r.dests.length ? mt('meetup.showing', { shown: r.dests.length, total: r.total }) : this.whyText(r)) : '';
  }
  protected sideText(s: MeetSide): string {
    return mt('meetup.side', { home: s.home, from: this.day(s.from), to: this.day(s.to) });
  }
  protected via(o: MeetTrip): string {
    return o.legs.slice(0, -1).map(l => l.to).join(', ');
  }
  protected columns(w: MeetWindow): { who: 'you' | 'them'; title: string; home: string; part: MeetPart }[] {
    const mineA = this.me() === 'a';
    const mineSide = this.mySide(), theirs = this.theirSide();
    return [
      { who: 'you', title: this.meLabel(), home: mineSide.home, part: mineA ? w.a : w.b },
      { who: 'them', title: this.otherLabel(), home: theirs.home, part: mineA ? w.b : w.a },
    ];
  }
}
