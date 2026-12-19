"""Branded A4 PDF generator for Course Fee Receipts and Faculty Salary Payslips.

Uses fpdf2 + Pillow to embed the uploaded Institute Logo, Institute Name,
Address, Phone, Email, Registration/GST No., itemized breakdown, and signature block.
"""

from __future__ import annotations

import io
from typing import Any, Optional

from fpdf import FPDF
from PIL import Image


def _latin1_safe(text: Any) -> str:
    """Clean strings to Latin-1 safe text for standard Helvetica PDF fonts."""
    if text is None:
        return ""
    s = str(text).replace("₹", "Rs. ").replace("•", "-").replace("—", "-").replace("–", "-")
    return s.encode("latin-1", errors="replace").decode("latin-1")


def _fmt_rs(amount: Any) -> str:
    try:
        val = float(amount or 0.0)
    except Exception:
        val = 0.0
    if abs(val - round(val)) < 0.01:
        return f"Rs. {int(round(val)):,}"
    return f"Rs. {val:,.2f}"


def _prepare_logo_image(logo_bytes: Optional[bytes]) -> Optional[io.BytesIO]:
    """Decode PNG/JPEG/WEBP logo bytes, flatten transparency on white, and return RGB PNG BytesIO."""
    if not logo_bytes:
        return None
    try:
        with Image.open(io.BytesIO(logo_bytes)) as img:
            if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                rgba = img.convert("RGBA")
                bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
                composed = Image.alpha_composite(bg, rgba).convert("RGB")
            else:
                composed = img.convert("RGB")
            composed.thumbnail((420, 420), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            composed.save(out, format="PNG", optimize=True)
            out.seek(0)
            return out
    except Exception:
        return None


def normalize_logo_upload(raw_bytes: bytes) -> tuple[bytes, str]:
    """Validate and optimize an uploaded institute logo up to 480x480 RGB/RGBA PNG."""
    if not raw_bytes or len(raw_bytes) > 5 * 1024 * 1024:
        raise ValueError("Logo image must be between 1 byte and 5 MB.")
    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
            img.thumbnail((480, 480), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            img.save(out, format="PNG", optimize=True)
            return out.getvalue(), "image/png"
    except Exception as exc:
        raise ValueError("Invalid logo image. Please upload PNG, JPG, or WEBP.") from exc


def _draw_institute_header(
    pdf: FPDF,
    inst: Any,
    doc_title: str,
    doc_no: str,
    doc_date: str,
    status_label: str,
) -> float:
    """Draw uniform branded Institute header band + document badge, returning starting body Y."""
    margin = 14
    page_w = pdf.w - 2 * margin

    # Top banner card background
    pdf.set_fill_color(248, 250, 252)
    pdf.set_draw_color(203, 213, 225)
    pdf.rect(margin, 12, page_w, 36, style="DF")

    # Left: Logo box
    logo_stream = _prepare_logo_image(getattr(inst, "logo_data", None))
    text_x = margin + 4
    if logo_stream is not None:
        pdf.set_fill_color(255, 255, 255)
        pdf.rect(margin + 4, 15, 30, 30, style="DF")
        pdf.image(logo_stream, x=margin + 5, y=16, w=28, h=28, keep_aspect_ratio=True)
        text_x = margin + 38
    else:
        # Clean monogram crest fallback
        pdf.set_fill_color(67, 56, 202)
        pdf.rect(margin + 4, 16, 24, 24, style="F")
        pdf.set_text_color(255, 255, 255)
        pdf.set_font("Helvetica", "B", 16)
        initial = _latin1_safe((getattr(inst, "name", None) or "I")[:1].upper())
        pdf.set_xy(margin + 4, 23)
        pdf.cell(24, 10, initial, align="C")
        text_x = margin + 32

    # Middle: Institute details (max width leaving space for right badge)
    right_box_w = 56
    info_w = (margin + page_w - right_box_w - 4) - text_x

    pdf.set_text_color(15, 23, 42)
    pdf.set_font("Helvetica", "B", 14)
    pdf.set_xy(text_x, 15)
    pdf.cell(info_w, 6, _latin1_safe(getattr(inst, "name", "") or "Institute"))

    curr_y = 21.5
    tagline = (getattr(inst, "payslip_tagline", None) or "").strip()
    if tagline:
        pdf.set_text_color(67, 56, 202)
        pdf.set_font("Helvetica", "B", 8.5)
        pdf.set_xy(text_x, curr_y)
        pdf.cell(info_w, 4.5, _latin1_safe(tagline))
        curr_y += 4.5

    addr = (getattr(inst, "address", None) or "").strip()
    if addr:
        pdf.set_text_color(71, 85, 105)
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_xy(text_x, curr_y)
        pdf.multi_cell(info_w, 4, _latin1_safe(addr[:110]))
        curr_y = max(curr_y + 4.5, pdf.get_y())

    contact_parts = []
    if getattr(inst, "contact_phone", None):
        contact_parts.append(f"Ph: {inst.contact_phone.strip()}")
    if getattr(inst, "contact_email", None):
        contact_parts.append(inst.contact_email.strip())
    if getattr(inst, "payslip_reg_no", None):
        contact_parts.append(f"Reg/GST: {inst.payslip_reg_no.strip()}")
    if contact_parts:
        pdf.set_text_color(51, 65, 85)
        pdf.set_font("Helvetica", "", 8)
        pdf.set_xy(text_x, min(curr_y, 41))
        pdf.cell(info_w, 4, _latin1_safe(" | ".join(contact_parts)))

    # Right: Document title & number box
    rx = margin + page_w - right_box_w - 3
    pdf.set_fill_color(67, 56, 202)
    pdf.rect(rx, 15, right_box_w, 9, style="F")
    pdf.set_text_color(255, 255, 255)
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.set_xy(rx, 16.8)
    pdf.cell(right_box_w, 5.5, _latin1_safe(doc_title), align="C")

    pdf.set_text_color(15, 23, 42)
    pdf.set_font("Helvetica", "B", 9.5)
    pdf.set_xy(rx, 26)
    pdf.cell(right_box_w, 5, _latin1_safe(doc_no), align="R")

    pdf.set_text_color(100, 116, 139)
    pdf.set_font("Helvetica", "", 8.5)
    pdf.set_xy(rx, 31.5)
    pdf.cell(right_box_w, 4.5, _latin1_safe(f"Date: {doc_date}"), align="R")

    is_paid = "PAID" in (status_label or "").upper()
    pdf.set_fill_color(220, 252, 231) if is_paid else pdf.set_fill_color(254, 243, 199)
    pdf.set_text_color(22, 101, 52) if is_paid else pdf.set_text_color(146, 64, 14)
    pdf.set_font("Helvetica", "B", 8)
    pdf.set_xy(rx + 10, 38)
    pdf.cell(right_box_w - 10, 5.5, _latin1_safe(status_label), align="C", fill=True)

    return 54.0


def _draw_kv_grid(pdf: FPDF, y: float, title: str, pairs: list[tuple[str, str]]) -> float:
    margin = 14
    page_w = pdf.w - 2 * margin
    pdf.set_xy(margin, y)
    pdf.set_font("Helvetica", "B", 9.5)
    pdf.set_text_color(67, 56, 202)
    pdf.cell(page_w, 6, _latin1_safe(title))
    y += 6.5

    pdf.set_draw_color(226, 232, 240)
    pdf.set_fill_color(255, 255, 255)
    col_w = page_w / 2
    rows = (len(pairs) + 1) // 2
    box_h = rows * 11 + 4
    pdf.rect(margin, y, page_w, box_h, style="DF")

    for idx, (lbl, val) in enumerate(pairs):
        row_i = idx // 2
        col_i = idx % 2
        cx = margin + 4 + col_i * col_w
        cy = y + 2.5 + row_i * 11
        pdf.set_xy(cx, cy)
        pdf.set_font("Helvetica", "B", 7.5)
        pdf.set_text_color(100, 116, 139)
        pdf.cell(col_w - 8, 4, _latin1_safe(lbl.upper()))
        pdf.set_xy(cx, cy + 4.2)
        pdf.set_font("Helvetica", "B", 9.5)
        pdf.set_text_color(15, 23, 42)
        pdf.cell(col_w - 8, 5, _latin1_safe(val or "-"))

    return y + box_h + 6


def _draw_amount_table(
    pdf: FPDF,
    y: float,
    section_title: str,
    rows: list[tuple[str, str, bool]],
) -> float:
    margin = 14
    page_w = pdf.w - 2 * margin
    pdf.set_xy(margin, y)
    pdf.set_font("Helvetica", "B", 9.5)
    pdf.set_text_color(67, 56, 202)
    pdf.cell(page_w, 6, _latin1_safe(section_title))
    y += 6.5

    # Table Header
    pdf.set_fill_color(241, 245, 249)
    pdf.set_draw_color(203, 213, 225)
    pdf.set_text_color(51, 65, 85)
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.set_xy(margin, y)
    pdf.cell(page_w * 0.68, 8, "  PARTICULARS", border=1, fill=True)
    pdf.cell(page_w * 0.32, 8, "AMOUNT  ", border=1, fill=True, align="R")
    y += 8

    for label, amount_str, highlight in rows:
        pdf.set_xy(margin, y)
        if highlight:
            pdf.set_fill_color(238, 242, 255)
            pdf.set_text_color(30, 27, 75)
            pdf.set_font("Helvetica", "B", 10)
        else:
            pdf.set_fill_color(255, 255, 255)
            pdf.set_text_color(30, 41, 59)
            pdf.set_font("Helvetica", "", 9.5)
        pdf.cell(page_w * 0.68, 8.5, f"  {_latin1_safe(label)}", border=1, fill=True)
        pdf.cell(page_w * 0.32, 8.5, f"{_latin1_safe(amount_str)}  ", border=1, fill=True, align="R")
        y += 8.5

    return y + 7


def _draw_footer(pdf: FPDF, inst: Any, extra_note: Optional[str] = None) -> None:
    margin = 14
    page_w = pdf.w - 2 * margin
    y = max(pdf.get_y() + 6, 236)
    if y > 265:
        y = 265

    if extra_note:
        pdf.set_xy(margin, y - 10)
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(71, 85, 105)
        pdf.multi_cell(page_w, 4.5, _latin1_safe(f"Notes: {extra_note[:160]}"))

    pdf.set_draw_color(203, 213, 225)
    pdf.line(margin, y, margin + page_w, y)

    sig_label = (getattr(inst, "payslip_signatory", None) or "Authorized Signatory").strip()
    footer_note = (
        getattr(inst, "payslip_footer", None)
        or "This is an official computer-generated document from the institute."
    ).strip()

    pdf.set_xy(margin, y + 4)
    pdf.set_font("Helvetica", "", 8)
    pdf.set_text_color(100, 116, 139)
    pdf.multi_cell(page_w * 0.65, 4, _latin1_safe(footer_note))

    pdf.set_xy(margin + page_w * 0.68, y + 6)
    pdf.set_font("Helvetica", "B", 8.5)
    pdf.set_text_color(15, 23, 42)
    pdf.cell(page_w * 0.32, 5, _latin1_safe(sig_label), align="R")


def build_course_receipt_pdf(inst: Any, student: Optional[Any], plan: Any, receipt: Any) -> bytes:
    """Generate a single-page A4 Course Fee Receipt / Admission Payslip PDF."""
    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=14)
    pdf.add_page()

    total_paid = round(sum(float(r.amount_paid or 0.0) for r in (plan.receipts or [])), 2)
    balance_due = max(0.0, round(float(plan.net_fee) - total_paid, 2))
    paid_full = balance_due <= 0.01

    y = _draw_institute_header(
        pdf,
        inst,
        doc_title="COURSE FEE RECEIPT",
        doc_no=receipt.receipt_no,
        doc_date=receipt.payment_date,
        status_label="PAID IN FULL" if paid_full else "PARTIAL / INSTALLMENT",
    )

    student_name = student.name if student else f"Student #{plan.student_id}"
    student_grade = (student.grade if student and student.grade else "General")
    parent_info = f"{student.parent_name or 'Parent'} ({student.parent_phone})" if student else "-"

    y = _draw_kv_grid(
        pdf,
        y,
        "STUDENT & COURSE DETAILS",
        [
            ("Student Name", student_name),
            ("Enrollment / Scanner ID", f"#{plan.student_id}"),
            ("Course / Program", plan.course_name),
            ("Class / Batch", student_grade),
            ("Parent / Guardian", parent_info),
            ("Admission No & Date", f"{plan.plan_number or '-'} ({plan.admission_date})"),
            ("Payment Method", f"{receipt.payment_method}{f' ({receipt.transaction_ref})' if receipt.transaction_ref else ''}"),
            ("Collected By", receipt.collected_by or plan.created_by or "Faculty"),
        ],
    )

    table_rows = [
        ("Total Course Fee", _fmt_rs(plan.total_fee), False),
    ]
    if float(plan.discount or 0.0) > 0:
        disc_pct = float(getattr(plan, "discount_pct", 0.0) or 0.0)
        disc_label = (
            f"Special Discount ({round(disc_pct, 2):g}%)"
            if disc_pct > 0
            else "Scholarship / Discount"
        )
        table_rows.append((disc_label, f"- {_fmt_rs(plan.discount)}", False))
    table_rows.extend([
        ("Net Payable Course Fee", _fmt_rs(plan.net_fee), False),
        ("Amount Paid (This Receipt)", _fmt_rs(receipt.amount_paid), True),
        ("Total Paid Till Date", _fmt_rs(total_paid), False),
        ("Balance Fee Remaining", _fmt_rs(balance_due), True),
    ])

    y = _draw_amount_table(pdf, y, "FEE & PAYMENT SUMMARY", table_rows)

    # Upcoming installments preview if any remain
    pending_insts = [i for i in (plan.installments or []) if i.status != "PAID"]
    if pending_insts:
        margin = 14
        page_w = pdf.w - 2 * margin
        pdf.set_xy(margin, y)
        pdf.set_font("Helvetica", "B", 9)
        pdf.set_text_color(180, 83, 9)
        pdf.cell(page_w, 5.5, "UPCOMING / REMAINING INSTALLMENT SCHEDULE")
        y += 6
        pdf.set_font("Helvetica", "", 8.5)
        pdf.set_text_color(51, 65, 85)
        for inst_row in pending_insts[:4]:
            rem = max(0.0, float(inst_row.amount) - float(inst_row.paid_amount or 0.0))
            pdf.set_xy(margin + 2, y)
            pdf.cell(
                page_w - 4,
                5,
                _latin1_safe(f"- {inst_row.title} | Due: {inst_row.due_date} | Remaining: {_fmt_rs(rem)}"),
            )
            y += 5

    _draw_footer(pdf, inst, extra_note=receipt.remarks or plan.notes)
    return bytes(pdf.output())


def build_faculty_payslip_pdf(inst: Any, payslip: Any) -> bytes:
    """Generate a single-page A4 Faculty Salary Payslip PDF."""
    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=14)
    pdf.add_page()

    y = _draw_institute_header(
        pdf,
        inst,
        doc_title="FACULTY PAYSLIP",
        doc_no=payslip.payslip_no,
        doc_date=payslip.payment_date,
        status_label=payslip.payment_status or "PAID",
    )

    y = _draw_kv_grid(
        pdf,
        y,
        "FACULTY & SALARY PERIOD DETAILS",
        [
            ("Faculty Name", payslip.teacher_name),
            ("Registered Mobile", payslip.teacher_phone),
            ("Department / Subject", payslip.teacher_subject or "Faculty"),
            ("Salary Pay Month", payslip.pay_month),
            ("Payment Method", payslip.payment_method or "Bank Transfer"),
            ("Payment Date", payslip.payment_date),
            ("Authorized By", payslip.generated_by_name or "Payroll Admin"),
            ("Payslip Reference", payslip.payslip_no),
        ],
    )

    base_val = float(payslip.base_salary or 0.0)
    hra_val = float(getattr(payslip, "hra", 0.0) or 0.0)
    allow_val = float(payslip.allowances or 0.0)
    bonus_val = float(payslip.bonus or 0.0)
    tds_val = float(getattr(payslip, "tds_deduction", 0.0) or 0.0)
    other_ded_val = float(getattr(payslip, "other_deductions", 0.0) or 0.0)
    total_ded_val = float(payslip.deductions or 0.0)
    gross = base_val + hra_val + allow_val + bonus_val

    rows = [("Basic Salary", _fmt_rs(base_val), False)]
    if hra_val > 0:
        rows.append(("HRA (House Rent Allowance)", _fmt_rs(hra_val), False))
    rows.append(("Other Allowances" if hra_val > 0 else "Allowances", _fmt_rs(allow_val), False))
    rows.append(("Bonus / Incentives", _fmt_rs(bonus_val), False))
    rows.append(("Gross Earnings", _fmt_rs(gross), False))
    if tds_val > 0 or other_ded_val > 0:
        if tds_val > 0:
            rows.append(("TDS Deduction", f"- {_fmt_rs(tds_val)}", False))
        if other_ded_val > 0:
            rows.append(("Other Deductions (PF / Leave)", f"- {_fmt_rs(other_ded_val)}", False))
        rows.append(("Total Deductions", f"- {_fmt_rs(total_ded_val)}", False))
    else:
        rows.append(("Deductions (PF / Tax / Leave)", f"- {_fmt_rs(total_ded_val)}", False))
    rows.append(("NET SALARY PAYABLE", _fmt_rs(payslip.net_pay), True))
    _draw_amount_table(pdf, y, "EARNINGS & DEDUCTIONS", rows)
    _draw_footer(pdf, inst, extra_note=payslip.notes)
    return bytes(pdf.output())
