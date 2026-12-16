#!/usr/bin/env python3
"""
Builds public/data/events/<CODE>.json: festivals and events near every destination, from open data.

Recurring festivals: Wikidata (CC0) through the public SPARQL endpoint, found by coordinates (festival
items within ~30 km of the destination city), ranked by how many Wikipedia/Wikimedia pages describe them
(sitelinks), at most 15 per destination, English label required, French label only when Wikidata has a real
one (never machine-translated). The month is a fact or null, never a guess: it comes from the item's
"day in year for periodic occurrence" (P837), or from its dated editions (P580) when the latest editions
agree on one start month. Otherwise it is null and the app says "Month not listed".

Dated events: Paris only (CDG, ORY), from "Que faire à Paris" open data (ODbL), the next ~6 months, at most
25. Facts only: name, start, end, venue, link to paris.fr. Price fields are dropped.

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
import pathlib
import re
import sys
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
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]

SOURCES = {
    "wikidata": {"id": "wikidata", "name": "Wikidata", "license": "CC0", "url": "https://www.wikidata.org/"},
    "paris": {"id": "paris", "name": "Que faire à Paris", "license": "ODbL", "url": "https://opendata.paris.fr/explore/dataset/que-faire-a-paris-/"},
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
    return f"""SELECT ?f ?sl (SAMPLE(?c) AS ?coord) (SAMPLE(?enL) AS ?en) (SAMPLE(?frL) AS ?fr)
  (SAMPLE(?site) AS ?site) (SAMPLE(?mL) AS ?monthLabel) (SAMPLE(?catL) AS ?cat)
  (SAMPLE(?enw) AS ?enwiki) (SAMPLE(?frw) AS ?frwiki) WHERE {{
  SERVICE wikibase:around {{ ?f wdt:P625 ?c . bd:serviceParam wikibase:center "Point({lon} {lat})"^^geo:wktLiteral ; wikibase:radius "{radius_km}" . }}
  ?f wdt:P31/wdt:P279* wd:Q132241 ; wikibase:sitelinks ?sl ; rdfs:label ?enL . FILTER(LANG(?enL) = "en")
  FILTER(?sl >= {MIN_SITELINKS})
  FILTER NOT EXISTS {{ ?f wdt:P576 [] }}
  OPTIONAL {{ ?f rdfs:label ?frL . FILTER(LANG(?frL) = "fr") }}
  OPTIONAL {{ ?f wdt:P856 ?site }}
  OPTIONAL {{ ?f wdt:P837 ?m . ?m rdfs:label ?mL . FILTER(LANG(?mL) = "en") }}
  OPTIONAL {{ ?f wdt:P31 ?k . ?k wdt:P279* wd:Q132241 . ?k rdfs:label ?catL . FILTER(LANG(?catL) = "en") }}
  OPTIONAL {{ ?enw schema:about ?f ; schema:isPartOf <https://en.wikipedia.org/> }}
  OPTIONAL {{ ?frw schema:about ?f ; schema:isPartOf <https://fr.wikipedia.org/> }}
}} GROUP BY ?f ?sl ORDER BY DESC(?sl) LIMIT 40"""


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
        if not i or i in seen or not en or not pt or en == i:
            continue
        seen.add(i)
        fr = val(b, "fr")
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
        })
    out.sort(key=lambda x: (-x["_sl"], x["id"]))
    return out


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


def fetch_recurring(get: Callable[[str], str | None], lat: float, lon: float, today: date) -> list[dict] | None:
    """None when the endpoint failed (so the previous file is kept); [] when there are no festivals."""
    raw = get(sparql_url(festival_query(lat, lon)))
    if raw is None:
        return None
    try:
        items = parse_festivals(json.loads(raw)["results"]["bindings"])[:MAX_RECURRING]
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


def parse_paris(results: list[dict], today: date, limit: int = MAX_DATED) -> list[dict]:
    """Records -> dated events: starting from today on, within the horizon, no permanent exhibitions, no price fields."""
    horizon = today + timedelta(days=HORIZON_DAYS)
    out, seen = [], set()
    for r in results:
        title = (r.get("title") or "").strip()
        s, e = day(r.get("date_start")), day(r.get("date_end"))
        url = https(r.get("url"))
        if not title or not s or not e or not url or url in seen:
            continue
        if s < today or s > horizon or e < s or (e - s).days > MAX_SPAN_DAYS:
            continue
        seen.add(url)
        ll = r.get("lat_lon") or {}
        lat, lng = ll.get("lat"), ll.get("lon")
        tag = (r.get("qfap_tags") or "").split(";")[0].strip()
        out.append({
            "id": f"paris:{r.get('id')}",
            "name": {"en": None, "fr": title},
            "start": s.isoformat(),
            "end": e.isoformat() if e != s else None,
            "category": tag.lower() or None,
            "venue": (r.get("address_name") or "").strip() or None,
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
    seen, uniq = set(), []
    for e in out:
        if e["id"] not in seen:
            seen.add(e["id"])
            uniq.append(e)
    uniq.sort(key=lambda x: (x["start"], x["id"]))
    return uniq[:MAX_DATED]


# ── Documents ───────────────────────────────────────────────────────────────

def build_document(code: str, recurring: list[dict], dated: list[dict], now: datetime) -> dict:
    sources = []
    if recurring:
        sources.append(SOURCES["wikidata"])
    if dated:
        sources.append(SOURCES["paris"])
    return {"v": 1, "code": code, "generatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"), "sources": sources,
            "recurring": recurring, "dated": dated}


def same_content(a: dict, b: dict) -> bool:
    strip = lambda d: {k: v for k, v in d.items() if k != "generatedAt"}  # noqa: E731
    return strip(a) == strip(b)


def encode(doc: dict) -> str:
    return json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n"


def build(dests: list[dict], get: Callable[[str], str | None], today: date, now: datetime,
          out_dir: pathlib.Path, log: Callable[[str], None] = print) -> dict:
    """Fetches every destination, then (only if enough succeeded) writes the changed files."""
    docs: dict[str, dict] = {}
    failed = 0
    paris: list[dict] | None | bool = False   # False: not fetched yet
    for d in dests:
        code = d["code"]
        rec = fetch_recurring(get, d["lat"], d["lon"], today)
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
        docs[code] = build_document(code, rec or [], dated, now)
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
    try:
        res = build(dests, lambda u: http.request(u, attempts=4, timeout=70), today, datetime.now(timezone.utc), args.out_dir)
    except ValueError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    print(f"done: {res['wrote']} written, {res['unchanged']} unchanged, {res['failed']} failed of {res['total']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
