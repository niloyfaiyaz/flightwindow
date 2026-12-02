import httpx
import pytest
from fastapi.testclient import TestClient

from config import get_travelpayouts_token
from main import app
from providers.travelpayouts import ProviderError, WEEK_MATRIX_URL, normalize_response

PARAMS = {
    "origin": "SFO",
    "destination": "SIN",
    "depart_date": "2026-10-14",
    "return_date": "2026-10-22",
}
CONTEXT = {"origin": "SFO", "destination": "SIN", "currency": "USD"}


def test_normalization(provider_row):
    result = normalize_response({"success": True, "data": [provider_row]}, **CONTEXT)
    assert result.model_dump(mode="json") == {
        **CONTEXT,
        "fares": [{
            "depart_date": "2026-10-14",
            "return_date": "2026-10-22",
            "price": 693,
            "stops": 0,
            "duration_minutes": 1945,
            "observed_at": "2026-09-23T14:43:22Z",
            "provider": "Test seller",
        }],
        "origin_city": None,
        "destination_city": None,
    }


@pytest.mark.parametrize("missing", [True, False])
def test_optional_metadata(provider_row, missing):
    for field in ["duration", "gate"]:
        if missing:
            provider_row.pop(field)
        else:
            provider_row[field] = None
    result = normalize_response({"success": True, "data": [provider_row]}, **CONTEXT)
    assert result.fares[0].duration_minutes is None
    assert result.fares[0].provider is None


@pytest.mark.parametrize("payload", [
    None, [], {}, {"success": False, "data": []},
    {"success": "true", "data": []}, {"success": True},
    {"success": True, "data": None}, {"success": True, "data": "bad"},
    {"success": True, "data": {"unexpected": []}},
    {"success": True, "data": [None]},
])
def test_malformed_envelopes(payload):
    with pytest.raises(ProviderError):
        normalize_response(payload, **CONTEXT)


@pytest.mark.parametrize("field,value", [
    ("value", -1), ("value", True), ("value", "693"),
    ("value", float("nan")), ("value", float("inf")),
    ("number_of_changes", -1), ("number_of_changes", 1.5),
    ("number_of_changes", False), ("duration", -1), ("duration", "1945"),
    ("depart_date", "2026-02-30"), ("depart_date", 12345),
    ("return_date", "2026-10-01"), ("found_at", "not-a-date"),
    ("found_at", "2026-09-23T14:43:22"), ("found_at", 12345),
    ("origin", "LAX"), ("destination", "JFK"), ("gate", {}),
])
def test_malformed_fares(provider_row, field, value):
    provider_row[field] = value
    with pytest.raises(ProviderError):
        normalize_response({"success": True, "data": [provider_row]}, **CONTEXT)


def test_missing_required_field_and_mixed_results(provider_row):
    invalid = dict(provider_row)
    invalid.pop("value")
    with pytest.raises(ProviderError):
        normalize_response({"success": True, "data": [provider_row, invalid]}, **CONTEXT)


def test_endpoint_request_contract(provider_http, provider_row):
    def respond(request):
        assert str(request.url).split("?")[0] == WEEK_MATRIX_URL
        assert request.method == "GET"
        assert request.headers["X-Access-Token"] == "test-only-placeholder"
        assert "token" not in request.url.params
        assert dict(request.url.params) == {
            **PARAMS, "currency": "usd", "show_to_affiliates": "true"
        }
        assert request.extensions["timeout"]["read"] == 10.0
        return httpx.Response(200, json={"success": True, "data": [provider_row]})

    provider_http(respond)
    with TestClient(app) as client:
        response = client.get("/api/fares", params={**PARAMS, "origin": "sfo"})
    assert response.status_code == 200
    assert response.json()["currency"] == "USD"
    assert response.json()["fares"][0]["price"] == 693
    assert "test-only-placeholder" not in response.text
    assert "extra_provider_field" not in response.text
    assert "found_at" not in response.text


@pytest.mark.parametrize("data", [[], {}])
def test_empty_fares(provider_http, data):
    provider_http(lambda request: httpx.Response(200, json={"success": True, "data": data}))
    with TestClient(app) as client:
        response = client.get("/api/fares", params=PARAMS)
    assert response.status_code == 200
    assert response.json() == {**CONTEXT, "fares": [], "origin_city": None, "destination_city": None}


def test_explicit_currency(provider_http):
    def respond(request):
        assert request.url.params["currency"] == "eur"
        return httpx.Response(200, json={"success": True, "data": []})

    provider_http(respond)
    with TestClient(app) as client:
        response = client.get("/api/fares", params={**PARAMS, "currency": "eur"})
    assert response.status_code == 200
    assert response.json()["currency"] == "EUR"


@pytest.mark.parametrize("token", [None, "", "   "])
def test_missing_token_and_independent_health(monkeypatch, token):
    if token is None:
        monkeypatch.delenv("TRAVELPAYOUTS_TOKEN", raising=False)
    else:
        monkeypatch.setenv("TRAVELPAYOUTS_TOKEN", token)
    with TestClient(app) as client:
        response = client.get("/api/fares", params=PARAMS)
        assert response.status_code == 503
        assert "TRAVELPAYOUTS_TOKEN" in response.json()["detail"]
        assert client.get("/api/health").json() == {"status": "ok"}


def test_config_reads_and_trims_environment(monkeypatch):
    monkeypatch.setenv("TRAVELPAYOUTS_TOKEN", "  test-only-placeholder  ")
    assert get_travelpayouts_token() == "test-only-placeholder"


@pytest.mark.parametrize("status", [301, 401, 403, 429, 500, 503])
def test_provider_http_errors_are_sanitized(provider_http, status):
    provider_http(lambda request: httpx.Response(
        status, text="sensitive-provider-body test-only-placeholder",
        headers={"Location": "https://example.com"},
    ))
    with TestClient(app) as client:
        response = client.get("/api/fares", params=PARAMS)
    assert response.status_code == 502
    assert "sensitive-provider-body" not in response.text
    assert "test-only-placeholder" not in response.text


@pytest.mark.parametrize("error,status", [
    (httpx.ReadTimeout, 504), (httpx.ConnectTimeout, 504), (httpx.ConnectError, 502),
])
def test_network_errors(provider_http, error, status):
    def fail(request):
        raise error("sensitive-provider-details", request=request)

    provider_http(fail)
    with TestClient(app) as client:
        response = client.get("/api/fares", params=PARAMS)
    assert response.status_code == status
    assert "sensitive-provider-details" not in response.text


@pytest.mark.parametrize("body", [
    "not JSON", '{"success":false,"error":"sensitive-provider-details"}',
    '{"success":true,"data":[{"value":693}]}',
])
def test_invalid_provider_response_returns_502(provider_http, body):
    provider_http(lambda request: httpx.Response(200, text=body))
    with TestClient(app) as client:
        response = client.get("/api/fares", params=PARAMS)
    assert response.status_code == 502
    assert "sensitive-provider-details" not in response.text


@pytest.mark.parametrize("overrides", [
    {"origin": "SF"}, {"destination": "S1N"}, {"currency": "US"},
    {"depart_date": "2026-02-30"}, {"return_date": "2026-10-01"},
    {"depart_date": "not-a-date"},
])
def test_invalid_query_does_not_call_provider(overrides):
    with TestClient(app) as client:
        response = client.get("/api/fares", params={**PARAMS, **overrides})
    assert response.status_code == 422


def test_required_query_parameters():
    with TestClient(app) as client:
        assert client.get("/api/fares").status_code == 422


# ---- airport searches answered with metropolitan city codes (JFK -> NYC) ----

def city_handler(provider_row, cities, lookups):
    def respond(request):
        if request.url.host == "api.duffel.com":
            code = request.url.params["query"]
            lookups.append(code)
            if code not in cities:
                return httpx.Response(503)
            rows = [{"type": "airport", "iata_code": code, "iata_city_code": cities[code], "name": "x"}] if cities[code] else []
            return httpx.Response(200, json={"data": rows})
        return httpx.Response(200, json={"success": True, "data": [{**provider_row, "origin": "SFO", "destination": "LON"}]})
    return respond


def test_city_code_rows_are_accepted_and_disclosed(provider_http, provider_row):
    lookups = []
    provider_http(city_handler(provider_row, {"LHR": "LON"}, lookups))
    with TestClient(app) as client:
        response = client.get("/api/fares", params={**PARAMS, "destination": "LHR"})
        client.get("/api/fares", params={**PARAMS, "destination": "LHR", "depart_date": "2026-10-15"})
    assert response.status_code == 200
    body = response.json()
    assert body["destination"] == "LHR" and body["destination_city"] == "LON" and body["origin_city"] is None
    assert body["fares"][0]["price"] == 693
    assert lookups == ["LHR"]  # resolved once, then cached


@pytest.mark.parametrize("cities", [{"LHR": "PAR"}, {"LHR": None}, {}])
def test_unconfirmed_city_codes_are_still_rejected(provider_http, provider_row, cities):
    # Wrong city, airport without a city, or lookup failure: fail closed as before.
    provider_http(city_handler(provider_row, cities, []))
    with TestClient(app) as client:
        assert client.get("/api/fares", params={**PARAMS, "destination": "LHR"}).status_code == 502


def test_city_lookup_failure_is_not_cached(provider_http, provider_row):
    lookups = []
    cities = {}
    provider_http(city_handler(provider_row, cities, lookups))
    with TestClient(app) as client:
        assert client.get("/api/fares", params={**PARAMS, "destination": "LHR"}).status_code == 502
        cities["LHR"] = "LON"
        assert client.get("/api/fares", params={**PARAMS, "destination": "LHR"}).status_code == 200
    assert lookups == ["LHR", "LHR"]


def test_normalization_without_resolver_keeps_strict_route(provider_row):
    with pytest.raises(ProviderError):
        normalize_response({"success": True, "data": [{**provider_row, "destination": "XSP"}]}, **CONTEXT)
