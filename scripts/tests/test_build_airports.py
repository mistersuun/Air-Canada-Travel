"""Tests for scripts/build-airports.py with a tiny OurAirports fixture (no network)."""

import importlib.util
import json
import pathlib
import sys

SCRIPTS = pathlib.Path(__file__).resolve().parents[1]
FIX = pathlib.Path(__file__).resolve().parent / "fixtures" / "airports"


def _load():
    name = "build_airports"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / "build-airports.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


ba = _load()
AIRPORTS = (FIX / "airports.csv").read_text(encoding="utf-8")
COUNTRIES = (FIX / "countries.csv").read_text(encoding="utf-8")


def test_filters_by_type_service_and_iata():
    codes = [r[0] for r in ba.parse_airports(AIRPORTS)]
    assert codes == ["CDG", "CLF", "LYS", "ORY", "SEZ", "YHU", "YUL"]
    for dropped in ("TNY", "ZZZ", "HLI"):
        assert dropped not in codes


def test_rounds_coordinates_and_keeps_city():
    rows = {r[0]: r for r in ba.parse_airports(AIRPORTS)}
    assert rows["YUL"] == ["YUL", "Montreal / Pierre Elliott Trudeau International Airport", "Montréal", "CA", 45.47, -73.74]
    assert rows["SEZ"][2:4] == ["Victoria", "SC"]
    assert rows["CLF"][2] == "Cityless Field"   # no municipality: the airport name stands in


def test_duplicate_code_keeps_the_large_airport():
    rows = {r[0]: r for r in ba.parse_airports(AIRPORTS)}
    assert rows["LYS"][1] == "Dup Large"


def test_metro_groups_need_two_present_airports():
    groups = {g[0]: g for g in ba.metro_groups(ba.parse_airports(AIRPORTS))}
    assert groups["YMQ"][1:] == ["Montreal", "Montréal", "CA", ["YUL", "YHU"]]
    assert groups["PAR"][4] == ["CDG", "ORY"]
    assert "LON" not in groups and "NYC" not in groups


def test_build_shape_and_licence():
    d = ba.build(AIRPORTS, COUNTRIES, "2026-12-10")
    assert d["v"] == 1 and d["asOf"] == "2026-12-10"
    assert d["licence"] == "Public domain (OurAirports)"
    assert d["cols"] == ["iata", "name", "city", "country", "lat", "lon"]
    assert d["countries"] == {"CA": "Canada", "FR": "France", "SC": "Seychelles"}
    assert all(len(r) == 6 for r in d["rows"])


def test_main_refuses_too_few_rows(tmp_path):
    out = tmp_path / "a.json"
    rc = ba.main(["--out", str(out), "--airports-csv", str(FIX / "airports.csv"), "--countries-csv", str(FIX / "countries.csv")])
    assert rc == 1 and not out.exists()


def test_main_writes_when_threshold_lowered(tmp_path, monkeypatch):
    monkeypatch.setattr(ba, "MIN_ROWS", 3)
    out = tmp_path / "a.json"
    rc = ba.main(["--out", str(out), "--today", "2026-12-10", "--airports-csv", str(FIX / "airports.csv"), "--countries-csv", str(FIX / "countries.csv")])
    assert rc == 0
    assert json.loads(out.read_text(encoding="utf-8"))["rows"][0][0] == "CDG"
