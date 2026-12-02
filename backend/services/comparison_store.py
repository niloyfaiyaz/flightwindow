"""Bounded, process-local snapshots of trusted comparisons, not a database."""
from collections import OrderedDict
from dataclasses import dataclass
from threading import Lock
from time import monotonic
from uuid import uuid4

from comparison_schemas import Comparison, RouteContext
from flight_schemas import FlightSearch


@dataclass(frozen=True)
class Snapshot:
    route: RouteContext
    live_mode: bool
    comparison: Comparison


class ComparisonStore:
    def __init__(self, ttl_seconds=600, capacity=64, clock=monotonic):
        self.ttl = ttl_seconds
        self.capacity = capacity
        self.clock = clock
        self.entries = OrderedDict()
        self.lock = Lock()

    def put(self, search: FlightSearch | RouteContext, live_mode: bool, comparison: Comparison) -> str:
        route = search.model_copy(deep=True) if isinstance(search, RouteContext) else RouteContext(
            **search.model_dump(include={'origin', 'destination', 'departure_date', 'return_date'}))
        snapshot = Snapshot(route, live_mode, comparison.model_copy(deep=True))
        with self.lock:
            now = self.clock()
            self._expire(now)
            while len(self.entries) >= self.capacity:
                self.entries.popitem(last=False)
            identifier = str(uuid4())
            self.entries[identifier] = (now + self.ttl, snapshot)
            return identifier

    def _expire(self, now):
        for identifier, (expiry, _) in list(self.entries.items()):
            if expiry <= now:
                del self.entries[identifier]

    def get(self, identifier: str) -> Snapshot | None:
        with self.lock:
            self._expire(self.clock())
            entry = self.entries.get(identifier)
            if entry is None:
                return None
            value = entry[1]
            return Snapshot(value.route.model_copy(deep=True), value.live_mode, value.comparison.model_copy(deep=True))


def _configured_store() -> ComparisonStore:
    from app_config import get_app_config
    cache = get_app_config().cache
    return ComparisonStore(ttl_seconds=cache.comparison_ttl_seconds, capacity=cache.comparison_capacity)


comparison_store = _configured_store()
