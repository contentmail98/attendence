"""Authentication, PBKDF2 PIN hashing, RFC 6238 TOTP, and device-bound session tokens.

Pure Python stdlib cryptography (no extra pip dependencies). Keeps Payroll Admin
protection 100% free via device binding, Push-delivered OTP to the bound device,
Super Admin one-time codes, and optional Google/Microsoft Authenticator TOTP.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import struct
import threading
import time
from typing import Any, Dict, Optional

from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from database import Institute, PlatformSetting, Teacher, get_db

SESSION_TTL_SECONDS = 60 * 60 * 24 * 30  # 30 days

_secret_lock = threading.Lock()
_cached_hmac_secret: Optional[bytes] = None


def get_signing_secret(db: Session) -> bytes:
    """Return persistent HMAC secret (env APP_AUTH_SECRET or DB-persisted random key)."""
    global _cached_hmac_secret
    env_val = os.getenv("APP_AUTH_SECRET", "").strip()
    if env_val:
        return env_val.encode("utf-8")

    with _secret_lock:
        if _cached_hmac_secret is not None:
            return _cached_hmac_secret
        row = db.query(PlatformSetting).filter(PlatformSetting.key == "auth_hmac_secret").first()
        if row and row.value:
            _cached_hmac_secret = row.value.encode("utf-8")
            return _cached_hmac_secret

        generated = secrets.token_hex(32)
        db.add(PlatformSetting(key="auth_hmac_secret", value=generated))
        try:
            db.commit()
        except Exception:
            db.rollback()
            row = db.query(PlatformSetting).filter(PlatformSetting.key == "auth_hmac_secret").first()
            if row and row.value:
                _cached_hmac_secret = row.value.encode("utf-8")
                return _cached_hmac_secret
        _cached_hmac_secret = generated.encode("utf-8")
        return _cached_hmac_secret


def hash_pin(pin: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", pin.strip().encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"pbkdf2_sha256${salt}${dk.hex()}"


def verify_pin(pin: str, stored_hash: Optional[str]) -> bool:
    if not pin or not stored_hash or "$" not in stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "pbkdf2_sha256":
        return False
    _, salt, expected_hex = parts
    dk = hashlib.pbkdf2_hmac("sha256", pin.strip().encode("utf-8"), salt.encode("utf-8"), 100_000)
    return hmac.compare_digest(dk.hex(), expected_hex)


def generate_totp_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def compute_totp_code(secret_b32: str, counter: int, digits: int = 6) -> str:
    padded = secret_b32.strip().upper()
    rem = len(padded) % 8
    if rem:
        padded += "=" * (8 - rem)
    key = base64.b32decode(padded, casefold=True)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code_int = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(code_int % (10**digits)).zfill(digits)


def verify_totp_code(secret_b32: Optional[str], code: str, window: int = 1) -> bool:
    if not secret_b32 or not code:
        return False
    clean = code.strip()
    if not clean.isdigit() or len(clean) != 6:
        return False
    current_step = int(time.time() // 30)
    for delta in range(-window, window + 1):
        candidate = compute_totp_code(secret_b32, current_step + delta)
        if hmac.compare_digest(candidate, clean):
            return True
    return False


def build_otpauth_uri(institute_code: str, phone: str, secret_b32: str) -> str:
    label = f"AttendanceHub:{institute_code.upper()}-{phone}"
    return f"otpauth://totp/{label}?secret={secret_b32}&issuer=AttendanceHub"


def generate_six_digit_otp() -> str:
    return str(secrets.randbelow(900000) + 100000)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _b64url_decode(text: str) -> bytes:
    rem = len(text) % 4
    if rem:
        text += "=" * (4 - rem)
    return base64.urlsafe_b64decode(text.encode("ascii"))


def issue_session_token(
    db: Session,
    *,
    institute_id: int,
    teacher: Teacher,
    device_id: Optional[str] = None,
) -> str:
    payload = {
        "inst_id": institute_id,
        "teacher_id": teacher.id,
        "is_payroll_admin": bool(teacher.is_payroll_admin),
        "device_id": device_id or "",
        "exp": int(time.time()) + SESSION_TTL_SECONDS,
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    body = _b64url_encode(raw)
    sig = hmac.new(get_signing_secret(db), body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64url_encode(sig)}"


def verify_session_token(db: Session, token: str) -> Optional[Dict[str, Any]]:
    if not token or "." not in token:
        return None
    try:
        body, sig_b64 = token.strip().split(".", 1)
        expected_sig = hmac.new(get_signing_secret(db), body.encode("ascii"), hashlib.sha256).digest()
        provided_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            return None
        payload = json.loads(_b64url_decode(body).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def serialize_institute_meta(inst: Institute) -> Dict[str, Any]:
    has_logo = bool(getattr(inst, "logo_data", None))
    logo_tag = len(inst.logo_data) if has_logo else 0
    return {
        "id": inst.id,
        "code": inst.code,
        "name": inst.name,
        "contact_phone": inst.contact_phone or "",
        "contact_email": inst.contact_email or "",
        "address": inst.address or "",
        "payslip_tagline": getattr(inst, "payslip_tagline", None) or "",
        "payslip_reg_no": getattr(inst, "payslip_reg_no", None) or "",
        "payslip_signatory": getattr(inst, "payslip_signatory", None) or "",
        "payslip_footer": getattr(inst, "payslip_footer", None) or "",
        "branding_configured": bool(getattr(inst, "branding_configured", False)),
        "has_logo": has_logo,
        "logo_url": f"/api/institutes/{inst.code}/branding/logo?v={logo_tag}" if has_logo else None,
    }


def serialize_teacher_summary(t: Teacher, inst_code: str = "") -> Dict[str, Any]:
    basic = round(float(getattr(t, "basic_salary", 0.0) or 0.0), 2)
    hra = round(float(getattr(t, "hra", 0.0) or 0.0), 2)
    other_allowances = round(float(getattr(t, "other_allowances", 0.0) or 0.0), 2)
    tds = round(float(getattr(t, "tds_deduction", 0.0) or 0.0), 2)
    other_ded = round(float(getattr(t, "other_deductions", 0.0) or 0.0), 2)
    gross = round(basic + hra + other_allowances, 2)
    net = round(max(0.0, gross - tds - other_ded), 2)
    has_doc = bool(getattr(t, "address_doc_data", None))
    return {
        "id": t.id,
        "name": t.name,
        "phone": t.phone,
        "subject": t.subject,
        "biometric_id": getattr(t, "biometric_id", None) or "",
        "address": getattr(t, "address", None) or "",
        "has_address_doc": has_doc,
        "address_doc_name": getattr(t, "address_doc_name", None) or "",
        "address_doc_url": f"/api/institutes/{inst_code}/teachers/{t.id}/address-doc" if (has_doc and inst_code) else None,
        "basic_salary": basic,
        "hra": hra,
        "other_allowances": other_allowances,
        "tds_deduction": tds,
        "other_deductions": other_ded,
        "gross_salary": gross,
        "net_salary": net,
        "is_active": bool(t.is_active),
        "is_payroll_admin": bool(t.is_payroll_admin),
        "has_bound_device": bool(t.bound_device_id),
        "bound_device_label": t.bound_device_label,
    }


def require_teacher_session(
    institute_code: str,
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    db: Session = Depends(get_db),
) -> Teacher:
    """Authenticate an active Teacher session for the target institute and enforce Payroll device lock."""
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    if not x_teacher_token:
        raise HTTPException(
            status_code=401,
            detail="Teacher authorization required. Please verify with a registered faculty account.",
        )

    claims = verify_session_token(db, x_teacher_token)
    if not claims or claims.get("inst_id") != inst.id:
        raise HTTPException(status_code=401, detail="Invalid or expired teacher session.")

    teacher = (
        db.query(Teacher)
        .filter(
            Teacher.id == claims.get("teacher_id"),
            Teacher.institute_id == inst.id,
            Teacher.is_active == True,
        )
        .first()
    )
    if not teacher:
        raise HTTPException(status_code=401, detail="Faculty account is no longer active.")

    if teacher.is_payroll_admin and teacher.bound_device_id:
        token_device = (claims.get("device_id") or "").strip()
        if not token_device or token_device != teacher.bound_device_id:
            raise HTTPException(
                status_code=401,
                detail="This Payroll Admin session was bound or transferred to another device. Please sign in again.",
            )

    return teacher


def require_payroll_admin_session(
    teacher: Teacher = Depends(require_teacher_session),
) -> Teacher:
    """Restrict access strictly to the Super Admin-assigned Payroll Teacher."""
    if not teacher.is_payroll_admin:
        raise HTTPException(
            status_code=403,
            detail="Only the Super Admin-assigned Teacher can generate or manage faculty payslips.",
        )
    return teacher


SUPER_ADMIN_USERNAME = os.getenv("SUPER_ADMIN_USERNAME", "sysadmin")
SUPER_ADMIN_PASSWORD = os.getenv("SUPER_ADMIN_PASSWORD", "systemadmin")
SUPER_ADMIN_TTL_SECONDS = 60 * 60 * 24 * 7  # 7 days


def verify_super_admin_credentials(username: str, password: str) -> bool:
    u_ok = hmac.compare_digest((username or "").strip(), SUPER_ADMIN_USERNAME)
    p_ok = hmac.compare_digest(password or "", SUPER_ADMIN_PASSWORD)
    return u_ok and p_ok


def issue_super_admin_token(db: Session) -> str:
    payload = {
        "role": "super_admin",
        "username": SUPER_ADMIN_USERNAME,
        "exp": int(time.time()) + SUPER_ADMIN_TTL_SECONDS,
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    body = _b64url_encode(raw)
    sig = hmac.new(get_signing_secret(db), body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64url_encode(sig)}"


def require_super_admin_session(
    x_super_admin_token: Optional[str] = Header(default=None, alias="X-Super-Admin-Token"),
    db: Session = Depends(get_db),
) -> str:
    if not x_super_admin_token:
        raise HTTPException(status_code=401, detail="Super Admin login required.")
    claims = verify_session_token(db, x_super_admin_token)
    if not claims or claims.get("role") != "super_admin":
        raise HTTPException(status_code=401, detail="Invalid or expired Super Admin session.")
    return str(claims.get("username") or SUPER_ADMIN_USERNAME)
