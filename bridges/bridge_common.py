"""Shared state, IST timestamp formatting, and webhook posting helpers for Windows RS9N bridges."""

from __future__ import annotations

import json
import os
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable, Optional, Tuple

import requests

IST = timezone(timedelta(hours=5, minutes=30))
DEFAULT_INSTITUTE_CODE = "super30"
DEFAULT_BASE_URL = "https://attendance-api-iw7z.onrender.com"


def resolve_state_path(state_file: str | Path, script_dir: Path) -> Path:
    path = Path(state_file)
    return path if path.is_absolute() else (script_dir / path)


def build_webhook_url(base_url: str, institute_code: str) -> str:
    clean_base = base_url.strip().rstrip("/")
    clean_code = institute_code.strip().lower()
    return f"{clean_base}/api/institutes/{clean_code}/events"


def to_ist(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=IST)
    return dt.astimezone(IST)


def ensure_ist_iso(dt: datetime) -> str:
    return to_ist(dt).replace(microsecond=0).isoformat()


def normalize_student_id(raw_id: Any, strip_leading_zeros: bool = False) -> str:
    if raw_id is None:
        return ""
    if isinstance(raw_id, float) and raw_id.is_integer():
        text = str(int(raw_id))
    else:
        text = str(raw_id).strip()
        if text.endswith(".0") and text[:-2].isdigit():
            text = text[:-2]
    if strip_leading_zeros and text.isdigit():
        stripped = text.lstrip("0")
        return stripped if stripped else "0"
    return text


def make_punch_key(student_id: str, punch_dt: datetime) -> str:
    return f"{student_id}|{ensure_ist_iso(punch_dt)}"


class PunchStateStore:
    """Atomic JSON checkpoint store preventing historical backfill spam and duplicate sends."""

    def __init__(self, path: Path, max_keys: int = 5000) -> None:
        self.path = path
        self.max_keys = max_keys
        self.initialized = False
        self.baseline_cutoff_iso: Optional[str] = None
        self.last_seen_iso: Optional[str] = None
        self._sent_order: list[str] = []
        self._sent_set: set[str] = set()
        self.pending_queue: list[dict[str, str]] = []
        self._pending_keys: set[str] = set()
        self._load()

    def _load(self) -> None:
        if not self.path.exists():
            return
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except Exception:
            return
        self.initialized = bool(data.get("initialized", False))
        self.baseline_cutoff_iso = data.get("baseline_cutoff_iso")
        self.last_seen_iso = data.get("last_seen_iso")
        keys = [str(k) for k in data.get("sent_keys", [])]
        if len(keys) > self.max_keys:
            keys = keys[-self.max_keys :]
        self._sent_order = keys
        self._sent_set = set(keys)
        raw_pending = data.get("pending_queue", [])
        self.pending_queue = []
        self._pending_keys = set()
        for item in raw_pending:
            if not isinstance(item, dict):
                continue
            k = str(item.get("key") or "").strip()
            sid = str(item.get("student_id") or "").strip()
            p_iso = str(item.get("punch_iso") or "").strip()
            if k and sid and p_iso and k not in self._sent_set and k not in self._pending_keys:
                self.pending_queue.append({"key": k, "student_id": sid, "punch_iso": p_iso})
                self._pending_keys.add(k)

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "initialized": self.initialized,
            "baseline_cutoff_iso": self.baseline_cutoff_iso,
            "last_seen_iso": self.last_seen_iso,
            "sent_keys": self._sent_order[-self.max_keys :],
            "pending_queue": self.pending_queue,
        }
        fd, tmp_name = tempfile.mkstemp(
            dir=str(self.path.parent),
            prefix=f".{self.path.name}.",
            suffix=".tmp",
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(payload, fh, indent=2)
            os.replace(tmp_name, self.path)
        finally:
            if os.path.exists(tmp_name):
                try:
                    os.remove(tmp_name)
                except OSError:
                    pass

    def needs_baseline(self) -> bool:
        return not self.initialized

    def initialize_baseline(
        self,
        existing_keys: Iterable[str],
        cutoff_dt: Optional[datetime] = None,
    ) -> None:
        for key in existing_keys:
            if key not in self._sent_set:
                self._sent_set.add(key)
                self._sent_order.append(key)
        if len(self._sent_order) > self.max_keys:
            self._sent_order = self._sent_order[-self.max_keys :]
            self._sent_set = set(self._sent_order)
        if cutoff_dt is not None:
            iso = ensure_ist_iso(cutoff_dt)
            self.baseline_cutoff_iso = iso
            self.last_seen_iso = iso
        self.initialized = True
        self._save()

    def is_before_baseline(self, punch_dt: datetime) -> bool:
        if not self.baseline_cutoff_iso:
            return False
        try:
            cutoff = to_ist(datetime.fromisoformat(self.baseline_cutoff_iso))
        except ValueError:
            return False
        return to_ist(punch_dt).replace(microsecond=0) < cutoff

    def has_sent(self, key: str) -> bool:
        return key in self._sent_set

    def last_seen_datetime(self) -> Optional[datetime]:
        if not self.last_seen_iso:
            return None
        try:
            return to_ist(datetime.fromisoformat(self.last_seen_iso))
        except ValueError:
            return None

    def mark_sent(self, key: str, punch_dt: datetime) -> None:
        if key not in self._sent_set:
            self._sent_set.add(key)
            self._sent_order.append(key)
            if len(self._sent_order) > self.max_keys:
                dropped = self._sent_order[: len(self._sent_order) - self.max_keys]
                self._sent_order = self._sent_order[-self.max_keys :]
                for item in dropped:
                    if item not in self._sent_set:
                        continue
                    if item not in self._sent_order:
                        self._sent_set.discard(item)

        punch_ist = to_ist(punch_dt).replace(microsecond=0)
        prev = self.last_seen_datetime()
        if prev is None or punch_ist > prev:
            self.last_seen_iso = punch_ist.isoformat()
        if key in self._pending_keys:
            self._pending_keys.discard(key)
            self.pending_queue = [p for p in self.pending_queue if p.get("key") != key]
        self.initialized = True
        self._save()

    def enqueue_many(self, items: Iterable[Tuple[str, str, datetime]]) -> int:
        """Persist unseen punches locally so offline periods never drop records."""
        added = 0
        for key, sid, dt in items:
            if key in self._sent_set or key in self._pending_keys:
                continue
            self.pending_queue.append(
                {
                    "key": key,
                    "student_id": sid,
                    "punch_iso": ensure_ist_iso(dt),
                }
            )
            self._pending_keys.add(key)
            added += 1
        if added > 0:
            self.initialized = True
            self._save()
        return added

    def drop_pending(self, key: str) -> None:
        if key in self._pending_keys:
            self._pending_keys.discard(key)
            self.pending_queue = [p for p in self.pending_queue if p.get("key") != key]
            self._save()


def _post_punch_detailed(
    session: requests.Session,
    webhook_url: str,
    student_id: str,
    punch_dt: datetime,
    device_name: str,
    timeout: int = 30,
    max_retries: int = 3,
) -> Tuple[bool, bool, str]:
    """Post a single punch and distinguish server/network reachability errors."""
    payload = {
        "dateTime": ensure_ist_iso(punch_dt),
        "eventType": "AccessControllerEvent",
        "deviceName": device_name,
        "AccessControllerEvent": {
            "deviceName": device_name,
            "majorEventType": 5,
            "subEventType": 75,
            "employeeNoString": student_id,
            "attendanceStatus": "checkIn",
        },
    }

    last_err = "unknown error"
    unreachable = False
    for attempt in range(1, max_retries + 1):
        try:
            resp = session.post(webhook_url, json=payload, timeout=timeout)
            if 200 <= resp.status_code < 300:
                try:
                    data = resp.json()
                    punch_type = data.get("punch_type", data.get("status", "OK"))
                except Exception:
                    punch_type = "OK"
                return True, False, f"HTTP {resp.status_code} ({punch_type})"

            last_err = f"HTTP {resp.status_code}: {resp.text[:200]}"
            if resp.status_code < 500 and resp.status_code != 429:
                return False, False, last_err
            unreachable = True
        except requests.RequestException as exc:
            last_err = str(exc)
            unreachable = True

        if attempt < max_retries:
            time.sleep(min(2 * attempt, 6))

    return False, unreachable, last_err


def post_punch(
    session: requests.Session,
    webhook_url: str,
    student_id: str,
    punch_dt: datetime,
    device_name: str,
    timeout: int = 30,
    max_retries: int = 3,
) -> Tuple[bool, str]:
    """Post a single punch to FastAPI webhook /api/institutes/{code}/events."""
    ok, _, detail = _post_punch_detailed(
        session=session,
        webhook_url=webhook_url,
        student_id=student_id,
        punch_dt=punch_dt,
        device_name=device_name,
        timeout=timeout,
        max_retries=max_retries,
    )
    return ok, detail


def sync_normalized_punches(
    punches: list[Tuple[str, datetime]],
    state: PunchStateStore,
    session: requests.Session,
    webhook_url: str,
    device_name: str,
    backfill_today: bool = False,
) -> Tuple[int, int]:
    """Initialize baseline safely, persist unseen punches locally, and flush when online."""
    ordered = sorted(punches, key=lambda item: (to_ist(item[1]), item[0]))

    if state.needs_baseline():
        now_ist = datetime.now(IST).replace(microsecond=0)
        if backfill_today:
            today_start = now_ist.replace(hour=0, minute=0, second=0, microsecond=0)
            baseline_keys = [
                make_punch_key(sid, dt)
                for sid, dt in ordered
                if to_ist(dt) < today_start
            ]
            state.initialize_baseline(baseline_keys, cutoff_dt=today_start)
            print(
                f"[INIT] Baseline set to start of today ({today_start.isoformat()}); "
                f"forwarding today's punches..."
            )
        else:
            cutoff = (
                max(to_ist(dt).replace(microsecond=0) for _, dt in ordered)
                if ordered
                else None
            )
            baseline_keys = [make_punch_key(sid, dt) for sid, dt in ordered]
            state.initialize_baseline(baseline_keys, cutoff_dt=cutoff)
            cutoff_msg = cutoff.isoformat() if cutoff else "now (empty history)"
            print(
                f"[INIT] Baseline recorded ({len(ordered)} existing punch(es) skipped). "
                f"Listening for new punches from {cutoff_msg}..."
            )
            return 0, 0

    to_queue = []
    for sid, dt in ordered:
        key = make_punch_key(sid, dt)
        if state.has_sent(key) or state.is_before_baseline(dt):
            continue
        to_queue.append((key, sid, dt))
    newly_queued = state.enqueue_many(to_queue)
    if newly_queued:
        print(f"[QUEUE] Saved {newly_queued} new punch(es) locally for delivery.", flush=True)

    sent = 0
    failed = 0
    pending_snapshot = list(state.pending_queue)
    pending_snapshot.sort(key=lambda item: (item.get("punch_iso", ""), item.get("student_id", "")))
    for idx, item in enumerate(pending_snapshot):
        key = item["key"]
        sid = item["student_id"]
        try:
            dt = to_ist(datetime.fromisoformat(item["punch_iso"]))
        except ValueError:
            state.drop_pending(key)
            continue

        ok, unreachable, detail = _post_punch_detailed(
            session, webhook_url, sid, dt, device_name, timeout=15, max_retries=2
        )
        if ok:
            state.mark_sent(key, dt)
            print(f"[SENT] ID #{sid} @ {ensure_ist_iso(dt)} -> {detail}", flush=True)
            sent += 1
        elif unreachable:
            remaining = len(pending_snapshot) - idx
            failed += remaining
            print(
                f"[OFFLINE] Server unreachable ({detail}). "
                f"{remaining} queued punch(es) preserved locally — will retry automatically.",
                flush=True,
            )
            break
        else:
            print(f"[WARN] Failed ID #{sid} @ {ensure_ist_iso(dt)}: {detail}", flush=True)
            failed += 1
    return sent, failed

