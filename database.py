import os
import threading
import time
from datetime import datetime
from zoneinfo import ZoneInfo
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, create_engine, UniqueConstraint, text, inspect
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import declarative_base, sessionmaker, relationship
from sqlalchemy.pool import NullPool
from dotenv import load_dotenv

load_dotenv()

IST = ZoneInfo("Asia/Kolkata")

def get_ist_now():
    """Returns the current date and time in Indian Standard Time (IST)."""
    return datetime.now(IST).replace(tzinfo=None)

# Environment variable DATABASE_URL takes priority (PostgreSQL on cloud, SQLite locally)
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./attendance.db")

# Fix for older postgres:// URLs (Render / Heroku) -> postgresql://
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)

is_sqlite = "sqlite" in DATABASE_URL
connect_args = {"check_same_thread": False} if is_sqlite else {}
engine_kwargs = {"connect_args": connect_args}
engine_target = DATABASE_URL

if not is_sqlite:
    parsed_url = make_url(DATABASE_URL)
    # Supabase Session Pooler (port 5432) caps total clients at 15 (EMAXCONNSESSION).
    # Transaction Pooler (port 6543) on the exact same Supabase pooler host supports 200+ clients.
    if (
        parsed_url.host
        and "pooler.supabase.com" in parsed_url.host
        and parsed_url.port == 5432
        and os.getenv("SUPABASE_USE_TX_POOLER", "true").lower() == "true"
    ):
        parsed_url = parsed_url.set(port=6543)
        engine_target = parsed_url

    # Supabase Supavisor already pools connections; NullPool closes idle clients immediately
    use_null_pool = os.getenv("DB_USE_NULL_POOL", "true").lower() == "true"
    if use_null_pool:
        engine_kwargs["poolclass"] = NullPool
    else:
        engine_kwargs.update({
            "pool_size": int(os.getenv("DB_POOL_SIZE", "2")),
            "max_overflow": int(os.getenv("DB_MAX_OVERFLOW", "1")),
            "pool_pre_ping": True,
            "pool_recycle": 300,
            "pool_timeout": 15,
        })

    if parsed_url.port == 6543 and parsed_url.drivername == "postgresql+psycopg":
        connect_args["prepare_threshold"] = None

engine = create_engine(engine_target, **engine_kwargs)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class Institute(Base):
    __tablename__ = "institutes"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String, unique=True, index=True, nullable=False)  # e.g. "apex", "allen"
    name = Column(String, nullable=False)
    contact_person = Column(String, nullable=True)
    contact_phone = Column(String, nullable=True)
    contact_email = Column(String, nullable=True)
    address = Column(String, nullable=True)
    is_active = Column(Boolean, default=True)
    integration_date = Column(DateTime, nullable=True)  # Only show attendance records from this date onwards
    created_at = Column(DateTime, default=get_ist_now)

    students = relationship("Student", back_populates="institute", cascade="all, delete-orphan")
    attendance_records = relationship("AttendanceRecord", back_populates="institute", cascade="all, delete-orphan")
    teachers = relationship("Teacher", back_populates="institute", cascade="all, delete-orphan")
    announcements = relationship("Announcement", back_populates="institute", cascade="all, delete-orphan")
    timetable_slots = relationship("TimetableSlot", back_populates="institute", cascade="all, delete-orphan")
    tests = relationship("Test", back_populates="institute", cascade="all, delete-orphan")


class Teacher(Base):
    __tablename__ = "teachers"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    name = Column(String, nullable=False)
    phone = Column(String, index=True, nullable=False)
    subject = Column(String, nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=get_ist_now)

    institute = relationship("Institute", back_populates="teachers")


class Student(Base):
    __tablename__ = "students"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    student_id = Column(String, index=True, nullable=False)  # Biometric device Employee ID
    name = Column(String, nullable=False)
    grade = Column(String, nullable=True)
    parent_name = Column(String, nullable=True)
    parent_phone = Column(String, index=True, nullable=False)
    parent_fcm_token = Column(String, nullable=True)  # Device token for push notifications
    last_login_at = Column(DateTime, nullable=True)  # Timestamp when parent last logged into the app
    created_at = Column(DateTime, default=get_ist_now)

    # Scoped uniqueness: Student ID must be unique within an institute
    __table_args__ = (UniqueConstraint("institute_id", "student_id", name="uq_institute_student"),)

    institute = relationship("Institute", back_populates="students")


class AttendanceRecord(Base):
    __tablename__ = "attendance_records"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    student_id = Column(String, index=True, nullable=False)
    punch_time = Column(DateTime, default=get_ist_now, nullable=False)
    punch_type = Column(String, nullable=False)  # 'ENTRY' or 'EXIT'
    device_name = Column(String, nullable=True)
    notes = Column(String, nullable=True)
    reason = Column(String, nullable=True)  # Early out reason or notes
    is_early_exit = Column(Boolean, default=False)

    institute = relationship("Institute", back_populates="attendance_records")


class Announcement(Base):
    __tablename__ = "announcements"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    title = Column(String, nullable=False)
    category = Column(String, nullable=False)  # 'HOLIDAY', 'CLASS_CHANGE', 'EXAM', 'GENERAL'
    description = Column(String, nullable=False)
    effective_date = Column(String, nullable=True)  # e.g. "2026-11-25" or "Tomorrow 4 PM"
    batch_grade = Column(String, default="All")
    created_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)

    institute = relationship("Institute", back_populates="announcements")


class TimetableSlot(Base):
    __tablename__ = "timetable_slots"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    day = Column(String, nullable=False)  # 'Monday', 'Tuesday', etc.
    subject = Column(String, nullable=False)
    time_slot = Column(String, nullable=False)  # e.g. "04:00 PM - 05:30 PM"
    teacher = Column(String, nullable=True)
    room = Column(String, nullable=True)
    grade = Column(String, default="All")
    created_at = Column(DateTime, default=get_ist_now)

    institute = relationship("Institute", back_populates="timetable_slots")


class Test(Base):
    __tablename__ = "tests"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    name = Column(String, nullable=False)  # e.g. "Test 1 - Basics", "Test 2 - Advanced"
    subject = Column(String, nullable=False)
    test_date = Column(DateTime, default=get_ist_now)
    max_marks = Column(Integer, default=100)
    grade = Column(String, default="All")
    created_at = Column(DateTime, default=get_ist_now)

    institute = relationship("Institute", back_populates="tests")
    scores = relationship("TestScore", back_populates="test", cascade="all, delete-orphan")


class TestScore(Base):
    __tablename__ = "test_scores"

    id = Column(Integer, primary_key=True, index=True)
    test_id = Column(Integer, ForeignKey("tests.id", ondelete="CASCADE"), index=True, nullable=False)
    student_id = Column(String, index=True, nullable=False)
    marks_obtained = Column(Integer, nullable=False)
    percentage = Column(Integer, nullable=False)  # percentage integer 0-100
    remarks = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)

    test = relationship("Test", back_populates="scores")


def _run_init_db():
    Base.metadata.create_all(bind=engine)

    # Safe schema migration — adds missing columns without breaking startup
    is_sqlite = "sqlite" in DATABASE_URL
    migrations = {
        "institutes": [
            ("integration_date", "DATETIME" if is_sqlite else "TIMESTAMP WITHOUT TIME ZONE"),
        ],
        "students": [
            ("institute_id", "INTEGER DEFAULT 1"),
            ("last_login_at", "DATETIME" if is_sqlite else "TIMESTAMP WITHOUT TIME ZONE"),
        ],
        "attendance_records": [
            ("institute_id", "INTEGER DEFAULT 1"),
            ("reason", "VARCHAR"),
            ("is_early_exit", "BOOLEAN DEFAULT 0" if is_sqlite else "BOOLEAN DEFAULT FALSE"),
        ],
    }

    with engine.connect() as conn:
        for table, columns in migrations.items():
            for col_name, col_type in columns:
                try:
                    if is_sqlite:
                        # SQLite: check with PRAGMA first
                        result = conn.execute(text(f"PRAGMA table_info({table})"))
                        existing = [row[1] for row in result.fetchall()]
                        if col_name not in existing:
                            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_type}"))
                            conn.commit()
                    else:
                        # PostgreSQL: check information_schema first
                        result = conn.execute(text(
                            "SELECT column_name FROM information_schema.columns "
                            "WHERE table_name=:table AND column_name=:col"
                        ), {"table": table, "col": col_name})
                        if result.fetchone() is None:
                            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_type}"))
                            conn.commit()
                except Exception as e:
                    print(f"Migration skipped [{table}.{col_name}]: {e}")

        # Clean up historical duplicate attendance punches within the 5-minute debounce buffer
        # (including same-second ENTRY/EXIT bursts) and re-normalize affected days.
        try:
            debounce_seconds = float(os.getenv("DEBOUNCE_MINUTES", "5.0")) * 60.0
            rows = conn.execute(text(
                "SELECT id, institute_id, student_id, punch_time, punch_type, is_early_exit "
                "FROM attendance_records "
                "ORDER BY institute_id ASC, student_id ASC, punch_time ASC, id ASC"
            )).fetchall()

            def _as_dt(val):
                if isinstance(val, datetime):
                    return val
                return datetime.fromisoformat(str(val))

            last_kept_by_student = {}
            dup_ids = []
            affected_days = set()

            for row in rows:
                row_id, inst_id, sid, raw_pt, ptype, early = row
                pt = _as_dt(raw_pt)
                key = (inst_id, sid)
                prev_pt = last_kept_by_student.get(key)
                if prev_pt is not None:
                    delta = (pt - prev_pt).total_seconds()
                    is_same_ts = pt == prev_pt
                    if is_same_ts or (not bool(early) and delta < debounce_seconds):
                        dup_ids.append(row_id)
                        affected_days.add((inst_id, sid, pt.strftime("%Y-%m-%d")))
                        continue
                last_kept_by_student[key] = pt

            if dup_ids:
                for i in range(0, len(dup_ids), 200):
                    chunk = dup_ids[i:i + 200]
                    placeholders = ", ".join(f":id_{j}" for j in range(len(chunk)))
                    params = {f"id_{j}": val for j, val in enumerate(chunk)}
                    conn.execute(text(f"DELETE FROM attendance_records WHERE id IN ({placeholders})"), params)

                for inst_id, sid, day_str in affected_days:
                    day_start = datetime.strptime(day_str, "%Y-%m-%d")
                    day_end = datetime(day_start.year, day_start.month, day_start.day, 23, 59, 59, 999999)
                    day_rows = conn.execute(text(
                        "SELECT id, punch_type, is_early_exit FROM attendance_records "
                        "WHERE institute_id = :inst_id AND student_id = :sid "
                        "AND punch_time >= :day_start AND punch_time <= :day_end "
                        "ORDER BY punch_time ASC, id ASC"
                    ), {"inst_id": inst_id, "sid": sid, "day_start": day_start, "day_end": day_end}).fetchall()
                    expected = "ENTRY"
                    for dr_id, dr_type, dr_early in day_rows:
                        new_type = "EXIT" if bool(dr_early) else expected
                        if dr_type != new_type:
                            conn.execute(
                                text("UPDATE attendance_records SET punch_type = :pt WHERE id = :id"),
                                {"pt": new_type, "id": dr_id},
                            )
                        expected = "ENTRY" if new_type == "EXIT" else "EXIT"

                conn.commit()
                print(f"Cleaned up {len(dup_ids)} duplicate attendance punches within {debounce_seconds:.0f}s buffer.")
        except Exception as e:
            print(f"Attendance deduplication skipped: {e}")

        # Prevent exact same-timestamp duplicate punches at the database level
        try:
            conn.execute(text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_inst_student_time "
                "ON attendance_records (institute_id, student_id, punch_time)"
            ))
            conn.commit()
        except Exception as e:
            print(f"Attendance unique index skipped: {e}")


_init_lock = threading.Lock()
_db_initialized = False


def init_db(raise_on_error: bool = True) -> bool:
    global _db_initialized
    if _db_initialized:
        return True
    with _init_lock:
        if _db_initialized:
            return True
        # Retry briefly if Supabase pooler is draining connections from an overlapping deploy
        for attempt in range(5):
            try:
                _run_init_db()
                _db_initialized = True
                return True
            except OperationalError as e:
                engine.dispose()
                if attempt == 4:
                    if raise_on_error:
                        raise
                    print(f"DB startup deferred after transient error: {e}")
                    return False
                print(f"DB startup retry ({attempt + 1}/4) after transient error: {e}")
                time.sleep(2)
    return False


def get_db():
    if not _db_initialized:
        init_db(raise_on_error=True)
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
