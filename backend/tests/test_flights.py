from copy import deepcopy
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from config import get_duffel_token
from flight_schemas import FlightSearch
from main import app
from providers.duffel import DuffelError, duration_minutes, elapsed, normalize_response

BODY = {"origin": "SFO", "destination": "SIN", "departure_date": "2026-10-14",
        "return_date": "2026-10-22", "cabin_class": "economy", "adults": 1}
SEARCH = FlightSearch(**BODY)


def airport(code, zone):
    return {"iata_code": code, "name": f"Test airport {code}", "time_zone": zone}


def segment(origin, destination, start, end, duration):
    return {"origin": origin, "destination": destination, "departing_at": start, "arriving_at": end,
            "duration": duration, "marketing_carrier": {"name": "Test Marketing", "iata_code": "TM"},
            "operating_carrier": {"name": "Test Operating"}, "marketing_carrier_flight_number": "123",
            "passengers": [{"cabin_class": "economy", "baggages": [{"type": "checked", "quantity": 1}]}],
            "stops": [], "private_field": "do not forward"}


@pytest.fixture
def payload():
    sfo = airport("SFO", "America/Los_Angeles")
    sin = airport("SIN", "Asia/Singapore")
    hkg = airport("HKG", "Asia/Hong_Kong")
    return {"data": {"live_mode": False, "offers": [{
        "id": "off_test", "owner": {"name": "Test Airline"}, "total_amount": "745.73", "total_currency": "USD",
        "live_mode": False, "expires_at": "2026-09-26T15:00:00Z", "client_key": "private-value",
        "slices": [
            {"duration": "PT19H", "segments": [
                segment(sfo, hkg, "2026-10-14T10:00:00", "2026-10-15T15:00:00", "PT14H"),
                segment(hkg, sin, "2026-10-15T17:00:00", "2026-10-15T20:00:00", "PT3H"),
            ]},
            {"duration": "PT15H", "segments": [
                segment(sin, sfo, "2026-10-22T09:00:00", "2026-10-22T09:00:00", "PT15H"),
            ]},
        ],
    }]}}


def test_normalization(payload):
    response = normalize_response(payload, SEARCH)
    offer = response.offers[0]
    assert response.live_mode is False and offer.live_mode is False
    assert offer.total_amount == "745.73"
    assert offer.outbound.duration_minutes == 1140
    assert offer.inbound.duration_minutes == 900
    assert offer.outbound.stops == 1 and offer.inbound.stops == 0
    assert offer.outbound.layovers[0].duration_minutes == 120
    assert offer.outbound.segments[0].departing_at == "2026-10-14T10:00:00"
    assert offer.outbound.segments[0].operating_airline == "Test Operating"
    assert offer.outbound.segments[0].flight_number == "TM123"
    assert offer.outbound.segments[0].passengers[0].baggages[0].quantity == 1
    assert "private" not in response.model_dump_json()
    assert "client_key" not in response.model_dump_json()


def test_missing_optional_metadata_and_timezone_fallback(payload):
    raw = payload['data']['offers'][0]
    raw.pop('expires_at')
    raw['slices'][0]['duration'] = None
    seg = raw['slices'][0]['segments'][0]
    seg['duration'] = None
    seg.pop('marketing_carrier_flight_number')
    seg['passengers'] = [{}]
    response = normalize_response(payload, SEARCH).offers[0]
    assert response.outbound.duration_minutes == 1140
    assert response.outbound.segments[0].duration_minutes == 840
    assert response.outbound.segments[0].flight_number is None
    assert response.outbound.segments[0].passengers[0].baggages is None
    assert response.expires_at is None


def test_unknown_timezone_leaves_missing_durations_unknown(payload):
    raw = payload['data']['offers'][0]['slices'][0]
    raw['duration'] = None
    raw['segments'][0]['origin']['time_zone'] = None
    raw['segments'][0]['duration'] = None
    assert normalize_response(payload, SEARCH).offers[0].outbound.duration_minutes is None


def test_technical_stops_and_airport_changes(payload):
    raw = payload['data']['offers'][0]['slices'][0]
    raw['segments'][0]['stops'] = [{"airport": airport("NRT", "Asia/Tokyo"), "duration": "PT1H"}]
    raw['segments'][1]['origin'] = airport("SZX", "Asia/Shanghai")
    journey = normalize_response(payload, SEARCH).offers[0].outbound
    assert journey.stops == 2
    assert journey.segments[0].stops[0].duration_minutes == 60
    assert journey.layovers[0].duration_minutes is None


def test_timezone_arithmetic_handles_date_line_and_dst():
    assert elapsed("2026-10-22T09:00:00", "Asia/Singapore", "2026-10-22T09:00:00", "America/Los_Angeles") == 900
    assert elapsed("2026-11-01T01:30:00", "America/Los_Angeles", "2026-11-01T03:30:00", "America/Los_Angeles") is None
    assert elapsed("2026-03-08T02:30:00", "America/Los_Angeles", "2026-03-08T04:30:00", "America/Los_Angeles") is None
    assert elapsed("2026-10-22T09:00:00", None, "2026-10-22T10:00:00", None) is None


@pytest.mark.parametrize('duration,expected', [('P1DT2H30M', 1590), ('PT0M', 0), ('PT30S', .5), (None, None)])
def test_duration_parser(duration, expected):
    assert duration_minutes(duration) == expected


@pytest.mark.parametrize('duration', ['invalid', 'PT', 'P1M', '-PT2H'])
def test_bad_duration_parser(duration):
    with pytest.raises(ValueError):
        duration_minutes(duration)


def test_post_request_contract_and_whitelisted_response(provider_http, payload):
    def respond(request):
        assert request.method == 'POST'
        assert str(request.url).split('?')[0] == 'https://api.duffel.com/air/offer_requests'
        assert request.headers['Authorization'] == 'Bearer test-only-duffel-placeholder'
        assert request.headers['Duffel-Version'] == 'v2'
        assert dict(request.url.params) == {'return_offers': 'true', 'supplier_timeout': '20000'}
        body = json.loads(request.content)['data']
        assert body == {'slices': [
            {'origin': 'SFO', 'destination': 'SIN', 'departure_date': '2026-10-14'},
            {'origin': 'SIN', 'destination': 'SFO', 'departure_date': '2026-10-22'},
        ], 'passengers': [{'type': 'adult'}], 'cabin_class': 'economy'}
        return httpx.Response(201, json=payload)
    provider_http(respond)
    with TestClient(app) as client:
        response = client.post('/api/flights', json={**BODY, 'origin': ' sfo '})
    assert response.status_code == 200
    assert response.json()['offers'][0]['total_amount'] == '745.73'
    assert 'test-only-duffel-placeholder' not in response.text
    assert 'private' not in response.text


@pytest.mark.parametrize('token', [None, '', '  '])
def test_missing_token(monkeypatch, token):
    if token is None:
        monkeypatch.delenv('DUFFEL_ACCESS_TOKEN', raising=False)
    else:
        monkeypatch.setenv('DUFFEL_ACCESS_TOKEN', token)
    with TestClient(app) as client:
        assert client.post('/api/flights', json=BODY).status_code == 503
        assert client.get('/api/health').status_code == 200


@pytest.mark.parametrize('status', [401, 403, 429, 500, 503, 302])
def test_provider_http_errors(provider_http, status):
    provider_http(lambda request: httpx.Response(status, text='private test-only-duffel-placeholder'))
    with TestClient(app) as client:
        response = client.post('/api/flights', json=BODY)
    assert response.status_code == 502
    if status in (401, 403):
        assert 'authentication' in response.json()['detail']
    assert 'private' not in response.text and 'test-only-duffel-placeholder' not in response.text


@pytest.mark.parametrize('error,status', [(httpx.ReadTimeout, 504), (httpx.ConnectError, 502)])
def test_network_errors(provider_http, error, status):
    def fail(request):
        raise error('private-details', request=request)
    provider_http(fail)
    with TestClient(app) as client:
        response = client.post('/api/flights', json=BODY)
    assert response.status_code == status
    assert 'private-details' not in response.text


@pytest.mark.parametrize('live_mode', [True, False])
def test_empty_offers(provider_http, live_mode):
    provider_http(lambda request: httpx.Response(201, json={'data': {'live_mode': live_mode, 'offers': []}}))
    with TestClient(app) as client:
        response = client.post('/api/flights', json=BODY)
    assert response.status_code == 200
    assert response.json()['live_mode'] == live_mode
    assert response.json()['offers'] == []
    assert response.json()['comparison']['can_explain'] is False
    assert response.json()['comparison_id']


@pytest.mark.parametrize('payload', [None, {}, {'data': {}}, {'data': {'live_mode': 'false', 'offers': []}},
    {'data': {'live_mode': False, 'offers': {}}}])
def test_malformed_envelope(payload):
    with pytest.raises(DuffelError):
        normalize_response(payload, SEARCH)


@pytest.mark.parametrize('field,value', [('live_mode', True), ('total_amount', 'NaN'), ('total_amount', '-5'),
    ('total_amount', 15), ('total_currency', 'US'), ('slices', []), ('expires_at', 'bad')])
def test_malformed_offer(payload, field, value):
    payload['data']['offers'][0][field] = value
    with pytest.raises(DuffelError):
        normalize_response(payload, SEARCH)


def test_wrong_dates_and_invalid_duration_rejected(payload):
    bad = deepcopy(payload)
    bad['data']['offers'][0]['slices'][0]['segments'][0]['departing_at'] = '2026-10-13T10:00:00'
    with pytest.raises(DuffelError):
        normalize_response(bad, SEARCH)
    payload['data']['offers'][0]['slices'][0]['duration'] = 'broken'
    with pytest.raises(DuffelError):
        normalize_response(payload, SEARCH)


@pytest.mark.parametrize('body', ['not-json', '{"data":{"offers":[{}],"live_mode":false}}'])
def test_invalid_provider_payload_is_safe_502(provider_http, body):
    provider_http(lambda request: httpx.Response(201, text=body))
    with TestClient(app) as client:
        assert client.post('/api/flights', json=BODY).status_code == 502


@pytest.mark.parametrize('changes', [{'origin': ''}, {'destination': 'SFO'}, {'adults': 0}, {'adults': True},
    {'adults': 10}, {'cabin_class': 'invalid'}, {'return_date': '2026-10-01'}, {'departure_date': '2026-02-30'}])
def test_invalid_requests(changes):
    with TestClient(app) as client:
        assert client.post('/api/flights', json={**BODY, **changes}).status_code == 422
        assert client.post('/api/flights', json={}).status_code == 422


def test_cors_preflight_for_json_post():
    with TestClient(app) as client:
        response = client.options('/api/flights', headers={'Origin': 'http://localhost:5173',
            'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type'})
    assert response.status_code == 200
    assert response.headers['access-control-allow-origin'] == 'http://localhost:5173'


def test_duffel_config_does_not_overwrite_shell(monkeypatch, tmp_path):
    import config
    path = tmp_path / '.env'
    path.write_text('DUFFEL_ACCESS_TOKEN=file-test-value\n', encoding='utf-8-sig')
    monkeypatch.setattr(config, 'ENV_FILE', path)
    monkeypatch.delenv('DUFFEL_ACCESS_TOKEN')
    assert get_duffel_token() == 'file-test-value'
    monkeypatch.setenv('DUFFEL_ACCESS_TOKEN', 'shell-test-value')
    assert get_duffel_token() == 'shell-test-value'
    monkeypatch.setenv('DUFFEL_ACCESS_TOKEN', '')
    assert get_duffel_token() == ''


def test_wrong_route_is_rejected(payload):
    payload['data']['offers'][0]['slices'][0]['segments'][0]['origin']['iata_code'] = 'LAX'
    with pytest.raises(DuffelError):
        normalize_response(payload, SEARCH)


def test_city_codes_match_airports_within_the_city(payload):
    for raw in payload['data']['offers'][0]['slices']:
        for item in raw['segments']:
            for endpoint in ['origin', 'destination']:
                if item[endpoint]['iata_code'] == 'SFO':
                    item[endpoint]['iata_code'] = 'OAK'
                    item[endpoint]['iata_city_code'] = 'SFO'
    assert normalize_response(payload, SEARCH).offers[0].outbound.origin.iata_code == 'OAK'
