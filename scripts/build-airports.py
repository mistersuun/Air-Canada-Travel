#!/usr/bin/env python3
"""
Builds public/data/airports.json: the airports people can search in the From /
To fields (IATA code, name, city, country, position) plus multi-airport city
groups (metro codes such as YMQ, LON, NYC).

Source: OurAirports (davidmegginson.github.io/ourairports-data), public domain.
Kept: rows with an IATA code, type large_airport or medium_airport and
scheduled_service = yes. Coordinates are rounded to 2 decimals (about 1 km),
which is plenty for "nearest hub" and "nearest city". OurAirports has no metro
codes, so the small table METRO below is kept by hand (real IATA city codes
only); a group is written only when at least two of its airports are present.

Usage:
  python3 scripts/build-airports.py [--out PATH] [--today YYYY-MM-DD]
                                    [--airports-csv FILE --countries-csv FILE]   (offline)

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
COUNTRIES_URL = "https://davidmegginson.github.io/ourairports-data/countries.csv"
SOURCE = "OurAirports (ourairports.com), airports.csv"
LICENCE = "Public domain (OurAirports)"
KEEP_TYPES = {"large_airport", "medium_airport"}
MIN_ROWS = 1500
MAX_BYTES = 400_000

# Real IATA metropolitan area codes: code -> (English name, French name, country, airports).
METRO: dict[str, tuple[str, str, str, list[str]]] = {
    "YMQ": ("Montreal", "Montréal", "CA", ["YUL", "YHU"]),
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
    "SAO": ("Sao Paulo", "São Paulo", "BR", ["GRU", "CGH", "VCP"]),
    "RIO": ("Rio de Janeiro", "Rio de Janeiro", "BR", ["GIG", "SDU"]),
    "BER": ("Berlin", "Berlin", "DE", ["BER", "SXF", "TXL"]),
}

COLS = ["iata", "name", "city", "country", "lat", "lon"]


def parse_countries(text: str) -> dict[str, str]:
    """{ISO2: English name} from countries.csv."""
    out: dict[str, str] = {}
    for r in csv.DictReader(io.StringIO(text)):
        if r.get("code") and r.get("name"):
            out[r["code"]] = r["name"]
    return out


def parse_airports(text: str) -> list[list]:
    """Rows [iata, name, city, iso2, lat, lon] for scheduled large/medium airports with an IATA code, sorted by code."""
    rows: dict[str, tuple[str, list]] = {}
    for r in csv.DictReader(io.StringIO(text)):
        iata = (r.get("iata_code") or "").strip().upper()
        if len(iata) != 3 or not iata.isalpha():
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
    """[[code, nameEn, nameFr, iso2, [iata, ...]]]: only members present in rows, groups with 2+ airports."""
    have = {r[0] for r in rows}
    out = []
    for code, (en, fr, iso2, members) in METRO.items():
        present = [m for m in members if m in have]
        if len(present) >= 2:
            out.append([code, en, fr, iso2, present])
    return out


def build(airports_csv: str, countries_csv: str, today: str) -> dict:
    rows = parse_airports(airports_csv)
    countries = parse_countries(countries_csv)
    used = sorted({r[3] for r in rows})
    return {
        "v": 1,
        "source": SOURCE,
        "licence": LICENCE,
        "asOf": today,
        "cols": COLS,
        "rows": rows,
        "metro": metro_groups(rows),
        # English country names for the codes in use (the app also has Intl.DisplayNames; this is the fallback).
        "countries": {c: countries[c] for c in used if c in countries},
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=pathlib.Path, default=OUT_DEFAULT)
    ap.add_argument("--today", default=date.today().isoformat())
    ap.add_argument("--airports-csv", type=pathlib.Path)
    ap.add_argument("--countries-csv", type=pathlib.Path)
    a = ap.parse_args(argv)
    if a.airports_csv and a.countries_csv:
        airports = a.airports_csv.read_text(encoding="utf-8")
        countries = a.countries_csv.read_text(encoding="utf-8")
    else:
        airports, countries = rd.get_text(AIRPORTS_URL), rd.get_text(COUNTRIES_URL)
    data = build(airports, countries, a.today)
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
