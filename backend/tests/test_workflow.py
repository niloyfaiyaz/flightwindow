"""Config, multi-city search, shortlist comparison and response caching."""
import json
from copy import deepcopy

import httpx
import pytest
from fastapi.testclient import TestClient

import app_config
from app_config import AppConfig, Cache, ConfigError, Limits, Preset, load_app_config
from comparison_schemas import RouteContext
from main import app
from providers.duffel import DuffelError, normalize_multi_city
from flight_schemas import MultiCitySearch
from services.comparison import build_comparison
from services.ttl_cache import TTLCache

client = TestClient(app)
RT = {"origin": "SFO", "destination": "SIN", "departure_date": "2026-10-14",
      "return_date": "2026-10-22", "cabin_class": "economy", "adults": 1}
MC = {"legs": [{"origin": "SFO", "destination": "LHR", "departure_date": "2026-10-14"},
               {"origin": "LHR", "destination": "CDG", "departure_date": "2026-10-18"},
               {"origin": "CDG", "destination": "SFO", "departure_date": "2026-10-25"}]}


def airport(code):
    return {"iata_code": code, "name": f"Test {code}", "time_zone": "UTC"}


def slice_(origin, destination, day, hours=5):
    return {"duration": f"PT{hours}H", "segments": [{
        "origin": airport(origin), "destination": airport(destination),
        "departing_at": f"{day}T08:00:00", "arriving_at": f"{day}T{8 + hours:02d}:00:00",
        "duration": f"PT{hours}H", "marketing_carrier": {"name": "Test Air", "iata_code": "TA"},
        "operating_carrier": {"name": "Test Air"}, "marketing_carrier_flight_number": "1",
        "passengers": [], "stops": []}]}


def offer(identifier, amount, slices):
    return {"id": identifier, "owner": {"name": "Test Air"}, "total_amount": amount,
            "total_currency": "USD", "live_mode": False, "slices": slices}


def rt_payload(prefix, depart="2026-10-14", ret="2026-10-22"):
    return {"data": {"live_mode": False, "offers": [
        offer(f"{prefix}1", "500.00", [slice_("SFO", "SIN", depart, 9), slice_("SIN", "SFO", ret, 9)]),
        offer(f"{prefix}2", "650.00", [slice_("SFO", "SIN", depart, 7), slice_("SIN", "SFO", ret, 7)]),
    ]}}


def mc_payload():
    legs = [slice_("SFO", "LHR", "2026-10-14", 10), slice_("LHR", "CDG", "2026-10-18", 1),
            slice_("CDG", "SFO", "2026-10-25", 11)]
    cheaper = deepcopy(legs)
    cheaper[0]["duration"] = "PT14H"
    return {"data": {"live_mode": False, "offers": [offer("mc1", "1200.00", legs), offer("mc2", "990.00", cheaper)]}}


def json_handler(payload, seen=None):
    def handle(request):
        if seen is not None:
            seen.append(json.loads(request.content))
        return httpx.Response(200, json=payload)
    return handle


# ---- config -----------------------------------------------------------------

def test_public_config_exposes_defaults_limits_and_presets_only():
    body = client.get("/api/config").json()
    assert set(body) == {"search", "limits", "presets"}
    assert body["limits"]["max_shortlist"] == 5 and body["search"]["currency"] == "USD"


def test_repository_config_file_is_valid():
    config = load_app_config()
    assert config.presets and all(preset.id for preset in config.presets)


@pytest.mark.parametrize("content", ["{not json", json.dumps({"limits": {"max_shortlist": 9}}),
                                     json.dumps({"unknown": 1})])
def test_invalid_config_fails_fast(tmp_path, monkeypatch, content):
    monkeypatch.delenv("FLIGHTWINDOW_CONFIG", raising=False)
    path = tmp_path / "config.json"
    path.write_text(content)
    with pytest.raises(ConfigError):
        load_app_config(path)


def test_missing_config_uses_defaults(tmp_path, monkeypatch):
    monkeypatch.delenv("FLIGHTWINDOW_CONFIG", raising=False)
    assert load_app_config(tmp_path / "absent.json") == AppConfig()


def test_preset_windows_must_fit_limits():
    with pytest.raises(ValueError):
        AppConfig(limits=Limits(max_window_days=7),
                  presets=[Preset(id="wide", name="Wide", depart_in_days=(1, 7), trip_length_days=(2, 5))])


# ---- multi-city -------------------------------------------------------------

def test_multi_city_request_body_and_comparison(provider_http):
    seen = []
    provider_http(json_handler(mc_payload(), seen))
    response = client.post("/api/multi-city", json={**MC, "max_connections": 0, "cabin_class": "business", "adults": 2})
    assert response.status_code == 200
    body = response.json()
    sent = seen[0]["data"]
    assert [item["origin"] for item in sent["slices"]] == ["SFO", "LHR", "CDG"]
    assert sent["max_connections"] == 0 and sent["cabin_class"] == "business" and len(sent["passengers"]) == 2
    assert len(body["offers"][0]["journeys"]) == 3
    cheapest = next(c for c in body["comparison"]["candidates"] if "cheapest" in c["categories"])
    assert cheapest["offer_id"] == "mc2"
    assert cheapest["travel_dates"] == ["2026-10-14", "2026-10-18", "2026-10-25"]


def test_round_trip_omits_max_connections_unless_set(provider_http):
    seen = []
    provider_http(json_handler(rt_payload("a"), seen))
    client.post("/api/flights", json=RT)
    client.post("/api/flights", json={**RT, "max_connections": 1})
    assert "max_connections" not in seen[0]["data"] and seen[1]["data"]["max_connections"] == 1


@pytest.mark.parametrize("legs", [
    MC["legs"][:1],
    [MC["legs"][1], MC["legs"][0]],
    [{"origin": "SFO", "destination": "SFO", "departure_date": "2026-10-14"}, MC["legs"][1]],
])
def test_multi_city_validation(legs):
    assert client.post("/api/multi-city", json={"legs": legs}).status_code == 422


def test_multi_city_leg_limit_comes_from_config(monkeypatch):
    monkeypatch.setattr(app_config, "_current", AppConfig(limits=Limits(max_multi_city_legs=2)))
    response = client.post("/api/multi-city", json=MC)
    assert response.status_code == 422 and "at most 2 legs" in response.json()["detail"]


def test_multi_city_rejects_mismatched_slices():
    payload = mc_payload()
    payload["data"]["offers"][0]["slices"].pop()
    with pytest.raises(DuffelError):
        normalize_multi_city(payload, MultiCitySearch(**MC))


# ---- shortlist --------------------------------------------------------------

def test_shortlist_compares_offers_from_different_date_pairs(provider_http):
    provider_http(json_handler(rt_payload("a")))
    client.post("/api/flights", json=RT)
    provider_http(json_handler(rt_payload("b", "2026-10-15", "2026-10-23")))
    client.post("/api/flights", json={**RT, "departure_date": "2026-10-15", "return_date": "2026-10-23"})
    response = client.post("/api/shortlist/compare", json={"offer_ids": ["a1", "b2", "b1"]})
    assert response.status_code == 200
    comparison = response.json()["comparison"]
    # Hand-picked: every option is a candidate, not only category winners.
    assert {c["offer_id"] for c in comparison["candidates"]} == {"a1", "b1", "b2"}
    dates = {c["offer_id"]: c["travel_dates"] for c in comparison["candidates"]}
    assert dates["a1"] == ["2026-10-14", "2026-10-22"] and dates["b1"] == ["2026-10-15", "2026-10-23"]
    import main
    snapshot = main.comparison_store.get(response.json()["comparison_id"])
    assert snapshot.route.kind == "shortlist" and snapshot.route.departure_date is None


def test_shortlist_rejects_unknown_or_expired_offers():
    response = client.post("/api/shortlist/compare", json={"offer_ids": ["never-seen", "other"]})
    assert response.status_code == 410


def test_shortlist_rejects_mixed_routes(provider_http):
    provider_http(json_handler(rt_payload("a")))
    client.post("/api/flights", json=RT)
    provider_http(json_handler(mc_payload()))
    client.post("/api/multi-city", json=MC)
    assert client.post("/api/shortlist/compare", json={"offer_ids": ["a1", "mc1"]}).status_code == 422


@pytest.mark.parametrize("ids", [["one"], ["a", "a"], ["a", "b", "c", "d", "e", "f"]])
def test_shortlist_request_validation(ids):
    assert client.post("/api/shortlist/compare", json={"offer_ids": ids}).status_code == 422


def test_shortlist_size_limit_comes_from_config(monkeypatch):
    monkeypatch.setattr(app_config, "_current", AppConfig(limits=Limits(max_shortlist=2)))
    assert client.post("/api/shortlist/compare", json={"offer_ids": ["a", "b", "c"]}).status_code == 422


def test_include_all_keeps_every_distinct_offer(comparison_offers, make_offer):
    offers = comparison_offers + [make_offer('extra', '120.00', 2100, 3)]
    assert len(build_comparison(offers).candidates) == 3
    assert len(build_comparison(offers, include_all=True).candidates) == 4


# ---- caching ----------------------------------------------------------------

def test_offer_cache_reuses_duffel_response(provider_http, monkeypatch):
    monkeypatch.setattr(app_config, "_current", AppConfig(cache=Cache(offers_ttl_seconds=60)))
    calls = []
    provider_http(json_handler(rt_payload("a"), calls))
    first = client.post("/api/flights", json=RT).json()
    second = client.post("/api/flights", json=RT).json()
    assert len(calls) == 1
    # Each response still gets its own comparison snapshot.
    assert first["comparison_id"] != second["comparison_id"]
    client.post("/api/flights", json={**RT, "adults": 2})
    assert len(calls) == 2


def test_fare_cache_hit_skips_provider(provider_http, monkeypatch, provider_row):
    monkeypatch.setattr(app_config, "_current", AppConfig(cache=Cache(fares_ttl_seconds=60)))
    count = 0

    def handle(request):
        nonlocal count
        count += 1
        return httpx.Response(200, json={"success": True, "data": [provider_row]})
    provider_http(handle)
    params = {"origin": "SFO", "destination": "SIN", "depart_date": "2026-10-14", "return_date": "2026-10-22"}
    client.get("/api/fares", params=params)
    client.get("/api/fares", params={**params, "origin": "sfo"})
    assert count == 1


def test_ttl_cache_expiry_capacity_and_disable():
    now = [0.0]
    cache = TTLCache(10, 2, clock=lambda: now[0])
    cache.put("a", 1); cache.put("b", 2); cache.put("c", 3)
    assert cache.get("a") is None and cache.get("c") == 3
    now[0] = 11
    assert cache.get("c") is None
    disabled = TTLCache(0)
    disabled.put("a", 1)
    assert disabled.get("a") is None


def test_store_accepts_route_context(comparison_offers):
    from services.comparison_store import ComparisonStore
    store = ComparisonStore()
    identifier = store.put(RouteContext(kind="shortlist", origin="SFO", destination="SIN"), False,
                           build_comparison(comparison_offers))
    assert store.get(identifier).route.kind == "shortlist"


def test_large_search_does_not_evict_earlier_shortlist_offers(provider_http, monkeypatch):
    # Regression: per-offer capacity let one 1,000+ offer response evict the previous date pair.
    monkeypatch.setattr(app_config, "_current", AppConfig(cache=Cache(shortlist_search_capacity=2)))
    provider_http(json_handler(rt_payload("a")))
    client.post("/api/flights", json=RT)
    big = rt_payload("b", "2026-10-15", "2026-10-23")
    template = big["data"]["offers"][0]
    big["data"]["offers"] = [{**template, "id": f"b{index}", "total_amount": f"{500 + index}.00"} for index in range(300)]
    provider_http(json_handler(big))
    client.post("/api/flights", json={**RT, "departure_date": "2026-10-15", "return_date": "2026-10-23"})
    assert client.post("/api/shortlist/compare", json={"offer_ids": ["a1", "b250"]}).status_code == 200
