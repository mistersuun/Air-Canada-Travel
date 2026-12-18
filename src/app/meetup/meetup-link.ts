/**
 * Meet-up links. One person's side (or both, in a reply) travels in the URL
 * fragment (`/meetup#i=<id>&n=<iv>&k=<key>&c=<ciphertext>`), which browsers never
 * send to a server: no account, no server. The text is compressed (deflate-raw
 * when the browser has it) and sealed with AES-GCM using a fresh random key that
 * sits in the same fragment, so anyone holding the link can read it. The seal
 * keeps the content out of casual previews and detects a damaged link; it is not
 * secrecy from the people you send it to.
 */
import { decryptText, encryptText, generateGroupKey, newGroupId } from '../group/group-crypto';
import { fromBase64Url, hasCompression, pipe, toBase64Url } from '../trips/share-codec';
import { sanitizeSide, type MeetSide } from './meetup';

export interface MeetPayload {
  kind: 'invite' | 'reply';
  /** The sender of the invite (in a reply: the person who first made it). */
  a: MeetSide;
  /** The replier (reply only). */
  b?: MeetSide;
}

/** What reading a link gives: a payload, 'old' (an earlier link format) or null (missing, damaged, not ours). */
export type MeetParsed = MeetPayload | { kind: 'old' } | null;
const OLD_LINK = { kind: 'old' } as const;

/** Fragments longer than this are not opened. */
export const MAX_MEET_FRAGMENT = 3000;
const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const IV_RE = /^[A-Za-z0-9_-]{16}$/;
const CT_RE = /^[A-Za-z0-9_-]{16,2000}$/;

/** Link format. 2: one airline per person ('AC' or 'TS'). Format 1 (a list of airlines) links are refused with a clear message. */
export const MEET_LINK_VERSION = 2;
/** Longest decompressed text read from a link (a real payload is under 400 bytes). */
export const MAX_MEET_JSON = 16 * 1024;

const compact = (s: MeetSide) => [s.home, s.carrier, s.from, s.to, s.minNights, s.maxNights, s.maxStops];
const expand = (v: unknown): MeetSide | null => {
  if (!Array.isArray(v) || v.length < 7) return null;
  return sanitizeSide({ home: v[0], carrier: v[1], from: v[2], to: v[3], minNights: v[4], maxNights: v[5], maxStops: v[6] });
};

async function pack(text: string): Promise<string> {
  const raw = new TextEncoder().encode(text);
  if (hasCompression()) {
    try {
      const z = await pipe(raw, new CompressionStream('deflate-raw' as CompressionFormat));
      if (z.length < raw.length) return 'z' + toBase64Url(z);
    } catch { /* fall through to plain */ }
  }
  return 'j' + toBase64Url(raw);
}

async function unpack(s: string): Promise<string | null> {
  try {
    const bytes = fromBase64Url(s.slice(1));
    if (s[0] === 'j') return bytes.length > MAX_MEET_JSON ? null : new TextDecoder().decode(bytes);
    if (s[0] === 'z' && hasCompression()) {
      const out = await pipe(bytes, new DecompressionStream('deflate-raw' as CompressionFormat), MAX_MEET_JSON);
      return out ? new TextDecoder().decode(out) : null;
    }
  } catch { /* unreadable */ }
  return null;
}

/** `${origin}/meetup#…` for a payload. */
export async function buildMeetLink(origin: string, p: MeetPayload): Promise<string> {
  const json = JSON.stringify([MEET_LINK_VERSION, p.kind === 'reply' ? 'r' : 'i', compact(p.a), ...(p.b ? [compact(p.b)] : [])]);
  const id = newGroupId();
  const key = await generateGroupKey();
  const sealed = await encryptText(await pack(json), key, id);
  return `${origin.replace(/\/+$/, '')}/meetup#i=${id}&n=${sealed.iv}&k=${key}&c=${sealed.ciphertext}`;
}

/** The payload in a fragment ('#i=…', 'i=…') or a whole pasted link; null when it is missing, cut short, altered or not ours. */
export async function parseMeetFragment(input: string | null | undefined): Promise<MeetParsed> {
  if (!input) return null;
  const frag = input.includes('#') ? input.slice(input.indexOf('#') + 1) : input;
  if (frag.length > MAX_MEET_FRAGMENT) return null;
  const q = new URLSearchParams(frag.replace(/^#/, ''));
  const id = q.get('i'), iv = q.get('n'), key = q.get('k'), ct = q.get('c');
  if (!id || !iv || !key || !ct || !ID_RE.test(id) || !IV_RE.test(iv) || !KEY_RE.test(key) || !CT_RE.test(ct)) return null;
  const packed = await decryptText({ ciphertext: ct, iv }, key, id);
  const json = packed ? await unpack(packed) : null;
  if (!json) return null;
  try {
    const v = JSON.parse(json) as unknown[];
    // Format 1 had no version number (its first item was 'i' or 'r'): say so instead of reading it half-way.
    if (v[0] === 'i' || v[0] === 'r') return OLD_LINK;
    if (v[0] !== MEET_LINK_VERSION) return null;
    const a = expand(v[2]);
    if (!a) return null;
    if (v[1] === 'r') {
      const b = expand(v[3]);
      return b ? { kind: 'reply', a, b } : null;
    }
    return v[1] === 'i' ? { kind: 'invite', a } : null;
  } catch {
    return null;
  }
}

/** True when the text looks like it holds a meet-up fragment (so the page knows to try it). */
export const looksLikeMeetLink = (s: string | null | undefined): boolean => !!s && /(^|[#&])i=[A-Za-z0-9_-]{22}&n=/.test(s);
