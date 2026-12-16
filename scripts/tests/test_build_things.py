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
    fr = "{{voir | nom=Château | latitude=45,5 | longitude=-73.5 | description=Un château fort du centre. Du {{s|XVII}} siècle. | wikidata=Q9}}\n{{faire | nom=Balade}}"
    items = bt.parse_listings(fr)
    assert items[0]["kind"] == "see" and items[0]["name"] == "Château"
    assert (items[0]["lat"], items[0]["lon"]) == (45.5, -73.5)
    assert items[0]["text"] == "Un château fort du centre."   # the sentence holding an unrenderable template is dropped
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


# ── Wave 4 review fixes ─────────────────────────────────────────────────────

DEST = {"code": "TST", "city": "Testville", "country": "Testland", "lat": 12.5, "lon": -61.25}


def _en(listings, pages=None):
    pages = pages or [{"title": "Testville", "revid": 1}]
    return {"title": "Testville", "revid": 1, "listings": listings, "pages": pages}


def _l(name, kind="see", text="", lat=None, lon=None, page="Testville", **kw):
    return dict({"kind": kind, "name": name, "alt": "", "text": text, "lat": lat, "lon": lon, "url": None,
                 "wikidata": None, "_page": page}, **kw)


def test_sources_list_only_articles_that_gave_items():
    en = _en([_l(f"Place {i}", text=f"A sentence about place number {i}.", lat=12.5, lon=-61.25 + i * 0.01, page="Testville/Harbour")
              for i in range(7)], pages=[{"title": "Testville", "revid": 1}, {"title": "Testville/Harbour", "revid": 2},
                                          {"title": "Testville/Unused", "revid": 3}])
    doc = bt.build_document("TST", en, None, [], TODAY, DEST)
    assert [s["title"] for s in doc["sources"]] == ["Testville/Harbour"]       # not the main article, not the unused district
    assert all(not k.startswith("_") for i in doc["items"] for k in i)


def test_no_wikivoyage_item_means_no_wikivoyage_source():
    resp = json.loads((FIX / "things_overpass.json").read_text(encoding="utf-8"))
    osm = bt.parse_osm(resp, 12.5, -61.25)
    doc = bt.build_document("TST", _en([]), None, osm, TODAY, DEST)
    assert [s["name"] for s in doc["sources"]] == ["OpenStreetMap"]


def test_french_source_only_when_a_french_name_or_text_was_used():
    en = _en([_l("Old Fort", text="A stone fort on the hill above the harbour.", lat=12.5, lon=-61.25, wikidata="Q1")] * 1)
    fr = {"title": "Testville", "revid": 9, "listings": [_l("Vieux fort", text="Un fort de pierre sur la colline.", lat=12.5, lon=-61.25, wikidata="Q1")],
          "pages": [{"title": "Testville", "revid": 9}]}
    doc = bt.build_document("TST", en, fr, [], TODAY, DEST)
    assert [(s["lang"], s["revid"]) for s in doc["sources"]] == [("en", 1), ("fr", 9)]
    fr["listings"][0]["wikidata"] = "Q2"
    fr["listings"][0]["name"] = "Autre chose"
    assert [s["lang"] for s in bt.build_document("TST", en, fr, [], TODAY, DEST)["sources"]] == ["en"]


def test_article_of_another_city_is_rejected():
    far = [_l(f"X{i}", lat=45.0 + i * 0.01, lon=-75.0) for i in range(5)]
    assert not bt.is_this_city(bt.article_center("", far), DEST)
    near = [_l(f"X{i}", lat=12.5 + i * 0.01, lon=-61.25) for i in range(5)]
    assert bt.is_this_city(bt.article_center("", near), DEST)
    assert bt.is_this_city(bt.article_center("", far[:2]), DEST)              # too few coordinates to tell
    assert bt.article_center("{{geo|45.1|-75.2|zoom=10}}", []) == (45.1, -75.2)
    assert not bt.is_this_city((12.5, -59.0), DEST) and bt.is_this_city((12.5, -60.3), dict(DEST), "MRU")


def test_far_coordinates_dropped_item_kept():
    it = {"kind": "see", "name": "Utah Grizzlies", "text": "", "lat": 40.0, "lon": 111.0, "src": "wikivoyage"}
    near = {"kind": "see", "name": "Old Fort", "lat": 12.51, "lon": -61.25, "src": "wikivoyage"}
    out = bt.clean_items([it, near], DEST)
    assert [i["name"] for i in out] == ["Utah Grizzlies", "Old Fort"]
    assert "lat" not in out[0] and "lon" not in out[0] and out[1]["lat"] == 12.51


def test_social_links_dropped():
    for u in ("https://www.facebook.com/x", "https://m.facebook.com/x", "https://instagram.com/x", "https://fb.me/x", "https://l.instagram.com/?u=1"):
        assert bt.https_only(u) is None
    assert bt.https_only("https://www.facebookish.example/") == "https://www.facebookish.example/"
    assert bt.https_only("https://museum.example/") == "https://museum.example/"
    it = {"kind": "see", "name": "A", "url": "https://www.facebook.com/a", "src": "wikivoyage"}
    assert "url" not in bt.clean_items([it])[0]


def test_sentences_with_money_or_phone_are_removed():
    assert bt.clean_text("Open daily and worth a visit. Entry is US$10 for adults. Great views from the top.") == \
        "Open daily and worth a visit. Great views from the top."
    for amt in ("Tickets cost 15 €.", "Adults pay £8.50 at the gate.", "Costs 200 MXN per person.", "Entry ₹500.", "About CAD 20 each.", "It is 12 dollars."):
        assert bt.MONEY.search(amt), amt
    assert not bt.MONEY.search("Built in 1904 and restored in 2010 for 3 million visitors.")
    assert bt.clean_text("Only a price here. It costs $5.") == ""     # nothing meaningful remains
    assert bt.clean_text("A fine little museum. Phone: +1 555 123 4567.") == "A fine little museum."
    assert bt.clean_text("+Mobile: 9849132746 reservations only please") == ""


def test_junk_texts_are_dropped():
    assert bt.clean_text("Baseball") == ""                                   # under 20 characters
    assert bt.clean_text("Local hockey.") == ""
    assert bt.clean_text("music venue with a long enough description") == ""   # starts in lower case
    assert bt.clean_text("A real description of the museum.") == "A real description of the museum."


def test_truncation_keeps_parentheses_balanced():
    s = "The old harbour (built in 1820 by the navy and expanded in the following decades " + "with many warehouses " * 12 + ") is lovely."
    out = bt.truncate_sentence(s, 120)
    assert out.count("(") == out.count(")") and len(out) <= 121
    assert bt.fix_parens("A long enough sentence. Then (an aside that never closes and goes on") == "A long enough sentence."
    assert bt.fix_parens("An unclosed aside right here (and then it stops") == "An unclosed aside right here…"
    assert bt.fix_parens("Starts mid) thought here") == ""
    assert bt.fix_parens("Balanced (fine) text.") == "Balanced (fine) text."


def test_near_duplicates_keep_the_one_with_text_preferring_wikivoyage():
    a = {"kind": "see", "name": "Museu da Marioneta", "lat": 38.7, "lon": -9.15, "src": "osm"}
    b = {"kind": "see", "name": "Marioneta Museum", "text": "The museum of puppets.", "lat": 38.7003, "lon": -9.15, "src": "wikivoyage", "url": "https://m.example/"}
    c = {"kind": "see", "name": "Marioneta Gift Shop", "lat": 38.7001, "lon": -9.15, "src": "osm", "text": "Souvenirs of puppets here."}
    far = {"kind": "see", "name": "Marioneta Palace", "lat": 38.75, "lon": -9.15, "src": "wikivoyage"}
    out = bt.clean_items([a, b, c, far], {"city": "Lisbon", "country": "Portugal", "lat": 38.7, "lon": -9.15})
    assert [i["name"] for i in out] == ["Marioneta Museum", "Marioneta Gift Shop", "Marioneta Palace"]
    assert out[0]["url"] == "https://m.example/"
    # the destination's own name is not enough to call two places one
    x = {"kind": "see", "name": "Cancun Wax Museum", "lat": 21.1, "lon": -86.8, "src": "osm"}
    y = {"kind": "see", "name": "Skywheel Cancun", "lat": 21.1001, "lon": -86.8, "src": "osm"}
    assert len(bt.clean_items([x, y], {"city": "Cancun", "country": "Mexico", "lat": 21.1, "lon": -86.8})) == 2


def test_osm_junk_names_and_non_latin_twins():
    resp = {"elements": [
        {"type": "node", "lat": 12.5, "lon": -61.25, "tags": {"name": "Ile aux Aigrettes - Booking", "tourism": "attraction"}},
        {"type": "node", "lat": 12.51, "lon": -61.25, "tags": {"name": "Portugal", "tourism": "attraction"}},
        {"type": "node", "lat": 12.52, "lon": -61.25, "tags": {"name": "Real Tower", "tourism": "attraction"}},
    ]}
    names = [o["name"] for o in bt.parse_osm(resp, 12.5, -61.25, countries={"portugal"})]
    assert names == ["Real Tower"]
    twins = [{"kind": "see", "name": "展望デッキ", "lat": 35.0, "lon": 139.0, "src": "osm"},
             {"kind": "see", "name": "Observation Deck", "lat": 35.0003, "lon": 139.0, "src": "osm"},
             {"kind": "see", "name": "寺", "lat": 36.0, "lon": 139.0, "src": "osm"}]
    assert [i["name"] for i in bt.clean_items(twins)] == ["Observation Deck", "寺"]


def test_weak_french_matches_are_dropped():
    en = [{"kind": "see", "name": "Maison Tavel", "wikidata": None, "lat": 46.2, "lon": 6.14},
          {"kind": "see", "name": "Parc Phoenix", "wikidata": None, "lat": 43.7, "lon": 7.2}]
    fr = [{"kind": "see", "name": "Site archéologique de la cathédrale", "text": "Fouilles.", "wikidata": None, "lat": 46.2002, "lon": 6.14},
          {"kind": "see", "name": "Parc Phœnix", "text": "Un grand parc.", "wikidata": None, "lat": 43.7001, "lon": 7.2}]
    bt.attach_french(en, fr)
    assert "textFr" not in en[0] and "nameFr" not in en[0]      # nearby, but not the same name: no French
    assert en[1]["textFr"] == "Un grand parc."
    old = {"kind": "see", "name": "Maison Tavel", "nameFr": "Site archéologique", "textFr": "Fouilles de la cathédrale.", "src": "wikivoyage"}
    assert "textFr" not in bt.clean_items([old])[0]


def test_prune_sources_of_an_old_file():
    doc = {"items": [{"kind": "see", "name": "A", "src": "osm"}],
           "sources": [{"name": "Wikivoyage", "lang": "en"}, {"name": "OpenStreetMap"}]}
    assert [s["name"] for s in bt.prune_sources(doc)["sources"]] == ["OpenStreetMap"]
    doc = {"items": [{"kind": "see", "name": "A", "src": "wikivoyage"}],
           "sources": [{"name": "Wikivoyage", "lang": "en"}, {"name": "Wikivoyage", "lang": "fr"}]}
    assert [s["lang"] for s in bt.prune_sources(doc)["sources"]] == ["en"]


def test_committed_files_follow_the_rules():
    root = SCRIPTS.parent / "public" / "data" / "things"
    dests = {d["code"]: d for d in bt.all_destinations()}
    files = sorted(root.glob("*.json"))
    assert len(files) > 100
    for f in files:
        doc = json.loads(f.read_text(encoding="utf-8"))
        wv = [i for i in doc["items"] if i["src"] == "wikivoyage"]
        assert bool([s for s in doc["sources"] if s["name"] == "Wikivoyage"]) <= bool(wv), f.name
        for i in doc["items"]:
            assert not bt.SOCIAL.match(i.get("url", "")), (f.name, i["name"])
            for k in ("text", "textFr"):
                v = i.get(k)
                if v:
                    assert len(v) >= bt.MIN_TEXT and not v[0].islower() and v.count("(") == v.count(")") and not bt.MONEY.search(v) and not bt.PHONE.search(v), (f.name, v)
            km = bt.far_km(i, dests[f.stem])
            assert km is None or km <= bt.FAR_KM, (f.name, i["name"])


def test_page_of_item_finds_the_listing_article():
    by_page = {"Testville": [_l("Old Fort")], "Testville/Harbour": [_l("Boat trip"), _l("Phare", text="Un phare sur la jetée du port.")]}
    assert bt.page_of_item({"name": "Boat trip"}, "en", by_page) == "Testville/Harbour"
    assert bt.page_of_item({"name": "Old Fort"}, "en", by_page) == "Testville"
    assert bt.page_of_item({"name": "Lighthouse", "nameFr": "Phare"}, "fr", by_page) == "Testville/Harbour"
    assert bt.page_of_item({"name": "Elsewhere"}, "en", by_page) is None
