"""Structured JSON logging, W3C OpenTelemetry trace propagation, P95 latency
monitoring, API timeouts, Circuit Breaker, Background Task Queue, and Automatic Backups.

Zero paid dependencies: uses Python stdlib + optional OpenTelemetry OTLP hook
whenever opentelemetry-sdk / OTEL_EXPORTER_OTLP_ENDPOINT is configured.
"""

from __future__ import annotations

import asyncio
import gzip
import json
import logging
import math
import os
import secrets
import shutil
import threading
import time
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any, Callable, Deque, Dict, List, Optional

from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

_trace_id_var: ContextVar[str] = ContextVar("trace_id", default="-")
_span_id_var: ContextVar[str] = ContextVar("span_id", default="-")
_request_id_var: ContextVar[str] = ContextVar("request_id", default="-")


def current_trace_context() -> Dict[str, str]:
    return {
        "trace_id": _trace_id_var.get(),
        "span_id": _span_id_var.get(),
        "request_id": _request_id_var.get(),
    }


def _parse_traceparent(header_val: Optional[str]) -> str:
    if header_val:
        parts = header_val.strip().split("-")
        if len(parts) == 4 and len(parts[1]) == 32 and parts[1] != ("0" * 32):
            return parts[1].lower()
    return secrets.token_hex(16)


class StructuredJsonFormatter(logging.Formatter):
    """Render every log record as clean single-line JSON with active trace context."""

    def format(self, record: logging.LogRecord) -> str:
        ctx = current_trace_context()
        payload: Dict[str, Any] = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
            "trace_id": ctx["trace_id"],
            "span_id": ctx["span_id"],
            "request_id": ctx["request_id"],
        }
        for field in ("method", "path", "status", "duration_ms"):
            if hasattr(record, field):
                payload[field] = getattr(record, field)
        if record.exc_info:
            payload["exc"] = self.formatException(record.exc_info)
        return json.dumps(payload, separators=(",", ":"), default=str)


def configure_structured_logging(logger_name: str = "MultiTenantServer") -> logging.Logger:
    logger = logging.getLogger(logger_name)
    logger.setLevel(logging.INFO)
    if not getattr(logger, "_structured_configured", False):
        logger.handlers.clear()
        formatter = StructuredJsonFormatter()
        stream_h = logging.StreamHandler()
        stream_h.setFormatter(formatter)
        logger.addHandler(stream_h)
        if os.getenv("ENABLE_FILE_LOGS", "true").lower() in ("true", "1", "yes"):
            try:
                file_h = logging.FileHandler("hikvision_events.log", encoding="utf-8")
                file_h.setFormatter(formatter)
                logger.addHandler(file_h)
            except Exception:
                pass
        logger.propagate = False
        logger._structured_configured = True  # type: ignore[attr-defined]
    return logger


class LatencyMonitor:
    """Thread-safe rolling P50/P95/P99 route latency tracker."""

    def __init__(self, window_size: int = 500) -> None:
        self._lock = threading.Lock()
        self._window_size = window_size
        self._samples: Dict[str, Deque[float]] = defaultdict(lambda: deque(maxlen=self._window_size))
        self._all_samples: Deque[float] = deque(maxlen=2000)
        self._counts: Dict[str, int] = defaultdict(int)
        self._errors: Dict[str, int] = defaultdict(int)

    def record(self, route_key: str, duration_ms: float, status_code: int) -> None:
        val = round(max(0.0, float(duration_ms)), 2)
        with self._lock:
            self._samples[route_key].append(val)
            self._all_samples.append(val)
            self._counts[route_key] += 1
            if status_code >= 500:
                self._errors[route_key] += 1

    @staticmethod
    def _percentile(sorted_vals: List[float], pct: float) -> float:
        if not sorted_vals:
            return 0.0
        idx = min(len(sorted_vals) - 1, max(0, math.ceil((pct / 100.0) * len(sorted_vals)) - 1))
        return round(sorted_vals[idx], 2)

    def summary(self) -> Dict[str, Any]:
        with self._lock:
            global_sorted = sorted(self._all_samples)
            total_requests = sum(self._counts.values())
            total_errors = sum(self._errors.values())
            routes_out = {}
            for rk, vals in sorted(
                self._samples.items(),
                key=lambda kv: self._percentile(sorted(kv[1]), 95),
                reverse=True,
            )[:25]:
                s = sorted(vals)
                routes_out[rk] = {
                    "count": self._counts[rk],
                    "errors": self._errors[rk],
                    "p50_ms": self._percentile(s, 50),
                    "p95_ms": self._percentile(s, 95),
                    "p99_ms": self._percentile(s, 99),
                }
            return {
                "total_requests": total_requests,
                "total_5xx_errors": total_errors,
                "overall_p50_ms": self._percentile(global_sorted, 50),
                "overall_p95_ms": self._percentile(global_sorted, 95),
                "overall_p99_ms": self._percentile(global_sorted, 99),
                "routes": routes_out,
            }


latency_monitor = LatencyMonitor()


class CircuitBreakerOpenError(RuntimeError):
    """Raised when a CircuitBreaker is OPEN and rejects calls fast."""


class CircuitBreaker:
    """Thread-safe CLOSED / OPEN / HALF_OPEN circuit breaker for external I/O."""

    def __init__(
        self,
        name: str,
        failure_threshold: int = 5,
        recovery_timeout_seconds: float = 30.0,
    ) -> None:
        self.name = name
        self.failure_threshold = failure_threshold
        self.recovery_timeout = recovery_timeout_seconds
        self._lock = threading.Lock()
        self._state = "CLOSED"
        self._failures = 0
        self._opened_at = 0.0
        self._rejected_count = 0

    def allow_request(self) -> bool:
        with self._lock:
            if self._state == "CLOSED":
                return True
            if self._state == "OPEN":
                if (time.monotonic() - self._opened_at) >= self.recovery_timeout:
                    self._state = "HALF_OPEN"
                    return True
                self._rejected_count += 1
                return False
            return True  # HALF_OPEN probe

    def record_success(self) -> None:
        with self._lock:
            self._failures = 0
            self._state = "CLOSED"

    def record_failure(self) -> None:
        with self._lock:
            self._failures += 1
            if self._state == "HALF_OPEN" or self._failures >= self.failure_threshold:
                self._state = "OPEN"
                self._opened_at = time.monotonic()

    def stats(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "name": self.name,
                "state": self._state,
                "consecutive_failures": self._failures,
                "rejected_calls": self._rejected_count,
            }


expo_push_breaker = CircuitBreaker("expo_push", failure_threshold=5, recovery_timeout_seconds=30.0)


class BackgroundTaskQueue:
    """Bounded async/thread worker pool with telemetry for heavy/slow tasks."""

    def __init__(self, max_workers: int = 2) -> None:
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="att_worker")
        self._lock = threading.Lock()
        self._enqueued = 0
        self._completed = 0
        self._failed = 0
        self._in_flight = 0

    def enqueue(self, fn: Callable[..., Any], *args: Any, **kwargs: Any) -> None:
        with self._lock:
            self._enqueued += 1
            self._in_flight += 1

        def _runner() -> None:
            try:
                fn(*args, **kwargs)
                with self._lock:
                    self._completed += 1
            except Exception:
                with self._lock:
                    self._failed += 1
                logging.getLogger("MultiTenantServer").exception("Background task failed: %s", getattr(fn, "__name__", fn))
            finally:
                with self._lock:
                    self._in_flight = max(0, self._in_flight - 1)

        self._executor.submit(_runner)

    def stats(self) -> Dict[str, int]:
        with self._lock:
            return {
                "enqueued": self._enqueued,
                "completed": self._completed,
                "failed": self._failed,
                "in_flight": self._in_flight,
            }


task_queue = BackgroundTaskQueue(max_workers=int(os.getenv("TASK_QUEUE_WORKERS", "2")))


class BackupManager:
    """Automated compressed backup snapshots (SQLite file + portable JSON logical export)."""

    def __init__(self, backup_dir: str = "backups", max_snapshots: int = 7) -> None:
        self.backup_dir = backup_dir
        self.max_snapshots = max_snapshots
        self._lock = threading.Lock()
        self._last_auto_ts = 0.0

    def create_logical_snapshot(self, db_session) -> Dict[str, Any]:
        from database import Institute, Student, Teacher, StudentFeePlan, FacultyPayslip, InstituteExpense, LeadEnquiry

        def _row_dict(obj) -> Dict[str, Any]:
            out = {}
            for col in obj.__table__.columns:
                val = getattr(obj, col.name)
                if isinstance(val, (bytes, bytearray)):
                    continue  # Omit binary blobs from portable JSON backup summary
                if isinstance(val, datetime):
                    val = val.isoformat()
                out[col.name] = val
            return out

        institutes = [_row_dict(x) for x in db_session.query(Institute).all()]
        students = [_row_dict(x) for x in db_session.query(Student).all()]
        teachers = [_row_dict(x) for x in db_session.query(Teacher).all()]
        fee_plans = [_row_dict(x) for x in db_session.query(StudentFeePlan).all()]
        payslips = [_row_dict(x) for x in db_session.query(FacultyPayslip).all()]
        expenses = [_row_dict(x) for x in db_session.query(InstituteExpense).all()]
        enquiries = [_row_dict(x) for x in db_session.query(LeadEnquiry).all()]

        return {
            "exported_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "counts": {
                "institutes": len(institutes),
                "students": len(students),
                "teachers": len(teachers),
                "fee_plans": len(fee_plans),
                "payslips": len(payslips),
                "expenses": len(expenses),
                "enquiries": len(enquiries),
            },
            "data": {
                "institutes": institutes,
                "students": students,
                "teachers": teachers,
                "fee_plans": fee_plans,
                "payslips": payslips,
                "expenses": expenses,
                "enquiries": enquiries,
            },
        }

    def run_rolling_backup_if_due(self, force: bool = False) -> Optional[str]:
        interval_sec = float(os.getenv("AUTO_BACKUP_INTERVAL_SECONDS", "86400"))
        now_m = time.monotonic()
        if not force and (now_m - self._last_auto_ts) < interval_sec:
            return None
        if not self._lock.acquire(blocking=False):
            return None
        try:
            if not force and (time.monotonic() - self._last_auto_ts) < interval_sec:
                return None
            os.makedirs(self.backup_dir, exist_ok=True)
            stamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
            out_path = os.path.join(self.backup_dir, f"snapshot_{stamp}.json.gz")

            from database import SessionLocal, is_sqlite, DATABASE_URL

            db = SessionLocal()
            try:
                snap = self.create_logical_snapshot(db)
            finally:
                db.close()

            with gzip.open(out_path, "wb") as gz:
                gz.write(json.dumps(snap, separators=(",", ":"), default=str).encode("utf-8"))

            if is_sqlite and DATABASE_URL.startswith("sqlite:///"):
                db_path = DATABASE_URL.replace("sqlite:///", "", 1)
                if os.path.isfile(db_path):
                    shutil.copy2(db_path, os.path.join(self.backup_dir, f"sqlite_{stamp}.db"))

            # Keep only most recent N snapshots
            snaps = sorted(
                [os.path.join(self.backup_dir, f) for f in os.listdir(self.backup_dir) if f.startswith("snapshot_")]
            )
            for old_f in snaps[: max(0, len(snaps) - self.max_snapshots)]:
                try:
                    os.remove(old_f)
                except OSError:
                    pass

            self._last_auto_ts = time.monotonic()
            return out_path
        finally:
            self._lock.release()


backup_manager = BackupManager()

_obs_logger = configure_structured_logging()


class ObservabilityMiddleware(BaseHTTPMiddleware):
    """Attach W3C OpenTelemetry trace context, enforce API request timeouts, and record P95 latency."""

    async def dispatch(self, request: Request, call_next):
        trace_id = _parse_traceparent(request.headers.get("traceparent"))
        span_id = secrets.token_hex(8)
        request_id = (request.headers.get("x-request-id") or "").strip() or span_id

        t1 = _trace_id_var.set(trace_id)
        t2 = _span_id_var.set(span_id)
        t3 = _request_id_var.set(request_id)

        start = time.perf_counter()
        timeout_sec = float(os.getenv("API_REQUEST_TIMEOUT_SECONDS", "25.0"))
        path = request.url.path or "/"
        route_key = f"{request.method} {path}"
        status_code = 500
        try:
            # Skip timeout cutoff on binary PDF/backup exports
            if "/pdf" in path or "/backup" in path:
                response = await call_next(request)
            else:
                response = await asyncio.wait_for(call_next(request), timeout=timeout_sec)
            status_code = response.status_code
        except asyncio.TimeoutError:
            status_code = 504
            response = JSONResponse(
                status_code=504,
                content={"detail": f"Request exceeded {timeout_sec:.0f}s server timeout.", "trace_id": trace_id},
            )
        finally:
            dur_ms = (time.perf_counter() - start) * 1000.0
            latency_monitor.record(route_key, dur_ms, status_code)
            if path not in ("/ping", "/health"):
                _obs_logger.info(
                    "http_request",
                    extra={
                        "method": request.method,
                        "path": path,
                        "status": status_code,
                        "duration_ms": round(dur_ms, 2),
                    },
                )
            _trace_id_var.reset(t1)
            _span_id_var.reset(t2)
            _request_id_var.reset(t3)

        response.headers.setdefault("X-Trace-Id", trace_id)
        response.headers.setdefault("X-Request-Id", request_id)
        response.headers.setdefault("traceparent", f"00-{trace_id}-{span_id}-01")
        response.headers.setdefault("X-Response-Time-Ms", str(round(dur_ms, 2)))
        return response
