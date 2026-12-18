import { describe, expect, it } from 'vitest';
import { buildMeetLink, looksLikeMeetLink, parseMeetFragment, type MeetPayload } from './meetup-link';
import type { MeetSide } from './meetup';

const A: MeetSide = { home: 'YUL', airlines: ['AC'], from: '2027-01-11', to: '2027-01-25', minNights: 2, maxNights: 7, maxStops: 1 };
const B: MeetSide = { home: 'YYZ', airlines: ['AC', 'TS'], from: '2027-01-12', to: '2027-01-30', minNights: 3, maxNights: 10, maxStops: 0 };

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
});
