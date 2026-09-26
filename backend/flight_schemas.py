from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class FlightSearch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    origin: str = Field(pattern=r"^[A-Z]{3}$")
    destination: str = Field(pattern=r"^[A-Z]{3}$")
    departure_date: date
    return_date: date
    cabin_class: Literal["economy", "premium_economy", "business", "first"] = "economy"
    adults: int = Field(default=1, strict=True, ge=1, le=9)

    @field_validator("origin", "destination", mode="before")
    @classmethod
    def normalize_code(cls, value):
        return value.strip().upper() if isinstance(value, str) else value

    @model_validator(mode="after")
    def valid_trip(self):
        if self.return_date < self.departure_date:
            raise ValueError("Return must be on or after departure")
        if self.origin == self.destination:
            raise ValueError("Origin and destination must differ")
        return self


class Airport(BaseModel):
    iata_code: str
    name: str
    time_zone: str | None


class Baggage(BaseModel):
    type: str
    quantity: int


class PassengerAllowance(BaseModel):
    cabin_class: str | None
    baggages: list[Baggage] | None


class TechnicalStop(BaseModel):
    airport: Airport
    duration_minutes: float | None


class Segment(BaseModel):
    origin: Airport
    destination: Airport
    departing_at: str
    arriving_at: str
    duration_minutes: float | None
    marketing_airline: str
    operating_airline: str
    flight_number: str | None
    passengers: list[PassengerAllowance]
    stops: list[TechnicalStop]


class Layover(BaseModel):
    arrival_airport: Airport
    departure_airport: Airport
    duration_minutes: float | None


class Journey(BaseModel):
    origin: Airport
    destination: Airport
    departing_at: str
    arriving_at: str
    duration_minutes: float | None
    stops: int | None
    segments: list[Segment]
    layovers: list[Layover]


class FlightOffer(BaseModel):
    id: str
    total_amount: str
    currency: str
    airline: str
    outbound: Journey
    inbound: Journey
    expires_at: str | None
    live_mode: bool


class FlightResponse(BaseModel):
    live_mode: bool
    offers: list[FlightOffer]
