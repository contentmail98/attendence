"""Case 2 Bridge: Watch AttendanceTracker 11.8's local database (.mdb/.accdb/SQL Server/SQLite)
for new punches and forward them to the Render webhook.

Use this when RS9N uses Realtime's port 5005 / P2P and AttendanceTracker handles downloading logs.

Usage examples (Windows PowerShell / CMD):
  python bridges/sync_attendancetracker_db.py --discover
  python bridges/sync_attendancetracker_db.py --once
  python bridges/sync_attendancetracker_db.py
  python bridges/sync_attendancetracker_db.py --db-path "C:\\AttendanceTracker\\att.mdb"
"""

from __future__ import annotations

import argparse
import os
import re
import sqlite3
import sys
import time
from dataclasses import dataclass
from datetime import date, datetime, time as dt_time
from pathlib import Path
from typing import Any, List, Optional, Sequence, Tuple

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

DB_EXTENSIONS = (".mdb", ".accdb", ".db", ".sqlite", ".sqlite3")

ID_COL_PRIORITY = [
    "cardno",
    "enrollno",
    "enrollnumber",
    "enrollid",
    "empcode",
    "employeecode",
    "userid",
    "user_id",
    "badgenumber",
    "pin",
    "studentid",
    "student_id",
]

DATETIME_COL_PRIORITY = [
    "punchdatetime",
    "checktime",
    "attdatetime",
    "logdatetime",
    "datetime",
    "trndatetime",
    "trndate",
]

DATE_COL_PRIORITY = [
    "punchdate",
    "attdate",
    "logdate",
    "checkdate",
    "tdate",
    "date",
]

TIME_COL_PRIORITY = [
    "punchtime",
    "atttime",
    "logtime",
    "checktime",
    "ttime",
    "time",
]

ORDER_COL_PRIORITY = ["srno", "sno", "logid", "autoid", "id"]

DATE_FORMATS = (
    "%Y-%m-%d",
    "%d-%m-%Y",
    "%m-%d-%Y",
    "%d/%m/%Y",
    "%m/%d/%Y",
    "%d-%b-%Y",
    "%d-%B-%Y",
    "%Y/%m/%d",
)

TIME_FORMATS = (
    "%H:%M:%S",
    "%H:%M",
    "%I:%M:%S %p",
    "%I:%M %p",
    "%H:%M:%S.%f",
)


@dataclass
class DetectedTable:
    table_name: str
    id_col: str
    datetime_col: Optional[str]
    date_col: Optional[str]
    time_col: Optional[str]
    order_col: Optional[str]
    score: int


def _validate_identifier(name: str) -> str:
    clean = name.strip()
    if not clean or not re.fullmatch(r"[A-Za-z0-9_ .-]+", clean):
        raise ValueError(f"Unsafe SQL identifier: {name!r}")
    return clean


def _quote_ident(name: str, backend: str) -> str:
    clean = _validate_identifier(name)
    if backend == "sqlite":
        return f'"{clean}"'
    return f"[{clean}]"


def _import_pyodbc():
    try:
        import pyodbc  # type: ignore

        return pyodbc
    except ImportError as exc:
        raise RuntimeError(
            "Missing dependency 'pyodbc'. Install it first with:\n"
            "  pip install -r bridges/requirements-bridge.txt"
        ) from exc


def find_candidate_db_files(extra_roots: Sequence[Path] | None = None) -> List[Path]:
    keywords = ("attendance", "realtime", "tracker", "bio", "att", "punch")
    roots: List[Path] = []
    for env_var in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA", "APPDATA"):
        val = os.environ.get(env_var)
        if val:
            p = Path(val)
            if p.exists():
                roots.append(p)
    for static in (Path("C:/"), Path("D:/"), Path.home() / "Desktop", Path.home() / "Documents"):
        if static.exists():
            roots.append(static)
    if extra_roots:
        roots.extend(extra_roots)

    seen: set[Path] = set()
    matches: List[Path] = []

    def _scan_dir(folder: Path, depth: int) -> None:
        if depth > 4:
            return
        try:
            entries = list(folder.iterdir())
        except OSError:
            return
        for entry in entries:
            try:
                if entry.is_file() and entry.suffix.lower() in DB_EXTENSIONS:
                    if entry.stat().st_size > 0 and entry not in seen:
                        seen.add(entry)
                        matches.append(entry)
                elif entry.is_dir():
                    low = entry.name.lower()
                    if depth == 0 or any(k in low for k in keywords):
                        _scan_dir(entry, depth + 1)
            except OSError:
                continue

    for root in roots:
        _scan_dir(root, 0)

    def _rank(p: Path) -> Tuple[int, float]:
        low = str(p).lower()
        kw_score = sum(1 for k in keywords if k in low)
        ext_bonus = 2 if p.suffix.lower() in (".mdb", ".accdb") else 1
        try:
            mtime = p.stat().st_mtime
        except OSError:
            mtime = 0.0
        return (-(kw_score * 10 + ext_bonus), -mtime)

    matches.sort(key=_rank)
    return matches


def open_db_connection(
    db_path: Optional[Path] = None,
    sql_conn: Optional[str] = None,
) -> Tuple[Any, str, str]:
    """Return (connection, backend_type, source_label)."""
    if sql_conn:
        pyodbc = _import_pyodbc()
        conn = pyodbc.connect(sql_conn, timeout=10)
        return conn, "odbc", "SQL Server (custom --sql-conn)"

    if db_path is None:
        raise ValueError("Either --db-path or --sql-conn must be provided (or auto-discovered).")

    suffix = db_path.suffix.lower()
    if suffix in (".db", ".sqlite", ".sqlite3"):
        conn = sqlite3.connect(str(db_path), timeout=10)
        return conn, "sqlite", str(db_path)

    pyodbc = _import_pyodbc()
    drivers = [
        "Microsoft Access Driver (*.mdb, *.accdb)",
        "Microsoft Access Driver (*.mdb)",
    ]
    available = set(pyodbc.drivers())
    last_exc: Optional[Exception] = None
    for drv in drivers:
        if drv in available or not available:
            conn_str = f"DRIVER={{{drv}}};DBQ={db_path};"
            try:
                conn = pyodbc.connect(conn_str, timeout=10)
                return conn, "odbc", str(db_path)
            except Exception as exc:
                last_exc = exc

    avail_list = ", ".join(sorted(available)) or "none detected"
    raise RuntimeError(
        f"Could not open MS Access database {db_path} via ODBC.\n"
        f"Installed ODBC drivers: {avail_list}.\n"
        f"On 64-bit Windows Python, install Microsoft Access Database Engine (64-bit) "
        f"or pass --sql-conn if AttendanceTracker is using SQL Server.\n"
        f"Original error: {last_exc}"
    )


def list_tables_and_columns(conn: Any, backend: str) -> dict[str, List[str]]:
    result: dict[str, List[str]] = {}
    cur = conn.cursor()
    if backend == "sqlite":
        cur.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )
        tables = [row[0] for row in cur.fetchall()]
        for tbl in tables:
            cur.execute(f"PRAGMA table_info({_quote_ident(tbl, 'sqlite')})")
            result[tbl] = [row[1] for row in cur.fetchall()]
        return result

    tables = [
        row.table_name
        for row in cur.tables(tableType="TABLE")
        if not str(row.table_name).startswith(("MSys", "~"))
    ]
    for tbl in tables:
        try:
            cols = [row.column_name for row in cur.columns(table=tbl)]
            if not cols:
                cur.execute(f"SELECT TOP 1 * FROM {_quote_ident(tbl, 'odbc')}")
                cols = [desc[0] for desc in (cur.description or [])]
            result[tbl] = cols
        except Exception:
            continue
    return result


def _pick_col(cols_by_low: dict[str, str], priority: Sequence[str]) -> Optional[str]:
    for cand in priority:
        if cand in cols_by_low:
            return cols_by_low[cand]
    for cand in priority:
        for low, orig in cols_by_low.items():
            if cand in low:
                return orig
    return None


def detect_punch_tables(schema: dict[str, List[str]]) -> List[DetectedTable]:
    candidates: List[DetectedTable] = []
    for tbl, cols in schema.items():
        cols_by_low = {c.lower().strip(): c for c in cols}
        id_col = _pick_col(cols_by_low, ID_COL_PRIORITY)
        dt_col = _pick_col(cols_by_low, DATETIME_COL_PRIORITY)
        date_col = _pick_col(cols_by_low, DATE_COL_PRIORITY)
        time_col = _pick_col(cols_by_low, TIME_COL_PRIORITY)
        order_col = _pick_col(cols_by_low, ORDER_COL_PRIORITY)

        if not id_col:
            continue
        if not dt_col and not (date_col and time_col):
            continue

        # Prefer separate PunchDate + PunchTime if both exist cleanly and no true datetime col
        score = 10
        tbl_low = tbl.lower()
        if any(k in tbl_low for k in ("raw", "punch", "tran", "att", "log", "machine")):
            score += 20
        if id_col.lower() in ("cardno", "enrollno", "enrollnumber", "userid"):
            score += 10
        if date_col and time_col:
            score += 15
        if dt_col:
            score += 12

        candidates.append(
            DetectedTable(
                table_name=tbl,
                id_col=id_col,
                datetime_col=dt_col,
                date_col=date_col,
                time_col=time_col,
                order_col=order_col,
                score=score,
            )
        )

    candidates.sort(key=lambda item: item.score, reverse=True)
    return candidates


def _parse_date_part(val: Any) -> Optional[date]:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    text = str(val).strip()
    if not text:
        return None
    # Strip trailing time if string contains "2026-12-15 00:00:00"
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00")).date()
    except ValueError:
        pass
    token = text.split()[0]
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(token, fmt).date()
        except ValueError:
            continue
    return None


def _parse_time_part(val: Any) -> Optional[dt_time]:
    if val is None:
        return None
    if isinstance(val, dt_time):
        return val
    if isinstance(val, datetime):
        return val.time()
    text = str(val).strip()
    if not text:
        return None
    # Handle OLE-style string "1899-12-30 09:15:22"
    if len(text) >= 16 and text[4] == "-" and " " in text:
        try:
            return datetime.fromisoformat(text).time()
        except ValueError:
            pass
    for fmt in TIME_FORMATS:
        try:
            return datetime.strptime(text, fmt).time()
        except ValueError:
            continue
    return None


def parse_db_punch_timestamp(date_or_dt: Any, time_val: Any = None) -> Optional[datetime]:
    """Parse combined datetime or separate date + time values (including Access 1899-12-30 OLE times)."""
    if time_val is not None and str(time_val).strip() != "":
        d_part = _parse_date_part(date_or_dt)
        t_part = _parse_time_part(time_val)
        if d_part and t_part:
            return to_ist(datetime.combine(d_part, t_part))

    if isinstance(date_or_dt, datetime):
        return to_ist(date_or_dt)

    text = str(date_or_dt or "").strip()
    if not text:
        return None
    try:
        return to_ist(datetime.fromisoformat(text.replace("Z", "+00:00")))
    except ValueError:
        pass
    for d_fmt in DATE_FORMATS:
        for t_fmt in TIME_FORMATS:
            try:
                return to_ist(datetime.strptime(text, f"{d_fmt} {t_fmt}"))
            except ValueError:
                continue
    return None


def fetch_db_punches(
    conn: Any,
    backend: str,
    table: DetectedTable,
    row_limit: int = 500,
    strip_leading_zeros: bool = False,
) -> List[Tuple[str, datetime]]:
    tbl_q = _quote_ident(table.table_name, backend)
    id_q = _quote_ident(table.id_col, backend)

    use_split_cols = bool(table.date_col and table.time_col)
    if use_split_cols:
        date_q = _quote_ident(table.date_col, backend)  # type: ignore[arg-type]
        time_q = _quote_ident(table.time_col, backend)  # type: ignore[arg-type]
        select_cols = f"{id_q}, {date_q}, {time_q}"
        default_order = f"{date_q} DESC, {time_q} DESC"
    else:
        dt_q = _quote_ident(table.datetime_col, backend)  # type: ignore[arg-type]
        select_cols = f"{id_q}, {dt_q}"
        default_order = f"{dt_q} DESC"

    order_clause = (
        f"{_quote_ident(table.order_col, backend)} DESC"
        if table.order_col
        else default_order
    )

    if backend == "sqlite":
        sql = f"SELECT {select_cols} FROM {tbl_q} ORDER BY {order_clause} LIMIT {int(row_limit)}"
    else:
        sql = f"SELECT TOP {int(row_limit)} {select_cols} FROM {tbl_q} ORDER BY {order_clause}"

    cur = conn.cursor()
    cur.execute(sql)
    rows = cur.fetchall()

    punches: List[Tuple[str, datetime]] = []
    for row in rows:
        sid = normalize_student_id(row[0], strip_leading_zeros=strip_leading_zeros)
        if not sid:
            continue
        if use_split_cols:
            punch_dt = parse_db_punch_timestamp(row[1], row[2])
        else:
            punch_dt = parse_db_punch_timestamp(row[1])
        if punch_dt is not None:
            punches.append((sid, punch_dt))
    return punches


def resolve_target_table(
    conn: Any,
    backend: str,
    table_override: Optional[str] = None,
    id_col: Optional[str] = None,
    datetime_col: Optional[str] = None,
    date_col: Optional[str] = None,
    time_col: Optional[str] = None,
) -> DetectedTable:
    schema = list_tables_and_columns(conn, backend)
    if table_override:
        cols = schema.get(table_override)
        if cols is None:
            matched = next((t for t in schema if t.lower() == table_override.lower()), None)
            if not matched:
                raise RuntimeError(
                    f"Table {table_override!r} not found. Available tables: {', '.join(schema.keys())}"
                )
            table_override = matched
            cols = schema[matched]
        sub = detect_punch_tables({table_override: cols})
        base = sub[0] if sub else DetectedTable(table_override, "", None, None, None, None, 0)
        resolved = DetectedTable(
            table_name=table_override,
            id_col=id_col or base.id_col,
            datetime_col=datetime_col if datetime_col is not None else (None if (date_col or time_col) else base.datetime_col),
            date_col=date_col or base.date_col,
            time_col=time_col or base.time_col,
            order_col=base.order_col,
            score=base.score,
        )
        if not resolved.id_col or (not resolved.datetime_col and not (resolved.date_col and resolved.time_col)):
            raise RuntimeError(
                f"Could not map ID/time columns on {table_override!r}. "
                f"Columns present: {cols}. Pass --id-col and --datetime-col (or --date-col/--time-col)."
            )
        return resolved

    detected = detect_punch_tables(schema)
    if not detected:
        raise RuntimeError(
            "Could not auto-detect AttendanceTracker's punch table. "
            "Run with --discover to inspect tables, then specify --table / --id-col / --date-col / --time-col."
        )
    best = detected[0]
    if id_col:
        best.id_col = id_col
    if datetime_col:
        best.datetime_col = datetime_col
    if date_col:
        best.date_col = date_col
    if time_col:
        best.time_col = time_col
    return best


def run_discovery(
    db_path: Optional[Path],
    sql_conn: Optional[str],
    strip_leading_zeros: bool,
) -> int:
    if not db_path and not sql_conn:
        print("Searching common AttendanceTracker folders for databases...")
        found = find_candidate_db_files()
        if not found:
            print("No .mdb / .accdb / .db files found automatically. Pass --db-path or --sql-conn.")
            return 1
        print(f"Found {len(found)} candidate database file(s):")
        for idx, p in enumerate(found[:10], start=1):
            print(f"  {idx}. {p}")
        db_path = found[0]
        print(f"\nInspecting top match: {db_path}")

    conn, backend, label = open_db_connection(db_path=db_path, sql_conn=sql_conn)
    try:
        schema = list_tables_and_columns(conn, backend)
        print(f"Connected to: {label}")
        print(f"Tables found ({len(schema)}): {', '.join(schema.keys())}")
        detected = detect_punch_tables(schema)
        if not detected:
            print("\nNo punch table auto-matched. Columns per table:")
            for tbl, cols in list(schema.items())[:15]:
                print(f"  - {tbl}: {cols}")
            return 1

        top = detected[0]
        print(
            f"\nBest punch table match: {top.table_name} "
            f"(id={top.id_col}, date={top.date_col}, time={top.time_col}, datetime={top.datetime_col}, order={top.order_col})"
        )
        sample = fetch_db_punches(
            conn,
            backend,
            top,
            row_limit=10,
            strip_leading_zeros=strip_leading_zeros,
        )
        print("Latest punches read:")
        for sid, dt in sample[:5]:
            print(f"  - Student #{sid} at {ensure_ist_iso(dt)}")
        return 0
    finally:
        conn.close()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Watch AttendanceTracker 11.8 local DB and forward punches -> Render Attendance API"
    )
    parser.add_argument("--db-path", help="Path to AttendanceTracker .mdb / .accdb / .sqlite file")
    parser.add_argument("--sql-conn", help="Custom ODBC SQL Server connection string if not using .mdb")
    parser.add_argument("--table", help="Override detected punch table name")
    parser.add_argument("--id-col", help="Override Student/Card ID column name")
    parser.add_argument("--datetime-col", help="Override combined timestamp column name")
    parser.add_argument("--date-col", help="Override punch date column name (e.g. PunchDate)")
    parser.add_argument("--time-col", help="Override punch time column name (e.g. PunchTime)")
    parser.add_argument("--institute", default=DEFAULT_INSTITUTE_CODE, help="Institute code (default: super30)")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="Backend base URL")
    parser.add_argument(
        "--device-name",
        default="Super30 AttendanceTracker RS9N",
        help="Device label saved with attendance",
    )
    parser.add_argument("--interval", type=float, default=5.0, help="DB polling interval in seconds (default: 5)")
    parser.add_argument("--row-limit", type=int, default=500, help="Latest rows checked per poll (default: 500)")
    parser.add_argument("--state-file", default="attendancetracker_state.json", help="Checkpoint JSON file path")
    parser.add_argument(
        "--backfill-today",
        action="store_true",
        help="On very first run, also forward today's earlier punches instead of skipping all history",
    )
    parser.add_argument(
        "--strip-leading-zeros",
        action="store_true",
        help="Strip leading zeros from numeric IDs (e.g. 00101 -> 101)",
    )
    parser.add_argument("--discover", action="store_true", help="Find DB, print tables & latest 5 punches, then exit")
    parser.add_argument("--once", action="store_true", help="Run a single sync cycle and exit")
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    db_path = Path(args.db_path) if args.db_path else None

    if args.discover:
        try:
            return run_discovery(db_path, args.sql_conn, args.strip_leading_zeros)
        except Exception as exc:
            print(f"[ERROR] {exc}")
            return 1

    if not db_path and not args.sql_conn:
        found = find_candidate_db_files()
        if not found:
            print(
                "[ERROR] Could not find AttendanceTracker database automatically.\n"
                "Pass --db-path \"C:\\path\\to\\your.mdb\" or --sql-conn \"...\"."
            )
            return 1
        db_path = found[0]
        print(f"[AUTO] Using database: {db_path}")

    webhook_url = build_webhook_url(args.base_url, args.institute)
    state = PunchStateStore(resolve_state_path(args.state_file, SCRIPT_DIR))

    # Inspect schema once upfront so errors are reported immediately
    try:
        conn, backend, label = open_db_connection(db_path=db_path, sql_conn=args.sql_conn)
        try:
            table = resolve_target_table(
                conn,
                backend,
                table_override=args.table,
                id_col=args.id_col,
                datetime_col=args.datetime_col,
                date_col=args.date_col,
                time_col=args.time_col,
            )
        finally:
            conn.close()
    except Exception as exc:
        print(f"[ERROR] {exc}")
        return 1

    print("=" * 64)
    print(f"AttendanceTracker DB Bridge -> Institute: {args.institute}")
    print(f"Source  : {label}")
    print(
        f"Table   : {table.table_name} (id={table.id_col}, "
        f"date={table.date_col}, time={table.time_col}, datetime={table.datetime_col})"
    )
    print(f"Webhook : {webhook_url}")
    print(f"State   : {state.path}")
    print("=" * 64)

    session = requests.Session()
    try:
        while True:
            try:
                conn, backend, _ = open_db_connection(db_path=db_path, sql_conn=args.sql_conn)
                try:
                    punches = fetch_db_punches(
                        conn,
                        backend,
                        table,
                        row_limit=args.row_limit,
                        strip_leading_zeros=args.strip_leading_zeros,
                    )
                finally:
                    conn.close()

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
                print(f"[WARN] DB poll error: {exc}")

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
