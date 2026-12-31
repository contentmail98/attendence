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

from fastapi import Cookie, Depends, Header, HTTPException, Request, Response
from sqlalchemy.orm import Session

try:
    from argon2 import PasswordHasher, Type as Argon2Type  # type: ignore
    from argon2.exceptions import VerifyMismatchError  # type: ignore

    _ARGON2_HASHER = PasswordHasher(type=Argon2Type.ID, time_cost=2, memory_cost=65536, parallelism=2)
except ImportError:  # pragma: no cover - stdlib scrypt fallback when argon2-cffi unavailable
    _ARGON2_HASHER = None
    VerifyMismatchError = Exception  # type: ignore

from database import Institute, PlatformSetting, Teacher, get_db

ROLE_SUPER_ADMIN = "super_admin"
ROLE_PAYROLL_ADMIN = "payroll_admin"
ROLE_TEACHER = "teacher"
ROLE_PARENT = "parent"

TEACHER_COOKIE_NAME = "teacher_session"
SUPER_ADMIN_COOKIE_NAME = "sa_session"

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
    """Hash passwords/PINs using Argon2id (or stdlib scrypt fallback)."""
    clean = (pin or "").strip()
    if _ARGON2_HASHER is not None:
        return _ARGON2_HASHER.hash(clean)
    salt = secrets.token_bytes(16)
    dk = hashlib.scrypt(clean.encode("utf-8"), salt=salt, n=16384, r=8, p=1, dklen=32)
    return f"scrypt$16384$8$1${salt.hex()}${dk.hex()}"


def verify_pin(pin: str, stored_hash: Optional[str]) -> bool:
    """Verify PIN/password against Argon2id, scrypt, or legacy PBKDF2-SHA256 hashes."""
    if not pin or not stored_hash:
        return False
    clean = pin.strip()
    if stored_hash.startswith("$argon2"):
        if _ARGON2_HASHER is None:
            return False
        try:
            return bool(_ARGON2_HASHER.verify(stored_hash, clean))
        except Exception:
            return False
    if stored_hash.startswith("scrypt$"):
        parts = stored_hash.split("$")
        if len(parts) != 6:
            return False
        try:
            _, n_s, r_s, p_s, salt_hex, expected_hex = parts
            dk = hashlib.scrypt(
                clean.encode("utf-8"),
                salt=bytes.fromhex(salt_hex),
                n=int(n_s),
                r=int(r_s),
                p=int(p_s),
                dklen=32,
            )
            return hmac.compare_digest(dk.hex(), expected_hex)
        except Exception:
            return False
    if "$" not in stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3 or parts[0] != "pbkdf2_sha256":
        return False
    _, salt, expected_hex = parts
    dk = hashlib.pbkdf2_hmac("sha256", clean.encode("utf-8"), salt.encode("utf-8"), 100_000)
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
    logo_key = getattr(inst, "logo_storage_key", None)
    logo_raw = getattr(inst, "logo_data", None)
    has_logo = bool(logo_key or logo_raw)
    logo_tag = (
        int(hashlib.md5(str(logo_key).encode("utf-8")).hexdigest()[:8], 16) % 100000
        if logo_key
        else (len(logo_raw) if logo_raw else 0)
    )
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


def is_admin_caller(
    db: Session,
    institute_id: int,
    *,
    x_teacher_token: Optional[str] = None,
    x_super_admin_token: Optional[str] = None,
    query_token: Optional[str] = None,
) -> bool:
    """Return True iff caller holds a valid Super Admin or institute Payroll Admin session."""
    for sa_tok in (x_super_admin_token, query_token):
        if sa_tok:
            claims = verify_session_token(db, sa_tok)
            if claims and claims.get("role") == ROLE_SUPER_ADMIN:
                return True

    for t_tok in (x_teacher_token, query_token):
        if t_tok:
            claims = verify_session_token(db, t_tok)
            if not claims or claims.get("inst_id") != institute_id:
                continue
            teacher = (
                db.query(Teacher)
                .filter(
                    Teacher.id == claims.get("teacher_id"),
                    Teacher.institute_id == institute_id,
                    Teacher.is_active == True,
                )
                .first()
            )
            if not teacher or not teacher.is_payroll_admin:
                continue
            if teacher.bound_device_id:
                tok_dev = (claims.get("device_id") or "").strip()
                if not tok_dev or tok_dev != teacher.bound_device_id:
                    continue
            return True
    return False


def serialize_teacher_summary(
    t: Teacher,
    inst_code: str = "",
    *,
    include_admin_docs: bool = False,
) -> Dict[str, Any]:
    basic = round(float(getattr(t, "basic_salary", 0.0) or 0.0), 2)
    hra = round(float(getattr(t, "hra", 0.0) or 0.0), 2)
    other_allowances = round(float(getattr(t, "other_allowances", 0.0) or 0.0), 2)
    tds = round(float(getattr(t, "tds_deduction", 0.0) or 0.0), 2)
    other_ded = round(float(getattr(t, "other_deductions", 0.0) or 0.0), 2)
    gross = round(basic + hra + other_allowances, 2)
    net = round(max(0.0, gross - tds - other_ded), 2)
    has_doc = bool(
        include_admin_docs
        and (getattr(t, "address_doc_storage_key", None) or getattr(t, "address_doc_data", None))
    )
    return {
        "id": t.id,
        "name": t.name,
        "phone": t.phone,
        "subject": t.subject,
        "biometric_id": getattr(t, "biometric_id", None) or "",
        "address": getattr(t, "address", None) or "",
        "has_address_doc": has_doc,
        "address_doc_name": (getattr(t, "address_doc_name", None) or "") if include_admin_docs else "",
        "address_doc_url": f"/api/institutes/{inst_code}/teachers/{t.id}/address-doc" if (has_doc and inst_code) else None,
        "salary_visible": bool(include_admin_docs),
        "basic_salary": basic if include_admin_docs else None,
        "hra": hra if include_admin_docs else None,
        "other_allowances": other_allowances if include_admin_docs else None,
        "tds_deduction": tds if include_admin_docs else None,
        "other_deductions": other_ded if include_admin_docs else None,
        "gross_salary": gross if include_admin_docs else None,
        "net_salary": net if include_admin_docs else None,
        "is_active": bool(t.is_active),
        "is_payroll_admin": bool(t.is_payroll_admin),
        "can_access_billing": bool(t.is_payroll_admin or getattr(t, "can_access_billing", False)),
        "can_access_enquiries": bool(t.is_payroll_admin or getattr(t, "can_access_enquiries", False)),
        "can_access_expenses": bool(t.is_payroll_admin or getattr(t, "can_access_expenses", False)),
        "has_bound_device": bool(t.bound_device_id),
        "bound_device_label": t.bound_device_label,
    }


def _should_use_secure_cookie(request: Optional[Request] = None) -> bool:
    env_flag = os.getenv("COOKIE_SECURE", "").strip().lower()
    if env_flag in ("true", "1", "yes"):
        return True
    if env_flag in ("false", "0", "no"):
        return False
    if request is not None:
        proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").lower()
        return proto == "https"
    return False


def set_session_cookie(
    response: Response,
    cookie_name: str,
    token: str,
    max_age: int = SESSION_TTL_SECONDS,
    request: Optional[Request] = None,
) -> None:
    response.set_cookie(
        key=cookie_name,
        value=token,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        secure=_should_use_secure_cookie(request),
        path="/",
    )


def clear_session_cookie(response: Response, cookie_name: str) -> None:
    response.delete_cookie(key=cookie_name, path="/", httponly=True, samesite="lax")


def require_teacher_session(
    institute_code: str,
    x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
    teacher_session: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
) -> Teacher:
    """Authenticate an active Teacher session via Header or HttpOnly Cookie and enforce Payroll device lock."""
    inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
    if not inst:
        raise HTTPException(status_code=404, detail="Institute not found")

    raw_token = x_teacher_token or teacher_session
    if not raw_token:
        raise HTTPException(
            status_code=401,
            detail="Teacher authorization required. Please verify with a registered faculty account.",
        )

    claims = verify_session_token(db, raw_token)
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


def teacher_has_module_access(teacher: Optional[Teacher], module_name: str) -> bool:
    """Return True if teacher is Payroll Admin or explicitly assigned access to module_name."""
    if not teacher:
        return False
    if teacher.is_payroll_admin:
        return True
    clean_mod = module_name.strip().lower()
    if clean_mod not in ("billing", "enquiries", "expenses"):
        return False
    return bool(getattr(teacher, f"can_access_{clean_mod}", False))


def require_teacher_module_access(module_name: str):
    """FastAPI dependency restricting Billing/Enquiries/Expenses to Payroll Admin or assigned faculty."""
    clean_mod = module_name.strip().lower()

    def _dep(teacher: Teacher = Depends(require_teacher_session)) -> Teacher:
        if teacher_has_module_access(teacher, clean_mod):
            return teacher
        raise HTTPException(
            status_code=403,
            detail=f"Access restricted. Ask Admin to assign {clean_mod.title()} access to your faculty account.",
        )

    return _dep


def require_role(*allowed_roles: str):
    """Reusable RBAC FastAPI dependency enforcing explicit role membership."""
    allowed = {r.lower().strip() for r in allowed_roles}

    def _guard(
        institute_code: Optional[str] = None,
        x_teacher_token: Optional[str] = Header(default=None, alias="X-Teacher-Token"),
        teacher_session: Optional[str] = Cookie(default=None),
        x_super_admin_token: Optional[str] = Header(default=None, alias="X-Super-Admin-Token"),
        sa_session: Optional[str] = Cookie(default=None),
        db: Session = Depends(get_db),
    ) -> Dict[str, Any]:
        sa_tok = x_super_admin_token or sa_session
        if sa_tok:
            claims = verify_session_token(db, sa_tok)
            if claims and claims.get("role") == ROLE_SUPER_ADMIN and ROLE_SUPER_ADMIN in allowed:
                return {"role": ROLE_SUPER_ADMIN, "username": claims.get("username") or SUPER_ADMIN_USERNAME}

        t_tok = x_teacher_token or teacher_session
        if t_tok and institute_code:
            inst = db.query(Institute).filter(Institute.code == institute_code.lower().strip()).first()
            claims = verify_session_token(db, t_tok)
            if inst and claims and claims.get("inst_id") == inst.id:
                teacher = (
                    db.query(Teacher)
                    .filter(Teacher.id == claims.get("teacher_id"), Teacher.institute_id == inst.id, Teacher.is_active == True)
                    .first()
                )
                if teacher:
                    role = ROLE_PAYROLL_ADMIN if teacher.is_payroll_admin else ROLE_TEACHER
                    if role in allowed or (role == ROLE_PAYROLL_ADMIN and ROLE_TEACHER in allowed):
                        return {"role": role, "teacher": teacher, "inst": inst}
                    raise HTTPException(status_code=403, detail=f"Role '{role}' is not permitted for this action.")

        if sa_tok or t_tok:
            raise HTTPException(status_code=403, detail="Insufficient permissions for this resource.")
        raise HTTPException(status_code=401, detail="Authentication required for this resource.")

    return _guard


SUPER_ADMIN_USERNAME = os.getenv("SUPER_ADMIN_USERNAME", "sysadmin")
SUPER_ADMIN_PASSWORD = os.getenv("SUPER_ADMIN_PASSWORD", "systemadmin")
SUPER_ADMIN_PASSWORD_HASH = os.getenv("SUPER_ADMIN_PASSWORD_HASH", "").strip()
SUPER_ADMIN_TTL_SECONDS = 60 * 60 * 24 * 7  # 7 days


def verify_super_admin_credentials(username: str, password: str) -> bool:
    u_ok = hmac.compare_digest((username or "").strip(), SUPER_ADMIN_USERNAME)
    if not u_ok:
        return False
    if SUPER_ADMIN_PASSWORD_HASH:
        return verify_pin(password or "", SUPER_ADMIN_PASSWORD_HASH)
    return hmac.compare_digest(password or "", SUPER_ADMIN_PASSWORD)


def issue_super_admin_token(db: Session) -> str:
    payload = {
        "role": ROLE_SUPER_ADMIN,
        "username": SUPER_ADMIN_USERNAME,
        "exp": int(time.time()) + SUPER_ADMIN_TTL_SECONDS,
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    body = _b64url_encode(raw)
    sig = hmac.new(get_signing_secret(db), body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64url_encode(sig)}"


def require_super_admin_session(
    x_super_admin_token: Optional[str] = Header(default=None, alias="X-Super-Admin-Token"),
    sa_session: Optional[str] = Cookie(default=None),
    db: Session = Depends(get_db),
) -> str:
    raw_token = x_super_admin_token or sa_session
    if not raw_token:
        raise HTTPException(status_code=401, detail="Super Admin login required.")
    claims = verify_session_token(db, raw_token)
    if not claims or claims.get("role") != ROLE_SUPER_ADMIN:
        raise HTTPException(status_code=401, detail="Invalid or expired Super Admin session.")
    return str(claims.get("username") or SUPER_ADMIN_USERNAME)
