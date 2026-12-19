"""Schema checks for the hand-curated public/data/transat.json (Air Transat, optional carrier)."""
import json
import re
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = json.loads((ROOT / "public/data/transat.json").read_text())
AIRPORTS = {r[0] for r in json.loads((ROOT / "public/data/airports.json").read_text())["rows"]}
HTTPS = re.compile(r"^https://\S+$")
HHMM = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


# Live rows (scripts/build-transat-live.py) are re-dated every run: the file's age is that of its curated rows.
NEWEST = max(date.fromisoformat(r["checked"]) for r in DATA["rows"] if "origin" not in r)


def d(s):
    return date.fromisoformat(s)


def test_file_shape():
    assert DATA["v"] == 1
    assert len(DATA["rows"]) > 0


def test_every_row_is_valid():
    for r in DATA["rows"]:
        who = f'{r["from"]}-{r["to"]}'
        assert r["from"] in AIRPORTS and r["to"] in AIRPORTS and r["from"] != r["to"], who
        assert d(r["validFrom"]) <= d(r["validTo"]), who
        assert HTTPS.match(r["source"]), who
        assert all(HTTPS.match(u) for u in r.get("also", [])), who
        # No real clock: staleness (180 days) is a UI tag in the app. Here `checked` is compared with the file's own newest date.
        if r.get("origin") != "aerodatabox":
            assert 0 <= (NEWEST - d(r["checked"])).days <= 30, f"{who}: rows are checked together; re-check and bump `checked`"
        assert r.get("origin") in (None, "aerodatabox"), who
        if r.get("origin"):
            assert r["confidence"] == "timed", who
        for k in ("validFromInferred", "validToInferred"):
            assert isinstance(r.get(k, False), bool), f"{who}: {k}"
        conf = r["confidence"]
        assert conf in ("route", "pattern", "timed"), who
        if conf == "route":
            assert not {"days", "flight", "dep", "arr", "arrDay"} & r.keys(), who
        else:
            assert re.fullmatch(r"[1-7]{1,7}", r["days"]) and len(set(r["days"])) == len(r["days"]), who
        if conf == "pattern":
            assert not {"flight", "dep", "arr", "arrDay"} & r.keys(), who
        if conf == "timed":
            assert re.fullmatch(r"TS\d{1,4}", r["flight"]), who
            assert HHMM.match(r["dep"]) and HHMM.match(r["arr"]), who
            assert r["arrDay"] in (-1, 0, 1, 2), who


def test_live_rows_are_timed_and_observed_not_extrapolated():
    for r in DATA["rows"]:
        if r.get("origin") == "aerodatabox":
            who = f'{r["flight"]} {r["from"]}-{r["to"]}'
            assert not r.get("validFromInferred") and not r.get("validToInferred"), who
            assert d(r["validFrom"]) <= d(r["validTo"]) and r["source"].startswith("https://aerodatabox.com"), who
            # Both ends are observed dates, so each is a weekday the row operates.
            assert str(d(r["validFrom"]).isoweekday()) in r["days"] and str(d(r["validTo"]).isoweekday()) in r["days"], who


def test_confidence_counts_cover_all_three_levels():
    kinds = {r["confidence"] for r in DATA["rows"]}
    assert kinds == {"route", "pattern", "timed"}
