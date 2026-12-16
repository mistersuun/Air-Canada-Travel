import { Blob as NodeBlob } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { placesFilename, placesLayout, renderPlacesCard, wrapItems } from './places-card';
import { approxMeasure } from './trip-card';
import { stubCanvas } from './testing/stub-canvas';

const head = () => ({
  period: 'All years', line1: '3 countries · 4 airports', line2: '5 flights · 13,000 km', points: [[-73, 45], [-9, 38]] as [number, number][],
  flags: ['🇨🇦', '🇵🇹'], codes: ['CA', 'PT'],
});
const nodePng = (b: Uint8Array) => new NodeBlob([b], { type: 'image/png' }) as unknown as Blob;

describe('placesLayout', () => {
  it('is 1080 wide with blocks in order and the footer last', () => {
    const l = placesLayout(head());
    expect(l.width).toBe(1080);
    expect(l.height).toBeGreaterThanOrEqual(1080);
    expect(l.blocks.map(b => b.kind)).toEqual(['eyebrow', 'title', 'line', 'line', 'map', 'flags', 'footer']);
    const ys = l.blocks.map(b => b.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(l.blocks[0]).toMatchObject({ text: "PLACES I'VE BEEN" });
  });
  it('leaves the flags block out with no countries', () => {
    expect(placesLayout({ ...head(), flags: [], codes: [] }).blocks.map(b => b.kind)).not.toContain('flags');
  });
});

describe('wrapItems', () => {
  it('wraps and counts what does not fit', () => {
    const items = Array.from({ length: 40 }, (_, i) => `C${i}`);
    const lines = wrapItems(items, ' ', '40px x', 300, 2, approxMeasure);
    expect(lines.length).toBe(2);
    expect(lines[1]).toMatch(/ \+\d+$/);
  });
  it('is one line when it fits', () => {
    expect(wrapItems(['A', 'B'], ' ', '40px x', 900, 4, approxMeasure)).toEqual(['A B']);
  });
});

describe('renderPlacesCard', () => {
  it('draws only counts, flags and the wordmark', async () => {
    const texts: string[] = [];
    const png = await renderPlacesCard(head(), { canvas: stubCanvas(texts, nodePng), fonts: async () => undefined, land: async () => null });
    expect(png.type).toBe('image/png');
    expect(texts).toContain('All years');
    expect(texts).toContain('3 countries · 4 airports');
    expect(texts.join(' ')).not.toMatch(/AC\d{2,}|YUL/);
  });
  it('names the file by year', () => {
    expect(placesFilename('2026')).toBe('places-2026.png');
    expect(placesFilename(null)).toBe('places-ive-been.png');
  });
});
