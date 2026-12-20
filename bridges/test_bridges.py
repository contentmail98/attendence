"""Unit & integration tests for Case 1 (RS9N ZK 4370) and Case 2 (AttendanceTracker DB) bridges."""

from __future__ import annotations

import os
import sqlite3
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

BRIDGES_DIR = Path(__file__).resolve().parent
REPO_ROOT = BRIDGES_DIR.parent
sys.path.insert(0, str(BRIDGES_DIR))
sys.path.insert(0, str(REPO_ROOT))

import bridge_common  # noqa: E402
import sync_attendancetracker_db as db_bridge  # noqa: E402
import sync_rs9n_realtime as realtime_bridge  # noqa: E402
import sync_rs9n_zk as zk_bridge  # noqa: E402


class FakeResponse:
    def __init__(self, status_code: int = 200, body: dict | None = None) -> None:
        self.status_code = status_code
        self._body = body or {"status": "success", "processed": True, "punch_type": "ENTRY"}
        self.text = str(self._body)

    def json(self) -> dict:
        return self._body


class FakeSession:
    def __init__(self, fail_first: bool = False) -> None:
        self.calls: list[tuple[str, dict]] = []
        self.fail_first = fail_first

    def post(self, url: str, json: dict, timeout: int = 30) -> FakeResponse:
        self.calls.append((url, json))
        if self.fail_first and len(self.calls) == 1:
            return FakeResponse(503, {"status": "error"})
        return FakeResponse(200)


def test_normalize_and_timestamps() -> None:
    assert bridge_common.normalize_student_id(101.0) == "101"
    assert bridge_common.normalize_student_id(" 00105 ") == "00105"
    assert bridge_common.normalize_student_id("00105", strip_leading_zeros=True) == "105"
    assert bridge_common.normalize_student_id("000", strip_leading_zeros=True) == "0"

    ole_dt = db_bridge.parse_db_punch_timestamp(
        datetime(2026, 12, 15, 0, 0, 0),
        datetime(1899, 12, 30, 8, 45, 12),
    )
    assert ole_dt == datetime(2026, 12, 15, 8, 45, 12, tzinfo=bridge_common.IST)

    us_dt = db_bridge.parse_db_punch_timestamp("12/15/2026", "09:10:05 PM")
    assert us_dt == datetime(2026, 12, 15, 21, 10, 5, tzinfo=bridge_common.IST)


def test_case1_zk_bridge_flow(tmp_dir: Path) -> None:
    state = bridge_common.PunchStateStore(tmp_dir / "zk_state.json")
    session = FakeSession()
    url = bridge_common.build_webhook_url(bridge_common.DEFAULT_BASE_URL, "super30")
    assert url == "https://attendance-api-iw7z.onrender.com/api/institutes/super30/events"

    # Initial poll has historical records -> baseline recorded, 0 posted
    old_logs = [
        SimpleNamespace(user_id="101", timestamp=datetime(2026, 12, 15, 8, 0, 0)),
        SimpleNamespace(user_id="102", timestamp=datetime(2026, 12, 15, 8, 5, 0)),
    ]
    punches = zk_bridge.extract_zk_punches(old_logs)
    sent, failed = bridge_common.sync_normalized_punches(
        punches, state, session, url, "Super30 RS9N Gate"
    )
    assert (sent, failed) == (0, 0)
    assert len(session.calls) == 0

    # New punch arrives even with 2-minute device clock lag -> MUST be sent
    new_logs = old_logs + [
        SimpleNamespace(user_id="103", timestamp=datetime(2026, 12, 15, 8, 6, 30)),
    ]
    punches2 = zk_bridge.extract_zk_punches(new_logs)
    sent2, failed2 = bridge_common.sync_normalized_punches(
        punches2, state, session, url, "Super30 RS9N Gate"
    )
    assert (sent2, failed2) == (1, 0)
    assert len(session.calls) == 1
    post_url, payload = session.calls[0]
    assert post_url.endswith("/api/institutes/super30/events")
    assert payload["AccessControllerEvent"]["employeeNoString"] == "103"
    assert payload["dateTime"] == "2026-12-15T08:06:30+05:30"

    # Repeat poll does NOT resend
    sent3, failed3 = bridge_common.sync_normalized_punches(
        punches2, state, session, url, "Super30 RS9N Gate"
    )
    assert (sent3, failed3) == (0, 0)
    assert len(session.calls) == 1

    # Failed POST must NOT mark punch as sent; next cycle must retry & succeed
    retry_logs = new_logs + [
        SimpleNamespace(user_id="105", timestamp=datetime(2026, 12, 15, 8, 12, 0)),
    ]
    punches3 = zk_bridge.extract_zk_punches(retry_logs)
    fail_session = FakeSession(fail_first=True)
    with patch("time.sleep"):
        ok_flag, _ = bridge_common.post_punch(
            fail_session,  # type: ignore[arg-type]
            url,
            "105",
            datetime(2026, 12, 15, 8, 12, 0),
            "Super30 RS9N Gate",
            max_retries=1,
        )
    assert not ok_flag
    sent_retry, failed_retry = bridge_common.sync_normalized_punches(
        punches3, state, fail_session, url, "Super30 RS9N Gate"
    )
    assert (sent_retry, failed_retry) == (1, 0)


def test_case2_attendancetracker_db_flow(tmp_dir: Path) -> None:
    db_file = tmp_dir / "AttendanceTracker.db"
    conn = sqlite3.connect(str(db_file))
    conn.execute(
        """
        CREATE TABLE Tran_MachineRawData (
            Srno INTEGER PRIMARY KEY AUTOINCREMENT,
            Cardno TEXT,
            PunchDate TEXT,
            PunchTime TEXT,
            Att_MarkBy TEXT
        )
        """
    )
    conn.execute(
        "INSERT INTO Tran_MachineRawData (Cardno, PunchDate, PunchTime, Att_MarkBy) VALUES (?, ?, ?, ?)",
        ("101", "2026-12-15", "09:00:00", "FP"),
    )
    conn.commit()

    table = db_bridge.resolve_target_table(conn, "sqlite")
    assert table.table_name == "Tran_MachineRawData"
    assert table.id_col == "Cardno"
    assert table.date_col == "PunchDate"
    assert table.time_col == "PunchTime"

    state = bridge_common.PunchStateStore(tmp_dir / "db_state.json")
    session = FakeSession()
    url = bridge_common.build_webhook_url("http://127.0.0.1:8000", "super30")

    # First run skips existing historical row
    punches1 = db_bridge.fetch_db_punches(conn, "sqlite", table)
    sent1, _ = bridge_common.sync_normalized_punches(
        punches1, state, session, url, "Super30 AttendanceTracker RS9N"
    )
    assert sent1 == 0

    # New row arrives in AttendanceTracker DB
    conn.execute(
        "INSERT INTO Tran_MachineRawData (Cardno, PunchDate, PunchTime, Att_MarkBy) VALUES (?, ?, ?, ?)",
        ("104", "2026-12-15", "09:12:45", "FP"),
    )
    conn.commit()
    punches2 = db_bridge.fetch_db_punches(conn, "sqlite", table)
    sent2, _ = bridge_common.sync_normalized_punches(
        punches2, state, session, url, "Super30 AttendanceTracker RS9N"
    )
    conn.close()

    assert sent2 == 1
    assert len(session.calls) == 1
    assert session.calls[0][1]["AccessControllerEvent"]["employeeNoString"] == "104"
    assert session.calls[0][1]["dateTime"] == "2026-12-15T09:12:45+05:30"


def test_realtime_5005_sbxpc_bridge_flow(tmp_dir: Path) -> None:
    state = bridge_common.PunchStateStore(tmp_dir / "rs9n_5005_state.json")
    session = FakeSession()
    url = bridge_common.build_webhook_url(bridge_common.DEFAULT_BASE_URL, "super30")

    # Initial poll from SBXPCDLL64 (including an invalid empty row that must be skipped)
    raw_initial = [
        (1, 2026, 12, 17, 20, 9, 57),
        (1, 2026, 12, 17, 20, 26, 43),
        (0, 0, 0, 0, 0, 0, 0),
    ]
    punches1 = realtime_bridge.normalize_sbxpc_records(raw_initial, strip_leading_zeros=True)
    assert len(punches1) == 2
    sent1, failed1 = bridge_common.sync_normalized_punches(
        punches1, state, session, url, "Super30 RS9N Gate"
    )
    assert (sent1, failed1) == (0, 0)
    assert len(session.calls) == 0

    # Idle poll with same device records -> ZERO requests sent to Render
    sent_idle, failed_idle = bridge_common.sync_normalized_punches(
        punches1, state, session, url, "Super30 RS9N Gate"
    )
    assert (sent_idle, failed_idle) == (0, 0)
    assert len(session.calls) == 0

    # New punch arrives -> exactly 1 POST sent
    raw_next = raw_initial + [(1, 2026, 12, 17, 20, 41, 50)]
    punches2 = realtime_bridge.normalize_sbxpc_records(raw_next, strip_leading_zeros=True)
    sent2, failed2 = bridge_common.sync_normalized_punches(
        punches2, state, session, url, "Super30 RS9N Gate"
    )
    assert (sent2, failed2) == (1, 0)
    assert len(session.calls) == 1
    assert session.calls[0][1]["AccessControllerEvent"]["employeeNoString"] == "1"
    assert session.calls[0][1]["dateTime"] == "2026-12-17T20:41:50+05:30"

    # Isolated subprocess JSON dump parser round-trip
    import json as py_json
    dumped = py_json.dumps({"rows": [[4, 2026, 12, 19, 11, 35, 10]]})
    parsed = realtime_bridge.parse_isolated_dump_output(dumped, strip_leading_zeros=True)
    assert parsed == [("4", datetime(2026, 12, 19, 11, 35, 10, tzinfo=bridge_common.IST))]

    fake_proc = SimpleNamespace(returncode=0, stdout=dumped, stderr="")
    with patch("sync_rs9n_realtime.subprocess.run", return_value=fake_proc):
        iso_punches = realtime_bridge.fetch_rs9n_punches_isolated(
            ip="192.168.1.103", port=5005, strip_leading_zeros=True
        )
    assert iso_punches == [("4", datetime(2026, 12, 19, 11, 35, 10, tzinfo=bridge_common.IST))]

    # CMOS clock-reset punch (2010-01-01) detected live must forward with PC time once
    fixed_now = datetime(2026, 12, 19, 11, 45, 0, tzinfo=bridge_common.IST)
    reset_sent = realtime_bridge.forward_clock_reset_punches(
        added_items=[("4", "2010-01-01T00:12:32+05:30")],
        state=state,
        session=session,
        webhook_url=url,
        device_name="Super30 RS9N Gate",
        now_fn=lambda: fixed_now,
    )
    assert reset_sent == 1
    assert session.calls[-1][1]["AccessControllerEvent"]["employeeNoString"] == "4"
    assert session.calls[-1][1]["dateTime"] == "2026-12-19T11:45:00+05:30"
    # Same raw key must not re-send
    reset_dup = realtime_bridge.forward_clock_reset_punches(
        added_items=[("4", "2010-01-01T00:12:32+05:30")],
        state=state,
        session=session,
        webhook_url=url,
        device_name="Super30 RS9N Gate",
        now_fn=lambda: fixed_now,
    )
    assert reset_dup == 0


def test_webhook_payload_against_fastapi_backend(tmp_dir: Path) -> None:
    import asyncio
    import json as py_json
    from starlette.requests import Request  # type: ignore

    db_path = tmp_dir / "backend_test.db"
    os.environ["DATABASE_URL"] = f"sqlite:///{db_path.as_posix()}"

    import database  # type: ignore
    import main  # type: ignore

    database.init_db()
    db = database.SessionLocal()
    try:
        inst = database.Institute(
            code="super30",
            name="Super 30",
            is_active=True,
        )
        db.add(inst)
        db.commit()
        db.refresh(inst)
        db.add(
            database.Student(
                institute_id=inst.id,
                student_id="101",
                name="Test Student",
                parent_phone="9876543210",
            )
        )
        db.commit()
    finally:
        db.close()

    from fastapi import BackgroundTasks  # type: ignore

    class DirectAsgiSession:
        def post(self, url: str, json: dict, timeout: int = 30):
            body_bytes = py_json.dumps(json).encode("utf-8")
            sent = False

            async def _receive():
                nonlocal sent
                if not sent:
                    sent = True
                    return {"type": "http.request", "body": body_bytes, "more_body": False}
                return {"type": "http.request", "body": b"", "more_body": False}

            scope = {
                "type": "http",
                "method": "POST",
                "path": "/api/institutes/super30/events",
                "headers": [(b"content-type", b"application/json")],
            }
            req = Request(scope, _receive)
            session_db = database.SessionLocal()
            try:
                res = asyncio.run(
                    main.receive_biometric_event(
                        request=req,
                        background_tasks=BackgroundTasks(),
                        institute_code="super30",
                        db=session_db,
                    )
                )
            finally:
                session_db.close()
            if isinstance(res, dict):
                return FakeResponse(200, res)
            return FakeResponse(getattr(res, "status_code", 200), {})

    try:
        ok, info = bridge_common.post_punch(
            DirectAsgiSession(),  # type: ignore[arg-type]
            "http://testserver/api/institutes/super30/events",
            "101",
            datetime(2026, 12, 15, 10, 30, 0),
            "Super30 RS9N Gate",
        )
        assert ok, info
        assert "ENTRY" in info

        db = database.SessionLocal()
        try:
            rec = db.query(database.AttendanceRecord).filter_by(student_id="101").first()
            assert rec is not None
            assert rec.device_name == "Super30 RS9N Gate"
            assert rec.punch_type == "ENTRY"
        finally:
            db.close()
    finally:
        database.engine.dispose()


def test_offline_queue_and_recovery_after_restart(tmp_dir: Path) -> None:
    import requests
    from datetime import timedelta

    state_file = tmp_dir / "offline_state.json"
    store = bridge_common.PunchStateStore(state_file)
    now_dt = datetime.now().replace(microsecond=0)
    today_dt = now_dt - timedelta(minutes=15)
    earlier_today_dt = now_dt - timedelta(hours=2)
    yesterday_dt = now_dt - timedelta(days=1)

    class OfflineSession:
        def __init__(self):
            self.calls = []

        def post(self, url, json, headers=None, timeout=None):
            self.calls.append((url, json))
            raise requests.ConnectionError("Reception PC offline")

    # 1) Fresh state with backfill_today=True should skip yesterday, queue today's punches
    #    and abort remaining batch immediately on first offline outage without dropping any punch.
    punches = [
        ("101", yesterday_dt),
        ("102", earlier_today_dt),
        ("103", today_dt),
    ]
    offline_session = OfflineSession()
    with patch("time.sleep"):
        sent, failed = bridge_common.sync_normalized_punches(
            punches,
            store,
            offline_session,  # type: ignore[arg-type]
            webhook_url="https://example.invalid/webhook/test",
            device_name="Reception PC",
            backfill_today=True,
        )
    assert sent == 0
    assert failed == 2, f"Expected 2 queued failures when offline, got {failed}"
    # _post_punch_detailed runs 2 retries on item 0 and breaks out of the loop without trying item 1 ("103")
    assert len(offline_session.calls) == 2
    assert offline_session.calls[0][1]["AccessControllerEvent"]["employeeNoString"] == "102"

    # 2) Simulate Reception PC reboot: load fresh store from disk and verify pending_queue survived
    reloaded = bridge_common.PunchStateStore(state_file)
    assert len(reloaded.pending_queue) == 2
    assert [p["student_id"] for p in reloaded.pending_queue] == ["102", "103"]

    # 3) Internet/PC returns: pending_queue drains cleanly in chronological order and empties
    online_session = FakeSession(fail_first=False)
    sent2, failed2 = bridge_common.sync_normalized_punches(
        [],
        reloaded,
        online_session,  # type: ignore[arg-type]
        webhook_url="https://example.invalid/webhook/test",
        device_name="Reception PC",
        backfill_today=True,
    )
    assert (sent2, failed2) == (2, 0)
    assert [
        call[1]["AccessControllerEvent"]["employeeNoString"]
        for call in online_session.calls
    ] == ["102", "103"]
    assert reloaded.pending_queue == []


def main() -> int:
    with tempfile.TemporaryDirectory() as td:
        tmp_dir = Path(td)
        test_normalize_and_timestamps()
        test_case1_zk_bridge_flow(tmp_dir)
        test_case2_attendancetracker_db_flow(tmp_dir)
        test_realtime_5005_sbxpc_bridge_flow(tmp_dir)
        test_offline_queue_and_recovery_after_restart(tmp_dir)
        test_webhook_payload_against_fastapi_backend(tmp_dir)
    print("ALL_BRIDGE_TESTS_PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
