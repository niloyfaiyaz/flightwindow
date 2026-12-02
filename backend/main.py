from datetime import date
from typing import Annotated

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from dataclasses import dataclass
from uuid import uuid4

from app_config import get_app_config
from config import get_duffel_token, get_openai_key, get_travelpayouts_token
from comparison_schemas import (ComparedFlightResponse, ComparedMultiCityResponse, InsightRequest, InsightResponse,
                                LegContext, RouteContext, ShortlistRequest, ShortlistResponse)
from services.comparison import build_comparison
from services.comparison_store import comparison_store
from services.ttl_cache import TTLCache
from providers.openai_insights import (InsightAuthenticationError, InsightProviderError, InsightTimeout, explain_comparison)
from flight_schemas import FlightOffer, FlightResponse, FlightSearch, MultiCityResponse, MultiCitySearch, TripOffer
from providers.duffel import DuffelAuthenticationError, DuffelError, DuffelTimeout, fetch_flights, fetch_multi_city
from providers.travelpayouts import ProviderError, ProviderTimeout, fetch_fares
from schemas import FareResponse
from providers.places import PlaceResponse, city_code, suggest_places

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@dataclass(frozen=True)
class ShortlistEntry:
    route_key: str
    origin: str
    destination: str
    offer: FlightOffer | TripOffer


@dataclass(frozen=True)
class SearchBundle:
    """All offers from one detailed search. Kept per search, not per offer, so one
    large response cannot evict the offers of the date pair viewed just before it."""
    route_key: str
    origin: str
    destination: str
    offers: dict[str, FlightOffer | TripOffer]


# Process-local caches (single worker, like the comparison store). Lifetimes come
# from flightwindow.config.json; a TTL of 0 disables a cache.
fare_cache: TTLCache[tuple, FareResponse] = TTLCache(lambda: get_app_config().cache.fares_ttl_seconds, 512)
offer_cache: TTLCache[str, FlightResponse | MultiCityResponse] = TTLCache(
    lambda: get_app_config().cache.offers_ttl_seconds, 128)
# Airport -> metropolitan city code ("" = none). Static data, so cache for a day.
city_cache: TTLCache[str, str] = TTLCache(86_400, 512)


def resolve_city(code: str) -> str | None:
    cached = city_cache.get(code)
    if cached is not None:
        return cached or None
    token = get_duffel_token()
    if not token:
        return None
    try:
        city = city_code(token, code)
    except DuffelError:
        return None  # fail closed: the mismatched fares are rejected as before; don't cache
    city_cache.put(code, city or "")
    return city


# Offers the traveler may pin; kept server-side so shortlist comparisons stay trusted.
shortlist_offers: TTLCache[str, SearchBundle] = TTLCache(
    lambda: get_app_config().cache.shortlist_offer_ttl_seconds, lambda: get_app_config().cache.shortlist_search_capacity)


def _duffel_call(call, token, search):
    try:
        return call(token, search)
    except DuffelAuthenticationError:
        raise HTTPException(502, "Detailed flight provider authentication failed. Check the server configuration.") from None
    except DuffelTimeout:
        raise HTTPException(504, "Detailed flight provider timed out. Please try again.") from None
    except DuffelError:
        raise HTTPException(502, "Detailed flight provider is unavailable or returned an invalid response.") from None


def _remember_offers(route_key: str, origin: str, destination: str, offers) -> None:
    if offers:
        shortlist_offers.put(str(uuid4()), SearchBundle(route_key, origin, destination, {offer.id: offer for offer in offers}))


def _find_offer(identifier: str) -> ShortlistEntry | None:
    for bundle in shortlist_offers.values():  # newest search first
        offer = bundle.offers.get(identifier)
        if offer is not None:
            return ShortlistEntry(bundle.route_key, bundle.origin, bundle.destination, offer)
    return None


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/config")
def public_config() -> dict:
    return get_app_config().public()


@app.post("/api/flights", response_model=ComparedFlightResponse)
def flights(search: FlightSearch) -> ComparedFlightResponse:
    token = get_duffel_token()
    if not token:
        raise HTTPException(503, "Detailed flight search is not configured: DUFFEL_ACCESS_TOKEN is missing")
    key = "rt:" + search.model_dump_json()
    response = offer_cache.get(key)
    if response is None:
        response = _duffel_call(fetch_flights, token, search)
        offer_cache.put(key, response)
    comparison = build_comparison(response.offers)
    identifier = comparison_store.put(search, response.live_mode, comparison)
    _remember_offers(f"{search.origin}-{search.destination}|{search.destination}-{search.origin}",
                     search.origin, search.destination, response.offers)
    return ComparedFlightResponse(**response.model_dump(), comparison_id=identifier, comparison=comparison)


@app.post("/api/multi-city", response_model=ComparedMultiCityResponse)
def multi_city(search: MultiCitySearch) -> ComparedMultiCityResponse:
    limit = get_app_config().limits.max_multi_city_legs
    if len(search.legs) > limit:
        raise HTTPException(422, f"Choose at most {limit} legs.")
    token = get_duffel_token()
    if not token:
        raise HTTPException(503, "Detailed flight search is not configured: DUFFEL_ACCESS_TOKEN is missing")
    key = "mc:" + search.model_dump_json()
    response = offer_cache.get(key)
    if response is None:
        response = _duffel_call(fetch_multi_city, token, search)
        offer_cache.put(key, response)
    comparison = build_comparison(response.offers)
    first, last = search.legs[0], search.legs[-1]
    route = RouteContext(kind='multi_city', origin=first.origin, destination=last.destination,
                         departure_date=first.departure_date,
                         legs=[LegContext(**leg.model_dump()) for leg in search.legs])
    identifier = comparison_store.put(route, response.live_mode, comparison)
    _remember_offers("|".join(f"{leg.origin}-{leg.destination}" for leg in search.legs),
                     first.origin, last.destination, response.offers)
    return ComparedMultiCityResponse(**response.model_dump(), comparison_id=identifier, comparison=comparison)


@app.post("/api/shortlist/compare", response_model=ShortlistResponse)
def compare_shortlist(request: ShortlistRequest) -> ShortlistResponse:
    if len(request.offer_ids) > get_app_config().limits.max_shortlist:
        raise HTTPException(422, f"Shortlist at most {get_app_config().limits.max_shortlist} options.")
    entries = [_find_offer(identifier) for identifier in request.offer_ids]
    if any(entry is None for entry in entries):
        raise HTTPException(410, "Some shortlisted options expired. Reopen their dates to refresh them.")
    if len({entry.route_key for entry in entries}) != 1:
        raise HTTPException(422, "Shortlisted options must be for the same route.")
    if len({entry.offer.live_mode for entry in entries}) != 1:
        raise HTTPException(422, "Shortlisted options mix test and live inventory.")
    comparison = build_comparison([entry.offer for entry in entries], include_all=True)
    route = RouteContext(kind='shortlist', origin=entries[0].origin, destination=entries[0].destination)
    live_mode = entries[0].offer.live_mode
    identifier = comparison_store.put(route, live_mode, comparison)
    return ShortlistResponse(comparison_id=identifier, comparison=comparison, live_mode=live_mode)


@app.post("/api/insights", response_model=InsightResponse)
def insights(request: InsightRequest) -> InsightResponse:
    snapshot = comparison_store.get(str(request.comparison_id))
    if snapshot is None:
        raise HTTPException(410, "This comparison has expired. Reopen the flight details to compare again.")
    if not snapshot.comparison.can_explain:
        raise HTTPException(422, "Not enough distinct comparable offers for an AI explanation.")
    key = get_openai_key()
    if not key:
        raise HTTPException(503, "AI insights are not configured. Deterministic comparisons remain available.")
    try:
        insight = explain_comparison(key, snapshot, request)
    except InsightAuthenticationError:
        raise HTTPException(502, "AI authentication failed. Check the server configuration; flight comparisons remain available.") from None
    except InsightTimeout:
        raise HTTPException(504, "AI insight timed out. You can still inspect the factual comparisons.") from None
    except InsightProviderError:
        raise HTTPException(502, "AI insight is unavailable or could not be validated. Factual comparisons remain available.") from None
    return InsightResponse(comparison_id=str(request.comparison_id), preference=request.preference, insight=insight)



@app.get("/api/fares", response_model=FareResponse)
def fares(
    origin: Annotated[str, Query(pattern=r"^[A-Za-z]{3}$")],
    destination: Annotated[str, Query(pattern=r"^[A-Za-z]{3}$")],
    depart_date: date,
    return_date: date,
    currency: Annotated[str, Query(pattern=r"^[A-Za-z]{3}$")] = "USD",
) -> FareResponse:
    if return_date < depart_date:
        raise HTTPException(422, "return_date must be on or after depart_date")
    token = get_travelpayouts_token()
    if not token:
        raise HTTPException(503, "Fare discovery is not configured: TRAVELPAYOUTS_TOKEN is missing")
    key = (origin.upper(), destination.upper(), depart_date, return_date, currency.upper())
    cached = fare_cache.get(key)
    if cached is not None:
        return cached
    try:
        result = fetch_fares(
            token=token,
            origin=origin.upper(),
            destination=destination.upper(),
            depart_date=depart_date,
            return_date=return_date,
            currency=currency.upper(),
            resolve_city=resolve_city,
        )
    except ProviderTimeout:
        raise HTTPException(504, "Fare provider timed out. Please try again later.") from None
    except ProviderError:
        raise HTTPException(502, "Fare provider is unavailable or returned an invalid response.") from None
    fare_cache.put(key, result)
    return result


@app.get('/api/places', response_model=PlaceResponse)
def places(query: Annotated[str, Query(min_length=2, max_length=100)]) -> PlaceResponse:
    query = query.strip()
    if len(query) < 2:
        raise HTTPException(422, 'Enter at least two characters.')
    token = get_duffel_token()
    if not token:
        raise HTTPException(503, 'Place suggestions are unavailable. Enter a three-letter airport or city code.')
    try:
        return suggest_places(token, query)
    except DuffelTimeout:
        raise HTTPException(504, 'Place suggestions timed out. You can enter a three-letter code.') from None
    except DuffelError:
        raise HTTPException(502, 'Place suggestions are unavailable. You can enter a three-letter code.') from None
