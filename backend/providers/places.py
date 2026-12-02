"""Normalize Duffel place suggestions without returning provider payloads."""
from typing import Literal

import httpx
from pydantic import BaseModel, Field, ValidationError

from providers.duffel import DuffelAuthenticationError, DuffelError, DuffelTimeout


class Place(BaseModel):
    iata_code: str = Field(pattern=r'^[A-Z]{3}$')
    name: str = Field(min_length=1)
    city_name: str | None = None
    type: Literal['airport', 'city']


class PlaceResponse(BaseModel):
    places: list[Place]


def normalize_places(payload: object) -> PlaceResponse:
    try:
        if not isinstance(payload, dict) or not isinstance(payload.get('data'), list):
            raise ValueError
        places = []
        seen = set()
        for row in payload['data']:
            place = Place.model_validate(row)
            identity = (place.type, place.iata_code)
            if identity not in seen:
                seen.add(identity)
                places.append(place)
        return PlaceResponse(places=places[:10])
    except (ValueError, ValidationError):
        raise DuffelError('Invalid place suggestions') from None


def suggest_places(token: str, query: str) -> PlaceResponse:
    try:
        with httpx.Client(timeout=10.0, follow_redirects=False) as client:
            response = client.get('https://api.duffel.com/places/suggestions',
                params={'query': query}, headers={'Authorization': f'Bearer {token}',
                'Duffel-Version': 'v2', 'Accept': 'application/json'})
            if response.status_code in (401, 403):
                raise DuffelAuthenticationError('Place provider authentication failed')
            response.raise_for_status()
            payload = response.json()
    except httpx.TimeoutException:
        raise DuffelTimeout('Place provider timed out') from None
    except (httpx.HTTPError, ValueError):
        raise DuffelError('Place provider unavailable') from None
    return normalize_places(payload)


class _CityRow(BaseModel):
    type: str
    iata_code: str
    iata_city_code: str | None = Field(default=None, pattern=r'^[A-Z]{3}$')


def city_code(token: str, airport: str) -> str | None:
    """The metropolitan city code for an airport (JFK -> NYC), or None if it has none.

    Raises DuffelError when the lookup itself fails, so callers don't cache it."""
    try:
        with httpx.Client(timeout=10.0, follow_redirects=False) as client:
            response = client.get('https://api.duffel.com/places/suggestions',
                params={'query': airport}, headers={'Authorization': f'Bearer {token}',
                'Duffel-Version': 'v2', 'Accept': 'application/json'})
            response.raise_for_status()
            payload = response.json()
        rows = payload['data'] if isinstance(payload, dict) and isinstance(payload.get('data'), list) else None
        if rows is None:
            raise ValueError
    except (httpx.HTTPError, ValueError):
        raise DuffelError('City lookup unavailable') from None
    for row in rows:
        try:
            place = _CityRow.model_validate(row)
        except ValidationError:
            continue
        if place.type == 'airport' and place.iata_code == airport:
            return place.iata_city_code if place.iata_city_code != airport else None
    return None
