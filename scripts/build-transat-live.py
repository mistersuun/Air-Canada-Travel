#!/usr/bin/env python3
"""
Weekly Air Transat (IATA TS) schedule update from AeroDataBox, a licensed flight-data API.

OFF until the owner adds a key: with no AERODATABOX_KEY the script prints "AERODATABOX_KEY not set, skipping"
and exits 0 without touching any file (the workflow is then a green no-op).

What it does
  1. For each Canadian gateway (default YUL, YYZ, YQB) it asks AeroDataBox for the departures of the next N days
     (default 7; set 14 on a paid plan), in 12 hour windows, the maximum the API allows per call:
       GET {base}/flights/airports/iata/{code}/{fromLocal}/{toLocal}
           ?direction=Departure&withLeg=true&withCodeshared=false&withCancelled=false&withCargo=false&withPrivate=false
     (fromLocal / toLocal are local airport times, YYYY-MM-DDTHH:mm; "Tier 2" = 2 API units a call.)
  2. Keeps only flights TS operates itself (no codeshares, no cargo, no cancelled), whose destination is a real
     airport in public/data/airports.json (others are skipped and logged) and whose block time fits the distance.
  3. Groups them per flight number + route + local times + UTC offsets: the weekdays seen, the dep/arr local times,
     the arrival day offset and the observed date span. A row never covers a clock change (the UTC offsets are part
     of the key), and never extends past the dates actually seen: validFrom / validTo are the first / last observed
     date, and a flight seen once gets the weekday of that one date.
  4. Merges into public/data/transat.json (see merge_rows): live rows replace what is stored for the same route and
     the dates the window covers; everything else stays, because 14 days without a flight is not a cancellation.

Live rows carry "origin": "aerodatabox", confidence "timed", source https://aerodatabox.com/ and checked = run date.

Usage
  AERODATABOX_KEY=... [AERODATABOX_PROVIDER=rapidapi|apimarket] python3 scripts/build-transat-live.py
      [--days N] [--airports YUL,YYZ,YQB] [--today YYYY-MM-DD] [--out FILE] [--dry-run]

Env: AERODATABOX_KEY (secret), AERODATABOX_PROVIDER ('rapidapi' default, or 'apimarket'),
     AERODATABOX_DAYS, AERODATABOX_AIRPORTS (optional overrides of the defaults).

Fails loudly (non-zero exit) on an HTTP, quota or schema problem and then never writes: the file is written once,
atomically, after everything was fetched and validated. Stdlib only; pure functions are unit-tested in
scripts/tests/test_build_transat_live.py with recorded synthetic responses (no network).
"""

from __future__ import annotations

import argparse
import json
import math
import os
import pathlib
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from typing import Callable

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA_FILE = ROOT / "public" / "data" / "transat.json"
AIRPORTS_FILE = ROOT / "public" / "data" / "airports.json"

ORIGIN = "aerodatabox"
SOURCE_URL = "https://aerodatabox.com/"
DEFAULT_AIRPORTS = ("YUL", "YYZ", "YQB")
DEFAULT_DAYS = 7
MAX_DAYS = 14
WINDOW_HOURS = 12  # the API's maximum range per call
PACE_SECONDS = 1.1  # the Basic plan allows 1 request per second
MAX_ATTEMPTS = 4
RETRY_STATUS = {429, 500, 502, 503, 504}

PROVIDERS = {
    "rapidapi": {
        "base": "https://aerodatabox.p.rapidapi.com",
        "headers": lambda key: {"X-RapidAPI-Key": key, "X-RapidAPI-Host": "aerodatabox.p.rapidapi.com"},
    },
    "apimarket": {
        "base": "https://prod.api.market/api/v1/aedbx/aerodatabox",
        "headers": lambda key: {"x-api-market-key": key},
    },
}

# Same key order as the committed file, so rewriting a curated row is byte-identical.
KEY_ORDER = (
    "from", "to", "days", "validFrom", "validTo", "validFromInferred", "validToInferred",
    "flight", "dep", "arr", "arrDay", "source", "also", "checked", "confidence", "origin",
)
HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
HTTPS = re.compile(r"^https://\S+$")
STAMP = re.compile(r"^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$")


class LiveError(Exception):
    """A fetch, quota or schema problem: the run fails and writes nothing."""


# ── Helpers ─────────────────────────────────────────────────────────────────

def d(s: str) -> date:
    return date.fromisoformat(s)


def add_days(s: str, n: int) -> str:
    return (d(s) + timedelta(days=n)).isoformat()


def iso_weekday(s: str) -> str:
    return str(d(s).isoweekday())


def km_between(a: tuple[float, float], b: tuple[float, float]) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371.0 * 2 * math.asin(math.sqrt(h))


def block_ok(minutes: int, km: float) -> bool:
    """Same sanity band as the app's transat.spec: between 950 km/h + 20 min and 520 km/h + 70 min."""
    return (km / 950) * 60 + 20 < minutes < (km / 520) * 60 + 70


def load_airports(path: pathlib.Path = AIRPORTS_FILE) -> dict[str, tuple[float, float]]:
    rows = json.loads(path.read_text(encoding="utf-8"))["rows"]
    return {r[0]: (float(r[4]), float(r[5])) for r in rows}


def parse_stamp(value: object) -> tuple[str, str, int, int] | None:
    """'2026-12-20 19:45-05:00' -> (date, 'HH:MM', utc offset minutes, minutes since epoch UTC). None if unusable."""
    if not isinstance(value, str):
        return None
    m = STAMP.match(value.strip())
    if not m or not m.group(3):
        return None
    day, hm, off = m.group(1), m.group(2), m.group(3)
    if off == "Z":
        off_min = 0
    else:
        sign = -1 if off[0] == "-" else 1
        digits = off[1:].replace(":", "")
        off_min = sign * (int(digits[:2]) * 60 + int(digits[2:]))
    try:
        naive = datetime.fromisoformat(f"{day}T{hm}")
    except ValueError:
        return None
    local_min = int(naive.replace(tzinfo=timezone.utc).timestamp() // 60)
    return day, hm, off_min, local_min - off_min


def ordered(row: dict) -> dict:
    out = {k: row[k] for k in KEY_ORDER if k in row}
    out.update({k: v for k, v in row.items() if k not in out})
    return out


def dump_file(rows: list[dict]) -> str:
    """The committed layout: one row per line."""
    body = ",\n".join("    " + json.dumps(ordered(r), ensure_ascii=False) for r in rows)
    return '{\n  "v": 1,\n  "rows": [\n' + body + "\n  ]\n}\n"


# ── Fetch ───────────────────────────────────────────────────────────────────

def windows(start: str, days: int) -> list[tuple[str, str]]:
    """12 hour local windows from `start` for `days` days: 00:00–11:59 and 12:00–23:59 of each date."""
    out = []
    for i in range(days):
        day = add_days(start, i)
        out.append((f"{day}T00:00", f"{day}T11:59"))
        out.append((f"{day}T12:00", f"{day}T23:59"))
    return out


def build_url(provider: str, airport: str, frm: str, to: str) -> str:
    q = urllib.parse.urlencode({
        "direction": "Departure", "withLeg": "true", "withCodeshared": "false",
        "withCancelled": "false", "withCargo": "false", "withPrivate": "false", "withLocation": "false",
    })
    return f"{PROVIDERS[provider]['base']}/flights/airports/iata/{airport}/{frm}/{to}?{q}"


class Client:
    """One GET at a time, paced, with backoff on 429 / 5xx. Never logs the key."""

    def __init__(self, provider: str, key: str, sleep: Callable[[float], None] = time.sleep,
                 opener: Callable[..., object] | None = None):
        self.provider = provider
        self.headers = {**PROVIDERS[provider]["headers"](key), "Accept": "application/json", "User-Agent": "routes-transat-live/1"}
        self.sleep = sleep
        self.opener = opener or urllib.request.urlopen
        self.calls = 0

    def get_json(self, url: str) -> object:
        for attempt in range(1, MAX_ATTEMPTS + 1):
            self.sleep(PACE_SECONDS)
            self.calls += 1
            req = urllib.request.Request(url, headers=self.headers)
            try:
                with self.opener(req, timeout=60) as resp:  # type: ignore[misc]
                    status = getattr(resp, "status", 200)
                    raw = resp.read()
            except urllib.error.HTTPError as e:
                status, raw = e.code, e.read()
            except (urllib.error.URLError, TimeoutError, OSError) as e:
                if attempt == MAX_ATTEMPTS:
                    raise LiveError(f"network error after {attempt} attempts: {e}") from e
                self.sleep(2 ** attempt)
                continue
            if status == 204:
                return {"departures": []}
            if status in RETRY_STATUS and attempt < MAX_ATTEMPTS:
                self.sleep(2 ** attempt * 2)
                continue
            if status != 200:
                path = urllib.parse.urlsplit(url).path
                hint = " (plan quota used up or rate limit)" if status == 429 else " (check AERODATABOX_KEY / plan)" if status in (401, 403) else ""
                raise LiveError(f"HTTP {status} for {path}{hint}: {raw[:200]!r}")
            try:
                return json.loads(raw)
            except ValueError as e:
                raise LiveError(f"response is not JSON for {urllib.parse.urlsplit(url).path}") from e
        raise LiveError("unreachable")  # pragma: no cover


# ── Parse + aggregate ───────────────────────────────────────────────────────

def parse_departures(payload: object, origin: str, airports: dict[str, tuple[float, float]], log: Callable[[str], None]) -> list[dict]:
    """Observations (one per operating TS departure) from one FIDS response; raises LiveError on a wrong shape."""
    if not isinstance(payload, dict):
        raise LiveError(f"{origin}: response is not an object")
    deps = payload.get("departures")
    if deps is None:
        deps = []
    if not isinstance(deps, list):
        raise LiveError(f"{origin}: 'departures' is not a list")
    out = []
    for f in deps:
        if not isinstance(f, dict):
            raise LiveError(f"{origin}: a departure is not an object")
        airline = f.get("airline") or {}
        number = re.sub(r"\s+", "", str(f.get("number") or "")).upper()
        if (airline.get("iata") if isinstance(airline, dict) else None) != "TS" and not number.startswith("TS"):
            continue
        if not re.fullmatch(r"TS\d{1,4}", number):
            continue
        if f.get("codeshareStatus") == "IsCodeshared" or f.get("isCargo"):
            continue
        if str(f.get("status") or "").startswith("Cancel"):
            continue
        dep, arr = f.get("departure"), f.get("arrival")
        if not isinstance(dep, dict) or not isinstance(arr, dict):
            raise LiveError(f"{origin} {number}: departure/arrival missing (withLeg)")
        dest = ((arr.get("airport") or {}).get("iata") or "").upper()
        if dest not in airports or origin not in airports:
            log(f"skip {number} {origin}-{dest or '?'}: airport not in airports.json")
            continue
        if dest == origin:
            continue
        ds, as_ = parse_stamp((dep.get("scheduledTime") or {}).get("local")), parse_stamp((arr.get("scheduledTime") or {}).get("local"))
        if not ds or not as_:
            log(f"skip {number} {origin}-{dest}: no scheduled local times")
            continue
        minutes = as_[3] - ds[3]
        km = km_between(airports[origin], airports[dest])
        if not block_ok(minutes, km):
            log(f"skip {number} {origin}-{dest}: block time {minutes} min over {round(km)} km")
            continue
        arr_day = (d(as_[0]) - d(ds[0])).days
        if arr_day not in (-1, 0, 1, 2):
            log(f"skip {number} {origin}-{dest}: arrival day offset {arr_day}")
            continue
        out.append({
            "flight": number, "from": origin, "to": dest, "date": ds[0], "dep": ds[1], "arr": as_[1],
            "arrDay": arr_day, "depOff": ds[2], "arrOff": as_[2],
        })
    return out


def aggregate(obs: list[dict], run_date: str) -> list[dict]:
    """One row per flight + route + local times + UTC offsets, over the dates actually observed."""
    seen: set[tuple] = set()
    groups: dict[tuple, set[str]] = {}
    for o in obs:
        once = (o["flight"], o["from"], o["to"], o["date"], o["dep"])
        if once in seen:
            continue
        seen.add(once)
        key = (o["flight"], o["from"], o["to"], o["dep"], o["arr"], o["arrDay"], o["depOff"], o["arrOff"])
        groups.setdefault(key, set()).add(o["date"])
    rows = []
    for (flight, frm, to, dep, arr, arr_day, _do, _ao), dates in groups.items():
        ds = sorted(dates)
        rows.append({
            "from": frm, "to": to, "days": "".join(sorted({iso_weekday(x) for x in ds})),
            "validFrom": ds[0], "validTo": ds[-1], "flight": flight, "dep": dep, "arr": arr, "arrDay": arr_day,
            "source": SOURCE_URL, "checked": run_date, "confidence": "timed", "origin": ORIGIN,
        })
    rows.sort(key=lambda r: (r["from"], r["to"], r["validFrom"], r["flight"], r["dep"]))
    return rows


# ── Merge ───────────────────────────────────────────────────────────────────

def _operating_bounds(row: dict, lo: str, hi: str) -> tuple[str, str] | None:
    """lo..hi tightened to the first and last weekday the row operates; None when it has none (route rows: as is)."""
    days = row.get("days")
    if days is None:
        return (lo, hi) if lo <= hi else None
    cur = lo
    while cur <= hi and iso_weekday(cur) not in days:
        cur = add_days(cur, 1)
    if cur > hi:
        return None
    end = hi
    while iso_weekday(end) not in days:
        end = add_days(end, -1)
    return cur, end


def carve(row: dict, w0: str, w1: str) -> list[dict]:
    """The parts of `row` outside the window w0..w1 (the live data covers that window for this route)."""
    if row["validTo"] < w0 or row["validFrom"] > w1:
        return [row]
    live = row.get("origin") == ORIGIN
    pieces = []
    if row["validFrom"] < w0:
        b = _operating_bounds(row, row["validFrom"], add_days(w0, -1))
        if b:
            p = dict(row, validTo=b[1])
            if not live:
                p["validToInferred"] = True  # our cut, not a date the source states
            pieces.append(p)
    if row["validTo"] > w1:
        b = _operating_bounds(row, add_days(w1, 1), row["validTo"])
        if b:
            p = dict(row, validFrom=b[0])
            if not live:
                p["validFromInferred"] = True
            pieces.append(p)
    # A season row needs a real span (the app's data checks), so a one-day sliver of one is dropped.
    return [p for p in pieces if p["confidence"] != "route" or p["validTo"] > p["validFrom"]]


def merge_rows(existing: list[dict], live: list[dict], w0: str, w1: str, today: str) -> list[dict]:
    """
    - A route with live flights in the window: stored rows for it lose the dates w0..w1 (the live rows replace them).
    - A route without live flights: its rows stay untouched (absence in a short window is not a cancellation).
    - Rows outside the window stay. Old live rows that ended before `today` are dropped (the data is of the past).
    """
    routes = {(r["from"], r["to"]) for r in live}
    out: list[dict] = []
    for r in existing:
        if r.get("origin") == ORIGIN and r["validTo"] < today:
            continue
        out.extend(carve(r, w0, w1) if (r["from"], r["to"]) in routes else [r])
    out.extend(live)
    return [ordered(r) for r in out]


def validate_row(r: dict, airports: dict) -> str | None:
    """The same rules as scripts/tests/test_transat_data.py and src/app/planner/transat.ts."""
    try:
        if r["from"] not in airports or r["to"] not in airports or r["from"] == r["to"]:
            return "airport"
        if d(r["validFrom"]) > d(r["validTo"]):
            return "dates"
        d(r["checked"])
        if not HTTPS.match(r["source"]):
            return "source"
        if r["confidence"] not in ("route", "pattern", "timed"):
            return "confidence"
        if r["confidence"] != "route" and not (re.fullmatch(r"[1-7]{1,7}", r["days"]) and len(set(r["days"])) == len(r["days"])):
            return "days"
        if r["confidence"] == "timed":
            if not (re.fullmatch(r"TS\d{1,4}", r["flight"]) and HHMM.match(r["dep"]) and HHMM.match(r["arr"]) and r["arrDay"] in (-1, 0, 1, 2)):
                return "timed fields"
        if r.get("origin") not in (None, ORIGIN):
            return "origin"
    except (KeyError, TypeError, ValueError):
        return "malformed"
    return None


# ── Run ─────────────────────────────────────────────────────────────────────

def run(args: argparse.Namespace, env: dict[str, str], client_factory=Client, log: Callable[[str], None] = print) -> int:
    key = (env.get("AERODATABOX_KEY") or "").strip()
    if not key:
        log("AERODATABOX_KEY not set, skipping")
        return 0
    provider = (env.get("AERODATABOX_PROVIDER") or "rapidapi").strip().lower() or "rapidapi"
    if provider not in PROVIDERS:
        log(f"error: AERODATABOX_PROVIDER must be one of {', '.join(PROVIDERS)}, not {provider!r}")
        return 2
    try:
        days = int(args.days if args.days is not None else (env.get("AERODATABOX_DAYS") or DEFAULT_DAYS))
    except ValueError:
        log("error: days must be a whole number")
        return 2
    if not 1 <= days <= MAX_DAYS:
        log(f"error: days must be 1..{MAX_DAYS}")
        return 2
    codes = [c.strip().upper() for c in (args.airports or env.get("AERODATABOX_AIRPORTS") or ",".join(DEFAULT_AIRPORTS)).split(",") if c.strip()]
    run_date = args.today or datetime.now(timezone.utc).date().isoformat()
    out = pathlib.Path(args.out)
    airports = load_airports()
    bad = [c for c in codes if c not in airports]
    if bad:
        log(f"error: unknown airports {bad}")
        return 2
    try:
        existing_doc = json.loads(out.read_text(encoding="utf-8"))
        if existing_doc.get("v") != 1 or not isinstance(existing_doc.get("rows"), list):
            raise LiveError(f"{out} is not a v1 Air Transat file")
        existing = existing_doc["rows"]
        w0 = add_days(run_date, 1)
        w1 = add_days(run_date, days)
        wins = windows(w0, days)
        client = client_factory(provider, key)
        obs: list[dict] = []
        for code in codes:
            for frm, to in wins:
                payload = client.get_json(build_url(provider, code, frm, to))
                obs.extend(parse_departures(payload, code, airports, log))
        live = aggregate(obs, run_date)
        if not live:
            raise LiveError("no Air Transat departures found in any response; refusing to change the file (wrong plan or coverage?)")
        merged = merge_rows(existing, live, w0, w1, run_date)
        problems = [(f"{r.get('from')}-{r.get('to')}", validate_row(r, airports)) for r in merged]
        problems = [p for p in problems if p[1]]
        if problems:
            raise LiveError(f"schema check failed, nothing written: {problems[:5]}")
    except LiveError as e:
        log(f"error: {e}")
        log("nothing was written")
        return 1
    text = dump_file(merged)
    routes = sorted({f"{r['from']}-{r['to']}" for r in live})
    log(f"AeroDataBox ({provider}): {client.calls} calls (~{client.calls * 2} API units), {len(obs)} TS departures "
        f"{w0}..{w1} from {','.join(codes)}")
    log(f"live rows: {len(live)} on {len(routes)} routes ({', '.join(routes)})")
    log(f"file: {len(existing)} rows before, {len(merged)} after")
    if args.dry_run:
        log("dry run: nothing written")
        return 0
    if out.exists() and out.read_text(encoding="utf-8") == text:
        log("no change")
        return 0
    fd, tmp = tempfile.mkstemp(dir=out.parent, prefix=".transat-", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.replace(tmp, out)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    log(f"wrote {out}")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--days", type=int, default=None, help=f"days ahead to fetch, 1..{MAX_DAYS} (default {DEFAULT_DAYS})")
    p.add_argument("--airports", default=None, help="comma separated IATA codes (default YUL,YYZ,YQB)")
    p.add_argument("--today", default=None, help="run date YYYY-MM-DD (default: today, UTC)")
    p.add_argument("--out", default=str(DATA_FILE))
    p.add_argument("--dry-run", action="store_true")
    return run(p.parse_args(argv), dict(os.environ))


if __name__ == "__main__":
    sys.exit(main())
