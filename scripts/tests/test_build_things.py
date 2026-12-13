"""Tests for scripts/build-things.py with saved fixtures (no network)."""

import importlib.util
import json
import pathlib
import sys
from datetime import date

SCRIPTS = pathlib.Path(__file__).resolve().parents[1]
FIX = pathlib.Path(__file__).resolve().parent / "fixtures"


def _load():
    name = "build_things"
    if name in sys.modules:
        return sys.modules[name]
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / "build-things.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


bt = _load()
PAGES = bt.parse_export((FIX / "things_export_en.xml").read_text(encoding="utf-8"))
TODAY = date(2026, 12, 11)


def test_parse_export_gives_revision_ids():
    assert PAGES["Testville"]["revid"] == 4242
    assert PAGES["Testville/Harbour"]["revid"] == 77
    assert bt.parse_export("") == {}


def test_parse_listings_see_and_do():
    items = bt.parse_listings(PAGES["Testville"]["text"])
    names = [(i["kind"], i["name"]) for i in items]
    assert names == [("see", "Old Fort"), ("see", "No Coords Church"), ("do", "Boat trip"), ("do", "Dive shop")]
    fort = items[0]
    assert (fort["lat"], fort["lon"], fort["wikidata"]) == (12.5, -61.25, "Q123")
    assert fort["url"] == "https://fort.example/"
    assert fort["alt"] == "Fort Vieux"
    assert "'''" not in fort["text"] and "[[" not in fort["text"] and "ref" not in fort["text"]
    assert "1700s" in fort["text"] and "view" in fort["text"]


def test_http_urls_are_dropped_and_entities_decoded():
    items = {i["name"]: i for i in bt.parse_listings(PAGES["Testville"]["text"])}
    assert items["No Coords Church"]["url"] is None
    assert items["No Coords Church"]["lat"] is None
    assert items["Boat trip"]["text"] == "Daily & sunset sails."


def test_listing_template_with_type_and_unit_template():
    items = {i["name"]: i for i in bt.parse_listings(PAGES["Testville"]["text"])}
    assert items["Dive shop"]["kind"] == "do"
    assert items["Dive shop"]["text"] == "Reef diving. 30 m depth."


def test_french_templates():
    fr = "{{voir | nom=Château | latitude=45,5 | longitude=-73.5 | description=Un château. Du {{s|XVII}} siècle. | wikidata=Q9}}\n{{faire | nom=Balade}}"
    items = bt.parse_listings(fr)
    assert items[0]["kind"] == "see" and items[0]["name"] == "Château"
    assert (items[0]["lat"], items[0]["lon"]) == (45.5, -73.5)
    assert items[0]["text"] == "Un château."   # the sentence holding an unrenderable template is dropped
    assert items[1]["kind"] == "do"


def test_nested_templates_and_pipes_in_links():
    tpl = next(bt.iter_templates("x {{see | name=[[A|B]] | content={{unit|1|km}} away. Next {{x|y}} one. }} z"))
    name, p = bt.parse_template(tpl)
    assert name == "see" and p["name"] == "[[A|B]]"
    assert bt.clean_wikitext(p["name"]) == "B"
    assert bt.clean_wikitext(p["content"]).startswith("1 km away")


def test_truncate_at_sentence_boundary():
    s = ("First sentence is here. " * 5) + "Last bit " * 30
    out = bt.truncate_sentence(s, 100)
    assert len(out) <= 100 and out.endswith(".")
    long_word = "word " * 100
    assert bt.truncate_sentence(long_word, 50).endswith("…")
    assert bt.truncate_sentence("Short.", 50) == "Short."


def test_fort_text_is_cut_to_a_sentence():
    fort = bt.parse_listings(PAGES["Testville"]["text"])[0]
    assert len(fort["text"]) <= bt.MAX_TEXT
    assert fort["text"].endswith(".")


def test_subpages_ranked_by_links():
    assert bt.subpage_titles(PAGES["Testville"]["text"], "Testville") == ["Testville/Harbour", "Testville/Old Town"]


def test_redirect_and_disambiguation():
    assert bt.redirect_target("#REDIRECT [[Foo Bar]]") == "Foo Bar"
    assert bt.redirect_target("Normal text") is None
    assert bt.is_disambiguation("{{disambiguation}} Foo")


def test_select_prefers_coordinates_and_text_and_caps():
    items = [{"kind": "see", "name": f"S{i}", "text": "t" if i % 2 else "", "lat": 1.0 if i > 5 else None, "lon": 1.0,
              "url": None, "wikidata": None, "alt": ""} for i in range(30)]
    items += [{"kind": "do", "name": f"D{i}", "text": "t", "lat": None, "lon": None, "url": None, "wikidata": None, "alt": ""}
              for i in range(20)]
    out = bt.select(items)
    assert sum(1 for i in out if i["kind"] == "see") == 12
    assert sum(1 for i in out if i["kind"] == "do") == 8
    assert all(i["lat"] is not None for i in out if i["kind"] == "see")
    assert [i["kind"] for i in out] == sorted((i["kind"] for i in out), key=lambda k: k != "see")


def test_attach_french_by_wikidata_coords_and_name():
    en = [{"kind": "see", "name": "Old Fort", "wikidata": "Q1", "lat": None, "lon": None},
          {"kind": "see", "name": "Harbour", "wikidata": None, "lat": 10.0, "lon": 10.0},
          {"kind": "do", "name": "Boat trip", "wikidata": None, "lat": None, "lon": None},
          {"kind": "see", "name": "Unmatched", "wikidata": None, "lat": None, "lon": None}]
    fr = [{"kind": "see", "name": "Vieux fort", "text": "Un fort.", "wikidata": "Q1", "lat": None, "lon": None},
          {"kind": "see", "name": "Le Harbour", "text": "Un port.", "wikidata": None, "lat": 10.0004, "lon": 10.0},
          {"kind": "do", "name": "Boat Trip", "text": "Sortie.", "wikidata": None, "lat": None, "lon": None}]
    bt.attach_french(en, fr)
    assert en[0]["nameFr"] == "Vieux fort" and en[0]["textFr"] == "Un fort."
    assert en[1]["textFr"] == "Un port."
    assert "nameFr" not in en[2] and en[2]["textFr"] == "Sortie."
    assert "textFr" not in en[3]


def test_parse_osm_filters_and_orders():
    resp = json.loads((FIX / "things_overpass.json").read_text(encoding="utf-8"))
    out = bt.parse_osm(resp, 12.5, -61.25)
    names = [o["name"] for o in out]
    assert names[:2] == ["Fort Rock", "Big Park"]      # wikidata-tagged first
    assert "Small Park" not in names                   # a park without wikidata/wikipedia
    assert "Gift shop museum" not in names             # within 120 m of City Museum, same kind
    assert out[0]["nameFr"] == "Rocher du Fort" and out[0]["url"] == "https://fortrock.example"
    zoo = next(o for o in out if o["name"] == "Zoo Land")
    assert zoo["kind"] == "do" and zoo["url"] is None   # http site dropped


def test_build_document_wikivoyage_then_osm_complement():
    main = bt.parse_listings(PAGES["Testville"]["text"])
    en = {"title": "Testville", "revid": 4242, "listings": [dict(i, _page="Testville") for i in main],
          "pages": [{"title": "Testville", "revid": 4242}]}
    resp = json.loads((FIX / "things_overpass.json").read_text(encoding="utf-8"))
    osm = bt.parse_osm(resp, 12.5, -61.25)
    doc = bt.build_document("TST", en, None, osm, TODAY)
    assert doc["v"] == 1 and doc["code"] == "TST" and doc["asOf"] == "2026-12-11"
    assert {i["src"] for i in doc["items"]} == {"wikivoyage", "osm"}   # 4 < MIN_WV: OSM added
    assert [s["name"] for s in doc["sources"]] == ["Wikivoyage", "OpenStreetMap"]
    assert doc["sources"][0]["revid"] == 4242 and doc["sources"][0]["licence"] == "CC BY-SA 4.0"
    assert doc["sources"][1]["licence"] == "ODbL"
    for it in doc["items"]:
        assert set(it) <= {"kind", "name", "nameFr", "text", "textFr", "lat", "lon", "url", "wikidata", "src"}


def test_build_document_empty_is_none_and_size_capped():
    assert bt.build_document("TST", None, None, [], TODAY) is None
    big = {"v": 1, "code": "X", "asOf": "d", "sources": [],
           "items": [{"kind": "see", "name": "n" * 80, "text": "t" * 220, "src": "osm"} for _ in range(200)]}
    out = bt.shrink(big)
    assert len(bt.encode(out).encode()) <= bt.MAX_BYTES and len(out["items"]) > 10


def test_same_content_ignores_asof():
    a = {"v": 1, "asOf": "2026-01-01", "items": [1]}
    assert bt.same_content(a, dict(a, asOf="2026-12-01"))
    assert not bt.same_content(a, dict(a, items=[2]))


def test_destinations_include_partners():
    codes = {d["code"] for d in bt.all_destinations()}
    assert {"LIS", "PUJ", "SEZ", "MRU", "MLE", "ZNZ", "DPS", "KTM", "CPT", "NBO", "CMB"} <= codes
    sez = next(d for d in bt.all_destinations() if d["code"] == "SEZ")
    assert sez["city"] == "Victoria" and -5 < sez["lat"] < -4
    lis = next(d for d in bt.all_destinations() if d["code"] == "LIS")
    assert lis["city"] == "Lisbon" and 38 < lis["lat"] < 39 and lis["lon"] < -9


def test_wiki_url_quotes():
    assert bt.wiki_url("en", "Lisbon/Belém") == "https://en.wikivoyage.org/wiki/Lisbon/Bel%C3%A9m"
    assert bt.wiki_url("en", "Victoria (Seychelles)") == "https://en.wikivoyage.org/wiki/Victoria_(Seychelles)"
