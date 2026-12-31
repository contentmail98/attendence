"""End-to-end integration tests for Performance, Security/RBAC, Reliability, and Scaling."""

from __future__ import annotations

import asyncio
import base64
import gzip
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

_TEST_TMP = tempfile.mkdtemp(prefix="att_integration_")
os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(_TEST_TMP, 'integration.db')}"
os.environ.pop("REDIS_URL", None)
os.environ["ENABLE_FILE_LOGS"] = "false"
os.environ["RATE_LIMIT_AUTH_PER_MIN"] = "5"

from PIL import Image
from sqlalchemy import event

import auth_security
import database
import main
from cache_backend import cache
from database import (
    FeeInstallment,
    FeePaymentReceipt,
    Institute,
    SessionLocal,
    Student,
    StudentFeePlan,
    Teacher,
    engine,
)
from observability import CircuitBreaker, backup_manager, task_queue
from pdf_generator import normalize_logo_upload
from portal_finance_routes import process_due_fee_reminders
from security_middleware import rate_limiter, validate_safe_identifier


class _Resp:
    def __init__(self, status_code: int, headers: dict, multi_headers: list, raw_body: bytes) -> None:
        self.status_code = status_code
        self.headers = headers
        self.multi_headers = multi_headers
        self.raw_body = raw_body
        self.body = gzip.decompress(raw_body) if headers.get("content-encoding") == "gzip" else raw_body

    def json(self):
        return json.loads(self.body.decode("utf-8"))


class _ASGIClient:
    def __init__(self, app) -> None:
        self.app = app

    def request(self, method: str, url: str, headers=None, json_body=None) -> _Resp:
        parsed = urllib.parse.urlsplit(url)
        body_bytes = json.dumps(json_body).encode("utf-8") if json_body is not None else b""
        req_headers = [(b"host", b"testserver")]
        if json_body is not None:
            req_headers.append((b"content-type", b"application/json"))
        for k, v in (headers or {}).items():
            req_headers.append((k.lower().encode("latin-1"), str(v).encode("latin-1")))

        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": method.upper(),
            "scheme": "http",
            "path": parsed.path,
            "raw_path": parsed.path.encode("ascii"),
            "query_string": parsed.query.encode("ascii"),
            "headers": req_headers,
            "client": ("127.0.0.1", 50001),
            "server": ("testserver", 80),
        }
        sent = False
        status_holder = [500]
        resp_headers = {}
        multi = []
        chunks = []

        async def receive():
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": body_bytes, "more_body": False}
            return {"type": "http.disconnect"}

        async def send(msg):
            if msg["type"] == "http.response.start":
                status_holder[0] = msg["status"]
                for hk, hv in msg.get("headers", []):
                    k = hk.decode("latin-1").lower()
                    v = hv.decode("latin-1")
                    resp_headers[k] = v
                    multi.append((k, v))
            elif msg["type"] == "http.response.body":
                chunks.append(msg.get("body", b""))

        asyncio.run(self.app(scope, receive, send))
        return _Resp(status_holder[0], resp_headers, multi, b"".join(chunks))

    def get(self, url, headers=None):
        return self.request("GET", url, headers=headers)

    def post(self, url, headers=None, json=None):
        return self.request("POST", url, headers=headers, json_body=json)

    def put(self, url, headers=None, json=None):
        return self.request("PUT", url, headers=headers, json_body=json)

    def delete(self, url, headers=None):
        return self.request("DELETE", url, headers=headers)


class AttendancePlatformIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        database.init_db(raise_on_error=True)
        cls.client = _ASGIClient(main.app)

        db = SessionLocal()
        try:
            inst = Institute(code="intdemo", name="Integration Academy Demo", is_active=True)
            db.add(inst)
            db.commit()
            db.refresh(inst)
            cls.inst_id = inst.id

            cls.admin_teacher = Teacher(
                institute_id=inst.id,
                name="Payroll Admin Demo",
                phone="9000100001",
                is_active=True,
                is_payroll_admin=True,
            )
            cls.regular_teacher = Teacher(
                institute_id=inst.id,
                name="Regular Faculty Demo",
                phone="9000100002",
                is_active=True,
                is_payroll_admin=False,
            )
            db.add_all([cls.admin_teacher, cls.regular_teacher])
            for i in range(1, 21):
                db.add(Student(institute_id=inst.id, student_id=str(200 + i), name=f"Student {i}", grade="Batch A", parent_phone=f"9700000{i:03d}"))
            db.commit()
            db.refresh(cls.admin_teacher)
            db.refresh(cls.regular_teacher)

            for i in range(1, 9):
                sid = str(200 + i)
                plan = StudentFeePlan(
                    institute_id=inst.id,
                    student_id=sid,
                    course_name="Course Demo",
                    admission_date="2026-12-01",
                    total_fee=50000,
                    discount=10000,
                    discount_pct=20,
                    net_fee=40000,
                    payment_mode="INSTALLMENT",
                )
                db.add(plan)
                db.flush()
                db.add(FeeInstallment(plan_id=plan.id, institute_id=inst.id, student_id=sid, installment_no=1, title="Inst 1", amount=20000, paid_amount=20000, due_date="2026-12-01", status="PAID"))
                db.add(FeeInstallment(plan_id=plan.id, institute_id=inst.id, student_id=sid, installment_no=2, title="Inst 2", amount=20000, paid_amount=0, due_date="2026-12-28", status="PENDING"))
                db.add(FeePaymentReceipt(institute_id=inst.id, plan_id=plan.id, student_id=sid, receipt_no=f"REC-{i}", amount_paid=20000, payment_method="UPI", payment_date="2026-12-01"))
            db.commit()

            cls.admin_token = auth_security.issue_session_token(db, institute_id=inst.id, teacher=cls.admin_teacher)
            cls.regular_token = auth_security.issue_session_token(db, institute_id=inst.id, teacher=cls.regular_teacher)
            cls.super_token = auth_security.issue_super_admin_token(db)
        finally:
            db.close()

    @classmethod
    def tearDownClass(cls) -> None:
        engine.dispose()
        shutil.rmtree(_TEST_TMP, ignore_errors=True)

    def setUp(self) -> None:
        rate_limiter.reset()

    def test_01_password_hashing_and_legacy_pbkdf2_compat(self) -> None:
        hashed = auth_security.hash_pin("849210")
        self.assertTrue(hashed.startswith("$argon2") or hashed.startswith("scrypt$"))
        self.assertTrue(auth_security.verify_pin("849210", hashed))
        self.assertFalse(auth_security.verify_pin("000000", hashed))
        # Backward compatibility with legacy PBKDF2 format
        import hashlib
        salt = "fixedsalt1234567"
        dk = hashlib.pbkdf2_hmac("sha256", b"123456", salt.encode(), 100_000).hex()
        legacy = f"pbkdf2_sha256${salt}${dk}"
        self.assertTrue(auth_security.verify_pin("123456", legacy))

    def test_02_cookies_rbac_and_super_admin_endpoints(self) -> None:
        # Anonymous cannot access Super Admin metrics or backup
        self.assertEqual(self.client.get("/api/metrics").status_code, 401)
        self.assertEqual(self.client.get("/api/super-admin/backup").status_code, 401)

        # Regular teacher blocked from Payroll Admin route (RBAC 403)
        r_forbid = self.client.post(
            "/api/institutes/intdemo/teachers",
            headers={"X-Teacher-Token": self.regular_token},
            json={"name": "Unauthorized Add", "phone": "9991112223"},
        )
        self.assertEqual(r_forbid.status_code, 403)

        # Super Admin login sets HttpOnly SameSite=Lax cookie
        r_login = self.client.post(
            "/api/super-admin/login",
            json={"username": auth_security.SUPER_ADMIN_USERNAME, "password": auth_security.SUPER_ADMIN_PASSWORD},
        )
        self.assertEqual(r_login.status_code, 200)
        set_cookies = [v for k, v in r_login.multi_headers if k == "set-cookie"]
        self.assertTrue(any("sa_session=" in c and "httponly" in c.lower() and "samesite=lax" in c.lower() for c in set_cookies))

        # Cookie auth works on /api/metrics & /api/super-admin/backup
        cookie_val = set_cookies[0].split(";", 1)[0]
        r_metrics = self.client.get("/api/metrics", headers={"Cookie": cookie_val})
        self.assertEqual(r_metrics.status_code, 200)
        metrics_json = r_metrics.json()
        self.assertIn("overall_p95_ms", metrics_json["latency"])
        self.assertIn("circuit_breaker", metrics_json)

        r_bak = self.client.get("/api/super-admin/backup", headers={"Cookie": cookie_val})
        self.assertEqual(r_bak.status_code, 200)
        self.assertEqual(r_bak.headers.get("content-type"), "application/gzip")
        snap = json.loads(gzip.decompress(r_bak.raw_body).decode("utf-8"))
        self.assertGreaterEqual(snap["counts"]["students"], 20)

        # Logout clears HttpOnly session cookies cleanly
        r_out = self.client.post("/api/auth/logout")
        self.assertEqual(r_out.status_code, 200)
        out_cookies = " ".join(v for k, v in r_out.multi_headers if k == "set-cookie").lower()
        self.assertIn("sa_session=", out_cookies)
        self.assertIn("teacher_session=", out_cookies)

    def test_03_rate_limit_security_headers_and_sqli_guard(self) -> None:
        # Exhaust auth rate limit (5/min configured above)
        for _ in range(5):
            r = self.client.post("/api/super-admin/login", json={"username": "bad", "password": "bad"})
            self.assertEqual(r.status_code, 401)
            self.assertEqual(r.headers.get("x-content-type-options"), "nosniff")
            self.assertEqual(r.headers.get("x-frame-options"), "SAMEORIGIN")
        r_blocked = self.client.post("/api/super-admin/login", json={"username": "bad", "password": "bad"})
        self.assertEqual(r_blocked.status_code, 429)
        self.assertIn("retry-after", r_blocked.headers)

        # SQLi payload safely returns 404 or empty without mutating DB
        r_sqli = self.client.get("/api/institutes/intdemo/students?q=' OR 1=1; --")
        self.assertEqual(r_sqli.status_code, 200)
        self.assertEqual(len(r_sqli.json()), 0)
        with self.assertRaises(ValueError):
            validate_safe_identifier("bad; DROP TABLE users;--")

    def test_04_observability_trace_circuit_breaker_and_queue(self) -> None:
        custom_tp = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
        r = self.client.get("/health", headers={"traceparent": custom_tp})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers.get("x-trace-id"), "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertIn("x-response-time-ms", r.headers)
        self.assertTrue(r.json().get("stateless"))

        cb = CircuitBreaker("test_cb", failure_threshold=2, recovery_timeout_seconds=60.0)
        self.assertTrue(cb.allow_request())
        cb.record_failure()
        cb.record_failure()
        self.assertFalse(cb.allow_request())
        self.assertEqual(cb.stats()["state"], "OPEN")

        done = []
        task_queue.enqueue(lambda: done.append("ok"))
        # Drain briefly
        import time
        for _ in range(30):
            if done:
                break
            time.sleep(0.02)
        self.assertEqual(done, ["ok"])

    def test_05_gzip_pagination_cache_n1_and_webp(self) -> None:
        cache.invalidate_prefix("")
        r = self.client.get("/api/institutes/intdemo/students?page=2&limit=5&paginated=true", headers={"Accept-Encoding": "gzip"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers.get("content-encoding"), "gzip")
        self.assertEqual(len(r.json()["items"]), 5)
        self.assertEqual(r.json()["pagination"]["total"], 20)

        queries = []
        def counter(conn, cursor, statement, parameters, context, executemany):
            queries.append(statement)
        event.listen(engine, "before_cursor_execute", counter)
        try:
            r_bill = self.client.get("/api/institutes/intdemo/billing/plans?page=1&limit=4", headers={"X-Teacher-Token": self.admin_token})
        finally:
            event.remove(engine, "before_cursor_execute", counter)
        self.assertEqual(r_bill.status_code, 200)
        self.assertLessEqual(len(queries), 8)

        img = Image.new("RGB", (600, 400), (16, 185, 129))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        opt_bytes, opt_mime = normalize_logo_upload(buf.getvalue())
        self.assertEqual(opt_mime, "image/webp")
        self.assertTrue(len(opt_bytes) > 0)

        # Rolling backup manager writes gzipped JSON snapshot inside isolated dir
        backup_manager.backup_dir = os.path.join(_TEST_TMP, "backups")
        snap_path = backup_manager.run_rolling_backup_if_due(force=True)
        self.assertTrue(snap_path and os.path.isfile(snap_path))

    def test_06_admin_only_id_proof_and_monthly_payment_system(self) -> None:
        cache.invalidate_prefix("")
        sample_doc_b64 = base64.b64encode(b"%PDF-1.4\n%ID-PROOF-BYTES").decode("ascii")
        # 1. Payroll Admin adds teacher with identification / address proof + predefined salary
        r_add = self.client.post(
            "/api/institutes/intdemo/teachers",
            headers={"X-Teacher-Token": self.admin_token},
            json={
                "name": "ID Proof Faculty",
                "phone": "9000100099",
                "subject": "Biology",
                "basic_salary": 25000,
                "hra": 5000,
                "tds_deduction": 2500,
                "address_doc_base64": sample_doc_b64,
                "address_doc_name": "aadhaar_front.pdf",
                "address_doc_mime": "application/pdf",
            },
        )
        self.assertEqual(r_add.status_code, 200)
        tid = r_add.json()["teacher_id"]
        self.assertTrue(r_add.json()["teacher"]["has_address_doc"])
        self.assertTrue(r_add.json()["teacher"]["address_doc_url"])
        self.assertTrue(r_add.json()["teacher"]["salary_visible"])
        self.assertEqual(r_add.json()["teacher"]["net_salary"], 27500.0)

        # 2. Anonymous & regular faculty must NEVER see proof metadata, net salary, or download doc
        r_anon_list = self.client.get("/api/institutes/intdemo/teachers")
        self.assertEqual(r_anon_list.status_code, 200)
        anon_row = [t for t in r_anon_list.json() if t["id"] == tid][0]
        self.assertFalse(anon_row["has_address_doc"])
        self.assertIsNone(anon_row["address_doc_url"])
        self.assertFalse(anon_row["salary_visible"])
        self.assertIsNone(anon_row["net_salary"])
        self.assertIsNone(anon_row["basic_salary"])

        r_reg_list = self.client.get(
            "/api/institutes/intdemo/teachers",
            headers={"X-Teacher-Token": self.regular_token},
        )
        self.assertEqual(r_reg_list.status_code, 200)
        reg_row = [t for t in r_reg_list.json() if t["id"] == tid][0]
        self.assertFalse(reg_row["has_address_doc"])
        self.assertIsNone(reg_row["address_doc_url"])
        self.assertFalse(reg_row["salary_visible"])
        self.assertIsNone(reg_row["net_salary"])
        self.assertIsNone(reg_row["basic_salary"])

        self.assertEqual(self.client.get(f"/api/institutes/intdemo/teachers/{tid}/address-doc").status_code, 401)
        self.assertEqual(
            self.client.get(
                f"/api/institutes/intdemo/teachers/{tid}/address-doc",
                headers={"X-Teacher-Token": self.regular_token},
            ).status_code,
            403,
        )

        # 3. Admin (Payroll Admin & Super Admin) CAN view and download proof
        r_admin_list = self.client.get(
            "/api/institutes/intdemo/teachers",
            headers={"X-Teacher-Token": self.admin_token},
        )
        admin_row = [t for t in r_admin_list.json() if t["id"] == tid][0]
        self.assertTrue(admin_row["has_address_doc"])
        self.assertIsNotNone(admin_row["address_doc_url"])

        r_doc_admin = self.client.get(f"{admin_row['address_doc_url']}?token={urllib.parse.quote(self.admin_token)}")
        self.assertEqual(r_doc_admin.status_code, 200)
        self.assertEqual(r_doc_admin.headers.get("cache-control"), "private, no-store")
        self.assertIn(b"ID-PROOF-BYTES", r_doc_admin.body)

        r_doc_sa = self.client.get(
            admin_row["address_doc_url"],
            headers={"X-Super-Admin-Token": self.super_token},
        )
        self.assertEqual(r_doc_sa.status_code, 200)

        # 4. Course Billing: Monthly Payment System option auto-generates monthly schedule
        r_month = self.client.post(
            "/api/institutes/intdemo/billing/plans",
            headers={"X-Teacher-Token": self.admin_token},
            json={
                "student_id": "201",
                "course_name": "NEET Target",
                "admission_date": "2027-01-05",
                "total_fee": 36000,
                "discount_pct": 10,
                "payment_mode": "MONTHLY",
                "monthly_months": 6,
                "first_charge_date": "2027-01-05",
                "mark_first_paid": True,
                "payment_method": "UPI",
            },
        )
        self.assertEqual(r_month.status_code, 200, r_month.body.decode("utf-8", errors="ignore"))
        plan_out = r_month.json()["plan"]
        self.assertEqual(plan_out["payment_mode"], "MONTHLY")
        self.assertEqual(plan_out["net_fee"], 32400.0)
        self.assertEqual(len(plan_out["installments"]), 6)
        self.assertEqual(plan_out["installments"][0]["due_date"], "2027-01-05")
        self.assertEqual(plan_out["installments"][5]["due_date"], "2027-06-05")
        self.assertEqual(plan_out["installments"][0]["status"], "PAID")
        self.assertEqual(plan_out["total_paid"], 5400.0)
        self.assertEqual(plan_out["balance_due"], 27000.0)

    def test_07_pdf_compression_storage_and_bandwidth_headers(self) -> None:
        from fpdf import FPDF
        import random

        cache.invalidate_prefix("")
        r_test = self.client.post(
            "/api/institutes/intdemo/tests",
            json={"name": "Physics PDF Test", "subject": "Physics", "max_marks": 100, "grade": "Batch A"},
        )
        self.assertEqual(r_test.status_code, 200)
        test_id = r_test.json()["test_id"]

        # Create a 2-page test PDF containing a noisy photographic scan image + uncompressed text
        rng = random.Random(42)
        noisy = Image.new("RGB", (1800, 1200))
        pixels = [
            ((i * 13) % 256, (i * 29 + rng.randint(0, 60)) % 256, (i * 7) % 256)
            for i in range(1800 * 1200)
        ]
        noisy.putdata(pixels)
        scan_buf = io.BytesIO()
        noisy.save(scan_buf, format="PNG")
        scan_buf.seek(0)

        pdf = FPDF()
        pdf.set_compression(False)
        pdf.add_page()
        pdf.set_font("Helvetica", size=14)
        for line_i in range(40):
            pdf.cell(180, 6, f"Question {line_i + 1}: Derive Newton's Second Law & Impulse Momentum Theorem", new_x="LMARGIN", new_y="NEXT")
        pdf.add_page()
        pdf.image(scan_buf, x=10, y=10, w=185)
        raw_pdf = bytes(pdf.output())

        b64_pdf = base64.b64encode(raw_pdf).decode("ascii")
        r_up = self.client.post(
            f"/api/institutes/intdemo/tests/{test_id}/documents/question_paper",
            json={
                "file_base64": b64_pdf,
                "content_type": "application/pdf",
                "filename": "Physics — Paper\u202fPM.pdf",
            },
        )
        self.assertEqual(r_up.status_code, 200)
        up_json = r_up.json()
        self.assertLess(up_json["stored_bytes"], len(raw_pdf), "Stored PDF must be substantially smaller than raw upload")

        # Download uncompressed when Accept-Encoding is omitted -> Latin-1 safe header & valid PDF bytes
        r_dl = self.client.get(f"/api/institutes/intdemo/tests/{test_id}/documents/question_paper")
        self.assertEqual(r_dl.status_code, 200)
        self.assertTrue(r_dl.body.startswith(b"%PDF-"))
        cd_val = r_dl.headers.get("content-disposition", "")
        cd_val.encode("latin-1")
        self.assertIn("filename*=UTF-8''", cd_val)
        etag = r_dl.headers.get("etag")
        self.assertTrue(etag)
        self.assertIn("max-age=86400", r_dl.headers.get("cache-control", ""))

        # Download with Accept-Encoding: gzip -> small compressed transfer
        r_gz = self.client.get(
            f"/api/institutes/intdemo/tests/{test_id}/documents/question_paper",
            headers={"Accept-Encoding": "gzip"},
        )
        self.assertEqual(r_gz.status_code, 200)
        self.assertTrue(r_gz.body.startswith(b"%PDF-"))
        self.assertLessEqual(len(r_gz.raw_body), len(raw_pdf) // 2)

        # Repeat open with ETag returns 304 Not Modified (0 bytes body)
        r_304 = self.client.get(
            f"/api/institutes/intdemo/tests/{test_id}/documents/question_paper",
            headers={"If-None-Match": etag},
        )
        self.assertEqual(r_304.status_code, 304)
        self.assertEqual(len(r_304.raw_body), 0)

    def test_08_bulk_entry_vault_and_batch_cumulative_excel_export(self) -> None:
        import io
        import random
        from PIL import Image
        import openpyxl

        # 1. Bulk Entry: upload CSV/Excel-like sheet + noisy photo and verify compression & retrieval
        csv_lines = ["student_id,name,class,phone"] + [
            f"{300 + idx},Student Bulk {idx},Class 11,980000{idx:04d}" for idx in range(150)
        ]
        raw_csv = "\n".join(csv_lines).encode("utf-8")
        r_up_csv = self.client.post(
            "/api/institutes/intdemo/bulk-files",
            headers={"X-Teacher-Token": self.admin_token},
            json={
                "title": "Class 11 Roll Import",
                "category": "Admission Bulk",
                "notes": "150 student records",
                "filename": "class11_bulk.csv",
                "content_type": "text/csv",
                "file_base64": base64.b64encode(raw_csv).decode("ascii"),
            },
        )
        self.assertEqual(r_up_csv.status_code, 200, r_up_csv.body.decode("utf-8", errors="ignore"))
        f_csv = r_up_csv.json()["file"]
        self.assertEqual(f_csv["file_kind"], "EXCEL")
        self.assertLess(f_csv["stored_bytes"], f_csv["original_bytes"])

        # Upload a large noisy 1600x1100 PNG scan and verify WebP + gzip vault compression
        rng = random.Random(99)
        img = Image.new("RGB", (1600, 1100))
        img.putdata([((i * 17) % 256, (i * 31 + rng.randint(0, 40)) % 256, (i * 11) % 256) for i in range(1600 * 1100)])
        img_buf = io.BytesIO()
        img.save(img_buf, format="PNG")
        raw_png = img_buf.getvalue()

        r_up_img = self.client.post(
            "/api/institutes/intdemo/bulk-files",
            headers={"X-Teacher-Token": self.admin_token},
            json={
                "title": "Walkin Sheet Scan",
                "category": "Scanned Forms",
                "filename": "walkin_sheet.png",
                "content_type": "image/png",
                "file_base64": base64.b64encode(raw_png).decode("ascii"),
            },
        )
        self.assertEqual(r_up_img.status_code, 200)
        f_img = r_up_img.json()["file"]
        self.assertEqual(f_img["file_kind"], "IMAGE")
        self.assertLess(f_img["stored_bytes"], len(raw_png) // 2)

        # List bulk vault & verify aggregated compression stats
        r_list = self.client.get(
            "/api/institutes/intdemo/bulk-files",
            headers={"X-Teacher-Token": self.admin_token},
        )
        self.assertEqual(r_list.status_code, 200)
        vault_json = r_list.json()
        self.assertGreaterEqual(vault_json["summary"]["count"], 2)
        self.assertGreater(vault_json["summary"]["saved_pct"], 0)

        # Download CSV via masked download endpoint + ETag/304 check
        r_dl_csv = self.client.get(
            f_csv["download_url"],
            headers={"X-Teacher-Token": self.admin_token, "Accept-Encoding": "gzip"},
        )
        self.assertEqual(r_dl_csv.status_code, 200)
        self.assertIn(b"Student Bulk 149", r_dl_csv.body)
        etag = r_dl_csv.headers.get("etag")
        self.assertTrue(etag)
        r_dl_304 = self.client.get(
            f_csv["download_url"],
            headers={"X-Teacher-Token": self.admin_token, "If-None-Match": etag},
        )
        self.assertEqual(r_dl_304.status_code, 304)

        # Clean up one uploaded item via DELETE
        r_del = self.client.delete(
            f"/api/institutes/intdemo/bulk-files/{f_img['id']}",
            headers={"X-Teacher-Token": self.admin_token},
        )
        self.assertEqual(r_del.status_code, 200)

        # 2. Batch-Wise Cumulative Test Score compilation & formatted .xlsx Excel Export (Class 11)
        for sid, sname in [("901", "Aarav Class 11"), ("902", "Diya Class 11")]:
            r_stu = self.client.post(
                "/api/institutes/intdemo/students",
                json={"student_id": sid, "name": sname, "grade": "Class 11", "parent_phone": f"9811100{sid}"},
            )
            self.assertEqual(r_stu.status_code, 200)

        r_t1 = self.client.post(
            "/api/institutes/intdemo/tests",
            json={"name": "Unit Test 1", "subject": "Physics", "max_marks": 100, "test_date": "2026-12-05", "grade": "Class 11"},
        )
        r_t2 = self.client.post(
            "/api/institutes/intdemo/tests",
            json={"name": "Unit Test 2", "subject": "Chemistry", "max_marks": 50, "test_date": "2026-12-12", "grade": "Class 11"},
        )
        self.assertEqual(r_t1.status_code, 200)
        self.assertEqual(r_t2.status_code, 200)
        t1_id = r_t1.json()["test_id"]
        t2_id = r_t2.json()["test_id"]

        self.assertEqual(
            self.client.post(
                f"/api/institutes/intdemo/tests/{t1_id}/scores",
                json={"scores": [{"student_id": "901", "marks_obtained": 85}, {"student_id": "902", "marks_obtained": 70}]},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/institutes/intdemo/tests/{t2_id}/scores",
                json={"scores": [{"student_id": "901", "marks_obtained": 45}, {"student_id": "902", "marks_obtained": 35}]},
            ).status_code,
            200,
        )

        r_cum = self.client.get(
            "/api/institutes/intdemo/tests/cumulative-batch?grade=Class%2011",
            headers={"X-Teacher-Token": self.admin_token},
        )
        self.assertEqual(r_cum.status_code, 200)
        cum_data = r_cum.json()
        self.assertEqual(cum_data["batch"], "Class 11")
        self.assertEqual(cum_data["test_count"], 2)
        self.assertEqual(cum_data["student_count"], 2)
        top_student = cum_data["students"][0]
        self.assertEqual(top_student["student_id"], "901")
        self.assertEqual(top_student["total_obtained"], 130.0)
        self.assertEqual(top_student["total_max"], 150.0)
        self.assertEqual(top_student["overall_pct"], 86.7)
        self.assertEqual(top_student["rank"], 1)

        r_xlsx = self.client.get(
            "/api/institutes/intdemo/tests/cumulative-batch/export?grade=Class%2011",
            headers={"X-Teacher-Token": self.admin_token},
        )
        self.assertEqual(r_xlsx.status_code, 200)
        self.assertIn("spreadsheetml", r_xlsx.headers.get("content-type", ""))
        wb = openpyxl.load_workbook(io.BytesIO(r_xlsx.body))
        self.assertGreaterEqual(len(wb.sheetnames), 2)
        self.assertIn("Compiled Tests", wb.sheetnames)
        ws = wb[wb.sheetnames[0]]
        row_values = [cell.value for cell in ws[5]]
        self.assertEqual(row_values[0], 1)
        self.assertEqual(row_values[1], "901")
        self.assertEqual(row_values[2], "Aarav Class 11")

        # 3. Historical live-punch queries support since / until date filters & offset
        from datetime import datetime
        from database import AttendanceRecord
        db = SessionLocal()
        try:
            db.add(AttendanceRecord(institute_id=self.inst_id, student_id="901", punch_time=datetime(2026, 10, 15, 9, 0, 0), punch_type="ENTRY", device_name="Gate 1"))
            db.add(AttendanceRecord(institute_id=self.inst_id, student_id="902", punch_time=datetime(2026, 12, 28, 10, 0, 0), punch_type="ENTRY", device_name="Gate 1"))
            db.commit()
        finally:
            db.close()
        r_old = self.client.get("/api/institutes/intdemo/recent-punches?since=2026-10-01&until=2026-10-31")
        self.assertEqual(r_old.status_code, 200)
        self.assertTrue(any(x["student_id"] == "901" and x["punch_time"].startswith("2026-10-15") for x in r_old.json()))
        self.assertFalse(any(x["punch_time"].startswith("2026-12-28") for x in r_old.json()))

        # True SQL pagination returns bounded page slices without re-sending earlier pages
        r_p1 = self.client.get("/api/institutes/intdemo/recent-punches?page=1&limit=1&paginated=true")
        r_p2 = self.client.get("/api/institutes/intdemo/recent-punches?page=2&limit=1&paginated=true")
        self.assertEqual(r_p1.status_code, 200)
        self.assertEqual(r_p2.status_code, 200)
        p1_json = r_p1.json()
        p2_json = r_p2.json()
        self.assertEqual(len(p1_json["items"]), 1)
        self.assertEqual(len(p2_json["items"]), 1)
        self.assertTrue(p1_json["pagination"]["has_next"])
        self.assertEqual(p1_json["pagination"]["total"], 2)
        self.assertEqual(p1_json["items"][0]["student_id"], "902")
        self.assertEqual(p2_json["items"][0]["student_id"], "901")

    def test_09_supabase_storage_offload_and_migration(self) -> None:
        from storage_backend import storage
        from database import BulkDataArchive

        # 1. Verify existing DB blobs from test_07 / test_08 show up in storage-status
        r_stat1 = self.client.get(
            "/api/super-admin/storage-status",
            headers={"X-Super-Admin-Token": self.super_token},
        )
        self.assertEqual(r_stat1.status_code, 200)
        stat1 = r_stat1.json()
        self.assertEqual(stat1["backend"]["mode"], "postgres_fallback")
        self.assertGreater(stat1["postgres_blob_bytes"], 0)
        self.assertGreater(stat1["postgres_blob_count"], 0)

        # 2. Simulate Supabase Storage REST server in-memory & migrate all legacy DB blobs
        bucket_objects: dict[str, bytes] = {}

        class _FakeResp:
            def __init__(self, status_code: int, content: bytes = b"", text: str = ""):
                self.status_code = status_code
                self.content = content
                self.text = text

        class _FakeSession:
            def post(self, url, headers=None, json=None, data=None, timeout=10):
                if url.endswith("/storage/v1/bucket"):
                    return _FakeResp(200, b"{}", "{}")
                if "/storage/v1/object/" in url:
                    obj_path = url.split("/storage/v1/object/", 1)[1]
                    bucket_objects[obj_path] = bytes(data or b"")
                    return _FakeResp(200, b'{"Key":"ok"}', '{"Key":"ok"}')
                return _FakeResp(404)

            def get(self, url, headers=None, timeout=20):
                if "/storage/v1/object/" in url:
                    obj_path = url.split("/storage/v1/object/", 1)[1]
                    if obj_path in bucket_objects:
                        return _FakeResp(200, bucket_objects[obj_path])
                return _FakeResp(404)

            def delete(self, url, headers=None, timeout=10):
                if "/storage/v1/object/" in url:
                    obj_path = url.split("/storage/v1/object/", 1)[1]
                    bucket_objects.pop(obj_path, None)
                    return _FakeResp(200)
                return _FakeResp(404)

        orig_session = storage._session
        os.environ["SUPABASE_URL"] = "https://mockproj.supabase.co"
        os.environ["SUPABASE_SERVICE_ROLE_KEY"] = "sb_secret_mock_key_value"
        os.environ["SUPABASE_STORAGE_BUCKET"] = "attendance-files"
        storage._session = _FakeSession()
        storage.reload_from_env()
        self.assertEqual(storage._headers().get("apikey"), "sb_secret_mock_key_value")
        self.assertNotIn("Authorization", storage._headers())
        try:
            # Trigger one-click Super Admin migration of existing legacy DB blobs
            r_mig = self.client.post(
                "/api/super-admin/migrate-blobs-to-storage",
                headers={"X-Super-Admin-Token": self.super_token},
            )
            self.assertEqual(r_mig.status_code, 200)
            mig = r_mig.json()
            self.assertEqual(mig["status"], "ok")
            self.assertEqual(mig["failed_count"], 0)
            self.assertGreater(mig["migrated_count"], 0)
            self.assertGreater(mig["bytes_freed_from_postgres"], 0)
            self.assertEqual(mig["inventory"]["postgres_blob_bytes"], 0)

            # Upload new bulk file -> stored directly in Supabase Storage, Postgres BYTEA stays empty (0 bytes)
            r_new_bulk = self.client.post(
                "/api/institutes/intdemo/bulk-files",
                headers={"X-Teacher-Token": self.admin_token},
                json={
                    "title": "R2/Supabase Offload Sheet",
                    "category": "Fee Ledger",
                    "filename": "fees_offload.csv",
                    "content_type": "text/csv",
                    "file_base64": base64.b64encode(b"roll,name,fee\n1,Riya,5000\n" * 40).decode("ascii"),
                },
            )
            self.assertEqual(r_new_bulk.status_code, 200)
            fid = r_new_bulk.json()["file"]["id"]

            db = SessionLocal()
            try:
                arc = db.query(BulkDataArchive).filter(BulkDataArchive.id == fid).first()
                self.assertTrue(arc.file_storage_key and arc.file_storage_key.startswith("inst_intdemo/bulk_vault/"))
                self.assertEqual(len(arc.file_data or b""), 0)
            finally:
                db.close()

            # Verify migrated legacy files AND new offloaded files download seamlessly
            r_dl_new = self.client.get(
                f"/api/institutes/intdemo/bulk-files/{fid}/download",
                headers={"X-Teacher-Token": self.admin_token},
            )
            self.assertEqual(r_dl_new.status_code, 200)
            self.assertIn(b"Riya,5000", r_dl_new.body)

            # Deleting offloaded record also cleans up object in Supabase Storage bucket
            obj_key_key = f"attendance-files/{arc.file_storage_key}"
            self.assertIn(obj_key_key, bucket_objects)
            r_del = self.client.delete(
                f"/api/institutes/intdemo/bulk-files/{fid}",
                headers={"X-Teacher-Token": self.admin_token},
            )
            self.assertEqual(r_del.status_code, 200)
            self.assertNotIn(obj_key_key, bucket_objects)
        finally:
            os.environ.pop("SUPABASE_URL", None)
            os.environ.pop("SUPABASE_SERVICE_ROLE_KEY", None)
            os.environ.pop("SUPABASE_STORAGE_BUCKET", None)
            storage._session = orig_session
            storage.reload_from_env()

    def test_10_faculty_module_permissions_and_teacher_leave_lifecycle(self):
        # 1. Default regular teacher is blocked (403) from Billing, Expenses, Enquiries, and Bulk Files
        for path in (
            "/api/institutes/intdemo/billing/plans",
            "/api/institutes/intdemo/expenses",
            "/api/institutes/intdemo/enquiries",
            "/api/institutes/intdemo/bulk-files",
        ):
            r_blocked = self.client.get(path, headers={"X-Teacher-Token": self.regular_token})
            self.assertEqual(r_blocked.status_code, 403, f"Expected 403 on {path} for unassigned teacher")

        # 2. Payroll Admin assigns ONLY Enquiries permission to regular teacher
        r_grant = self.client.put(
            f"/api/institutes/intdemo/teachers/{self.regular_teacher.id}",
            headers={"X-Teacher-Token": self.admin_token},
            json={"can_access_enquiries": True},
        )
        self.assertEqual(r_grant.status_code, 200)
        self.assertTrue(r_grant.json()["teacher"]["can_access_enquiries"])
        self.assertFalse(r_grant.json()["teacher"]["can_access_billing"])
        self.assertFalse(r_grant.json()["teacher"]["can_access_expenses"])

        self.assertEqual(
            self.client.get("/api/institutes/intdemo/enquiries", headers={"X-Teacher-Token": self.regular_token}).status_code,
            200,
        )
        self.assertEqual(
            self.client.get("/api/institutes/intdemo/bulk-files", headers={"X-Teacher-Token": self.regular_token}).status_code,
            200,
        )
        self.assertEqual(
            self.client.get("/api/institutes/intdemo/billing/plans", headers={"X-Teacher-Token": self.regular_token}).status_code,
            403,
        )
        self.assertEqual(
            self.client.get("/api/institutes/intdemo/expenses", headers={"X-Teacher-Token": self.regular_token}).status_code,
            403,
        )

        # Revoke Enquiries permission
        r_rev = self.client.put(
            f"/api/institutes/intdemo/teachers/{self.regular_teacher.id}",
            headers={"X-Teacher-Token": self.admin_token},
            json={"can_access_enquiries": False},
        )
        self.assertEqual(r_rev.status_code, 200)
        self.assertEqual(
            self.client.get("/api/institutes/intdemo/enquiries", headers={"X-Teacher-Token": self.regular_token}).status_code,
            403,
        )

        # 3. Faculty Leave Applications -> Admin Approval -> Yearly Leave Record
        r_apply1 = self.client.post(
            "/api/institutes/intdemo/teacher-leaves",
            headers={"X-Teacher-Token": self.regular_token},
            json={"start_date": "2026-04-10", "end_date": "2026-04-12", "leave_type": "Casual", "reason": "Family trip"},
        )
        self.assertEqual(r_apply1.status_code, 200)
        lv1 = r_apply1.json()["leave"]
        self.assertEqual(lv1["status"], "pending")
        self.assertEqual(lv1["leave_days"], 3.0)

        r_apply2 = self.client.post(
            "/api/institutes/intdemo/teacher-leaves",
            headers={"X-Teacher-Token": self.regular_token},
            json={"start_date": "2026-05-02", "end_date": "2026-05-02", "leave_type": "Sick", "reason": "Fever"},
        )
        self.assertEqual(r_apply2.status_code, 200)
        lv2 = r_apply2.json()["leave"]

        # Regular faculty cannot approve their own leave (403)
        r_self_dec = self.client.put(
            f"/api/institutes/intdemo/teacher-leaves/{lv1['id']}/decision",
            headers={"X-Teacher-Token": self.regular_token},
            json={"decision": "approved"},
        )
        self.assertEqual(r_self_dec.status_code, 403)

        # Payroll Admin approves lv1 (3 days) & checks yearly summary and Leave Applied column in /teachers
        r_ok = self.client.put(
            f"/api/institutes/intdemo/teacher-leaves/{lv1['id']}/decision",
            headers={"X-Teacher-Token": self.admin_token},
            json={"decision": "approved", "admin_note": "Approved cleanly"},
        )
        self.assertEqual(r_ok.status_code, 200)
        self.assertEqual(r_ok.json()["leave"]["status"], "approved")

        # Teacher withdraws still-pending lv2, blocked from deleting approved lv1
        self.assertEqual(
            self.client.delete(
                f"/api/institutes/intdemo/teacher-leaves/{lv2['id']}",
                headers={"X-Teacher-Token": self.regular_token},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.delete(
                f"/api/institutes/intdemo/teacher-leaves/{lv1['id']}",
                headers={"X-Teacher-Token": self.regular_token},
            ).status_code,
            403,
        )

        # Check yearly record (when taken + total in 2026) for teacher & admin
        r_rec = self.client.get(
            "/api/institutes/intdemo/teacher-leaves?year=2026",
            headers={"X-Teacher-Token": self.regular_token},
        )
        self.assertEqual(r_rec.status_code, 200)
        rec = r_rec.json()
        self.assertEqual(rec["my_yearly_summary"]["approved_days"], 3.0)
        self.assertEqual(rec["my_yearly_summary"]["approved_count"], 1)
        self.assertEqual(len(rec["my_yearly_summary"]["taken_dates"]), 1)
        self.assertEqual(rec["my_yearly_summary"]["taken_dates"][0]["start_date"], "2026-04-10")

        r_dir = self.client.get(
            "/api/institutes/intdemo/teachers",
            headers={"X-Teacher-Token": self.admin_token},
        )
        self.assertEqual(r_dir.status_code, 200)
        reg_row = next(t for t in r_dir.json() if t["id"] == self.regular_teacher.id)
        self.assertEqual(reg_row["leave_summary"]["approved_days"], 3.0)
        self.assertEqual(reg_row["leave_summary"]["pending_count"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
