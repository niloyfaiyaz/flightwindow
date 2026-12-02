import httpx
import pytest

import config
from providers import travelpayouts


@pytest.fixture(autouse=True)
def provider_http(monkeypatch, tmp_path):
    """All provider HTTP is intercepted; tests never contact any live provider."""
    real_client = httpx.Client

    def unexpected_request(request):
        raise AssertionError("Unexpected provider request")

    handler = unexpected_request

    def set_handler(replacement):
        nonlocal handler
        handler = replacement

    def client(**kwargs):
        return real_client(
            transport=httpx.MockTransport(lambda request: handler(request)), **kwargs
        )

    monkeypatch.setattr(travelpayouts.httpx, "Client", client)
    # Deterministic config independent of the repository's config file. Response
    # caches are off by default so each test sees its own mocked provider reply;
    # cache tests opt in explicitly.
    import app_config
    import main
    monkeypatch.setattr(app_config, "_current", app_config.AppConfig(
        cache=app_config.Cache(fares_ttl_seconds=0, offers_ttl_seconds=0)))
    for cache in (main.fare_cache, main.offer_cache, main.shortlist_offers, main.city_cache):
        cache.clear()
    # Never read the developer's real .env, including missing-token tests.
    monkeypatch.setattr(config, "ENV_FILE", tmp_path / ".env")
    monkeypatch.setenv("TRAVELPAYOUTS_TOKEN", "test-only-placeholder")
    monkeypatch.setenv("DUFFEL_ACCESS_TOKEN", "test-only-duffel-placeholder")
    monkeypatch.setenv("OPENAI_API_KEY", "test-only-openai-placeholder")
    return set_handler


@pytest.fixture
def provider_row():
    # Synthetic test input only; the application never serves fixture fares.
    return {
        "origin": "SFO",
        "destination": "SIN",
        "depart_date": "2026-10-14",
        "return_date": "2026-10-22",
        "value": 693,
        "number_of_changes": 0,
        "duration": 1945,
        "found_at": "2026-09-23T18:43:22+04:00",
        "gate": "Test seller",
        "actual": True,
        "extra_provider_field": "must not reach the frontend",
    }


@pytest.fixture
def make_offer():
    from flight_schemas import Airport, FlightOffer, Journey
    def make(identifier, amount='100.10', duration=2000, stops=3, currency='USD'):
        sfo = Airport(iata_code='SFO', name='Test origin', time_zone='America/Los_Angeles')
        sin = Airport(iata_code='SIN', name='Test destination', time_zone='Asia/Singapore')
        outbound = Journey(origin=sfo, destination=sin, departing_at='2026-10-14T10:00:00',
            arriving_at='2026-10-15T20:00:00', duration_minutes=None if duration is None else duration / 2,
            stops=None if stops is None else stops, segments=[], layovers=[])
        inbound = Journey(origin=sin, destination=sfo, departing_at='2026-10-22T10:00:00',
            arriving_at='2026-10-22T20:00:00', duration_minutes=None if duration is None else duration / 2,
            stops=0, segments=[], layovers=[])
        return FlightOffer(id=identifier, total_amount=amount, currency=currency, airline='Test Airline',
                           outbound=outbound, inbound=inbound, expires_at=None, live_mode=False)
    return make


@pytest.fixture
def comparison_offers(make_offer):
    return [make_offer('cheap'), make_offer('fast', '165.10', 1710, 2), make_offer('few', '200.10', 1800, 0)]
