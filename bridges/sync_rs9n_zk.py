"""Case 1 Bridge: Direct LAN polling for Realtime RS9N on TCP/UDP port 4370 -> Render webhook.

Usage examples (Windows PowerShell / CMD):
  python bridges/sync_rs9n_zk.py --test
  python bridges/sync_rs9n_zk.py --once
  python bridges/sync_rs9n_zk.py
"""

from __future__ import annotations

import argparse
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any, List, Tuple

import requests

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from bridge_common import (  # noqa: E402
    DEFAULT_BASE_URL,
    DEFAULT_INSTITUTE_CODE,
    PunchStateStore,
    build_webhook_url,
    ensure_ist_iso,
    normalize_student_id,
    resolve_state_path,
    sync_normalized_punches,
    to_ist,
)


def _import_zk():
    try:
        from zk import ZK  # type: ignore

        return ZK
    except ImportError as exc:
        raise RuntimeError(
            "Missing dependency 'pyzk'. Install it first with:\n"
            "  pip install -r bridges/requirements-bridge.txt"
        ) from exc


def extract_zk_punches(
    raw_records: Any,
    strip_leading_zeros: bool = False,
) -> List[Tuple[str, datetime]]:
    punches: List[Tuple[str, datetime]] = []
    for rec in raw_records or []:
        sid = normalize_student_id(
            getattr(rec, "user_id", None),
            strip_leading_zeros=strip_leading_zeros,
        )
        ts = getattr(rec, "timestamp", None)
        if sid and isinstance(ts, datetime):
            punches.append((sid, to_ist(ts)))
    return punches


def fetch_zk_punches(
    ip: str,
    port: int,
    timeout: int = 10,
    password: int = 0,
    force_udp: bool = False,
    ommit_ping: bool = True,
    strip_leading_zeros: bool = False,
) -> List[Tuple[str, datetime]]:
    ZK = _import_zk()
    zk = ZK(
        ip,
        port=port,
        timeout=timeout,
        password=password,
        force_udp=force_udp,
        ommit_ping=ommit_ping,
    )
    conn = None
    try:
        conn = zk.connect()
        logs = conn.get_attendance()
        return extract_zk_punches(logs, strip_leading_zeros=strip_leading_zeros)
    finally:
        if conn is not None:
            try:
                conn.disconnect()
            except Exception:
                pass


def inspect_zk_device(
    ip: str,
    port: int,
    timeout: int = 10,
    password: int = 0,
    force_udp: bool = False,
    ommit_ping: bool = True,
    strip_leading_zeros: bool = False,
) -> None:
    ZK = _import_zk()
    zk = ZK(
        ip,
        port=port,
        timeout=timeout,
        password=password,
        force_udp=force_udp,
        ommit_ping=ommit_ping,
    )
    conn = None
    try:
        print(f"Connecting to RS9N at {ip}:{port} (udp={force_udp})...")
        conn = zk.connect()
        try:
            firmware = conn.get_firmware_version()
        except Exception:
            firmware = "N/A"
        try:
            serial = conn.get_serialnumber()
        except Exception:
            serial = "N/A"
        try:
            users = conn.get_users()
            user_count = len(users)
        except Exception:
            user_count = "N/A"

        logs = conn.get_attendance() or []
        punches = extract_zk_punches(logs, strip_leading_zeros=strip_leading_zeros)
        punches.sort(key=lambda item: item[1])

        print("Connected successfully!")
        print(f"  Firmware   : {firmware}")
        print(f"  Serial No  : {serial}")
        print(f"  Users      : {user_count}")
        print(f"  Total Logs : {len(punches)}")
        if punches:
            print("  Latest 5 Punches:")
            for sid, dt in punches[-5:]:
                print(f"    - Student #{sid} at {ensure_ist_iso(dt)}")
        else:
            print("  No punches stored on device yet.")
    finally:
        if conn is not None:
            try:
                conn.disconnect()
            except Exception:
                pass


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Direct LAN bridge for Realtime RS9N (Port 4370) -> Render Attendance API"
    )
    parser.add_argument("--ip", default="192.168.1.103", help="RS9N local IP address (default: 192.168.1.103)")
    parser.add_argument("--port", type=int, default=4370, help="RS9N ZK port (default: 4370)")
    parser.add_argument("--password", type=int, default=0, help="Device Comm Key if set (default: 0)")
    parser.add_argument("--udp", action="store_true", help="Use UDP instead of TCP")
    parser.add_argument("--use-ping", action="store_true", help="Ping device before connecting")
    parser.add_argument("--timeout", type=int, default=10, help="Device socket timeout in seconds (default: 10)")
    parser.add_argument("--institute", default=DEFAULT_INSTITUTE_CODE, help="Institute code (default: super30)")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="Backend base URL")
    parser.add_argument("--device-name", default="Super30 RS9N Gate", help="Device label saved with attendance")
    parser.add_argument("--interval", type=float, default=5.0, help="Polling interval in seconds (default: 5)")
    parser.add_argument("--state-file", default="rs9n_zk_state.json", help="Checkpoint JSON file path")
    parser.add_argument(
        "--backfill-today",
        action="store_true",
        help="On very first run, also forward today's earlier punches instead of skipping all history",
    )
    parser.add_argument(
        "--strip-leading-zeros",
        action="store_true",
        help="Strip leading zeros from numeric device IDs (e.g. 00101 -> 101)",
    )
    parser.add_argument("--test", action="store_true", help="Test device connection and print latest 5 punches only")
    parser.add_argument("--once", action="store_true", help="Run a single sync cycle and exit")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if args.test:
        try:
            inspect_zk_device(
                ip=args.ip,
                port=args.port,
                timeout=args.timeout,
                password=args.password,
                force_udp=args.udp,
                ommit_ping=not args.use_ping,
                strip_leading_zeros=args.strip_leading_zeros,
            )
            return 0
        except Exception as exc:
            print(f"[ERROR] {exc}")
            return 1

    webhook_url = build_webhook_url(args.base_url, args.institute)
    state = PunchStateStore(resolve_state_path(args.state_file, SCRIPT_DIR))

    print("=" * 64)
    print(f"RS9N Direct LAN Bridge (Port {args.port}) -> Institute: {args.institute}")
    print(f"Device  : {args.ip}:{args.port} ({'UDP' if args.udp else 'TCP'})")
    print(f"Webhook : {webhook_url}")
    print(f"State   : {state.path}")
    print("=" * 64)

    session = requests.Session()
    try:
        while True:
            try:
                punches = fetch_zk_punches(
                    ip=args.ip,
                    port=args.port,
                    timeout=args.timeout,
                    password=args.password,
                    force_udp=args.udp,
                    ommit_ping=not args.use_ping,
                    strip_leading_zeros=args.strip_leading_zeros,
                )
                sync_normalized_punches(
                    punches=punches,
                    state=state,
                    session=session,
                    webhook_url=webhook_url,
                    device_name=args.device_name,
                    backfill_today=args.backfill_today,
                )
            except KeyboardInterrupt:
                raise
            except Exception as exc:
                print(f"[WARN] Poll error ({args.ip}:{args.port}): {exc}")

            if args.once:
                break
            time.sleep(max(1.0, args.interval))
    except KeyboardInterrupt:
        print("\nStopped by user.")
    finally:
        session.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
