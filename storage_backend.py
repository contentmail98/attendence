"""Supabase Storage adapter (1 GB Free Tier) with seamless PostgreSQL BYTEA fallback.

When SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_KEY) are set in
environment variables, binary uploads (images, PDFs, CSV/Excel archives, logos,
faculty ID proofs) are compressed as usual and stored inside a private Supabase
Storage bucket ("attendance-files" by default). PostgreSQL keeps only the small
`*_storage_key` reference while legacy rows still in BYTEA continue to download
transparently and can be migrated anytime via migrate_all_db_blobs().
"""

from __future__ import annotations

import logging
import os
import re
import time
from typing import Any, Dict, Optional, Tuple

import requests
from requests.adapters import HTTPAdapter

logger = logging.getLogger("StorageBackend")

DEFAULT_BUCKET = "attendance-files"
_SAFE_SEGMENT_RE = re.compile(r"[^a-zA-Z0-9._-]+")


def _clean_segment(raw: str, fallback: str = "file") -> str:
    s = _SAFE_SEGMENT_RE.sub("_", str(raw or "").strip()).strip("._")
    return s[:96] or fallback


class SupabaseStorageBackend:
    """Thread-safe REST client for Supabase Storage with Postgres fallback."""

    def __init__(self) -> None:
        self._session = requests.Session()
        self._session.mount("https://", HTTPAdapter(pool_connections=4, pool_maxsize=8))
        self._session.mount("http://", HTTPAdapter(pool_connections=2, pool_maxsize=4))
        self._bucket_checked: Optional[str] = None
        self.reload_from_env()

    def reload_from_env(self) -> None:
        self.supabase_url = (os.getenv("SUPABASE_URL") or "").strip().rstrip("/")
        self.service_key = (
            os.getenv("SUPABASE_SERVICE_ROLE_KEY")
            or os.getenv("SUPABASE_SERVICE_KEY")
            or os.getenv("SUPABASE_KEY")
            or ""
        ).strip()
        self.bucket = (os.getenv("SUPABASE_STORAGE_BUCKET") or DEFAULT_BUCKET).strip() or DEFAULT_BUCKET
        self._bucket_checked = None

    @property
    def is_enabled(self) -> bool:
        return bool(self.supabase_url and self.service_key)

    def _headers(self, extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
        # New Supabase `sb_secret_...` keys must ONLY be sent in `apikey` (passing them
        # as `Authorization: Bearer ...` causes "Invalid Compact JWS" on Storage API).
        # Legacy `eyJ...` JWT service_role keys still accept both `apikey` and `Bearer`.
        h = {"apikey": self.service_key}
        if not self.service_key.startswith("sb_"):
            h["Authorization"] = f"Bearer {self.service_key}"
        if extra:
            h.update(extra)
        return h

    def build_object_key(
        self,
        institute_code: str,
        category: str,
        identifier: Any,
        filename: str = "blob.bin",
    ) -> str:
        inst = _clean_segment(institute_code.lower(), "inst")
        cat = _clean_segment(category.lower(), "files")
        ident = _clean_segment(str(identifier), "0")
        fname = _clean_segment(filename, "file.bin")
        stamp = int(time.time() * 1000)
        return f"inst_{inst}/{cat}/{ident}_{stamp}_{fname}"

    def ensure_bucket(self) -> bool:
        if not self.is_enabled:
            return False
        if self._bucket_checked == self.bucket:
            return True
        try:
            url = f"{self.supabase_url}/storage/v1/bucket"
            res = self._session.post(
                url,
                headers=self._headers({"Content-Type": "application/json"}),
                json={"id": self.bucket, "name": self.bucket, "public": False},
                timeout=10,
            )
            if res.status_code in (200, 201, 409):
                self._bucket_checked = self.bucket
                return True
            if res.status_code == 400 and "already exists" in (res.text or "").lower():
                self._bucket_checked = self.bucket
                return True
            logger.warning("Supabase bucket check failed (%s): %s", res.status_code, (res.text or "")[:200])
        except Exception as exc:
            logger.warning("Supabase bucket check error: %s", exc)
        return False

    def store_blob(
        self,
        object_key: str,
        raw_bytes: bytes,
        content_type: str = "application/octet-stream",
    ) -> Tuple[Optional[str], bytes]:
        """Upload blob to Supabase Storage when configured; else keep raw_bytes for Postgres."""
        if not raw_bytes:
            return None, b""
        if not self.is_enabled:
            return None, raw_bytes

        try:
            self.ensure_bucket()
            url = f"{self.supabase_url}/storage/v1/object/{self.bucket}/{object_key.lstrip('/')}"
            res = self._session.post(
                url,
                headers=self._headers({
                    "Content-Type": content_type or "application/octet-stream",
                    "x-upsert": "true",
                }),
                data=raw_bytes,
                timeout=20,
            )
            if res.status_code in (200, 201):
                return object_key.lstrip("/"), b""
            logger.warning(
                "Supabase upload returned %s for %s; falling back to Postgres BYTEA: %s",
                res.status_code,
                object_key,
                (res.text or "")[:200],
            )
        except Exception as exc:
            logger.warning("Supabase upload failed for %s (%s); keeping in Postgres BYTEA.", object_key, exc)

        return None, raw_bytes

    def load_blob(
        self,
        object_key: Optional[str],
        db_bytes: Optional[bytes],
    ) -> Optional[bytes]:
        """Read blob from Supabase Storage when key is set, falling back transparently to db_bytes."""
        if object_key and self.is_enabled:
            try:
                url = f"{self.supabase_url}/storage/v1/object/{self.bucket}/{object_key.lstrip('/')}"
                res = self._session.get(url, headers=self._headers(), timeout=20)
                if res.status_code == 200 and res.content is not None:
                    return bytes(res.content)
                logger.warning("Supabase download returned %s for %s", res.status_code, object_key)
            except Exception as exc:
                logger.warning("Supabase download failed for %s: %s", object_key, exc)

        if db_bytes:
            raw = bytes(db_bytes)
            if raw:
                return raw
        return None

    def delete_blob(self, object_key: Optional[str]) -> bool:
        """Delete an offloaded object from Supabase Storage (best-effort)."""
        if not object_key or not self.is_enabled:
            return False
        try:
            url = f"{self.supabase_url}/storage/v1/object/{self.bucket}/{object_key.lstrip('/')}"
            res = self._session.delete(url, headers=self._headers(), timeout=10)
            return res.status_code in (200, 204, 404)
        except Exception as exc:
            logger.warning("Supabase delete error for %s: %s", object_key, exc)
            return False

    def stats(self) -> Dict[str, Any]:
        return {
            "mode": "supabase_storage" if self.is_enabled else "postgres_fallback",
            "bucket": self.bucket if self.is_enabled else None,
            "configured": self.is_enabled,
        }


storage = SupabaseStorageBackend()


def storage_inventory(db) -> Dict[str, Any]:
    """Count files & bytes currently residing in PostgreSQL vs offloaded to Supabase Storage."""
    from database import BulkDataArchive, Institute, Teacher, TestDocument, TimetableImage

    summary: Dict[str, Any] = {
        "backend": storage.stats(),
        "postgres_blob_bytes": 0,
        "postgres_blob_count": 0,
        "storage_offloaded_count": 0,
        "tables": {},
    }

    def _tally(name: str, rows: list, data_attr: str, key_attr: str) -> None:
        pg_cnt = 0
        pg_bytes = 0
        st_cnt = 0
        for r in rows:
            has_key = bool(getattr(r, key_attr, None))
            raw = getattr(r, data_attr, None)
            sz = len(raw) if raw else 0
            if sz > 0:
                pg_cnt += 1
                pg_bytes += sz
            if has_key:
                st_cnt += 1
        summary["postgres_blob_count"] += pg_cnt
        summary["postgres_blob_bytes"] += pg_bytes
        summary["storage_offloaded_count"] += st_cnt
        summary["tables"][name] = {
            "in_postgres": pg_cnt,
            "postgres_bytes": pg_bytes,
            "in_storage": st_cnt,
        }

    _tally("institutes_logo", db.query(Institute).all(), "logo_data", "logo_storage_key")
    _tally("teachers_id_proof", db.query(Teacher).all(), "address_doc_data", "address_doc_storage_key")
    _tally("timetable_images", db.query(TimetableImage).all(), "image_data", "image_storage_key")
    _tally("test_documents", db.query(TestDocument).all(), "file_data", "file_storage_key")
    _tally("bulk_archives", db.query(BulkDataArchive).all(), "file_data", "file_storage_key")
    return summary


def migrate_all_db_blobs(db) -> Dict[str, Any]:
    """Move all existing PostgreSQL BYTEA blobs into Supabase Storage (1 GB free bucket)."""
    from database import BulkDataArchive, Institute, Teacher, TestDocument, TimetableImage

    if not storage.is_enabled:
        return {
            "status": "skipped",
            "reason": "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not configured.",
            "migrated_count": 0,
            "bytes_freed_from_postgres": 0,
            "failed_count": 0,
        }

    inst_codes = {i.id: i.code for i in db.query(Institute).all()}
    migrated = 0
    failed = 0
    freed_bytes = 0
    details: Dict[str, int] = {}

    def _move_row(
        table_label: str,
        row: Any,
        inst_code: str,
        folder: str,
        ident: Any,
        filename: str,
        content_type: str,
        data_attr: str,
        key_attr: str,
        clear_value: Any,
    ) -> None:
        nonlocal migrated, failed, freed_bytes
        raw = getattr(row, data_attr, None)
        if not raw or len(raw) == 0:
            return
        raw_bytes = bytes(raw)
        existing_key = getattr(row, key_attr, None)
        obj_key = existing_key or storage.build_object_key(inst_code, folder, ident, filename)
        stored_key, _ = storage.store_blob(obj_key, raw_bytes, content_type=content_type)
        if stored_key:
            setattr(row, key_attr, stored_key)
            setattr(row, data_attr, clear_value)
            db.commit()
            migrated += 1
            freed_bytes += len(raw_bytes)
            details[table_label] = details.get(table_label, 0) + 1
        else:
            failed += 1

    for inst in db.query(Institute).all():
        _move_row(
            "institutes_logo",
            inst,
            inst.code,
            "logos",
            inst.id,
            "logo.webp",
            inst.logo_content_type or "image/webp",
            "logo_data",
            "logo_storage_key",
            None,
        )

    for t in db.query(Teacher).all():
        _move_row(
            "teachers_id_proof",
            t,
            inst_codes.get(t.institute_id, f"inst{t.institute_id}"),
            "faculty_docs",
            t.id,
            t.address_doc_name or "id_proof.pdf",
            "application/octet-stream",
            "address_doc_data",
            "address_doc_storage_key",
            None,
        )

    for img in db.query(TimetableImage).all():
        _move_row(
            "timetable_images",
            img,
            inst_codes.get(img.institute_id, f"inst{img.institute_id}"),
            "timetable",
            img.id,
            f"timetable_{img.id}.webp",
            img.content_type or "image/webp",
            "image_data",
            "image_storage_key",
            b"",
        )

    for doc in db.query(TestDocument).all():
        _move_row(
            "test_documents",
            doc,
            inst_codes.get(doc.institute_id, f"inst{doc.institute_id}"),
            "test_docs",
            f"{doc.test_id}_{doc.id}",
            doc.filename or "test_doc.bin",
            "application/octet-stream",
            "file_data",
            "file_storage_key",
            b"",
        )

    for arc in db.query(BulkDataArchive).all():
        _move_row(
            "bulk_archives",
            arc,
            inst_codes.get(arc.institute_id, f"inst{arc.institute_id}"),
            "bulk_vault",
            arc.id,
            arc.filename or "bulk.bin",
            "application/octet-stream",
            "file_data",
            "file_storage_key",
            b"",
        )

    return {
        "status": "ok",
        "migrated_count": migrated,
        "failed_count": failed,
        "bytes_freed_from_postgres": freed_bytes,
        "by_table": details,
        "inventory": storage_inventory(db),
    }
