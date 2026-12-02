"""Duffel offer requests only. No orders, payments, or booking operations."""
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
import math
import re
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from pydantic import AwareDatetime, BaseModel, Field, StrictBool, ValidationError, field_validator

from flight_schemas import (
    Airport, Baggage, FlightOffer, FlightResponse, FlightSearch, Journey,
    Layover, MultiCityResponse, MultiCitySearch, PassengerAllowance, Segment,
    TechnicalStop, TripOffer,
)

OFFER_REQUEST_URL = "https://api.duffel.com/air/offer_requests"


class DuffelError(Exception):
    pass


class DuffelAuthenticationError(DuffelError):
    pass


class DuffelTimeout(DuffelError):
    pass


def duration_minutes(value: str | None) -> float | None:
    if value is None:
        return None
    match = re.fullmatch(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?", value)
    if not match or not any(match.groups()):
        raise ValueError("Invalid duration")
    days, hours, minutes, seconds = (float(part or 0) for part in match.groups())
    result = days * 1440 + hours * 60 + minutes + seconds / 60
    if not math.isfinite(result):
        raise ValueError("Invalid duration")
    return result


class _City(BaseModel):
    iata_code: str | None = None


class _Airport(BaseModel):
    iata_code: str = Field(pattern=r"^[A-Z]{3}$")
    name: str = Field(min_length=1)
    time_zone: str | None = None
    iata_city_code: str | None = None
    city: _City | None = None


class _Airline(BaseModel):
    name: str = Field(min_length=1)
    iata_code: str | None = None


class _Baggage(BaseModel):
    type: str = Field(min_length=1)
    quantity: int = Field(strict=True, ge=0)


class _Passenger(BaseModel):
    cabin_class: str | None = None
    baggages: list[_Baggage] | None = None


class _Stop(BaseModel):
    airport: _Airport
    duration: str | None = None


class _Segment(BaseModel):
    origin: _Airport
    destination: _Airport
    departing_at: str
    arriving_at: str
    duration: str | None = None
    marketing_carrier: _Airline
    operating_carrier: _Airline
    marketing_carrier_flight_number: str | None = None
    passengers: list[_Passenger] = Field(default_factory=list)
    stops: list[_Stop] = Field(default_factory=list)

    @field_validator("departing_at", "arriving_at")
    @classmethod
    def valid_local_timestamp(cls, value):
        if "T" not in value:
            raise ValueError("Expected a local timestamp")
        datetime.fromisoformat(value.replace("Z", "+00:00"))
        return value


class _Slice(BaseModel):
    duration: str | None = None
    segments: list[_Segment] = Field(min_length=1)


class _Offer(BaseModel):
    id: str = Field(min_length=1)
    total_amount: str
    total_currency: str = Field(pattern=r"^[A-Z]{3}$")
    owner: _Airline
    live_mode: StrictBool
    expires_at: AwareDatetime | None = None
    slices: list[_Slice] = Field(min_length=1, max_length=6)

    @field_validator("total_amount")
    @classmethod
    def valid_amount(cls, value):
        try:
            amount = Decimal(value)
            if not amount.is_finite() or amount < 0:
                raise ValueError("Invalid amount")
        except InvalidOperation:
            raise ValueError("Invalid amount") from None
        return format(amount, "f")


class _Data(BaseModel):
    live_mode: StrictBool
    offers: list[_Offer]


class _Envelope(BaseModel):
    data: _Data


def airport(value: _Airport) -> Airport:
    return Airport(iata_code=value.iata_code, name=value.name, time_zone=value.time_zone)


def matches_route(airport: _Airport, code: str) -> bool:
    return code in (airport.iata_code, airport.iata_city_code,
                    airport.city.iata_code if airport.city else None)


def instant(local: str, zone: str | None) -> datetime | None:
    value = datetime.fromisoformat(local.replace("Z", "+00:00"))
    if value.tzinfo is not None:
        return value.astimezone(timezone.utc)
    if zone is None:
        return None
    try:
        tz = ZoneInfo(zone)
    except ZoneInfoNotFoundError:
        return None
    first = value.replace(tzinfo=tz, fold=0)
    second = value.replace(tzinfo=tz, fold=1)
    # Ambiguous/nonexistent DST wall times cannot define reliable elapsed time.
    if first.utcoffset() != second.utcoffset():
        return None
    utc = first.astimezone(timezone.utc)
    if utc.astimezone(tz).replace(tzinfo=None) != value:
        return None
    return utc


def elapsed(start: str, start_zone: str | None, end: str, end_zone: str | None) -> float | None:
    a, b = instant(start, start_zone), instant(end, end_zone)
    if a is None or b is None:
        return None
    minutes = (b - a).total_seconds() / 60
    if minutes < 0:
        raise ValueError("Negative elapsed time")
    return minutes


def journey(value: _Slice) -> Journey:
    segments = []
    for raw in value.segments:
        duration = duration_minutes(raw.duration)
        if duration is None:
            duration = elapsed(raw.departing_at, raw.origin.time_zone, raw.arriving_at, raw.destination.time_zone)
        segments.append(Segment(
            origin=airport(raw.origin), destination=airport(raw.destination),
            departing_at=raw.departing_at, arriving_at=raw.arriving_at,
            duration_minutes=duration, marketing_airline=raw.marketing_carrier.name,
            operating_airline=raw.operating_carrier.name,
            flight_number=(f"{raw.marketing_carrier.iata_code or ''}{raw.marketing_carrier_flight_number}"
                           if raw.marketing_carrier_flight_number else None),
            passengers=[PassengerAllowance(cabin_class=p.cabin_class,
                baggages=None if p.baggages is None else [Baggage(**b.model_dump()) for b in p.baggages])
                for p in raw.passengers],
            stops=[TechnicalStop(airport=airport(stop.airport), duration_minutes=duration_minutes(stop.duration))
                   for stop in raw.stops],
        ))
    layovers = []
    for previous, following in zip(segments, segments[1:]):
        duration = None
        if previous.destination.iata_code == following.origin.iata_code:
            duration = elapsed(previous.arriving_at, previous.destination.time_zone,
                               following.departing_at, following.origin.time_zone)
        layovers.append(Layover(arrival_airport=previous.destination,
                               departure_airport=following.origin, duration_minutes=duration))
    duration = duration_minutes(value.duration)
    if duration is None:
        duration = elapsed(segments[0].departing_at, segments[0].origin.time_zone,
                           segments[-1].arriving_at, segments[-1].destination.time_zone)
    return Journey(
        origin=segments[0].origin, destination=segments[-1].destination,
        departing_at=segments[0].departing_at, arriving_at=segments[-1].arriving_at,
        duration_minutes=duration,
        stops=len(segments) - 1 + sum(len(segment.stops) for segment in segments),
        segments=segments, layovers=layovers,
    )


Expected = list[tuple[str, str, str]]  # (origin, destination, ISO departure date) per slice


def _normalize(payload: object, expected: Expected) -> tuple[bool, list[tuple[_Offer, list[Journey]]]]:
    data = _Envelope.model_validate(payload).data
    offers = []
    for raw in data.offers:
        if raw.live_mode != data.live_mode:
            raise ValueError("Conflicting inventory modes")
        if len(raw.slices) != len(expected):
            raise ValueError("Unexpected slice count")
        for slice_, (origin, destination, _) in zip(raw.slices, expected):
            if not matches_route(slice_.segments[0].origin, origin) or not matches_route(slice_.segments[-1].destination, destination):
                raise ValueError("Unexpected route")
        journeys = [journey(item) for item in raw.slices]
        if any(item.departing_at[:10] != day for item, (_, _, day) in zip(journeys, expected)):
            raise ValueError("Unexpected dates")
        offers.append((raw, journeys))
    return data.live_mode, offers


def normalize_response(payload: object, search: FlightSearch) -> FlightResponse:
    expected = [(search.origin, search.destination, search.departure_date.isoformat()),
                (search.destination, search.origin, search.return_date.isoformat())]
    try:
        live_mode, offers = _normalize(payload, expected)
        return FlightResponse(live_mode=live_mode, offers=[FlightOffer(
            id=raw.id, total_amount=raw.total_amount, currency=raw.total_currency,
            airline=raw.owner.name, outbound=journeys[0], inbound=journeys[1],
            expires_at=raw.expires_at.isoformat() if raw.expires_at else None,
            live_mode=raw.live_mode) for raw, journeys in offers])
    except (ValidationError, ValueError, OverflowError):
        raise DuffelError("Invalid detailed flight response") from None


def normalize_multi_city(payload: object, search: MultiCitySearch) -> MultiCityResponse:
    expected = [(leg.origin, leg.destination, leg.departure_date.isoformat()) for leg in search.legs]
    try:
        live_mode, offers = _normalize(payload, expected)
        return MultiCityResponse(live_mode=live_mode, offers=[TripOffer(
            id=raw.id, total_amount=raw.total_amount, currency=raw.total_currency,
            airline=raw.owner.name, journeys=journeys,
            expires_at=raw.expires_at.isoformat() if raw.expires_at else None,
            live_mode=raw.live_mode) for raw, journeys in offers])
    except (ValidationError, ValueError, OverflowError):
        raise DuffelError("Invalid detailed flight response") from None


def _offer_request(token: str, slices: list[dict], adults: int, cabin_class: str,
                   max_connections: int | None) -> object:
    body = {"slices": slices, "passengers": [{"type": "adult"} for _ in range(adults)],
            "cabin_class": cabin_class}
    if max_connections is not None:
        body["max_connections"] = max_connections
    try:
        with httpx.Client(timeout=35.0, follow_redirects=False) as client:
            response = client.post(
                OFFER_REQUEST_URL,
                params={"return_offers": "true", "supplier_timeout": "20000"},
                headers={"Authorization": f"Bearer {token}", "Duffel-Version": "v2", "Accept": "application/json"},
                json={"data": body},
            )
            if response.status_code in (401, 403):
                raise DuffelAuthenticationError("Detailed flight provider authentication failed")
            response.raise_for_status()
            return response.json()
    except httpx.TimeoutException:
        raise DuffelTimeout("Detailed flight provider timed out") from None
    except (httpx.HTTPError, ValueError):
        raise DuffelError("Detailed flight provider failed") from None


def fetch_flights(token: str, search: FlightSearch) -> FlightResponse:
    payload = _offer_request(token, [
        {"origin": search.origin, "destination": search.destination,
         "departure_date": search.departure_date.isoformat()},
        {"origin": search.destination, "destination": search.origin,
         "departure_date": search.return_date.isoformat()},
    ], search.adults, search.cabin_class, search.max_connections)
    return normalize_response(payload, search)


def fetch_multi_city(token: str, search: MultiCitySearch) -> MultiCityResponse:
    payload = _offer_request(token, [
        {"origin": leg.origin, "destination": leg.destination, "departure_date": leg.departure_date.isoformat()}
        for leg in search.legs
    ], search.adults, search.cabin_class, search.max_connections)
    return normalize_multi_city(payload, search)
