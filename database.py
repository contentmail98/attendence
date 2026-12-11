import os
from datetime import datetime
from zoneinfo import ZoneInfo
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, create_engine, UniqueConstraint, text, inspect
from sqlalchemy.orm import declarative_base, sessionmaker, relationship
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

connect_args = {"check_same_thread": False} if "sqlite" in DATABASE_URL else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args)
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


def init_db():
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

        # Clean up historical duplicate attendance punches (same institute, student, timestamp, type)
        try:
            conn.execute(text(
                "DELETE FROM attendance_records "
                "WHERE id NOT IN ("
                "  SELECT MIN(id) FROM attendance_records "
                "  GROUP BY institute_id, student_id, punch_time, punch_type"
                ")"
            ))
            conn.commit()
        except Exception as e:
            print(f"Attendance deduplication skipped: {e}")


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
