import os
import threading
import time
from datetime import datetime
from zoneinfo import ZoneInfo
from sqlalchemy import Column, Integer, Float, LargeBinary, String, Text, Boolean, DateTime, ForeignKey, create_engine, UniqueConstraint, text, inspect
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

    # Supabase Supavisor Transaction Pooler (:6543) supports high client concurrency, so
    # keeping a small bounded QueuePool (pool_size=3, max_overflow=4) eliminates per-request
    # TCP/TLS connection churn while staying well below free-tier connection ceilings.
    # Session Pooler (:5432, max 15 clients) keeps NullPool by default unless overridden.
    default_null_pool = "false" if parsed_url.port == 6543 else "true"
    use_null_pool = os.getenv("DB_USE_NULL_POOL", default_null_pool).lower() == "true"
    if use_null_pool:
        engine_kwargs["poolclass"] = NullPool
    else:
        default_pool_size = "3" if parsed_url.port == 6543 else "2"
        default_overflow = "4" if parsed_url.port == 6543 else "1"
        engine_kwargs.update({
            "pool_size": int(os.getenv("DB_POOL_SIZE", default_pool_size)),
            "max_overflow": int(os.getenv("DB_MAX_OVERFLOW", default_overflow)),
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
    logo_data = Column(LargeBinary, nullable=True)
    logo_content_type = Column(String, nullable=True)
    logo_storage_key = Column(String, nullable=True)
    payslip_tagline = Column(String, nullable=True)
    payslip_reg_no = Column(String, nullable=True)
    payslip_signatory = Column(String, nullable=True)
    payslip_footer = Column(String, nullable=True)
    branding_configured = Column(Boolean, default=False)
    is_active = Column(Boolean, default=True)
    integration_date = Column(DateTime, nullable=True)  # Only show attendance records from this date onwards
    created_at = Column(DateTime, default=get_ist_now)

    students = relationship("Student", back_populates="institute", cascade="all, delete-orphan")
    attendance_records = relationship("AttendanceRecord", back_populates="institute", cascade="all, delete-orphan")
    teachers = relationship("Teacher", back_populates="institute", cascade="all, delete-orphan")
    announcements = relationship("Announcement", back_populates="institute", cascade="all, delete-orphan")
    timetable_slots = relationship("TimetableSlot", back_populates="institute", cascade="all, delete-orphan")
    tests = relationship("Test", back_populates="institute", cascade="all, delete-orphan")


class PlatformSetting(Base):
    __tablename__ = "platform_settings"

    key = Column(String, primary_key=True)
    value = Column(String, nullable=False)
    updated_at = Column(DateTime, default=get_ist_now)


class Teacher(Base):
    __tablename__ = "teachers"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    name = Column(String, nullable=False)
    phone = Column(String, index=True, nullable=False)
    subject = Column(String, nullable=True)
    biometric_id = Column(String, index=True, nullable=True)
    is_active = Column(Boolean, default=True)
    is_payroll_admin = Column(Boolean, default=False)
    can_access_billing = Column(Boolean, default=False)
    can_access_enquiries = Column(Boolean, default=False)
    can_access_expenses = Column(Boolean, default=False)
    payroll_pin_hash = Column(String, nullable=True)
    totp_secret = Column(String, nullable=True)
    bound_device_id = Column(String, nullable=True)
    bound_device_label = Column(String, nullable=True)
    trusted_push_token = Column(String, nullable=True)
    pending_otp_code = Column(String, nullable=True)
    pending_otp_expires_at = Column(DateTime, nullable=True)
    pending_otp_device_id = Column(String, nullable=True)
    address = Column(String, nullable=True)
    address_doc_name = Column(String, nullable=True)
    address_doc_mime = Column(String, nullable=True)
    address_doc_data = Column(LargeBinary, nullable=True)
    address_doc_storage_key = Column(String, nullable=True)
    basic_salary = Column(Float, default=0.0)
    hra = Column(Float, default=0.0)
    other_allowances = Column(Float, default=0.0)
    tds_deduction = Column(Float, default=0.0)
    other_deductions = Column(Float, default=0.0)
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


class StudentFeePlan(Base):
    __tablename__ = "student_fee_plans"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    student_id = Column(String, index=True, nullable=False)
    course_name = Column(String, nullable=False)
    admission_date = Column(String, nullable=False)  # YYYY-MM-DD
    total_fee = Column(Float, nullable=False)
    discount = Column(Float, default=0.0)
    discount_pct = Column(Float, default=0.0)
    net_fee = Column(Float, nullable=False)
    payment_mode = Column(String, default="FULL")  # 'FULL' or 'INSTALLMENT'
    plan_number = Column(String, nullable=True)
    notes = Column(String, nullable=True)
    created_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)
    updated_at = Column(DateTime, default=get_ist_now)

    installments = relationship(
        "FeeInstallment",
        back_populates="plan",
        cascade="all, delete-orphan",
        order_by="FeeInstallment.installment_no",
    )
    receipts = relationship(
        "FeePaymentReceipt",
        back_populates="plan",
        cascade="all, delete-orphan",
        order_by="FeePaymentReceipt.id.desc()",
    )


class FeeInstallment(Base):
    __tablename__ = "fee_installments"

    id = Column(Integer, primary_key=True, index=True)
    plan_id = Column(Integer, ForeignKey("student_fee_plans.id", ondelete="CASCADE"), index=True, nullable=False)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    student_id = Column(String, index=True, nullable=False)
    installment_no = Column(Integer, nullable=False, default=1)
    title = Column(String, nullable=False)
    amount = Column(Float, nullable=False)
    paid_amount = Column(Float, default=0.0)
    due_date = Column(String, nullable=False)  # YYYY-MM-DD
    status = Column(String, default="PENDING")  # 'PENDING', 'PARTIAL', 'PAID'
    paid_at = Column(DateTime, nullable=True)
    reminded_15d_at = Column(String, nullable=True)
    reminded_3d_at = Column(String, nullable=True)
    reminded_due_at = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)

    plan = relationship("StudentFeePlan", back_populates="installments")


class FeePaymentReceipt(Base):
    __tablename__ = "fee_payment_receipts"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    plan_id = Column(Integer, ForeignKey("student_fee_plans.id", ondelete="CASCADE"), index=True, nullable=False)
    installment_id = Column(Integer, nullable=True)
    student_id = Column(String, index=True, nullable=False)
    receipt_no = Column(String, index=True, nullable=False)
    amount_paid = Column(Float, nullable=False)
    payment_method = Column(String, default="Cash")
    transaction_ref = Column(String, nullable=True)
    payment_date = Column(String, nullable=False)  # YYYY-MM-DD
    remarks = Column(String, nullable=True)
    collected_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)

    plan = relationship("StudentFeePlan", back_populates="receipts")


class FacultyPayslip(Base):
    __tablename__ = "faculty_payslips"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    teacher_id = Column(Integer, nullable=True, index=True)
    teacher_name = Column(String, nullable=False)
    teacher_phone = Column(String, nullable=False)
    teacher_subject = Column(String, nullable=True)
    payslip_no = Column(String, index=True, nullable=False)
    pay_month = Column(String, nullable=False)  # e.g. '2026-12'
    base_salary = Column(Float, nullable=False)
    hra = Column(Float, default=0.0)
    allowances = Column(Float, default=0.0)
    bonus = Column(Float, default=0.0)
    tds_deduction = Column(Float, default=0.0)
    other_deductions = Column(Float, default=0.0)
    deductions = Column(Float, default=0.0)
    net_pay = Column(Float, nullable=False)
    payment_status = Column(String, default="PAID")  # 'PAID' or 'PENDING'
    payment_method = Column(String, default="Bank Transfer")
    payment_date = Column(String, nullable=False)  # YYYY-MM-DD
    notes = Column(String, nullable=True)
    generated_by_teacher_id = Column(Integer, nullable=True)
    generated_by_name = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)


class InstituteExpense(Base):
    __tablename__ = "institute_expenses"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    expense_group = Column(String, index=True, nullable=False)  # 'COMPANY' or 'MARKETING'
    category = Column(String, nullable=False)
    title = Column(String, nullable=False)
    amount = Column(Float, nullable=False)
    expense_date = Column(String, nullable=False)  # YYYY-MM-DD
    payment_mode = Column(String, default="UPI")
    vendor_name = Column(String, nullable=True)
    notes = Column(String, nullable=True)
    recorded_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)


class TimetableImage(Base):
    __tablename__ = "timetable_images"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    title = Column(String, default="Weekly Timetable")
    grade = Column(String, default="All")
    content_type = Column(String, nullable=False, default="image/jpeg")
    image_data = Column(LargeBinary, nullable=False)
    image_storage_key = Column(String, nullable=True)
    updated_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)


class InstituteClass(Base):
    __tablename__ = "institute_classes"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    name = Column(String, nullable=False)
    description = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)

    __table_args__ = (UniqueConstraint("institute_id", "name", name="uq_institute_class_name"),)


class TestDocument(Base):
    __tablename__ = "test_documents"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    test_id = Column(Integer, ForeignKey("tests.id", ondelete="CASCADE"), index=True, nullable=False)
    doc_type = Column(String, index=True, nullable=False)  # 'QUESTION_PAPER' or 'ANSWER_SHEET'
    filename = Column(String, nullable=False)
    content_type = Column(String, nullable=False, default="application/pdf")
    file_data = Column(LargeBinary, nullable=False)
    file_storage_key = Column(String, nullable=True)
    uploaded_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)


class LeadEnquiry(Base):
    __tablename__ = "lead_enquiries"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    name = Column(String, nullable=False)
    phone = Column(String, index=True, nullable=False)
    target_class = Column(String, nullable=True)
    source = Column(String, default="Calling", nullable=False)  # Calling, Walk-in, WhatsApp, Referral, Online, Other
    status = Column(String, default="New", index=True, nullable=False)  # New, Follow-up, Interested, Visited, Converted, Not Interested
    last_conversation = Column(String, nullable=True)
    next_followup_date = Column(String, nullable=True)  # YYYY-MM-DD
    academic_year = Column(String, nullable=True)
    email = Column(String, nullable=True)
    gender = Column(String, nullable=True)
    dob = Column(String, nullable=True)
    parent_name = Column(String, nullable=True)
    parent_phone = Column(String, nullable=True)
    parent_email = Column(String, nullable=True)
    handled_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)
    updated_at = Column(DateTime, default=get_ist_now)


class BulkDataArchive(Base):
    __tablename__ = "bulk_data_archives"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    title = Column(String, nullable=False)
    category = Column(String, default="General", nullable=False)
    filename = Column(String, nullable=False)
    file_kind = Column(String, nullable=False)  # EXCEL | PDF | IMAGE
    content_type = Column(String, nullable=False)
    original_bytes = Column(Integer, nullable=False, default=0)
    stored_bytes = Column(Integer, nullable=False, default=0)
    file_data = Column(LargeBinary, nullable=False)
    file_storage_key = Column(String, nullable=True)
    notes = Column(String, nullable=True)
    uploaded_by = Column(String, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)


class TeacherLeave(Base):
    __tablename__ = "teacher_leaves"

    id = Column(Integer, primary_key=True, index=True)
    institute_id = Column(Integer, ForeignKey("institutes.id"), index=True, nullable=False)
    teacher_id = Column(Integer, ForeignKey("teachers.id"), index=True, nullable=False)
    start_date = Column(String, nullable=False)  # YYYY-MM-DD
    end_date = Column(String, nullable=False)    # YYYY-MM-DD
    leave_days = Column(Float, default=1.0)
    leave_year = Column(Integer, index=True, nullable=False)
    leave_type = Column(String, default="Casual")  # Casual, Sick, Earned, Emergency, Unpaid
    reason = Column(Text, nullable=True)
    status = Column(String, default="pending")     # pending, approved, rejected
    admin_note = Column(Text, nullable=True)
    reviewed_by_teacher_id = Column(Integer, nullable=True)
    reviewed_by_name = Column(String, nullable=True)
    reviewed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=get_ist_now)


def _run_init_db():
    Base.metadata.create_all(bind=engine)

    # Safe schema migration — adds missing columns without breaking startup
    is_sqlite = "sqlite" in DATABASE_URL
    migrations = {
        "institutes": [
            ("integration_date", "DATETIME" if is_sqlite else "TIMESTAMP WITHOUT TIME ZONE"),
            ("logo_data", "BLOB" if is_sqlite else "BYTEA"),
            ("logo_content_type", "VARCHAR"),
            ("logo_storage_key", "VARCHAR"),
            ("payslip_tagline", "VARCHAR"),
            ("payslip_reg_no", "VARCHAR"),
            ("payslip_signatory", "VARCHAR"),
            ("payslip_footer", "VARCHAR"),
            ("branding_configured", "BOOLEAN DEFAULT 0" if is_sqlite else "BOOLEAN DEFAULT FALSE"),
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
        "teachers": [
            ("is_payroll_admin", "BOOLEAN DEFAULT 0" if is_sqlite else "BOOLEAN DEFAULT FALSE"),
            ("can_access_billing", "BOOLEAN DEFAULT 0" if is_sqlite else "BOOLEAN DEFAULT FALSE"),
            ("can_access_enquiries", "BOOLEAN DEFAULT 0" if is_sqlite else "BOOLEAN DEFAULT FALSE"),
            ("can_access_expenses", "BOOLEAN DEFAULT 0" if is_sqlite else "BOOLEAN DEFAULT FALSE"),
            ("payroll_pin_hash", "VARCHAR"),
            ("totp_secret", "VARCHAR"),
            ("bound_device_id", "VARCHAR"),
            ("bound_device_label", "VARCHAR"),
            ("trusted_push_token", "VARCHAR"),
            ("pending_otp_code", "VARCHAR"),
            ("pending_otp_expires_at", "DATETIME" if is_sqlite else "TIMESTAMP WITHOUT TIME ZONE"),
            ("pending_otp_device_id", "VARCHAR"),
            ("address", "VARCHAR"),
            ("address_doc_name", "VARCHAR"),
            ("address_doc_mime", "VARCHAR"),
            ("address_doc_data", "BLOB" if is_sqlite else "BYTEA"),
            ("address_doc_storage_key", "VARCHAR"),
            ("biometric_id", "VARCHAR"),
            ("basic_salary", "FLOAT DEFAULT 0" if is_sqlite else "DOUBLE PRECISION DEFAULT 0"),
            ("hra", "FLOAT DEFAULT 0" if is_sqlite else "DOUBLE PRECISION DEFAULT 0"),
            ("other_allowances", "FLOAT DEFAULT 0" if is_sqlite else "DOUBLE PRECISION DEFAULT 0"),
            ("tds_deduction", "FLOAT DEFAULT 0" if is_sqlite else "DOUBLE PRECISION DEFAULT 0"),
            ("other_deductions", "FLOAT DEFAULT 0" if is_sqlite else "DOUBLE PRECISION DEFAULT 0"),
        ],
        "student_fee_plans": [
            ("discount_pct", "FLOAT DEFAULT 0" if is_sqlite else "DOUBLE PRECISION DEFAULT 0"),
        ],
        "faculty_payslips": [
            ("hra", "FLOAT DEFAULT 0" if is_sqlite else "DOUBLE PRECISION DEFAULT 0"),
            ("tds_deduction", "FLOAT DEFAULT 0" if is_sqlite else "DOUBLE PRECISION DEFAULT 0"),
            ("other_deductions", "FLOAT DEFAULT 0" if is_sqlite else "DOUBLE PRECISION DEFAULT 0"),
        ],
        "lead_enquiries": [
            ("academic_year", "VARCHAR"),
            ("email", "VARCHAR"),
            ("gender", "VARCHAR"),
            ("dob", "VARCHAR"),
            ("parent_name", "VARCHAR"),
            ("parent_phone", "VARCHAR"),
            ("parent_email", "VARCHAR"),
        ],
        "timetable_images": [
            ("image_storage_key", "VARCHAR"),
        ],
        "test_documents": [
            ("file_storage_key", "VARCHAR"),
        ],
        "bulk_data_archives": [
            ("file_storage_key", "VARCHAR"),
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

        # Clean up recent duplicate attendance punches within the 5-minute debounce buffer
        # (including same-second ENTRY/EXIT bursts) and re-normalize affected days.
        # Scoped to STARTUP_DEDUP_DAYS (default 7) to prevent full-table scans into free-tier RAM on boot.
        try:
            debounce_seconds = float(os.getenv("DEBOUNCE_MINUTES", "5.0")) * 60.0
            dedup_days = int(os.getenv("STARTUP_DEDUP_DAYS", "7"))
            if dedup_days > 0:
                from datetime import datetime as _dt, timedelta as _td
                cutoff_dt = (_dt.utcnow() + _td(hours=5, minutes=30)) - _td(days=dedup_days)
                rows = conn.execute(
                    text(
                        "SELECT id, institute_id, student_id, punch_time, punch_type, is_early_exit "
                        "FROM attendance_records "
                        "WHERE punch_time >= :cutoff "
                        "ORDER BY institute_id ASC, student_id ASC, punch_time ASC, id ASC"
                    ),
                    {"cutoff": cutoff_dt},
                ).fetchall()
            else:
                rows = []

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

        # Composite read indexes to avoid sequential scans on 100+ student workloads
        perf_indexes = [
            "CREATE INDEX IF NOT EXISTS ix_attendance_inst_punch_time ON attendance_records (institute_id, punch_time)",
            "CREATE INDEX IF NOT EXISTS ix_attendance_inst_student_punch_time ON attendance_records (institute_id, student_id, punch_time)",
            "CREATE INDEX IF NOT EXISTS ix_students_inst_phone ON students (institute_id, parent_phone)",
            "CREATE INDEX IF NOT EXISTS ix_test_scores_test_id ON test_scores (test_id)",
            "CREATE INDEX IF NOT EXISTS ix_test_docs_inst_test_type ON test_documents (institute_id, test_id, doc_type)",
            "CREATE INDEX IF NOT EXISTS ix_lead_enquiries_inst_status ON lead_enquiries (institute_id, status)",
            "CREATE INDEX IF NOT EXISTS ix_teachers_inst_biometric_id ON teachers (institute_id, biometric_id)",
            "CREATE INDEX IF NOT EXISTS ix_fee_plans_inst_student ON student_fee_plans (institute_id, student_id)",
            "CREATE INDEX IF NOT EXISTS ix_fee_installments_inst_status_due ON fee_installments (institute_id, status, due_date)",
            "CREATE INDEX IF NOT EXISTS ix_faculty_payslips_inst_month ON faculty_payslips (institute_id, pay_month)",
            "CREATE INDEX IF NOT EXISTS ix_institute_expenses_inst_date ON institute_expenses (institute_id, expense_date)",
            "CREATE INDEX IF NOT EXISTS ix_classes_inst_name ON institute_classes (institute_id, name)",
            "CREATE INDEX IF NOT EXISTS ix_bulk_archives_inst ON bulk_data_archives (institute_id, created_at)",
        ]
        for idx_sql in perf_indexes:
            try:
                conn.execute(text(idx_sql))
                conn.commit()
            except Exception as e:
                print(f"Perf index skipped ({idx_sql[:48]}...): {e}")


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
