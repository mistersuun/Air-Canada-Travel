"""Tests for scripts/build-events.py: Wikidata and Paris parsing, month rules, gate and fail-safe (no network)."""

import importlib.util
import json
import pathlib
import sys
from datetime import date, datetime, timezone

import pytest

SCRIPTS = pathlib.Path(__file__).resolve().parents[1]


def _load():
    name = "build_events"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / "build-events.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


be = _load()
TODAY = date(2026, 12, 16)
NOW = datetime(2026, 12, 16, 12, 0, tzinfo=timezone.utc)


def row(qid="Q1", en="Fest", sl="10", coord="Point(-73.5 45.5)", **kw):
    b = {"f": {"value": f"http://www.wikidata.org/entity/{qid}"}, "sl": {"value": sl},
         "coord": {"value": coord}}
    if en is not None:
        b["en"] = {"value": en}
    for k, v in kw.items():
        b[k] = {"value": v}
    return b


def test_month_from_label():
    assert be.month_from_label("July 14") == 7
    assert be.month_from_label("December") == 12
    assert be.month_from_label("Q2403") is None
    assert be.month_from_label("Day 3") is None
    assert be.month_from_label(None) is None


def test_month_from_editions_needs_agreement():
    assert be.month_from_editions(["2026-07-16T00:00:00Z", "2023-07-20T00:00:00Z"], TODAY) == 7
    assert be.month_from_editions(["2026-07-16T00:00:00Z", "2023-08-20T00:00:00Z"], TODAY) is None
    assert be.month_from_editions(["2026-07-16T00:00:00Z"], TODAY) is None          # one edition is not a pattern
    assert be.month_from_editions(["2024-01-01T00:00:00Z", "2025-01-01T00:00:00Z"], TODAY) is None   # year precision only
    assert be.month_from_editions(["1990-07-01T00:00:00Z", "1991-07-01T00:00:00Z"], TODAY) is None   # too old
    assert be.month_from_editions(["nonsense", ""], TODAY) is None


def test_parse_festivals_filters_and_ranks():
    items = be.parse_festivals([
        row("Q1", "Small", sl="3"),
        row("Q2", "Big", sl="50", fr="Grand", monthLabel="August 2", site="https://big.example/", cat="Music Festival",
            enwiki="https://en.wikipedia.org/wiki/Big"),
        row("Q3", None),                                   # no English label: dropped
        row("Q4", "Q4"),                                   # label is just the id: dropped
        row("Q5", "Bad point", coord="nonsense"),
        row("Q2", "Big", sl="50"),                         # duplicate id
        row("Q6", "Plain http", sl="9", site="http://old.example"),
    ])
    assert [i["id"] for i in items] == ["Q2", "Q6", "Q1"]
    big = items[0]
    assert big["name"] == {"en": "Big", "fr": "Grand"}
    assert big["month"] == 8 and big["category"] == "music festival"
    assert big["url"] == "https://big.example/" and big["wikipedia"].startswith("https://en.wikipedia.org/")
    assert items[1]["url"] is None and items[2]["name"]["fr"] is None   # http dropped; no French label, no translation


def test_apply_editions_only_fills_unknown_months():
    items = be.parse_festivals([row("Q1", "A", monthLabel="May 1"), row("Q2", "B")])
    rows = [{"f": {"value": "http://www.wikidata.org/entity/Q1"}, "s": {"value": "2025-09-05T00:00:00Z"}},
            {"f": {"value": "http://www.wikidata.org/entity/Q2"}, "s": {"value": "2025-09-05T00:00:00Z"}},
            {"f": {"value": "http://www.wikidata.org/entity/Q2"}, "s": {"value": "2024-09-07T00:00:00Z"}}]
    be.apply_editions(items, rows, TODAY)
    assert {i["id"]: i["month"] for i in items} == {"Q1": 5, "Q2": 9}


def test_queries_mention_radius_and_ids():
    q = be.festival_query(45.5, -73.57)
    assert "Point(-73.57 45.5)" in q and '"30"' in q and "Q132241" in q
    assert "wd:Q1 wd:Q2" in be.editions_query(["Q1", "Q2"])
    for c in be.EXCLUDED_CLASSES:
        assert f"wd:{c}" in q          # editions, world's fairs, horticultural expos, religious buildings
    assert "FILTER NOT EXISTS { ?f wdt:P179 [] }" in q and "FILTER NOT EXISTS { ?f wdt:P585 [] }" in q


def test_fetch_recurring_failure_and_cap():
    assert be.fetch_recurring(lambda u: None, 1, 1, TODAY) is None
    assert be.fetch_recurring(lambda u: "not json", 1, 1, TODAY) is None
    many = {"results": {"bindings": [row(f"Q{i}", f"F{i}", sl=str(100 - i)) for i in range(1, 30)]}}
    calls = []

    def get(u):
        calls.append(u)
        return json.dumps(many if len(calls) == 1 else {"results": {"bindings": []}})

    out = be.fetch_recurring(get, 1, 1, TODAY)
    assert len(out) == be.MAX_RECURRING and out[0]["id"] == "Q1"
    assert all("_sl" not in o for o in out)
    assert len(calls) == 2    # the editions query only for the kept items


def paris_rec(i, title, s, e, url="auto", tags="Expo;Art"):
    return {"id": str(i), "title": title, "date_start": f"{s}T00:00:00+00:00", "date_end": f"{e}T23:59:59+00:00",
            "address_name": "Musée", "url": f"https://www.paris.fr/evenements/{i}" if url == "auto" else url,
            "lat_lon": {"lat": 48.85, "lon": 2.35}, "qfap_tags": tags, "price_type": "payant", "price_detail": "10 €"}


def test_parse_paris_rules():
    recs = [
        paris_rec(1, "Later", "2027-02-01", "2027-02-10"),
        paris_rec(2, "Sooner", "2027-01-05", "2027-01-05"),
        paris_rec(3, "Permanent", "2026-12-20", "2027-12-31"),   # longer than 90 days
        paris_rec(4, "Over", "2026-11-01", "2026-12-01"),         # started before today
        paris_rec(5, "Far", "2027-09-01", "2027-09-02"),          # beyond the horizon
        paris_rec(6, "No link", "2027-02-01", "2027-02-02", url=None),
        paris_rec(7, "Http", "2027-02-01", "2027-02-02", url="http://www.paris.fr/x"),
    ]
    out = be.parse_paris(recs, TODAY)
    assert [o["name"]["fr"] for o in out] == ["Later", "Sooner"]   # the portal's own rank order is kept
    assert out[1]["end"] is None and out[0]["end"] == "2027-02-10"
    assert out[1]["category"] == "expo" and out[0]["venue"] == "Musée"
    assert all("price" not in k for o in out for k in o)
    assert all(o["url"].startswith("https://www.paris.fr/") for o in out)


def test_parse_paris_cap():
    recs = [paris_rec(i, f"E{i}", "2027-01-05", "2027-01-06") for i in range(60)]
    assert len(be.parse_paris(recs, TODAY)) == be.MAX_DATED
    assert len(be.parse_paris(recs, TODAY, 4)) == 4


def test_paris_windows_cover_six_months_and_fetch_spreads():
    w = be.paris_windows(TODAY)
    assert len(w) == 6 and w[0][0] == TODAY and w[-1][1] <= TODAY + be.timedelta(days=be.HORIZON_DAYS)
    assert all(a <= b for a, b in w) and all(w[i][1] < w[i + 1][0] for i in range(5))
    n = []

    def get(u):
        n.append(u)
        k = len(n)
        month = 1 + k    # one busy window per call
        return json.dumps({"results": [paris_rec(100 * k + i, f"W{k}-{i}", f"2027-{month:02d}-{10 + i}", f"2027-{month:02d}-{11 + i}") for i in range(9)]})

    out = be.fetch_paris(get, TODAY)
    assert len(n) == 6 and len(out) == 5 * be.PER_WINDOW     # the sixth window is beyond the horizon in this fake
    assert [o["start"] for o in out] == sorted(o["start"] for o in out)
    assert be.fetch_paris(lambda u: None, TODAY) is None


def test_with_centres_overrides_only_known_codes():
    d = [dest("NRT", 35.77, 140.39), dest("SEZ", -4.6, 55.5)]
    out = be.with_centres(d, {"NRT": {"lat": 35.68, "lng": 139.69}})
    assert (out[0]["lat"], out[0]["lon"]) == (35.68, 139.69)
    assert (out[1]["lat"], out[1]["lon"]) == (-4.6, 55.5)


def dest(code, lat=1.0, lon=1.0):
    return {"code": code, "city": code, "country": "X", "lat": lat, "lon": lon}


def make_get(failing=(), paris_ok=True):
    def get(u):
        if u.startswith(be.PARIS_API):
            return json.dumps({"results": [paris_rec(1, "Show", "2027-01-05", "2027-01-06")]}) if paris_ok else None
        if "?ed wdt:P580" in __import__("urllib.parse").parse.unquote_plus(u):
            return json.dumps({"results": {"bindings": []}})
        for c in failing:
            if f"Point({c}" in __import__("urllib.parse").parse.unquote_plus(u):
                return None
        return json.dumps({"results": {"bindings": [row("Q1", "Fest")]}})
    return get


def test_build_writes_and_keeps_old_file_on_failure(tmp_path):
    (tmp_path / "BBB.json").write_text('{"keep":"me"}')
    dests = [dest("AAA", lon=11), dest("BBB", lon=22), dest("CCC", lon=33), dest("CDG", lon=44)]
    res = be.build(dests, make_get(failing=["22 "]), TODAY, NOW, tmp_path, log=lambda *_: None)
    assert res["failed"] == 1 and res["wrote"] == 3
    assert json.loads((tmp_path / "BBB.json").read_text()) == {"keep": "me"}
    cdg = json.loads((tmp_path / "CDG.json").read_text())
    assert cdg["v"] == 1 and cdg["code"] == "CDG" and len(cdg["dated"]) == 1
    assert [s["id"] for s in cdg["sources"]] == ["wikidata", "paris"]
    aaa = json.loads((tmp_path / "AAA.json").read_text())
    assert aaa["dated"] == [] and [s["id"] for s in aaa["sources"]] == ["wikidata"]
    # a second run changes nothing but generatedAt, so nothing is rewritten
    res2 = be.build([dests[0]], make_get(), TODAY, datetime(2027, 1, 1, tzinfo=timezone.utc), tmp_path, log=lambda *_: None)
    assert res2["wrote"] == 0 and res2["unchanged"] == 1


def test_build_gate_refuses_below_60_percent(tmp_path):
    dests = [dest("AAA", lon=11), dest("BBB", lon=22), dest("CCC", lon=33)]
    with pytest.raises(ValueError):
        be.build(dests, make_get(failing=["22 ", "33 "]), TODAY, NOW, tmp_path, log=lambda *_: None)
    assert list(tmp_path.iterdir()) == []


def test_paris_failure_keeps_cdg_file(tmp_path):
    (tmp_path / "CDG.json").write_text('{"keep":1}')
    res = be.build([dest("AAA", lon=11), dest("BBB", lon=22), dest("CDG", lon=44)], make_get(paris_ok=False), TODAY, NOW, tmp_path, log=lambda *_: None)
    assert res["failed"] == 1
    assert json.loads((tmp_path / "CDG.json").read_text()) == {"keep": 1}


def test_destination_list_matches_things():
    things = be._load_things()
    codes = {d["code"] for d in things.all_destinations()}
    assert {"CDG", "LIS", "NRT", "SEZ"} <= codes


def test_parse_festivals_drops_editions_fairs_and_shrines_by_name():
    names = ["59th Berlin International Film Festival", "Internationale Gartenausstellung 2017", "Expo '90", "Ōyosami Shrine",
             "International Garden Expo 83", "Floriade 2002", "3rd Venice Biennale", "Ière Biennale", "21e Festival du film", "Naumachia Expo",
             "Venice Biennale", "Oktoberfest", "Vice Festival", "Le Festival d'été", "Fête de la musique", "Montreux Jazz Festival"]
    kept = [i["name"]["en"] for i in be.parse_festivals([row(f"Q{n}", name) for n, name in enumerate(names, 1)])]
    assert kept == ["Venice Biennale", "Oktoberfest", "Vice Festival", "Le Festival d'été", "Fête de la musique", "Montreux Jazz Festival"]
    fr = be.parse_festivals([row("Q1", "Fest", fr="59e Festival")])[0]
    assert fr["name"]["fr"] is None   # an edition name is not shown as the festival's French name


def test_pick_recurring_prefers_evidence_when_over_the_cap():
    items = be.parse_festivals([row(f"Q{i}", f"F{i}", sl=str(100 - i), evidence="true" if i > 20 else "false") for i in range(1, 31)])
    out = be.pick_recurring(items)
    assert len(out) == be.MAX_RECURRING
    assert {o["id"] for o in out} == {f"Q{i}" for i in range(21, 31)} | {f"Q{i}" for i in range(1, 6)}
    assert [o["id"] for o in out][0] == "Q1"   # shown most-linked first


def test_parse_paris_drops_contests():
    recs = [paris_rec(1, "Remportez des places pour découvrir « Noël au Parc zoologique »", "2027-01-05", "2027-01-05", tags="enfants;Concert"),
            paris_rec(2, "Gagnez des entrées pour le spectacle « One Night of Queen »", "2027-01-26", "2027-01-26", tags="Concert"),
            paris_rec(3, "« Tentez de gagner » un dîner", "2027-01-07", "2027-01-07"),
            paris_rec(4, "Jeu-concours : un week-end", "2027-01-07", "2027-01-07"),
            paris_rec(5, "Concours de piano", "2027-01-08", "2027-01-08"),
            paris_rec(6, "Invitation à découvrir le musée", "2027-01-08", "2027-01-08"),
            paris_rec(7, "Concert de Noël", "2027-01-09", "2027-01-09", tags="Concert"),
            paris_rec(8, "Grand concours d'éloquence", "2027-01-09", "2027-01-09")]
    assert [o["id"] for o in be.parse_paris(recs, TODAY)] == ["paris:7", "paris:8"]


def test_parse_paris_drops_workshops_classes_and_kids_only():
    recs = [paris_rec(1, "Atelier peinture", "2027-01-05", "2027-01-05", tags="Atelier;Enfants"),
            paris_rec(2, "Séance des enfants", "2027-01-05", "2027-01-05", tags="Ecrans;Enfants"),
            paris_rec(3, "Conférence sur le verre", "2027-01-05", "2027-01-05", tags="Conférence"),
            paris_rec(4, "Contes pour les petits", "2027-01-05", "2027-01-05", tags="Enfants"),
            paris_rec(5, "Balade dans le Marais", "2027-01-05", "2027-01-05", tags="Balade urbaine"),
            paris_rec(6, "Comédie musicale", "2027-01-05", "2027-01-05", tags="Enfants;Spectacle musical"),
            paris_rec(7, "Concert", "2027-01-05", "2027-01-05", tags="Concert"),
            paris_rec(8, "Salomon EcoTrail", "2027-01-06", "2027-01-06", tags="Sport"),
            paris_rec(9, "Un festival", "2027-01-07", "2027-01-08", tags="Festival"),
            paris_rec(10, "Expo photo", "2027-01-07", "2027-01-30", tags="Expo;Photo")]
    assert [o["id"] for o in be.parse_paris(recs, TODAY)] == ["paris:6", "paris:7", "paris:8", "paris:9", "paris:10"]


def test_parse_paris_dedupes_by_title_and_day_and_venue():
    recs = [paris_rec(1, "À la découverte : l'Institut Eastman", "2027-02-17", "2027-02-17", url="https://www.paris.fr/a"),
            paris_rec(2, "A la decouverte - l'Institut  EASTMAN", "2027-02-17", "2027-02-17", url="https://www.paris.fr/b"),   # same title and day
            paris_rec(3, "À la découverte : l'Institut Eastman", "2027-03-17", "2027-03-17", url="https://www.paris.fr/c"),   # same title and venue
            paris_rec(4, "Autre", "2027-02-17", "2027-02-17")]
    assert [o["id"] for o in be.parse_paris(recs, TODAY)] == ["paris:1", "paris:4"]


def test_fetch_paris_dedupes_across_windows_and_dates_the_horizon(tmp_path):
    calls = []

    def get(u):
        calls.append(u)
        return json.dumps({"results": [paris_rec(len(calls), "Same", "2027-01-05", "2027-01-05")]})

    out = be.fetch_paris(get, TODAY)
    assert len(out) == 1
    doc = be.build_document("CDG", [], out, NOW, TODAY)
    assert doc["datedUntil"] == "2027-06-17"
    assert "datedUntil" not in be.build_document("LIS", [], [], NOW, TODAY)
    assert be.same_content(doc, {**doc, "generatedAt": "x", "datedUntil": "y"})


def test_sources_carry_licence_links_and_odbl_notice():
    p = be.SOURCES["paris"]
    assert p["licenseUrl"] == "https://opendatacommons.org/licenses/odbl/1-0/"
    assert "Ville de Paris" in p["attribution"] and "ODbL" in p["attribution"] and "same licence" in p["attribution"]


# ── always-keep allow-list ───────────────────────────────────────────────────

KEEP = {"Q957459": "Ultra", "Q1547650": "Werchter"}


def test_always_keep_list_is_short_documented_and_excludes_known_ended():
    assert 0 < len(be.ALWAYS_KEEP) <= 30
    assert all(__import__("re").fullmatch(r"Q\d+", k) and v for k, v in be.ALWAYS_KEEP.items())
    for ended in ("Q3789908", "Q153998", "Q5511683", "Q17090248"):   # Apple Music Fest, Love Parade, 1848 one-off, TomorrowWorld
        assert ended not in be.ALWAYS_KEEP
    assert "wd:Q957459" in be.always_keep_query(["Q957459"])


def test_parse_always_keep_skips_unlisted_and_ended_festivals():
    rows = [row("Q957459", "Ultra Music Festival", coord="Point(-80.19 25.77)"),
            row("Q1547650", "Rock Werchter", coord="Point(4.69 50.98)", ended="2019-07-07T00:00:00Z"),   # ended in the past
            row("Q99", "Not listed")]
    out = be.parse_always_keep(rows, TODAY, KEEP)
    assert [o["id"] for o in out] == ["Q957459"] and out[0]["_keep"] and out[0]["_ev"]
    future = be.parse_always_keep([row("Q957459", "Ultra", coord="Point(-80.19 25.77)", ended="2030-01-01T00:00:00Z")], TODAY, KEEP)
    assert len(future) == 1   # an end date still in the future is not "ended"


def test_merge_always_keep_respects_radius_and_duplicates():
    near = {"id": "Q1", "lat": 25.77, "lng": -80.19, "_sl": 5, "_keep": True}
    far = {"id": "Q2", "lat": 50.98, "lng": 4.69, "_sl": 5, "_keep": True}
    base = [{"id": "Q1", "lat": 25.77, "lng": -80.19, "_sl": 9}]
    assert [x["id"] for x in be.merge_always_keep(base, [near, far], 25.8, -80.29)] == ["Q1"]   # already present, far one outside 30 km
    assert [x["id"] for x in be.merge_always_keep([], [near, far], 25.8, -80.29)] == ["Q1"]
    assert [x["id"] for x in be.merge_always_keep([], [near, far], 50.85, 4.35)] == ["Q2"]       # Werchter is within 30 km of Brussels


def test_always_keep_festival_survives_the_cap_but_still_counts_against_it():
    many = {"results": {"bindings": [row(f"Q{i}", f"F{i}", sl=str(100 - i)) for i in range(1, 30)]}}
    keep = be.parse_always_keep([row("Q957459", "Ultra", sl="2", coord="Point(-73.5 45.5)")], TODAY, KEEP)

    def get(u):
        return json.dumps(many if "SERVICE wikibase:around" in __import__("urllib.parse").parse.unquote_plus(u) else {"results": {"bindings": []}})

    out = be.fetch_recurring(get, 45.5, -73.5, TODAY, keep)
    assert len(out) == be.MAX_RECURRING and "Q957459" in [o["id"] for o in out]
    assert all(not k.startswith("_") for o in out for k in o)
    assert [o["id"] for o in be.fetch_recurring(get, 45.5, -73.5, TODAY)].count("Q957459") == 0   # without the list it is not there


def test_fetch_always_keep_failures_and_main_flow():
    assert be.fetch_always_keep(lambda u: None, TODAY) is None
    assert be.fetch_always_keep(lambda u: "nope", TODAY) is None
    assert be.fetch_always_keep(lambda u: "{}", TODAY, {}) == []
    raw = json.dumps({"results": {"bindings": [row("Q957459", "Ultra", coord="Point(-80.19 25.77)")]}})
    assert [o["id"] for o in be.fetch_always_keep(lambda u: raw, TODAY)] == ["Q957459"]


def test_merge_always_keep_flags_an_item_the_query_already_returned():
    items = [{"id": f"Q{i}", "lat": 1.0, "lng": 1.0, "_sl": 50 - i, "_ev": True} for i in range(2, 30)]
    items.append({"id": "Q1", "lat": 1.0, "lng": 1.0, "_sl": 2, "_ev": False})   # returned, but would lose the cap
    keep = [{"id": "Q1", "lat": 1.0, "lng": 1.0, "_sl": 2, "_keep": True, "_ev": True}]
    out = be.pick_recurring(be.merge_always_keep(items, keep, 1.0, 1.0))
    assert len(out) == be.MAX_RECURRING and "Q1" in [x["id"] for x in out]
