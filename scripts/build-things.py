#!/usr/bin/env python3
"""
Builds public/data/things/<CODE>.json: "Things to do" for every destination, from open data.

Source A, Wikivoyage (English and French), CC BY-SA 4.0: the city article's {{see}} and {{do}}
listings (name, short description, coordinates, official https site, Wikidata id). Big cities keep
their listings in district sub-articles ("Lisbon/Baixa"); a few of those are read too.
Source B, OpenStreetMap through Overpass (ODbL 1.0): attractions, museums, viewpoints, galleries, zoos,
theme parks, large named parks with a Wikidata/Wikipedia tag, castles and monuments within ~15 km of
the centre. Used only when Wikivoyage gives fewer than MIN_WV items.

Destinations: the 168 Air Canada destinations of src/app/data/destinations.ts plus the partner-flight
airports of public/data/partners.json (coordinates from public/data/airports.json).

Facts only: names, the sentence Wikivoyage wrote (credited), coordinates, the official site. No
ratings, no ranking of our own.

Usage:
  python3 scripts/build-things.py [--only LIS,SEZ] [--limit N] [--out-dir DIR] [--today YYYY-MM-DD]
                                  [--no-osm] [--pause SECONDS] [--clean-existing]

A destination whose fetch fails keeps its previous file (never deleted). A file whose content did not
change apart from asOf is left alone. Stdlib only; pure functions are unit-tested in
scripts/tests/test_build_things.py (no network).
"""

from __future__ import annotations

import argparse
import html
import json
import math
import pathlib
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT_DIR_DEFAULT = ROOT / "public" / "data" / "things"
DESTINATIONS_TS = ROOT / "src" / "app" / "data" / "destinations.ts"
PARTNERS_JSON = ROOT / "public" / "data" / "partners.json"
AIRPORTS_JSON = ROOT / "public" / "data" / "airports.json"
USER_AGENT = "RoutesApp-build/1.0 (non-commercial; github.com/mistersuun/Air-Canada-Travel)"
OVERPASS = ["https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass-api.de/api/interpreter",
            "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]

MAX_SEE, MAX_DO, MAX_OSM = 12, 8, 10
MIN_WV = 6              # below this many Wikivoyage items, OpenStreetMap complements
MAX_SUBPAGES = 4
MAX_TEXT = 220
MIN_TEXT = 20           # shorter descriptions are fragments ("Baseball", "Theater."), not shown
NEAR_M = 120            # places this close with a shared name word are one place
FAR_KM = 200            # a listing further than this from the destination keeps its name but loses its coordinates
CITY_KM = 80            # an article whose listings sit further than this from the destination is another city
MAX_BYTES = 25_000
OSM_RADIUS_M = 15_000
PAUSE_S = 1.5
CC_BY_SA = "CC BY-SA 4.0"

# Article titles that differ from the airport's city name (first existing one wins).
TITLE_OVERRIDES: dict[str, list[str]] = {
    "SEZ": ["Victoria (Seychelles)", "Mahé", "Seychelles"],
    "MRU": ["Mauritius"],
    "MLE": ["Malé", "Maldives"],
    "DPS": ["Bali", "Denpasar"],
    "ZNZ": ["Zanzibar City", "Zanzibar"],
    "CMB": ["Colombo"],
    "CPT": ["Cape Town"],
    "KTM": ["Kathmandu"],
    "NBO": ["Nairobi"],
}

SEE_TYPES = {"see", "voir"}
DO_TYPES = {"do", "faire"}


# ── Destinations ────────────────────────────────────────────────────────────

def parse_destinations(ts: str) -> list[dict]:
    """[{code, city, country, lat, lon}] of the DESTINATIONS array of destinations.ts."""
    start = ts.find("export const DESTINATIONS")
    out = []
    for m in re.finditer(r"\{[^{}]*?\}", ts[start:] if start >= 0 else ts):
        b = m.group(0)
        code = re.search(r"\bcode:\s*'([A-Z]{3})'", b)
        city = re.search(r"\bcity:\s*(?:'((?:[^'\\]|\\.)*)'|\"([^\"]*)\")", b)
        country = re.search(r"\bcountry:\s*(?:'((?:[^'\\]|\\.)*)'|\"([^\"]*)\")", b)
        lat = re.search(r"\blat:\s*(-?\d+(?:\.\d+)?)", b)
        lng = re.search(r"\blng:\s*(-?\d+(?:\.\d+)?)", b)
        if code and city and lat and lng and country:
            out.append({
                "code": code.group(1),
                "city": (city.group(1) or city.group(2)).replace("\\'", "'"),
                "country": (country.group(1) or country.group(2)).replace("\\'", "'"),
                "lat": float(lat.group(1)), "lon": float(lng.group(1)),
            })
    return out


def partner_destinations(partners: dict, airports: dict, known: set[str]) -> list[dict]:
    cols = airports["cols"]
    by_iata = {r[cols.index("iata")]: r for r in airports["rows"]}
    out = []
    for code in sorted({r["to"] for r in partners.get("rows", [])} - known):
        row = by_iata.get(code)
        if not row:
            continue
        out.append({"code": code, "city": row[cols.index("city")], "country": row[cols.index("country")],
                    "lat": float(row[cols.index("lat")]), "lon": float(row[cols.index("lon")])})
    return out


def all_destinations() -> list[dict]:
    dests = parse_destinations(DESTINATIONS_TS.read_text(encoding="utf-8"))
    partners = json.loads(PARTNERS_JSON.read_text(encoding="utf-8"))
    airports = json.loads(AIRPORTS_JSON.read_text(encoding="utf-8"))
    return dests + partner_destinations(partners, airports, {d["code"] for d in dests})


# ── Wikitext parsing ────────────────────────────────────────────────────────

def iter_templates(text: str):
    """Top-level {{...}} templates of a wikitext, as strings including the braces (balanced)."""
    i, n = 0, len(text)
    while i < n:
        j = text.find("{{", i)
        if j < 0:
            return
        depth, k = 0, j
        while k < n:
            if text.startswith("{{", k):
                depth += 1
                k += 2
            elif text.startswith("}}", k):
                depth -= 1
                k += 2
                if depth == 0:
                    break
            else:
                k += 1
        if depth != 0:
            return
        yield text[j:k]
        i = k


def split_params(body: str) -> list[str]:
    """Split on top-level | (not inside [[ ]] or {{ }})."""
    parts, buf, br, cu, i = [], [], 0, 0, 0
    while i < len(body):
        two = body[i:i + 2]
        if two == "[[":
            br += 1; buf.append(two); i += 2; continue
        if two == "]]":
            br = max(0, br - 1); buf.append(two); i += 2; continue
        if two == "{{":
            cu += 1; buf.append(two); i += 2; continue
        if two == "}}":
            cu = max(0, cu - 1); buf.append(two); i += 2; continue
        if body[i] == "|" and br == 0 and cu == 0:
            parts.append("".join(buf)); buf = []
        else:
            buf.append(body[i])
        i += 1
    parts.append("".join(buf))
    return parts


def parse_template(tpl: str) -> tuple[str, dict[str, str]]:
    """('see', {'name': ...}) from '{{see | name=x | ...}}'. Positional parameters are keyed '1', '2'."""
    inner = tpl[2:-2]
    parts = split_params(inner)
    name = parts[0].strip().lower()
    params: dict[str, str] = {}
    pos = 0
    for p in parts[1:]:
        m = re.match(r"\s*([^=\[\]{}]+?)\s*=(.*)$", p, re.S)
        if m:
            params[m.group(1).strip().lower()] = m.group(2).strip()
        elif p.strip():
            pos += 1
            params[str(pos)] = p.strip()
    return name, params


def clean_wikitext(s: str) -> str:
    """Wiki markup to plain text."""
    if not s:
        return ""
    s = re.sub(r"<!--.*?-->", "", s, flags=re.S)
    s = re.sub(r"<ref[^>]*?/>", "", s)
    s = re.sub(r"<ref[^>]*>.*?</ref>", "", s, flags=re.S)
    s = re.sub(r"<br\s*/?>", " ", s, flags=re.I)
    s = re.sub(r"</?[a-zA-Z][^>]*>", "", s)
    # templates (innermost first): keep the text of {{lang|xx|text}}, {{nowrap|text}}, {{unité|1000|ha}}; drop the rest
    def _tpl(m: re.Match) -> str:
        parts = [x.strip() for x in m.group(1).split("|")]
        head = parts[0].lower()
        if head == "lang" and len(parts) >= 3:
            return parts[2]
        if head == "nowrap" and len(parts) >= 2:
            return parts[1]
        if head in ("unité", "unite", "unit", "convert") and len(parts) >= 3:
            return f"{parts[1]} {parts[2]}"
        return "\x00"
    for _ in range(4):
        s = re.sub(r"\{\{([^{}]*)\}\}", _tpl, s)
    s = re.sub(r"\[\[(?:File|Image|Fichier|Category|Catégorie|Cat[ée]gorie):[^\]]*\]\]", "", s, flags=re.I)
    s = re.sub(r"\[\[[^\]|]*\|([^\]]*)\]\]", r"\1", s)
    s = re.sub(r"\[\[([^\]]*)\]\]", r"\1", s)
    s = re.sub(r"\[(?:https?:)?//\S+\s+([^\]]*)\]", r"\1", s)
    s = re.sub(r"\[(?:https?:)?//\S+\]", "", s)
    s = re.sub(r"'{2,}", "", s)
    s = html.unescape(s).replace("\xa0", " ")
    s = re.sub(r"^[*#:;]+\s*", "", s, flags=re.M)
    s = re.sub(r"\s+", " ", s).strip()
    if "\x00" in s:
        # a template we cannot render sat in the sentence: keep only the sentences without one
        s = " ".join(x for x in re.split(r"(?<=[.!?…])\s+", s) if "\x00" not in x)
    return s


def _paren_problem(s: str) -> int | None:
    """Index of the first unmatched ( or ) in s, or None when the parentheses are balanced."""
    stack: list[int] = []
    for i, c in enumerate(s):
        if c == "(":
            stack.append(i)
        elif c == ")":
            if not stack:
                return i
            stack.pop()
    return stack[0] if stack else None


def fix_parens(s: str) -> str:
    """s with balanced parentheses: cut at the last sentence end that keeps them balanced, else before the first
    unmatched "(" (with an ellipsis); '' when nothing sensible is left."""
    s = s.strip()
    bad = _paren_problem(s)
    if bad is None:
        return s
    if s[bad] == ")":      # a closing bracket with no opener: the text starts mid-thought
        return ""
    head = s[:bad]
    ends = [m.end() for m in re.finditer(r"[.!?…](?=\s|$)", head)]
    for e in reversed(ends):
        if e >= MIN_TEXT and _paren_problem(head[:e]) is None:
            return head[:e].strip()
    head = head.rstrip(" ,;:-")
    if len(head) < MIN_TEXT:
        return ""
    return head if head[-1] in ".!?…" else head + "…"


def truncate_sentence(s: str, limit: int = MAX_TEXT) -> str:
    """At most `limit` characters, cut at a sentence end when there is one past a quarter of the limit;
    parentheses stay balanced."""
    s = s.strip()
    if len(s) <= limit:
        return fix_parens(s)
    cut = s[:limit]
    ends = [m.end() for m in re.finditer(r"[.!?…](?=\s|$)", cut)]
    ends = [e for e in ends if e >= limit * 0.25]
    for e in reversed(ends):          # the last sentence end that keeps the parentheses balanced
        if _paren_problem(cut[:e]) is None:
            return cut[:e].strip()
    if ends:
        return fix_parens(cut[:ends[-1]].strip())
    sp = cut.rfind(" ")
    return fix_parens((cut[:sp] if sp > limit * 0.5 else cut).rstrip(" ,;:-") + "…")


# Facts only, no prices, no contact details: sentences with a money amount or a phone number are dropped.
_SYM = (r"US\$|CA\$|CAD\$|C\$|A\$|AU\$|NZ\$|HK\$|S\$|R\$|MX\$|\$|€|£|¥|₹|₩|฿|₱|₫|₪|zł|CHF|Rs\.?|"
        r"CAD|USD|EUR|GBP|MXN|JPY|INR|AUD|NZD|THB|CNY|RMB|KRW|BRL|COP|CLP|ARS|PEN|DOP|CRC|SEK|NOK|DKK|CZK|HUF|PLN|"
        r"TRY|ZAR|AED|SGD|HKD|IDR|MYR|PHP|VND|LKR|NPR|MUR|SCR|MVR|KES|TZS|XCD|BBD|JMD|TTD|BSD|AWG|BMD|KYD|HNL|ISK|RON")
_WORD = r"dollars?|euros?|pounds?|pesos?|yen|yuan|francs?|rupees?|baht|reais|kron(?:e|er|a)|zloty|forint|dirhams?|shillings?|rand|cents?|centimes?|livres?"
MONEY = re.compile(rf"(?:(?:{_SYM})\s?\d)|(?:\d[\d.,]*\s?(?:k\s?)?(?:[$€£¥₹₩฿₱₫₪]|(?:{_SYM})(?![A-Za-z])|(?:{_WORD})\b))", re.I)
PHONE = re.compile(r"\b(?:mobile|mob|tel|tél|telephone|téléphone|phone|fax|cell|whatsapp)\b\s*[:.#]?\s*[+(\d]|\+?\d[\d ().-]{7,}\d", re.I)
SOCIAL = re.compile(r"^https://(?:[a-z0-9-]+\.)*(?:facebook\.com|instagram\.com|fb\.com|fb\.me|fb\.watch)(?:[/?#]|$)", re.I)


def sentences(s: str) -> list[str]:
    return [x for x in re.split(r"(?<=[.!?…])\s+", s.strip()) if x]


def drop_unwanted_sentences(s: str) -> str:
    """Without the sentences that hold a money amount or a phone number."""
    return " ".join(x for x in sentences(s) if not MONEY.search(x) and not PHONE.search(x))


def clean_text(s: str | None, limit: int = MAX_TEXT) -> str:
    """The description to publish ('' when it is not worth showing): no money amounts or phone numbers, cut at a
    sentence end with balanced parentheses, at least MIN_TEXT characters, not starting mid-sentence."""
    s = drop_unwanted_sentences(re.sub(r"\s+", " ", s or "").strip())
    s = truncate_sentence(s, limit)
    if len(s) < MIN_TEXT or s[0].islower() or MONEY.search(s) or PHONE.search(s):
        return ""
    return s


def num(v: str | None, lo: float, hi: float) -> float | None:
    try:
        x = float((v or "").strip().replace(",", "."))
    except ValueError:
        return None
    return round(x, 5) if lo <= x <= hi and not (x == 0) else None


def https_only(url: str | None) -> str | None:
    """An https link that is not a social-media page (facts only: the official site, not a Facebook page)."""
    u = (url or "").strip()
    if not u.lower().startswith("https://") or " " in u or "<" in u or len(u) > 200 or SOCIAL.match(u):
        return None
    return u


def wikidata_id(v: str | None) -> str | None:
    v = (v or "").strip()
    return v if re.fullmatch(r"Q\d{1,10}", v) else None


def parse_listings(wikitext: str) -> list[dict]:
    """[{kind, name, alt, text, lat, lon, url, wikidata}] from {{see}} {{do}} {{listing|type=}} (EN) and
    {{voir}} {{faire}} {{listing|type=}} (FR). Entries without a name are skipped."""
    out = []
    for tpl in iter_templates(wikitext):
        tname, p = parse_template(tpl)
        t = tname
        if t in ("listing", "marker", "vcard", "vc", "listing-vcard") or t in ("see", "do", "voir", "faire", "sight", "activity"):
            kind_raw = t if t not in ("listing", "marker", "vcard", "vc", "listing-vcard") else (p.get("type") or "").strip().lower()
        else:
            continue
        if kind_raw in ("sight", "voir"):
            kind_raw = "see"
        if kind_raw in SEE_TYPES or kind_raw == "see":
            kind = "see"
        elif kind_raw in DO_TYPES or kind_raw in ("activity",):
            kind = "do"
        else:
            continue
        name = clean_wikitext(p.get("name") or p.get("nom") or "")
        if not name or len(name) > 90:
            continue
        text = clean_text(clean_wikitext(p.get("content") or p.get("description") or ""))
        out.append({
            "kind": kind, "name": name,
            "alt": clean_wikitext(p.get("alt") or ""),
            "text": text,
            "lat": num(p.get("lat") or p.get("latitude"), -90, 90),
            "lon": num(p.get("long") or p.get("lon") or p.get("longitude"), -180, 180),
            "url": https_only(clean_wikitext(p.get("url") or "") if "[" in (p.get("url") or "") else p.get("url")),
            "wikidata": wikidata_id(p.get("wikidata")),
        })
    return out


def subpage_titles(wikitext: str, title: str, limit: int = MAX_SUBPAGES) -> list[str]:
    """District sub-articles ('Lisbon/Baixa') linked from the article, most-linked first."""
    counts: dict[str, int] = {}
    for m in re.finditer(r"\[\[(" + re.escape(title) + r"/[^\]|#]+)", wikitext):
        counts[m.group(1).strip()] = counts.get(m.group(1).strip(), 0) + 1
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    return [t for t, _ in ranked[:limit]]


def redirect_target(wikitext: str) -> str | None:
    m = re.match(r"\s*#(?:REDIRECT|REDIRECTION)\s*:?\s*\[\[([^\]|#]+)", wikitext, re.I)
    return m.group(1).strip() if m else None


def is_disambiguation(wikitext: str) -> bool:
    return bool(re.search(r"\{\{\s*(?:disambig|homonymie|disambiguation)", wikitext[:3000], re.I))


def parse_export(xml_text: str) -> dict[str, dict]:
    """{title: {revid, text}} from a Special:Export XML (pages that do not exist are absent)."""
    out: dict[str, dict] = {}
    if not xml_text.strip():
        return out
    root = ET.fromstring(xml_text)
    for page in root.iter():
        if not page.tag.endswith("}page") and page.tag != "page":
            continue
        title = revid = text = None
        for ch in page:
            tag = ch.tag.rsplit("}", 1)[-1]
            if tag == "title":
                title = ch.text
            elif tag == "revision":
                for r in ch:
                    rt = r.tag.rsplit("}", 1)[-1]
                    if rt == "id":
                        revid = int(r.text or 0) or None
                    elif rt == "text":
                        text = r.text or ""
        if title and text is not None:
            out[title] = {"revid": revid, "text": text}
    return out


# ── Selection and merge ─────────────────────────────────────────────────────

def haversine_m(lat1, lon1, lat2, lon2) -> float:
    r = 6371008.8
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def norm_name(s: str) -> str:
    s = unicodedata.normalize("NFKD", s.casefold().replace("œ", "oe").replace("æ", "ae").replace("ø", "o").replace("ß", "ss"))
    return re.sub(r"[^a-z0-9]+", " ", "".join(c for c in s if not unicodedata.combining(c))).strip()


def score(it: dict) -> int:
    return (3 if it.get("lat") is not None else 0) + (3 if it.get("text") else 0) + \
           (2 if it.get("wikidata") else 0) + (1 if it.get("url") else 0)


GENERIC = set("""the of de la le les des du del della di da do el los las and et y a an in at on to by for with
museum musee museu museo museums park parc parque church eglise igreja iglesia cathedral national nationale nacional
centre center centro gallery galerie garden gardens jardin jardins square place plaza praca old saint san santa st
sainte grand grande great city ville town house maison casa hall tower tour torre bridge pont ponte monument
beach plage playa praia island ile isla historic historique site memorial zoo theatre theater teatro cinema hotel casino
library bibliotheque cafe restaurant club bar stadium stade arena mosque mosquee market marche walk tours""".split())


def name_tokens(s: str) -> set[str]:
    return {t for t in norm_name(s).split() if len(t) >= 4 and t not in GENERIC}


def share_token(a: str, b: str) -> bool:
    """True when two names share a significant word (accents and case ignored; a shared five-letter stem counts)."""
    ta, tb = name_tokens(a), name_tokens(b)
    if ta & tb:
        return True
    return any(x[:5] == y[:5] and len(x) >= 5 and len(y) >= 5 for x in ta for y in tb)


def same_place_names(a: str, b: str, ignore: frozenset[str] | set[str] = frozenset()) -> bool:
    """Names of one place: the same significant words, or all of the words of the shorter name (at least two)
    in the longer one (stems of six letters; `ignore` holds the destination's own name, which says nothing)."""
    ta = {t[:6] for t in name_tokens(a)}
    tb = {t[:6] for t in name_tokens(b)}
    if not (ta & tb) - ignore:
        return False
    small, big = sorted((ta, tb), key=len)
    return small == big or (small < big and len(small) >= 2)


def name_overlap(a: str, b: str) -> bool:
    """Two names of the same thing in two languages: they share a word or one holds the other."""
    na, nb = norm_name(a), norm_name(b)
    return bool(na and nb and (na == nb or na in nb or nb in na or share_token(a, b)))


def has_latin(s: str) -> bool:
    return any(c.isalpha() and "LATIN" in unicodedata.name(c, "") for c in s)


def far_km(it: dict, dest: dict) -> float | None:
    if it.get("lat") is None or it.get("lon") is None:
        return None
    return haversine_m(dest["lat"], dest["lon"], it["lat"], it["lon"]) / 1000


def _rank(it: dict) -> tuple:
    """Which of two near-duplicates to keep: with text, then from Wikivoyage, then the richer one."""
    return (1 if it.get("text") else 0, 1 if it.get("src", "wikivoyage") == "wikivoyage" else 0, score(it))


def clean_items(items: list[dict], dest: dict | None = None, countries: set[str] | frozenset[str] = frozenset()) -> list[dict]:
    """The publishing rules for a list of items (listings, output items, or an old file's items), idempotent:
    descriptions without prices or phone numbers, no social-media links, coordinates dropped when >FAR_KM from the
    destination, OpenStreetMap junk names dropped, near-duplicates merged. French text must belong to the item."""
    out: list[dict] = []
    for it in items:
        it = dict(it)
        for k in ("text", "textFr"):
            if k in it:
                v = clean_text(it[k])
                if v:
                    it[k] = v
                else:
                    it.pop(k)
        if it.get("url") and not https_only(it["url"]):
            it.pop("url")
        if dest and (km := far_km(it, dest)) is not None and km > FAR_KM:
            it.pop("lat", None)
            it.pop("lon", None)
        if it.get("lat") is None:
            it.pop("lat", None)
            it.pop("lon", None)
        # French name/text of another place (a weak match): drop them rather than show a mismatch
        if (it.get("nameFr") or it.get("textFr")) and it.get("src", "wikivoyage") == "wikivoyage" and not it.get("wikidata"):
            if it.get("nameFr") and not name_overlap(it["name"], it["nameFr"]):
                it.pop("nameFr", None)
                it.pop("textFr", None)
        if it.get("src") == "osm":
            if junk_osm_name(it["name"], countries):
                continue
        out.append(it)
    # non-Latin names next to a Latin-named place within NEAR_M are the same place
    pos = [i for i in out if i.get("lat") is not None]
    out = [i for i in out if has_latin(i["name"]) or not any(
        j is not i and has_latin(j["name"]) and haversine_m(i["lat"], i["lon"], j["lat"], j["lon"]) <= NEAR_M
        for j in pos if i.get("lat") is not None)]
    # near-duplicates: within NEAR_M and the significant words of one name all in the other, or the same kind and name
    keep: list[dict] = []
    ignore = {t[:6] for t in name_tokens(dest["city"] + " " + dest.get("country", ""))} if dest else set()
    for it in sorted(out, key=lambda i: tuple(-x for x in _rank(i))):   # stable: the best of each group first
        dup = False
        for k in keep:
            if it["kind"] == k["kind"] and norm_name(it["name"]) == norm_name(k["name"]):
                dup = True
            elif it.get("lat") is not None and k.get("lat") is not None and \
                    haversine_m(it["lat"], it["lon"], k["lat"], k["lon"]) <= NEAR_M and same_place_names(it["name"], k["name"], ignore):
                dup = True
            if dup:
                if not k.get("url") and it.get("url"):
                    k["url"] = it["url"]
                break
        if not dup:
            keep.append(it)
    order = {id(i): n for n, i in enumerate(out)}
    return sorted(keep, key=lambda i: order[id(i)])


_COUNTRIES: set[str] | None = None


def country_names() -> set[str]:
    """Normalised English country names (airports.json): an OpenStreetMap place named only 'Portugal' is junk."""
    global _COUNTRIES
    if _COUNTRIES is None:
        try:
            a = json.loads(AIRPORTS_JSON.read_text(encoding="utf-8"))
            i = a["cols"].index("country")
            _COUNTRIES = {norm_name(r[i]) for r in a["rows"] if r[i]}
        except (OSError, ValueError, KeyError):
            _COUNTRIES = set()
    return _COUNTRIES


def junk_osm_name(name: str, countries: set[str] | frozenset[str]) -> bool:
    n = norm_name(name)
    return not name.strip() or "booking" in n or (bool(n) and n in countries)


def dedupe(items: list[dict]) -> list[dict]:
    seen: set[str] = set()
    out = []
    for it in items:
        key = it["kind"] + "|" + norm_name(it["name"])
        if key in seen:
            continue
        seen.add(key)
        out.append(it)
    return out


def select(items: list[dict], max_see: int = MAX_SEE, max_do: int = MAX_DO) -> list[dict]:
    """Up to max_see See and max_do Do: entries with coordinates and a description first, article order
    kept among equals; the result is See then Do."""
    items = dedupe(items)
    out = []
    for kind, cap in (("see", max_see), ("do", max_do)):
        pool = [(i, it) for i, it in enumerate(items) if it["kind"] == kind]
        pool.sort(key=lambda p: (-score(p[1]), p[0]))
        out.extend(it for _, it in sorted(pool[:cap], key=lambda p: -score(p[1])))
    return out


def attach_french(en: list[dict], fr: list[dict]) -> None:
    """Sets nameFr/textFr on English items matched by Wikidata id, or by coordinates (<=150 m) together with a name
    that shares a word, or by the same name. A weaker match is left out: no French beats the wrong French."""
    used: set[int] = set()
    for it in en:
        match = None
        for idx, f in enumerate(fr):
            if idx in used or f["kind"] != it["kind"]:
                continue
            if it.get("wikidata") and f.get("wikidata") == it["wikidata"]:
                match = idx
                break
            if it.get("wikidata") and f.get("wikidata") and f["wikidata"] != it["wikidata"]:
                continue
            if it.get("lat") is not None and f.get("lat") is not None and \
                    haversine_m(it["lat"], it["lon"], f["lat"], f["lon"]) <= 150 and name_overlap(it["name"], f["name"]):
                match = idx
                break
            if norm_name(it["name"]) == norm_name(f["name"]):
                match = idx
                break
        if match is None:
            continue
        used.add(match)
        f = fr[match]
        if f["name"] and norm_name(f["name"]) != norm_name(it["name"]):
            it["nameFr"] = f["name"]
        if f.get("text"):
            it["textFr"] = f["text"]
        if f["name"] or f.get("text"):
            it["_frpage"] = f.get("_page")


def to_output_item(it: dict, src: str) -> dict:
    o: dict = {"kind": it["kind"], "name": it["name"]}
    for k in ("nameFr", "text", "textFr"):
        if it.get(k):
            o[k] = it[k]
    for k in ("lat", "lon"):
        if it.get(k) is not None:
            o[k] = it[k]
    for k in ("url", "wikidata"):
        if it.get(k):
            o[k] = it[k]
    o["src"] = src
    for k in ("_page", "_frpage"):   # which article the item came from (internal; the sources are derived from it)
        if it.get(k):
            o[k] = it[k]
    return o


# ── OpenStreetMap ───────────────────────────────────────────────────────────

def overpass_query(lat: float, lon: float, radius: int = OSM_RADIUS_M) -> str:
    a = f"(around:{radius},{lat:.5f},{lon:.5f})"
    return ("[out:json][timeout:60];("
            f'nwr["tourism"~"^(attraction|museum|viewpoint|gallery|zoo|theme_park)$"]["name"]{a};'
            f'nwr["historic"~"^(castle|monument)$"]["name"]{a};'
            f'nwr["leisure"="park"]["name"]["wikidata"]{a};'
            "); out center tags 500;")


def parse_osm(resp: dict, lat: float, lon: float, limit: int = MAX_OSM, countries: set[str] | frozenset[str] = frozenset()) -> list[dict]:
    """Items from an Overpass response, those tagged wikidata/wikipedia first, then the nearest. Junk names
    (a booking site, a bare country name) are skipped."""
    found = []
    for el in resp.get("elements", []):
        tags = el.get("tags") or {}
        name = re.sub(r"\s+", " ", (tags.get("name") or "").strip())
        if not name or len(name) > 90 or junk_osm_name(name, countries):
            continue
        pos = el if "lat" in el else el.get("center") or {}
        if "lat" not in pos or "lon" not in pos:
            continue
        la, lo = float(pos["lat"]), float(pos["lon"])
        tour = tags.get("tourism")
        kind = "do" if tour in ("zoo", "theme_park") else "see"
        rich = bool(tags.get("wikidata") or tags.get("wikipedia"))
        if tags.get("leisure") == "park" and not rich:
            continue
        found.append((0 if rich else 1, haversine_m(lat, lon, la, lo), name, la, lo, kind, tags))
    found.sort(key=lambda t: (t[0], t[1], t[2]))
    out: list[dict] = []
    for _, _, name, la, lo, kind, tags in found:
        if any(norm_name(o["name"]) == norm_name(name) or
               (haversine_m(o["lat"], o["lon"], la, lo) < 120 and kind == o["kind"]) for o in out):
            continue
        it = {"kind": kind, "name": name, "lat": round(la, 5), "lon": round(lo, 5),
              "wikidata": wikidata_id(tags.get("wikidata")), "url": https_only(tags.get("website")), "text": ""}
        fr = re.sub(r"\s+", " ", (tags.get("name:fr") or "").strip())
        if fr and fr != name:
            it["nameFr"] = fr
        out.append(it)
        if len(out) >= limit:
            break
    return out


# ── Network ─────────────────────────────────────────────────────────────────

class Http:
    def __init__(self, pause: float = PAUSE_S, log=print):
        self.pause, self.log, self.last = pause, log, 0.0
        self.last_failure = ""   # 'conn' (reset, timeout, DNS) or 'http' after a failed request

    def _wait(self):
        d = self.pause - (time.time() - self.last)
        if d > 0:
            time.sleep(d)
        self.last = time.time()

    def request(self, url: str, data: dict | None = None, attempts: int = 5, timeout: int = 90) -> str | None:
        body = urllib.parse.urlencode(data).encode() if data is not None else None
        for n in range(attempts):
            self._wait()
            req = urllib.request.Request(url, data=body, headers={"User-Agent": USER_AGENT})
            try:
                with urllib.request.urlopen(req, timeout=timeout) as res:
                    return res.read().decode("utf-8", "replace")
            except urllib.error.HTTPError as e:
                retry = e.headers.get("Retry-After") if e.headers else None
                if e.code in (429, 503, 502, 504):
                    wait = float(retry) if retry and retry.isdigit() else min(120, 10 * (2 ** n))
                    self.log(f"    {e.code} from {urllib.parse.urlsplit(url).netloc}" + (f"; waiting {wait:.0f}s" if n < attempts - 1 else ""))
                    if n < attempts - 1:
                        time.sleep(wait)
                    self.last_failure = "http"
                    continue
                self.log(f"    HTTP {e.code} {url[:100]}")
                self.last_failure = "http"
                return None
            except (OSError, ValueError) as e:
                self.last_failure = "conn"
                self.log(f"    {e}" + (f"; retry {n + 1}" if n < attempts - 1 else ""))
                if n < attempts - 1:
                    time.sleep(min(60, 5 * (2 ** n)))
        return None


def export_pages(http: Http, lang: str, titles: list[str]) -> dict[str, dict] | None:
    """{title: {revid, text}} for the titles that exist (None on a failed request)."""
    url = f"https://{lang}.wikivoyage.org/w/index.php?title=Special:Export"
    xml = http.request(url, {"pages": "\n".join(titles), "curonly": "1", "action": "submit"})
    if xml is None:
        return None
    try:
        return parse_export(xml)
    except ET.ParseError:
        return None


def resolve_article(http: Http, lang: str, candidates: list[str]) -> tuple[str, dict] | None | bool:
    """(title, {revid, text}) of the first candidate that is a real article, following one redirect.
    None when none exists; False when a request failed."""
    pages = export_pages(http, lang, candidates)
    if pages is None:
        return False
    for c in candidates:
        for title, pg in pages.items():
            if title.replace("_", " ").casefold() != c.replace("_", " ").casefold():
                continue
            tgt = redirect_target(pg["text"])
            if tgt:
                got = export_pages(http, lang, [tgt])
                if got is None:
                    return False
                if tgt not in got:
                    continue
                title, pg = tgt, got[tgt]
                if redirect_target(pg["text"]):
                    continue
            if is_disambiguation(pg["text"]):
                continue
            return title, pg
    return None


def wikidata_for_title(http: Http, title: str) -> tuple[str | None, str | None]:
    """(French Wikivoyage title, French label) via the article's Wikidata item."""
    info = http.request("https://en.wikivoyage.org/w/index.php?" + urllib.parse.urlencode({"title": title, "action": "info"}))
    m = re.search(r"Special:EntityPage/(Q\d+)", info or "")
    if not m:
        return None, None
    raw = http.request(f"https://www.wikidata.org/wiki/Special:EntityData/{m.group(1)}.json?flavor=simple")
    try:
        ent = json.loads(raw)["entities"][m.group(1)]
    except (TypeError, ValueError, KeyError):
        return None, None
    sl = (ent.get("sitelinks") or {}).get("frwikivoyage") or {}
    label = ((ent.get("labels") or {}).get("fr") or {}).get("value")
    return sl.get("title"), label


def median(xs: list[float]) -> float:
    xs = sorted(xs)
    n = len(xs)
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


def article_center(wikitext: str, listings: list[dict]) -> tuple[float, float] | None:
    """Where an article is: its {{geo|lat|lon}} when it has one, else the median of its listings' coordinates
    (needs three of them); None when it cannot be told."""
    m = re.search(r"\{\{\s*geo\s*\|\s*(-?\d+(?:\.\d+)?)\s*\|\s*(-?\d+(?:\.\d+)?)", wikitext or "", re.I)
    if m:
        return float(m.group(1)), float(m.group(2))
    pts = [(it["lat"], it["lon"]) for it in listings if it.get("lat") is not None and it.get("lon") is not None]
    if len(pts) < 3:
        return None
    return median([p[0] for p in pts]), median([p[1] for p in pts])


def is_this_city(center: tuple[float, float] | None, dest: dict, code: str = "") -> bool:
    """False when the article is about another place of the same name (Hamilton, Ontario for Bermuda's Hamilton):
    its centre is further than CITY_KM (150 for the islands and regions of TITLE_OVERRIDES) from the destination."""
    if center is None:
        return True
    limit = 150 if code in TITLE_OVERRIDES else CITY_KM
    return haversine_m(dest["lat"], dest["lon"], center[0], center[1]) / 1000 <= limit


def gather_wikivoyage(http: Http, lang: str, candidates: list[str], log=print) -> dict | None | bool:
    """{title, revid, listings[], pages[{title,revid}]} for the article and a few district sub-articles."""
    got = resolve_article(http, lang, candidates)
    if got is False or got is None:
        return got
    title, pg = got
    listings = [dict(it, _page=title) for it in parse_listings(pg["text"])]
    pages = [{"title": title, "revid": pg["revid"]}]
    if sum(1 for it in listings if it["text"]) < MAX_SEE + MAX_DO:
        subs = subpage_titles(pg["text"], title)
        if subs:
            more = export_pages(http, lang, subs)
            if more is None:
                return False
            for s in subs:
                sp = more.get(s)
                if not sp or redirect_target(sp["text"]):
                    continue
                found = parse_listings(sp["text"])
                if found:
                    listings += [dict(it, _page=s) for it in found]
                    pages.append({"title": s, "revid": sp["revid"]})
    return {"title": title, "revid": pg["revid"], "listings": listings, "pages": pages,
            "center": article_center(pg["text"], listings)}


_DEAD_ENDPOINTS: dict[str, int] = {}


def query_overpass(http: Http, lat: float, lon: float) -> dict | None:
    """One query: the first public instance that answers with usable JSON. An instance whose connection
    was refused or reset twice in this run is skipped (several public mirrors refuse some networks)."""
    for url in OVERPASS:
        if _DEAD_ENDPOINTS.get(url, 0) >= 2:
            continue
        raw = http.request(url, {"data": overpass_query(lat, lon)}, attempts=3 if url == OVERPASS[0] else 2, timeout=100)
        if raw is None:
            if http.last_failure == "conn":   # refused or reset: this instance does not talk to us
                _DEAD_ENDPOINTS[url] = _DEAD_ENDPOINTS.get(url, 0) + 1
            continue
        try:
            resp = json.loads(raw)
        except ValueError:   # an HTML error page (a broken mirror)
            _DEAD_ENDPOINTS[url] = _DEAD_ENDPOINTS.get(url, 0) + 1
            continue
        if re.search(r"error|timed out|out of memory", str(resp.get("remark", "")), re.I):
            continue
        return resp
    return None


# ── Assemble ────────────────────────────────────────────────────────────────

def wiki_url(lang: str, title: str) -> str:
    return f"https://{lang}.wikivoyage.org/wiki/" + urllib.parse.quote(title.replace(" ", "_"), safe="/(),:'_")


def source_entry(lang: str, title: str, revid: int | None) -> dict:
    s = {"name": "Wikivoyage", "lang": lang, "title": title, "url": wiki_url(lang, title)}
    if revid:
        s["revid"] = revid
    s["licence"] = CC_BY_SA
    return s


def build_document(code: str, en: dict | None, fr: dict | None, osm: list[dict], today: date,
                   dest: dict | None = None) -> dict | None:
    """The per-destination file, or None when there is nothing to show. A Wikivoyage article is listed as a source
    only when at least one published item came from it."""
    countries = country_names()
    items: list[dict] = []
    if en:
        listings = clean_items(en["listings"], dest, countries)
        picked = select(listings)
        if fr:
            attach_french(picked, clean_items(fr["listings"], dest, countries))
        items = [to_output_item(it, "wikivoyage") for it in picked]
    if len(items) < MIN_WV and osm:
        have = [(norm_name(i["name"]), i.get("lat"), i.get("lon")) for i in items]
        for o in clean_items([dict(x, src="osm") for x in osm], dest, countries):
            if sum(1 for i in items if i["src"] == "osm") >= MAX_OSM:
                break
            if any(n == norm_name(o["name"]) or (la is not None and haversine_m(la, lo, o["lat"], o["lon"]) < 150)
                   for n, la, lo in have):
                continue
            items.append(to_output_item(o, "osm"))
    items = clean_items(items, dest, countries)   # across both sources: near-duplicates, non-Latin twins
    if not items:
        return None
    doc = shrink({"v": 1, "code": code, "asOf": today.isoformat(), "items": items, "sources": []})
    doc["sources"] = derive_sources(doc["items"], en, fr)
    doc["items"] = public(doc)["items"]
    return doc


def derive_sources(items: list[dict], en: dict | None, fr: dict | None) -> list[dict]:
    """Credits for exactly the articles the items came from, then OpenStreetMap when an item did."""
    sources: list[dict] = []
    for lang, g, key in (("en", en, "_page"), ("fr", fr, "_frpage")):
        if not g:
            continue
        used = {i.get(key) for i in items if i["src"] == "wikivoyage" and i.get(key)}
        for pg in g["pages"]:
            if pg["title"] in used:
                sources.append(source_entry(lang, pg["title"], pg["revid"]))
    if any(i["src"] == "osm" for i in items):
        sources.append({"name": "OpenStreetMap", "licence": "ODbL", "url": "https://www.openstreetmap.org/copyright"})
    return sources


def prune_sources(doc: dict) -> dict:
    """For a file built before sources followed the items: no Wikivoyage credit without a Wikivoyage item, no French
    article without a French name or text on one, no OpenStreetMap credit without an OpenStreetMap item."""
    wv = [i for i in doc["items"] if i["src"] == "wikivoyage"]
    has_fr = any(i.get("textFr") or i.get("nameFr") for i in wv)
    keep = []
    for s_ in doc["sources"]:
        if s_["name"] == "Wikivoyage" and (not wv or (s_.get("lang") == "fr" and not has_fr)):
            continue
        if s_["name"] == "OpenStreetMap" and not any(i["src"] == "osm" for i in doc["items"]):
            continue
        keep.append(s_)
    return dict(doc, sources=keep)


def public(doc: dict) -> dict:
    """The document without the internal bookkeeping keys (leading underscore) of its items."""
    return dict(doc, items=[{k: v for k, v in i.items() if not k.startswith("_")} for i in doc["items"]])


def encode(doc: dict) -> str:
    return json.dumps(public(doc), ensure_ascii=False, separators=(",", ":")) + "\n"


def shrink(doc: dict) -> dict:
    """Drops the last items until the file fits MAX_BYTES."""
    while len(encode(doc).encode("utf-8")) > MAX_BYTES and len(doc["items"]) > 1:
        doc["items"].pop()
    return doc


def same_content(a: dict, b: dict) -> bool:
    return {k: v for k, v in a.items() if k != "asOf"} == {k: v for k, v in b.items() if k != "asOf"}


def build_one(http: Http, dest: dict, today: date, use_osm: bool = True, log=print) -> dict | None | bool:
    """Document for a destination; None when there is nothing; False when a fetch failed (keep the old file)."""
    code, city = dest["code"], dest["city"]
    cands = TITLE_OVERRIDES.get(code) or [city, f"{city} ({dest['country']})"]
    en = gather_wikivoyage(http, "en", cands, log)
    if en is False:
        return False
    if en and not is_this_city(en.get("center"), dest, code):
        log(f"  {code} {city}: Wikivoyage article '{en['title']}' is another place; using OpenStreetMap")
        en = None
    fr = None
    if en:
        fr_title, fr_label = wikidata_for_title(http, en["title"])
        fr_c = [c for c in dict.fromkeys([fr_title, fr_label, en["title"]]) if c]
        fr = gather_wikivoyage(http, "fr", fr_c, log)
        if fr is False or (fr and not is_this_city(fr.get("center"), dest, code)):
            fr = None   # French is a bonus: English text is shown instead
    osm: list[dict] = []
    n_wv = len(select(clean_items(en["listings"], dest, country_names()))) if en else 0
    if use_osm and n_wv < MIN_WV:
        resp = query_overpass(http, dest["lat"], dest["lon"])
        if resp is None and not en:
            return False
        osm = parse_osm(resp, dest["lat"], dest["lon"], countries=country_names()) if resp else []
        if resp is None and (not en or not select(en["listings"])):
            return False   # nothing from either source because Overpass did not answer: not "no things"
    return build_document(code, en, fr, osm, today, dest)


def page_of_item(it: dict, lang: str, by_page: dict[str, list[dict]]) -> str | None:
    """The first article of `by_page` ({title: listings}) that lists the item: by name, and for French by the French
    name or the French text. None when no article does."""
    if lang == "en":
        want = {norm_name(it["name"])}
    else:
        want = {norm_name(x) for x in (it.get("nameFr"), it["name"]) if x}
    text = norm_name(it.get("textFr") or "") if lang == "fr" else ""
    for title, listings in by_page.items():
        for l in listings:
            if norm_name(l["name"]) in want or (text and text == norm_name(clean_text(l.get("text") or ""))):
                return title
    return None


def reattribute(doc: dict, http: Http, log=print) -> dict | None:
    """For a file built before items knew their article: reads its Wikivoyage articles again (one request per
    language) and keeps as sources only those that list at least one item. None when it cannot be told."""
    wv = [s for s in doc["sources"] if s["name"] == "Wikivoyage"]
    keep: list[dict] = [s for s in doc["sources"] if s["name"] != "Wikivoyage"]
    for lang in ("en", "fr"):
        srcs = [s for s in wv if s.get("lang") == lang]
        if not srcs:
            continue
        pages = export_pages(http, lang, [s["title"] for s in srcs])
        if pages is None:
            return None
        by_page = {t: parse_listings(pg["text"]) for t, pg in ((s["title"], pages.get(s["title"])) for s in srcs) if pg}
        if len(by_page) != len(srcs):
            return None
        items = [i for i in doc["items"] if i["src"] == "wikivoyage" and (lang == "en" or i.get("nameFr") or i.get("textFr"))]
        used = {page_of_item(i, lang, by_page) for i in items}
        if sum(1 for i in items if page_of_item(i, lang, by_page) is None) > len(items) / 2:
            return None          # the article changed too much to tell
        for s in srcs:
            if s["title"] in used:
                keep.append(s)
            else:
                log(f"    {doc['code']}: no item from {lang} article {s['title']}: credit dropped")
    keep.sort(key=lambda s: (s["name"] != "Wikivoyage", s.get("lang") == "fr"))
    return dict(doc, sources=keep)


def clean_existing(out_dir: pathlib.Path, dests: dict[str, dict], only: str = "", http: Http | None = None, log=print) -> int:
    """Rewrites the files of out_dir with the same rules a fresh build applies (no network, asOf kept)."""
    changed = 0
    for path in sorted(out_dir.glob("*.json")):
        code = path.stem
        if only and code not in only.split(","):
            continue
        doc = json.loads(path.read_text(encoding="utf-8"))
        before = encode(doc)
        dest = dests.get(code)
        doc["items"] = clean_items(doc["items"], dest, country_names())
        doc = prune_sources(doc)
        if http and any(x["name"] == "Wikivoyage" for x in doc["sources"]):
            doc = reattribute(doc, http, log) or log(f"  {code}: could not tell which articles gave items; sources kept") or doc
        center = article_center("", [i for i in doc["items"] if i["src"] == "wikivoyage"])
        if dest and doc["items"] and any(i["src"] == "wikivoyage" for i in doc["items"]) and not is_this_city(center, dest, code):
            log(f"  {code}: Wikivoyage items centre {center} is far from {dest['city']}: rebuild it with the network")
        if not doc["items"]:
            log(f"  {code}: nothing left, file kept as it was")
            continue
        if encode(doc) != before:
            path.write_text(encode(doc), encoding="utf-8")
            changed += 1
    log(f"cleaned {changed} files")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--out-dir", type=pathlib.Path, default=OUT_DIR_DEFAULT)
    ap.add_argument("--only", default="", help="comma-separated IATA codes")
    ap.add_argument("--limit", type=int, default=0, help="stop after N destinations")
    ap.add_argument("--today", default="")
    ap.add_argument("--no-osm", action="store_true")
    ap.add_argument("--skip-existing", action="store_true", help="leave destinations that already have a file (resume a run)")
    ap.add_argument("--shard", default="", help="I/N: only every N-th destination, starting at I (0-based), to run several in parallel")
    ap.add_argument("--pause", type=float, default=PAUSE_S)
    ap.add_argument("--reattribute", action="store_true",
                    help="with --clean-existing: also read each file's Wikivoyage articles once to credit only those that list an item")
    ap.add_argument("--clean-existing", action="store_true",
                    help="no network: apply today's publishing rules to the files already in --out-dir")
    args = ap.parse_args(argv)
    if args.clean_existing:
        return clean_existing(args.out_dir, {d["code"]: d for d in all_destinations()}, args.only, Http(args.pause) if args.reattribute else None)
    today = date.fromisoformat(args.today) if args.today else datetime.now(timezone.utc).date()

    dests = all_destinations()
    if args.only:
        wanted = [c for c in args.only.split(",") if c]
        unknown = [c for c in wanted if c not in {d["code"] for d in dests}]
        if unknown:
            raise SystemExit(f"unknown destination(s): {', '.join(unknown)}")
        dests = [d for d in dests if d["code"] in wanted]
    if args.shard:
        i, n = (int(x) for x in args.shard.split("/"))
        dests = [d for k, d in enumerate(dests) if k % n == i]
    if args.skip_existing:
        dests = [d for d in dests if not (args.out_dir / f"{d['code']}.json").exists()]
    if args.limit:
        dests = dests[:args.limit]

    http = Http(args.pause)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    wrote = kept = empty = failed = 0
    queue = [(d, 0) for d in dests]
    while queue:
        d, attempt = queue.pop(0)
        path = args.out_dir / f"{d['code']}.json"
        try:
            doc = build_one(http, d, today, not args.no_osm)
        except Exception as e:  # noqa: BLE001 - one destination must not stop the run
            print(f"  {d['code']} {d['city']}: error {e!r}")
            doc = False
        if doc is False:
            if attempt == 0:
                queue.append((d, 1))   # once more at the end, when the servers have calmed down
                print(f"  {d['code']} {d['city']}: fetch failed, will retry at the end")
                continue
            failed += 1
            print(f"  {d['code']} {d['city']}: fetch failed, keeping the previous file")
            continue
        if doc is None:
            empty += 1
            print(f"  {d['code']} {d['city']}: nothing found")
            continue
        old = None
        if path.exists():
            try:
                old = json.loads(path.read_text(encoding="utf-8"))
            except ValueError:
                old = None
        n_wv = sum(1 for i in doc["items"] if i["src"] == "wikivoyage")
        n_osm = len(doc["items"]) - n_wv
        if old and same_content(old, doc):
            kept += 1
            print(f"  {d['code']} {d['city']}: unchanged ({n_wv} wv, {n_osm} osm)")
            continue
        path.write_text(encode(doc), encoding="utf-8")
        wrote += 1
        print(f"  {d['code']} {d['city']}: {n_wv} wv + {n_osm} osm ({path.stat().st_size} B)", flush=True)
    print(f"done: {wrote} written, {kept} unchanged, {empty} empty, {failed} failed")
    return 1 if failed and failed == len(dests) else 0


if __name__ == "__main__":
    sys.exit(main())
