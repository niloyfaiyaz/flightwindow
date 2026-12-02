from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from flight_schemas import FlightResponse, MultiCityResponse

Preference = Literal['lowest_price', 'shortest_time', 'fewest_stops', 'balanced']


class Candidate(BaseModel):
    offer_id: str
    label: str
    airline: str
    currency: str
    total_amount: str
    total_duration_minutes: float | None
    total_stops: int | None
    categories: list[str]
    # Local departure date of each journey; lets shortlists span date pairs.
    travel_dates: list[str] = Field(default_factory=list)


class Difference(BaseModel):
    id: str
    offer_id: str
    relative_to_id: str
    currency: str | None
    price_difference: str | None
    duration_difference_minutes: float | None
    stop_difference: int | None
    price_text: str
    duration_text: str
    stops_text: str


class Comparison(BaseModel):
    candidates: list[Candidate]
    differences: list[Difference]
    notes: list[str]
    can_explain: bool
    total_offer_count: int


class ComparedFlightResponse(FlightResponse):
    comparison_id: str
    comparison: Comparison


class ComparedMultiCityResponse(MultiCityResponse):
    comparison_id: str
    comparison: Comparison


class ShortlistRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    offer_ids: list[str] = Field(min_length=2, max_length=5)

    @field_validator('offer_ids')
    @classmethod
    def distinct(cls, value):
        if len(set(value)) != len(value) or any(not item or len(item) > 100 for item in value):
            raise ValueError('Offer IDs must be distinct and non-empty')
        return value


class ShortlistResponse(BaseModel):
    comparison_id: str
    comparison: Comparison
    live_mode: bool


class InsightRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    comparison_id: UUID
    preference: Preference
    preference_text: str = Field(default='', max_length=500)

    @field_validator('preference_text')
    @classmethod
    def trim_text(cls, value):
        return value.strip()


class InsightPoint(BaseModel):
    model_config = ConfigDict(extra='forbid')
    candidate_id: str
    explanation: str = Field(min_length=1, max_length=500)
    difference_ids: list[str] = Field(min_length=1, max_length=4)


class Insight(BaseModel):
    model_config = ConfigDict(extra='forbid')
    summary: str = Field(min_length=1, max_length=600)
    points: list[InsightPoint] = Field(min_length=1, max_length=5)
    limitations: str = Field(min_length=1, max_length=400)
    test_inventory: bool = Field(strict=True)


class InsightResponse(BaseModel):
    comparison_id: str
    preference: Preference
    insight: Insight


class LegContext(BaseModel):
    origin: str
    destination: str
    departure_date: date


class RouteContext(BaseModel):
    kind: Literal['round_trip', 'multi_city', 'shortlist'] = 'round_trip'
    origin: str
    destination: str
    # Absent for shortlists, whose candidates carry their own travel_dates.
    departure_date: date | None = None
    return_date: date | None = None
    legs: list[LegContext] = Field(default_factory=list)
