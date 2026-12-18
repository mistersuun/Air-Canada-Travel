#!/usr/bin/env python3
"""
Builds public/data/events/<CODE>.json: festivals and events near every destination, from open data.

Recurring festivals: Wikidata (CC0) through the public SPARQL endpoint, found by coordinates (festival
items within ~30 km of the destination city), ranked by how many Wikipedia/Wikimedia pages describe them
(sitelinks), at most 15 per destination, English label required, French label only when Wikidata has a real
one (never machine-translated). The month is a fact or null, never a guess: it comes from the item's
"day in year for periodic occurrence" (P837), or from its dated editions (P580) when the latest editions
agree on one start month. Otherwise it is null and the app says "Month not listed".

Editions, world's fairs and horticultural expos, shrines and other religious buildings are excluded by their
Wikidata class, items that are editions of a series (P179) too, and names with an ordinal, a year or "Expo" are
dropped (a one-off or a single edition is not an annual festival). Items with evidence of recurrence (a frequency,
a day in the year, dated editions) are kept first when more than 15 qualify.

ALWAYS_KEEP is a short, explicit allow-list of Wikidata ids of well-known festivals that are still held every
year but whose Wikidata item looks like a one-off to the structural filters (a "point in time" or an end date
on the item). They skip those filters only: they still need a coordinate within 30 km of the destination, still
count against the 15-per-destination cap, and are dropped when Wikidata says the festival was dissolved or ended
(P576 / P582 on or before today). Each entry cites its evidence; add one only after checking it is recurring.

Dated events: Paris only (CDG, ORY), from "Que faire à Paris" open data (ODbL), the next ~6 months, at most
25. Facts only: name, start, end, venue, link to paris.fr. Price fields are dropped; contests ("win tickets"),
workshops, classes, talks and children's activities are left out; the same title on the same day or at the
same venue is listed once. The extract is redistributed under the ODbL (Contains data from Ville de Paris).

Destinations: the same list as scripts/build-things.py (Air Canada destinations plus partner airports).

Usage:
  python3 scripts/build-events.py [--only YUL,CDG] [--limit N] [--out-dir DIR] [--today YYYY-MM-DD]
                                  [--pause SECONDS]

A destination whose fetch fails keeps its previous file. If fewer than 60 % of the destinations were
fetched, nothing is written. A file whose content did not change apart from generatedAt is left alone.
Stdlib only; pure functions are unit-tested in scripts/tests/test_build_events.py (no network).
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import pathlib
import re
import sys
import unicodedata
import urllib.parse
from datetime import date, datetime, timedelta, timezone
from typing import Callable

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT_DIR_DEFAULT = ROOT / "public" / "data" / "events"
SPARQL = "https://query.wikidata.org/sparql"
PARIS_API = "https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/que-faire-a-paris-/records"
RADIUS_KM = 30
MAX_RECURRING = 15
MAX_DATED = 25
MIN_SITELINKS = 2
MIN_COVERAGE = 0.6
HORIZON_DAYS = 183
MAX_SPAN_DAYS = 90        # longer than this is a permanent exhibition, not an event to plan a trip around
PARIS_CODES = {"CDG", "ORY"}
PER_WINDOW = 4            # dated events kept per ~month window, so the list spreads over the six months
WINDOWS = 6
CENTRES_JSON = ROOT / "netlify" / "functions" / "lib" / "places.json"   # city-centre coordinates (airports can be far from their city)
PAUSE_S = 2.0
# Wikidata classes that are not an annual festival: editions, world's fairs, horticultural expos, religious buildings.
EXCLUDED_CLASSES = ["Q27968055", "Q27787439", "Q172754", "Q66486615", "Q697295", "Q1370598", "Q24398318"]
# A name that says it is one edition or a fair: "59th", "3rd", "Ière", "XXe", a year, "Expo", a shrine.
NOT_ANNUAL_NAME = re.compile(
    r"\b\d{1,3}\s?(st|nd|rd|th|e|ème|eme|è|re|ère|ere|°|º|ª)\b|\b[IVXLC]+(ère|ere|ème|eme)\b|"
    r"\b(1[5-9]|20)\d{2}\b|\bexpo\b|\bshrine\b|\bjinja\b|\bjingu\b|\btaisha\b", re.I)
# Promotional contests ("win tickets"), not events.
PROMO_TITLE = re.compile(r"^(remportez|gagnez|tentez|jeu[- ]concours|concours|invitations?)\b|\bà gagner\b|\bgagnez\b|\bremportez\b", re.I)
# Que faire à Paris tags that mark workshops, classes, talks and children's activities.
PARIS_DROP_TAGS = {"atelier", "ateliers", "stage", "stages", "cours", "conférence", "conference", "conférences", "ecrans", "écrans",
                   "balade urbaine", "visite guidée", "formation"}
PARIS_KEEP_TAGS = {"concert", "spectacle musical", "festival", "théâtre", "danse", "sport", "expo", "humour", "salon", "opéra", "cirque"}
# Well-known festivals still held every year, whose Wikidata items carry a "point in time" (P585) or similar that
# the structural filters read as "one-off". Each was checked on Wikidata and Wikipedia (and the festival's own site
# where noted); Wikidata months/editions are not used for the claim, only the evidence below.
# Checked and deliberately NOT here: Apple Music Festival Q3789908 (ended 2016), Love Parade Q153998 (dissolved,
# last held 2010), Fete de la Concorde Q5511683 (a single 21 May 1848 event), TomorrowWorld Q17090248 (ended 2015).
ALWAYS_KEEP: dict[str, str] = {
    # Miami: annual electronic music festival every March at Bayfront Park since 1999; the 2026 edition was held
    # 27-29 March (https://en.wikipedia.org/wiki/Ultra_Music_Festival).
    "Q957459": "Ultra Music Festival, Miami",
    # Werchter near Brussels: annual since 1975, early July; the 2026 edition is scheduled 2-5 July
    # (https://en.wikipedia.org/wiki/Rock_Werchter).
    "Q1547650": "Rock Werchter, Werchter",
    # Sabadell near Barcelona: "se celebra anualment a Sabadell des del 2009" (https://ca.wikipedia.org/wiki/Embassa't);
    # the festival's own site (https://embassat.com) lists the 19th edition for 13-16 May 2027.
    "Q18696152": "Embassa't, Sabadell",
}
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]

SOURCES = {
    "wikidata": {"id": "wikidata", "name": "Wikidata", "license": "CC0", "url": "https://www.wikidata.org/",
                 "licenseUrl": "https://creativecommons.org/publicdomain/zero/1.0/"},
    "paris": {"id": "paris", "name": "Que faire à Paris", "license": "ODbL", "url": "https://opendata.paris.fr/explore/dataset/que-faire-a-paris-/",
              "licenseUrl": "https://opendatacommons.org/licenses/odbl/1-0/",
              "attribution": "Contains data from Ville de Paris, Que faire à Paris, under the Open Database License (ODbL). This extract is shared under the same licence."},
}


def _load_things():
    """scripts/build-things.py (hyphenated name): its destination list and polite HTTP client."""
    name = "build_things"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, pathlib.Path(__file__).with_name("build-things.py"))
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


# ── Wikidata ────────────────────────────────────────────────────────────────

def festival_query(lat: float, lon: float, radius_km: int = RADIUS_KM) -> str:
    excluded = " ".join(f"wd:{c}" for c in EXCLUDED_CLASSES)
    return f"""SELECT ?f ?sl (SAMPLE(?c) AS ?coord) (SAMPLE(?enL) AS ?en) (SAMPLE(?frL) AS ?fr)
  (SAMPLE(?site) AS ?site) (SAMPLE(?mL) AS ?monthLabel) (SAMPLE(?catL) AS ?cat)
  (SAMPLE(?enw) AS ?enwiki) (SAMPLE(?frw) AS ?frwiki) (SAMPLE(?ev) AS ?evidence) WHERE {{
  SERVICE wikibase:around {{ ?f wdt:P625 ?c . bd:serviceParam wikibase:center "Point({lon} {lat})"^^geo:wktLiteral ; wikibase:radius "{radius_km}" . }}
  ?f wdt:P31/wdt:P279* wd:Q132241 ; wikibase:sitelinks ?sl ; rdfs:label ?enL . FILTER(LANG(?enL) = "en")
  FILTER(?sl >= {MIN_SITELINKS})
  FILTER NOT EXISTS {{ ?f wdt:P576 [] }}
  FILTER NOT EXISTS {{ ?f wdt:P179 [] }}
  FILTER NOT EXISTS {{ ?f wdt:P31/wdt:P279* ?bad . VALUES ?bad {{ {excluded} }} }}
  BIND(EXISTS {{ ?f wdt:P2257 [] }} || EXISTS {{ ?f wdt:P837 [] }} || EXISTS {{ ?ed wdt:P179 ?f }} AS ?ev)
  FILTER NOT EXISTS {{ ?f wdt:P585 [] }}   # "point in time": it happened once
  FILTER(?ev || NOT EXISTS {{ ?f wdt:P582 [] }})   # a one-off has an end date and no sign of recurrence
  OPTIONAL {{ ?f rdfs:label ?frL . FILTER(LANG(?frL) = "fr") }}
  OPTIONAL {{ ?f wdt:P856 ?site }}
  OPTIONAL {{ ?f wdt:P837 ?m . ?m rdfs:label ?mL . FILTER(LANG(?mL) = "en") }}
  OPTIONAL {{ ?f wdt:P31 ?k . ?k wdt:P279* wd:Q132241 . ?k rdfs:label ?catL . FILTER(LANG(?catL) = "en") }}
  OPTIONAL {{ ?enw schema:about ?f ; schema:isPartOf <https://en.wikipedia.org/> }}
  OPTIONAL {{ ?frw schema:about ?f ; schema:isPartOf <https://fr.wikipedia.org/> }}
}} GROUP BY ?f ?sl ORDER BY DESC(?sl) LIMIT 60"""


def always_keep_query(ids: list[str]) -> str:
    """The allow-listed items by id (no structural filters), with the latest dissolved/end date if Wikidata has one."""
    values = " ".join(f"wd:{i}" for i in ids)
    return f"""SELECT ?f ?sl (SAMPLE(?c) AS ?coord) (SAMPLE(?enL) AS ?en) (SAMPLE(?frL) AS ?fr)
  (SAMPLE(?site) AS ?site) (SAMPLE(?mL) AS ?monthLabel) (SAMPLE(?catL) AS ?cat)
  (SAMPLE(?enw) AS ?enwiki) (SAMPLE(?frw) AS ?frwiki) (MAX(?end) AS ?ended) WHERE {{
  VALUES ?f {{ {values} }}
  ?f wdt:P625 ?c ; wikibase:sitelinks ?sl ; rdfs:label ?enL . FILTER(LANG(?enL) = "en")
  OPTIONAL {{ {{ ?f wdt:P576 ?end }} UNION {{ ?f wdt:P582 ?end }} }}
  OPTIONAL {{ ?f rdfs:label ?frL . FILTER(LANG(?frL) = "fr") }}
  OPTIONAL {{ ?f wdt:P856 ?site }}
  OPTIONAL {{ ?f wdt:P837 ?m . ?m rdfs:label ?mL . FILTER(LANG(?mL) = "en") }}
  OPTIONAL {{ ?f wdt:P31 ?k . ?k wdt:P279* wd:Q132241 . ?k rdfs:label ?catL . FILTER(LANG(?catL) = "en") }}
  OPTIONAL {{ ?enw schema:about ?f ; schema:isPartOf <https://en.wikipedia.org/> }}
  OPTIONAL {{ ?frw schema:about ?f ; schema:isPartOf <https://fr.wikipedia.org/> }}
}} GROUP BY ?f ?sl"""


def editions_query(ids: list[str]) -> str:
    values = " ".join(f"wd:{i}" for i in ids)
    return f"""SELECT ?f ?s WHERE {{
  VALUES ?f {{ {values} }}
  {{ ?ed wdt:P179 ?f }} UNION {{ ?ed wdt:P31 ?f }}
  ?ed wdt:P580 ?s .
}}"""


def sparql_url(query: str) -> str:
    return f"{SPARQL}?{urllib.parse.urlencode({'query': query, 'format': 'json'})}"


def qid(uri: str) -> str | None:
    m = re.search(r"/(Q\d+)$", uri or "")
    return m.group(1) if m else None


def val(b: dict, k: str) -> str | None:
    v = (b.get(k) or {}).get("value")
    return v.strip() if isinstance(v, str) and v.strip() else None


def parse_point(wkt: str | None) -> tuple[float, float] | None:
    m = re.match(r"Point\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)", wkt or "")
    if not m:
        return None
    lon, lat = float(m.group(1)), float(m.group(2))
    return (round(lat, 4), round(lon, 4)) if -90 <= lat <= 90 and -180 <= lon <= 180 else None


def month_from_label(label: str | None) -> int | None:
    """'July 14' (a Wikidata day-of-year item) or 'July' -> 7; anything else -> None."""
    m = re.match(r"^([A-Za-z]+)(?:\s+\d{1,2})?$", (label or "").strip())
    if not m:
        return None
    w = m.group(1).lower()
    return MONTHS.index(w) + 1 if w in MONTHS else None


def month_from_editions(starts: list[str], today: date, recent_years: int = 8, need: int = 2, latest: int = 3) -> int | None:
    """The start month shared by the latest editions, or None when fewer than `need` dated editions exist
    in the last `recent_years` or the latest `latest` disagree (never a guess)."""
    days = []
    for s in starts:
        try:
            d = date.fromisoformat(s[:10])
        except ValueError:
            continue
        if today.year - recent_years <= d.year <= today.year + 1 and (d.month, d.day) != (1, 1):
            days.append(d)   # a bare 1 January is Wikidata's "the year only" precision, not a start month
    days = sorted(set(days), reverse=True)[:latest]
    if len(days) < need:
        return None
    months = {d.month for d in days}
    return months.pop() if len(months) == 1 else None


def clean_category(label: str | None) -> str | None:
    c = (label or "").strip().lower()
    return c if c and len(c) <= 60 else None


def https(u: str | None) -> str | None:
    return u if u and re.match(r"^https://[^\s<>\"]+$", u) and len(u) <= 300 else None


def parse_festivals(bindings: list[dict]) -> list[dict]:
    """Rows of the festival query -> items (month not yet derived from editions), most-linked first."""
    out, seen = [], set()
    for b in bindings:
        i = qid(val(b, "f") or "")
        en = val(b, "en")
        pt = parse_point(val(b, "coord"))
        if not i or i in seen or not en or not pt or en == i or NOT_ANNUAL_NAME.search(en):
            continue
        seen.add(i)
        fr = val(b, "fr")
        if fr and NOT_ANNUAL_NAME.search(fr):
            fr = None
        try:
            sl = int(val(b, "sl") or 0)
        except ValueError:
            sl = 0
        out.append({
            "id": i,
            "name": {"en": en, "fr": fr if fr and fr != i else None},
            "month": month_from_label(val(b, "monthLabel")),
            "category": clean_category(val(b, "cat")),
            "lat": pt[0], "lng": pt[1],
            "url": https(val(b, "site")),
            "wikipedia": https(val(b, "enwiki")),
            "wikipediaFr": https(val(b, "frwiki")),
            "source": "wikidata",
            "_sl": sl,
            "_ev": (val(b, "evidence") or "").lower() in ("true", "1"),
        })
    out.sort(key=lambda x: (-x["_sl"], x["id"]))
    return out


def parse_always_keep(bindings: list[dict], today: date, keep: dict[str, str] | None = None) -> list[dict]:
    """Rows of always_keep_query -> items marked `_keep`, except ids not on the allow-list and festivals Wikidata
    says were dissolved or ended on or before today (those are not held any more)."""
    allowed = ALWAYS_KEEP if keep is None else keep
    live = []
    for b in bindings:
        i = qid(val(b, "f") or "")
        if i not in allowed:
            continue
        ended = day(val(b, "ended"))
        if ended is not None and ended <= today:
            continue
        live.append(b)
    items = parse_festivals(live)
    for it in items:
        it["_keep"] = True
        it["_ev"] = True
    return items


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(a))


def merge_always_keep(items: list[dict], keep: list[dict] | None, lat: float, lon: float, radius_km: int = RADIUS_KM) -> list[dict]:
    """Adds the allow-listed festivals within the radius that the query did not return (never twice), and flags
    the ones it did return, so they rank first under the cap."""
    wanted = {k["id"] for k in keep or [] if haversine_km(lat, lon, k["lat"], k["lng"]) <= radius_km}
    for x in items:   # the query may return it too (without the keep flag): flag it so the cap cannot drop it
        if x["id"] in wanted:
            x["_keep"] = x["_ev"] = True
    have = {x["id"] for x in items}
    extra = [k for k in keep or [] if k["id"] in wanted and k["id"] not in have]
    return items + extra


def pick_recurring(items: list[dict], n: int = MAX_RECURRING) -> list[dict]:
    """At most n items: allow-listed first, then those with evidence of recurrence, then the most linked; shown most-linked first."""
    top = sorted(items, key=lambda x: (not x.get("_keep"), not x.get("_ev"), -x["_sl"], x["id"]))[:n]
    return sorted(top, key=lambda x: (-x["_sl"], x["id"]))


def apply_editions(items: list[dict], bindings: list[dict], today: date) -> None:
    by: dict[str, list[str]] = {}
    for b in bindings:
        i, s = qid(val(b, "f") or ""), val(b, "s")
        if i and s:
            by.setdefault(i, []).append(s)
    for it in items:
        if it["month"] is None:
            it["month"] = month_from_editions(by.get(it["id"], []), today)


def finish_recurring(items: list[dict]) -> list[dict]:
    out = []
    for it in items[:MAX_RECURRING]:
        d = {k: v for k, v in it.items() if not k.startswith("_")}
        out.append(d)
    return out


def fetch_always_keep(get: Callable[[str], str | None], today: date, keep: dict[str, str] | None = None) -> list[dict] | None:
    """The allow-listed festivals, once for all destinations; None when the endpoint failed."""
    allowed = ALWAYS_KEEP if keep is None else keep
    if not allowed:
        return []
    raw = get(sparql_url(always_keep_query(sorted(allowed))))
    if raw is None:
        return None
    try:
        return parse_always_keep(json.loads(raw)["results"]["bindings"], today, allowed)
    except (ValueError, KeyError, TypeError):
        return None


def fetch_recurring(get: Callable[[str], str | None], lat: float, lon: float, today: date,
                    keep: list[dict] | None = None) -> list[dict] | None:
    """None when the endpoint failed (so the previous file is kept); [] when there are no festivals."""
    raw = get(sparql_url(festival_query(lat, lon)))
    if raw is None:
        return None
    try:
        items = pick_recurring(merge_always_keep(parse_festivals(json.loads(raw)["results"]["bindings"]), keep, lat, lon))
    except (ValueError, KeyError, TypeError):
        return None
    need = [it["id"] for it in items if it["month"] is None]
    if need:
        raw2 = get(sparql_url(editions_query(need)))
        if raw2 is not None:
            try:
                apply_editions(items, json.loads(raw2)["results"]["bindings"], today)
            except (ValueError, KeyError, TypeError):
                pass   # months stay null: still true, just less complete
    return finish_recurring(items)


# ── Que faire à Paris ───────────────────────────────────────────────────────

def paris_url(start: date, end: date, limit: int = 40) -> str:
    """Events that start between two dates, the most prominent (the portal's own rank) first."""
    where = f"date_start >= date'{start.isoformat()}' AND date_start <= date'{end.isoformat()}'"
    return f"{PARIS_API}?{urllib.parse.urlencode({'where': where, 'limit': limit, 'order_by': 'rank desc', 'select': 'id,title,date_start,date_end,address_name,url,lat_lon,qfap_tags'})}"


def paris_windows(today: date) -> list[tuple[date, date]]:
    step = HORIZON_DAYS // WINDOWS
    return [(today + timedelta(days=i * step + (1 if i else 0)), today + timedelta(days=(i + 1) * step)) for i in range(WINDOWS)]


def day(s: str | None) -> date | None:
    try:
        return date.fromisoformat((s or "")[:10])
    except ValueError:
        return None


def norm_title(t: str) -> str:
    """Lower case, no accents, quotes or punctuation: the same title written two ways compares equal."""
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", t).strip()


def is_promo(title: str) -> bool:
    return bool(PROMO_TITLE.search(title.strip().lstrip("«»\"“” ").strip()))


def low_value(tags: list[str]) -> bool:
    """Workshops, classes, talks and children's activities: not worth planning a trip around."""
    lower = [t.strip().lower() for t in tags if t.strip()]
    if any(t in PARIS_DROP_TAGS for t in lower):
        return True
    return "enfants" in lower and not any(t in PARIS_KEEP_TAGS for t in lower)


def parse_paris(results: list[dict], today: date, limit: int = MAX_DATED) -> list[dict]:
    """Records -> dated events: starting from today on, within the horizon, no permanent exhibitions, no price
    fields, no contests, workshops or children's activities, each title once per day (and once per venue)."""
    horizon = today + timedelta(days=HORIZON_DAYS)
    out, seen, seen_day, seen_venue = [], set(), set(), set()
    for r in results:
        title = (r.get("title") or "").strip()
        s, e = day(r.get("date_start")), day(r.get("date_end"))
        url = https(r.get("url"))
        if not title or not s or not e or not url or url in seen:
            continue
        if s < today or s > horizon or e < s or (e - s).days > MAX_SPAN_DAYS:
            continue
        tags = (r.get("qfap_tags") or "").split(";")
        if is_promo(title) or low_value(tags):
            continue
        venue = (r.get("address_name") or "").strip() or None
        nt = norm_title(title)
        k_day, k_venue = (nt, s), (nt, norm_title(venue or ""))
        if k_day in seen_day or (venue and k_venue in seen_venue):
            continue
        seen.add(url)
        seen_day.add(k_day)
        if venue:
            seen_venue.add(k_venue)
        ll = r.get("lat_lon") or {}
        lat, lng = ll.get("lat"), ll.get("lon")
        tag = tags[0].strip()
        out.append({
            "id": f"paris:{r.get('id')}",
            "name": {"en": None, "fr": title},
            "start": s.isoformat(),
            "end": e.isoformat() if e != s else None,
            "category": tag.lower() or None,
            "venue": venue,
            "lat": round(lat, 4) if isinstance(lat, (int, float)) else None,
            "lng": round(lng, 4) if isinstance(lng, (int, float)) else None,
            "url": url,
            "source": "paris",
        })
        if len(out) >= limit:
            break
    return out


def fetch_paris(get: Callable[[str], str | None], today: date) -> list[dict] | None:
    """Up to PER_WINDOW events from each of the next six month-long windows (in the portal's own rank order),
    sorted by date; None when any request failed (so the previous file is kept)."""
    out: list[dict] = []
    for a, b in paris_windows(today):
        raw = get(paris_url(a, b))
        if raw is None:
            return None
        try:
            out.extend(parse_paris(json.loads(raw)["results"], today, PER_WINDOW))
        except (ValueError, KeyError, TypeError):
            return None
    seen, seen_day, seen_venue, uniq = set(), set(), set(), []
    for e in out:   # the windows are fetched apart: dedupe again across them
        nt = norm_title(e["name"]["fr"] or "")
        kd, kv = (nt, e["start"]), (nt, norm_title(e["venue"] or ""))
        if e["id"] in seen or kd in seen_day or (e["venue"] and kv in seen_venue):
            continue
        seen.add(e["id"])
        seen_day.add(kd)
        if e["venue"]:
            seen_venue.add(kv)
        uniq.append(e)
    uniq.sort(key=lambda x: (x["start"], x["id"]))
    return uniq[:MAX_DATED]


# ── Documents ───────────────────────────────────────────────────────────────

def build_document(code: str, recurring: list[dict], dated: list[dict], now: datetime, today: date | None = None) -> dict:
    sources = []
    if recurring:
        sources.append(SOURCES["wikidata"])
    if dated:
        sources.append(SOURCES["paris"])
    doc = {"v": 1, "code": code, "generatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "sources": sources,
           "recurring": recurring, "dated": dated}
    if dated:   # the last day the dated list covers: a trip after it has not been looked up, which is not "nothing on"
        doc["datedUntil"] = ((today or now.date()) + timedelta(days=HORIZON_DAYS)).isoformat()
    return doc


def same_content(a: dict, b: dict) -> bool:
    strip = lambda d: {k: v for k, v in d.items() if k not in ("generatedAt", "datedUntil")}  # noqa: E731
    return strip(a) == strip(b)


def encode(doc: dict) -> str:
    return json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n"


def build(dests: list[dict], get: Callable[[str], str | None], today: date, now: datetime,
          out_dir: pathlib.Path, log: Callable[[str], None] = print, keep: list[dict] | None = None) -> dict:
    """Fetches every destination, then (only if enough succeeded) writes the changed files."""
    docs: dict[str, dict] = {}
    failed = 0
    paris: list[dict] | None | bool = False   # False: not fetched yet
    for d in dests:
        code = d["code"]
        rec = fetch_recurring(get, d["lat"], d["lon"], today, keep)
        dated: list[dict] = []
        ok = rec is not None
        if ok and code in PARIS_CODES:
            if paris is False:
                paris = fetch_paris(get, today)
            if paris is None:
                ok = False
            else:
                dated = paris
        if not ok:
            failed += 1
            log(f"  {code} {d['city']}: fetch failed, keeping the previous file")
            continue
        docs[code] = build_document(code, rec or [], dated, now, today)
        n_m = sum(1 for r in rec or [] if r["month"])
        log(f"  {code} {d['city']}: {len(rec or [])} festivals ({n_m} with a month), {len(dated)} dated", )
    total = len(dests)
    if total and len(docs) / total < MIN_COVERAGE:
        raise ValueError(f"only {len(docs)}/{total} destinations were fetched (need 60%); not writing")
    out_dir.mkdir(parents=True, exist_ok=True)
    wrote = kept = 0
    for code, doc in docs.items():
        path = out_dir / f"{code}.json"
        try:
            old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
        except ValueError:
            old = None
        if old and same_content(old, doc):
            kept += 1
            continue
        if not doc["recurring"] and not doc["dated"]:
            if path.exists():
                path.unlink()   # nothing to show any more
            continue
        path.write_text(encode(doc), encoding="utf-8")
        wrote += 1
    return {"wrote": wrote, "unchanged": kept, "failed": failed, "total": total}


def with_centres(dests: list[dict], centres: dict | None = None) -> list[dict]:
    """Use the city-centre coordinates where the app has them (an airport can be 60 km from its city)."""
    if centres is None:
        try:
            centres = json.loads(CENTRES_JSON.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            centres = {}
    out = []
    for d in dests:
        c = centres.get(d["code"])
        ok = isinstance(c, dict) and isinstance(c.get("lat"), (int, float)) and isinstance(c.get("lng"), (int, float))
        out.append({**d, "lat": float(c["lat"]), "lon": float(c["lng"])} if ok else d)
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--out-dir", type=pathlib.Path, default=OUT_DIR_DEFAULT)
    ap.add_argument("--only", default="", help="comma-separated IATA codes")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--today", default="")
    ap.add_argument("--pause", type=float, default=PAUSE_S, help="seconds between requests")
    args = ap.parse_args(argv)
    today = date.fromisoformat(args.today) if args.today else datetime.now(timezone.utc).date()
    things = _load_things()
    dests = with_centres(things.all_destinations())
    if args.only:
        wanted = {c for c in args.only.split(",") if c}
        unknown = wanted - {d["code"] for d in dests}
        if unknown:
            raise SystemExit(f"unknown destination(s): {', '.join(sorted(unknown))}")
        dests = [d for d in dests if d["code"] in wanted]
    if args.limit:
        dests = dests[:args.limit]
    http = things.Http(args.pause)
    get = lambda u: http.request(u, attempts=4, timeout=70)  # noqa: E731
    keep = fetch_always_keep(get, today)
    if keep is None:
        print("error: could not fetch the always-keep festivals; not writing", file=sys.stderr)
        return 1
    try:
        res = build(dests, get, today, datetime.now(timezone.utc), args.out_dir, keep=keep)
    except ValueError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    print(f"done: {res['wrote']} written, {res['unchanged']} unchanged, {res['failed']} failed of {res['total']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
