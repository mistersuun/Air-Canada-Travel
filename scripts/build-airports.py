#!/usr/bin/env python3
"""
Builds public/data/airports.json: the airports people can search in the From /
To fields (IATA code, name, city, country, position) plus multi-airport city
groups (metro codes such as YMQ, LON, NYC).

Source: OurAirports (davidmegginson.github.io/ourairports-data), public domain.
Kept: rows with an IATA code, type large_airport or medium_airport and
scheduled_service = yes, minus the hand-kept NO_PASSENGER_SERVICE list (OurAirports
marks some cargo-only airports as scheduled). Each row may carry other names of
its city (French, Spanish, ...) taken from public/data/cities.json (GeoNames,
CC BY 4.0) plus the hand-kept FR_CITY table, so "Lisbonne" finds Lisbon. Coordinates are rounded to 2 decimals (about 1 km),
which is plenty for "nearest hub" and "nearest city". OurAirports has no metro
codes, so the small table METRO below is kept by hand (real IATA city codes
only); a group is written only when at least two of its airports are present.

Usage:
  python3 scripts/build-airports.py [--out PATH] [--today YYYY-MM-DD]
                                    [--airports-csv FILE] [--cities-json FILE]   (offline)

Refuses to write under MIN_ROWS rows or over MAX_BYTES. Stdlib only; the pure
functions are unit-tested in scripts/tests/test_build_airports.py.
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import pathlib
import sys
from datetime import date

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import _refdata as rd  # noqa: E402

ROOT = rd.ROOT
OUT_DEFAULT = ROOT / "public" / "data" / "airports.json"
AIRPORTS_URL = "https://davidmegginson.github.io/ourairports-data/airports.csv"
SOURCE = "OurAirports (ourairports.com), airports.csv"
LICENCE = "Public domain (OurAirports)"
CITIES_DEFAULT = ROOT / "public" / "data" / "cities.json"
KEEP_TYPES = {"large_airport", "medium_airport"}
# Airports OurAirports lists as scheduled that carry no passengers (cargo only): never offered as a place to fly to.
NO_PASSENGER_SERVICE = {"YMX"}  # Montréal-Mirabel: cargo only since 2004
# An airport's city is matched to GeoNames within this distance (same country), for its other names.
ALT_CITY_KM = 60
MAX_ALTS = 4
MIN_ROWS = 1500
MAX_BYTES = 400_000

# Real IATA metropolitan area codes: code -> (English name, French name, country, airports).
METRO: dict[str, tuple[str, str, str, list[str]]] = {
    "YMQ": ("Montréal", "Montréal", "CA", ["YUL", "YHU"]),
    "YTO": ("Toronto", "Toronto", "CA", ["YYZ", "YTZ", "YKF", "YHM"]),
    "YEA": ("Edmonton", "Edmonton", "CA", ["YEG", "YXD"]),
    "LON": ("London", "Londres", "GB", ["LHR", "LGW", "LCY", "STN", "LTN", "SEN"]),
    "PAR": ("Paris", "Paris", "FR", ["CDG", "ORY", "BVA"]),
    "NYC": ("New York", "New York", "US", ["JFK", "LGA", "EWR"]),
    "WAS": ("Washington", "Washington", "US", ["IAD", "DCA", "BWI"]),
    "CHI": ("Chicago", "Chicago", "US", ["ORD", "MDW"]),
    "HOU": ("Houston", "Houston", "US", ["IAH", "HOU"]),
    "MIL": ("Milan", "Milan", "IT", ["MXP", "LIN", "BGY"]),
    "ROM": ("Rome", "Rome", "IT", ["FCO", "CIA"]),
    "TYO": ("Tokyo", "Tokyo", "JP", ["HND", "NRT"]),
    "OSA": ("Osaka", "Osaka", "JP", ["KIX", "ITM"]),
    "SPK": ("Sapporo", "Sapporo", "JP", ["CTS", "OKD"]),
    "SEL": ("Seoul", "Séoul", "KR", ["ICN", "GMP"]),
    "BJS": ("Beijing", "Pékin", "CN", ["PEK", "PKX"]),
    "SHA": ("Shanghai", "Shanghai", "CN", ["PVG", "SHA"]),
    "JKT": ("Jakarta", "Jakarta", "ID", ["CGK", "HLP"]),
    "MOW": ("Moscow", "Moscou", "RU", ["SVO", "DME", "VKO"]),
    "STO": ("Stockholm", "Stockholm", "SE", ["ARN", "BMA", "NYO"]),
    "BUE": ("Buenos Aires", "Buenos Aires", "AR", ["EZE", "AEP"]),
    "SAO": ("São Paulo", "São Paulo", "BR", ["GRU", "CGH", "VCP"]),
    "RIO": ("Rio de Janeiro", "Rio de Janeiro", "BR", ["GIG", "SDU"]),
    "BER": ("Berlin", "Berlin", "DE", ["BER", "SXF", "TXL"]),
}

# French names of cities the GeoNames file has no French name for (airport code -> name), kept by hand.
FR_CITY: dict[str, str] = {
    "VCE": "Venise",
    "TSF": "Venise",
    "FLR": "Florence",
    "NAP": "Naples",
}

COLS = ["iata", "name", "city", "country", "lat", "lon", "alt"]


def parse_airports(text: str) -> list[list]:
    """Rows [iata, name, city, iso2, lat, lon] for scheduled large/medium airports with an IATA code, sorted by code."""
    rows: dict[str, tuple[str, list]] = {}
    for r in csv.DictReader(io.StringIO(text)):
        iata = (r.get("iata_code") or "").strip().upper()
        if len(iata) != 3 or not iata.isalpha() or iata in NO_PASSENGER_SERVICE:
            continue
        typ = r.get("type")
        if typ not in KEEP_TYPES or r.get("scheduled_service") != "yes":
            continue
        try:
            lat, lon = round(float(r["latitude_deg"]), 2), round(float(r["longitude_deg"]), 2)
        except (KeyError, ValueError):
            continue
        name = (r.get("name") or "").strip()
        iso2 = (r.get("iso_country") or "").strip().upper()
        if not name or len(iso2) != 2:
            continue
        city = (r.get("municipality") or "").strip() or name
        prev = rows.get(iata)
        # A duplicate code: keep the large airport.
        if prev and not (typ == "large_airport" and prev[0] != "large_airport"):
            continue
        rows[iata] = (typ, [iata, name, city, iso2, lat, lon])
    return [v[1] for _, v in sorted(rows.items())]


def metro_groups(rows: list[list]) -> list[list]:
    """[[code, nameEn, nameFr, iso2, [iata, ...]]]: only members present in rows, groups with 2+ airports.

    A group whose code is also an airport's code (HOU, SHA) is left out: one code must mean one thing."""
    have = {r[0] for r in rows}
    out = []
    for code, (en, fr, iso2, members) in METRO.items():
        if code in have:
            continue
        present = [m for m in members if m in have]
        if len(present) >= 2:
            out.append([code, en, fr, iso2, present])
    return out


def _norm(s: str) -> str:
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFD", s.casefold()) if unicodedata.category(c) != "Mn").strip()


def _km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    from math import asin, cos, radians, sin, sqrt
    p1, p2 = radians(lat1), radians(lat2)
    h = sin((p2 - p1) / 2) ** 2 + cos(p1) * cos(p2) * sin(radians(lon2 - lon1) / 2) ** 2
    return 12742 * asin(sqrt(h))


def city_names(cities: dict | None) -> list[tuple[str, float, float, list[str], int]]:
    """[(iso2, lat, lon, [name, alt...], population in thousands)] from public/data/cities.json (columnar); [] when absent or unreadable."""
    try:
        c = cities["cols"]
        out = []
        for i, name in enumerate(c["name"]):
            alts = [a for a in c["alt"][i].split("|") if a]
            if not alts:
                continue
            iso2 = cities["cc"][cities["rg"][c["rg"][i]][0]]
            out.append((iso2, c["lat"][i] / 100, c["lng"][i] / 100, [name, *alts], c["pop"][i]))
        return out
    except (KeyError, IndexError, TypeError):
        return []


def add_alt_names(rows: list[list], cities: dict | None) -> None:
    """Appends to each row the other names of its city, from the biggest GeoNames city of the same country within
    ALT_CITY_KM whose name is a whole word of the airport's city or name ('Brussels' in 'Brussels Airport', whose
    municipality is Zaventem), plus the hand-kept FR_CITY. Names equal to the airport's city are left out."""
    known = city_names(cities)
    for r in rows:
        iata, name, city, iso2, lat, lon = r[:6]
        label = f" {_norm(city)} {_norm(name)} "
        have = {_norm(city)}
        alts: list[str] = []
        if iata in FR_CITY:
            alts.append(FR_CITY[iata])
            have.add(_norm(FR_CITY[iata]))
        best = None
        for ciso, clat, clon, names, pop in known:
            if ciso != iso2 or (best and pop <= best[1]) or _km(lat, lon, clat, clon) > ALT_CITY_KM:
                continue
            if f" {_norm(names[0])} " in label.replace("-", " ").replace("/", " "):
                best = (names, pop)
        for n in best[0][1:] if best else []:
            if _norm(n) not in have and "|" not in n:
                have.add(_norm(n))
                alts.append(n)
        r.append("|".join(alts[:MAX_ALTS]))


def build(airports_csv: str, cities: dict | None, today: str) -> dict:
    rows = parse_airports(airports_csv)
    add_alt_names(rows, cities)
    return {
        "v": 1,
        "source": SOURCE,
        "licence": LICENCE,
        "asOf": today,
        "cols": COLS,
        "rows": rows,
        "metro": metro_groups(rows),
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=pathlib.Path, default=OUT_DEFAULT)
    ap.add_argument("--today", default=date.today().isoformat())
    ap.add_argument("--airports-csv", type=pathlib.Path)
    ap.add_argument("--cities-json", type=pathlib.Path, default=CITIES_DEFAULT)
    a = ap.parse_args(argv)
    airports = a.airports_csv.read_text(encoding="utf-8") if a.airports_csv else rd.get_text(AIRPORTS_URL)
    try:
        cities = json.loads(a.cities_json.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cities = None  # no other city names: the search still finds airports by their OurAirports names
    data = build(airports, cities, a.today)
    if len(data["rows"]) < MIN_ROWS:
        print(f"refusing to write: only {len(data['rows'])} airports (< {MIN_ROWS})", file=sys.stderr)
        return 1
    size = len(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
    if size > MAX_BYTES:
        print(f"refusing to write: {size} bytes (> {MAX_BYTES})", file=sys.stderr)
        return 1
    n = rd.write_json(a.out, data)
    print(f"wrote {a.out} ({len(data['rows'])} airports, {len(data['metro'])} city groups, {n} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
