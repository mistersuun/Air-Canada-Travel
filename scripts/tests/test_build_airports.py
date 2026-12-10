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
CITIES = {
    "cc": ["FR", "CA"], "rg": [[0, ""], [1, ""]],
    "cols": {
        "name": ["Paris", "Montréal"], "alt": ["Londres|Paris-Ville", ""], "rg": [0, 1],
        "lat": [4885, 4550], "lng": [235, -7357], "pop": [2138, 1762],
    },
}


def test_filters_by_type_service_and_iata():
    codes = [r[0] for r in ba.parse_airports(AIRPORTS)]
    assert codes == ["CDG", "CLF", "LYS", "ORY", "SEZ", "YHU", "YUL"]
    for dropped in ("TNY", "ZZZ", "HLI", "YMX"):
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
    assert groups["YMQ"][1:] == ["Montréal", "Montréal", "CA", ["YUL", "YHU"]]
    assert groups["PAR"][4] == ["CDG", "ORY"]
    assert "LON" not in groups and "NYC" not in groups


def test_build_shape_and_licence():
    d = ba.build(AIRPORTS, None, "2026-12-10")
    assert d["v"] == 1 and d["asOf"] == "2026-12-10"
    assert d["licence"] == "Public domain (OurAirports)"
    assert d["cols"] == ["iata", "name", "city", "country", "lat", "lon", "alt"]
    assert "countries" not in d
    assert all(len(r) == 7 for r in d["rows"])


def test_main_refuses_too_few_rows(tmp_path):
    out = tmp_path / "a.json"
    rc = ba.main(["--out", str(out), "--airports-csv", str(FIX / "airports.csv")])
    assert rc == 1 and not out.exists()


def test_main_writes_when_threshold_lowered(tmp_path, monkeypatch):
    monkeypatch.setattr(ba, "MIN_ROWS", 3)
    out = tmp_path / "a.json"
    rc = ba.main(["--out", str(out), "--today", "2026-12-10", "--airports-csv", str(FIX / "airports.csv")])
    assert rc == 0
    assert json.loads(out.read_text(encoding="utf-8"))["rows"][0][0] == "CDG"


def test_cargo_only_airport_is_dropped():
    assert "YMX" in ba.NO_PASSENGER_SERVICE
    assert "YMX" not in [r[0] for r in ba.parse_airports(AIRPORTS)]


def test_a_group_never_shares_its_code_with_an_airport():
    rows = [[c, c, c, "US", 0.0, 0.0] for c in ("IAH", "HOU", "PVG", "SHA", "JFK", "LGA")]
    codes = {g[0] for g in ba.metro_groups(rows)}
    assert "HOU" not in codes and "SHA" not in codes


def test_rows_carry_other_names_of_their_city():
    d = ba.build(AIRPORTS, CITIES, "2026-12-10")
    rows = {r[0]: r for r in d["rows"]}
    assert rows["CDG"][6] == "Londres|Paris-Ville"   # 'Paris' is a whole word of the airport name
    assert rows["YUL"][6] == ""
    assert rows["SEZ"][6] == ""
    assert all(len(r) == 7 for r in d["rows"])
    assert ba.build(AIRPORTS, None, "2026-12-10")["rows"][0][6] == ""
