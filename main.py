"""
Multi-Tenant Biometric Attendance Server
Features:
1. Super Admin Panel: /super-admin (Manage coaching institutes, codes, subscriptions)
2. Institute Admin Portal: /portal/{institute_code} (Each center has its isolated student directory & punch logs)
3. Institute Biometric Webhook: /api/institutes/{institute_code}/events (Point Hikvision terminal directly to this URL)
4. Mobile App REST APIs for Parents (Scoped by Institute Code + Parent Phone Number)
"""

import base64
import json
import logging
import os
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional
from fastapi import FastAPI, Request, Response, Depends, HTTPException, Query, Cookie, Header, status, BackgroundTasks
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import HTMLResponse, PlainTextResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from sqlalchemy import func
import uvicorn
from dotenv import load_dotenv

load_dotenv()

from cache_backend import cache, apply_pagination
from observability import (
    ObservabilityMiddleware,
    backup_manager,
    configure_structured_logging,
    expo_push_breaker,
    latency_monitor,
    task_queue,
)
from pdf_generator import (
    build_content_disposition,
    compress_pdf_bytes,
    compute_doc_etag,
    optimize_image_to_webp,
    pack_stored_document,
    unpack_stored_document,
)
from security_middleware import SecurityMiddleware
from storage_backend import migrate_all_db_blobs, storage, storage_inventory

from database import (
    init_db,
    get_db,
    SessionLocal,
    Institute,
    Student,
    AttendanceRecord,
    Teacher,
    TeacherLeave,
    Announcement,
    TimetableSlot,
    Test,
    TestScore,
    StudentFeePlan,
    FeeInstallment,
    FeePaymentReceipt,
    FacultyPayslip,
    InstituteExpense,
    TimetableImage,
    InstituteClass,
    TestDocument,
    IST,
    get_ist_now,
)
from auth_security import (
    SUPER_ADMIN_COOKIE_NAME,
    TEACHER_COOKIE_NAME,
    clear_session_cookie,
    generate_six_digit_otp,
    is_admin_caller,
    issue_session_token,
    issue_super_admin_token,
    require_payroll_admin_session,
    require_super_admin_session,
    serialize_institute_meta,
    serialize_teacher_summary,
    set_session_cookie,
    verify_super_admin_credentials,
)
from portal_finance_routes import (
    router as portal_finance_router,
    start_fee_reminder_scheduler,
    trigger_fee_reminders_throttled,
)
from notifier import (
    send_expo_push_notification,
    send_expo_push_batch,
    send_expo_push_messages,
    build_expo_message,
    is_valid_expo_token,
)

def format_punch_time(dt: Optional[datetime]) -> Optional[str]:
    """Formats datetime as ISO-8601 string with Indian Standard Time (+05:30) offset."""
    if not dt:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=IST).isoformat()
    return dt.astimezone(IST).isoformat()

# Configure structured JSON logging
logger = configure_structured_logging("MultiTenantServer")

# Initialize database tables (non-fatal if DB pool is still draining during deploy swap)
_db_ready_at_boot = init_db(raise_on_error=False)

app = FastAPI(
    title="Multi-Tenant Biometric Attendance Platform",
    description="Multi-Coaching Center Biometric Attendance Gateway & Parent Mobile Notification System",
    version="3.0.0",
)

app.include_router(portal_finance_router)
start_fee_reminder_scheduler()

app.add_middleware(SecurityMiddleware)
app.add_middleware(ObservabilityMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=500, compresslevel=6)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

DEBOUNCE_MINUTES = float(os.getenv("DEBOUNCE_MINUTES", "5.0"))  # 5 minutes debounce duration for rapid/duplicate punches

# Per-(institute_id, student_id) lock to serialize concurrent biometric webhook bursts
_punch_locks_guard = threading.Lock()
_punch_locks: Dict[str, threading.Lock] = {}
MAX_PUNCH_LOCKS = 2000


def _get_punch_lock(institute_id: int, student_id: str) -> threading.Lock:
    key = f"{institute_id}:{student_id}"
    with _punch_locks_guard:
        if key not in _punch_locks:
            if len(_punch_locks) >= MAX_PUNCH_LOCKS:
                for k in list(_punch_locks.keys()):
                    if not _punch_locks[k].locked():
                        _punch_locks.pop(k, None)
                        if len(_punch_locks) < MAX_PUNCH_LOCKS // 2:
                            break
            _punch_locks[key] = threading.Lock()
        return _punch_locks[key]


@contextmanager
def _distributed_punch_lock(institute_id: int, student_id: str):
    """Acquire local lock plus best-effort Redis NX lock for horizontal worker safety."""
    local_lock = _get_punch_lock(institute_id, student_id)
    redis_client = cache._active_redis()
    redis_key = f"punchlock:{institute_id}:{student_id}"
    redis_token = os.urandom(8).hex()
    redis_acquired = False
    with local_lock:
        if redis_client is not None:
            for _ in range(10):
                try:
                    if redis_client.set(redis_key, redis_token, nx=True, px=5000):
                        redis_acquired = True
                        break
                except Exception:
                    break
                time.sleep(0.05)
        try:
            yield
        finally:
            if redis_acquired and redis_client is not None:
                try:
                    if redis_client.get(redis_key) == redis_token:
                        redis_client.delete(redis_key)
                except Exception:
                    pass


def _invalidate_punch_caches(institute_id: int, student_id: Optional[str] = None):
    cache.invalidate_institute(institute_id, "recent_punches")
    cache.invalidate_institute(institute_id, "students")
    if student_id is not None:
        cache.invalidate_prefix(f"student_att:{institute_id}:{student_id}:")
    else:
        cache.invalidate_institute(institute_id, "student_att")


def _deduplicate_punches_by_buffer(items, get_record=lambda x: x, buffer_minutes: float = DEBOUNCE_MINUTES):
    """Filter out duplicate punches for the same student within the debounce buffer, keeping the earliest."""
    debounce_seconds = buffer_minutes * 60.0
    ordered = sorted(
        items,
        key=lambda item: (
            get_record(item).punch_time or datetime.min,
            get_record(item).id or 0,
        ),
    )
    last_kept_by_student: Dict[str, datetime] = {}
    kept = []
    for item in ordered:
        rec = get_record(item)
        pt = rec.punch_time
        if pt is None:
            kept.append(item)
            continue
        prev_pt = last_kept_by_student.get(rec.student_id)
        if prev_pt is not None:
            is_same_ts = pt == prev_pt
            delta = (pt - prev_pt).total_seconds()
            if is_same_ts or (not bool(rec.is_early_exit) and delta < debounce_seconds):
                continue
        last_kept_by_student[rec.student_id] = pt
        kept.append(item)

    kept.sort(
        key=lambda item: (
            get_record(item).punch_time or datetime.min,
            get_record(item).id or 0,
        ),
        reverse=True,
    )
    return kept


# ---------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------
class SuperAdminLoginRequest(BaseModel):
    username: str
    password: str


class InstituteCreate(BaseModel):
    code: str
    name: str
    contact_person: Optional[str] = None
    contact_phone: Optional[str] = None
    address: Optional[str] = None


class StudentCreate(BaseModel):
    student_id: str
    name: str
    grade: Optional[str] = None
    parent_name: Optional[str] = None
    parent_phone: str


class ParentTokenRegister(BaseModel):
    institute_code: str
    parent_phone: str
    expo_push_token: str


class ParentTokenUnregister(BaseModel):
    expo_push_token: str
    institute_code: Optional[str] = None
    parent_phone: Optional[str] = None
    clear_teacher: bool = False


class LoginRequest(BaseModel):
    phone: str
    expo_push_token: Optional[str] = None
    device_id: Optional[str] = None
    device_label: Optional[str] = None


class EarlyExitRequest(BaseModel):
    student_id: str
    reason: str
    notes: Optional[str] = None
    device_name: Optional[str] = "Teacher Portal"


class AnnouncementCreate(BaseModel):
    title: str
    category: str  # 'HOLIDAY', 'CLASS_CHANGE', 'EXAM', 'GENERAL'
    description: str
    effective_date: Optional[str] = None
    batch_grade: Optional[str] = "All"
    created_by: Optional[str] = None


class TimetableSlotCreate(BaseModel):
    day: str  # 'Monday', 'Tuesday', etc.
    subject: str
    time_slot: str  # e.g. "04:00 PM - 05:30 PM"
    teacher: Optional[str] = None
    room: Optional[str] = None
    grade: Optional[str] = "All"


class TestCreate(BaseModel):
    name: str
    subject: str
    test_date: Optional[str] = None
    max_marks: int = 100
    grade: Optional[str] = "All"


class TestUpdate(BaseModel):
    name: Optional[str] = None
    subject: Optional[str] = None
    test_date: Optional[str] = None
    max_marks: Optional[int] = None
    grade: Optional[str] = None


class SingleScoreEntry(BaseModel):
    student_id: str
    marks_obtained: int
    remarks: Optional[str] = None


class TestScoresSubmit(BaseModel):
    scores: List[SingleScoreEntry]


class TeacherCreate(BaseModel):
    name: str
    phone: str
    subject: Optional[str] = None
    biometric_id: Optional[str] = None
    address: Optional[str] = None
    address_doc_base64: Optional[str] = None
    address_doc_name: Optional[str] = None
    address_doc_mime: Optional[str] = None
    basic_salary: float = 0.0
    hra: float = 0.0
    other_allowances: float = 0.0
    tds_deduction: float = 0.0
    other_deductions: float = 0.0
    can_access_billing: bool = False
    can_access_enquiries: bool = False
    can_access_expenses: bool = False


class TeacherUpdate(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    subject: Optional[str] = None
    biometric_id: Optional[str] = None
    address: Optional[str] = None
    address_doc_base64: Optional[str] = None
    address_doc_name: Optional[str] = None
    address_doc_mime: Optional[str] = None
    basic_salary: Optional[float] = None
    hra: Optional[float] = None
    other_allowances: Optional[float] = None
    tds_deduction: Optional[float] = None
    other_deductions: Optional[float] = None
    can_access_billing: Optional[bool] = None
    can_access_enquiries: Optional[bool] = None
    can_access_expenses: Optional[bool] = None


# ---------------------------------------------------------
# Seed Default Institutes & Demo Data on First Launch
# ---------------------------------------------------------
def seed_default_institutes():
    db = SessionLocal()
    try:
        # 1. Base institutes
        if db.query(Institute).count() == 0:
            apex = Institute(
                code="apex",
                name="Apex Coaching Academy",
                contact_person="Director Sharma",
                contact_phone="9876543210",
                address="Plot 42, Knowledge Park, Delhi NCR",
            )
            allen = Institute(
                code="allen",
                name="Allen Career Institute",
                contact_person="Center Head Verma",
                contact_phone="9123456789",
                address="Road 1, Coaching Hub, Kota",
            )
            db.add_all([apex, allen])
            db.commit()

            # Seed sample student for Apex
            s1 = Student(
                institute_id=apex.id,
                student_id="101",
                name="Rohan Sharma",
                grade="Class 10 - Batch A",
                parent_name="Suresh Sharma",
                parent_phone="9876543210",
            )
            # Seed sample student for Allen
            s2 = Student(
                institute_id=allen.id,
                student_id="101",
                name="Priya Patel",
                grade="Class 12 - Science",
                parent_name="Vikram Patel",
                parent_phone="9123456789",
            )
            db.add_all([s1, s2])
            db.commit()
            logger.info("Initialized default institutes: Apex and Allen")

        # 2. Seed data for all institutes that don't have teachers/timetable/tests yet
        institutes = db.query(Institute).all()
        for inst in institutes:
            # Seed Teacher if none exist
            if db.query(Teacher).filter(Teacher.institute_id == inst.id).count() == 0:
                teacher_phone = inst.contact_phone or "9832041529"
                teacher_name = inst.contact_person or "Kunal Sir"
                t1 = Teacher(
                    institute_id=inst.id,
                    name=teacher_name,
                    phone=teacher_phone,
                    subject="Physics & Chemistry",
                )
                db.add(t1)
                db.commit()

            # Ensure Kunal Sir (9832041529) is always present for prepx
            if inst.code.lower() == "prepx":
                kunal = db.query(Teacher).filter(Teacher.institute_id == inst.id, Teacher.phone == "9832041529").first()
                if not kunal:
                    db.add(Teacher(
                        institute_id=inst.id,
                        name="Kunal Sir",
                        phone="9832041529",
                        subject="Physics & Chemistry",
                    ))
                    db.commit()

            # Seed Announcements if none exist
            if db.query(Announcement).filter(Announcement.institute_id == inst.id).count() == 0:
                a1 = Announcement(
                    institute_id=inst.id,
                    title="Guru Nanak Jayanti Holiday",
                    category="HOLIDAY",
                    description="Coaching center will remain closed this Friday. All regular batches resume Saturday morning.",
                    effective_date="Friday, Nov 28",
                    batch_grade="All",
                    created_by="Admin Office",
                )
                a2 = Announcement(
                    institute_id=inst.id,
                    title="Chemistry Doubt Session Rescheduled",
                    category="CLASS_CHANGE",
                    description="Wednesday Chemistry doubt clearing class moved to 05:00 PM - 06:30 PM in Room 1.",
                    effective_date="Wednesday 05:00 PM",
                    batch_grade="Class 12",
                    created_by="Kunal Sir",
                )
                a3 = Announcement(
                    institute_id=inst.id,
                    title="Upcoming All-India Mock Test 3",
                    category="EXAM",
                    description="Comprehensive syllabus revision test scheduled for coming Sunday at 10:00 AM.",
                    effective_date="Sunday 10:00 AM",
                    batch_grade="All",
                    created_by="Academic Head",
                )
                db.add_all([a1, a2, a3])
                db.commit()

            # Seed Weekly Timetable if none exist
            if db.query(TimetableSlot).filter(TimetableSlot.institute_id == inst.id).count() == 0:
                slots = [
                    TimetableSlot(institute_id=inst.id, day="Monday", subject="Chemistry - Physical", time_slot="04:00 PM - 05:15 PM", teacher="Kunal Sir", room="Room 1", grade="All"),
                    TimetableSlot(institute_id=inst.id, day="Monday", subject="Mathematics - Calculus", time_slot="05:30 PM - 06:45 PM", teacher="Prof. Roy", room="Room 2", grade="All"),
                    TimetableSlot(institute_id=inst.id, day="Tuesday", subject="Physics - Mechanics", time_slot="04:00 PM - 05:15 PM", teacher="Dr. Verma", room="Room 1", grade="All"),
                    TimetableSlot(institute_id=inst.id, day="Tuesday", subject="Biology / Logic", time_slot="05:30 PM - 06:45 PM", teacher="Ms. Sen", room="Room 3", grade="All"),
                    TimetableSlot(institute_id=inst.id, day="Wednesday", subject="Chemistry - Lab & Problem Solving", time_slot="04:00 PM - 05:30 PM", teacher="Kunal Sir", room="Room 1", grade="All"),
                    TimetableSlot(institute_id=inst.id, day="Thursday", subject="Mathematics - Algebra", time_slot="04:00 PM - 05:15 PM", teacher="Prof. Roy", room="Room 2", grade="All"),
                    TimetableSlot(institute_id=inst.id, day="Thursday", subject="Physics - Electrodynamics", time_slot="05:30 PM - 06:45 PM", teacher="Dr. Verma", room="Room 1", grade="All"),
                    TimetableSlot(institute_id=inst.id, day="Friday", subject="Revision & Doubt Clearing", time_slot="04:30 PM - 06:00 PM", teacher="All Faculty", room="Main Hall", grade="All"),
                    TimetableSlot(institute_id=inst.id, day="Saturday", subject="Weekly Test Series", time_slot="10:00 AM - 12:00 PM", teacher="Exam Incharge", room="Hall A", grade="All"),
                    TimetableSlot(institute_id=inst.id, day="Sunday", subject="Test Discussion & Mentorship", time_slot="10:00 AM - 11:30 AM", teacher="Kunal Sir", room="Room 1", grade="All"),
                ]
                db.add_all(slots)
                db.commit()

            # Seed Tests and Cumulative Scores if none exist
            if db.query(Test).filter(Test.institute_id == inst.id).count() == 0:
                now = get_ist_now()
                test1 = Test(
                    institute_id=inst.id,
                    name="Test 1 - Fundamental Concepts",
                    subject="Science & Chemistry",
                    test_date=now - timedelta(days=14),
                    max_marks=100,
                    grade="All",
                )
                test2 = Test(
                    institute_id=inst.id,
                    name="Test 2 - Chemical Bonding & Structure",
                    subject="Science & Chemistry",
                    test_date=now - timedelta(days=7),
                    max_marks=100,
                    grade="All",
                )
                test3 = Test(
                    institute_id=inst.id,
                    name="Test 3 - Full Periodic Table & Kinetics",
                    subject="Science & Chemistry",
                    test_date=now - timedelta(days=1),
                    max_marks=100,
                    grade="All",
                )
                db.add_all([test1, test2, test3])
                db.commit()

                # Add sample cumulative scores for existing students in this institute
                inst_students = db.query(Student).filter(Student.institute_id == inst.id).all()
                for student in inst_students:
                    sc1 = TestScore(
                        test_id=test1.id,
                        student_id=student.student_id,
                        marks_obtained=72,
                        percentage=72,
                        remarks="Good foundation. Practice stoichiometry numericals.",
                    )
                    sc2 = TestScore(
                        test_id=test2.id,
                        student_id=student.student_id,
                        marks_obtained=80,
                        percentage=80,
                        remarks="Solid improvement (+8%) in molecular orbital questions.",
                    )
                    sc3 = TestScore(
                        test_id=test3.id,
                        student_id=student.student_id,
                        marks_obtained=88,
                        percentage=88,
                        remarks="Excellent progress (+8%)! Consistent hard work paying off.",
                    )
                    db.add_all([sc1, sc2, sc3])
                db.commit()

    except Exception as e:
        logger.warning("Default institutes seeding skipped: %s", str(e))
        db.rollback()
    finally:
        db.close()
        from database import engine
        engine.dispose()


if _db_ready_at_boot:
    seed_default_institutes()


# ---------------------------------------------------------
# HTML Portal Endpoints
# ---------------------------------------------------------
@app.get("/super-admin", response_class=HTMLResponse)
@app.get("/", response_class=HTMLResponse)
async def super_admin_page():
    path = os.path.join(os.path.dirname(__file__), "templates", "super_admin.html")
    with open(path, "r", encoding="utf-8") as f:
        return HTMLResponse(f.read())


@app.get("/parent", response_class=HTMLResponse)
@app.get("/parent-app", response_class=HTMLResponse)
@app.get("/app", response_class=HTMLResponse)
async def parent_web_app():
    """Serves the Parent Web App (accessible on any smartphone/desktop browser)."""
    path = os.path.join(os.path.dirname(__file__), "templates", "parent_app.html")
    with open(path, "r", encoding="utf-8") as f:
        return HTMLResponse(f.read())


@app.get("/privacy-policy", response_class=HTMLResponse)
@app.get("/privacy", response_class=HTMLResponse)
async def privacy_policy_page():
    """Serves the Privacy Policy Page."""
    path = os.path.join(os.path.dirname(__file__), "templates", "privacy_policy.html")
    with open(path, "r", encoding="utf-8") as f:
        return HTMLResponse(f.read())


@app.get("/portal/{institute_code}", response_class=HTMLResponse)
async def institute_portal_page(institute_code: str, db: Session = Depends(get_db)):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower()).first()
    if not inst:
        raise HTTPException(status_code=404, detail=f"Institute '{institute_code}' not found")
    path = os.path.join(os.path.dirname(__file__), "templates", "institute_portal.html")
    with open(path, "r", encoding="utf-8") as f:
        return HTMLResponse(f.read())


# ---------------------------------------------------------
# Backward Compatibility Routes for Single Institute Setup
# ---------------------------------------------------------
@app.get("/admin", response_class=HTMLResponse)
async def admin_portal_redirect():
    """Redirects legacy /admin to the primary institute portal (apex)."""
    path = os.path.join(os.path.dirname(__file__), "templates", "institute_portal.html")
    with open(path, "r", encoding="utf-8") as f:
        return HTMLResponse(f.read())


@app.get("/api/admin/recent-punches")
def legacy_recent_punches(limit: int = 15, db: Session = Depends(get_db)):
    """Fallback legacy endpoint for punches from the default institute."""
    records = (
        db.query(AttendanceRecord)
        .order_by(AttendanceRecord.punch_time.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": r.id,
            "student_id": r.student_id,
            "student_name": f"Student #{r.student_id}",
            "punch_time": format_punch_time(r.punch_time),
            "punch_type": r.punch_type,
            "device_name": r.device_name,
        }
        for r in records
    ]


@app.get("/api/admin/students")
def legacy_all_students(db: Session = Depends(get_db)):
    students = db.query(Student).all()
    return [
        {
            "id": s.id,
            "student_id": s.student_id,
            "name": s.name,
            "grade": s.grade,
            "parent_name": s.parent_name,
            "parent_phone": s.parent_phone,
            "parent_fcm_token": s.parent_fcm_token,
            "last_login_at": format_punch_time(s.last_login_at),
            "app_connected": bool(s.parent_fcm_token or s.last_login_at),
            "push_connected": bool(s.parent_fcm_token),
        }
        for s in students
    ]


# ---------------------------------------------------------
# Super Admin APIs
# ---------------------------------------------------------
@app.post("/api/super-admin/login")
def super_admin_login(
    req: SuperAdminLoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    if not verify_super_admin_credentials(req.username, req.password):
        raise HTTPException(status_code=401, detail="Invalid Super Admin username or password.")
    token = issue_super_admin_token(db)
    set_session_cookie(response, SUPER_ADMIN_COOKIE_NAME, token, request=request)
    return {"status": "ok", "token": token, "username": req.username.strip()}


@app.post("/api/auth/logout")
def logout_session(response: Response):
    clear_session_cookie(response, TEACHER_COOKIE_NAME)
    clear_session_cookie(response, SUPER_ADMIN_COOKIE_NAME)
    return {"status": "ok"}


@app.get("/api/metrics")
def get_system_metrics(_: str = Depends(require_super_admin_session)):
    return {
        "latency": latency_monitor.summary(),
        "cache": cache.stats(),
        "storage": storage.stats(),
        "circuit_breaker": expo_push_breaker.stats(),
        "queue": task_queue.stats(),
    }


@app.get("/api/super-admin/storage-status")
def get_super_admin_storage_status(
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    return storage_inventory(db)


@app.post("/api/super-admin/migrate-blobs-to-storage")
def run_super_admin_blob_migration(
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    res = migrate_all_db_blobs(db)
    cache.invalidate_prefix("")
    return res


@app.get("/api/super-admin/backup")
def download_super_admin_backup(
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    import gzip as _gzip

    snap = backup_manager.create_logical_snapshot(db)
    gz_bytes = _gzip.compress(json.dumps(snap, separators=(",", ":"), default=str).encode("utf-8"))
    stamp = get_ist_now().strftime("%Y%m%d_%H%M%S")
    return Response(
        content=gz_bytes,
        media_type="application/gzip",
        headers={
            "Content-Disposition": f'attachment; filename="attendance_backup_{stamp}.json.gz"',
            "Cache-Control": "no-store",
        },
    )


def _counts_by_institute(db: Session, model) -> Dict[int, int]:
    rows = db.query(model.institute_id, func.count()).group_by(model.institute_id).all()
    return {inst_id: cnt for inst_id, cnt in rows}


@app.get("/api/super-admin/institutes")
def list_institutes(
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    institutes = db.query(Institute).all()
    student_counts = _counts_by_institute(db, Student)
    teacher_counts = _counts_by_institute(db, Teacher)
    announcement_counts = _counts_by_institute(db, Announcement)
    test_counts = _counts_by_institute(db, Test)
    timetable_counts = _counts_by_institute(db, TimetableSlot)
    payroll_admins: Dict[int, Teacher] = {}
    for pa in (
        db.query(Teacher)
        .filter(Teacher.is_payroll_admin == True, Teacher.is_active == True)
        .all()
    ):
        payroll_admins.setdefault(pa.institute_id, pa)

    results = []
    for inst in institutes:
        payroll_admin = payroll_admins.get(inst.id)
        results.append({
            "id": inst.id,
            "code": inst.code,
            "name": inst.name,
            "contact_person": inst.contact_person,
            "contact_phone": inst.contact_phone,
            "address": inst.address,
            "student_count": student_counts.get(inst.id, 0),
            "teacher_count": teacher_counts.get(inst.id, 0),
            "announcement_count": announcement_counts.get(inst.id, 0),
            "test_count": test_counts.get(inst.id, 0),
            "timetable_count": timetable_counts.get(inst.id, 0),
            "is_active": inst.is_active,
            "integration_date": inst.integration_date.strftime("%Y-%m-%d") if inst.integration_date else None,
            "payroll_admin": {
                "teacher_id": payroll_admin.id,
                "name": payroll_admin.name,
                "phone": payroll_admin.phone,
                "has_bound_device": bool(payroll_admin.bound_device_id),
                "bound_device_label": payroll_admin.bound_device_label,
                "totp_secret": payroll_admin.totp_secret,
            } if payroll_admin else None,
        })
    return results


@app.post("/api/super-admin/institutes")
def create_institute(
    data: InstituteCreate,
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    code = data.code.lower().strip()
    existing = db.query(Institute).filter(Institute.code == code).first()
    if existing:
        raise HTTPException(status_code=400, detail="Institute code already exists")

    inst = Institute(
        code=code,
        name=data.name.strip(),
        contact_person=data.contact_person,
        contact_phone=data.contact_phone,
        address=data.address,
    )
    db.add(inst)
    db.commit()
    db.refresh(inst)
    return {"status": "ok", "institute_id": inst.id, "code": inst.code}


@app.delete("/api/super-admin/institutes/{institute_code}")
def delete_institute(
    institute_code: str,
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    code = institute_code.lower().strip()
    inst = db.query(Institute).filter(Institute.code == code).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    # Cascade delete all related records under this institute (and any offloaded storage blobs)
    if inst.logo_storage_key:
        storage.delete_blob(inst.logo_storage_key)
    for row in db.query(Teacher).filter(Teacher.institute_id == inst.id).all():
        if row.address_doc_storage_key:
            storage.delete_blob(row.address_doc_storage_key)
    for row in db.query(TimetableImage).filter(TimetableImage.institute_id == inst.id).all():
        if row.image_storage_key:
            storage.delete_blob(row.image_storage_key)
    for row in db.query(TestDocument).filter(TestDocument.institute_id == inst.id).all():
        if row.file_storage_key:
            storage.delete_blob(row.file_storage_key)
    from database import BulkDataArchive
    for row in db.query(BulkDataArchive).filter(BulkDataArchive.institute_id == inst.id).all():
        if row.file_storage_key:
            storage.delete_blob(row.file_storage_key)
    db.query(BulkDataArchive).filter(BulkDataArchive.institute_id == inst.id).delete()
    db.query(FeePaymentReceipt).filter(FeePaymentReceipt.institute_id == inst.id).delete()
    db.query(FeeInstallment).filter(FeeInstallment.institute_id == inst.id).delete()
    db.query(StudentFeePlan).filter(StudentFeePlan.institute_id == inst.id).delete()
    db.query(FacultyPayslip).filter(FacultyPayslip.institute_id == inst.id).delete()
    db.query(InstituteExpense).filter(InstituteExpense.institute_id == inst.id).delete()
    db.query(TimetableImage).filter(TimetableImage.institute_id == inst.id).delete()
    db.query(InstituteClass).filter(InstituteClass.institute_id == inst.id).delete()
    db.query(AttendanceRecord).filter(AttendanceRecord.institute_id == inst.id).delete()
    db.query(Teacher).filter(Teacher.institute_id == inst.id).delete()
    db.query(Announcement).filter(Announcement.institute_id == inst.id).delete()
    db.query(TimetableSlot).filter(TimetableSlot.institute_id == inst.id).delete()
    tests = db.query(Test).filter(Test.institute_id == inst.id).all()
    for t in tests:
        db.query(TestScore).filter(TestScore.test_id == t.id).delete()
    db.query(Test).filter(Test.institute_id == inst.id).delete()
    db.query(Student).filter(Student.institute_id == inst.id).delete()
    db.delete(inst)
    db.commit()
    return {"status": "ok", "message": f"Institute {code} and all associated records deleted."}


@app.get("/api/super-admin/stats")
def get_super_admin_stats(
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    now = get_ist_now()
    start_of_day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    return {
        "total_institutes": db.query(Institute).count(),
        "total_students": db.query(Student).count(),
        "total_teachers": db.query(Teacher).count(),
        "total_parents": db.query(func.count(func.distinct(Student.parent_phone))).scalar() or 0,
        "today_punches": db.query(AttendanceRecord).filter(AttendanceRecord.punch_time >= start_of_day).count(),
        "total_announcements": db.query(Announcement).count(),
        "total_tests": db.query(Test).count(),
    }


@app.put("/api/super-admin/institutes/{institute_code}/integration-date")
def set_integration_date(
    institute_code: str,
    request_body: dict,
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    """Set the integration date for an institute. Only attendance records on or after this date will be shown."""
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    date_str = request_body.get("integration_date")
    if not date_str:
        inst.integration_date = None
        db.commit()
        _invalidate_punch_caches(inst.id)
        return {"status": "ok", "message": f"Integration date cleared for {inst.code}"}

    try:
        inst.integration_date = datetime.strptime(date_str, "%Y-%m-%d")
        db.commit()
        _invalidate_punch_caches(inst.id)
        return {"status": "ok", "institute": inst.code, "integration_date": date_str}
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD.")


# ---------------------------------------------------------
# Multi-Tenant Biometric Webhook Receiver
# ---------------------------------------------------------
@app.post("/api/institutes/{institute_code}/events")
@app.post("/api/events")  # Fallback: defaults to first institute if called directly
async def receive_biometric_event(
    request: Request,
    background_tasks: BackgroundTasks,
    institute_code: str = "apex",
    db: Session = Depends(get_db)
):
    """
    Receives HTTP POST events pushed by a Hikvision Terminal configured for this specific institute.
    """
    inst = db.query(Institute).filter(Institute.code == institute_code.lower()).first()
    if not inst:
        return Response(content='{"status":"error","message":"Unknown institute"}', status_code=404)

    content_type = request.headers.get("content-type", "")

    try:
        raw_json_str = None
        if "multipart/form-data" in content_type:
            form = await request.form()
            for key, value in form.items():
                if key in ("event_log", "AccessControllerEvent", "info"):
                    raw_json_str = value
                elif isinstance(value, str) and (value.startswith("{") or "AccessControllerEvent" in value):
                    raw_json_str = value
            payload = json.loads(raw_json_str) if raw_json_str else {k: str(v) for k, v in form.items()}
        elif "application/json" in content_type:
            payload = await request.json()
        else:
            body = await request.body()
            payload = json.loads(body.decode("utf-8", errors="ignore"))

        ace = payload.get("AccessControllerEvent", payload)
        employee_no = (
            ace.get("employeeNoString")
            or ace.get("employeeNo")
            or payload.get("employeeNoString")
            or payload.get("employeeNo")
        )
        device_name = payload.get("deviceName") or ace.get("deviceName") or "Hikvision Terminal"

        if not employee_no:
            return {"status": "success", "message": "Ignored non-punch event"}

        student_id = str(employee_no)

        # Parse Hikvision terminal timestamp or default to Indian Standard Time (IST)
        raw_event_time = ace.get("dateTime") or payload.get("dateTime")
        punch_dt = None
        if raw_event_time:
            try:
                clean_time = str(raw_event_time).replace("Z", "+00:00")
                parsed = datetime.fromisoformat(clean_time)
                if parsed.tzinfo is not None:
                    parsed = parsed.astimezone(IST)
                punch_dt = parsed.replace(tzinfo=None)
            except Exception:
                punch_dt = None

        now = punch_dt if punch_dt else get_ist_now()
        server_received_at = get_ist_now()

        # Log timing to diagnose delays: device timestamp vs server receive time
        logger.info(
            "⏱ PUNCH RECEIVED | Institute: [%s] | Student: %s | Device Time: %s | Server Time: %s | Delay: %s seconds",
            inst.name,
            student_id,
            now.strftime('%Y-%m-%d %I:%M:%S %p') if punch_dt else "NOT PROVIDED",
            server_received_at.strftime('%Y-%m-%d %I:%M:%S %p'),
            f"{(server_received_at - now).total_seconds():.0f}" if punch_dt else "N/A",
        )

        start_of_day = now.replace(hour=0, minute=0, second=0, microsecond=0)
        debounce_window = timedelta(minutes=DEBOUNCE_MINUTES)

        # Serialize concurrent webhook requests across threads & horizontal workers
        with _distributed_punch_lock(inst.id, student_id):
            # 1. Debounce any duplicate/rapid punch within +/- DEBOUNCE_MINUTES (handles concurrent bursts & replays)
            nearby_record = (
                db.query(AttendanceRecord)
                .filter(
                    AttendanceRecord.institute_id == inst.id,
                    AttendanceRecord.student_id == student_id,
                    AttendanceRecord.punch_time >= (now - debounce_window),
                    AttendanceRecord.punch_time <= (now + debounce_window),
                )
                .first()
            )

            if nearby_record:
                logger.warning(
                    "Debounce ignored duplicate/rapid punch for student %s in %s at %s",
                    student_id,
                    inst.name,
                    now.isoformat(),
                )
                return {"status": "success", "processed": False, "punch_type": "DEBOUNCED"}

            # 2. Smart Toggle based on latest punch on the same day at or before `now`
            last_record = (
                db.query(AttendanceRecord)
                .filter(
                    AttendanceRecord.institute_id == inst.id,
                    AttendanceRecord.student_id == student_id,
                    AttendanceRecord.punch_time >= start_of_day,
                    AttendanceRecord.punch_time <= now,
                )
                .order_by(AttendanceRecord.punch_time.desc(), AttendanceRecord.id.desc())
                .first()
            )

            if last_record:
                punch_type = "EXIT" if last_record.punch_type == "ENTRY" else "ENTRY"
            else:
                punch_type = "ENTRY"

            # Save to database inside the per-student lock
            record = AttendanceRecord(
                institute_id=inst.id,
                student_id=student_id,
                punch_time=now,
                punch_type=punch_type,
                device_name=device_name,
            )
            db.add(record)
            try:
                db.flush()
            except IntegrityError:
                db.rollback()
                logger.warning(
                    "Unique timestamp constraint ignored duplicate punch for student %s in %s at %s",
                    student_id,
                    inst.name,
                    now.isoformat(),
                )
                return {"status": "success", "processed": False, "punch_type": "DEBOUNCED"}

            # If an offline/delayed punch arrived before later punches on the same day,
            # re-normalize the day's chronological ENTRY/EXIT alternation
            end_of_day = start_of_day + timedelta(days=1)
            has_later_same_day = (
                db.query(AttendanceRecord.id)
                .filter(
                    AttendanceRecord.institute_id == inst.id,
                    AttendanceRecord.student_id == student_id,
                    AttendanceRecord.punch_time > now,
                    AttendanceRecord.punch_time < end_of_day,
                )
                .first()
            )
            if has_later_same_day:
                day_records = (
                    db.query(AttendanceRecord)
                    .filter(
                        AttendanceRecord.institute_id == inst.id,
                        AttendanceRecord.student_id == student_id,
                        AttendanceRecord.punch_time >= start_of_day,
                        AttendanceRecord.punch_time < end_of_day,
                    )
                    .order_by(AttendanceRecord.punch_time.asc(), AttendanceRecord.id.asc())
                    .all()
                )
                expected = "ENTRY"
                for dr in day_records:
                    if dr.is_early_exit:
                        dr.punch_type = "EXIT"
                        expected = "ENTRY"
                    else:
                        dr.punch_type = expected
                        expected = "EXIT" if expected == "ENTRY" else "ENTRY"

            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                return {"status": "success", "processed": False, "punch_type": "DEBOUNCED"}

            # Cross-worker 5-minute safety check: if another process committed an earlier punch
            # within the debounce window concurrently, roll back this later duplicate.
            earliest_nearby = (
                db.query(AttendanceRecord)
                .filter(
                    AttendanceRecord.institute_id == inst.id,
                    AttendanceRecord.student_id == student_id,
                    AttendanceRecord.punch_time >= (now - debounce_window),
                    AttendanceRecord.punch_time <= (now + debounce_window),
                )
                .order_by(AttendanceRecord.punch_time.asc(), AttendanceRecord.id.asc())
                .first()
            )
            if earliest_nearby and earliest_nearby.id != record.id and earliest_nearby.id < record.id:
                db.delete(record)
                db.commit()
                logger.warning(
                    "Cross-worker debounce removed duplicate punch for student %s in %s at %s",
                    student_id,
                    inst.name,
                    now.isoformat(),
                )
                return {"status": "success", "processed": False, "punch_type": "DEBOUNCED"}

        _invalidate_punch_caches(inst.id, student_id)

        # Send push notification to matched student parent and/or faculty member
        student = (
            db.query(Student)
            .filter(Student.institute_id == inst.id, Student.student_id == student_id)
            .first()
        )
        faculty = (
            db.query(Teacher)
            .filter(
                Teacher.institute_id == inst.id,
                Teacher.biometric_id == student_id,
                Teacher.is_active == True,
            )
            .first()
        )
        person_name = (
            student.name if student else (faculty.name if faculty else f"Student #{student_id}")
        )
        date_tag = f" on {now.strftime('%d %b')}" if now.date() != server_received_at.date() else ""

        if punch_type == "ENTRY":
            title = f"🏫 Check-In • {inst.name}"
            body = f"{person_name} entered the center at {now.strftime('%I:%M %p')}{date_tag}."
        else:
            title = f"👋 Check-Out • {inst.name}"
            body = f"{person_name} has left the center at {now.strftime('%I:%M %p')}{date_tag}."

        notified_any = False
        if student and student.parent_fcm_token:
            logger.info("📲 Queueing push notification for %s (token: %s...)", student.name, student.parent_fcm_token[:30])
            background_tasks.add_task(
                send_expo_push_notification,
                token=student.parent_fcm_token,
                title=title,
                body=body,
                data={
                    "student_id": student_id,
                    "institute_code": inst.code,
                    "punch_type": punch_type,
                },
            )
            notified_any = True

        if faculty and faculty.trusted_push_token:
            logger.info("📲 Queueing faculty biometric push for %s (Bio ID: %s)", faculty.name, student_id)
            background_tasks.add_task(
                send_expo_push_notification,
                token=faculty.trusted_push_token,
                title=title,
                body=body,
                data={
                    "type": "FACULTY_ATTENDANCE",
                    "teacher_id": faculty.id,
                    "biometric_id": student_id,
                    "institute_code": inst.code,
                    "punch_type": punch_type,
                },
            )
            notified_any = True

        if not notified_any:
            logger.warning("⚠ NO PUSH TOKEN for %s (ID: %s) — notification NOT sent!", person_name, student_id)

        return {
            "status": "success",
            "institute": inst.code,
            "processed": True,
            "punch_type": punch_type,
        }

    except Exception as e:
        logger.error("Error processing biometric event: %s", str(e), exc_info=True)
        return Response(
            content=json.dumps({"status": "error", "message": str(e)}),
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            media_type="application/json",
        )


# ---------------------------------------------------------
# Institute Specific Management APIs
# ---------------------------------------------------------
@app.get("/api/institutes/{institute_code}/meta")
def get_institute_meta(institute_code: str, db: Session = Depends(get_db)):
    clean_code = institute_code.lower().strip()
    cache_key = f"meta:0:{clean_code}"
    cached = cache.get_json(cache_key)
    if cached is not None:
        return cached
    inst = db.query(Institute).filter(Institute.code == clean_code).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")
    payload = serialize_institute_meta(inst)
    cache.set_json(cache_key, payload, ttl_seconds=30.0)
    return payload


@app.get("/api/institutes/{institute_code}/students")
def get_institute_students(
    institute_code: str,
    response: Response,
    page: Optional[int] = Query(default=None, ge=1),
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    paginated: bool = Query(default=False),
    q: Optional[str] = Query(default=None),
    grade: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    cache_key = f"students:{inst.id}:all"
    all_rows = cache.get_json(cache_key)
    if all_rows is None:
        students = db.query(Student).filter(Student.institute_id == inst.id).order_by(Student.id.desc()).all()
        all_rows = [
            {
                "id": s.id,
                "student_id": s.student_id,
                "name": s.name,
                "grade": s.grade,
                "parent_name": s.parent_name,
                "parent_phone": s.parent_phone,
                "parent_fcm_token": s.parent_fcm_token,
                "last_login_at": format_punch_time(s.last_login_at),
                "app_connected": bool(s.parent_fcm_token or s.last_login_at),
                "push_connected": bool(s.parent_fcm_token),
            }
            for s in students
        ]
        cache.set_json(cache_key, all_rows, ttl_seconds=25.0)

    filtered = all_rows
    if grade and grade.strip() and grade.strip().lower() != "all":
        g_low = grade.strip().lower()
        filtered = [r for r in filtered if (r.get("grade") or "").strip().lower() == g_low]
    if q and q.strip():
        q_low = q.strip().lower()
        filtered = [
            r for r in filtered
            if q_low in f"{r.get('name','')} {r.get('student_id','')} {r.get('parent_phone','')} {r.get('grade','')}".lower()
        ]
    return apply_pagination(filtered, page=page, limit=limit, paginated=paginated, response=response)


@app.post("/api/institutes/{institute_code}/students")
def create_institute_student(
    institute_code: str,
    data: StudentCreate,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    clean_sid = data.student_id.strip()
    clean_name = data.name.strip()
    clean_grade = data.grade.strip() if data.grade else None
    clean_parent_name = data.parent_name.strip() if data.parent_name else None
    clean_parent_phone = data.parent_phone.strip()

    student = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.student_id == clean_sid)
        .first()
    )

    if not student:
        student = Student(
            institute_id=inst.id,
            student_id=clean_sid,
            name=clean_name,
            grade=clean_grade,
            parent_name=clean_parent_name,
            parent_phone=clean_parent_phone,
        )
        db.add(student)
    else:
        student.name = clean_name
        student.grade = clean_grade
        student.parent_name = clean_parent_name
        student.parent_phone = clean_parent_phone

    db.commit()
    _invalidate_punch_caches(inst.id, clean_sid)
    return {"status": "ok", "student_id": student.student_id}


@app.delete("/api/institutes/{institute_code}/students/{student_id}")
def delete_institute_student(
    institute_code: str,
    student_id: str,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    student = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.student_id == student_id)
        .first()
    )
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    db.query(AttendanceRecord).filter(
        AttendanceRecord.institute_id == inst.id,
        AttendanceRecord.student_id == student_id,
    ).delete()
    inst_test_ids = [t.id for t in db.query(Test.id).filter(Test.institute_id == inst.id).all()]
    if inst_test_ids:
        db.query(TestScore).filter(
            TestScore.test_id.in_(inst_test_ids),
            TestScore.student_id == student_id,
        ).delete(synchronize_session=False)
    db.delete(student)
    db.commit()
    _invalidate_punch_caches(inst.id, student_id)
    return {"status": "ok"}


@app.get("/api/institutes/{institute_code}/recent-punches")
def get_institute_recent_punches(
    institute_code: str,
    response: Response,
    limit: int = 30,
    offset: int = Query(default=0, ge=0),
    since: Optional[str] = Query(default=None),
    until: Optional[str] = Query(default=None),
    page: Optional[int] = Query(default=None, ge=1),
    paginated: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    clean_code = institute_code.lower().strip()
    inst = db.query(Institute).filter(Institute.code == clean_code).first()

    # If the requested code is "admin", gracefully fall back to the first available institute
    if not inst and clean_code == "admin":
        inst = db.query(Institute).first()

    if not inst:
        return apply_pagination([], page=page, limit=limit if page else None, paginated=paginated, response=response)

    is_paged_mode = (page is not None or paginated)
    safe_limit = max(1, min(int(limit or 25), 100))
    safe_page = max(1, int(page or 1))
    sql_offset = offset if offset > 0 else ((safe_page - 1) * safe_limit if is_paged_mode else 0)
    clean_since = (since or "").strip()
    clean_until = (until or "").strip()
    use_cache = (offset == 0)
    cache_key = f"recent_punches_v2:{inst.id}:{safe_page if is_paged_mode else 0}:{safe_limit}:{int(paginated)}:{clean_since}:{clean_until}"
    cached = cache.get_json(cache_key) if use_cache else None

    if cached is not None:
        if isinstance(cached, dict) and "pagination" in cached:
            pg = cached["pagination"]
            response.headers["X-Total-Count"] = str(pg.get("total", 0))
            response.headers["X-Page"] = str(pg.get("page", safe_page))
            response.headers["X-Limit"] = str(pg.get("limit", safe_limit))
            response.headers["X-Total-Pages"] = str(pg.get("total_pages", 1))
            response.headers["X-Has-Next"] = "true" if pg.get("has_next") else "false"
            return cached if paginated else cached.get("items", [])
        response.headers["X-Total-Count"] = str(len(cached))
        return cached

    base_query = db.query(AttendanceRecord).filter(AttendanceRecord.institute_id == inst.id)
    join_query = (
        db.query(AttendanceRecord, Student.name)
        .outerjoin(
            Student,
            (AttendanceRecord.student_id == Student.student_id)
            & (AttendanceRecord.institute_id == Student.institute_id),
        )
        .filter(AttendanceRecord.institute_id == inst.id)
    )
    if inst.integration_date:
        base_query = base_query.filter(AttendanceRecord.punch_time >= inst.integration_date)
        join_query = join_query.filter(AttendanceRecord.punch_time >= inst.integration_date)
    if clean_since:
        try:
            since_dt = datetime.strptime(clean_since[:10], "%Y-%m-%d")
            base_query = base_query.filter(AttendanceRecord.punch_time >= since_dt)
            join_query = join_query.filter(AttendanceRecord.punch_time >= since_dt)
        except ValueError:
            pass
    if clean_until:
        try:
            until_dt = datetime.strptime(clean_until[:10], "%Y-%m-%d") + timedelta(days=1)
            base_query = base_query.filter(AttendanceRecord.punch_time < until_dt)
            join_query = join_query.filter(AttendanceRecord.punch_time < until_dt)
        except ValueError:
            pass

    total_raw = base_query.count() if is_paged_mode else 0
    total_pages = ((total_raw + safe_limit - 1) // safe_limit) if (is_paged_mode and total_raw > 0) else 1

    # Fetch only a bounded SQL page slice instead of scanning hundreds of rows
    records = (
        join_query
        .order_by(AttendanceRecord.punch_time.desc(), AttendanceRecord.id.desc())
        .offset(sql_offset)
        .limit(max(safe_limit * 2 + 5, 40))
        .all()
    )

    teachers_by_bio = {
        t.biometric_id: t.name
        for t in db.query(Teacher)
        .filter(Teacher.institute_id == inst.id, Teacher.biometric_id.isnot(None), Teacher.is_active == True)
        .all()
        if t.biometric_id
    }

    deduped = _deduplicate_punches_by_buffer(records, get_record=lambda row: row[0])
    out = []
    for r in deduped[:safe_limit]:
        rec = r[0]
        student_name = r[1]
        teacher_name = None if student_name else teachers_by_bio.get(rec.student_id)
        display_name = student_name or (f"{teacher_name} (Faculty)" if teacher_name else f"Student #{rec.student_id}")
        out.append({
            "id": rec.id,
            "student_id": rec.student_id,
            "student_name": display_name,
            "is_registered": bool(student_name or teacher_name),
            "role": "student" if student_name else ("faculty" if teacher_name else "unknown"),
            "punch_time": format_punch_time(rec.punch_time),
            "punch_type": rec.punch_type,
            "device_name": rec.device_name,
            "reason": rec.reason,
            "is_early_exit": bool(rec.is_early_exit),
            "notes": rec.notes,
        })

    if is_paged_mode:
        has_next = safe_page < total_pages
        payload = {
            "items": out,
            "pagination": {
                "page": safe_page,
                "limit": safe_limit,
                "total": total_raw,
                "total_pages": total_pages,
                "has_next": has_next,
                "has_prev": safe_page > 1,
            },
        }
        if use_cache:
            cache.set_json(cache_key, payload, ttl_seconds=15.0)
        response.headers["X-Total-Count"] = str(total_raw)
        response.headers["X-Page"] = str(safe_page)
        response.headers["X-Limit"] = str(safe_limit)
        response.headers["X-Total-Pages"] = str(total_pages)
        response.headers["X-Has-Next"] = "true" if has_next else "false"
        return payload if paginated else out

    if use_cache:
        cache.set_json(cache_key, out, ttl_seconds=15.0)
    response.headers["X-Total-Count"] = str(len(out))
    return out


# ---------------------------------------------------------
# Mobile App REST APIs (Multi-Tenant Scoped)
# ---------------------------------------------------------
@app.post("/api/institutes/{institute_code}/auth/login")
def institute_unified_login(
    institute_code: str,
    req: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db)
):
    """
    Unified Login for Teachers and Parents using the same login page.
    Checks if phone belongs to a Teacher, a Student's Parent, or both.
    """
    clean_code = institute_code.lower().strip()
    clean_phone = req.phone.strip()

    inst = db.query(Institute).filter(Institute.code == clean_code).first()
    if not inst:
        raise HTTPException(status_code=404, detail=f"Institute code '{clean_code.upper()}' not found.")

    teachers = (
        db.query(Teacher)
        .filter(Teacher.institute_id == inst.id, Teacher.phone == clean_phone, Teacher.is_active == True)
        .all()
    )

    students = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.parent_phone == clean_phone)
        .all()
    )

    roles = []
    if teachers:
        roles.append("teacher")
    if students:
        roles.append("parent")

    if not roles:
        raise HTTPException(
            status_code=404,
            detail=f"Mobile number '{clean_phone}' is not registered as a Teacher or Parent under {inst.name}."
        )

    # If logging in as a Teacher (primary_role == "teacher"), immediately detach any stale parent push token
    # from this device so the teacher's phone never receives student/parent push notifications.
    if teachers and req.expo_push_token and req.expo_push_token.strip():
        clean_token = req.expo_push_token.strip()
        stale_bindings = db.query(Student).filter(Student.parent_fcm_token == clean_token).all()
        for sb in stale_bindings:
            sb.parent_fcm_token = None
        if stale_bindings:
            db.commit()
            logger.info("Cleared %d stale parent push token(s) on teacher login (%s)", len(stale_bindings), clean_phone)

    if students and not teachers:
        login_now = get_ist_now()
        for s in students:
            s.last_login_at = login_now
        db.commit()

    teacher_data = None
    session_token = None
    if teachers:
        t = next((row for row in teachers if row.is_payroll_admin), teachers[0])
        if t.is_payroll_admin:
            clean_dev_id = (req.device_id or "").strip()
            device_mismatch = bool(t.bound_device_id and clean_dev_id != t.bound_device_id)
            now = get_ist_now()

            has_valid_admin_otp = bool(
                t.pending_otp_code
                and t.pending_otp_expires_at
                and t.pending_otp_expires_at.replace(tzinfo=None) >= now
                and t.pending_otp_device_id is None
            )

            pushed_to_trusted = False
            if t.trusted_push_token and not has_valid_admin_otp:
                otp_code = generate_six_digit_otp()
                t.pending_otp_code = otp_code
                t.pending_otp_expires_at = now + timedelta(minutes=10)
                t.pending_otp_device_id = clean_dev_id or None
                db.commit()
                pushed_to_trusted = send_expo_push_notification(
                    token=t.trusted_push_token,
                    title=f"🔐 Security OTP • {inst.name}",
                    body=(
                        f"Login attempt on {req.device_label or 'another device'}. "
                        f"OTP: {otp_code} (share ONLY if you initiated this login)."
                    ),
                    data={"type": "payroll_admin_otp", "institute_code": inst.code},
                )
            elif not has_valid_admin_otp:
                # Ensure a fresh pending OTP exists only when no Super Admin OTP is currently active
                t.pending_otp_code = generate_six_digit_otp()
                t.pending_otp_expires_at = now + timedelta(minutes=10)
                t.pending_otp_device_id = clean_dev_id or None
                db.commit()

            if device_mismatch:
                hint = (
                    "This phone number is locked to another trusted device. Enter the 6-digit OTP sent to your trusted phone, "
                    "your Google Authenticator TOTP code, or request a one-time OTP from Super Admin."
                    if pushed_to_trusted
                    else "This phone number is locked to another trusted device. Enter your Google Authenticator TOTP code "
                         "or request a one-time recovery OTP from Super Admin."
                )
            else:
                hint = (
                    "Enter the 6-digit OTP sent to your device, your Google Authenticator code, or your Super Admin Security PIN."
                    if pushed_to_trusted
                    else "Enter your Super Admin Security PIN, Google Authenticator TOTP code, or one-time Super Admin OTP."
                )

            return {
                "status": "otp_required",
                "otp_required": True,
                "device_mismatch": device_mismatch,
                "has_bound_device": bool(t.bound_device_id),
                "pushed_to_trusted_device": pushed_to_trusted,
                "delivery_hint": hint,
                "teacher_name": t.name,
                "institute": serialize_institute_meta(inst),
            }

        if not t.is_payroll_admin and req.expo_push_token and req.expo_push_token.strip():
            clean_t_token = req.expo_push_token.strip()
            for other_t in db.query(Teacher).filter(Teacher.trusted_push_token == clean_t_token, Teacher.id != t.id).all():
                other_t.trusted_push_token = None
            t.trusted_push_token = clean_t_token
            db.commit()
            db.refresh(t)

        teacher_data = serialize_teacher_summary(t, inst_code=inst.code, include_admin_docs=bool(t.is_payroll_admin))
        session_token = issue_session_token(
            db,
            institute_id=inst.id,
            teacher=t,
            device_id=(req.device_id or "").strip(),
        )
        set_session_cookie(response, TEACHER_COOKIE_NAME, session_token, request=request)

    student_list = [
        {
            "student_id": s.student_id,
            "name": s.name,
            "grade": s.grade,
            "parent_name": s.parent_name,
            "parent_phone": s.parent_phone,
            "institute_name": inst.name,
            "institute_code": inst.code,
        }
        for s in students
    ]

    return {
        "status": "ok",
        "institute": serialize_institute_meta(inst),
        "roles": roles,
        "primary_role": roles[0],
        "teacher": teacher_data,
        "session_token": session_token,
        "students": student_list,
    }


@app.get("/api/institutes/{institute_code}/parents/{parent_phone}/students")
@app.get("/api/parents/{parent_phone}/students")  # Backward-compatible fallback
def get_parent_students_by_institute(
    parent_phone: str,
    institute_code: Optional[str] = None,
    db: Session = Depends(get_db)
):
    clean_phone = parent_phone.strip()
    
    if institute_code:
        inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
        if not inst:
            raise HTTPException(status_code=404, detail="Invalid Institute Code")
        students = (
            db.query(Student)
            .filter(Student.institute_id == inst.id, Student.parent_phone == clean_phone)
            .all()
        )
    else:
        # Fallback to search all or default institute
        students = db.query(Student).filter(Student.parent_phone == clean_phone).all()
        inst = db.query(Institute).first()

    inst_logo_url = serialize_institute_meta(inst)["logo_url"] if inst else None
    return [
        {
            "student_id": s.student_id,
            "name": s.name,
            "grade": s.grade,
            "institute_name": inst.name if inst else "Coaching Center",
            "institute_code": inst.code if inst else "apex",
            "institute_logo_url": inst_logo_url,
        }
        for s in students
    ]


@app.post("/api/parents/register-token")
def register_parent_token(req: ParentTokenRegister, db: Session = Depends(get_db)):
    clean_code = req.institute_code.lower().strip()
    clean_phone = req.parent_phone.strip()
    clean_token = req.expo_push_token.strip()

    inst = db.query(Institute).filter(Institute.code == clean_code).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Invalid Institute Code")

    # Teachers always log into Teacher Portal — bind push token to Teacher and never to Student
    active_teacher = (
        db.query(Teacher)
        .filter(Teacher.institute_id == inst.id, Teacher.phone == clean_phone, Teacher.is_active == True)
        .first()
    )
    if active_teacher:
        if clean_token:
            for s in db.query(Student).filter(Student.parent_fcm_token == clean_token).all():
                s.parent_fcm_token = None
            for other_t in db.query(Teacher).filter(Teacher.trusted_push_token == clean_token, Teacher.id != active_teacher.id).all():
                other_t.trusted_push_token = None
            active_teacher.trusted_push_token = clean_token
            db.commit()
        return {"status": "ok", "reason": "teacher_account", "updated": 1 if clean_token else 0}

    # Detach this device token from any other parent/institute/teacher first (handles shared devices)
    if clean_token:
        stale_students = (
            db.query(Student)
            .filter(
                Student.parent_fcm_token == clean_token,
                (Student.institute_id != inst.id) | (Student.parent_phone != clean_phone),
            )
            .all()
        )
        for stale in stale_students:
            stale.parent_fcm_token = None
        for stale_t in db.query(Teacher).filter(Teacher.trusted_push_token == clean_token).all():
            stale_t.trusted_push_token = None

    students = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.parent_phone == clean_phone)
        .all()
    )
    for s in students:
        s.parent_fcm_token = clean_token
        if not s.last_login_at:
            s.last_login_at = get_ist_now()
    db.commit()
    return {"status": "ok", "updated": len(students)}


@app.post("/api/parents/unregister-token")
def unregister_parent_token(req: ParentTokenUnregister, db: Session = Depends(get_db)):
    """Clears push token bindings for this device on logout or non-parent login."""
    clean_token = req.expo_push_token.strip()
    if not clean_token:
        return {"status": "ok", "cleared": 0}

    query = db.query(Student).filter(Student.parent_fcm_token == clean_token)
    if req.institute_code:
        inst = db.query(Institute).filter(Institute.code == req.institute_code.lower().strip()).first()
        if inst:
            query = query.filter(Student.institute_id == inst.id)
    if req.parent_phone:
        query = query.filter(Student.parent_phone == req.parent_phone.strip())

    students = query.all()
    for s in students:
        s.parent_fcm_token = None
    cleared_count = len(students)

    if req.clear_teacher:
        for t in db.query(Teacher).filter(Teacher.trusted_push_token == clean_token).all():
            t.trusted_push_token = None
            cleared_count += 1

    db.commit()
    return {"status": "ok", "cleared": cleared_count}


@app.get("/api/institutes/{institute_code}/students/{student_id}/attendance")
def get_student_attendance_history(
    institute_code: str,
    student_id: str,
    response: Response,
    since: Optional[str] = None,
    limit: int = 100,
    page: Optional[int] = Query(default=None, ge=1),
    paginated: bool = Query(default=False),
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Invalid Institute Code")

    safe_limit = max(1, min(limit, 200))
    fetch_cap = safe_limit if page is None and not paginated else 200
    cache_key = f"student_att:{inst.id}:{student_id}:{since or ''}:{fetch_cap}"
    result = cache.get_json(cache_key)
    if result is None:
        query = (
            db.query(AttendanceRecord)
            .filter(AttendanceRecord.institute_id == inst.id, AttendanceRecord.student_id == student_id)
        )

        # Filter records from a specific date onwards (e.g. ?since=2026-11-06)
        cutoff = None
        if since:
            try:
                cutoff = datetime.strptime(since, "%Y-%m-%d")
            except ValueError:
                pass
        if not cutoff and inst.integration_date:
            cutoff = inst.integration_date

        if cutoff:
            query = query.filter(AttendanceRecord.punch_time >= cutoff)

        logs = (
            query
            .order_by(AttendanceRecord.punch_time.desc(), AttendanceRecord.id.desc())
            .limit(max(fetch_cap * 2, 40))
            .all()
        )
        deduped_logs = _deduplicate_punches_by_buffer(logs)
        result = [
            {
                "id": log.id,
                "student_id": log.student_id,
                "punch_time": format_punch_time(log.punch_time),
                "punch_type": log.punch_type,
                "device_name": log.device_name,
                "reason": log.reason,
                "is_early_exit": bool(log.is_early_exit),
                "notes": log.notes,
            }
            for log in deduped_logs[:fetch_cap]
        ]
        cache.set_json(cache_key, result, ttl_seconds=15.0)

    if page is not None or paginated:
        return apply_pagination(result, page=page, limit=safe_limit, paginated=paginated, response=response)
    response.headers["X-Total-Count"] = str(len(result))
    return result


# ---------------------------------------------------------
# Feature 1: Early Exit Logging & Notification
# ---------------------------------------------------------
@app.post("/api/institutes/{institute_code}/early-exit")
def record_early_exit(
    institute_code: str,
    req: EarlyExitRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    student = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.student_id == req.student_id)
        .first()
    )
    if not student:
        raise HTTPException(status_code=404, detail=f"Student #{req.student_id} not found")

    now = get_ist_now()
    record = AttendanceRecord(
        institute_id=inst.id,
        student_id=req.student_id,
        punch_time=now,
        punch_type="EXIT",
        device_name=req.device_name or "Teacher Portal",
        notes=req.notes,
        reason=req.reason,
        is_early_exit=True,
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    _invalidate_punch_caches(inst.id, req.student_id)

    # Send immediate alarm notification strictly to this student's parent
    static_message = "For further information contact the institute."
    departed_at = now.strftime("%I:%M %p")
    title = f"🚨 URGENT EARLY EXIT ALARM • {inst.name}"
    body = (
        f"{student.name} left early at {departed_at}. "
        f"Reason: {req.reason}. {static_message}"
    )

    if student.parent_fcm_token:
        background_tasks.add_task(
            send_expo_push_notification,
            token=student.parent_fcm_token,
            title=title,
            body=body,
            channel_id="early-exit-alarm",
            data={
                "type": "EARLY_EXIT",
                "is_early_exit": True,
                "record_id": record.id,
                "student_id": student.student_id,
                "student_name": student.name,
                "institute_code": inst.code,
                "institute_name": inst.name,
                "institute_phone": inst.contact_phone or "",
                "reason": req.reason,
                "notes": req.notes or "",
                "departed_at": departed_at,
                "punch_time": format_punch_time(record.punch_time),
                "punch_type": "EXIT",
                "static_message": static_message,
                "alarm_duration_ms": 300000,
            },
        )
        logger.info("Early departure alarm push queued for parent of %s (token: %s...)", student.name, student.parent_fcm_token[:25])

    return {
        "status": "ok",
        "message": f"Early exit recorded for {student.name}",
        "record_id": record.id,
        "punch_time": format_punch_time(record.punch_time),
        "reason": record.reason,
    }


# ---------------------------------------------------------
# Feature 2: Declaration of Holiday or Class Change
# ---------------------------------------------------------
@app.get("/api/institutes/{institute_code}/announcements")
def list_announcements(
    institute_code: str,
    response: Response,
    page: Optional[int] = Query(default=None, ge=1),
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    paginated: bool = Query(default=False),
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    cache_key = f"announcements:{inst.id}:all"
    items = cache.get_json(cache_key)
    if items is None:
        announcements = (
            db.query(Announcement)
            .filter(Announcement.institute_id == inst.id)
            .order_by(Announcement.created_at.desc(), Announcement.id.desc())
            .limit(100)
            .all()
        )
        items = [
            {
                "id": a.id,
                "title": a.title,
                "category": a.category,
                "description": a.description,
                "effective_date": a.effective_date,
                "batch_grade": a.batch_grade,
                "created_by": a.created_by,
                "created_at": format_punch_time(a.created_at),
            }
            for a in announcements
        ]
        cache.set_json(cache_key, items, ttl_seconds=25.0)

    return apply_pagination(items, page=page, limit=limit, paginated=paginated, response=response)


@app.post("/api/institutes/{institute_code}/announcements")
def create_announcement(
    institute_code: str,
    req: AnnouncementCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    ann = Announcement(
        institute_id=inst.id,
        title=req.title.strip(),
        category=req.category.strip().upper(),
        description=req.description.strip(),
        effective_date=req.effective_date,
        batch_grade=req.batch_grade or "All",
        created_by=req.created_by or "Teacher",
        created_at=get_ist_now(),
    )
    db.add(ann)
    db.commit()
    db.refresh(ann)
    cache.invalidate_institute(inst.id, "announcements")

    # Gather parent push tokens (scoped to target batch_grade unless 'All')
    target_grade = (ann.batch_grade or "All").strip()
    token_q = db.query(Student.parent_fcm_token).filter(
        Student.institute_id == inst.id,
        Student.parent_fcm_token.isnot(None),
    )
    if target_grade and target_grade.lower() not in ("all", "all classes"):
        token_q = token_q.filter(Student.grade == target_grade)

    valid_tokens = list({s[0] for s in token_q.distinct().all() if is_valid_expo_token(s[0])})

    cat_titles = {
        "HOLIDAY": f"🎉 Holiday Declared • {inst.name}",
        "CLASS_CHANGE": f"⏰ Class Schedule Update • {inst.name}",
        "EXAM": f"📝 Exam Notification • {inst.name}",
        "GENERAL": f"📢 Notice • {inst.name}",
    }
    push_title = cat_titles.get(ann.category, f"📢 Announcement • {inst.name}")
    date_suffix = f" (Effective: {ann.effective_date})" if ann.effective_date else ""
    push_body = f"{ann.title}: {ann.description}{date_suffix}"

    notified = len(valid_tokens)
    if valid_tokens:
        background_tasks.add_task(
            send_expo_push_batch,
            tokens=valid_tokens,
            title=push_title,
            body=push_body,
            data={"type": "ANNOUNCEMENT", "category": ann.category, "id": ann.id},
        )

    return {
        "status": "ok",
        "announcement_id": ann.id,
        "notified_count": notified,
    }


@app.delete("/api/institutes/{institute_code}/announcements/{announcement_id}")
def delete_announcement(
    institute_code: str,
    announcement_id: int,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    ann = db.query(Announcement).filter(Announcement.institute_id == inst.id, Announcement.id == announcement_id).first()
    if not ann:
        raise HTTPException(status_code=404, detail="Announcement not found")

    db.delete(ann)
    db.commit()
    cache.invalidate_institute(inst.id, "announcements")
    return {"status": "ok"}


# ---------------------------------------------------------
# Feature 3: Weekly Timetable (Mon - Sun)
# ---------------------------------------------------------
@app.get("/api/institutes/{institute_code}/timetable")
def get_timetable(
    institute_code: str,
    response: Response,
    day: Optional[str] = None,
    page: Optional[int] = Query(default=None, ge=1),
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    paginated: bool = Query(default=False),
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    day_key = day.strip().lower() if day else "all"
    cache_key = f"timetable:{inst.id}:{day_key}"
    result = cache.get_json(cache_key)
    if result is None:
        q = db.query(TimetableSlot).filter(TimetableSlot.institute_id == inst.id)
        if day:
            q = q.filter(TimetableSlot.day.ilike(day.strip()))

        slots = q.order_by(TimetableSlot.id.asc()).all()

        day_order = {
            "Monday": 1,
            "Tuesday": 2,
            "Wednesday": 3,
            "Thursday": 4,
            "Friday": 5,
            "Saturday": 6,
            "Sunday": 7,
        }

        result = [
            {
                "id": s.id,
                "day": s.day,
                "subject": s.subject,
                "time_slot": s.time_slot,
                "teacher": s.teacher,
                "room": s.room,
                "grade": s.grade,
            }
            for s in slots
        ]
        result.sort(key=lambda x: day_order.get(x["day"], 99))
        cache.set_json(cache_key, result, ttl_seconds=30.0)
    return apply_pagination(result, page=page, limit=limit, paginated=paginated, response=response)


@app.post("/api/institutes/{institute_code}/timetable")
def add_timetable_slot(
    institute_code: str,
    req: TimetableSlotCreate,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    slot = TimetableSlot(
        institute_id=inst.id,
        day=req.day.strip().capitalize(),
        subject=req.subject.strip(),
        time_slot=req.time_slot.strip(),
        teacher=req.teacher,
        room=req.room,
        grade=req.grade or "All",
    )
    db.add(slot)
    db.commit()
    db.refresh(slot)
    cache.invalidate_institute(inst.id, "timetable")
    return {"status": "ok", "slot_id": slot.id}


@app.delete("/api/institutes/{institute_code}/timetable/{slot_id}")
def delete_timetable_slot(
    institute_code: str,
    slot_id: int,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    slot = db.query(TimetableSlot).filter(TimetableSlot.institute_id == inst.id, TimetableSlot.id == slot_id).first()
    if not slot:
        raise HTTPException(status_code=404, detail="Timetable slot not found")

    db.delete(slot)
    db.commit()
    cache.invalidate_institute(inst.id, "timetable")
    return {"status": "ok"}


# ---------------------------------------------------------
# Feature 4 & 5: Tests, Results & Cumulative Tracking
# ---------------------------------------------------------
@app.get("/api/institutes/{institute_code}/tests")
def list_tests(
    institute_code: str,
    response: Response,
    page: Optional[int] = Query(default=None, ge=1),
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    paginated: bool = Query(default=False),
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    cache_key = f"tests:{inst.id}:all"
    out = cache.get_json(cache_key)
    if out is None:
        tests = (
            db.query(Test)
            .filter(Test.institute_id == inst.id)
            .order_by(Test.test_date.desc(), Test.id.desc())
            .all()
        )

        test_ids = [t.id for t in tests]
        stats_by_test: Dict[int, tuple] = {}
        docs_by_test: Dict[int, Dict[str, tuple]] = {}
        if test_ids:
            score_rows = (
                db.query(
                    TestScore.test_id,
                    func.count(TestScore.id),
                    func.avg(TestScore.percentage),
                )
                .filter(TestScore.test_id.in_(test_ids))
                .group_by(TestScore.test_id)
                .all()
            )
            stats_by_test = {
                tid: (cnt, round(float(avg_pct), 1) if avg_pct is not None else None)
                for tid, cnt, avg_pct in score_rows
            }
            doc_rows = (
                db.query(TestDocument.id, TestDocument.test_id, TestDocument.doc_type, TestDocument.filename, TestDocument.content_type)
                .filter(TestDocument.institute_id == inst.id, TestDocument.test_id.in_(test_ids))
                .all()
            )
            for doc_id, tid, dtype, fname, ctype in doc_rows:
                docs_by_test.setdefault(tid, {})[dtype] = (doc_id, fname, ctype)

        out = []
        for t in tests:
            graded_count, avg_score = stats_by_test.get(t.id, (0, None))
            tdocs = docs_by_test.get(t.id, {})
            qp = tdocs.get("QUESTION_PAPER")
            ans = tdocs.get("ANSWER_SHEET")
            out.append({
                "id": t.id,
                "name": t.name,
                "subject": t.subject,
                "test_date": t.test_date.strftime("%Y-%m-%d") if t.test_date else None,
                "max_marks": t.max_marks,
                "grade": t.grade,
                "graded_students_count": graded_count,
                "class_average_pct": avg_score,
                "has_question_paper": bool(qp),
                "question_paper_name": qp[1] if qp else None,
                "question_paper_url": f"/api/institutes/{inst.code}/tests/{t.id}/documents/question_paper?v={qp[0]}" if qp else None,
                "has_answer_sheet": bool(ans),
                "answer_sheet_name": ans[1] if ans else None,
                "answer_sheet_url": f"/api/institutes/{inst.code}/tests/{t.id}/documents/answer_sheet?v={ans[0]}" if ans else None,
            })
        cache.set_json(cache_key, out, ttl_seconds=25.0)
    return apply_pagination(out, page=page, limit=limit, paginated=paginated, response=response)


@app.post("/api/institutes/{institute_code}/tests")
def create_test(
    institute_code: str,
    req: TestCreate,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    test_dt = get_ist_now()
    if req.test_date:
        try:
            test_dt = datetime.strptime(req.test_date[:10], "%Y-%m-%d")
        except Exception:
            pass

    test = Test(
        institute_id=inst.id,
        name=req.name.strip(),
        subject=req.subject.strip(),
        test_date=test_dt,
        max_marks=req.max_marks or 100,
        grade=req.grade or "All",
    )
    db.add(test)
    db.commit()
    db.refresh(test)
    cache.invalidate_institute(inst.id, "tests")
    return {"status": "ok", "test_id": test.id}


@app.put("/api/institutes/{institute_code}/tests/{test_id}")
def update_test(
    institute_code: str,
    test_id: int,
    req: TestUpdate,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    test = db.query(Test).filter(Test.institute_id == inst.id, Test.id == test_id).first()
    if not test:
        raise HTTPException(status_code=404, detail="Test not found")

    if req.name is not None and req.name.strip():
        test.name = req.name.strip()
    if req.subject is not None and req.subject.strip():
        test.subject = req.subject.strip()
    if req.grade is not None:
        test.grade = req.grade.strip() or "All"
    if req.test_date is not None and req.test_date.strip():
        try:
            test.test_date = datetime.strptime(req.test_date.strip()[:10], "%Y-%m-%d")
        except Exception:
            pass

    max_marks_changed = False
    if req.max_marks is not None and req.max_marks > 0 and req.max_marks != test.max_marks:
        test.max_marks = req.max_marks
        max_marks_changed = True

    if max_marks_changed:
        scores = db.query(TestScore).filter(TestScore.test_id == test.id).all()
        for sc in scores:
            sc.percentage = round((sc.marks_obtained / test.max_marks) * 100) if test.max_marks > 0 else 0

    db.commit()
    db.refresh(test)
    cache.invalidate_institute(inst.id, "tests")
    return {
        "status": "ok",
        "test": {
            "id": test.id,
            "name": test.name,
            "subject": test.subject,
            "test_date": test.test_date.strftime("%Y-%m-%d") if test.test_date else None,
            "max_marks": test.max_marks,
            "grade": test.grade,
        },
    }


@app.delete("/api/institutes/{institute_code}/tests/{test_id}")
def delete_test(
    institute_code: str,
    test_id: int,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    test = db.query(Test).filter(Test.institute_id == inst.id, Test.id == test_id).first()
    if not test:
        raise HTTPException(status_code=404, detail="Test not found")

    for d in db.query(TestDocument).filter(TestDocument.test_id == test.id).all():
        if d.file_storage_key:
            storage.delete_blob(d.file_storage_key)
    db.query(TestScore).filter(TestScore.test_id == test.id).delete()
    db.query(TestDocument).filter(TestDocument.test_id == test.id).delete()
    db.delete(test)
    db.commit()
    cache.invalidate_institute(inst.id, "tests")
    return {"status": "ok"}


MAX_DOC_UPLOAD_BYTES = 8 * 1024 * 1024  # 8 MB


def _detect_upload_mime(raw_bytes: bytes, hinted_type: Optional[str] = None, filename: str = "") -> Optional[str]:
    if raw_bytes.startswith(b"%PDF-"):
        return "application/pdf"
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return "image/webp"
    allowed = ("application/pdf", "image/jpeg", "image/jpg", "image/png", "image/webp")
    low_hint = (hinted_type or "").split(";")[0].strip().lower()
    if low_hint in allowed:
        return "image/jpeg" if low_hint == "image/jpg" else low_hint
    ext = (filename or "").lower().rsplit(".", 1)[-1] if "." in (filename or "") else ""
    ext_map = {"pdf": "application/pdf", "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp"}
    return ext_map.get(ext)


def _optimize_upload_if_image(raw_bytes: bytes, mime: str, filename: str) -> tuple[bytes, str, str]:
    """Compress uploaded raster images to compact WebP and shrink uploaded PDFs cleanly."""
    if mime in ("image/jpeg", "image/png", "image/webp"):
        try:
            opt_bytes, opt_mime = optimize_image_to_webp(raw_bytes, max_dim=1400, quality=64)
            base_name = filename.rsplit(".", 1)[0] if "." in filename else filename
            return opt_bytes, opt_mime, f"{base_name}.webp"
        except Exception:
            pass
    elif mime == "application/pdf":
        try:
            opt_pdf = compress_pdf_bytes(raw_bytes, max_image_dim=1300, image_quality=52)
            return opt_pdf, mime, filename
        except Exception:
            pass
    return raw_bytes, mime, filename


def _decode_base64_upload(b64_str: str, hinted_mime: Optional[str] = None, filename: str = "document"):
    clean_b64 = b64_str.strip()
    if clean_b64.startswith("data:") and ";base64," in clean_b64:
        header_part, clean_b64 = clean_b64.split(";base64,", 1)
        hinted_mime = hinted_mime or header_part.replace("data:", "").strip()
    try:
        raw_bytes = base64.b64decode(clean_b64, validate=False)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 document payload.") from exc
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw_bytes) > MAX_DOC_UPLOAD_BYTES:
        raise HTTPException(status_code=400, detail="File size must be under 8 MB.")
    mime = _detect_upload_mime(raw_bytes, hinted_mime, filename)
    if not mime:
        raise HTTPException(status_code=400, detail="Only PDF, JPG, PNG, or WEBP files are supported.")
    opt_bytes, opt_mime, _ = _optimize_upload_if_image(raw_bytes, mime, filename)
    return opt_bytes, opt_mime


async def _parse_request_upload(request: Request, default_filename: str = "document"):
    ct = request.headers.get("content-type", "")
    filename = default_filename
    hinted_mime: Optional[str] = None
    uploaded_by: Optional[str] = None

    if "multipart/form-data" in ct:
        form = await request.form()
        up = form.get("file") or form.get("document") or form.get("image")
        if up is None or not hasattr(up, "read"):
            raise HTTPException(status_code=400, detail="Please attach a PDF or image file.")
        raw_bytes = await up.read()
        filename = str(getattr(up, "filename", None) or form.get("filename") or default_filename).strip()
        hinted_mime = getattr(up, "content_type", None)
        uploaded_by = str(form.get("uploaded_by") or "").strip() or None
        if not raw_bytes:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
        if len(raw_bytes) > MAX_DOC_UPLOAD_BYTES:
            raise HTTPException(status_code=400, detail="File size must be under 8 MB.")
        mime = _detect_upload_mime(raw_bytes, hinted_mime, filename)
        if not mime:
            raise HTTPException(status_code=400, detail="Only PDF, JPG, PNG, or WEBP files are supported.")
        opt_bytes, opt_mime, opt_name = _optimize_upload_if_image(raw_bytes, mime, filename)
        return opt_bytes, opt_mime, opt_name, uploaded_by

    try:
        body = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid upload request payload.") from exc
    b64 = str(body.get("file_base64") or body.get("image_base64") or "").strip()
    if not b64:
        raise HTTPException(status_code=400, detail="file_base64 or multipart file is required.")
    filename = str(body.get("filename") or default_filename).strip()
    uploaded_by = str(body.get("uploaded_by") or "").strip() or None
    raw_bytes, mime = _decode_base64_upload(b64, body.get("content_type"), filename)
    opt_name = (filename.rsplit(".", 1)[0] + ".webp") if mime == "image/webp" else filename
    return raw_bytes, mime, opt_name, uploaded_by


def _normalize_test_doc_type(raw_type: str) -> str:
    clean = (raw_type or "").strip().lower().replace("-", "_")
    if clean in ("question_paper", "question", "qp"):
        return "QUESTION_PAPER"
    if clean in ("answer_sheet", "answersheet", "answer_key", "answer", "as"):
        return "ANSWER_SHEET"
    raise HTTPException(status_code=400, detail="doc_type must be question_paper or answer_sheet.")


@app.post("/api/institutes/{institute_code}/tests/{test_id}/documents/{doc_type}")
async def upload_test_document(
    institute_code: str,
    test_id: int,
    doc_type: str,
    request: Request,
    db: Session = Depends(get_db),
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")
    test = db.query(Test).filter(Test.institute_id == inst.id, Test.id == test_id).first()
    if not test:
        raise HTTPException(status_code=404, detail="Test not found")

    norm_type = _normalize_test_doc_type(doc_type)
    default_name = f"{test.name}_{norm_type.lower()}"
    raw_bytes, mime, filename, uploaded_by = await _parse_request_upload(request, default_filename=default_name)
    stored_bytes = pack_stored_document(raw_bytes)

    existing_docs = (
        db.query(TestDocument)
        .filter(
            TestDocument.institute_id == inst.id,
            TestDocument.test_id == test.id,
            TestDocument.doc_type == norm_type,
        )
        .all()
    )
    for old_doc in existing_docs:
        if old_doc.file_storage_key:
            storage.delete_blob(old_doc.file_storage_key)
    db.query(TestDocument).filter(
        TestDocument.institute_id == inst.id,
        TestDocument.test_id == test.id,
        TestDocument.doc_type == norm_type,
    ).delete()

    obj_key = storage.build_object_key(inst.code, "test_docs", f"{test.id}_{norm_type.lower()}", filename)
    stored_key, pg_bytes = storage.store_blob(obj_key, stored_bytes, content_type=mime)

    doc = TestDocument(
        institute_id=inst.id,
        test_id=test.id,
        doc_type=norm_type,
        filename=filename,
        content_type=mime,
        file_data=pg_bytes,
        file_storage_key=stored_key,
        uploaded_by=uploaded_by or "Faculty",
        created_at=get_ist_now(),
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    cache.invalidate_institute(inst.id, "tests")

    url_slug = "question_paper" if norm_type == "QUESTION_PAPER" else "answer_sheet"
    return {
        "status": "ok",
        "doc_id": doc.id,
        "doc_type": norm_type,
        "filename": doc.filename,
        "content_type": doc.content_type,
        "stored_bytes": len(stored_bytes),
        "storage_key": stored_key,
        "url": f"/api/institutes/{inst.code}/tests/{test.id}/documents/{url_slug}?v={doc.id}",
    }


@app.get("/api/institutes/{institute_code}/tests/{test_id}/documents/{doc_type}")
def download_test_document(
    institute_code: str,
    test_id: int,
    doc_type: str,
    request: Request,
    db: Session = Depends(get_db),
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")
    norm_type = _normalize_test_doc_type(doc_type)
    doc = (
        db.query(TestDocument)
        .filter(
            TestDocument.institute_id == inst.id,
            TestDocument.test_id == test_id,
            TestDocument.doc_type == norm_type,
        )
        .order_by(TestDocument.id.desc())
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Test document not uploaded yet")
    raw_stored = storage.load_blob(doc.file_storage_key, doc.file_data)
    if not raw_stored:
        raise HTTPException(status_code=404, detail="Test document not uploaded yet")
    etag = compute_doc_etag(doc.id, raw_stored)
    cache_hdr = "public, max-age=86400, stale-while-revalidate=604800"
    if_none_match = (request.headers.get("if-none-match") or "").strip()
    if if_none_match and etag in if_none_match:
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": cache_hdr})

    cd_header = build_content_disposition("inline", doc.filename, fallback=f"{norm_type.lower()}.pdf")
    plain_bytes, gz_bytes = unpack_stored_document(raw_stored)
    accepts_gzip = "gzip" in (request.headers.get("accept-encoding") or "").lower()
    if gz_bytes is not None and accepts_gzip:
        return Response(
            content=gz_bytes,
            media_type=doc.content_type or "application/pdf",
            headers={
                "Content-Encoding": "gzip",
                "Vary": "Accept-Encoding",
                "ETag": etag,
                "Content-Disposition": cd_header,
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": cache_hdr,
            },
        )
    return Response(
        content=plain_bytes,
        media_type=doc.content_type or "application/pdf",
        headers={
            "ETag": etag,
            "Content-Disposition": cd_header,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": cache_hdr,
        },
    )


@app.delete("/api/institutes/{institute_code}/tests/{test_id}/documents/{doc_type}")
def delete_test_document(
    institute_code: str,
    test_id: int,
    doc_type: str,
    db: Session = Depends(get_db),
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")
    norm_type = _normalize_test_doc_type(doc_type)
    for d in db.query(TestDocument).filter(
        TestDocument.institute_id == inst.id,
        TestDocument.test_id == test_id,
        TestDocument.doc_type == norm_type,
    ).all():
        if d.file_storage_key:
            storage.delete_blob(d.file_storage_key)
    deleted = (
        db.query(TestDocument)
        .filter(
            TestDocument.institute_id == inst.id,
            TestDocument.test_id == test_id,
            TestDocument.doc_type == norm_type,
        )
        .delete()
    )
    db.commit()
    cache.invalidate_institute(inst.id, "tests")
    return {"status": "ok", "deleted": deleted}


@app.get("/api/institutes/{institute_code}/tests/{test_id}/scores")
def get_test_scores(
    institute_code: str,
    test_id: int,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    test = db.query(Test).filter(Test.institute_id == inst.id, Test.id == test_id).first()
    if not test:
        raise HTTPException(status_code=404, detail="Test not found")

    scores = (
        db.query(TestScore, Student.name)
        .outerjoin(
            Student,
            (TestScore.student_id == Student.student_id) & (Student.institute_id == inst.id),
        )
        .filter(TestScore.test_id == test_id)
        .all()
    )

    return {
        "test": {
            "id": test.id,
            "name": test.name,
            "subject": test.subject,
            "max_marks": test.max_marks,
            "test_date": test.test_date.strftime("%Y-%m-%d") if test.test_date else None,
        },
        "scores": [
            {
                "id": sc[0].id,
                "student_id": sc[0].student_id,
                "student_name": sc[1] or f"Student #{sc[0].student_id}",
                "marks_obtained": sc[0].marks_obtained,
                "percentage": sc[0].percentage,
                "remarks": sc[0].remarks,
            }
            for sc in scores
        ],
    }


@app.post("/api/institutes/{institute_code}/tests/{test_id}/scores")
def submit_test_scores(
    institute_code: str,
    test_id: int,
    req: TestScoresSubmit,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    test = db.query(Test).filter(Test.institute_id == inst.id, Test.id == test_id).first()
    if not test:
        raise HTTPException(status_code=404, detail="Test not found")

    submitted_ids = list({item.student_id for item in req.scores if item.student_id})
    students_by_id: Dict[str, Student] = {}
    existing_by_id: Dict[str, TestScore] = {}
    if submitted_ids:
        students_by_id = {
            s.student_id: s
            for s in db.query(Student)
            .filter(Student.institute_id == inst.id, Student.student_id.in_(submitted_ids))
            .all()
        }
        existing_by_id = {
            sc.student_id: sc
            for sc in db.query(TestScore)
            .filter(TestScore.test_id == test.id, TestScore.student_id.in_(submitted_ids))
            .all()
        }

    saved_count = 0
    push_messages: List[Dict[str, Any]] = []

    for item in req.scores:
        student = students_by_id.get(item.student_id)
        pct = round((item.marks_obtained / test.max_marks) * 100) if test.max_marks > 0 else 0

        existing = existing_by_id.get(item.student_id)
        if existing:
            existing.marks_obtained = item.marks_obtained
            existing.percentage = pct
            existing.remarks = item.remarks
        else:
            new_score = TestScore(
                test_id=test.id,
                student_id=item.student_id,
                marks_obtained=item.marks_obtained,
                percentage=pct,
                remarks=item.remarks,
            )
            db.add(new_score)
            existing_by_id[item.student_id] = new_score
        saved_count += 1

        if student and is_valid_expo_token(student.parent_fcm_token):
            title = f"📝 Test Score: {test.name}"
            body = f"{student.name} scored {item.marks_obtained}/{test.max_marks} ({pct}%) in {test.subject}."
            if item.remarks:
                body += f" Note: {item.remarks}"
            push_messages.append(
                build_expo_message(
                    token=student.parent_fcm_token,
                    title=title,
                    body=body,
                    data={
                        "type": "TEST_RESULT",
                        "test_id": test.id,
                        "student_id": item.student_id,
                        "percentage": pct,
                    },
                )
            )

    db.commit()
    cache.invalidate_institute(inst.id, "tests")
    if push_messages:
        background_tasks.add_task(send_expo_push_messages, push_messages)

    return {
        "status": "ok",
        "saved_scores": saved_count,
        "notified_parents": len(push_messages),
    }


@app.delete("/api/institutes/{institute_code}/tests/{test_id}/scores/{student_id}")
def delete_test_score(
    institute_code: str,
    test_id: int,
    student_id: str,
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    test = db.query(Test).filter(Test.institute_id == inst.id, Test.id == test_id).first()
    if not test:
        raise HTTPException(status_code=404, detail="Test not found")

    score = (
        db.query(TestScore)
        .filter(TestScore.test_id == test.id, TestScore.student_id == student_id)
        .first()
    )
    if not score:
        raise HTTPException(status_code=404, detail="Test score not found")

    db.delete(score)
    db.commit()
    cache.invalidate_institute(inst.id, "tests")
    return {"status": "ok"}


@app.get("/api/institutes/{institute_code}/students/{student_id}/tests")
def get_student_tests_cumulative(
    institute_code: str,
    student_id: str,
    db: Session = Depends(get_db)
):
    """
    Cumulative Tracking of Results from Test 1 -> Test 2 -> Test 3 ...
    Computes delta progress, trends, averages, and best scores.
    """
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    student = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.student_id == student_id)
        .first()
    )
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    scores = (
        db.query(TestScore, Test)
        .join(Test, TestScore.test_id == Test.id)
        .filter(Test.institute_id == inst.id, TestScore.student_id == student_id)
        .order_by(Test.test_date.asc(), Test.id.asc())
        .all()
    )

    cum_test_ids = [t.id for _, t in scores]
    cum_docs_by_test: Dict[int, Dict[str, tuple]] = {}
    if cum_test_ids:
        for doc_id, tid, dtype, fname in (
            db.query(TestDocument.id, TestDocument.test_id, TestDocument.doc_type, TestDocument.filename)
            .filter(TestDocument.institute_id == inst.id, TestDocument.test_id.in_(cum_test_ids))
            .all()
        ):
            cum_docs_by_test.setdefault(tid, {})[dtype] = (doc_id, fname)

    timeline = []
    prev_pct = None
    baseline_pct = None
    total_pct = 0

    for idx, (score, test) in enumerate(scores):
        if baseline_pct is None:
            baseline_pct = score.percentage

        delta_prev = (score.percentage - prev_pct) if prev_pct is not None else 0
        delta_baseline = score.percentage - baseline_pct
        prev_pct = score.percentage
        total_pct += score.percentage
        tdocs = cum_docs_by_test.get(test.id, {})
        qp = tdocs.get("QUESTION_PAPER")
        ans = tdocs.get("ANSWER_SHEET")

        timeline.append({
            "test_id": test.id,
            "test_name": test.name,
            "subject": test.subject,
            "test_date": test.test_date.strftime("%Y-%m-%d") if test.test_date else None,
            "max_marks": test.max_marks,
            "marks_obtained": score.marks_obtained,
            "percentage": score.percentage,
            "remarks": score.remarks,
            "delta_from_previous": delta_prev,
            "delta_from_baseline": delta_baseline,
            "test_index": idx + 1,
            "has_question_paper": bool(qp),
            "question_paper_url": f"/api/institutes/{inst.code}/tests/{test.id}/documents/question_paper?v={qp[0]}" if qp else None,
            "has_answer_sheet": bool(ans),
            "answer_sheet_url": f"/api/institutes/{inst.code}/tests/{test.id}/documents/answer_sheet?v={ans[0]}" if ans else None,
        })

    count = len(timeline)
    avg_pct = round(total_pct / count, 1) if count > 0 else 0
    highest_pct = max([t["percentage"] for t in timeline]) if count > 0 else 0
    lowest_pct = min([t["percentage"] for t in timeline]) if count > 0 else 0
    overall_improvement = (timeline[-1]["percentage"] - timeline[0]["percentage"]) if count > 1 else 0

    if overall_improvement > 0:
        trend = "IMPROVING"
    elif overall_improvement < 0:
        trend = "DECLINING"
    else:
        trend = "CONSISTENT"

    return {
        "student_id": student.student_id,
        "student_name": student.name,
        "grade": student.grade,
        "total_tests": count,
        "average_percentage": avg_pct,
        "highest_percentage": highest_pct,
        "lowest_percentage": lowest_pct,
        "overall_improvement": overall_improvement,
        "trend": trend,
        "timeline": timeline,
    }


# ---------------------------------------------------------
# Teachers Management
# ---------------------------------------------------------
@app.get("/api/institutes/{institute_code}/teachers")
def list_teachers(
    institute_code: str,
    response: Response,
    page: Optional[int] = Query(default=None, ge=1),
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    paginated: bool = Query(default=False),
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    teacher_session: Optional[str] = Cookie(default=None),
    x_super_admin_token: Optional[str] = Header(default=None, alias="X-Super-Admin-Token"),
    sa_session: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")
    admin_visible = is_admin_caller(
        db,
        inst.id,
        x_teacher_token=x_teacher_token or teacher_session,
        x_super_admin_token=x_super_admin_token or sa_session,
    )
    cache_key = f"teachers:{inst.id}:{'admin' if admin_visible else 'public'}"
    items = cache.get_json(cache_key)
    if items is None:
        teachers = db.query(Teacher).filter(Teacher.institute_id == inst.id).order_by(Teacher.id.asc()).all()
        cur_year = get_ist_now().year
        leave_rows = (
            db.query(TeacherLeave)
            .filter(TeacherLeave.institute_id == inst.id, TeacherLeave.leave_year == cur_year)
            .order_by(TeacherLeave.start_date.desc(), TeacherLeave.id.desc())
            .all()
        )
        leave_by_tid: Dict[int, Dict[str, Any]] = {}
        for lv in leave_rows:
            bucket = leave_by_tid.setdefault(
                lv.teacher_id,
                {
                    "year": cur_year,
                    "pending_count": 0,
                    "approved_count": 0,
                    "approved_days": 0.0,
                    "latest_pending": None,
                    "last_taken": None,
                },
            )
            st = (lv.status or "pending").lower()
            if st == "pending":
                bucket["pending_count"] += 1
                if bucket["latest_pending"] is None:
                    bucket["latest_pending"] = {
                        "id": lv.id,
                        "start_date": lv.start_date,
                        "end_date": lv.end_date,
                        "leave_days": float(lv.leave_days or 1.0),
                        "leave_type": lv.leave_type or "Casual",
                        "reason": lv.reason or "",
                    }
            elif st == "approved":
                bucket["approved_count"] += 1
                bucket["approved_days"] = round(bucket["approved_days"] + float(lv.leave_days or 0.0), 1)
                if bucket["last_taken"] is None:
                    bucket["last_taken"] = {
                        "start_date": lv.start_date,
                        "end_date": lv.end_date,
                        "leave_days": float(lv.leave_days or 1.0),
                        "leave_type": lv.leave_type or "Casual",
                    }
        items = []
        for t in teachers:
            row = serialize_teacher_summary(t, inst_code=inst.code, include_admin_docs=admin_visible)
            row["leave_summary"] = leave_by_tid.get(
                t.id,
                {
                    "year": cur_year,
                    "pending_count": 0,
                    "approved_count": 0,
                    "approved_days": 0.0,
                    "latest_pending": None,
                    "last_taken": None,
                },
            )
            items.append(row)
        cache.set_json(cache_key, items, ttl_seconds=25.0)
    return apply_pagination(items, page=page, limit=limit, paginated=paginated, response=response)


def _validate_teacher_biometric_id(
    db: Session, institute_id: int, raw_bio_id: Optional[str], exclude_teacher_id: Optional[int] = None
) -> Optional[str]:
    clean_bio = (raw_bio_id or "").strip()
    if not clean_bio:
        return None
    dup_q = db.query(Teacher).filter(
        Teacher.institute_id == institute_id,
        Teacher.biometric_id == clean_bio,
        Teacher.is_active == True,
    )
    if exclude_teacher_id is not None:
        dup_q = dup_q.filter(Teacher.id != exclude_teacher_id)
    if dup_q.first():
        raise HTTPException(status_code=400, detail=f"Biometric ID '{clean_bio}' is already assigned to another faculty member.")
    if db.query(Student).filter(Student.institute_id == institute_id, Student.student_id == clean_bio).first():
        raise HTTPException(status_code=400, detail=f"Biometric ID '{clean_bio}' is already registered to a student.")
    return clean_bio


@app.post("/api/institutes/{institute_code}/teachers")
def add_teacher(
    institute_code: str,
    req: TeacherCreate,
    admin_teacher: Teacher = Depends(require_payroll_admin_session),
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    clean_phone = req.phone.strip()
    existing = (
        db.query(Teacher)
        .filter(Teacher.institute_id == inst.id, Teacher.phone == clean_phone)
        .first()
    )
    if existing:
        raise HTTPException(status_code=400, detail="A faculty member with this mobile number already exists.")

    clean_bio = _validate_teacher_biometric_id(db, inst.id, req.biometric_id)

    doc_bytes = None
    doc_mime = None
    doc_name = None
    if req.address_doc_base64 and req.address_doc_base64.strip():
        doc_bytes, doc_mime = _decode_base64_upload(
            req.address_doc_base64,
            req.address_doc_mime,
            req.address_doc_name or "address_proof",
        )
        doc_name = (req.address_doc_name or "address_proof").strip()

    doc_storage_key = None
    doc_pg_bytes = None
    if doc_bytes:
        packed_doc = pack_stored_document(doc_bytes)
        obj_key = storage.build_object_key(inst.code, "faculty_docs", clean_phone, doc_name or "address_proof")
        doc_storage_key, doc_pg_bytes = storage.store_blob(obj_key, packed_doc, content_type=doc_mime or "application/octet-stream")

    teacher = Teacher(
        institute_id=inst.id,
        name=req.name.strip(),
        phone=clean_phone,
        subject=req.subject.strip() if req.subject else None,
        biometric_id=clean_bio,
        address=req.address.strip() if req.address else None,
        address_doc_name=doc_name,
        address_doc_mime=doc_mime,
        address_doc_data=doc_pg_bytes if doc_pg_bytes else None,
        address_doc_storage_key=doc_storage_key,
        basic_salary=round(max(0.0, float(req.basic_salary or 0.0)), 2),
        hra=round(max(0.0, float(req.hra or 0.0)), 2),
        other_allowances=round(max(0.0, float(req.other_allowances or 0.0)), 2),
        tds_deduction=round(max(0.0, float(req.tds_deduction or 0.0)), 2),
        other_deductions=round(max(0.0, float(req.other_deductions or 0.0)), 2),
        can_access_billing=bool(req.can_access_billing),
        can_access_enquiries=bool(req.can_access_enquiries),
        can_access_expenses=bool(req.can_access_expenses),
    )
    db.add(teacher)
    db.commit()
    db.refresh(teacher)
    cache.invalidate_institute(inst.id, "teachers")
    cache.invalidate_institute(inst.id, "recent_punches")
    return {"status": "ok", "teacher_id": teacher.id, "teacher": serialize_teacher_summary(teacher, inst_code=inst.code, include_admin_docs=True)}


@app.put("/api/institutes/{institute_code}/teachers/{teacher_id}")
def update_teacher(
    institute_code: str,
    teacher_id: int,
    req: TeacherUpdate,
    admin_teacher: Teacher = Depends(require_payroll_admin_session),
    db: Session = Depends(get_db),
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    teacher = db.query(Teacher).filter(Teacher.institute_id == inst.id, Teacher.id == teacher_id).first()
    if not teacher:
        raise HTTPException(status_code=404, detail="Faculty member not found")

    if req.name is not None and req.name.strip():
        teacher.name = req.name.strip()
    if req.phone is not None and req.phone.strip():
        clean_phone = req.phone.strip()
        dup = (
            db.query(Teacher)
            .filter(Teacher.institute_id == inst.id, Teacher.phone == clean_phone, Teacher.id != teacher.id)
            .first()
        )
        if dup:
            raise HTTPException(status_code=400, detail="Another faculty member uses this mobile number.")
        teacher.phone = clean_phone
    if req.subject is not None:
        teacher.subject = req.subject.strip() or None
    if req.biometric_id is not None:
        teacher.biometric_id = _validate_teacher_biometric_id(db, inst.id, req.biometric_id, exclude_teacher_id=teacher.id)
    if req.address is not None:
        teacher.address = req.address.strip() or None
    if req.basic_salary is not None:
        teacher.basic_salary = round(max(0.0, float(req.basic_salary)), 2)
    if req.hra is not None:
        teacher.hra = round(max(0.0, float(req.hra)), 2)
    if req.other_allowances is not None:
        teacher.other_allowances = round(max(0.0, float(req.other_allowances)), 2)
    if req.tds_deduction is not None:
        teacher.tds_deduction = round(max(0.0, float(req.tds_deduction)), 2)
    if req.other_deductions is not None:
        teacher.other_deductions = round(max(0.0, float(req.other_deductions)), 2)
    if req.can_access_billing is not None:
        teacher.can_access_billing = bool(req.can_access_billing)
    if req.can_access_enquiries is not None:
        teacher.can_access_enquiries = bool(req.can_access_enquiries)
    if req.can_access_expenses is not None:
        teacher.can_access_expenses = bool(req.can_access_expenses)

    if req.address_doc_base64 and req.address_doc_base64.strip():
        doc_bytes, doc_mime = _decode_base64_upload(
            req.address_doc_base64,
            req.address_doc_mime,
            req.address_doc_name or "address_proof",
        )
        if teacher.address_doc_storage_key:
            storage.delete_blob(teacher.address_doc_storage_key)
        packed_doc = pack_stored_document(doc_bytes)
        doc_name_clean = (req.address_doc_name or "address_proof").strip()
        obj_key = storage.build_object_key(inst.code, "faculty_docs", teacher.id, doc_name_clean)
        doc_key, doc_pg = storage.store_blob(obj_key, packed_doc, content_type=doc_mime or "application/octet-stream")
        teacher.address_doc_data = doc_pg if doc_pg else None
        teacher.address_doc_storage_key = doc_key
        teacher.address_doc_mime = doc_mime
        teacher.address_doc_name = doc_name_clean

    db.commit()
    db.refresh(teacher)
    cache.invalidate_institute(inst.id, "teachers")
    cache.invalidate_institute(inst.id, "recent_punches")
    return {"status": "ok", "teacher": serialize_teacher_summary(teacher, inst_code=inst.code, include_admin_docs=True)}


@app.post("/api/institutes/{institute_code}/teachers/{teacher_id}/address-doc")
async def upload_teacher_address_doc(
    institute_code: str,
    teacher_id: int,
    request: Request,
    admin_teacher: Teacher = Depends(require_payroll_admin_session),
    db: Session = Depends(get_db),
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")
    teacher = db.query(Teacher).filter(Teacher.institute_id == inst.id, Teacher.id == teacher_id).first()
    if not teacher:
        raise HTTPException(status_code=404, detail="Faculty member not found")
    raw_bytes, mime, filename, _ = await _parse_request_upload(request, default_filename=f"faculty_{teacher.id}_address")
    if teacher.address_doc_storage_key:
        storage.delete_blob(teacher.address_doc_storage_key)
    packed_doc = pack_stored_document(raw_bytes)
    obj_key = storage.build_object_key(inst.code, "faculty_docs", teacher.id, filename)
    doc_key, doc_pg = storage.store_blob(obj_key, packed_doc, content_type=mime or "application/octet-stream")
    teacher.address_doc_data = doc_pg if doc_pg else None
    teacher.address_doc_storage_key = doc_key
    teacher.address_doc_mime = mime
    teacher.address_doc_name = filename
    db.commit()
    db.refresh(teacher)
    cache.invalidate_institute(inst.id, "teachers")
    return {"status": "ok", "teacher": serialize_teacher_summary(teacher, inst_code=inst.code, include_admin_docs=True)}


@app.get("/api/institutes/{institute_code}/teachers/{teacher_id}/address-doc")
def download_teacher_address_doc(
    institute_code: str,
    teacher_id: int,
    token: Optional[str] = Query(default=None),
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    teacher_session: Optional[str] = Cookie(default=None),
    x_super_admin_token: Optional[str] = Header(default=None, alias="X-Super-Admin-Token"),
    sa_session: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    t_tok = x_teacher_token or teacher_session
    sa_tok = x_super_admin_token or sa_session
    if not (t_tok or sa_tok or token):
        raise HTTPException(status_code=401, detail="Admin authentication required to view identification proof.")
    if not is_admin_caller(
        db,
        inst.id,
        x_teacher_token=t_tok,
        x_super_admin_token=sa_tok,
        query_token=token,
    ):
        raise HTTPException(status_code=403, detail="Identification proof is restricted to Admin only.")

    teacher = db.query(Teacher).filter(Teacher.institute_id == inst.id, Teacher.id == teacher_id).first()
    if not teacher:
        raise HTTPException(status_code=404, detail="Faculty address document not uploaded")
    raw_stored = storage.load_blob(teacher.address_doc_storage_key, teacher.address_doc_data)
    if not raw_stored:
        raise HTTPException(status_code=404, detail="Faculty address document not uploaded")
    cd_header = build_content_disposition("inline", teacher.address_doc_name, fallback="address_proof.pdf")
    plain_doc, _ = unpack_stored_document(raw_stored)
    return Response(
        content=plain_doc,
        media_type=teacher.address_doc_mime or "application/pdf",
        headers={
            "Content-Disposition": cd_header,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        },
    )


@app.delete("/api/institutes/{institute_code}/teachers/{teacher_id}")
def delete_teacher(
    institute_code: str,
    teacher_id: int,
    admin_teacher: Teacher = Depends(require_payroll_admin_session),
    db: Session = Depends(get_db)
):
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    teacher = db.query(Teacher).filter(Teacher.institute_id == inst.id, Teacher.id == teacher_id).first()
    if not teacher:
        raise HTTPException(status_code=404, detail="Faculty member not found")
    if teacher.is_payroll_admin:
        raise HTTPException(
            status_code=403,
            detail="Cannot delete the Super Admin-assigned Payroll Teacher here. Reassign them from Super Admin first.",
        )

    if teacher.address_doc_storage_key:
        storage.delete_blob(teacher.address_doc_storage_key)
    db.query(TeacherLeave).filter(TeacherLeave.institute_id == inst.id, TeacherLeave.teacher_id == teacher.id).delete()
    db.delete(teacher)
    db.commit()
    cache.invalidate_institute(inst.id, "teachers")
    cache.invalidate_institute(inst.id, "recent_punches")
    return {"status": "ok"}


@app.get("/ping", response_class=PlainTextResponse)
@app.head("/ping")
@app.head("/")
@app.head("/health")
def ping():
    """Ultra-lightweight 4-byte ping endpoint for uptime monitors and keep-alive cron jobs."""
    trigger_fee_reminders_throttled()
    task_queue.enqueue(backup_manager.run_rolling_backup_if_due)
    return "pong"


@app.get("/health")
def health():
    trigger_fee_reminders_throttled()
    lat = latency_monitor.summary()
    return {
        "status": "online",
        "mode": "multi-tenant",
        "stateless": True,
        "time": format_punch_time(get_ist_now()),
        "timezone": "Asia/Kolkata (IST +05:30)",
        "latency_p95_ms": lat.get("overall_p95_ms", 0.0),
        "cache": cache.stats(),
        "storage": storage.stats(),
        "circuit_breaker": expo_push_breaker.stats(),
        "queue": task_queue.stats(),
    }


if __name__ == "__main__":
    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, reload=True)
