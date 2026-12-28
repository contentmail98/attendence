"""Branded A4 PDF generator for Course Fee Receipts and Faculty Salary Payslips.

Uses fpdf2 + Pillow to embed the uploaded Institute Logo, Institute Name,
Address, Phone, Email, Registration/GST No., itemized breakdown, and signature block.
"""

from __future__ import annotations

import gzip
import hashlib
import io
import re
import urllib.parse
from typing import Any, Optional

from fpdf import FPDF
from PIL import Image

try:
    from pypdf import PdfReader, PdfWriter
except ImportError:  # pragma: no cover
    PdfReader = None  # type: ignore
    PdfWriter = None  # type: ignore

_STORED_GZ_MAGIC = b"GZ1!"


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


def optimize_image_to_webp(
    raw_bytes: bytes,
    max_dim: int = 1400,
    quality: int = 64,
) -> tuple[bytes, str]:
    """Convert any PNG/JPEG/WEBP image bytes into space-efficient WebP bytes."""
    with Image.open(io.BytesIO(raw_bytes)) as img:
        if img.mode not in ("RGB", "RGBA"):
            img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
        out = io.BytesIO()
        img.save(out, format="WEBP", quality=quality, method=6)
        return out.getvalue(), "image/webp"


def compress_pdf_bytes(
    raw_bytes: bytes,
    max_image_dim: int = 1300,
    image_quality: int = 52,
) -> bytes:
    """Losslessly + smartly compress a PDF (downscale embedded raster scans, deflate streams, deduplicate objects)."""
    if not raw_bytes or not raw_bytes.startswith(b"%PDF-") or PdfReader is None or PdfWriter is None:
        return raw_bytes
    try:
        reader = PdfReader(io.BytesIO(raw_bytes), strict=False)
        if getattr(reader, "is_encrypted", False):
            return raw_bytes
        writer = PdfWriter(clone_from=reader)
        for page in writer.pages:
            try:
                for img_file in getattr(page, "images", []):
                    try:
                        pil_im = img_file.image
                        orig_im_len = len(getattr(img_file, "data", b"") or b"")
                        work = pil_im.copy()
                        if work.mode in ("RGBA", "LA", "P"):
                            rgba = work.convert("RGBA")
                            bg = Image.new("RGB", rgba.size, (255, 255, 255))
                            bg.paste(rgba, mask=rgba.split()[-1])
                            work = bg
                        elif work.mode != "RGB":
                            work = work.convert("RGB")
                        work.thumbnail((max_image_dim, max_image_dim), Image.Resampling.LANCZOS)
                        cand_buf = io.BytesIO()
                        work.save(cand_buf, format="JPEG", quality=image_quality, optimize=True)
                        if orig_im_len == 0 or len(cand_buf.getvalue()) < orig_im_len:
                            img_file.replace(work, quality=image_quality)
                    except Exception:
                        continue
            except Exception:
                pass
            try:
                page.compress_content_streams()
            except Exception:
                pass
        try:
            writer.compress_identical_objects(remove_duplicates=True, remove_unreferenced=True)
        except Exception:
            pass
        out = io.BytesIO()
        writer.write(out)
        compressed = out.getvalue()
        if compressed and len(compressed) < len(raw_bytes):
            return compressed
    except Exception:
        pass
    return raw_bytes


def pack_stored_document(raw_bytes: bytes) -> bytes:
    """Wrap raw document bytes in gzip storage envelope when gzip reduces size by >4%."""
    if not raw_bytes or raw_bytes.startswith(_STORED_GZ_MAGIC):
        return raw_bytes
    try:
        gz = gzip.compress(raw_bytes, compresslevel=9)
        if len(gz) + len(_STORED_GZ_MAGIC) < int(len(raw_bytes) * 0.96):
            return _STORED_GZ_MAGIC + gz
    except Exception:
        pass
    return raw_bytes


def unpack_stored_document(stored_bytes: bytes) -> tuple[bytes, Optional[bytes]]:
    """Return (plain_bytes, precompressed_gzip_bytes_if_available)."""
    if not stored_bytes:
        return b"", None
    if stored_bytes.startswith(_STORED_GZ_MAGIC):
        gz_part = stored_bytes[len(_STORED_GZ_MAGIC):]
        try:
            return gzip.decompress(gz_part), gz_part
        except Exception:
            return stored_bytes, None
    return stored_bytes, None


def compute_doc_etag(doc_id: int, stored_bytes: bytes) -> str:
    digest = hashlib.sha256(stored_bytes[:4096]).hexdigest()[:12]
    return f'"{doc_id}-{len(stored_bytes)}-{digest}"'


def build_content_disposition(
    disposition: str,
    filename: Optional[str],
    fallback: str = "document.pdf",
) -> str:
    """Build a Latin-1 safe Content-Disposition header with RFC 5987 UTF-8 filename*."""
    raw = re.sub(r"[\r\n\"\\]+", "_", str(filename or fallback)).strip() or fallback
    ascii_only = raw.encode("ascii", errors="ignore").decode("ascii").strip()
    ascii_clean = re.sub(r"[^\x20-\x7E]+", "_", ascii_only).strip("._ ")
    if not ascii_clean or ascii_clean.startswith("."):
        ext = raw.rsplit(".", 1)[-1] if "." in raw else ""
        ext_ascii = re.sub(r"[^A-Za-z0-9]", "", ext)[:8]
        base_fb = fallback.rsplit(".", 1)[0]
        ascii_clean = f"{base_fb}.{ext_ascii}" if ext_ascii else fallback
    if ascii_clean == raw:
        return f'{disposition}; filename="{ascii_clean}"'
    utf8_encoded = urllib.parse.quote(raw, safe="")
    return f"{disposition}; filename=\"{ascii_clean}\"; filename*=UTF-8''{utf8_encoded}"


def compress_bulk_upload(
    raw_bytes: bytes,
    mime: str,
    filename: str,
) -> tuple[bytes, str, str, str]:
    """Aggressively compress Excel/CSV, PDF, or photo bulk uploads for minimal DB & bandwidth use.

    Returns (stored_bytes, out_mime, out_filename, file_kind).
    """
    low_mime = (mime or "").lower()
    low_name = (filename or "").lower()

    if low_mime.startswith("image/") or low_name.endswith((".jpg", ".jpeg", ".png", ".webp")):
        out_bytes = raw_bytes
        out_mime = mime or "image/webp"
        out_name = filename or "bulk_image.webp"
        try:
            opt_b, opt_m = optimize_image_to_webp(raw_bytes, max_dim=1200, quality=58)
            if len(opt_b) < len(raw_bytes):
                out_bytes = opt_b
                out_mime = opt_m
                base = out_name.rsplit(".", 1)[0] if "." in out_name else out_name
                out_name = f"{base}.webp"
        except Exception:
            pass
        return pack_stored_document(out_bytes), out_mime, out_name, "IMAGE"

    if low_mime == "application/pdf" or low_name.endswith(".pdf"):
        opt_pdf = compress_pdf_bytes(raw_bytes, max_image_dim=1200, image_quality=48)
        return pack_stored_document(opt_pdf), "application/pdf", filename or "bulk_data.pdf", "PDF"

    # Excel (.xlsx/.xls) or CSV bulk sheet: pack with max level-9 gzip envelope when smaller
    out_mime = mime or (
        "text/csv"
        if low_name.endswith(".csv")
        else "application/vnd.ms-excel"
        if low_name.endswith(".xls")
        else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    return pack_stored_document(raw_bytes), out_mime, filename or "bulk_data.xlsx", "EXCEL"


def build_batch_cumulative_excel(
    inst_name: str,
    batch_label: str,
    rows: list[dict[str, Any]],
    tests_meta: list[dict[str, Any]],
    generated_at_str: str,
) -> bytes:
    """Compile batch-wise student cumulative test performance into a formatted .xlsx workbook."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    wb = Workbook()
    ws = wb.active
    safe_sheet = re.sub(r"[\\/*?:\[\]]+", "_", f"Batch {batch_label}")[:31] or "Cumulative"
    ws.title = safe_sheet

    header_fill = PatternFill("solid", fgColor="3730A3")
    sub_fill = PatternFill("solid", fgColor="EEF2FF")
    stripe_fill = PatternFill("solid", fgColor="F8FAFC")
    summary_fill = PatternFill("solid", fgColor="ECFDF5")
    thin_border = Border(
        left=Side(style="thin", color="CBD5E1"),
        right=Side(style="thin", color="CBD5E1"),
        top=Side(style="thin", color="CBD5E1"),
        bottom=Side(style="thin", color="CBD5E1"),
    )

    test_cols = []
    for t in tests_meta:
        test_cols.append(f"{t['name']} (/{t['max_marks']})")
    headers = (
        ["Rank", "Student ID", "Student Name", "Batch / Class"]
        + test_cols
        + ["Tests Given", "Total Scored", "Max Marks", "Overall %", "Best %", "Growth vs T1 (%)"]
    )
    total_cols = len(headers)

    # Title banner
    ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=total_cols)
    ws.cell(1, 1, f"{inst_name} — Cumulative Test Score Compilation ({batch_label})").font = Font(
        name="Calibri", size=14, bold=True, color="1E1B4B"
    )
    ws.cell(1, 1).fill = sub_fill
    ws.cell(1, 1).alignment = Alignment(horizontal="left", vertical="center")
    ws.row_dimensions[1].height = 28

    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=total_cols)
    ws.cell(
        2,
        1,
        f"Batch: {batch_label} | Students: {len(rows)} | Compiled Tests: {len(tests_meta)} | Generated: {generated_at_str} IST",
    ).font = Font(name="Calibri", size=10, color="475569")
    ws.row_dimensions[2].height = 18

    # Header row
    hdr_row = 4
    ws.row_dimensions[hdr_row].height = 24
    for col_idx, h_text in enumerate(headers, start=1):
        cell = ws.cell(hdr_row, col_idx, h_text)
        cell.font = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center" if col_idx not in (2, 3, 4) else "left", vertical="center", wrap_text=True)
        cell.border = thin_border

    ws.freeze_panes = f"E{hdr_row + 1}"

    for r_offset, row_data in enumerate(rows):
        r_idx = hdr_row + 1 + r_offset
        vals = [
            row_data["rank"],
            row_data["student_id"],
            row_data["student_name"],
            row_data.get("grade") or batch_label,
        ]
        score_map = row_data.get("scores_by_test", {})
        for t in tests_meta:
            t_entry = score_map.get(str(t["id"]))
            vals.append(t_entry["marks_obtained"] if t_entry is not None else "-")
        vals.extend([
            f"{row_data['tests_taken']}/{len(tests_meta)}",
            row_data["total_obtained"],
            row_data["total_max"],
            row_data["overall_pct"],
            row_data["best_pct"],
            row_data["growth_pct"],
        ])

        for col_idx, val in enumerate(vals, start=1):
            c = ws.cell(r_idx, col_idx, val)
            c.border = thin_border
            c.font = Font(name="Calibri", size=10, bold=(col_idx in (1, 3, total_cols - 2)))
            c.alignment = Alignment(horizontal="center" if col_idx not in (2, 3, 4) else "left", vertical="center")
            if r_offset % 2 == 1:
                c.fill = stripe_fill
            if col_idx == total_cols - 2 and isinstance(val, (int, float)):
                c.number_format = "0.0"
            elif col_idx == total_cols and isinstance(val, (int, float)):
                c.number_format = "+0.0;-0.0;0.0"

    # Batch averages footer row
    if rows:
        foot_r = hdr_row + 1 + len(rows)
        ws.cell(foot_r, 3, "Batch Average").font = Font(name="Calibri", size=10, bold=True, color="065F46")
        avg_overall = round(sum(float(r["overall_pct"]) for r in rows) / len(rows), 1)
        ws.cell(foot_r, total_cols - 2, avg_overall).number_format = "0.0"
        for ci in range(1, total_cols + 1):
            fc = ws.cell(foot_r, ci)
            fc.fill = summary_fill
            fc.border = thin_border
            if ci >= total_cols - 3:
                fc.font = Font(name="Calibri", size=10, bold=True, color="065F46")
                fc.alignment = Alignment(horizontal="center", vertical="center")

    # Sheet 2: Test metadata summary
    ws2 = wb.create_sheet("Compiled Tests")
    ws2_headers = ["Test ID", "Date", "Test Title", "Subject", "Batch", "Max Marks", "Students Graded", "Batch Avg %"]
    for ci, ht in enumerate(ws2_headers, start=1):
        c = ws2.cell(1, ci, ht)
        c.font = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
        c.fill = header_fill
        c.border = thin_border
    for ti, tm in enumerate(tests_meta, start=2):
        for ci, v in enumerate([
            tm["id"], tm["test_date"] or "-", tm["name"], tm["subject"], tm["grade"], tm["max_marks"], tm["graded_count"], tm["avg_pct"]
        ], start=1):
            c = ws2.cell(ti, ci, v)
            c.border = thin_border

    for sheet in (ws, ws2):
        for col in sheet.columns:
            col_letter = get_column_letter(col[0].column)
            max_len = 0
            for cell in col:
                if cell.row == 1 and sheet is ws:
                    continue
                if cell.row == 2 and sheet is ws:
                    continue
                txt = str(cell.value or "")
                max_len = max(max_len, len(txt))
            sheet.column_dimensions[col_letter].width = min(38, max(10, max_len + 4))

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def normalize_logo_upload(raw_bytes: bytes) -> tuple[bytes, str]:
    """Validate and optimize an uploaded institute logo up to 480x480 compressed WebP."""
    if not raw_bytes or len(raw_bytes) > 5 * 1024 * 1024:
        raise ValueError("Logo image must be between 1 byte and 5 MB.")
    try:
        return optimize_image_to_webp(raw_bytes, max_dim=480, quality=86)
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
    from storage_backend import storage as _storage
    raw_logo = _storage.load_blob(getattr(inst, "logo_storage_key", None), getattr(inst, "logo_data", None))
    logo_stream = _prepare_logo_image(raw_logo)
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
