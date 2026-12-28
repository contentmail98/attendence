"""Sliding-window rate limiting and HTTP security header middleware.

Uses Redis sorted-window counters when REDIS_URL is configured (safe across
horizontally scaled workers) and falls back automatically to a bounded
thread-safe in-memory sliding window for $0 single-instance deployments.
"""

from __future__ import annotations

import os
import re
import threading
import time
from collections import OrderedDict, deque
from typing import Deque, Dict, Optional, Tuple

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from cache_backend import cache

SAFE_IDENTIFIER_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


def validate_safe_identifier(value: str, label: str = "identifier") -> str:
    clean = (value or "").strip()
    if not SAFE_IDENTIFIER_RE.match(clean):
        raise ValueError(f"Invalid {label}: contains disallowed characters.")
    return clean


class RateLimiter:
    """Sliding-window per-(bucket, client_ip) rate limiter with optional Redis backing."""

    def __init__(self, max_entries: int = 5000) -> None:
        self._lock = threading.Lock()
        self._windows: OrderedDict[str, Deque[float]] = OrderedDict()
        self._max_entries = max_entries

    def reset(self) -> None:
        with self._lock:
            self._windows.clear()

    def _client_ip(self, request: Request) -> str:
        fwd = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
        if fwd:
            return fwd
        if request.client and request.client.host:
            return request.client.host
        return "127.0.0.1"

    def check(
        self,
        request: Request,
        bucket: str,
        limit: int,
        window_seconds: int = 60,
    ) -> Tuple[bool, int, int]:
        """Return (allowed, remaining, retry_after_seconds)."""
        if os.getenv("RATE_LIMIT_ENABLED", "true").lower() in ("false", "0", "no"):
            return True, limit, 0

        ip = self._client_ip(request)
        key = f"rl:{bucket}:{ip}"
        now = time.time()

        client = cache._active_redis()
        if client is not None:
            try:
                pipe = client.pipeline()
                pipe.incr(key)
                pipe.ttl(key)
                cnt, ttl_val = pipe.execute()
                if ttl_val is None or ttl_val < 0:
                    client.expire(key, window_seconds)
                    ttl_val = window_seconds
                allowed = int(cnt) <= limit
                remaining = max(0, limit - int(cnt))
                retry_after = int(ttl_val) if not allowed else 0
                return allowed, remaining, max(1, retry_after) if not allowed else 0
            except Exception:
                pass

        cutoff = now - float(window_seconds)
        with self._lock:
            dq = self._windows.get(key)
            if dq is None:
                dq = deque()
                self._windows[key] = dq
            else:
                self._windows.move_to_end(key)

            while dq and dq[0] <= cutoff:
                dq.popleft()

            while len(self._windows) > self._max_entries:
                self._windows.popitem(last=False)

            if len(dq) >= limit:
                oldest = dq[0]
                retry_after = max(1, int(window_seconds - (now - oldest)) + 1)
                return False, 0, retry_after

            dq.append(now)
            remaining = max(0, limit - len(dq))
            return True, remaining, 0


rate_limiter = RateLimiter()


def _route_policy(path: str, method: str) -> Tuple[str, int, int]:
    """Select (bucket, limit_per_window, window_seconds) by route risk."""
    default_auth = int(os.getenv("RATE_LIMIT_AUTH_PER_MIN", "25"))
    default_write = int(os.getenv("RATE_LIMIT_WRITE_PER_MIN", "120"))
    default_read = int(os.getenv("RATE_LIMIT_READ_PER_MIN", "300"))

    low = path.lower()
    if "/auth/login" in low or "/auth/verify-otp" in low or "/super-admin/login" in low:
        return "auth", default_auth, 60
    if method.upper() in ("POST", "PUT", "DELETE", "PATCH"):
        return "write", default_write, 60
    return "read", default_read, 60


class SecurityMiddleware(BaseHTTPMiddleware):
    """Apply sliding-window rate limits + defensive security headers to every HTTP response."""

    async def dispatch(self, request: Request, call_next):
        path = request.url.path or "/"
        # Never throttle ultra-light health/ping probes
        if path not in ("/ping", "/health"):
            bucket, limit, win = _route_policy(path, request.method)
            allowed, remaining, retry_after = rate_limiter.check(request, bucket, limit, win)
            if not allowed:
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Too many requests. Please slow down and try again shortly."},
                    headers={
                        "Retry-After": str(retry_after),
                        "X-RateLimit-Limit": str(limit),
                        "X-RateLimit-Remaining": "0",
                    },
                )
        else:
            limit, remaining = 1000, 999

        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        response.headers.setdefault("X-RateLimit-Limit", str(limit))
        response.headers.setdefault("X-RateLimit-Remaining", str(remaining))
        return response
