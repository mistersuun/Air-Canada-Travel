/**
 * The "Places I've been" image: a 1080-wide PNG drawn on this phone from the
 * counts alone (countries, airports, flights, distance), a world outline with
 * a dot per airport and the flags. No booking codes, passes, files, notes or
 * trip names can reach it, and the home airport stays off it unless asked.
 *
 * placesLayout() is pure (positions only, tested); renderPlacesCard() draws
 * it with the trip card's canvas helpers.
 */
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { t } from '../i18n/t';
import { flagFromIso2 } from '../utils/flags';
import { type LandCollection } from '../state/geo.service';
import {
  type AnyCanvas, CARD, CARD_WIDTH, type CardBlock, type Ctx, FONT, INNER, type Measure, PAD,
  approxMeasure, drawBackground, drawFooter, loadCardFonts, makeCanvas, setSpacing, toPng,
} from './trip-card';
import { flagsRenderInColour, loadLand } from './recap-card';

export const PLACES_MAP_H = 560;
const FOOT_H = 60;
const FLAG_LINE_H = 66;
const FLAG_LINES_MAX = 4;

export interface PlacesHead {
  /** 'All years' or '2026'. */
  period: string;
  /** '12 countries · 31 airports' */
  line1: string;
  /** '48 flights · 62,400 km' */
  line2: string;
  /** [lng, lat] of each airport shown. */
  points: [number, number][];
  /** Flag text per country: emoji, and the ISO codes for platforms that draw no colour flags. */
  flags: string[];
  codes: string[];
  measure?: Measure;
}

export type PlacesBlock =
  | { kind: 'eyebrow'; y: number; text: string }
  | { kind: 'title'; y: number; text: string }
  | { kind: 'line'; y: number; text: string; strong: boolean }
  | { kind: 'map'; y: number; h: number; pts: [number, number][] }
  | { kind: 'flags'; y: number; lines: string[]; codeLines: string[] }
  | Extract<CardBlock, { kind: 'footer' }>;

export interface PlacesLayout { width: 1080; height: number; blocks: PlacesBlock[] }

const FLAG_FONT = `400 48px 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif`;

/** Greedy wrap of `items` joined by `sep` into at most `maxLines`; the rest becomes ' +N'. */
export function wrapItems(items: readonly string[], sep: string, font: string, max: number, maxLines: number, measure: Measure): string[] {
  const lines: string[] = [];
  let cur = '';
  let used = 0;
  for (const it of items) {
    const next = cur ? `${cur}${sep}${it}` : it;
    if (cur && measure(next, font) > max) {
      if (lines.length === maxLines - 1) break;
      lines.push(cur);
      cur = it;
    } else cur = next;
    used++;
  }
  if (cur) lines.push(cur);
  const left = items.length - used;
  if (left > 0 && lines.length) lines[lines.length - 1] += ` +${left}`;
  return lines;
}

export function placesLayout(head: PlacesHead): PlacesLayout {
  const measure = head.measure ?? approxMeasure;
  const blocks: PlacesBlock[] = [];
  let y = PAD;
  blocks.push({ kind: 'eyebrow', y, text: t('share.card.places') });
  y += 52;
  blocks.push({ kind: 'title', y, text: head.period });
  y += 100;
  blocks.push({ kind: 'line', y, text: head.line1, strong: true });
  y += 78;
  blocks.push({ kind: 'line', y, text: head.line2, strong: false });
  y += 78;
  blocks.push({ kind: 'map', y, h: PLACES_MAP_H, pts: head.points });
  y += PLACES_MAP_H + 36;
  if (head.flags.length) {
    const lines = wrapItems(head.flags, ' ', FLAG_FONT, INNER, FLAG_LINES_MAX, measure);
    const codeLines = wrapItems(head.codes, ' · ', FONT.dates, INNER, FLAG_LINES_MAX, measure);
    blocks.push({ kind: 'flags', y, lines, codeLines });
    y += Math.max(lines.length, codeLines.length) * FLAG_LINE_H + 12;
  }
  const height = Math.max(1080, y + 24 + FOOT_H + PAD);
  blocks.push({ kind: 'footer', y: height - PAD - FOOT_H, mark: 'Routes', fine: t('share.card.madeOn') });
  return { width: CARD_WIDTH, height, blocks };
}

/** The world outline with a dot per airport; plain panel when the land is missing. */
export function drawPlacesMap(ctx: Ctx, b: Extract<PlacesBlock, { kind: 'map' }>, land: LandCollection | null): void {
  const w = INNER, h = b.h;
  ctx.save();
  ctx.translate(PAD, b.y);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(0, 0, w, h, 28); else ctx.rect(0, 0, w, h);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.fill();
  ctx.clip();
  if (land) {
    const proj = geoNaturalEarth1();
    proj.rotate([20, 0]).fitExtent([[10, 10], [w - 10, h - 10]], { type: 'Sphere' });
    ctx.beginPath();
    geoPath(proj, ctx as unknown as CanvasRenderingContext2D)(land);
    ctx.fillStyle = 'rgba(11, 18, 32, 0.13)';
    ctx.fill();
    for (const ll of b.pts) {
      const p = proj(ll);
      if (!p) continue;
      ctx.fillStyle = CARD.white;
      ctx.beginPath(); ctx.arc(p[0], p[1], 13, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = CARD.red;
      ctx.beginPath(); ctx.arc(p[0], p[1], 8, 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.restore();
}

export function drawPlaces(ctx: Ctx, layout: PlacesLayout, land: LandCollection | null, colour = true): void {
  drawBackground(ctx, layout.width, layout.height);
  for (const b of layout.blocks) {
    ctx.textAlign = 'left';
    switch (b.kind) {
      case 'eyebrow':
        ctx.textBaseline = 'top';
        setSpacing(ctx, '2.6px');
        ctx.font = FONT.eyebrow;
        ctx.fillStyle = CARD.sub;
        ctx.fillText(b.text, PAD, b.y);
        setSpacing(ctx, '0px');
        break;
      case 'title':
        ctx.textBaseline = 'top';
        ctx.font = FONT.title(88);
        ctx.fillStyle = CARD.ink;
        ctx.fillText(b.text, PAD - 4, b.y);
        break;
      case 'line':
        ctx.textBaseline = 'top';
        ctx.font = b.strong ? `700 56px Inter, system-ui, sans-serif` : FONT.dates;
        ctx.fillStyle = b.strong ? CARD.ink : CARD.sub;
        ctx.fillText(b.text, PAD, b.y);
        break;
      case 'map':
        drawPlacesMap(ctx, b, land);
        break;
      case 'flags': {
        ctx.textBaseline = 'top';
        if (colour) {
          ctx.font = FLAG_FONT;
          ctx.fillStyle = CARD.ink;
          b.lines.forEach((l, i) => ctx.fillText(l, PAD, b.y + i * FLAG_LINE_H));
        } else {
          ctx.font = FONT.dates;
          ctx.fillStyle = CARD.sub;
          b.codeLines.forEach((l, i) => ctx.fillText(l, PAD, b.y + 4 + i * FLAG_LINE_H));
        }
        break;
      }
      case 'footer':
        drawFooter(ctx, b);
        break;
    }
  }
}

export interface PlacesDeps {
  canvas?: (w: number, h: number) => AnyCanvas;
  fonts?: () => Promise<void>;
  land?: () => Promise<LandCollection | null>;
}

export async function renderPlacesCard(head: Omit<PlacesHead, 'measure'>, deps: PlacesDeps = {}): Promise<Blob> {
  await (deps.fonts ?? (() => loadCardFonts()))();
  const land = await (deps.land ?? loadLand)().catch(() => null);
  const probe = (deps.canvas ?? makeCanvas)(8, 8).getContext('2d') as Ctx | null;
  const measure: Measure | undefined = probe
    ? (text, font) => { probe.font = font; return probe.measureText(text).width; }
    : undefined;
  const layout = placesLayout({ ...head, measure });
  const canvas = (deps.canvas ?? makeCanvas)(layout.width, layout.height);
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d') as Ctx | null;
  if (!ctx) throw new Error('The card could not be drawn.');
  drawPlaces(ctx, layout, land, flagsRenderInColour(deps.canvas));
  return toPng(canvas);
}

export function placesFilename(year: string | null): string {
  return year ? `places-${year}.png` : 'places-ive-been.png';
}

/** Flag emoji and codes for a country list. */
export function flagsOf(iso: readonly string[]): { flags: string[]; codes: string[] } {
  const ok = iso.filter(c => flagFromIso2(c));
  return { flags: ok.map(flagFromIso2), codes: [...ok] };
}
