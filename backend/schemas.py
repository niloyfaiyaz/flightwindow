from datetime import date, datetime

from pydantic import BaseModel


class Fare(BaseModel):
    depart_date: date
    return_date: date
    price: float
    stops: int
    duration_minutes: int | None
    observed_at: datetime
    provider: str | None


class FareResponse(BaseModel):
    origin: str
    destination: str
    currency: str
    fares: list[Fare]
    # Set when the provider answered an airport search with its metropolitan city
    # code (e.g. JFK -> NYC): those fares may use any airport in that city.
    origin_city: str | None = None
    destination_city: str | None = None
