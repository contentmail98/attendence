"""Multi-Tenant Course Billing, Super Admin-Protected Faculty Payslips, and Expense APIs."""

from __future__ import annotations

import base64
import hashlib
import logging
import threading
import time
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, BackgroundTasks, Cookie, Depends, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session, selectinload

from cache_backend import cache, apply_pagination
from storage_backend import storage

from auth_security import (
    TEACHER_COOKIE_NAME,
    build_otpauth_uri,
    generate_six_digit_otp,
    generate_totp_secret,
    hash_pin,
    issue_session_token,
    require_payroll_admin_session,
    require_super_admin_session,
    require_teacher_module_access,
    require_teacher_session,
    serialize_institute_meta,
    serialize_teacher_summary,
    set_session_cookie,
    teacher_has_module_access,
    verify_pin,
    verify_session_token,
    verify_totp_code,
)
from pdf_generator import (
    build_batch_cumulative_excel,
    build_content_disposition,
    build_course_receipt_pdf,
    build_faculty_payslip_pdf,
    compress_bulk_upload,
    compute_doc_etag,
    normalize_logo_upload,
    optimize_image_to_webp,
    unpack_stored_document,
)
from database import (
    Announcement,
    BulkDataArchive,
    FacultyPayslip,
    FeeInstallment,
    FeePaymentReceipt,
    Institute,
    InstituteClass,
    InstituteExpense,
    LeadEnquiry,
    SessionLocal,
    Student,
    StudentFeePlan,
    Teacher,
    TeacherLeave,
    Test,
    TestScore,
    TimetableImage,
    TimetableSlot,
    get_db,
    get_ist_now,
)
from notifier import send_expo_push_batch, send_expo_push_notification

logger = logging.getLogger("MultiTenantServer")
router = APIRouter()

_reminder_lock = threading.Lock()
_last_reminder_sweep_ts = 0.0
_REMINDER_THROTTLE_SECONDS = 1800.0  # 30 minutes for /ping / request hooks


# ---------------------------------------------------------
# Schemas
# ---------------------------------------------------------
class PayrollAdminAssignRequest(BaseModel):
    teacher_id: Optional[int] = None
    name: Optional[str] = None
    phone: Optional[str] = None
    subject: Optional[str] = None
    security_pin: str
    reset_device: bool = False


class OtpVerifyRequest(BaseModel):
    phone: str
    otp: str
    device_id: Optional[str] = None
    device_label: Optional[str] = None
    expo_push_token: Optional[str] = None


class FeeInstallmentInput(BaseModel):
    title: Optional[str] = None
    amount: float
    due_date: str  # YYYY-MM-DD


class FeePlanCreate(BaseModel):
    student_id: str
    course_name: str
    admission_date: Optional[str] = None
    total_fee: float
    discount: float = 0.0
    discount_pct: float = 0.0
    payment_mode: str = "FULL"  # 'FULL', 'INSTALLMENT', or 'MONTHLY'
    down_payment: float = 0.0
    mark_first_paid: bool = False
    monthly_months: Optional[int] = None
    monthly_amount: Optional[float] = None
    first_charge_date: Optional[str] = None
    payment_method: Optional[str] = "Cash"
    transaction_ref: Optional[str] = None
    notes: Optional[str] = None
    installments: Optional[List[FeeInstallmentInput]] = None


class FeePlanUpdate(BaseModel):
    course_name: Optional[str] = None
    notes: Optional[str] = None


class FeePaymentCreate(BaseModel):
    amount_paid: float
    installment_id: Optional[int] = None
    payment_method: Optional[str] = "UPI"
    transaction_ref: Optional[str] = None
    payment_date: Optional[str] = None
    remarks: Optional[str] = None


class FacultyPayslipCreate(BaseModel):
    teacher_id: int
    pay_month: str  # YYYY-MM
    base_salary: float = 0.0
    hra: float = 0.0
    allowances: float = 0.0
    bonus: float = 0.0
    tds_deduction: float = 0.0
    other_deductions: float = 0.0
    deductions: float = 0.0
    payment_status: str = "PAID"
    payment_method: Optional[str] = "Bank Transfer"
    payment_date: Optional[str] = None
    notes: Optional[str] = None


class FacultyQuickPayRequest(BaseModel):
    teacher_id: int
    pay_month: Optional[str] = None
    bonus: float = 0.0
    payment_method: Optional[str] = "Bank Transfer"
    payment_date: Optional[str] = None
    notes: Optional[str] = None


class FacultyPayslipUpdate(BaseModel):
    base_salary: Optional[float] = None
    hra: Optional[float] = None
    allowances: Optional[float] = None
    bonus: Optional[float] = None
    tds_deduction: Optional[float] = None
    other_deductions: Optional[float] = None
    deductions: Optional[float] = None
    payment_status: Optional[str] = None
    payment_method: Optional[str] = None
    payment_date: Optional[str] = None
    notes: Optional[str] = None


class EnquiryCreate(BaseModel):
    name: str
    phone: str
    target_class: Optional[str] = None
    source: Optional[str] = "Calling"
    status: Optional[str] = "New"
    last_conversation: Optional[str] = None
    next_followup_date: Optional[str] = None
    academic_year: Optional[str] = None
    email: Optional[str] = None
    gender: Optional[str] = None
    dob: Optional[str] = None
    parent_name: Optional[str] = None
    parent_phone: Optional[str] = None
    parent_email: Optional[str] = None


class EnquiryUpdate(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    target_class: Optional[str] = None
    source: Optional[str] = None
    status: Optional[str] = None
    last_conversation: Optional[str] = None
    next_followup_date: Optional[str] = None
    academic_year: Optional[str] = None
    email: Optional[str] = None
    gender: Optional[str] = None
    dob: Optional[str] = None
    parent_name: Optional[str] = None
    parent_phone: Optional[str] = None
    parent_email: Optional[str] = None


class ExpenseCreate(BaseModel):
    expense_group: str  # 'COMPANY' or 'MARKETING'
    category: str
    title: str
    amount: float
    expense_date: Optional[str] = None
    payment_mode: Optional[str] = "UPI"
    vendor_name: Optional[str] = None
    notes: Optional[str] = None


class ExpenseUpdate(BaseModel):
    expense_group: Optional[str] = None
    category: Optional[str] = None
    title: Optional[str] = None
    amount: Optional[float] = None
    expense_date: Optional[str] = None
    payment_mode: Optional[str] = None
    vendor_name: Optional[str] = None
    notes: Optional[str] = None


# ---------------------------------------------------------
# Helpers
# ---------------------------------------------------------
def _get_institute_or_404(db: Session, institute_code: str) -> Institute:
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")
    return inst


def _normalize_ymd(raw_date: Optional[str], fallback: Optional[datetime] = None) -> str:
    if not raw_date or not str(raw_date).strip():
        dt = fallback or get_ist_now()
        return dt.strftime("%Y-%m-%d")
    clean = str(raw_date).strip()[:10]
    try:
        datetime.strptime(clean, "%Y-%m-%d")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid date '{raw_date}'. Use YYYY-MM-DD.") from exc
    return clean


def _format_inr(value: float) -> str:
    if abs(value - round(value)) < 0.01:
        return f"Rs.{int(round(value)):,}"
    return f"Rs.{value:,.2f}"


def _send_student_fee_push(student: Optional[Student], title: str, body: str, extra: Dict[str, Any]) -> bool:
    if not student or not student.parent_fcm_token:
        return False
    return send_expo_push_notification(
        token=student.parent_fcm_token,
        title=title,
        body=body,
        data=extra,
    )


def _next_receipt_no(inst_code: str, receipt_id: int) -> str:
    year = get_ist_now().strftime("%Y")
    return f"RCPT-{inst_code.upper()}-{year}-{receipt_id:04d}"


def _next_payslip_no(inst_code: str, payslip_id: int) -> str:
    year = get_ist_now().strftime("%Y")
    return f"SAL-{inst_code.upper()}-{year}-{payslip_id:04d}"


def _serialize_fee_plan(
    plan: StudentFeePlan,
    student_name: Optional[str] = None,
    student_grade: Optional[str] = None,
    inst_code: str = "",
) -> Dict[str, Any]:
    today_date = get_ist_now().date()
    installments_out = []
    total_paid = round(sum(float(r.amount_paid or 0.0) for r in plan.receipts), 2)
    balance_due = max(0.0, round(float(plan.net_fee) - total_paid, 2))

    next_due = None
    for inst_row in plan.installments:
        due_d = datetime.strptime(inst_row.due_date, "%Y-%m-%d").date()
        days_rem = (due_d - today_date).days
        remaining_amt = max(0.0, round(float(inst_row.amount) - float(inst_row.paid_amount or 0.0), 2))
        row_dict = {
            "id": inst_row.id,
            "installment_no": inst_row.installment_no,
            "title": inst_row.title,
            "amount": round(float(inst_row.amount), 2),
            "paid_amount": round(float(inst_row.paid_amount or 0.0), 2),
            "remaining_amount": remaining_amt,
            "due_date": inst_row.due_date,
            "days_remaining": days_rem,
            "status": inst_row.status,
            "paid_at": inst_row.paid_at.strftime("%Y-%m-%d %I:%M %p") if inst_row.paid_at else None,
            "reminded_15d_at": inst_row.reminded_15d_at,
            "reminded_3d_at": inst_row.reminded_3d_at,
            "reminded_due_at": inst_row.reminded_due_at,
        }
        installments_out.append(row_dict)
        if inst_row.status != "PAID" and remaining_amt > 0.01 and next_due is None:
            next_due = row_dict

    receipts_out = [
        {
            "id": r.id,
            "receipt_no": r.receipt_no,
            "installment_id": r.installment_id,
            "amount_paid": round(float(r.amount_paid), 2),
            "payment_method": r.payment_method,
            "transaction_ref": r.transaction_ref,
            "payment_date": r.payment_date,
            "remarks": r.remarks,
            "collected_by": r.collected_by,
            "pdf_url": f"/api/institutes/{inst_code}/billing/plans/{plan.id}/receipts/{r.id}/pdf" if inst_code else None,
        }
        for r in plan.receipts
    ]

    return {
        "id": plan.id,
        "student_id": plan.student_id,
        "student_name": student_name or f"Student #{plan.student_id}",
        "student_grade": student_grade,
        "course_name": plan.course_name,
        "admission_date": plan.admission_date,
        "total_fee": round(float(plan.total_fee), 2),
        "discount": round(float(plan.discount or 0.0), 2),
        "discount_pct": round(float(getattr(plan, "discount_pct", 0.0) or 0.0), 2),
        "net_fee": round(float(plan.net_fee), 2),
        "total_paid": total_paid,
        "balance_due": balance_due,
        "paid_in_full": balance_due <= 0.01,
        "payment_mode": plan.payment_mode,
        "plan_number": plan.plan_number,
        "notes": plan.notes,
        "created_by": plan.created_by,
        "next_due": next_due,
        "installments": installments_out,
        "receipts": receipts_out,
    }


def process_due_fee_reminders(db: Session, institute_id: Optional[int] = None) -> Dict[str, int]:
    """Send 15-day, 3-day, and due-day installment reminders once per milestone."""
    today_date = get_ist_now().date()
    today_str = today_date.strftime("%Y-%m-%d")

    query = db.query(FeeInstallment).filter(FeeInstallment.status != "PAID")
    if institute_id is not None:
        query = query.filter(FeeInstallment.institute_id == institute_id)

    unpaid = query.all()
    if not unpaid:
        return {"checked": 0, "sent_15d": 0, "sent_3d": 0, "sent_due": 0}

    # Bulk prefetch referenced students, fee plans, and institutes (eliminates N+1 loop queries)
    inst_ids = {item.institute_id for item in unpaid}
    plan_ids = {item.plan_id for item in unpaid}
    student_ids = {item.student_id for item in unpaid}

    student_map: Dict[tuple[int, str], Student] = {
        (s.institute_id, s.student_id): s
        for s in db.query(Student)
        .filter(Student.institute_id.in_(inst_ids), Student.student_id.in_(student_ids))
        .all()
    }
    plan_map: Dict[int, StudentFeePlan] = {
        p.id: p
        for p in db.query(StudentFeePlan).filter(StudentFeePlan.id.in_(plan_ids)).all()
    }
    inst_map: Dict[int, Institute] = {
        i.id: i
        for i in db.query(Institute).filter(Institute.id.in_(inst_ids)).all()
    }

    sent_15d = 0
    sent_3d = 0
    sent_due = 0

    for item in unpaid:
        remaining = max(0.0, round(float(item.amount) - float(item.paid_amount or 0.0), 2))
        if remaining <= 0.01:
            continue
        try:
            due_d = datetime.strptime(item.due_date, "%Y-%m-%d").date()
        except ValueError:
            continue

        days_rem = (due_d - today_date).days
        if days_rem < 0 or days_rem > 15:
            continue

        student = student_map.get((item.institute_id, item.student_id))
        plan = plan_map.get(item.plan_id)
        inst_obj = inst_map.get(item.institute_id)

        course_label = plan.course_name if plan else "Course Fee"
        student_label = student.name if student else f"Student #{item.student_id}"
        inst_code = inst_obj.code if inst_obj else "apex"

        if days_rem == 0 and not item.reminded_due_at:
            _send_student_fee_push(
                student,
                title=f"🔔 Fee Due Today • {student_label}",
                body=f"Installment ({item.title}) of {_format_inr(remaining)} for {course_label} is due today ({item.due_date}).",
                extra={"type": "fee_reminder_due", "student_id": item.student_id, "institute_code": inst_code},
            )
            item.reminded_due_at = today_str
            sent_due += 1
        elif 1 <= days_rem <= 3 and not item.reminded_3d_at:
            _send_student_fee_push(
                student,
                title=f"⏰ Fee Due in {days_rem} Day(s) • {student_label}",
                body=f"Reminder: {_format_inr(remaining)} for {course_label} ({item.title}) is due on {item.due_date}.",
                extra={"type": "fee_reminder_3d", "student_id": item.student_id, "institute_code": inst_code},
            )
            item.reminded_3d_at = today_str
            sent_3d += 1
        elif 4 <= days_rem <= 15 and not item.reminded_15d_at:
            _send_student_fee_push(
                student,
                title=f"📅 Upcoming Fee ({days_rem} Days Left) • {student_label}",
                body=f"Upcoming installment of {_format_inr(remaining)} for {course_label} is due on {item.due_date}.",
                extra={"type": "fee_reminder_15d", "student_id": item.student_id, "institute_code": inst_code},
            )
            item.reminded_15d_at = today_str
            sent_15d += 1

    if sent_15d or sent_3d or sent_due:
        db.commit()
    return {"checked": len(unpaid), "sent_15d": sent_15d, "sent_3d": sent_3d, "sent_due": sent_due}


def trigger_fee_reminders_throttled() -> None:
    """Called opportunistically on /ping or startup without blocking or over-polling."""
    global _last_reminder_sweep_ts
    now_mono = time.monotonic()
    if (now_mono - _last_reminder_sweep_ts) < _REMINDER_THROTTLE_SECONDS:
        return
    if not _reminder_lock.acquire(blocking=False):
        return
    try:
        if (time.monotonic() - _last_reminder_sweep_ts) < _REMINDER_THROTTLE_SECONDS:
            return
        _last_reminder_sweep_ts = time.monotonic()
        db = SessionLocal()
        try:
            process_due_fee_reminders(db)
        finally:
            db.close()
    except Exception as exc:
        logger.warning("Throttled fee reminder check skipped: %s", exc)
    finally:
        _reminder_lock.release()


def start_fee_reminder_scheduler() -> None:
    """Start daemon thread to run installment reminders hourly in IST."""
    def _loop() -> None:
        time.sleep(15)
        while True:
            try:
                with _reminder_lock:
                    db = SessionLocal()
                    try:
                        process_due_fee_reminders(db)
                    finally:
                        db.close()
            except Exception as exc:
                logger.warning("Hourly fee reminder scheduler error: %s", exc)
            time.sleep(3600)

    t = threading.Thread(target=_loop, name="fee-reminder-scheduler", daemon=True)
    t.start()


# ---------------------------------------------------------
# Super Admin: Assign Payroll Teacher & Device Protection Controls
# ---------------------------------------------------------
@router.post("/api/super-admin/institutes/{institute_code}/payroll-admin")
def assign_payroll_admin(
    institute_code: str,
    req: PayrollAdminAssignRequest,
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    pin_clean = (req.security_pin or "").strip()
    if len(pin_clean) < 4:
        raise HTTPException(status_code=400, detail="Security PIN must be at least 4 digits/characters.")

    target: Optional[Teacher] = None
    if req.teacher_id is not None:
        target = (
            db.query(Teacher)
            .filter(Teacher.institute_id == inst.id, Teacher.id == req.teacher_id, Teacher.is_active == True)
            .first()
        )
        if not target:
            raise HTTPException(status_code=404, detail="Selected teacher not found in this institute.")
    else:
        clean_phone = (req.phone or "").strip()
        clean_name = (req.name or "").strip()
        if not clean_phone:
            raise HTTPException(status_code=400, detail="Provide teacher_id or phone number.")
        target = (
            db.query(Teacher)
            .filter(Teacher.institute_id == inst.id, Teacher.phone == clean_phone)
            .first()
        )
        if target:
            if clean_name:
                target.name = clean_name
            if req.subject is not None:
                target.subject = req.subject.strip() or target.subject
            target.is_active = True
        else:
            if not clean_name:
                raise HTTPException(status_code=400, detail="Teacher Name is required when adding a new teacher.")
            target = Teacher(
                institute_id=inst.id,
                name=clean_name,
                phone=clean_phone,
                subject=(req.subject or "Admin / Payroll").strip(),
                is_active=True,
            )
            db.add(target)
            db.flush()

    # Ensure strictly ONE Payroll Admin per institute
    others = (
        db.query(Teacher)
        .filter(Teacher.institute_id == inst.id, Teacher.id != target.id, Teacher.is_payroll_admin == True)
        .all()
    )
    for other in others:
        other.is_payroll_admin = False
        other.pending_otp_code = None
        other.pending_otp_expires_at = None

    target.is_payroll_admin = True
    target.payroll_pin_hash = hash_pin(pin_clean)
    if not target.totp_secret:
        target.totp_secret = generate_totp_secret()
    if req.reset_device:
        target.bound_device_id = None
        target.bound_device_label = None
        target.trusted_push_token = None

    setup_otp = generate_six_digit_otp()
    target.pending_otp_code = setup_otp
    target.pending_otp_expires_at = get_ist_now() + timedelta(minutes=15)
    target.pending_otp_device_id = None
    db.commit()
    db.refresh(target)

    return {
        "status": "ok",
        "teacher": serialize_teacher_summary(target, inst_code=inst.code, include_admin_docs=True),
        "totp_secret": target.totp_secret,
        "otpauth_uri": build_otpauth_uri(inst.code, target.phone, target.totp_secret),
        "one_time_otp": setup_otp,
        "otp_valid_minutes": 15,
    }


@router.post("/api/super-admin/institutes/{institute_code}/payroll-admin/generate-otp")
def generate_super_admin_otp(
    institute_code: str,
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    target = (
        db.query(Teacher)
        .filter(Teacher.institute_id == inst.id, Teacher.is_payroll_admin == True, Teacher.is_active == True)
        .first()
    )
    if not target:
        raise HTTPException(status_code=404, detail="No Payroll Admin teacher assigned for this institute yet.")

    otp = generate_six_digit_otp()
    target.pending_otp_code = otp
    target.pending_otp_expires_at = get_ist_now() + timedelta(minutes=10)
    target.pending_otp_device_id = None  # Accepted across device setup/recovery
    if not target.totp_secret:
        target.totp_secret = generate_totp_secret()
    db.commit()

    return {
        "status": "ok",
        "teacher_name": target.name,
        "teacher_phone": target.phone,
        "one_time_otp": otp,
        "otp_valid_minutes": 10,
        "totp_secret": target.totp_secret,
        "otpauth_uri": build_otpauth_uri(inst.code, target.phone, target.totp_secret),
        "has_bound_device": bool(target.bound_device_id),
        "bound_device_label": target.bound_device_label,
    }


@router.post("/api/super-admin/institutes/{institute_code}/payroll-admin/reset-device")
def reset_payroll_admin_device(
    institute_code: str,
    _: str = Depends(require_super_admin_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    target = (
        db.query(Teacher)
        .filter(Teacher.institute_id == inst.id, Teacher.is_payroll_admin == True)
        .first()
    )
    if not target:
        raise HTTPException(status_code=404, detail="No Payroll Admin teacher assigned for this institute.")

    target.bound_device_id = None
    target.bound_device_label = None
    target.trusted_push_token = None
    otp = generate_six_digit_otp()
    target.pending_otp_code = otp
    target.pending_otp_expires_at = get_ist_now() + timedelta(minutes=15)
    target.pending_otp_device_id = None
    db.commit()
    return {
        "status": "ok",
        "message": f"Trusted device unbound for {target.name}. Next login will bind the new device.",
        "one_time_otp": otp,
    }


# ---------------------------------------------------------
# OTP Verification & Session Validation for Assigned Teacher
# ---------------------------------------------------------
@router.post("/api/institutes/{institute_code}/auth/verify-otp")
def verify_payroll_teacher_otp(
    institute_code: str,
    req: OtpVerifyRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    clean_phone = req.phone.strip()
    clean_otp = (req.otp or "").strip()
    clean_dev_id = (req.device_id or "").strip()

    teacher = (
        db.query(Teacher)
        .filter(
            Teacher.institute_id == inst.id,
            Teacher.phone == clean_phone,
            Teacher.is_active == True,
            Teacher.is_payroll_admin == True,
        )
        .first()
    )
    if not teacher:
        raise HTTPException(status_code=404, detail="Assigned Payroll Teacher account not found.")

    if not clean_otp:
        raise HTTPException(status_code=400, detail="Verification OTP or Authenticator code is required.")

    device_mismatch = bool(teacher.bound_device_id and clean_dev_id != teacher.bound_device_id)
    now = get_ist_now()

    valid_pending = (
        bool(teacher.pending_otp_code)
        and bool(teacher.pending_otp_expires_at)
        and teacher.pending_otp_expires_at.replace(tzinfo=None) >= now
        and teacher.pending_otp_code.strip() == clean_otp
        and (
            teacher.pending_otp_device_id is None
            or not clean_dev_id
            or teacher.pending_otp_device_id == clean_dev_id
        )
    )
    valid_totp = verify_totp_code(teacher.totp_secret, clean_otp)
    valid_pin = (not device_mismatch) and verify_pin(clean_otp, teacher.payroll_pin_hash)

    if not (valid_pending or valid_totp or valid_pin):
        if device_mismatch:
            raise HTTPException(
                status_code=401,
                detail="This phone number is locked to another device. Enter the 6-digit OTP pushed to your trusted phone, Authenticator TOTP, or Super Admin recovery OTP.",
            )
        raise HTTPException(status_code=401, detail="Invalid or expired OTP / Security code.")

    # Bind or update trusted device strictly for this Super Admin-assigned teacher
    if clean_dev_id:
        teacher.bound_device_id = clean_dev_id
        teacher.bound_device_label = (req.device_label or "Mobile Device").strip()[:80]
    if req.expo_push_token and req.expo_push_token.strip():
        clean_token = req.expo_push_token.strip()
        teacher.trusted_push_token = clean_token
        # Also detach from any Student row so teacher's phone never receives student alerts
        stale = db.query(Student).filter(Student.parent_fcm_token == clean_token).all()
        for sb in stale:
            sb.parent_fcm_token = None

    teacher.pending_otp_code = None
    teacher.pending_otp_expires_at = None
    teacher.pending_otp_device_id = None
    db.commit()
    db.refresh(teacher)

    session_token = issue_session_token(
        db,
        institute_id=inst.id,
        teacher=teacher,
        device_id=teacher.bound_device_id or clean_dev_id,
    )
    set_session_cookie(response, TEACHER_COOKIE_NAME, session_token, request=request)

    students = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.parent_phone == clean_phone)
        .all()
    )
    roles = ["teacher", "parent"] if students else ["teacher"]

    return {
        "status": "ok",
        "institute": serialize_institute_meta(inst),
        "roles": roles,
        "primary_role": "teacher",
        "teacher": serialize_teacher_summary(teacher, inst_code=inst.code, include_admin_docs=bool(teacher.is_payroll_admin)),
        "session_token": session_token,
        "students": [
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
        ],
    }


@router.get("/api/institutes/{institute_code}/auth/me")
def check_teacher_session(
    institute_code: str,
    teacher: Teacher = Depends(require_teacher_session),
):
    return {"status": "ok", "teacher": serialize_teacher_summary(teacher, inst_code=institute_code.lower().strip(), include_admin_docs=bool(teacher.is_payroll_admin))}


# ---------------------------------------------------------
# Feature 1: Course Billing, Installments & Receipts
# ---------------------------------------------------------
@router.get("/api/institutes/{institute_code}/billing/plans")
def list_billing_plans(
    institute_code: str,
    response: Response,
    page: Optional[int] = Query(default=None, ge=1),
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    paginated: bool = Query(default=False),
    teacher: Teacher = Depends(require_teacher_module_access("billing")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    cache_key = f"billing:{inst.id}:all"
    cached = cache.get_json(cache_key)
    if cached is not None:
        if page is None and not paginated and limit is None:
            response.headers["X-Total-Count"] = str(len(cached["plans"]))
            return cached
        paged_plans = apply_pagination(cached["plans"], page=page, limit=limit, paginated=False, response=response)
        return {"summary": cached["summary"], "plans": paged_plans, "total_count": len(cached["plans"])}

    plans = (
        db.query(StudentFeePlan)
        .options(selectinload(StudentFeePlan.installments), selectinload(StudentFeePlan.receipts))
        .filter(StudentFeePlan.institute_id == inst.id)
        .order_by(StudentFeePlan.id.desc())
        .all()
    )
    students = {
        s.student_id: s
        for s in db.query(Student).filter(Student.institute_id == inst.id).all()
    }
    serialized = [
        _serialize_fee_plan(
            p,
            student_name=students[p.student_id].name if p.student_id in students else None,
            student_grade=students[p.student_id].grade if p.student_id in students else None,
            inst_code=inst.code,
        )
        for p in plans
    ]
    total_billed = round(sum(p["net_fee"] for p in serialized), 2)
    total_collected = round(sum(p["total_paid"] for p in serialized), 2)
    total_pending = round(sum(p["balance_due"] for p in serialized), 2)
    due_soon_count = sum(
        1
        for p in serialized
        if p["next_due"] and p["next_due"]["days_remaining"] <= 15
    )

    payload = {
        "summary": {
            "plan_count": len(serialized),
            "total_billed": total_billed,
            "total_collected": total_collected,
            "total_pending": total_pending,
            "due_soon_count": due_soon_count,
        },
        "plans": serialized,
    }
    cache.set_json(cache_key, payload, ttl_seconds=20.0)
    if page is not None or paginated or limit is not None:
        paged_plans = apply_pagination(serialized, page=page, limit=limit, paginated=False, response=response)
        return {"summary": payload["summary"], "plans": paged_plans, "total_count": len(serialized)}
    response.headers["X-Total-Count"] = str(len(serialized))
    return payload


@router.post("/api/institutes/{institute_code}/billing/plans")
def create_billing_plan(
    institute_code: str,
    req: FeePlanCreate,
    teacher: Teacher = Depends(require_teacher_module_access("billing")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    sid = req.student_id.strip()
    student = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.student_id == sid)
        .first()
    )
    if not student:
        raise HTTPException(status_code=404, detail=f"Student #{sid} not found in {inst.name}.")

    if req.total_fee <= 0:
        raise HTTPException(status_code=400, detail="Total course fee must be greater than zero.")
    total_fee_val = round(float(req.total_fee), 2)
    discount_pct_val = max(0.0, min(99.9, float(req.discount_pct or 0.0)))
    discount = max(0.0, float(req.discount or 0.0))
    if discount_pct_val > 0 and discount <= 0.0:
        discount = round(total_fee_val * (discount_pct_val / 100.0), 2)
    elif discount > 0 and discount_pct_val <= 0.0 and total_fee_val > 0:
        discount_pct_val = round((discount / total_fee_val) * 100.0, 2)
    net_fee = round(max(0.0, total_fee_val - discount), 2)
    if net_fee <= 0:
        raise HTTPException(status_code=400, detail="Net fee after discount must be greater than zero.")

    adm_date = _normalize_ymd(req.admission_date)
    mode = (req.payment_mode or "FULL").strip().upper()
    if mode not in ("FULL", "INSTALLMENT", "MONTHLY"):
        raise HTTPException(status_code=400, detail="payment_mode must be FULL, INSTALLMENT, or MONTHLY.")

    plan = StudentFeePlan(
        institute_id=inst.id,
        student_id=sid,
        course_name=req.course_name.strip(),
        admission_date=adm_date,
        total_fee=total_fee_val,
        discount=round(discount, 2),
        discount_pct=round(discount_pct_val, 2),
        net_fee=net_fee,
        payment_mode=mode,
        notes=req.notes.strip() if req.notes else None,
        created_by=teacher.name,
    )
    db.add(plan)
    db.flush()
    plan.plan_number = f"ADM-{inst.code.upper()}-{plan.id:04d}"

    created_receipt: Optional[FeePaymentReceipt] = None
    initial_paid_total = 0.0

    if mode == "FULL":
        inst_row = FeeInstallment(
            plan_id=plan.id,
            institute_id=inst.id,
            student_id=sid,
            installment_no=1,
            title="Full Course Admission Fee",
            amount=net_fee,
            paid_amount=net_fee,
            due_date=adm_date,
            status="PAID",
            paid_at=get_ist_now(),
        )
        db.add(inst_row)
        db.flush()

        rcpt = FeePaymentReceipt(
            institute_id=inst.id,
            plan_id=plan.id,
            installment_id=inst_row.id,
            student_id=sid,
            receipt_no="PENDING",
            amount_paid=net_fee,
            payment_method=(req.payment_method or "Cash").strip(),
            transaction_ref=req.transaction_ref.strip() if req.transaction_ref else None,
            payment_date=adm_date,
            remarks="Full course fee paid at admission",
            collected_by=teacher.name,
        )
        db.add(rcpt)
        db.flush()
        rcpt.receipt_no = _next_receipt_no(inst.code, rcpt.id)
        created_receipt = rcpt
        initial_paid_total = net_fee
    else:
        down = max(0.0, round(float(req.down_payment or 0.0), 2))
        if down > net_fee:
            raise HTTPException(status_code=400, detail="Admission payment cannot exceed net fee.")

        idx = 1
        if down > 0:
            adm_inst = FeeInstallment(
                plan_id=plan.id,
                institute_id=inst.id,
                student_id=sid,
                installment_no=idx,
                title="Admission Down Payment",
                amount=down,
                paid_amount=down,
                due_date=adm_date,
                status="PAID",
                paid_at=get_ist_now(),
            )
            db.add(adm_inst)
            db.flush()
            idx += 1

            rcpt = FeePaymentReceipt(
                institute_id=inst.id,
                plan_id=plan.id,
                installment_id=adm_inst.id,
                student_id=sid,
                receipt_no="PENDING",
                amount_paid=down,
                payment_method=(req.payment_method or "Cash").strip(),
                transaction_ref=req.transaction_ref.strip() if req.transaction_ref else None,
                payment_date=adm_date,
                remarks="Admission down payment",
                collected_by=teacher.name,
            )
            db.add(rcpt)
            db.flush()
            rcpt.receipt_no = _next_receipt_no(inst.code, rcpt.id)
            created_receipt = rcpt
            initial_paid_total += down

        remaining_after_down = round(net_fee - down, 2)
        inst_inputs = req.installments or []
        if remaining_after_down > 0.01 and not inst_inputs:
            if mode == "MONTHLY":
                months = max(1, min(36, int(req.monthly_months or 6)))
                base_due = _normalize_ymd(req.first_charge_date or adm_date)
                per_month = round(remaining_after_down / months, 2)
                running_sum = 0.0
                generated: List[FeeInstallmentInput] = []
                start_dt = datetime.strptime(base_due, "%Y-%m-%d")
                for m_idx in range(months):
                    amt_m = round(remaining_after_down - running_sum, 2) if m_idx == months - 1 else per_month
                    running_sum = round(running_sum + amt_m, 2)
                    # Add m_idx calendar months clamping day cleanly
                    total_m = start_dt.year * 12 + (start_dt.month - 1) + m_idx
                    ty = total_m // 12
                    tm = (total_m % 12) + 1
                    import calendar
                    max_d = calendar.monthrange(ty, tm)[1]
                    td = min(start_dt.day, max_d)
                    due_str = f"{ty:04d}-{tm:02d}-{td:02d}"
                    month_label = datetime(ty, tm, td).strftime("%b %Y")
                    generated.append(
                        FeeInstallmentInput(
                            title=f"Month {m_idx + 1} ({month_label})",
                            amount=amt_m,
                            due_date=due_str,
                        )
                    )
                inst_inputs = generated
            else:
                default_due = (datetime.strptime(adm_date, "%Y-%m-%d") + timedelta(days=30)).strftime("%Y-%m-%d")
                inst_inputs = [FeeInstallmentInput(title="Installment 1", amount=remaining_after_down, due_date=default_due)]

        sched_total = round(sum(float(x.amount) for x in inst_inputs), 2)
        if remaining_after_down > 0.01 and abs(sched_total - remaining_after_down) > 1.0:
            raise HTTPException(
                status_code=400,
                detail=f"Scheduled installments ({sched_total}) must equal remaining balance ({remaining_after_down}).",
            )

        for entry_pos, entry in enumerate(inst_inputs):
            entry_amt = round(float(entry.amount), 2)
            if entry_amt <= 0:
                raise HTTPException(status_code=400, detail="Each installment amount must be positive.")
            should_pay_now = bool(req.mark_first_paid and down == 0 and entry_pos == 0)
            inst_row = FeeInstallment(
                plan_id=plan.id,
                institute_id=inst.id,
                student_id=sid,
                installment_no=idx,
                title=(entry.title or f"Installment {idx}").strip(),
                amount=entry_amt,
                paid_amount=entry_amt if should_pay_now else 0.0,
                due_date=_normalize_ymd(entry.due_date),
                status="PAID" if should_pay_now else "PENDING",
                paid_at=get_ist_now() if should_pay_now else None,
            )
            db.add(inst_row)
            db.flush()
            if should_pay_now:
                rcpt = FeePaymentReceipt(
                    institute_id=inst.id,
                    plan_id=plan.id,
                    installment_id=inst_row.id,
                    student_id=sid,
                    receipt_no="PENDING",
                    amount_paid=entry_amt,
                    payment_method=(req.payment_method or "Cash").strip(),
                    transaction_ref=req.transaction_ref.strip() if req.transaction_ref else None,
                    payment_date=adm_date,
                    remarks=f"First installment collected at admission ({inst_row.title})",
                    collected_by=teacher.name,
                )
                db.add(rcpt)
                db.flush()
                rcpt.receipt_no = _next_receipt_no(inst.code, rcpt.id)
                created_receipt = rcpt
                initial_paid_total += entry_amt
            idx += 1

    db.commit()
    db.refresh(plan)
    cache.invalidate_institute(inst.id, "billing")

    if mode == "FULL" or (initial_paid_total >= net_fee - 0.01):
        _send_student_fee_push(
            student,
            title=f"🎉 Full Course Fee Paid • {student.name}",
            body=f"{student.name} has paid the full course fee ({_format_inr(net_fee)}) for {plan.course_name}. Receipt #{created_receipt.receipt_no if created_receipt else ''}.",
            extra={"type": "fee_paid_full", "student_id": sid, "institute_code": inst.code},
        )
    elif created_receipt is not None:
        bal = round(net_fee - initial_paid_total, 2)
        _send_student_fee_push(
            student,
            title=f"✅ Admission Fee Receipt • {student.name}",
            body=f"Received {_format_inr(created_receipt.amount_paid)} for {plan.course_name} ({created_receipt.receipt_no}). Remaining: {_format_inr(bal)}.",
            extra={"type": "fee_receipt", "student_id": sid, "institute_code": inst.code},
        )

    # Check immediately in case an installment due date was set within 15 days
    process_due_fee_reminders(db, institute_id=inst.id)

    return {
        "status": "ok",
        "plan": _serialize_fee_plan(plan, student_name=student.name, student_grade=student.grade, inst_code=inst.code),
    }


@router.put("/api/institutes/{institute_code}/billing/plans/{plan_id}")
def update_billing_plan(
    institute_code: str,
    plan_id: int,
    req: FeePlanUpdate,
    teacher: Teacher = Depends(require_teacher_module_access("billing")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    plan = (
        db.query(StudentFeePlan)
        .filter(StudentFeePlan.institute_id == inst.id, StudentFeePlan.id == plan_id)
        .first()
    )
    if not plan:
        raise HTTPException(status_code=404, detail="Billing plan not found")
    if req.course_name is not None and req.course_name.strip():
        plan.course_name = req.course_name.strip()
    if req.notes is not None:
        plan.notes = req.notes.strip() or None
    plan.updated_at = get_ist_now()
    db.commit()
    cache.invalidate_institute(inst.id, "billing")
    return {"status": "ok"}


@router.delete("/api/institutes/{institute_code}/billing/plans/{plan_id}")
def delete_billing_plan(
    institute_code: str,
    plan_id: int,
    teacher: Teacher = Depends(require_teacher_module_access("billing")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    plan = (
        db.query(StudentFeePlan)
        .filter(StudentFeePlan.institute_id == inst.id, StudentFeePlan.id == plan_id)
        .first()
    )
    if not plan:
        raise HTTPException(status_code=404, detail="Billing plan not found")
    db.delete(plan)
    db.commit()
    cache.invalidate_institute(inst.id, "billing")
    return {"status": "ok"}


@router.post("/api/institutes/{institute_code}/billing/plans/{plan_id}/pay")
def record_installment_payment(
    institute_code: str,
    plan_id: int,
    req: FeePaymentCreate,
    teacher: Teacher = Depends(require_teacher_module_access("billing")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    plan = (
        db.query(StudentFeePlan)
        .filter(StudentFeePlan.institute_id == inst.id, StudentFeePlan.id == plan_id)
        .first()
    )
    if not plan:
        raise HTTPException(status_code=404, detail="Billing plan not found")

    amount_paid = round(float(req.amount_paid or 0.0), 2)
    if amount_paid <= 0:
        raise HTTPException(status_code=400, detail="Payment amount must be greater than zero.")

    already_paid = round(sum(float(r.amount_paid or 0.0) for r in plan.receipts), 2)
    plan_remaining = round(float(plan.net_fee) - already_paid, 2)
    if plan_remaining <= 0.01:
        raise HTTPException(status_code=400, detail="This course fee is already paid in full.")
    if amount_paid > plan_remaining + 0.01:
        raise HTTPException(
            status_code=400,
            detail=f"Amount exceeds remaining course balance ({plan_remaining:.2f}).",
        )

    pay_date = _normalize_ymd(req.payment_date)
    now = get_ist_now()

    unpaid_rows = [row for row in plan.installments if row.status != "PAID"]
    if req.installment_id is not None:
        preferred = next((r for r in unpaid_rows if r.id == req.installment_id), None)
        if preferred:
            unpaid_rows = [preferred] + [r for r in unpaid_rows if r.id != req.installment_id]

    primary_inst_id = unpaid_rows[0].id if unpaid_rows else None
    to_allocate = amount_paid
    for row in unpaid_rows:
        if to_allocate <= 0.001:
            break
        row_rem = max(0.0, round(float(row.amount) - float(row.paid_amount or 0.0), 2))
        if row_rem <= 0:
            row.status = "PAID"
            continue
        take = min(row_rem, to_allocate)
        row.paid_amount = round(float(row.paid_amount or 0.0) + take, 2)
        if float(row.amount) - row.paid_amount <= 0.01:
            row.paid_amount = float(row.amount)
            row.status = "PAID"
            row.paid_at = now
        else:
            row.status = "PARTIAL"
        to_allocate = round(to_allocate - take, 2)

    rcpt = FeePaymentReceipt(
        institute_id=inst.id,
        plan_id=plan.id,
        installment_id=primary_inst_id,
        student_id=plan.student_id,
        receipt_no="PENDING",
        amount_paid=amount_paid,
        payment_method=(req.payment_method or "UPI").strip(),
        transaction_ref=req.transaction_ref.strip() if req.transaction_ref else None,
        payment_date=pay_date,
        remarks=req.remarks.strip() if req.remarks else None,
        collected_by=teacher.name,
    )
    db.add(rcpt)
    db.flush()
    rcpt.receipt_no = _next_receipt_no(inst.code, rcpt.id)
    plan.updated_at = now
    db.commit()
    db.refresh(plan)
    cache.invalidate_institute(inst.id, "billing")

    student = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.student_id == plan.student_id)
        .first()
    )
    new_balance = max(0.0, round(plan_remaining - amount_paid, 2))
    student_label = student.name if student else f"Student #{plan.student_id}"

    if new_balance <= 0.01:
        _send_student_fee_push(
            student,
            title=f"🎉 Full Course Fee Paid • {student_label}",
            body=f"{student_label} has completed 100% fee payment for {plan.course_name}! Receipt #{rcpt.receipt_no} generated.",
            extra={"type": "fee_paid_full", "student_id": plan.student_id, "institute_code": inst.code},
        )
    else:
        _send_student_fee_push(
            student,
            title=f"✅ Installment Paid • {student_label}",
            body=f"Paid {_format_inr(amount_paid)} for {plan.course_name} ({rcpt.receipt_no}). Balance remaining: {_format_inr(new_balance)}.",
            extra={"type": "fee_receipt", "student_id": plan.student_id, "institute_code": inst.code},
        )

    return {
        "status": "ok",
        "paid_in_full": new_balance <= 0.01,
        "receipt_no": rcpt.receipt_no,
        "plan": _serialize_fee_plan(
            plan,
            student_name=student.name if student else None,
            student_grade=student.grade if student else None,
            inst_code=inst.code,
        ),
    }


@router.post("/api/institutes/{institute_code}/billing/reminders/run")
def run_institute_reminders_now(
    institute_code: str,
    teacher: Teacher = Depends(require_teacher_module_access("billing")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    result = process_due_fee_reminders(db, institute_id=inst.id)
    return {"status": "ok", **result}


@router.get("/api/institutes/{institute_code}/students/{student_id}/billing")
def get_student_billing_for_parent(
    institute_code: str,
    student_id: str,
    parent_phone: Optional[str] = Query(default=None),
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    db: Session = Depends(get_db),
):
    """Parent-scoped fee plans & 15-day countdown. Returns has_billing=False if unused."""
    inst = _get_institute_or_404(db, institute_code)
    student = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.student_id == student_id.strip())
        .first()
    )
    if not student:
        raise HTTPException(status_code=404, detail="Student not found")

    is_teacher = False
    if x_teacher_token:
        claims = verify_session_token(db, x_teacher_token)
        if claims and claims.get("inst_id") == inst.id:
            is_teacher = True

    if not is_teacher:
        if not parent_phone or parent_phone.strip() != (student.parent_phone or "").strip():
            raise HTTPException(status_code=403, detail="Unauthorized to view this student's billing.")

    plans = (
        db.query(StudentFeePlan)
        .options(selectinload(StudentFeePlan.installments), selectinload(StudentFeePlan.receipts))
        .filter(StudentFeePlan.institute_id == inst.id, StudentFeePlan.student_id == student.student_id)
        .order_by(StudentFeePlan.id.desc())
        .all()
    )
    if not plans:
        return {"has_billing": False}

    # Ensure due reminders fire smoothly even if free tier just woke up when parent opened app
    try:
        process_due_fee_reminders(db, institute_id=inst.id)
    except Exception:
        pass

    serialized = [
        _serialize_fee_plan(p, student_name=student.name, student_grade=student.grade, inst_code=inst.code)
        for p in plans
    ]
    total_fee = round(sum(p["net_fee"] for p in serialized), 2)
    total_paid = round(sum(p["total_paid"] for p in serialized), 2)
    balance_due = round(sum(p["balance_due"] for p in serialized), 2)

    next_dues = [p["next_due"] for p in serialized if p.get("next_due")]
    next_dues.sort(key=lambda d: d["due_date"])
    upcoming = None
    if next_dues:
        first_due = dict(next_dues[0])
        days_rem = first_due["days_remaining"]
        first_due["show_on_landing"] = days_rem <= 15
        if days_rem < 0:
            first_due["countdown_label"] = f"Overdue by {abs(days_rem)} day(s)"
        elif days_rem == 0:
            first_due["countdown_label"] = "Due Today"
        elif days_rem == 1:
            first_due["countdown_label"] = "1 Day Remaining"
        else:
            first_due["countdown_label"] = f"{days_rem} Days Remaining"
        upcoming = first_due

    return {
        "has_billing": True,
        "student_name": student.name,
        "student_id": student.student_id,
        "total_fee": total_fee,
        "total_paid": total_paid,
        "balance_due": balance_due,
        "paid_in_full": balance_due <= 0.01,
        "upcoming_due": upcoming,
        "plans": serialized,
    }


# ---------------------------------------------------------
# Feature 2: Faculty Payslips (Super Admin-Assigned Teacher Only for Generate/Track All)
# ---------------------------------------------------------
def _compute_payslip_totals(
    base_salary: float,
    hra: float = 0.0,
    allowances: float = 0.0,
    bonus: float = 0.0,
    tds_deduction: float = 0.0,
    other_deductions: float = 0.0,
    deductions: float = 0.0,
) -> Dict[str, float]:
    base_v = round(max(0.0, float(base_salary or 0.0)), 2)
    hra_v = round(max(0.0, float(hra or 0.0)), 2)
    allow_v = round(max(0.0, float(allowances or 0.0)), 2)
    bonus_v = round(max(0.0, float(bonus or 0.0)), 2)
    tds_v = round(max(0.0, float(tds_deduction or 0.0)), 2)
    other_ded_v = round(max(0.0, float(other_deductions or 0.0)), 2)
    if tds_v > 0 or other_ded_v > 0:
        total_ded = round(tds_v + other_ded_v, 2)
    else:
        total_ded = round(max(0.0, float(deductions or 0.0)), 2)
    gross = round(base_v + hra_v + allow_v + bonus_v, 2)
    net_pay = round(max(0.0, gross - total_ded), 2)
    return {
        "base_salary": base_v,
        "hra": hra_v,
        "allowances": allow_v,
        "bonus": bonus_v,
        "tds_deduction": tds_v,
        "other_deductions": other_ded_v,
        "deductions": total_ded,
        "net_pay": net_pay,
    }


def _serialize_payslip(p: FacultyPayslip, inst_code: str = "") -> Dict[str, Any]:
    return {
        "id": p.id,
        "teacher_id": p.teacher_id,
        "teacher_name": p.teacher_name,
        "teacher_phone": p.teacher_phone,
        "teacher_subject": p.teacher_subject,
        "payslip_no": p.payslip_no,
        "pay_month": p.pay_month,
        "base_salary": round(float(p.base_salary), 2),
        "hra": round(float(getattr(p, "hra", 0.0) or 0.0), 2),
        "allowances": round(float(p.allowances or 0.0), 2),
        "bonus": round(float(p.bonus or 0.0), 2),
        "tds_deduction": round(float(getattr(p, "tds_deduction", 0.0) or 0.0), 2),
        "other_deductions": round(float(getattr(p, "other_deductions", 0.0) or 0.0), 2),
        "deductions": round(float(p.deductions or 0.0), 2),
        "net_pay": round(float(p.net_pay), 2),
        "payment_status": p.payment_status,
        "payment_method": p.payment_method,
        "payment_date": p.payment_date,
        "notes": p.notes,
        "generated_by_name": p.generated_by_name,
        "created_at": p.created_at.strftime("%Y-%m-%d %I:%M %p") if p.created_at else None,
        "pdf_url": f"/api/institutes/{inst_code}/faculty-payslips/{p.id}/pdf" if inst_code else None,
    }


def _issue_payslip_record(
    db: Session,
    *,
    inst: Institute,
    target_faculty: Teacher,
    admin_teacher: Teacher,
    pay_month: str,
    totals: Dict[str, float],
    status_val: str,
    payment_method: str,
    payment_date: str,
    notes: Optional[str],
) -> FacultyPayslip:
    slip = FacultyPayslip(
        institute_id=inst.id,
        teacher_id=target_faculty.id,
        teacher_name=target_faculty.name,
        teacher_phone=target_faculty.phone,
        teacher_subject=target_faculty.subject,
        payslip_no="PENDING",
        pay_month=pay_month,
        base_salary=totals["base_salary"],
        hra=totals["hra"],
        allowances=totals["allowances"],
        bonus=totals["bonus"],
        tds_deduction=totals["tds_deduction"],
        other_deductions=totals["other_deductions"],
        deductions=totals["deductions"],
        net_pay=totals["net_pay"],
        payment_status=status_val,
        payment_method=payment_method,
        payment_date=payment_date,
        notes=notes,
        generated_by_teacher_id=admin_teacher.id,
        generated_by_name=admin_teacher.name,
    )
    db.add(slip)
    db.flush()
    slip.payslip_no = _next_payslip_no(inst.code, slip.id)
    db.commit()
    db.refresh(slip)
    return slip


@router.get("/api/institutes/{institute_code}/faculty-payslips")
def list_faculty_payslips(
    institute_code: str,
    response: Response,
    pay_month: Optional[str] = Query(default=None),
    page: Optional[int] = Query(default=None, ge=1),
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    teacher: Teacher = Depends(require_teacher_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    query = db.query(FacultyPayslip).filter(FacultyPayslip.institute_id == inst.id)

    # Regular teachers only see their OWN payslips; Payroll Admin tracks all faculty
    if not teacher.is_payroll_admin:
        query = query.filter(FacultyPayslip.teacher_id == teacher.id)

    if pay_month and pay_month.strip():
        query = query.filter(FacultyPayslip.pay_month == pay_month.strip())

    rows = query.order_by(FacultyPayslip.pay_month.desc(), FacultyPayslip.id.desc()).all()
    items = [_serialize_payslip(r, inst_code=inst.code) for r in rows]

    faculties_out = []
    if teacher.is_payroll_admin:
        all_faculties = (
            db.query(Teacher)
            .filter(Teacher.institute_id == inst.id, Teacher.is_active == True)
            .order_by(Teacher.id.asc())
            .all()
        )
        faculties_out = [serialize_teacher_summary(f, inst_code=inst.code, include_admin_docs=True) for f in all_faculties]

    paged_items = apply_pagination(items, page=page, limit=limit, paginated=False, response=response)
    return {
        "can_generate": bool(teacher.is_payroll_admin),
        "current_teacher": serialize_teacher_summary(teacher, inst_code=inst.code, include_admin_docs=bool(teacher.is_payroll_admin)),
        "faculties": faculties_out,
        "summary": {
            "count": len(items),
            "total_payroll": round(sum(x["net_pay"] for x in items), 2),
            "paid_total": round(sum(x["net_pay"] for x in items if x["payment_status"] == "PAID"), 2),
            "pending_total": round(sum(x["net_pay"] for x in items if x["payment_status"] != "PAID"), 2),
        },
        "payslips": paged_items,
    }


@router.post("/api/institutes/{institute_code}/faculty-payslips")
def generate_faculty_payslip(
    institute_code: str,
    req: FacultyPayslipCreate,
    admin_teacher: Teacher = Depends(require_payroll_admin_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    target_faculty = (
        db.query(Teacher)
        .filter(Teacher.institute_id == inst.id, Teacher.id == req.teacher_id)
        .first()
    )
    if not target_faculty:
        raise HTTPException(status_code=404, detail="Selected faculty member not found.")

    use_predefined = (float(req.base_salary or 0.0) <= 0.0) and (float(getattr(target_faculty, "basic_salary", 0.0) or 0.0) > 0.0)
    if use_predefined:
        totals = _compute_payslip_totals(
            base_salary=target_faculty.basic_salary,
            hra=getattr(target_faculty, "hra", 0.0) or 0.0,
            allowances=getattr(target_faculty, "other_allowances", 0.0) or 0.0,
            bonus=req.bonus or 0.0,
            tds_deduction=getattr(target_faculty, "tds_deduction", 0.0) or 0.0,
            other_deductions=getattr(target_faculty, "other_deductions", 0.0) or 0.0,
        )
    else:
        totals = _compute_payslip_totals(
            base_salary=req.base_salary,
            hra=req.hra,
            allowances=req.allowances,
            bonus=req.bonus,
            tds_deduction=req.tds_deduction,
            other_deductions=req.other_deductions,
            deductions=req.deductions,
        )

    status_val = (req.payment_status or "PAID").strip().upper()
    if status_val not in ("PAID", "PENDING"):
        status_val = "PAID"

    slip = _issue_payslip_record(
        db,
        inst=inst,
        target_faculty=target_faculty,
        admin_teacher=admin_teacher,
        pay_month=(req.pay_month or get_ist_now().strftime("%Y-%m")).strip(),
        totals=totals,
        status_val=status_val,
        payment_method=(req.payment_method or "Bank Transfer").strip(),
        payment_date=_normalize_ymd(req.payment_date),
        notes=req.notes.strip() if req.notes else None,
    )
    return {"status": "ok", "payslip": _serialize_payslip(slip, inst_code=inst.code)}


@router.post("/api/institutes/{institute_code}/faculty-payslips/quick-pay")
def quick_pay_faculty_payslip(
    institute_code: str,
    req: FacultyQuickPayRequest,
    admin_teacher: Teacher = Depends(require_payroll_admin_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    target_faculty = (
        db.query(Teacher)
        .filter(Teacher.institute_id == inst.id, Teacher.id == req.teacher_id)
        .first()
    )
    if not target_faculty:
        raise HTTPException(status_code=404, detail="Selected faculty member not found.")

    totals = _compute_payslip_totals(
        base_salary=getattr(target_faculty, "basic_salary", 0.0) or 0.0,
        hra=getattr(target_faculty, "hra", 0.0) or 0.0,
        allowances=getattr(target_faculty, "other_allowances", 0.0) or 0.0,
        bonus=req.bonus or 0.0,
        tds_deduction=getattr(target_faculty, "tds_deduction", 0.0) or 0.0,
        other_deductions=getattr(target_faculty, "other_deductions", 0.0) or 0.0,
    )
    if totals["base_salary"] <= 0 and totals["net_pay"] <= 0:
        raise HTTPException(
            status_code=400,
            detail=f"Predefined salary not configured for {target_faculty.name}. Edit faculty salary first.",
        )

    slip = _issue_payslip_record(
        db,
        inst=inst,
        target_faculty=target_faculty,
        admin_teacher=admin_teacher,
        pay_month=(req.pay_month or get_ist_now().strftime("%Y-%m")).strip(),
        totals=totals,
        status_val="PAID",
        payment_method=(req.payment_method or "Bank Transfer").strip(),
        payment_date=_normalize_ymd(req.payment_date),
        notes=req.notes.strip() if req.notes else "Generated from predefined faculty salary profile",
    )
    return {"status": "ok", "payslip": _serialize_payslip(slip, inst_code=inst.code)}


@router.put("/api/institutes/{institute_code}/faculty-payslips/{payslip_id}")
def update_faculty_payslip(
    institute_code: str,
    payslip_id: int,
    req: FacultyPayslipUpdate,
    admin_teacher: Teacher = Depends(require_payroll_admin_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    slip = (
        db.query(FacultyPayslip)
        .filter(FacultyPayslip.institute_id == inst.id, FacultyPayslip.id == payslip_id)
        .first()
    )
    if not slip:
        raise HTTPException(status_code=404, detail="Payslip not found")

    if req.base_salary is not None:
        slip.base_salary = round(max(0.0, float(req.base_salary)), 2)
    if req.hra is not None:
        slip.hra = round(max(0.0, float(req.hra)), 2)
    if req.allowances is not None:
        slip.allowances = round(max(0.0, float(req.allowances)), 2)
    if req.bonus is not None:
        slip.bonus = round(max(0.0, float(req.bonus)), 2)
    if req.tds_deduction is not None:
        slip.tds_deduction = round(max(0.0, float(req.tds_deduction)), 2)
    if req.other_deductions is not None:
        slip.other_deductions = round(max(0.0, float(req.other_deductions)), 2)
    totals = _compute_payslip_totals(
        base_salary=slip.base_salary,
        hra=getattr(slip, "hra", 0.0) or 0.0,
        allowances=slip.allowances or 0.0,
        bonus=slip.bonus or 0.0,
        tds_deduction=getattr(slip, "tds_deduction", 0.0) or 0.0,
        other_deductions=getattr(slip, "other_deductions", 0.0) or 0.0,
        deductions=req.deductions if req.deductions is not None else (slip.deductions or 0.0),
    )
    slip.deductions = totals["deductions"]
    slip.net_pay = totals["net_pay"]
    if req.payment_status is not None and req.payment_status.strip().upper() in ("PAID", "PENDING"):
        slip.payment_status = req.payment_status.strip().upper()
    if req.payment_method is not None and req.payment_method.strip():
        slip.payment_method = req.payment_method.strip()
    if req.payment_date is not None and req.payment_date.strip():
        slip.payment_date = _normalize_ymd(req.payment_date)
    if req.notes is not None:
        slip.notes = req.notes.strip() or None

    db.commit()
    db.refresh(slip)
    return {"status": "ok", "payslip": _serialize_payslip(slip, inst_code=inst.code)}


@router.delete("/api/institutes/{institute_code}/faculty-payslips/{payslip_id}")
def delete_faculty_payslip(
    institute_code: str,
    payslip_id: int,
    admin_teacher: Teacher = Depends(require_payroll_admin_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    slip = (
        db.query(FacultyPayslip)
        .filter(FacultyPayslip.institute_id == inst.id, FacultyPayslip.id == payslip_id)
        .first()
    )
    if not slip:
        raise HTTPException(status_code=404, detail="Payslip not found")
    db.delete(slip)
    db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------
# Feature 3: Company & Marketing Expenses (Teacher Only)
# ---------------------------------------------------------
def _serialize_expense(e: InstituteExpense) -> Dict[str, Any]:
    return {
        "id": e.id,
        "expense_group": e.expense_group,
        "category": e.category,
        "title": e.title,
        "amount": round(float(e.amount), 2),
        "expense_date": e.expense_date,
        "payment_mode": e.payment_mode,
        "vendor_name": e.vendor_name,
        "notes": e.notes,
        "recorded_by": e.recorded_by,
        "created_at": e.created_at.strftime("%Y-%m-%d %I:%M %p") if e.created_at else None,
    }


@router.get("/api/institutes/{institute_code}/expenses")
def list_institute_expenses(
    institute_code: str,
    response: Response,
    group: str = Query(default="ALL"),
    month: Optional[str] = Query(default=None),
    page: Optional[int] = Query(default=None, ge=1),
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    teacher: Teacher = Depends(require_teacher_module_access("expenses")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    cache_key = f"expenses:{inst.id}:all"
    serialized_all = cache.get_json(cache_key)
    if serialized_all is None:
        all_rows = (
            db.query(InstituteExpense)
            .filter(InstituteExpense.institute_id == inst.id)
            .order_by(InstituteExpense.expense_date.desc(), InstituteExpense.id.desc())
            .all()
        )
        serialized_all = [_serialize_expense(r) for r in all_rows]
        cache.set_json(cache_key, serialized_all, ttl_seconds=25.0)

    clean_month = month.strip() if month and month.strip() else None
    month_rows = [
        r for r in serialized_all
        if not clean_month or (r.get("expense_date") and r["expense_date"].startswith(clean_month))
    ]

    clean_group = group.strip().upper()
    filtered = [
        r for r in month_rows
        if clean_group in ("", "ALL") or r.get("expense_group") == clean_group
    ]

    company_total = round(sum(float(r["amount"]) for r in month_rows if r.get("expense_group") == "COMPANY"), 2)
    marketing_total = round(sum(float(r["amount"]) for r in month_rows if r.get("expense_group") == "MARKETING"), 2)
    by_category: Dict[str, float] = {}
    monthly_buckets: Dict[str, Dict[str, Any]] = {}
    for r in filtered:
        key = f"{r['expense_group']}: {r['category']}"
        by_category[key] = round(by_category.get(key, 0.0) + float(r["amount"]), 2)
        ym = (r.get("expense_date") or "")[:7] or "Unknown"
        bucket = monthly_buckets.setdefault(
            ym,
            {"month": ym, "company_total": 0.0, "marketing_total": 0.0, "total": 0.0, "count": 0},
        )
        amt_val = float(r["amount"])
        if r.get("expense_group") == "COMPANY":
            bucket["company_total"] = round(bucket["company_total"] + amt_val, 2)
        elif r.get("expense_group") == "MARKETING":
            bucket["marketing_total"] = round(bucket["marketing_total"] + amt_val, 2)
        bucket["total"] = round(bucket["total"] + amt_val, 2)
        bucket["count"] += 1

    monthly_breakdown = []
    for ym in sorted(monthly_buckets.keys(), reverse=True):
        entry = monthly_buckets[ym]
        try:
            label = datetime.strptime(ym, "%Y-%m").strftime("%B %Y")
        except Exception:
            label = ym
        entry["month_label"] = label
        monthly_breakdown.append(entry)

    available_months = sorted(
        {(r.get("expense_date") or "")[:7] for r in serialized_all if r.get("expense_date") and len(r["expense_date"]) >= 7},
        reverse=True,
    )

    paged_expenses = apply_pagination(filtered, page=page, limit=limit, paginated=False, response=response)
    return {
        "summary": {
            "total_expense": round(company_total + marketing_total, 2),
            "company_total": company_total,
            "marketing_total": marketing_total,
            "count": len(filtered),
            "by_category": by_category,
        },
        "available_months": available_months,
        "monthly_breakdown": monthly_breakdown,
        "expenses": paged_expenses,
    }


@router.post("/api/institutes/{institute_code}/expenses")
def create_institute_expense(
    institute_code: str,
    req: ExpenseCreate,
    teacher: Teacher = Depends(require_teacher_module_access("expenses")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    grp = req.expense_group.strip().upper()
    if grp not in ("COMPANY", "MARKETING"):
        raise HTTPException(status_code=400, detail="expense_group must be COMPANY or MARKETING.")
    amt = round(float(req.amount or 0.0), 2)
    if amt <= 0:
        raise HTTPException(status_code=400, detail="Amount must be greater than zero.")

    exp = InstituteExpense(
        institute_id=inst.id,
        expense_group=grp,
        category=req.category.strip(),
        title=req.title.strip(),
        amount=amt,
        expense_date=_normalize_ymd(req.expense_date),
        payment_mode=(req.payment_mode or "UPI").strip(),
        vendor_name=req.vendor_name.strip() if req.vendor_name else None,
        notes=req.notes.strip() if req.notes else None,
        recorded_by=teacher.name,
    )
    db.add(exp)
    db.commit()
    db.refresh(exp)
    cache.invalidate_institute(inst.id, "expenses")
    return {"status": "ok", "expense": _serialize_expense(exp)}


@router.put("/api/institutes/{institute_code}/expenses/{expense_id}")
def update_institute_expense(
    institute_code: str,
    expense_id: int,
    req: ExpenseUpdate,
    teacher: Teacher = Depends(require_teacher_module_access("expenses")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    exp = (
        db.query(InstituteExpense)
        .filter(InstituteExpense.institute_id == inst.id, InstituteExpense.id == expense_id)
        .first()
    )
    if not exp:
        raise HTTPException(status_code=404, detail="Expense entry not found")

    if req.expense_group is not None:
        grp = req.expense_group.strip().upper()
        if grp not in ("COMPANY", "MARKETING"):
            raise HTTPException(status_code=400, detail="expense_group must be COMPANY or MARKETING.")
        exp.expense_group = grp
    if req.category is not None and req.category.strip():
        exp.category = req.category.strip()
    if req.title is not None and req.title.strip():
        exp.title = req.title.strip()
    if req.amount is not None:
        if float(req.amount) <= 0:
            raise HTTPException(status_code=400, detail="Amount must be greater than zero.")
        exp.amount = round(float(req.amount), 2)
    if req.expense_date is not None and req.expense_date.strip():
        exp.expense_date = _normalize_ymd(req.expense_date)
    if req.payment_mode is not None and req.payment_mode.strip():
        exp.payment_mode = req.payment_mode.strip()
    if req.vendor_name is not None:
        exp.vendor_name = req.vendor_name.strip() or None
    if req.notes is not None:
        exp.notes = req.notes.strip() or None

    db.commit()
    db.refresh(exp)
    return {"status": "ok", "expense": _serialize_expense(exp)}


@router.delete("/api/institutes/{institute_code}/expenses/{expense_id}")
def delete_institute_expense(
    institute_code: str,
    expense_id: int,
    teacher: Teacher = Depends(require_teacher_module_access("expenses")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    exp = (
        db.query(InstituteExpense)
        .filter(InstituteExpense.institute_id == inst.id, InstituteExpense.id == expense_id)
        .first()
    )
    if not exp:
        raise HTTPException(status_code=404, detail="Expense entry not found")
    db.delete(exp)
    db.commit()
    cache.invalidate_institute(inst.id, "expenses")
    return {"status": "ok"}


# ---------------------------------------------------------
# Feature 5: Enquiries & Lead Generation Response Tracking
# ---------------------------------------------------------
ENQUIRY_STATUSES = ("New", "Follow-up", "Interested", "Visited", "Converted", "Not Interested")
ENQUIRY_SOURCES = ("Calling", "Walk-in", "WhatsApp", "Referral", "Online / Ads", "Other")


def _serialize_enquiry(e: LeadEnquiry) -> Dict[str, Any]:
    return {
        "id": e.id,
        "name": e.name,
        "phone": e.phone,
        "target_class": e.target_class or "",
        "source": e.source or "Calling",
        "status": e.status or "New",
        "last_conversation": e.last_conversation or "",
        "next_followup_date": e.next_followup_date or "",
        "academic_year": getattr(e, "academic_year", None) or "",
        "email": getattr(e, "email", None) or "",
        "gender": getattr(e, "gender", None) or "",
        "dob": getattr(e, "dob", None) or "",
        "parent_name": getattr(e, "parent_name", None) or "",
        "parent_phone": getattr(e, "parent_phone", None) or "",
        "parent_email": getattr(e, "parent_email", None) or "",
        "handled_by": e.handled_by or "",
        "created_at": e.created_at.strftime("%Y-%m-%d %I:%M %p") if e.created_at else None,
        "updated_at": e.updated_at.strftime("%Y-%m-%d %I:%M %p") if e.updated_at else None,
    }


@router.get("/api/institutes/{institute_code}/enquiries")
def list_lead_enquiries(
    institute_code: str,
    response: Response,
    status: Optional[str] = Query(default=None),
    source: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    page: Optional[int] = Query(default=None, ge=1),
    limit: Optional[int] = Query(default=None, ge=1, le=200),
    teacher: Teacher = Depends(require_teacher_module_access("enquiries")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    cache_key = f"enquiries:{inst.id}:all"
    serialized_all = cache.get_json(cache_key)
    if serialized_all is None:
        rows = (
            db.query(LeadEnquiry)
            .filter(LeadEnquiry.institute_id == inst.id)
            .order_by(LeadEnquiry.updated_at.desc(), LeadEnquiry.id.desc())
            .all()
        )
        serialized_all = [_serialize_enquiry(r) for r in rows]
        cache.set_json(cache_key, serialized_all, ttl_seconds=20.0)

    summary = {
        "total": len(serialized_all),
        "new_count": sum(1 for r in serialized_all if r.get("status") == "New"),
        "followup_count": sum(1 for r in serialized_all if r.get("status") in ("Follow-up", "Interested", "Visited")),
        "converted_count": sum(1 for r in serialized_all if r.get("status") == "Converted"),
    }

    clean_status = (status or "").strip()
    clean_source = (source or "").strip()
    clean_q = (q or "").strip().lower()

    filtered = []
    for r in serialized_all:
        if clean_status and clean_status.upper() != "ALL" and (r.get("status") or "").lower() != clean_status.lower():
            continue
        if clean_source and clean_source.upper() != "ALL" and (r.get("source") or "").lower() != clean_source.lower():
            continue
        if clean_q:
            hay = (
                f"{r.get('name','')} {r.get('phone','')} {r.get('target_class','')} {r.get('source','')} {r.get('status','')} "
                f"{r.get('last_conversation','')} {r.get('email','')} "
                f"{r.get('parent_name','')} {r.get('parent_phone','')}"
            ).lower()
            if clean_q not in hay:
                continue
        filtered.append(r)

    paged = apply_pagination(filtered, page=page, limit=limit, paginated=False, response=response)
    return {
        "summary": summary,
        "statuses": list(ENQUIRY_STATUSES),
        "sources": list(ENQUIRY_SOURCES),
        "enquiries": paged,
    }


@router.post("/api/institutes/{institute_code}/enquiries")
def create_lead_enquiry(
    institute_code: str,
    req: EnquiryCreate,
    teacher: Teacher = Depends(require_teacher_module_access("enquiries")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    clean_name = req.name.strip()
    clean_phone = req.phone.strip()
    if not clean_name or not clean_phone:
        raise HTTPException(status_code=400, detail="Lead Name and Contact Number are required.")

    now = get_ist_now()
    row = LeadEnquiry(
        institute_id=inst.id,
        name=clean_name,
        phone=clean_phone,
        target_class=req.target_class.strip() if req.target_class else None,
        source=(req.source or "Calling").strip(),
        status=(req.status or "New").strip(),
        last_conversation=req.last_conversation.strip() if req.last_conversation else None,
        next_followup_date=_normalize_ymd(req.next_followup_date) if req.next_followup_date and req.next_followup_date.strip() else None,
        academic_year=req.academic_year.strip() if req.academic_year and req.academic_year.strip() else None,
        email=req.email.strip() if req.email and req.email.strip() else None,
        gender=req.gender.strip() if req.gender and req.gender.strip() else None,
        dob=req.dob.strip() if req.dob and req.dob.strip() else None,
        parent_name=req.parent_name.strip() if req.parent_name and req.parent_name.strip() else None,
        parent_phone=req.parent_phone.strip() if req.parent_phone and req.parent_phone.strip() else None,
        parent_email=req.parent_email.strip() if req.parent_email and req.parent_email.strip() else None,
        handled_by=teacher.name,
        created_at=now,
        updated_at=now,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    cache.invalidate_institute(inst.id, "enquiries")
    return {"status": "ok", "enquiry": _serialize_enquiry(row)}


@router.put("/api/institutes/{institute_code}/enquiries/{enquiry_id}")
def update_lead_enquiry(
    institute_code: str,
    enquiry_id: int,
    req: EnquiryUpdate,
    teacher: Teacher = Depends(require_teacher_module_access("enquiries")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    row = (
        db.query(LeadEnquiry)
        .filter(LeadEnquiry.institute_id == inst.id, LeadEnquiry.id == enquiry_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Enquiry not found")

    if req.name is not None and req.name.strip():
        row.name = req.name.strip()
    if req.phone is not None and req.phone.strip():
        row.phone = req.phone.strip()
    if req.target_class is not None:
        row.target_class = req.target_class.strip() or None
    if req.source is not None and req.source.strip():
        row.source = req.source.strip()
    if req.status is not None and req.status.strip():
        row.status = req.status.strip()
    if req.last_conversation is not None:
        row.last_conversation = req.last_conversation.strip() or None
    if req.next_followup_date is not None:
        row.next_followup_date = _normalize_ymd(req.next_followup_date) if req.next_followup_date.strip() else None
    if req.academic_year is not None:
        row.academic_year = req.academic_year.strip() or None
    if req.email is not None:
        row.email = req.email.strip() or None
    if req.gender is not None:
        row.gender = req.gender.strip() or None
    if req.dob is not None:
        row.dob = req.dob.strip() or None
    if req.parent_name is not None:
        row.parent_name = req.parent_name.strip() or None
    if req.parent_phone is not None:
        row.parent_phone = req.parent_phone.strip() or None
    if req.parent_email is not None:
        row.parent_email = req.parent_email.strip() or None
    row.handled_by = teacher.name
    row.updated_at = get_ist_now()

    db.commit()
    db.refresh(row)
    cache.invalidate_institute(inst.id, "enquiries")
    return {"status": "ok", "enquiry": _serialize_enquiry(row)}


@router.delete("/api/institutes/{institute_code}/enquiries/{enquiry_id}")
def delete_lead_enquiry(
    institute_code: str,
    enquiry_id: int,
    teacher: Teacher = Depends(require_teacher_module_access("enquiries")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    row = (
        db.query(LeadEnquiry)
        .filter(LeadEnquiry.institute_id == inst.id, LeadEnquiry.id == enquiry_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Enquiry not found")
    db.delete(row)
    db.commit()
    cache.invalidate_institute(inst.id, "enquiries")
    return {"status": "ok"}


# ---------------------------------------------------------
# Feature 4: Visual Timetable Image Upload & Cached Delivery
# ---------------------------------------------------------
MAX_TIMETABLE_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB


def _detect_image_content_type(raw_bytes: bytes, hinted_type: Optional[str] = None) -> Optional[str]:
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return "image/webp"
    if hinted_type and hinted_type.lower() in ("image/jpeg", "image/jpg", "image/png", "image/webp"):
        return "image/jpeg" if hinted_type.lower() == "image/jpg" else hinted_type.lower()
    return None


def _serialize_timetable_image(row: TimetableImage, inst_code: str) -> Dict[str, Any]:
    ts_ms = int(row.created_at.timestamp() * 1000) if row.created_at else row.id
    tag_src = (row.image_storage_key or "").encode("utf-8") if getattr(row, "image_storage_key", None) else (row.image_data or b"")
    digest = hashlib.md5(tag_src).hexdigest()[:8]
    return {
        "id": row.id,
        "title": row.title or "Weekly Timetable",
        "grade": row.grade or "All",
        "content_type": row.content_type,
        "size_bytes": len(row.image_data or b""),
        "storage_key": getattr(row, "image_storage_key", None),
        "updated_by": row.updated_by,
        "updated_at": row.created_at.strftime("%Y-%m-%d %I:%M %p") if row.created_at else None,
        "image_url": f"/api/institutes/{inst_code}/timetable/image/{row.id}?v={ts_ms}_{digest}",
    }


@router.get("/api/institutes/{institute_code}/timetable-images")
def list_timetable_images(
    institute_code: str,
    grade: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    q = db.query(TimetableImage).filter(TimetableImage.institute_id == inst.id)
    if grade and grade.strip() and grade.strip().lower() != "all":
        clean_grade = grade.strip()
        q = q.filter((TimetableImage.grade == clean_grade) | (TimetableImage.grade == "All"))
    rows = q.order_by(TimetableImage.id.desc()).all()
    return [_serialize_timetable_image(r, inst.code) for r in rows]


@router.get("/api/institutes/{institute_code}/timetable/image/{image_id}")
def get_timetable_image_binary(
    institute_code: str,
    image_id: int,
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    row = (
        db.query(TimetableImage)
        .filter(TimetableImage.institute_id == inst.id, TimetableImage.id == image_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Timetable image not found")

    raw_img = storage.load_blob(getattr(row, "image_storage_key", None), row.image_data)
    if not raw_img:
        raise HTTPException(status_code=404, detail="Timetable image not found")

    etag = hashlib.md5(raw_img).hexdigest()
    return Response(
        content=raw_img,
        media_type=row.content_type or "image/jpeg",
        headers={
            "Cache-Control": "public, max-age=86400",
            "ETag": f'"{etag}"',
        },
    )


@router.post("/api/institutes/{institute_code}/timetable/image")
async def upload_timetable_image(
    institute_code: str,
    request: Request,
    background_tasks: BackgroundTasks,
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    updated_by = "Faculty"
    if x_teacher_token:
        claims = verify_session_token(db, x_teacher_token)
        if claims and claims.get("inst_id") == inst.id:
            t = db.query(Teacher).filter(Teacher.id == claims.get("teacher_id")).first()
            if t:
                updated_by = t.name

    content_type_header = request.headers.get("content-type", "")
    title = "Weekly Timetable"
    grade = "All"
    replace_existing = True
    notify_parents = True
    raw_bytes: bytes = b""
    hinted_mime: Optional[str] = None

    if "multipart/form-data" in content_type_header:
        form = await request.form()
        upload_file = form.get("file") or form.get("image")
        if upload_file is None or not hasattr(upload_file, "read"):
            raise HTTPException(status_code=400, detail="Please attach a timetable image file.")
        raw_bytes = await upload_file.read()
        hinted_mime = getattr(upload_file, "content_type", None)
        if form.get("title"):
            title = str(form.get("title")).strip() or title
        if form.get("grade"):
            grade = str(form.get("grade")).strip() or grade
        if form.get("updated_by"):
            updated_by = str(form.get("updated_by")).strip() or updated_by
        if form.get("replace_existing") is not None:
            replace_existing = str(form.get("replace_existing")).lower() not in ("false", "0", "no")
        if form.get("notify_parents") is not None:
            notify_parents = str(form.get("notify_parents")).lower() not in ("false", "0", "no")
    else:
        try:
            body = await request.json()
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid JSON or multipart upload.") from exc
        b64_str = str(body.get("image_base64") or "").strip()
        if not b64_str:
            raise HTTPException(status_code=400, detail="image_base64 is required.")
        if b64_str.startswith("data:") and ";base64," in b64_str:
            header_part, b64_str = b64_str.split(";base64,", 1)
            hinted_mime = header_part.replace("data:", "").strip()
        elif body.get("content_type"):
            hinted_mime = str(body.get("content_type")).strip()
        try:
            raw_bytes = base64.b64decode(b64_str, validate=False)
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid base64 image data.") from exc
        if body.get("title"):
            title = str(body.get("title")).strip() or title
        if body.get("grade"):
            grade = str(body.get("grade")).strip() or grade
        if body.get("updated_by"):
            updated_by = str(body.get("updated_by")).strip() or updated_by
        if body.get("replace_existing") is not None:
            replace_existing = bool(body.get("replace_existing"))
        if body.get("notify_parents") is not None:
            notify_parents = bool(body.get("notify_parents"))

    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty.")
    if len(raw_bytes) > MAX_TIMETABLE_IMAGE_BYTES:
        raise HTTPException(status_code=400, detail="Image too large. Maximum allowed size is 5 MB.")

    detected_mime = _detect_image_content_type(raw_bytes, hinted_mime)
    if not detected_mime:
        raise HTTPException(status_code=400, detail="Unsupported image format. Please upload JPG, PNG, or WEBP.")

    # Convert uploaded poster to compressed WebP for fast, lightweight mobile & portal delivery
    try:
        raw_bytes, detected_mime = optimize_image_to_webp(raw_bytes, max_dim=1600, quality=82)
    except Exception:
        pass

    # Always replace/delete any older timetable image for this institute when a new one is uploaded
    for old_img in db.query(TimetableImage).filter(TimetableImage.institute_id == inst.id).all():
        if old_img.image_storage_key:
            storage.delete_blob(old_img.image_storage_key)
    db.query(TimetableImage).filter(
        TimetableImage.institute_id == inst.id,
    ).delete()

    obj_key = storage.build_object_key(inst.code, "timetable", int(time.time()), "timetable.webp")
    stored_key, pg_img_bytes = storage.store_blob(obj_key, raw_bytes, content_type=detected_mime or "image/webp")

    img_row = TimetableImage(
        institute_id=inst.id,
        title=title,
        grade=grade,
        content_type=detected_mime,
        image_data=pg_img_bytes,
        image_storage_key=stored_key,
        updated_by=updated_by,
        created_at=get_ist_now(),
    )
    db.add(img_row)
    db.commit()
    db.refresh(img_row)

    notified = 0
    if notify_parents:
        q_tokens = db.query(Student.parent_fcm_token).filter(
            Student.institute_id == inst.id,
            Student.parent_fcm_token.isnot(None),
        )
        if grade and grade.lower() != "all":
            q_tokens = q_tokens.filter(Student.grade == grade)
        tokens = [s[0] for s in q_tokens.distinct().all() if s[0]]
        if tokens:
            background_tasks.add_task(
                send_expo_push_batch,
                tokens=tokens,
                title=f"📅 Weekly Timetable Updated • {inst.name}",
                body=f"{img_row.title} ({img_row.grade}) has been uploaded. Open Routine tab to view.",
                data={"type": "TIMETABLE_IMAGE", "image_id": img_row.id},
            )
            notified = len(tokens)

    return {
        "status": "ok",
        "notified_count": notified,
        "image": _serialize_timetable_image(img_row, inst.code),
    }


@router.delete("/api/institutes/{institute_code}/timetable/image/{image_id}")
def delete_timetable_image(
    institute_code: str,
    image_id: int,
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    row = (
        db.query(TimetableImage)
        .filter(TimetableImage.institute_id == inst.id, TimetableImage.id == image_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Timetable image not found")
    if row.image_storage_key:
        storage.delete_blob(row.image_storage_key)
    db.delete(row)
    db.commit()
    cache.invalidate_institute(inst.id, "enquiries")
    return {"status": "ok"}


# ---------------------------------------------------------
# Feature 5: Class / Batch Management & Student Grouping
# ---------------------------------------------------------
class InstituteClassCreate(BaseModel):
    name: str
    description: Optional[str] = None
    student_ids: Optional[List[str]] = None


class InstituteClassUpdate(BaseModel):
    name: str
    description: Optional[str] = None


class ClassStudentAssignRequest(BaseModel):
    student_ids: List[str]
    mode: str = "set"  # 'set' syncs class membership cleanly; 'add' appends


def _seed_existing_classes_from_students(db: Session, inst_id: int) -> None:
    existing_classes = db.query(InstituteClass).filter(InstituteClass.institute_id == inst_id).all()
    known_low = {c.name.strip().lower() for c in existing_classes}
    student_grades = (
        db.query(Student.grade)
        .filter(Student.institute_id == inst_id, Student.grade.isnot(None))
        .distinct()
        .all()
    )
    added = False
    for (g_raw,) in student_grades:
        g_clean = (g_raw or "").strip()
        if not g_clean or g_clean.lower() in ("all", "general", "all classes"):
            continue
        if g_clean.lower() not in known_low:
            db.add(InstituteClass(institute_id=inst_id, name=g_clean))
            known_low.add(g_clean.lower())
            added = True
    if added:
        db.commit()


def _serialize_classes(db: Session, inst_id: int) -> List[Dict[str, Any]]:
    _seed_existing_classes_from_students(db, inst_id)
    classes = (
        db.query(InstituteClass)
        .filter(InstituteClass.institute_id == inst_id)
        .order_by(InstituteClass.name.asc())
        .all()
    )
    students = db.query(Student).filter(Student.institute_id == inst_id).all()
    by_grade_low: Dict[str, List[Student]] = {}
    for st in students:
        key = (st.grade or "").strip().lower()
        if key:
            by_grade_low.setdefault(key, []).append(st)

    out = []
    for cls in classes:
        members = by_grade_low.get(cls.name.strip().lower(), [])
        out.append({
            "id": cls.id,
            "name": cls.name,
            "description": cls.description,
            "student_count": len(members),
            "student_ids": [m.student_id for m in members],
            "students": [
                {"student_id": m.student_id, "name": m.name, "parent_phone": m.parent_phone}
                for m in members
            ],
            "created_at": cls.created_at.strftime("%Y-%m-%d") if cls.created_at else None,
        })
    return out


@router.get("/api/institutes/{institute_code}/classes")
def list_institute_classes(institute_code: str, db: Session = Depends(get_db)):
    inst = _get_institute_or_404(db, institute_code)
    return _serialize_classes(db, inst.id)


@router.post("/api/institutes/{institute_code}/classes")
def create_institute_class(
    institute_code: str,
    req: InstituteClassCreate,
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    clean_name = (req.name or "").strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Class / Batch name is required.")
    if clean_name.lower() in ("all", "all classes"):
        raise HTTPException(status_code=400, detail="'All' is a reserved filter, enter a specific class name (e.g. Class 11).")

    existing = (
        db.query(InstituteClass)
        .filter(InstituteClass.institute_id == inst.id)
        .all()
    )
    if any(c.name.strip().lower() == clean_name.lower() for c in existing):
        raise HTTPException(status_code=400, detail=f"Class '{clean_name}' already exists.")

    cls = InstituteClass(
        institute_id=inst.id,
        name=clean_name,
        description=req.description.strip() if req.description else None,
    )
    db.add(cls)
    db.flush()

    if req.student_ids:
        target_ids = {str(x).strip() for x in req.student_ids if str(x).strip()}
        if target_ids:
            matched_students = (
                db.query(Student)
                .filter(Student.institute_id == inst.id, Student.student_id.in_(target_ids))
                .all()
            )
            for st in matched_students:
                st.grade = cls.name

    db.commit()
    return {"status": "ok", "class_id": cls.id, "classes": _serialize_classes(db, inst.id)}


@router.put("/api/institutes/{institute_code}/classes/{class_id}")
def update_institute_class(
    institute_code: str,
    class_id: int,
    req: InstituteClassUpdate,
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    cls = (
        db.query(InstituteClass)
        .filter(InstituteClass.institute_id == inst.id, InstituteClass.id == class_id)
        .first()
    )
    if not cls:
        raise HTTPException(status_code=404, detail="Class / Batch not found.")

    clean_name = (req.name or "").strip()
    if not clean_name or clean_name.lower() in ("all", "all classes"):
        raise HTTPException(status_code=400, detail="Enter a valid Class / Batch name.")

    others = (
        db.query(InstituteClass)
        .filter(InstituteClass.institute_id == inst.id, InstituteClass.id != cls.id)
        .all()
    )
    if any(c.name.strip().lower() == clean_name.lower() for c in others):
        raise HTTPException(status_code=400, detail=f"Another class named '{clean_name}' already exists.")

    old_name = cls.name
    cls.name = clean_name
    if req.description is not None:
        cls.description = req.description.strip() or None

    if old_name != clean_name:
        db.query(Student).filter(Student.institute_id == inst.id, Student.grade == old_name).update({"grade": clean_name})
        db.query(Announcement).filter(Announcement.institute_id == inst.id, Announcement.batch_grade == old_name).update({"batch_grade": clean_name})
        db.query(TimetableSlot).filter(TimetableSlot.institute_id == inst.id, TimetableSlot.grade == old_name).update({"grade": clean_name})
        db.query(TimetableImage).filter(TimetableImage.institute_id == inst.id, TimetableImage.grade == old_name).update({"grade": clean_name})
        db.query(Test).filter(Test.institute_id == inst.id, Test.grade == old_name).update({"grade": clean_name})

    db.commit()
    cache.invalidate_institute(inst.id, "students")
    return {"status": "ok", "classes": _serialize_classes(db, inst.id)}


@router.post("/api/institutes/{institute_code}/classes/{class_id}/assign-students")
def assign_students_to_class(
    institute_code: str,
    class_id: int,
    req: ClassStudentAssignRequest,
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    cls = (
        db.query(InstituteClass)
        .filter(InstituteClass.institute_id == inst.id, InstituteClass.id == class_id)
        .first()
    )
    if not cls:
        raise HTTPException(status_code=404, detail="Class / Batch not found.")

    selected_ids = {str(s).strip() for s in (req.student_ids or []) if str(s).strip()}
    students = db.query(Student).filter(Student.institute_id == inst.id).all()
    cls_low = cls.name.strip().lower()

    updated = 0
    for st in students:
        is_selected = st.student_id in selected_ids
        cur_low = (st.grade or "").strip().lower()
        if is_selected:
            if st.grade != cls.name:
                st.grade = cls.name
                updated += 1
        elif req.mode == "set" and cur_low == cls_low:
            st.grade = None
            updated += 1

    db.commit()
    cache.invalidate_institute(inst.id, "students")
    return {"status": "ok", "updated": updated, "classes": _serialize_classes(db, inst.id)}


@router.delete("/api/institutes/{institute_code}/classes/{class_id}")
def delete_institute_class(
    institute_code: str,
    class_id: int,
    force: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    cls = (
        db.query(InstituteClass)
        .filter(InstituteClass.institute_id == inst.id, InstituteClass.id == class_id)
        .first()
    )
    if not cls:
        raise HTTPException(status_code=404, detail="Class / Batch not found.")

    assigned_count = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.grade == cls.name)
        .count()
    )
    if assigned_count > 0 and not force:
        raise HTTPException(
            status_code=400,
            detail=f"{assigned_count} student(s) are currently in '{cls.name}'. Reassign them or pass force=true.",
        )

    if assigned_count > 0:
        db.query(Student).filter(Student.institute_id == inst.id, Student.grade == cls.name).update({"grade": None})

    db.delete(cls)
    db.commit()
    cache.invalidate_institute(inst.id, "students")
    return {"status": "ok"}


# ---------------------------------------------------------
# Feature 7: Institute Branding Header, Logo & Official PDF Receipts / Payslips
# ---------------------------------------------------------
def _resolve_teacher_from_header_or_query(
    db: Session,
    inst_id: int,
    raw_token: Optional[str],
) -> Optional[Teacher]:
    if not raw_token:
        return None
    claims = verify_session_token(db, raw_token)
    if not claims or claims.get("inst_id") != inst_id:
        return None
    teacher = (
        db.query(Teacher)
        .filter(
            Teacher.id == claims.get("teacher_id"),
            Teacher.institute_id == inst_id,
            Teacher.is_active == True,
        )
        .first()
    )
    if not teacher:
        return None
    if teacher.is_payroll_admin and teacher.bound_device_id:
        tok_dev = (claims.get("device_id") or "").strip()
        if not tok_dev or tok_dev != teacher.bound_device_id:
            return None
    return teacher


@router.get("/api/institutes/{institute_code}/branding")
def get_institute_branding(institute_code: str, db: Session = Depends(get_db)):
    inst = _get_institute_or_404(db, institute_code)
    return serialize_institute_meta(inst)


@router.get("/api/institutes/{institute_code}/branding/logo")
def get_institute_logo_binary(institute_code: str, db: Session = Depends(get_db)):
    inst = _get_institute_or_404(db, institute_code)
    logo_bytes = storage.load_blob(getattr(inst, "logo_storage_key", None), inst.logo_data)
    if not logo_bytes:
        raise HTTPException(status_code=404, detail="Institute logo not uploaded yet.")
    etag = hashlib.md5(logo_bytes).hexdigest()
    return Response(
        content=logo_bytes,
        media_type=inst.logo_content_type or "image/png",
        headers={
            "Cache-Control": "public, max-age=86400",
            "ETag": f'"{etag}"',
        },
    )


@router.put("/api/institutes/{institute_code}/branding")
@router.post("/api/institutes/{institute_code}/branding")
async def update_institute_branding(
    institute_code: str,
    request: Request,
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    if x_teacher_token:
        teacher = _resolve_teacher_from_header_or_query(db, inst.id, x_teacher_token)
        if not teacher:
            raise HTTPException(status_code=401, detail="Invalid or expired teacher session.")

    ct_hdr = request.headers.get("content-type", "")
    fields: Dict[str, Any] = {}
    logo_bytes: Optional[bytes] = None

    if "multipart/form-data" in ct_hdr:
        form = await request.form()
        for key in (
            "name",
            "address",
            "contact_phone",
            "contact_email",
            "payslip_tagline",
            "payslip_reg_no",
            "payslip_signatory",
            "payslip_footer",
            "mark_configured",
            "remove_logo",
        ):
            if key in form:
                fields[key] = form.get(key)
        upload = form.get("file") or form.get("logo")
        if upload is not None and hasattr(upload, "read"):
            raw = await upload.read()
            if raw:
                logo_bytes = raw
    else:
        payload = await request.json()
        if not isinstance(payload, dict):
            raise HTTPException(status_code=400, detail="Invalid branding payload.")
        fields = payload
        b64_logo = (payload.get("logo_base64") or "").strip()
        if b64_logo:
            if "," in b64_logo:
                b64_logo = b64_logo.split(",", 1)[1]
            try:
                logo_bytes = base64.b64decode(b64_logo)
            except Exception as exc:
                raise HTTPException(status_code=400, detail="Invalid base64 logo image.") from exc

    if logo_bytes is not None:
        try:
            norm_bytes, norm_mime = normalize_logo_upload(logo_bytes)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if getattr(inst, "logo_storage_key", None):
            storage.delete_blob(inst.logo_storage_key)
        img_hash = hashlib.md5(norm_bytes).hexdigest()[:8]
        obj_key = storage.build_object_key(inst.code, "logos", inst.id, f"logo_{img_hash}.webp")
        stored_key, pg_logo = storage.store_blob(obj_key, norm_bytes, content_type=norm_mime or "image/webp")
        inst.logo_storage_key = stored_key
        inst.logo_data = pg_logo if pg_logo else None
        inst.logo_content_type = norm_mime
    elif str(fields.get("remove_logo") or "").lower() in ("true", "1", "yes"):
        if getattr(inst, "logo_storage_key", None):
            storage.delete_blob(inst.logo_storage_key)
        inst.logo_storage_key = None
        inst.logo_data = None
        inst.logo_content_type = None

    if fields.get("name") is not None and str(fields["name"]).strip():
        inst.name = str(fields["name"]).strip()
    if "address" in fields and fields["address"] is not None:
        inst.address = str(fields["address"]).strip() or None
    if "contact_phone" in fields and fields["contact_phone"] is not None:
        inst.contact_phone = str(fields["contact_phone"]).strip() or None
    if "contact_email" in fields and fields["contact_email"] is not None:
        inst.contact_email = str(fields["contact_email"]).strip() or None
    if "payslip_tagline" in fields and fields["payslip_tagline"] is not None:
        inst.payslip_tagline = str(fields["payslip_tagline"]).strip() or None
    if "payslip_reg_no" in fields and fields["payslip_reg_no"] is not None:
        inst.payslip_reg_no = str(fields["payslip_reg_no"]).strip() or None
    if "payslip_signatory" in fields and fields["payslip_signatory"] is not None:
        inst.payslip_signatory = str(fields["payslip_signatory"]).strip() or None
    if "payslip_footer" in fields and fields["payslip_footer"] is not None:
        inst.payslip_footer = str(fields["payslip_footer"]).strip() or None

    mark_flag = fields.get("mark_configured")
    inst.branding_configured = True if mark_flag is None else str(mark_flag).lower() not in ("false", "0", "no")

    db.commit()
    db.refresh(inst)
    cache.invalidate_institute(inst.id, "meta")
    return {"status": "ok", "institute": serialize_institute_meta(inst)}


@router.get("/api/institutes/{institute_code}/billing/plans/{plan_id}/receipts/{receipt_id}/pdf")
def download_course_receipt_pdf(
    institute_code: str,
    plan_id: int,
    receipt_id: int,
    token: Optional[str] = Query(default=None),
    parent_phone: Optional[str] = Query(default=None),
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    plan = (
        db.query(StudentFeePlan)
        .filter(StudentFeePlan.institute_id == inst.id, StudentFeePlan.id == plan_id)
        .first()
    )
    if not plan:
        raise HTTPException(status_code=404, detail="Course billing plan not found.")
    receipt = (
        db.query(FeePaymentReceipt)
        .filter(
            FeePaymentReceipt.institute_id == inst.id,
            FeePaymentReceipt.plan_id == plan.id,
            FeePaymentReceipt.id == receipt_id,
        )
        .first()
    )
    if not receipt:
        raise HTTPException(status_code=404, detail="Receipt not found.")

    student = (
        db.query(Student)
        .filter(Student.institute_id == inst.id, Student.student_id == plan.student_id)
        .first()
    )
    teacher = _resolve_teacher_from_header_or_query(db, inst.id, x_teacher_token or token)
    if teacher and not teacher_has_module_access(teacher, "billing"):
        raise HTTPException(status_code=403, detail="Access restricted. Course Billing permission required.")
    if not teacher:
        clean_pphone = (parent_phone or "").strip()
        if not student or not clean_pphone or clean_pphone != (student.parent_phone or "").strip():
            raise HTTPException(status_code=403, detail="Teacher session or matching parent phone required to download receipt PDF.")

    pdf_bytes = build_course_receipt_pdf(inst, student, plan, receipt)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="Receipt_{receipt.receipt_no}.pdf"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


@router.get("/api/institutes/{institute_code}/faculty-payslips/{payslip_id}/pdf")
def download_faculty_payslip_pdf(
    institute_code: str,
    payslip_id: int,
    token: Optional[str] = Query(default=None),
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    teacher = _resolve_teacher_from_header_or_query(db, inst.id, x_teacher_token or token)
    if not teacher:
        raise HTTPException(status_code=401, detail="Teacher authorization required to view payslip PDF.")

    slip = (
        db.query(FacultyPayslip)
        .filter(FacultyPayslip.institute_id == inst.id, FacultyPayslip.id == payslip_id)
        .first()
    )
    if not slip:
        raise HTTPException(status_code=404, detail="Faculty payslip not found.")
    if not teacher.is_payroll_admin and slip.teacher_id != teacher.id:
        raise HTTPException(status_code=403, detail="Unauthorized to view another faculty member's payslip.")

    pdf_bytes = build_faculty_payslip_pdf(inst, slip)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="Payslip_{slip.payslip_no}.pdf"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


# ---------------------------------------------------------
# Feature 5: Compressed Bulk Entry Vault (Excel / PDF / Photo)
# ---------------------------------------------------------
MAX_BULK_UPLOAD_BYTES = 15 * 1024 * 1024


def _detect_bulk_mime(raw_bytes: bytes, hinted_type: Optional[str], filename: str) -> Optional[str]:
    low_name = (filename or "").strip().lower()
    low_hint = (hinted_type or "").split(";")[0].strip().lower()
    if raw_bytes.startswith(b"%PDF-"):
        return "application/pdf"
    if raw_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return "image/webp"
    if raw_bytes.startswith(b"PK\x03\x04") or low_name.endswith(".xlsx"):
        return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    if low_name.endswith(".xls"):
        return "application/vnd.ms-excel"
    if low_name.endswith(".csv"):
        return "text/csv"
    allowed = {
        "application/pdf",
        "image/jpeg",
        "image/jpg",
        "image/png",
        "image/webp",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-excel",
        "text/csv",
        "application/csv",
    }
    if low_hint in allowed:
        if low_hint == "image/jpg":
            return "image/jpeg"
        if low_hint == "application/csv":
            return "text/csv"
        return low_hint
    ext = low_name.rsplit(".", 1)[-1] if "." in low_name else ""
    return {
        "pdf": "application/pdf",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "png": "image/png",
        "webp": "image/webp",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xls": "application/vnd.ms-excel",
        "csv": "text/csv",
    }.get(ext)


def _serialize_bulk_file(row: BulkDataArchive, inst_code: str) -> Dict[str, Any]:
    orig = int(row.original_bytes or 0)
    stored = int(row.stored_bytes or 0)
    saved_pct = round(((orig - stored) / orig) * 100.0, 1) if orig > 0 and orig > stored else 0.0
    return {
        "id": row.id,
        "title": row.title,
        "category": row.category,
        "filename": row.filename,
        "file_kind": row.file_kind,
        "content_type": row.content_type,
        "original_bytes": orig,
        "stored_bytes": stored,
        "saved_pct": saved_pct,
        "notes": row.notes or "",
        "uploaded_by": row.uploaded_by or "Faculty",
        "created_at": row.created_at.strftime("%Y-%m-%d %I:%M %p") if row.created_at else "",
        "download_url": f"/api/institutes/{inst_code}/bulk-files/{row.id}/download",
    }


@router.get("/api/institutes/{institute_code}/bulk-files")
def list_bulk_files(
    institute_code: str,
    category: Optional[str] = Query(default=None),
    token: Optional[str] = Query(default=None),
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    teacher_session: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    teacher = _resolve_teacher_from_header_or_query(db, inst.id, x_teacher_token or teacher_session or token)
    if not teacher:
        raise HTTPException(status_code=401, detail="Teacher authorization required.")
    if not teacher_has_module_access(teacher, "enquiries"):
        raise HTTPException(status_code=403, detail="Access restricted. Ask Admin to assign Enquiries access to your faculty account.")

    q = db.query(BulkDataArchive).filter(BulkDataArchive.institute_id == inst.id)
    if category and category.strip() and category.strip().lower() != "all":
        q = q.filter(BulkDataArchive.category == category.strip())
    rows = q.order_by(BulkDataArchive.id.desc()).all()
    total_orig = sum(int(r.original_bytes or 0) for r in rows)
    total_stored = sum(int(r.stored_bytes or 0) for r in rows)
    return {
        "summary": {
            "count": len(rows),
            "original_bytes": total_orig,
            "stored_bytes": total_stored,
            "saved_pct": round(((total_orig - total_stored) / total_orig) * 100.0, 1) if total_orig > total_stored else 0.0,
        },
        "files": [_serialize_bulk_file(r, inst.code) for r in rows],
    }


@router.post("/api/institutes/{institute_code}/bulk-files")
async def upload_bulk_file(
    institute_code: str,
    request: Request,
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    teacher_session: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    teacher = _resolve_teacher_from_header_or_query(db, inst.id, x_teacher_token or teacher_session)
    if not teacher:
        raise HTTPException(status_code=401, detail="Teacher authorization required.")
    if not teacher_has_module_access(teacher, "enquiries"):
        raise HTTPException(status_code=403, detail="Access restricted. Ask Admin to assign Enquiries access to your faculty account.")

    ct = request.headers.get("content-type", "")
    title = ""
    category = "Bulk Entry"
    notes = ""
    filename = "bulk_data.xlsx"
    hinted_mime: Optional[str] = None

    if "multipart/form-data" in ct:
        form = await request.form()
        up = form.get("file") or form.get("document")
        if up is None or not hasattr(up, "read"):
            raise HTTPException(status_code=400, detail="Please attach an Excel, CSV, PDF, or photo file.")
        raw_bytes = await up.read()
        filename = str(getattr(up, "filename", None) or form.get("filename") or "bulk_data.xlsx").strip()
        hinted_mime = getattr(up, "content_type", None)
        title = str(form.get("title") or "").strip()
        category = str(form.get("category") or "Bulk Entry").strip()
        notes = str(form.get("notes") or "").strip()
    else:
        try:
            body = await request.json()
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid upload payload.") from exc
        b64 = str(body.get("file_base64") or "").strip()
        if not b64:
            raise HTTPException(status_code=400, detail="file_base64 or multipart file is required.")
        if b64.startswith("data:") and ";base64," in b64:
            hdr, b64 = b64.split(";base64,", 1)
            hinted_mime = hinted_mime or hdr.replace("data:", "").strip()
        try:
            raw_bytes = base64.b64decode(b64, validate=False)
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid base64 file content.") from exc
        filename = str(body.get("filename") or "bulk_data.xlsx").strip()
        hinted_mime = body.get("content_type") or hinted_mime
        title = str(body.get("title") or "").strip()
        category = str(body.get("category") or "Bulk Entry").strip()
        notes = str(body.get("notes") or "").strip()

    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw_bytes) > MAX_BULK_UPLOAD_BYTES:
        raise HTTPException(status_code=400, detail="Bulk file must be under 15 MB.")

    mime = _detect_bulk_mime(raw_bytes, hinted_mime, filename)
    if not mime:
        raise HTTPException(status_code=400, detail="Only Excel (.xlsx/.xls/.csv), PDF, or image files are supported.")

    stored_bytes, out_mime, out_filename, file_kind = compress_bulk_upload(raw_bytes, mime, filename)
    obj_key = storage.build_object_key(inst.code, "bulk_vault", int(time.time()), out_filename)
    stored_key, pg_file_bytes = storage.store_blob(obj_key, stored_bytes, content_type=out_mime or "application/octet-stream")
    row = BulkDataArchive(
        institute_id=inst.id,
        title=title or out_filename,
        category=category or "Bulk Entry",
        filename=out_filename,
        file_kind=file_kind,
        content_type=out_mime,
        original_bytes=len(raw_bytes),
        stored_bytes=len(stored_bytes),
        file_data=pg_file_bytes,
        file_storage_key=stored_key,
        notes=notes or None,
        uploaded_by=teacher.name,
        created_at=get_ist_now(),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"status": "ok", "file": _serialize_bulk_file(row, inst.code)}


@router.get("/api/institutes/{institute_code}/bulk-files/{file_id}/download")
def download_bulk_file(
    institute_code: str,
    file_id: int,
    request: Request,
    token: Optional[str] = Query(default=None),
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    teacher_session: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    teacher = _resolve_teacher_from_header_or_query(db, inst.id, x_teacher_token or teacher_session or token)
    if not teacher:
        raise HTTPException(status_code=401, detail="Teacher authorization required to download bulk archive.")
    if not teacher_has_module_access(teacher, "enquiries"):
        raise HTTPException(status_code=403, detail="Access restricted. Ask Admin to assign Enquiries access to your faculty account.")

    row = (
        db.query(BulkDataArchive)
        .filter(BulkDataArchive.institute_id == inst.id, BulkDataArchive.id == file_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Bulk archive file not found.")

    raw_stored = storage.load_blob(getattr(row, "file_storage_key", None), row.file_data)
    if not raw_stored:
        raise HTTPException(status_code=404, detail="Bulk archive file not found.")
    etag = compute_doc_etag(row.id, raw_stored)
    cache_hdr = "private, max-age=86400"
    if_none_match = (request.headers.get("if-none-match") or "").strip()
    if if_none_match and etag in if_none_match:
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": cache_hdr})

    cd = build_content_disposition("attachment", row.filename, fallback="bulk_data.xlsx")
    plain_bytes, gz_bytes = unpack_stored_document(raw_stored)
    accepts_gzip = "gzip" in (request.headers.get("accept-encoding") or "").lower()
    if gz_bytes is not None and accepts_gzip:
        return Response(
            content=gz_bytes,
            media_type=row.content_type or "application/octet-stream",
            headers={
                "Content-Encoding": "gzip",
                "Vary": "Accept-Encoding",
                "ETag": etag,
                "Content-Disposition": cd,
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": cache_hdr,
            },
        )
    return Response(
        content=plain_bytes,
        media_type=row.content_type or "application/octet-stream",
        headers={
            "ETag": etag,
            "Content-Disposition": cd,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": cache_hdr,
        },
    )


@router.delete("/api/institutes/{institute_code}/bulk-files/{file_id}")
def delete_bulk_file(
    institute_code: str,
    file_id: int,
    teacher: Teacher = Depends(require_teacher_module_access("enquiries")),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    row = (
        db.query(BulkDataArchive)
        .filter(BulkDataArchive.institute_id == inst.id, BulkDataArchive.id == file_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Bulk archive file not found.")
    if getattr(row, "file_storage_key", None):
        storage.delete_blob(row.file_storage_key)
    db.delete(row)
    db.commit()
    return {"status": "ok"}


# ---------------------------------------------------------
# Feature 6: Batch-Wise Cumulative Test Compilation & Excel Export
# ---------------------------------------------------------
def _compile_batch_cumulative_tests(
    db: Session,
    inst: Institute,
    grade: str = "All",
) -> Dict[str, Any]:
    clean_grade = (grade or "All").strip()
    is_all = clean_grade.lower() in ("", "all", "all batches")

    students_q = db.query(Student).filter(Student.institute_id == inst.id)
    students_all = students_q.order_by(Student.name.asc(), Student.student_id.asc()).all()
    if is_all:
        batch_students = students_all
    else:
        target_low = clean_grade.lower()
        batch_students = [
            s for s in students_all if (s.grade or "").strip().lower() == target_low
        ]

    batch_sids = {s.student_id for s in batch_students}
    all_tests = (
        db.query(Test)
        .filter(Test.institute_id == inst.id)
        .order_by(Test.test_date.asc(), Test.id.asc())
        .all()
    )

    test_ids = [t.id for t in all_tests]
    all_scores = (
        db.query(TestScore).filter(TestScore.test_id.in_(test_ids)).all()
        if test_ids
        else []
    )
    scores_by_test_and_sid: Dict[tuple[int, str], TestScore] = {
        (sc.test_id, sc.student_id): sc for sc in all_scores
    }

    if is_all:
        compiled_tests = all_tests
    else:
        target_low = clean_grade.lower()
        test_ids_with_batch_scores = {
            sc.test_id for sc in all_scores if sc.student_id in batch_sids
        }
        compiled_tests = [
            t
            for t in all_tests
            if (t.grade or "").strip().lower() == target_low or t.id in test_ids_with_batch_scores
        ]

    tests_meta: List[Dict[str, Any]] = []
    for t in compiled_tests:
        t_scores = [
            scores_by_test_and_sid[(t.id, sid)]
            for sid in batch_sids
            if (t.id, sid) in scores_by_test_and_sid
        ]
        avg_t = round(sum(float(x.percentage or 0.0) for x in t_scores) / len(t_scores), 1) if t_scores else 0.0
        tests_meta.append({
            "id": t.id,
            "name": t.name,
            "subject": t.subject,
            "grade": t.grade or "All",
            "max_marks": t.max_marks,
            "test_date": t.test_date.strftime("%Y-%m-%d") if t.test_date else None,
            "graded_count": len(t_scores),
            "avg_pct": avg_t,
        })

    rows: List[Dict[str, Any]] = []
    for st in batch_students:
        per_test: Dict[str, Dict[str, Any]] = {}
        total_obt = 0.0
        total_max = 0.0
        pcts: List[float] = []
        for t in compiled_tests:
            sc = scores_by_test_and_sid.get((t.id, st.student_id))
            if sc is not None:
                obt = float(sc.marks_obtained or 0.0)
                pct = float(sc.percentage or 0.0)
                total_obt += obt
                total_max += float(t.max_marks or 0.0)
                pcts.append(pct)
                per_test[str(t.id)] = {
                    "marks_obtained": round(obt, 2),
                    "percentage": round(pct, 1),
                    "remarks": sc.remarks,
                }
        overall_pct = round((total_obt / total_max) * 100.0, 1) if total_max > 0 else 0.0
        best_pct = round(max(pcts), 1) if pcts else 0.0
        growth_pct = round(pcts[-1] - pcts[0], 1) if len(pcts) >= 2 else 0.0
        rows.append({
            "student_id": st.student_id,
            "student_name": st.name,
            "grade": st.grade or "",
            "tests_taken": len(pcts),
            "total_obtained": round(total_obt, 2),
            "total_max": round(total_max, 2),
            "overall_pct": overall_pct,
            "best_pct": best_pct,
            "growth_pct": growth_pct,
            "scores_by_test": per_test,
        })

    rows.sort(key=lambda r: (-r["overall_pct"], -r["tests_taken"], r["student_name"].lower()))
    for idx, r in enumerate(rows, start=1):
        r["rank"] = idx

    batch_avg = round(sum(r["overall_pct"] for r in rows) / len(rows), 1) if rows else 0.0
    return {
        "batch": "All Batches" if is_all else clean_grade,
        "student_count": len(rows),
        "test_count": len(tests_meta),
        "batch_average_pct": batch_avg,
        "tests": tests_meta,
        "students": rows,
    }


@router.get("/api/institutes/{institute_code}/tests/cumulative-batch")
def get_batch_cumulative_tests(
    institute_code: str,
    grade: str = Query(default="All"),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    return _compile_batch_cumulative_tests(db, inst, grade=grade)


@router.get("/api/institutes/{institute_code}/tests/cumulative-batch/export")
def export_batch_cumulative_tests_excel(
    institute_code: str,
    grade: str = Query(default="All"),
    token: Optional[str] = Query(default=None),
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    teacher_session: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    if x_teacher_token or teacher_session or token:
        # Validate token cleanly when supplied; still supports institute portal open views when token absent
        teacher = _resolve_teacher_from_header_or_query(db, inst.id, x_teacher_token or teacher_session or token)
        if not teacher:
            raise HTTPException(status_code=401, detail="Invalid teacher session.")

    compiled = _compile_batch_cumulative_tests(db, inst, grade=grade)
    now_str = get_ist_now().strftime("%Y-%m-%d %I:%M %p")
    xlsx_bytes = build_batch_cumulative_excel(
        inst_name=inst.name,
        batch_label=compiled["batch"],
        rows=compiled["students"],
        tests_meta=compiled["tests"],
        generated_at_str=now_str,
    )
    safe_batch = "".join(ch if ch.isalnum() else "_" for ch in compiled["batch"]).strip("_") or "All"
    cd = build_content_disposition("attachment", f"{inst.code}_{safe_batch}_cumulative_test_scores.xlsx", fallback="cumulative_scores.xlsx")
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": cd,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
        },
    )


# ---------------------------------------------------------
# Feature 8: Faculty Leave Applications, Admin Approval & Yearly Record
# ---------------------------------------------------------
LEAVE_TYPES = ("Casual", "Sick", "Earned", "Emergency", "Unpaid")
LEAVE_STATUSES = ("pending", "approved", "rejected")


class LeaveApplyCreate(BaseModel):
    start_date: str  # YYYY-MM-DD
    end_date: Optional[str] = None
    leave_days: Optional[float] = None
    leave_type: str = "Casual"
    reason: Optional[str] = None
    teacher_id: Optional[int] = None  # Admin-only override if logging on behalf of faculty


class LeaveDecisionUpdate(BaseModel):
    decision: str  # 'approved' or 'rejected'
    admin_note: Optional[str] = None


def _serialize_teacher_leave(lv: TeacherLeave, teacher: Optional[Teacher] = None) -> Dict[str, Any]:
    return {
        "id": lv.id,
        "teacher_id": lv.teacher_id,
        "teacher_name": teacher.name if teacher else f"Faculty #{lv.teacher_id}",
        "teacher_phone": teacher.phone if teacher else "",
        "teacher_subject": teacher.subject if teacher else "",
        "start_date": lv.start_date,
        "end_date": lv.end_date,
        "leave_days": round(float(lv.leave_days or 1.0), 1),
        "leave_year": int(lv.leave_year),
        "leave_type": lv.leave_type or "Casual",
        "reason": lv.reason or "",
        "status": (lv.status or "pending").lower(),
        "admin_note": lv.admin_note or "",
        "reviewed_by_name": lv.reviewed_by_name or "",
        "reviewed_at": lv.reviewed_at.strftime("%Y-%m-%d %I:%M %p") if lv.reviewed_at else None,
        "applied_at": lv.created_at.strftime("%Y-%m-%d %I:%M %p") if lv.created_at else "",
    }


@router.get("/api/institutes/{institute_code}/teacher-leaves")
def list_teacher_leaves(
    institute_code: str,
    year: Optional[int] = Query(default=None),
    teacher_id: Optional[int] = Query(default=None),
    status: Optional[str] = Query(default=None),
    teacher: Teacher = Depends(require_teacher_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    selected_year = int(year) if year else get_ist_now().year

    teachers = db.query(Teacher).filter(Teacher.institute_id == inst.id).order_by(Teacher.name.asc()).all()
    teacher_map = {t.id: t for t in teachers}

    # Regular teachers see ONLY their own leave record; Payroll Admin sees all institute faculty leaves
    base_q = db.query(TeacherLeave).filter(TeacherLeave.institute_id == inst.id)
    if not teacher.is_payroll_admin:
        base_q = base_q.filter(TeacherLeave.teacher_id == teacher.id)
    elif teacher_id is not None:
        base_q = base_q.filter(TeacherLeave.teacher_id == teacher_id)

    all_for_scope = base_q.order_by(TeacherLeave.start_date.desc(), TeacherLeave.id.desc()).all()
    year_rows = [r for r in all_for_scope if int(r.leave_year or 0) == selected_year]

    clean_status = (status or "").strip().lower()
    filtered_rows = [
        r for r in year_rows
        if clean_status in ("", "all") or (r.status or "pending").lower() == clean_status
    ]

    # Per-teacher yearly summary (shows exactly when leave was taken and total days in that year)
    scope_teachers = teachers if teacher.is_payroll_admin else [teacher]
    yearly_by_tid: Dict[int, Dict[str, Any]] = {}
    for t in scope_teachers:
        yearly_by_tid[t.id] = {
            "teacher_id": t.id,
            "teacher_name": t.name,
            "teacher_phone": t.phone,
            "teacher_subject": t.subject or "",
            "year": selected_year,
            "approved_days": 0.0,
            "approved_count": 0,
            "pending_count": 0,
            "rejected_count": 0,
            "taken_dates": [],
        }

    for lv in year_rows:
        entry = yearly_by_tid.get(lv.teacher_id)
        if not entry:
            continue
        st = (lv.status or "pending").lower()
        days_val = round(float(lv.leave_days or 1.0), 1)
        if st == "approved":
            entry["approved_count"] += 1
            entry["approved_days"] = round(entry["approved_days"] + days_val, 1)
            entry["taken_dates"].append(
                {
                    "id": lv.id,
                    "start_date": lv.start_date,
                    "end_date": lv.end_date,
                    "leave_days": days_val,
                    "leave_type": lv.leave_type or "Casual",
                    "reason": lv.reason or "",
                }
            )
        elif st == "pending":
            entry["pending_count"] += 1
        elif st == "rejected":
            entry["rejected_count"] += 1

    all_years = sorted({int(r.leave_year) for r in all_for_scope if r.leave_year} | {get_ist_now().year}, reverse=True)
    own_stats = yearly_by_tid.get(teacher.id, {
        "teacher_id": teacher.id,
        "teacher_name": teacher.name,
        "year": selected_year,
        "approved_days": 0.0,
        "approved_count": 0,
        "pending_count": 0,
        "rejected_count": 0,
        "taken_dates": [],
    })

    return {
        "year": selected_year,
        "available_years": all_years,
        "is_payroll_admin": bool(teacher.is_payroll_admin),
        "summary": {
            "total_requests": len(year_rows),
            "pending_count": sum(1 for r in year_rows if (r.status or "").lower() == "pending"),
            "approved_count": sum(1 for r in year_rows if (r.status or "").lower() == "approved"),
            "approved_days": round(sum(float(r.leave_days or 0.0) for r in year_rows if (r.status or "").lower() == "approved"), 1),
            "rejected_count": sum(1 for r in year_rows if (r.status or "").lower() == "rejected"),
        },
        "my_yearly_summary": own_stats,
        "faculty_yearly_totals": list(yearly_by_tid.values()),
        "leaves": [_serialize_teacher_leave(r, teacher_map.get(r.teacher_id)) for r in filtered_rows],
    }


@router.post("/api/institutes/{institute_code}/teacher-leaves")
def apply_teacher_leave(
    institute_code: str,
    req: LeaveApplyCreate,
    background_tasks: BackgroundTasks,
    teacher: Teacher = Depends(require_teacher_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)

    target_teacher = teacher
    if req.teacher_id is not None and req.teacher_id != teacher.id:
        if not teacher.is_payroll_admin:
            raise HTTPException(status_code=403, detail="Only Payroll Admin can apply leave on behalf of another faculty member.")
        found = db.query(Teacher).filter(Teacher.institute_id == inst.id, Teacher.id == req.teacher_id, Teacher.is_active == True).first()
        if not found:
            raise HTTPException(status_code=404, detail="Target faculty member not found.")
        target_teacher = found

    s_raw = _normalize_ymd(req.start_date)
    e_raw = _normalize_ymd(req.end_date) if req.end_date and req.end_date.strip() else s_raw
    try:
        s_dt = datetime.strptime(s_raw, "%Y-%m-%d").date()
        e_dt = datetime.strptime(e_raw, "%Y-%m-%d").date()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Dates must be in YYYY-MM-DD format.") from exc
    if e_dt < s_dt:
        raise HTTPException(status_code=400, detail="End date cannot be earlier than start date.")

    calc_days = float((e_dt - s_dt).days + 1)
    if req.leave_days is not None and float(req.leave_days) > 0:
        days_val = round(float(req.leave_days), 1)
    else:
        days_val = round(calc_days, 1)

    clean_type = (req.leave_type or "Casual").strip()
    if clean_type not in LEAVE_TYPES:
        clean_type = "Casual"

    lv = TeacherLeave(
        institute_id=inst.id,
        teacher_id=target_teacher.id,
        start_date=s_raw,
        end_date=e_raw,
        leave_days=days_val,
        leave_year=s_dt.year,
        leave_type=clean_type,
        reason=(req.reason or "").strip() or None,
        status="pending",
        created_at=get_ist_now(),
    )
    db.add(lv)
    db.commit()
    db.refresh(lv)
    cache.invalidate_institute(inst.id, "teachers")

    # Notify Payroll Admins on bound push device
    admin_tokens = [
        t.trusted_push_token
        for t in db.query(Teacher).filter(
            Teacher.institute_id == inst.id,
            Teacher.is_payroll_admin == True,
            Teacher.is_active == True,
        ).all()
        if t.trusted_push_token
    ]
    if admin_tokens:
        date_span = s_raw if s_raw == e_raw else f"{s_raw} to {e_raw}"
        background_tasks.add_task(
            send_expo_push_batch,
            [
                {
                    "to": tok,
                    "title": f"Leave Applied • {target_teacher.name}",
                    "body": f"{clean_type} leave ({days_val:g}d: {date_span}) awaits your approval.",
                    "data": {"type": "FACULTY_LEAVE_APPLIED", "leave_id": lv.id, "institute_code": inst.code},
                }
                for tok in admin_tokens
            ],
        )

    return {"status": "ok", "leave": _serialize_teacher_leave(lv, target_teacher)}


@router.put("/api/institutes/{institute_code}/teacher-leaves/{leave_id}/decision")
def decide_teacher_leave(
    institute_code: str,
    leave_id: int,
    req: LeaveDecisionUpdate,
    background_tasks: BackgroundTasks,
    admin_teacher: Teacher = Depends(require_payroll_admin_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    lv = (
        db.query(TeacherLeave)
        .filter(TeacherLeave.institute_id == inst.id, TeacherLeave.id == leave_id)
        .first()
    )
    if not lv:
        raise HTTPException(status_code=404, detail="Leave application not found.")

    clean_dec = (req.decision or "").strip().lower()
    if clean_dec not in ("approved", "rejected"):
        raise HTTPException(status_code=400, detail="Decision must be 'approved' or 'rejected'.")

    lv.status = clean_dec
    lv.admin_note = (req.admin_note or "").strip() or None
    lv.reviewed_by_teacher_id = admin_teacher.id
    lv.reviewed_by_name = admin_teacher.name
    lv.reviewed_at = get_ist_now()
    db.commit()
    db.refresh(lv)
    cache.invalidate_institute(inst.id, "teachers")

    target_teacher = db.query(Teacher).filter(Teacher.id == lv.teacher_id).first()
    if target_teacher and target_teacher.trusted_push_token:
        date_span = lv.start_date if lv.start_date == lv.end_date else f"{lv.start_date} to {lv.end_date}"
        background_tasks.add_task(
            send_expo_push_notification,
            target_teacher.trusted_push_token,
            title=f"Leave {clean_dec.title()} • {inst.name}",
            body=f"Your {lv.leave_type} leave ({date_span}) was {clean_dec} by {admin_teacher.name}.",
            data={"type": "FACULTY_LEAVE_DECISION", "leave_id": lv.id, "status": clean_dec, "institute_code": inst.code},
        )

    return {"status": "ok", "leave": _serialize_teacher_leave(lv, target_teacher)}


@router.delete("/api/institutes/{institute_code}/teacher-leaves/{leave_id}")
def delete_teacher_leave(
    institute_code: str,
    leave_id: int,
    teacher: Teacher = Depends(require_teacher_session),
    db: Session = Depends(get_db),
):
    inst = _get_institute_or_404(db, institute_code)
    lv = (
        db.query(TeacherLeave)
        .filter(TeacherLeave.institute_id == inst.id, TeacherLeave.id == leave_id)
        .first()
    )
    if not lv:
        raise HTTPException(status_code=404, detail="Leave application not found.")
    if not teacher.is_payroll_admin:
        if lv.teacher_id != teacher.id:
            raise HTTPException(status_code=403, detail="Cannot delete another faculty member's leave request.")
        if (lv.status or "").lower() != "pending":
            raise HTTPException(status_code=403, detail="Only pending leave applications can be withdrawn by faculty.")
    db.delete(lv)
    db.commit()
    cache.invalidate_institute(inst.id, "teachers")
    return {"status": "ok"}


