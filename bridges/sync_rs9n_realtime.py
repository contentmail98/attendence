"""Direct LAN bridge for Realtime RS9N (TCP Port 5005 via SBXPCDLL) -> Render webhook.

Uses the native SBXPCDLL64.dll / SBXPCDLL.dll already installed with
AttendanceTracker 11.8 on the Windows Reception PC, so no separate Access ODBC
driver is needed and AttendanceTracker does not need to stay open.

Note on server usage:
  Polling 192.168.1.103:5005 stays 100% on your local LAN/Wi-Fi.
  Zero HTTP requests are sent to Render or Supabase unless a brand-new student
  punch is detected.

Usage examples (Windows PowerShell / CMD):
  python bridges/sync_rs9n_realtime.py --test
  python bridges/sync_rs9n_realtime.py --once
  python bridges/sync_rs9n_realtime.py --institute super30 --strip-leading-zeros
"""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import struct
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, List, Optional, Tuple

import requests

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from bridge_common import (  # noqa: E402
    DEFAULT_BASE_URL,
    DEFAULT_INSTITUTE_CODE,
    IST,
    PunchStateStore,
    build_webhook_url,
    ensure_ist_iso,
    normalize_student_id,
    post_punch,
    resolve_state_path,
    sync_normalized_punches,
    to_ist,
)

DEFAULT_SDK_DIRS = (
    r"C:\Program Files (x86)\Attendance Management System\AttendanceTracker11.8",
    r"C:\Program Files\Attendance Management System\AttendanceTracker11.8",
)


def find_sbxpc_dll(sdk_dir: Optional[str] = None) -> Path:
    """Locate SBXPCDLL64.dll (64-bit Python) or SBXPCDLL.dll (32-bit Python)."""
    is_64bit = struct.calcsize("P") == 8
    preferred = ("SBXPCDLL64.dll", "SBXPCDLL.dll") if is_64bit else ("SBXPCDLL.dll", "SBXPCDLL64.dll")

    candidates: List[Path] = []
    if sdk_dir:
        candidates.append(Path(sdk_dir))
    candidates.append(SCRIPT_DIR)
    for d in DEFAULT_SDK_DIRS:
        candidates.append(Path(d))

    for directory in candidates:
        if not directory.exists():
            continue
        for dll_name in preferred:
            dll_path = directory / dll_name
            if dll_path.is_file():
                # Ensure architecture matches preferred primary if both exist
                if is_64bit and dll_name == "SBXPCDLL.dll" and (directory / "SBXPCDLL64.dll").is_file():
                    continue
                return dll_path

    arch_label = "64-bit" if is_64bit else "32-bit"
    raise RuntimeError(
        f"Could not find {preferred[0]} for {arch_label} Python.\n"
        f"Pass --sdk-dir \"C:\\Program Files (x86)\\Attendance Management System\\AttendanceTracker11.8\"."
    )


def _resolve_symbol(dll: Any, *names: str) -> Any:
    for name in names:
        fn = getattr(dll, name, None)
        if fn is not None:
            return fn
    raise AttributeError(f"DLL is missing expected function(s): {', '.join(names)}")


class SbxpcClient:
    """Thin ctypes wrapper around AttendanceTracker's SBXPCDLL64.dll / SBXPCDLL.dll."""

    def __init__(self, sdk_dir: Optional[str] = None) -> None:
        if os.name != "nt":
            raise RuntimeError("SBXPCDLL bridge requires Windows.")

        dll_path = find_sbxpc_dll(sdk_dir=sdk_dir)
        self.dll_path = dll_path
        self._dll_dir_handle = None
        if hasattr(os, "add_dll_directory"):
            self._dll_dir_handle = os.add_dll_directory(str(dll_path.parent))

        self.dll = ctypes.WinDLL(str(dll_path))
        self.oleaut32 = ctypes.WinDLL("oleaut32")
        self.oleaut32.SysAllocString.argtypes = [ctypes.c_wchar_p]
        self.oleaut32.SysAllocString.restype = ctypes.c_void_p
        self.oleaut32.SysFreeString.argtypes = [ctypes.c_void_p]
        self.oleaut32.SysFreeString.restype = None

        self._connect_tcpip = _resolve_symbol(self.dll, "_ConnectTcpip", "ConnectTcpip")
        self._connect_tcpip.argtypes = [
            ctypes.c_long,
            ctypes.POINTER(ctypes.c_void_p),
            ctypes.c_long,
            ctypes.c_long,
        ]
        self._connect_tcpip.restype = ctypes.c_int

        self._disconnect = _resolve_symbol(self.dll, "_Disconnect", "Disconnect")
        self._disconnect.argtypes = [ctypes.c_long]
        self._disconnect.restype = None

        self._read_all_glog = _resolve_symbol(
            self.dll, "_ReadAllGLogData", "ReadAllGLogData", "_ReadGeneralLogData", "ReadGeneralLogData"
        )
        self._read_all_glog.argtypes = [ctypes.c_long]
        self._read_all_glog.restype = ctypes.c_int

        self._get_all_glog = _resolve_symbol(
            self.dll, "_GetAllGLogData", "GetAllGLogData", "_GetGeneralLogData", "GetGeneralLogData"
        )
        self._get_all_glog.argtypes = [
            ctypes.c_long,
            ctypes.POINTER(ctypes.c_long),
            ctypes.POINTER(ctypes.c_long),
            ctypes.POINTER(ctypes.c_long),
            ctypes.POINTER(ctypes.c_long),
            ctypes.POINTER(ctypes.c_long),
            ctypes.POINTER(ctypes.c_long),
            ctypes.POINTER(ctypes.c_long),
            ctypes.POINTER(ctypes.c_long),
            ctypes.POINTER(ctypes.c_long),
            ctypes.POINTER(ctypes.c_long),
        ]
        self._get_all_glog.restype = ctypes.c_int

    def fetch_raw_records(
        self,
        ip: str,
        port: int = 5005,
        machine_no: int = 1,
        password: int = 0,
        retries: int = 2,
    ) -> List[Tuple[int, int, int, int, int, int, int]]:
        last_err: Optional[Exception] = None
        for attempt in range(max(1, retries)):
            bstr = ctypes.c_void_p(self.oleaut32.SysAllocString(ip))
            connected = False
            rows: List[Tuple[int, int, int, int, int, int, int]] = []
            try:
                ok = self._connect_tcpip(machine_no, ctypes.byref(bstr), port, password)
                if not ok:
                    raise ConnectionError(
                        f"SBXPCDLL failed to connect to {ip}:{port} (machine_no={machine_no}, password={password})."
                    )
                connected = True

                if not self._read_all_glog(machine_no):
                    return []

                tm = ctypes.c_long()
                enroll = ctypes.c_long()
                em = ctypes.c_long()
                verify = ctypes.c_long()
                yr = ctypes.c_long()
                mo = ctypes.c_long()
                dy = ctypes.c_long()
                hr = ctypes.c_long()
                mn = ctypes.c_long()
                sc = ctypes.c_long()

                while self._get_all_glog(
                    machine_no,
                    ctypes.byref(tm),
                    ctypes.byref(enroll),
                    ctypes.byref(em),
                    ctypes.byref(verify),
                    ctypes.byref(yr),
                    ctypes.byref(mo),
                    ctypes.byref(dy),
                    ctypes.byref(hr),
                    ctypes.byref(mn),
                    ctypes.byref(sc),
                ):
                    rows.append((enroll.value, yr.value, mo.value, dy.value, hr.value, mn.value, sc.value))
                return rows
            except ConnectionError as exc:
                last_err = exc
                if attempt + 1 < max(1, retries):
                    time.sleep(1.5)
            finally:
                if connected:
                    try:
                        self._disconnect(machine_no)
                    except Exception:
                        pass
                if bstr.value:
                    self.oleaut32.SysFreeString(bstr)
        raise last_err or ConnectionError(f"SBXPCDLL failed to connect to {ip}:{port}.")


def normalize_sbxpc_records(
    raw_rows: List[Tuple[int, int, int, int, int, int, int]],
    strip_leading_zeros: bool = False,
) -> List[Tuple[str, datetime]]:
    """Convert raw (enroll, year, month, day, hour, minute, second) tuples to IST punch pairs."""
    punches: List[Tuple[str, datetime]] = []
    for enroll, yr, mo, dy, hr, mn, sc in raw_rows:
        sid = normalize_student_id(enroll, strip_leading_zeros=strip_leading_zeros)
        if not sid:
            continue
        try:
            dt = datetime(int(yr), int(mo), int(dy), int(hr), int(mn), int(sc))
        except (TypeError, ValueError):
            continue
        punches.append((sid, to_ist(dt)))
    return punches


def disable_windows_quick_edit() -> None:
    """Prevent Windows CMD/PowerShell mouse-click selection from pausing polling."""
    if os.name != "nt":
        return
    try:
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        handle = kernel32.GetStdHandle(-10)  # STD_INPUT_HANDLE
        if not handle or handle == -1:
            return
        mode = ctypes.c_uint32()
        if not kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
            return
        # Clear ENABLE_QUICK_EDIT_MODE (0x0040), set ENABLE_EXTENDED_FLAGS (0x0080)
        new_mode = (mode.value & ~0x0040) | 0x0080
        kernel32.SetConsoleMode(handle, new_mode)
    except Exception:
        pass


def fetch_rs9n_punches(
    client: SbxpcClient,
    ip: str,
    port: int,
    machine_no: int = 1,
    password: int = 0,
    strip_leading_zeros: bool = False,
) -> List[Tuple[str, datetime]]:
    raw = client.fetch_raw_records(ip=ip, port=port, machine_no=machine_no, password=password)
    return normalize_sbxpc_records(raw, strip_leading_zeros=strip_leading_zeros)


def forward_clock_reset_punches(
    added_items: List[Tuple[str, str]],
    state: PunchStateStore,
    session: requests.Session,
    webhook_url: str,
    device_name: str,
    now_fn: Optional[Callable[[], datetime]] = None,
) -> int:
    """Forward brand-new live punches stamped <2024 (e.g. 2010-01-01 CMOS reset) using PC IST time."""
    to_queue = []
    for sid, iso in added_items:
        try:
            dt_obj = datetime.fromisoformat(iso)
        except ValueError:
            continue
        if dt_obj.year >= 2024:
            continue
        raw_key = f"raw|{sid}|{iso}"
        if state.has_sent(raw_key):
            continue
        now_ist = to_ist(now_fn() if now_fn else datetime.now(IST)).replace(microsecond=0)
        print(
            f"[WARN] RS9N clock reset detected for ID #{sid} (device time {iso}) "
            f"— queueing with PC time {ensure_ist_iso(now_ist)}.",
            flush=True,
        )
        to_queue.append((raw_key, sid, now_ist))

    if to_queue:
        state.enqueue_many(to_queue)

    sent = 0
    for raw_key, sid, now_ist in to_queue:
        if state.has_sent(raw_key):
            continue
        ok, detail = post_punch(session, webhook_url, sid, now_ist, device_name)
        if ok:
            state.mark_sent(raw_key, now_ist)
            print(f"[SENT] ID #{sid} @ {ensure_ist_iso(now_ist)} -> {detail}", flush=True)
            sent += 1
        else:
            print(f"[OFFLINE] Queued clock-reset ID #{sid} for retry: {detail}", flush=True)
            break
    return sent


def parse_isolated_dump_output(stdout_text: str, strip_leading_zeros: bool = False) -> List[Tuple[str, datetime]]:
    data = json.loads(stdout_text.strip())
    raw_rows = [tuple(int(v) for v in row) for row in data.get("rows", [])]
    return normalize_sbxpc_records(raw_rows, strip_leading_zeros=strip_leading_zeros)  # type: ignore[arg-type]


def fetch_rs9n_punches_isolated(
    ip: str,
    port: int,
    machine_no: int = 1,
    password: int = 0,
    sdk_dir: Optional[str] = None,
    strip_leading_zeros: bool = False,
    timeout: int = 25,
) -> List[Tuple[str, datetime]]:
    """Run one SBXPCDLL read inside a fresh child Python process to avoid C++ DLL caching/hangs."""
    cmd = [
        sys.executable,
        str(Path(__file__).resolve()),
        "--ip",
        ip,
        "--port",
        str(port),
        "--machine-no",
        str(machine_no),
        "--password",
        str(password),
        "--dump-json",
    ]
    if sdk_dir:
        cmd.extend(["--sdk-dir", sdk_dir])

    proc = subprocess.run(
        cmd,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        timeout=timeout,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or f"exit code {proc.returncode}").strip()
        raise RuntimeError(err)
    return parse_isolated_dump_output(proc.stdout, strip_leading_zeros=strip_leading_zeros)


def inspect_device(
    client: SbxpcClient,
    ip: str,
    port: int,
    machine_no: int,
    password: int,
    strip_leading_zeros: bool,
) -> None:
    print(f"Using SDK DLL: {client.dll_path}", flush=True)
    print(f"Connecting to Realtime RS9N at {ip}:{port} (machine_no={machine_no})...", flush=True)
    raw_punches = fetch_rs9n_punches(
        client=client,
        ip=ip,
        port=port,
        machine_no=machine_no,
        password=password,
        strip_leading_zeros=strip_leading_zeros,
    )
    print(f"Connected OK! Found {len(raw_punches)} attendance log(s) on device.", flush=True)
    print("Last 5 in device memory order:", flush=True)
    for sid, dt in raw_punches[-5:]:
        print(f"  - Student #{sid} @ {ensure_ist_iso(dt)}", flush=True)
    newest = sorted(raw_punches, key=lambda item: (item[1], item[0]))[-5:]
    print("Newest 5 by timestamp:", flush=True)
    for sid, dt in newest:
        print(f"  - Student #{sid} @ {ensure_ist_iso(dt)}", flush=True)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Direct LAN bridge for Realtime RS9N (Port 5005 via SBXPCDLL) -> Render Attendance API"
    )
    parser.add_argument("--ip", default="192.168.1.103", help="RS9N local IP address (default: 192.168.1.103)")
    parser.add_argument("--port", type=int, default=5005, help="RS9N TCP port (default: 5005)")
    parser.add_argument("--machine-no", type=int, default=1, help="Machine No from RS9N/AttendanceTracker (default: 1)")
    parser.add_argument("--password", type=int, default=0, help="Device Comm Key if set (default: 0)")
    parser.add_argument("--sdk-dir", help="Folder containing SBXPCDLL64.dll / SBXPCDLL.dll")
    parser.add_argument("--institute", default=DEFAULT_INSTITUTE_CODE, help="Institute code (default: super30)")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="Backend base URL")
    parser.add_argument("--device-name", default="Super30 RS9N Gate", help="Device label saved with attendance")
    parser.add_argument(
        "--interval",
        type=float,
        default=15.0,
        help="Local LAN polling interval in seconds (default: 15; only posts to Render on new punch)",
    )
    parser.add_argument("--state-file", default="rs9n_5005_state.json", help="Checkpoint JSON file path")
    parser.add_argument(
        "--backfill-today",
        action="store_true",
        help="On very first run, also forward today's earlier punches instead of skipping all history",
    )
    parser.add_argument(
        "--strip-leading-zeros",
        action="store_true",
        help="Strip leading zeros from numeric device IDs (e.g. 00000001 -> 1)",
    )
    parser.add_argument("--test", action="store_true", help="Test RS9N port 5005 connection and print latest 5 punches")
    parser.add_argument("--once", action="store_true", help="Run a single sync cycle and exit")
    parser.add_argument("--verbose", action="store_true", help="Print status on every poll cycle")
    parser.add_argument(
        "--in-process",
        action="store_true",
        help="Reuse one process for SBXPCDLL polling instead of fresh isolated child polls",
    )
    parser.add_argument("--dump-json", action="store_true", help=argparse.SUPPRESS)
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if not args.dump_json:
        disable_windows_quick_edit()

    try:
        client = SbxpcClient(sdk_dir=args.sdk_dir)
    except Exception as exc:
        if args.dump_json:
            print(str(exc), file=sys.stderr)
        else:
            print(f"[ERROR] {exc}", flush=True)
        return 1

    if args.dump_json:
        try:
            raw = client.fetch_raw_records(
                ip=args.ip,
                port=args.port,
                machine_no=args.machine_no,
                password=args.password,
            )
            print(json.dumps({"rows": raw}), flush=True)
            return 0
        except Exception as exc:
            print(str(exc), file=sys.stderr)
            return 1

    if args.test:
        try:
            inspect_device(
                client=client,
                ip=args.ip,
                port=args.port,
                machine_no=args.machine_no,
                password=args.password,
                strip_leading_zeros=args.strip_leading_zeros,
            )
            return 0
        except Exception as exc:
            print(f"[ERROR] {exc}", flush=True)
            return 1

    webhook_url = build_webhook_url(args.base_url, args.institute)
    state = PunchStateStore(resolve_state_path(args.state_file, SCRIPT_DIR))
    isolated_mode = not args.in_process

    print("=" * 68, flush=True)
    print(f"RS9N Direct LAN Bridge (Port {args.port}) -> Institute: {args.institute}", flush=True)
    print(f"SDK DLL  : {client.dll_path} ({'isolated poll' if isolated_mode else 'in-process'})", flush=True)
    print(f"Device   : {args.ip}:{args.port} (Machine #{args.machine_no})", flush=True)
    print(f"Webhook  : {webhook_url} (called ONLY on new punches)", flush=True)
    print(f"Interval : every {max(2.0, args.interval):.0f}s over local LAN", flush=True)
    print(f"State    : {state.path}", flush=True)
    print("=" * 68, flush=True)

    from collections import Counter

    session = requests.Session()
    last_count: Optional[int] = None
    prev_counter: Optional[Counter] = None
    first_poll = True
    try:
        while True:
            try:
                if isolated_mode:
                    punches = fetch_rs9n_punches_isolated(
                        ip=args.ip,
                        port=args.port,
                        machine_no=args.machine_no,
                        password=args.password,
                        sdk_dir=args.sdk_dir,
                        strip_leading_zeros=args.strip_leading_zeros,
                    )
                else:
                    punches = fetch_rs9n_punches(
                        client=client,
                        ip=args.ip,
                        port=args.port,
                        machine_no=args.machine_no,
                        password=args.password,
                        strip_leading_zeros=args.strip_leading_zeros,
                    )
                ordered = sorted(punches, key=lambda item: (item[1], item[0]))
                cur_counter = Counter((sid, ensure_ist_iso(dt)) for sid, dt in punches)
                latest_desc = (
                    f"Student #{ordered[-1][0]} @ {ensure_ist_iso(ordered[-1][1])}"
                    if ordered
                    else "none"
                )
                added_items = list((cur_counter - prev_counter).elements()) if prev_counter is not None else []
                if first_poll:
                    print(
                        f"[READY] Connected OK — {len(ordered)} log(s) on RS9N "
                        f"(latest: {latest_desc}; cutoff: {state.baseline_cutoff_iso or 'new'}).",
                        flush=True,
                    )
                    first_poll = False
                elif last_count is not None and len(ordered) != last_count:
                    added_desc = ", ".join(f"Student #{s} @ {iso}" for s, iso in added_items[:5]) or latest_desc
                    print(
                        f"[POLL] Device log count changed: {last_count} -> {len(ordered)} "
                        f"(added: {added_desc}).",
                        flush=True,
                    )
                elif args.verbose:
                    now_str = datetime.now().strftime("%H:%M:%S")
                    print(
                        f"[POLL {now_str}] {len(ordered)} log(s) on RS9N (latest: {latest_desc})",
                        flush=True,
                    )
                last_count = len(ordered)
                prev_counter = cur_counter

                sent, _ = sync_normalized_punches(
                    punches=ordered,
                    state=state,
                    session=session,
                    webhook_url=webhook_url,
                    device_name=args.device_name,
                    backfill_today=args.backfill_today,
                )
                if added_items:
                    sent += forward_clock_reset_punches(
                        added_items=added_items,
                        state=state,
                        session=session,
                        webhook_url=webhook_url,
                        device_name=args.device_name,
                    )
                if sent == 0 and added_items:
                    for sid, iso in added_items:
                        key = f"{sid}|{iso}"
                        try:
                            dt_obj = datetime.fromisoformat(iso)
                        except ValueError:
                            continue
                        if dt_obj.year < 2024:
                            continue
                        if state.has_sent(key):
                            print(
                                f"[SKIP] Student #{sid} @ {iso} already marked sent in state.",
                                flush=True,
                            )
                        elif state.is_before_baseline(dt_obj):
                            print(
                                f"[SKIP] Student #{sid} @ {iso} is BEFORE baseline cutoff "
                                f"({state.baseline_cutoff_iso}). Check RS9N date/time!",
                                flush=True,
                            )
            except KeyboardInterrupt:
                raise
            except Exception as exc:
                print(f"[WARN] Poll error ({args.ip}:{args.port}): {exc}", flush=True)

            if args.once:
                break
            time.sleep(max(2.0, args.interval))
    except KeyboardInterrupt:
        print("\nStopped by user.")
    finally:
        session.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
