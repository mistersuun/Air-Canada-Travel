// @vitest-environment node
/**
 * The QR drawn for a share link reads back to exactly that link: the SVG that QrLinkComponent shows
 * (renderBarcodeSvg with the app's options) is rasterized here and decoded with zxing-wasm.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { renderBarcodeSvg } from '../passes/barcode-render';
import { QR_MAX_CHARS, fitQr } from './qr-link.component';

beforeAll(async () => {
  const wasm = readFileSync(join(__dirname, '../../../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm'));
  await prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) }, fireImmediately: true });
});

/** Even-odd fill of the SVG's one black path (bwip draws axis-aligned polygons) onto a white RGBA raster, `px` pixels per SVG unit. */
function rasterize(svg: string, px = 2): { data: Uint8ClampedArray; width: number; height: number } {
  const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(svg)!;
  const size = Number(vb[1]);
  const d = /<path d="([^"]+)"/.exec(svg)![1];
  const polys = d.split('Z').map(p => [...p.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])])).filter(p => p.length > 2);
  const w = size * px;
  const data = new Uint8ClampedArray(w * w * 4).fill(255);
  const vertical: { x: number; lo: number; hi: number }[] = [];
  for (const poly of polys) {
    for (let i = 0, n = poly.length; i < n; i++) {
      const [x1, y1] = poly[i];
      const [x2, y2] = poly[(i + 1) % n];
      if (x1 === x2 && y1 !== y2) vertical.push({ x: x1, lo: Math.min(y1, y2), hi: Math.max(y1, y2) });
    }
  }
  for (let y = 0; y < w; y++) {
    const sy = (y + 0.5) / px;
    // Even-odd: the vertical edges this scanline crosses, left to right, alternate in and out.
    const xs = vertical.filter(e => e.lo < sy && sy < e.hi).map(e => e.x).sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      for (let x = Math.round(xs[i] * px); x < Math.round(xs[i + 1] * px); x++) data.set([0, 0, 0, 255], (y * w + x) * 4);
    }
  }
  return { data, width: w, height: w };
}

async function read(url: string): Promise<string | undefined> {
  const svg = await renderBarcodeSvg(url, 'QRCode');
  expect(fitQr(svg)).toContain('preserveAspectRatio');
  const [r] = await readBarcodes(rasterize(svg) as unknown as ImageData, { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 1 });
  return r?.text;
}

describe('QR link round trip (bwip-js SVG → zxing-wasm)', () => {
  it('a short link decodes to exactly the link', async () => {
    const url = 'https://routes.example/g/abc#key=secret';
    expect(await read(url)).toBe(url);
  });

  it('a long trip link, up to the size limit, decodes to exactly the link', async () => {
    const url = 'https://routes.example/trips/import#t=' + 'AbC-_9'.repeat(Math.floor((QR_MAX_CHARS - 40) / 6));
    expect(url.length).toBeLessThanOrEqual(QR_MAX_CHARS);
    expect(await read(url)).toBe(url);
  });
});
