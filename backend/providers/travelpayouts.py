from collections.abc import Callable
from datetime import date, timezone

import httpx
from pydantic import AwareDatetime, BaseModel, Field, ValidationError, field_validator

from schemas import Fare, FareResponse

WEEK_MATRIX_URL = "https://api.travelpayouts.com/v2/prices/week-matrix"


class ProviderError(Exception):
    """An upstream failure whose details must not be sent to clients."""


class ProviderTimeout(ProviderError):
    pass


class _WeekMatrixFare(BaseModel):
    origin: str = Field(pattern=r"^[A-Z]{3}$")
    destination: str = Field(pattern=r"^[A-Z]{3}$")
    depart_date: date
    return_date: date
    value: float = Field(strict=True, ge=0, allow_inf_nan=False)
    number_of_changes: int = Field(strict=True, ge=0)
    duration: int | None = Field(default=None, strict=True, ge=0)
    found_at: AwareDatetime
    gate: str | None = None

    @field_validator("depart_date", "return_date", mode="before")
    @classmethod
    def require_date_string(cls, value: object) -> object:
        if not isinstance(value, str) or len(value) != 10:
            raise ValueError("Expected an ISO date")
        return value

    @field_validator("found_at", mode="before")
    @classmethod
    def require_timestamp_string(cls, value: object) -> object:
        if not isinstance(value, str):
            raise ValueError("Expected an ISO timestamp")
        return value


def normalize_response(
    payload: object, *, origin: str, destination: str, currency: str,
    resolve_city: Callable[[str], str | None] | None = None,
) -> FareResponse:
    """Whitelist provider fields; reject malformed results instead of inventing fares.

    The provider reports metropolitan city codes for airport searches (JFK -> NYC).
    Such rows are accepted only when resolve_city confirms that mapping, and the
    response then names the city so the UI can disclose the wider scope.
    """
    cities: dict[str, str | None] = {}

    def matches(requested: str, reported: str) -> bool:
        if reported == requested:
            return True
        if resolve_city is None:
            return False
        if requested not in cities:
            cities[requested] = resolve_city(requested)
        return cities[requested] == reported

    scope = {"origin": None, "destination": None}
    if not isinstance(payload, dict) or payload.get("success") is not True:
        raise ProviderError("Provider returned an unsuccessful response")
    rows = payload.get("data")
    # Some Data API responses use an empty object for an empty data set.
    if rows == {}:
        rows = []
    if not isinstance(rows, list):
        raise ProviderError("Provider returned malformed data")

    fares = []
    try:
        for row in rows:
            fare = _WeekMatrixFare.model_validate(row)
            if not matches(origin, fare.origin) or not matches(destination, fare.destination):
                raise ValueError("Unexpected route")
            if fare.origin != origin:
                scope["origin"] = fare.origin
            if fare.destination != destination:
                scope["destination"] = fare.destination
            if fare.return_date < fare.depart_date:
                raise ValueError("Invalid date order")
            fares.append(
                Fare(
                    depart_date=fare.depart_date,
                    return_date=fare.return_date,
                    price=fare.value,
                    stops=fare.number_of_changes,
                    duration_minutes=fare.duration,
                    observed_at=fare.found_at.astimezone(timezone.utc),
                    provider=fare.gate,
                )
            )
    except (ValidationError, ValueError):
        raise ProviderError("Provider returned malformed fares") from None

    return FareResponse(
        origin=origin, destination=destination, currency=currency, fares=fares,
        origin_city=scope["origin"], destination_city=scope["destination"],
    )


def fetch_fares(
    *, token: str, origin: str, destination: str,
    depart_date: date, return_date: date, currency: str,
    resolve_city: Callable[[str], str | None] | None = None,
) -> FareResponse:
    try:
        with httpx.Client(timeout=10.0, follow_redirects=False) as client:
            response = client.get(
                WEEK_MATRIX_URL,
                headers={"X-Access-Token": token},
                params={
                    "origin": origin,
                    "destination": destination,
                    "depart_date": depart_date.isoformat(),
                    "return_date": return_date.isoformat(),
                    "currency": currency.lower(),
                    "show_to_affiliates": "true",
                },
            )
            response.raise_for_status()
    except httpx.TimeoutException:
        raise ProviderTimeout("Provider request timed out") from None
    except httpx.HTTPError:
        raise ProviderError("Provider request failed") from None

    try:
        payload = response.json()
    except ValueError:
        raise ProviderError("Provider returned invalid JSON") from None
    return normalize_response(
        payload, origin=origin, destination=destination, currency=currency,
        resolve_city=resolve_city,
    )
