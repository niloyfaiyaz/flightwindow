"""Small process-local TTL + LRU-capacity map. Not shared across workers."""
from collections import OrderedDict
from threading import Lock
from time import monotonic
from typing import Callable, Generic, Hashable, TypeVar

K = TypeVar("K", bound=Hashable)
V = TypeVar("V")


class TTLCache(Generic[K, V]):
    def __init__(self, ttl_seconds: Callable[[], int] | int, capacity: Callable[[], int] | int = 256,
                 clock: Callable[[], float] = monotonic):
        # Callables let the cache follow config changes (tests swap the config).
        self._ttl = ttl_seconds if callable(ttl_seconds) else (lambda: ttl_seconds)
        self._capacity = capacity if callable(capacity) else (lambda: capacity)
        self.clock = clock
        self.entries: OrderedDict[K, tuple[float, V]] = OrderedDict()
        self.lock = Lock()

    @property
    def enabled(self) -> bool:
        return self._ttl() > 0

    def get(self, key: K) -> V | None:
        with self.lock:
            entry = self.entries.get(key)
            if entry is None:
                return None
            if entry[0] <= self.clock():
                del self.entries[key]
                return None
            self.entries.move_to_end(key)
            return entry[1]

    def put(self, key: K, value: V) -> None:
        if not self.enabled:
            return
        with self.lock:
            now = self.clock()
            self.entries.pop(key, None)
            for stale, (expiry, _) in list(self.entries.items()):
                if expiry <= now:
                    del self.entries[stale]
            while len(self.entries) >= self._capacity():
                self.entries.popitem(last=False)
            self.entries[key] = (now + self._ttl(), value)

    def values(self) -> list[V]:
        """Unexpired values, newest first."""
        with self.lock:
            now = self.clock()
            return [value for expiry, value in reversed(self.entries.values()) if expiry > now]

    def clear(self) -> None:
        with self.lock:
            self.entries.clear()
