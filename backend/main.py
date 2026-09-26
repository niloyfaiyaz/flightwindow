from datetime import date
from typing import Annotated

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from config import get_duffel_token, get_openai_key, get_travelpayouts_token
from comparison_schemas import ComparedFlightResponse, InsightRequest, InsightResponse
from services.comparison import build_comparison
from services.comparison_store import comparison_store
from providers.openai_insights import (InsightAuthenticationError, InsightProviderError, InsightTimeout, explain_comparison)
from flight_schemas import FlightSearch
from providers.duffel import DuffelAuthenticationError, DuffelError, DuffelTimeout, fetch_flights
from providers.travelpayouts import ProviderError, ProviderTimeout, fetch_fares
from schemas import FareResponse
from providers.places import PlaceResponse, suggest_places

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/flights", response_model=ComparedFlightResponse)
def flights(search: FlightSearch) -> ComparedFlightResponse:
    token = get_duffel_token()
    if not token:
        raise HTTPException(503, "Detailed flight search is not configured: DUFFEL_ACCESS_TOKEN is missing")
    try:
        response = fetch_flights(token, search)
    except DuffelAuthenticationError:
        raise HTTPException(502, "Detailed flight provider authentication failed. Check the server configuration.") from None
    except DuffelTimeout:
        raise HTTPException(504, "Detailed flight provider timed out. Please try again.") from None
    except DuffelError:
        raise HTTPException(502, "Detailed flight provider is unavailable or returned an invalid response.") from None
    comparison = build_comparison(response.offers)
    identifier = comparison_store.put(search, response.live_mode, comparison)
    return ComparedFlightResponse(**response.model_dump(), comparison_id=identifier, comparison=comparison)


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
    try:
        return fetch_fares(
            token=token,
            origin=origin.upper(),
            destination=destination.upper(),
            depart_date=depart_date,
            return_date=return_date,
            currency=currency.upper(),
        )
    except ProviderTimeout:
        raise HTTPException(504, "Fare provider timed out. Please try again later.") from None
    except ProviderError:
        raise HTTPException(502, "Fare provider is unavailable or returned an invalid response.") from None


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
