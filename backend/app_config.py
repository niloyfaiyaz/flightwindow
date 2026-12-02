"""Non-secret application settings loaded from flightwindow.config.json.

Secrets stay in .env (see config.py). This file holds defaults, limits, cache
lifetimes and shared search presets. The public subset is served to the
frontend from /api/config so both sides agree on the same limits.
"""
import json
import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

CONFIG_FILE = Path(__file__).resolve().parent.parent / "flightwindow.config.json"
CabinClass = Literal["economy", "premium_economy", "business", "first"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SearchDefaults(_Strict):
    currency: str = Field(default="USD", pattern=r"^[A-Z]{3}$")
    adults: int = Field(default=1, ge=1, le=9)
    cabin_class: CabinClass = "economy"
    # None means any number of connections.
    max_connections: int | None = Field(default=None, ge=0, le=2)


class Limits(_Strict):
    max_window_days: int = Field(default=14, ge=1, le=31)
    max_multi_city_legs: int = Field(default=4, ge=2, le=6)
    max_shortlist: int = Field(default=5, ge=2, le=5)
    discovery_concurrency: int = Field(default=2, ge=1, le=6)


class Cache(_Strict):
    # 0 disables a cache. Duffel offers expire, so keep offer caching short.
    fares_ttl_seconds: int = Field(default=900, ge=0, le=86_400)
    offers_ttl_seconds: int = Field(default=300, ge=0, le=3_600)
    comparison_ttl_seconds: int = Field(default=600, ge=60, le=7_200)
    comparison_capacity: int = Field(default=64, ge=8, le=1_024)
    shortlist_offer_ttl_seconds: int = Field(default=1_800, ge=60, le=7_200)
    # Whole detailed searches kept for shortlisting (one search can hold 1,000+ offers).
    shortlist_search_capacity: int = Field(default=20, ge=2, le=200)


class Preset(_Strict):
    """Relative to today so shared presets never go stale."""
    id: str = Field(pattern=r"^[a-z0-9-]{1,40}$")
    name: str = Field(min_length=1, max_length=60)
    origin: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    destination: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    depart_in_days: tuple[int, int] = (21, 27)
    trip_length_days: tuple[int, int] = (5, 9)
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    adults: int | None = Field(default=None, ge=1, le=9)
    cabin_class: CabinClass | None = None
    max_connections: int | None = Field(default=None, ge=0, le=2)

    @model_validator(mode="after")
    def ordered(self):
        for start, end in (self.depart_in_days, self.trip_length_days):
            if start < 0 or end < start:
                raise ValueError("Ranges must be non-negative and ordered")
        return self


class AppConfig(_Strict):
    search: SearchDefaults = SearchDefaults()
    limits: Limits = Limits()
    cache: Cache = Cache()
    presets: list[Preset] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def preset_windows_fit(self):
        for preset in self.presets:
            depart = preset.depart_in_days[1] - preset.depart_in_days[0] + 1
            # The return window is the departure window widened by the trip-length spread.
            returns = depart + preset.trip_length_days[1] - preset.trip_length_days[0]
            if max(depart, returns) > self.limits.max_window_days:
                raise ValueError(f"Preset {preset.id} exceeds max_window_days")
        return self

    def public(self) -> dict:
        """Everything the browser may see. Cache internals stay server-side."""
        return {"search": self.search.model_dump(), "limits": self.limits.model_dump(),
                "presets": [preset.model_dump() for preset in self.presets]}


class ConfigError(RuntimeError):
    pass


def load_app_config(path: Path | None = None) -> AppConfig:
    path = Path(os.environ.get("FLIGHTWINDOW_CONFIG", "") or path or CONFIG_FILE)
    if not path.exists():
        return AppConfig()
    try:
        return AppConfig.model_validate(json.loads(path.read_text(encoding="utf-8-sig")))
    except (ValueError, ValidationError) as error:
        # Fail fast at startup with the file name; config holds no secrets.
        raise ConfigError(f"Invalid FlightWindow config in {path}: {error}") from None


_current = load_app_config()


def get_app_config() -> AppConfig:
    return _current


def set_app_config(value: AppConfig) -> None:
    global _current
    _current = value
