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
