"""Hybrid optional Redis + in-memory LRU/TTL cache and shared pagination utilities.

Keeps $0 free-tier compatibility by falling back automatically to a bounded,
thread-safe in-memory OrderedDict LRU+TTL cache whenever REDIS_URL is unset or
the Redis server is unavailable. When REDIS_URL is provided, caches are stored
in Redis with prefix invalidation so multi-worker / scaled deployments stay in sync.
"""

from __future__ import annotations

import json
import math
import os
import threading
import time
from collections import OrderedDict
from typing import Any, Dict, List, Optional, Sequence, Tuple

from fastapi import Response

try:
    import redis  # type: ignore
except ImportError:  # pragma: no cover - optional dependency
    redis = None  # type: ignore


DEFAULT_CACHE_TTL_SECONDS = float(os.getenv("API_CACHE_TTL_SECONDS", "20.0"))
MAX_LOCAL_CACHE_ENTRIES = int(os.getenv("MAX_LOCAL_CACHE_ENTRIES", "2000"))
CACHE_KEY_PREFIX = os.getenv("CACHE_KEY_PREFIX", "att:").strip() or "att:"


class CacheBackend:
    """Thread-safe cache supporting optional Redis with automatic in-memory LRU/TTL fallback."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._local: OrderedDict[str, Tuple[float, str]] = OrderedDict()
        self._hits = 0
        self._misses = 0
        self._redis_client = None
        self._redis_disabled_until = 0.0
        self._init_redis()

    def _init_redis(self) -> None:
        redis_url = os.getenv("REDIS_URL", "").strip()
        if not redis_url or redis is None:
            self._redis_client = None
            return
        try:
            self._redis_client = redis.Redis.from_url(
                redis_url,
                decode_responses=True,
                socket_connect_timeout=1.2,
                socket_timeout=1.2,
                retry_on_timeout=False,
            )
        except Exception:
            self._redis_client = None

    def _active_redis(self):
        if self._redis_client is None:
            return None
        if time.monotonic() < self._redis_disabled_until:
            return None
        return self._redis_client

    def _full_key(self, key: str) -> str:
        return f"{CACHE_KEY_PREFIX}{key}"

    def get_json(self, key: str) -> Optional[Any]:
        full_key = self._full_key(key)
        client = self._active_redis()
        if client is not None:
            try:
                raw = client.get(full_key)
                if raw is not None:
                    with self._lock:
                        self._hits += 1
                    return json.loads(raw)
            except Exception:
                # Cool down Redis briefly on failure so free-tier requests never stall
                self._redis_disabled_until = time.monotonic() + 30.0

        now_ts = time.monotonic()
        with self._lock:
            entry = self._local.get(full_key)
            if entry is not None:
                exp, raw_json = entry
                if exp > now_ts:
                    self._local.move_to_end(full_key)
                    self._hits += 1
                    return json.loads(raw_json)
                self._local.pop(full_key, None)
            self._misses += 1
        return None

    def set_json(self, key: str, value: Any, ttl_seconds: Optional[float] = None) -> None:
        ttl = max(1.0, float(ttl_seconds if ttl_seconds is not None else DEFAULT_CACHE_TTL_SECONDS))
        full_key = self._full_key(key)
        try:
            payload = json.dumps(value, separators=(",", ":"), default=str)
        except Exception:
            return

        client = self._active_redis()
        if client is not None:
            try:
                client.setex(full_key, int(math.ceil(ttl)), payload)
            except Exception:
                self._redis_disabled_until = time.monotonic() + 30.0

        now_ts = time.monotonic()
        with self._lock:
            if full_key in self._local:
                self._local.move_to_end(full_key)
            self._local[full_key] = (now_ts + ttl, payload)
            while len(self._local) > MAX_LOCAL_CACHE_ENTRIES:
                self._local.popitem(last=False)

    def invalidate_prefix(self, prefix: str) -> None:
        full_prefix = self._full_key(prefix)
        client = self._active_redis()
        if client is not None:
            try:
                batch: List[str] = []
                for k in client.scan_iter(match=f"{full_prefix}*", count=200):
                    batch.append(k)
                    if len(batch) >= 200:
                        client.delete(*batch)
                        batch.clear()
                if batch:
                    client.delete(*batch)
            except Exception:
                self._redis_disabled_until = time.monotonic() + 30.0

        with self._lock:
            for k in [k for k in self._local.keys() if k.startswith(full_prefix)]:
                self._local.pop(k, None)

    def invalidate_institute(self, institute_id: int, scope: Optional[str] = None) -> None:
        if scope:
            self.invalidate_prefix(f"{scope}:{institute_id}:")
        else:
            for s in (
                "recent_punches",
                "student_att",
                "students",
                "teachers",
                "announcements",
                "timetable",
                "tests",
                "billing",
                "expenses",
                "enquiries",
                "classes",
                "payslips",
                "meta",
            ):
                self.invalidate_prefix(f"{s}:{institute_id}:")

    def stats(self) -> Dict[str, Any]:
        with self._lock:
            local_size = len(self._local)
            hits = self._hits
            misses = self._misses
        client = self._active_redis()
        return {
            "backend": "redis" if client is not None else "memory",
            "local_entries": local_size,
            "hits": hits,
            "misses": misses,
        }


cache = CacheBackend()


def apply_pagination(
    items: Sequence[Any],
    page: Optional[int] = None,
    limit: Optional[int] = None,
    paginated: bool = False,
    response: Optional[Response] = None,
    default_limit: int = 25,
    max_limit: int = 200,
) -> Any:
    """Apply optional slice pagination and attach standard X-Total-* headers.

    When neither `page` nor `paginated` is requested, returns all items unchanged
    while still populating `X-Total-Count` for backward-compatible clients.
    """
    total = len(items)
    if response is not None:
        response.headers["X-Total-Count"] = str(total)

    if page is None and not paginated and limit is None:
        return list(items)

    safe_limit = max(1, min(int(limit or default_limit), max_limit))
    total_pages = max(1, math.ceil(total / safe_limit)) if total else 1
    safe_page = max(1, min(int(page or 1), total_pages)) if page is not None else 1
    offset = (safe_page - 1) * safe_limit
    sliced = list(items[offset : offset + safe_limit])

    if response is not None:
        response.headers["X-Page"] = str(safe_page)
        response.headers["X-Limit"] = str(safe_limit)
        response.headers["X-Total-Pages"] = str(total_pages)
        response.headers["X-Has-Next"] = "true" if safe_page < total_pages else "false"

    if paginated:
        return {
            "items": sliced,
            "pagination": {
                "page": safe_page,
                "limit": safe_limit,
                "total": total,
                "total_pages": total_pages,
                "has_next": safe_page < total_pages,
                "has_prev": safe_page > 1,
            },
        }
    return sliced
