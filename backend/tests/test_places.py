import httpx
import pytest
from fastapi.testclient import TestClient
from main import app

ROW = {'type': 'airport', 'iata_code': 'SFO', 'name': 'San Francisco International', 'city_name': 'San Francisco', 'secret': 'never-return'}


def test_places_normalized_and_token_server_side(provider_http):
    def respond(request):
        assert str(request.url) == 'https://api.duffel.com/places/suggestions?query=San+Francisco'
        assert request.headers['Authorization'] == 'Bearer test-only-duffel-placeholder'
        assert request.headers['Duffel-Version'] == 'v2'
        return httpx.Response(200, json={'data': [ROW, ROW, {**ROW, 'type': 'city', 'name': 'San Francisco'}]})
    provider_http(respond)
    with TestClient(app) as client:
        result = client.get('/api/places', params={'query': ' San Francisco '})
    assert result.status_code == 200
    assert len(result.json()['places']) == 2
    assert set(result.json()['places'][0]) == {'type', 'iata_code', 'name', 'city_name'}
    assert 'never-return' not in result.text
    assert 'placeholder' not in result.text


@pytest.mark.parametrize('body', [None, {}, {'data': None}, {'data': [None]}, {'data': [{'name': 'broken'}]}, {'data': [{**ROW, 'iata_code': 'XXXX'}]}])
def test_malformed(provider_http, body):
    provider_http(lambda _: httpx.Response(200, json=body))
    with TestClient(app) as client:
        assert client.get('/api/places?query=sfo').status_code == 502


@pytest.mark.parametrize('status', [401, 403, 429, 500, 302])
def test_provider_errors(provider_http, status):
    provider_http(lambda _: httpx.Response(status, text='private upstream'))
    with TestClient(app) as client:
        response = client.get('/api/places?query=sfo')
    assert response.status_code == 502
    assert 'private upstream' not in response.text


@pytest.mark.parametrize('query', ['', 'a', '  ', 'x' * 101])
def test_input_validation(query):
    with TestClient(app) as client:
        assert client.get('/api/places', params={'query': query}).status_code == 422


def test_empty(provider_http):
    provider_http(lambda _: httpx.Response(200, json={'data': []}))
    with TestClient(app) as client:
        assert client.get('/api/places?query=xx').json() == {'places': []}


def test_missing_token(monkeypatch):
    monkeypatch.setenv('DUFFEL_ACCESS_TOKEN', '')
    with TestClient(app) as client:
        assert client.get('/api/places?query=sfo').status_code == 503


@pytest.mark.parametrize('error,status', [(httpx.ReadTimeout, 504), (httpx.ConnectError, 502)])
def test_transport(provider_http, error, status):
    def fail(_): raise error('private')
    provider_http(fail)
    with TestClient(app) as client:
        assert client.get('/api/places?query=sfo').status_code == status
