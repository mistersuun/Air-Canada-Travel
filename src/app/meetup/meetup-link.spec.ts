import { describe, expect, it } from 'vitest';
import { buildMeetLink, looksLikeMeetLink, parseMeetFragment, type MeetPayload } from './meetup-link';
import type { MeetSide } from './meetup';
import { encryptText, generateGroupKey, newGroupId } from '../group/group-crypto';
import { pipe, toBase64Url } from '../trips/share-codec';

/** A sealed fragment around `packed` (the 'j…' / 'z…' text), as an attacker holding the key could make one. */
async function seal(packed: string): Promise<string> {
  const id = newGroupId(), key = await generateGroupKey();
  const e = await encryptText(packed, key, id);
  return `https://x.test/meetup#i=${id}&n=${e.iv}&k=${key}&c=${e.ciphertext}`;
}

const A: MeetSide = { home: 'YUL', carrier: 'AC', from: '2027-01-11', to: '2027-01-25', minNights: 2, maxNights: 7, maxStops: 1 };
const B: MeetSide = { home: 'YYZ', carrier: 'TS', from: '2027-01-12', to: '2027-01-30', minNights: 3, maxNights: 10, maxStops: 0 };

describe('meet-up links', () => {
  it('round-trips an invite through the fragment', async () => {
    const link = await buildMeetLink('https://example.com/', { kind: 'invite', a: A });
    expect(link.startsWith('https://example.com/meetup#i=')).toBe(true);
    expect(link).not.toContain('YUL'); // sealed
    expect(await parseMeetFragment(link)).toEqual({ kind: 'invite', a: A });
    expect(await parseMeetFragment(link.slice(link.indexOf('#')))).toEqual({ kind: 'invite', a: A });
    expect(looksLikeMeetLink(link)).toBe(true);
  });

  it('round-trips a reply with both sides', async () => {
    const p: MeetPayload = { kind: 'reply', a: A, b: B };
    expect(await parseMeetFragment(await buildMeetLink('https://example.com', p))).toEqual(p);
  });

  it('two links for the same side differ (fresh key and iv)', async () => {
    expect(await buildMeetLink('https://x.test', { kind: 'invite', a: A })).not.toBe(await buildMeetLink('https://x.test', { kind: 'invite', a: A }));
  });

  it('rejects altered, cut and foreign fragments without throwing', async () => {
    const link = await buildMeetLink('https://example.com', { kind: 'invite', a: A });
    const cut = link.slice(0, link.length - 6);
    const flipped = link.slice(0, -1) + (link.endsWith('A') ? 'B' : 'A');
    expect(await parseMeetFragment(cut)).toBeNull();
    expect(await parseMeetFragment(flipped)).toBeNull();
    expect(await parseMeetFragment('i=abc')).toBeNull();
    expect(await parseMeetFragment('')).toBeNull();
    expect(await parseMeetFragment(null)).toBeNull();
    expect(await parseMeetFragment('#' + 'x'.repeat(5000))).toBeNull();
    expect(looksLikeMeetLink('hello')).toBe(false);
  });

  it('a link is short enough for a QR code', async () => {
    expect((await buildMeetLink('https://example.com', { kind: 'reply', a: A, b: B })).length).toBeLessThan(600);
  });

  it('says so for a link in the old format (a list of airlines), rather than reading it half-way', async () => {
    const old = JSON.stringify(['i', ['YUL', 'AC,TS', '2027-01-11', '2027-01-25', 2, 7, 1]]);
    expect(await parseMeetFragment(await seal('j' + toBase64Url(new TextEncoder().encode(old))))).toEqual({ kind: 'old' });
  });

  it('refuses a side with two airlines or none in the current format', async () => {
    for (const c of ['AC,TS', ['AC', 'TS'], 'XX', undefined]) {
      const json = JSON.stringify([2, 'i', ['YUL', c, '2027-01-11', '2027-01-25', 2, 7, 1]]);
      expect(await parseMeetFragment(await seal('j' + toBase64Url(new TextEncoder().encode(json))))).toBeNull();
    }
  });

  it('refuses a payload that inflates past 16 KB (a decompression bomb) before parsing it', async () => {
    const big = new TextEncoder().encode(JSON.stringify([2, 'i', ['YUL', 'AC', '2027-01-11', '2027-01-25', 2, 7, 1], 'x'.repeat(1_500_000)]));
    const z = await pipe(big, new CompressionStream('deflate-raw' as CompressionFormat));
    expect(z.length).toBeLessThan(5000);
    expect(await parseMeetFragment(await seal('z' + toBase64Url(z)))).toBeNull();
    expect(await parseMeetFragment(await seal('j' + toBase64Url(big)))).toBeNull();
  });
});
