"""Tests for scripts/build-transat-live.py: AeroDataBox parsing, aggregation, merge rules, failure safety (no network)."""

import importlib.util
import io
import json
import pathlib
import shutil
import sys
import urllib.error
import urllib.parse
from datetime import date

import pytest

SCRIPTS = pathlib.Path(__file__).resolve().parents[1]
ROOT = SCRIPTS.parent
FIX = pathlib.Path(__file__).resolve().parent / "fixtures" / "aerodatabox"
REAL = ROOT / "public" / "data" / "transat.json"


def _load():
    name = "build_transat_live"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / "build-transat-live.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


bt = _load()
AIRPORTS = bt.load_airports()
TODAY = "2026-12-26"  # a Saturday; the window is 2026-12-27 .. 2027-01-02 with 7 days


def fixture(name):
    return json.loads((FIX / name).read_text())


def flight(number, dest, dep_date, dep, dep_off, arr_date, arr, arr_off, origin="YUL"):
    return {
        "number": number, "status": "Expected", "codeshareStatus": "IsOperator", "isCargo": False,
        "airline": {"name": "Air Transat", "iata": "TS"},
        "departure": {"airport": {"iata": origin}, "scheduledTime": {"utc": "x", "local": f"{dep_date} {dep}{dep_off}"}},
        "arrival": {"airport": {"iata": dest}, "scheduledTime": {"utc": "x", "local": f"{arr_date} {arr}{arr_off}"}},
    }


def cdg(day, arr_day):
    """TS236 YUL-CDG, 18:30 local out, 07:20 local next day in Paris (winter offsets)."""
    return flight("TS 236", "CDG", day, "18:30", "-05:00", arr_day, "07:20", "+01:00")


class FakeClient:
    """Answers each (airport, window start) from a dict; everything else is an empty board."""

    responses: dict = {}
    fail_after: int | None = None
    made = 0

    def __init__(self, provider, key):
        FakeClient.made += 1
        self.calls = 0

    def get_json(self, url):
        self.calls += 1
        if FakeClient.fail_after is not None and self.calls > FakeClient.fail_after:
            raise bt.LiveError("HTTP 429 for /x (plan quota used up or rate limit)")
        parts = urllib.parse.urlsplit(url).path.split("/")
        airport, frm = parts[-3], parts[-2]
        return {"departures": FakeClient.responses.get((airport, frm), [])}


@pytest.fixture(autouse=True)
def reset_fake():
    FakeClient.responses = {}
    FakeClient.fail_after = None
    FakeClient.made = 0


def args(out, **kw):
    ns = dict(days=None, airports=None, today=TODAY, out=str(out), dry_run=False)
    ns.update(kw)
    import argparse
    return argparse.Namespace(**ns)


def run(out, env=None, **kw):
    lines = []
    code = bt.run(args(out, **kw), env if env is not None else {"AERODATABOX_KEY": "k"}, client_factory=FakeClient, log=lines.append)
    return code, lines


@pytest.fixture
def datafile(tmp_path):
    p = tmp_path / "transat.json"
    shutil.copy(REAL, p)
    return p


def curated(**kw):
    base = {"from": "YUL", "to": "CDG", "days": "1234567", "validFrom": "2026-10-25", "validTo": "2027-03-13", "validToInferred": True,
            "flight": "TS236", "dep": "18:30", "arr": "07:20", "arrDay": 1, "source": "https://example.com/a", "checked": "2026-12-01", "confidence": "timed"}
    base.update(kw)
    return base


# ── No key ──────────────────────────────────────────────────────────────────

def test_no_key_skips_and_touches_nothing(datafile):
    before = datafile.read_bytes()
    mtime = datafile.stat().st_mtime_ns
    code, lines = run(datafile, env={})
    assert code == 0 and lines == ["AERODATABOX_KEY not set, skipping"]
    assert FakeClient.made == 0
    assert datafile.read_bytes() == before and datafile.stat().st_mtime_ns == mtime
    assert run(datafile, env={"AERODATABOX_KEY": "   "})[1] == ["AERODATABOX_KEY not set, skipping"]


def test_unknown_provider_is_an_error(datafile):
    code, lines = run(datafile, env={"AERODATABOX_KEY": "k", "AERODATABOX_PROVIDER": "nope"})
    assert code == 2 and "AERODATABOX_PROVIDER" in lines[0]


# ── Request shape ───────────────────────────────────────────────────────────

def test_windows_are_at_most_twelve_hours_and_cover_the_days():
    w = bt.windows("2026-12-27", 2)
    assert w[0] == ("2026-12-27T00:00", "2026-12-27T11:59") and w[-1] == ("2026-12-28T12:00", "2026-12-28T23:59")
    assert len(w) == 4


def test_urls_and_headers_per_provider():
    url = bt.build_url("rapidapi", "YUL", "2026-12-27T00:00", "2026-12-27T11:59")
    assert url.startswith("https://aerodatabox.p.rapidapi.com/flights/airports/iata/YUL/2026-12-27T00:00/2026-12-27T11:59?")
    q = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
    assert q["direction"] == ["Departure"] and q["withCodeshared"] == ["false"] and q["withLeg"] == ["true"]
    assert bt.build_url("apimarket", "YYZ", "a", "b").startswith("https://prod.api.market/api/v1/aedbx/aerodatabox/flights/airports/iata/YYZ/")
    assert bt.Client("rapidapi", "KEY").headers["X-RapidAPI-Key"] == "KEY"
    assert bt.Client("rapidapi", "KEY").headers["X-RapidAPI-Host"] == "aerodatabox.p.rapidapi.com"
    assert bt.Client("apimarket", "KEY").headers["x-api-market-key"] == "KEY"


class Resp(io.BytesIO):
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_client_backs_off_on_429_then_succeeds_and_fails_loudly_on_401():
    seq = [429, 503, 200]
    sleeps = []

    def opener(req, timeout):
        s = seq.pop(0)
        if s != 200:
            raise urllib.error.HTTPError(req.full_url, s, "x", {}, io.BytesIO(b"slow down"))
        return Resp(b'{"departures": []}')

    c = bt.Client("rapidapi", "KEY", sleep=sleeps.append, opener=opener)
    assert c.get_json("https://x/y") == {"departures": []}
    assert c.calls == 3 and max(sleeps) >= 4  # grew between retries

    def denied(req, timeout):
        raise urllib.error.HTTPError(req.full_url, 401, "x", {}, io.BytesIO(b"no"))

    with pytest.raises(bt.LiveError) as e:
        bt.Client("rapidapi", "SECRETKEY", sleep=lambda s: None, opener=denied).get_json("https://x/y")
    assert "401" in str(e.value) and "SECRETKEY" not in str(e.value)


# ── Parsing ─────────────────────────────────────────────────────────────────

def test_parse_keeps_only_operating_ts_flights_and_logs_skips():
    log = []
    obs = bt.parse_departures(fixture("yul_mixed.json"), "YUL", AIRPORTS, log.append)
    assert sorted(o["flight"] for o in obs) == ["TS236", "TS281"]
    paris = next(o for o in obs if o["flight"] == "TS236")
    assert paris == {"flight": "TS236", "from": "YUL", "to": "CDG", "date": "2026-12-26", "dep": "18:30", "arr": "07:20", "arrDay": 1, "depOff": -300, "arrOff": 60}
    text = "\n".join(log)
    assert "ZZZ" in text and "airport not in airports.json" in text   # unknown airport skipped and logged
    assert "TS777" in text and "block time" in text                    # impossible block time skipped
    # codeshare (TS8801 flagged IsCodeshared), AC flight, cancelled and cargo never appear
    assert not any(o["flight"] in ("TS8801", "TS282", "TS5001", "AC870", "AC7123") for o in obs)


def test_parse_empty_board_and_bad_shapes():
    assert bt.parse_departures(fixture("empty.json"), "YUL", AIRPORTS, print) == []
    with pytest.raises(bt.LiveError):
        bt.parse_departures([], "YUL", AIRPORTS, print)
    with pytest.raises(bt.LiveError):
        bt.parse_departures({"departures": {"a": 1}}, "YUL", AIRPORTS, print)
    f = flight("TS 236", "CDG", "2026-12-26", "18:30", "-05:00", "2026-12-27", "07:20", "+01:00")
    del f["arrival"]
    with pytest.raises(bt.LiveError):
        bt.parse_departures({"departures": [f]}, "YUL", AIRPORTS, print)


# ── Aggregation ─────────────────────────────────────────────────────────────

def test_aggregate_weekdays_span_and_arrival_offset():
    obs = []
    for dep, arr in (("2026-12-27", "2026-12-28"), ("2026-12-29", "2026-12-30"), ("2027-01-03", "2027-01-04")):
        obs += bt.parse_departures({"departures": [cdg(dep, arr)]}, "YUL", AIRPORTS, print)
    obs += obs[:1]  # the same departure seen twice counts once
    rows = bt.aggregate(obs, TODAY)
    assert len(rows) == 1
    r = rows[0]
    assert r == {"from": "YUL", "to": "CDG", "days": "27", "validFrom": "2026-12-27", "validTo": "2027-01-03", "flight": "TS236", "dep": "18:30",
                 "arr": "07:20", "arrDay": 1, "source": "https://aerodatabox.com/", "checked": TODAY, "confidence": "timed", "origin": "aerodatabox"}


def test_a_flight_seen_once_gets_that_one_weekday():
    obs = bt.parse_departures({"departures": [cdg("2026-12-30", "2026-12-31")]}, "YUL", AIRPORTS, print)
    (r,) = bt.aggregate(obs, TODAY)
    assert (r["days"], r["validFrom"], r["validTo"]) == ("3", "2026-12-30", "2026-12-30")


def test_a_retimed_flight_becomes_two_rows():
    a = bt.parse_departures({"departures": [cdg("2026-12-27", "2026-12-28")]}, "YUL", AIRPORTS, print)
    f = flight("TS 236", "CDG", "2026-12-29", "19:10", "-05:00", "2026-12-30", "08:00", "+01:00")
    b = bt.parse_departures({"departures": [f]}, "YUL", AIRPORTS, print)
    rows = bt.aggregate(a + b, TODAY)
    assert sorted(r["dep"] for r in rows) == ["18:30", "19:10"]


def test_row_is_split_at_a_clock_change():
    # Same local times, but Canada springs forward on 14 Mar 2027 while Paris does not until 28 Mar: the block time changes.
    obs = []
    for dep, arr, off in (("2027-03-12", "2027-03-13", "-05:00"), ("2027-03-13", "2027-03-14", "-05:00"),
                          ("2027-03-14", "2027-03-15", "-04:00"), ("2027-03-15", "2027-03-16", "-04:00")):
        f = flight("TS 236", "CDG", dep, "18:30", off, arr, "07:20", "+01:00")
        obs += bt.parse_departures({"departures": [f]}, "YUL", AIRPORTS, print)
    rows = bt.aggregate(obs, "2027-03-11")
    assert [(r["validFrom"], r["validTo"]) for r in rows] == [("2027-03-12", "2027-03-13"), ("2027-03-14", "2027-03-15")]


# ── Merge ───────────────────────────────────────────────────────────────────

def live_cdg(frm, to, days):
    return {"from": "YUL", "to": "CDG", "days": days, "validFrom": frm, "validTo": to, "flight": "TS236", "dep": "18:30", "arr": "07:20", "arrDay": 1,
            "source": "https://aerodatabox.com/", "checked": TODAY, "confidence": "timed", "origin": "aerodatabox"}


def test_merge_replaces_covered_dates_and_keeps_the_rest():
    lpa = {"from": "YUL", "to": "LPA", "validFrom": "2026-12-12", "validTo": "2027-03-27", "source": "https://example.com/l", "checked": "2026-12-01", "confidence": "route"}
    old_route = curated(**{"from": "YYZ", "to": "NCE", "validFrom": "2026-05-01", "validTo": "2026-10-20"})
    stale_live = live_cdg("2026-12-01", "2026-12-20", "6")           # ended before today
    live = [live_cdg("2026-12-27", "2027-01-02", "27")]
    out = bt.merge_rows([curated(), lpa, old_route, stale_live], live, "2026-12-27", "2027-01-02", TODAY)
    cdg_rows = [r for r in out if r["to"] == "CDG" and r["from"] == "YUL"]
    spans = sorted((r["validFrom"], r["validTo"], r.get("origin")) for r in cdg_rows)
    # curated: until 26 Dec (last day before the window), then from 3 Jan; live in between; the old live row is gone
    assert spans == [("2026-10-25", "2026-12-26", None), ("2026-12-27", "2027-01-02", "aerodatabox"), ("2027-01-03", "2027-03-13", None)]
    left = next(r for r in cdg_rows if r["validTo"] == "2026-12-26")
    right = next(r for r in cdg_rows if r["validFrom"] == "2027-01-03")
    assert left["validToInferred"] is True and right["validFromInferred"] is True
    assert lpa in out                      # no live flights on YUL-LPA: kept, not deleted
    assert old_route in out                # outside the window: kept
    assert not any(r.get("validTo") == "2026-12-20" for r in out)


def test_merge_drops_a_pattern_sliver_and_starts_on_an_operating_day():
    pat = {"from": "YUL", "to": "CDG", "days": "6", "validFrom": "2026-12-12", "validTo": "2027-01-09", "source": "https://example.com/p", "checked": "2026-12-01", "confidence": "pattern"}
    out = bt.merge_rows([pat], [live_cdg("2026-12-27", "2027-01-02", "27")], "2026-12-27", "2027-01-02", TODAY)
    pieces = sorted((r["validFrom"], r["validTo"]) for r in out if r["confidence"] == "pattern")
    assert pieces == [("2026-12-12", "2026-12-26"), ("2027-01-09", "2027-01-09")]   # Saturdays only: first Sat after the window is 9 Jan


def test_merge_is_idempotent():
    live = [live_cdg("2026-12-27", "2027-01-02", "27")]
    once = bt.merge_rows([curated()], live, "2026-12-27", "2027-01-02", TODAY)
    twice = bt.merge_rows(once, live, "2026-12-27", "2027-01-02", TODAY)
    assert once == twice


# ── End to end on a copy of the real file ───────────────────────────────────

def two_days():
    FakeClient.responses = {
        ("YUL", "2026-12-27T12:00"): [cdg("2026-12-27", "2026-12-28")],
        ("YUL", "2026-12-29T12:00"): [cdg("2026-12-29", "2026-12-30")],
        ("YYZ", "2026-12-28T00:00"): [flight("TS 106", "CUN", "2026-12-28", "07:10", "-05:00", "2026-12-28", "10:40", "-05:00", origin="YYZ")],
    }


def test_full_run_writes_valid_rows_and_summarises(datafile):
    two_days()
    before = json.loads(datafile.read_text())["rows"]
    code, lines = run(datafile)
    assert code == 0, lines
    rows = json.loads(datafile.read_text())["rows"]
    live = [r for r in rows if r.get("origin") == "aerodatabox"]
    assert {(r["from"], r["to"], r["flight"]) for r in live} == {("YUL", "CDG", "TS236"), ("YYZ", "CUN", "TS106")}
    assert all(bt.validate_row(r, AIRPORTS) is None for r in rows)
    assert len(rows) >= len(before)       # nothing curated is lost for routes without live flights
    assert FakeClient.made == 1
    assert any("live rows: 2 on 2 routes" in ln for ln in lines) and any("42 calls" in ln for ln in lines)
    assert not list(datafile.parent.glob(".transat-*"))


def test_second_run_changes_nothing(datafile):
    two_days()
    assert run(datafile)[0] == 0
    first = datafile.read_bytes()
    code, lines = run(datafile)
    assert code == 0 and "no change" in lines
    assert datafile.read_bytes() == first


def test_error_mid_run_writes_nothing(datafile):
    two_days()
    before = datafile.read_bytes()
    FakeClient.fail_after = 5
    code, lines = run(datafile)
    assert code == 1 and "nothing was written" in lines
    assert datafile.read_bytes() == before
    assert not list(datafile.parent.glob(".transat-*"))


def test_no_flights_at_all_is_an_error_not_a_wipe(datafile):
    before = datafile.read_bytes()
    code, lines = run(datafile)
    assert code == 1 and datafile.read_bytes() == before and any("no Air Transat departures" in ln for ln in lines)


def test_schema_error_in_a_response_writes_nothing(datafile):
    FakeClient.responses = {("YUL", "2026-12-27T00:00"): "not an object"}
    bad = datafile.read_bytes()
    code, _ = run(datafile)
    assert code == 1 and datafile.read_bytes() == bad


def test_dry_run_writes_nothing(datafile):
    two_days()
    before = datafile.read_bytes()
    assert run(datafile, dry_run=True)[0] == 0
    assert datafile.read_bytes() == before


def test_committed_file_roundtrips_byte_for_byte():
    text = REAL.read_text()
    assert bt.dump_file([bt.ordered(r) for r in json.loads(text)["rows"]]) == text
