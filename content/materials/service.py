"""Teacher uploads -> pages -> passages, scoped to one class.

Processing runs inside the upload request (in a worker thread). Text
extraction and BM25 indexing need no model, so a 50-page PDF takes about a
second (see docs/elimora/release1.md for the measurement). Materials left in
``processing`` by a crash are retried at startup by ``retry_unfinished``.
"""

from __future__ import annotations

import os
import re
import uuid
from typing import Optional

from sqlalchemy.orm import Session

from common.exceptions import NotFoundError, ValidationError
from content.materials.chunking import chunk_pages
from content.materials.extraction import (
    SUPPORTED_EXTENSIONS,
    ExtractionError,
    extract_pages,
)
from data.models import Material, MaterialFile, Passage, User
from learning.classrooms.service import ClassroomService


def _safe_ext(filename: str) -> str:
    m = re.search(r"(\.[A-Za-z0-9]{1,5})$", filename or "")
    return m.group(1).lower() if m else ""


class MaterialsService:
    def __init__(self, session: Session):
        self.db = session
        self.classes = ClassroomService(session)

    def upload(
        self,
        actor: User,
        class_id: str,
        filename: str,
        content_type: Optional[str],
        contents: bytes,
        title: Optional[str] = None,
    ) -> Material:
        cls, _ = self.classes.access(actor, class_id, need="teacher")
        ext = _safe_ext(filename)
        if ext not in SUPPORTED_EXTENSIONS:
            raise ValidationError(
                "Upload a PDF, Word (.docx), PowerPoint (.pptx) or text file", "file"
            )
        if not contents:
            raise ValidationError("The file is empty", "file")
        mid = str(uuid.uuid4())
        # The file is kept in the database ("db:" path), so it survives on hosts
        # without a lasting disk. Older rows may still point at a disk path.
        path = f"db:{mid}{ext}"
        default_title = (
            re.sub(r"\.[A-Za-z0-9]+$", "", os.path.basename(filename)) or "Material"
        )
        mat = Material(
            id=mid,
            school_id=cls.school_id,
            class_id=cls.id,
            uploader_id=actor.id,
            title=(title or default_title).strip()[:255],
            filename=os.path.basename(filename)[:255],
            content_type=content_type,
            size=len(contents),
            path=path,
            status="processing",
        )
        self.db.add(mat)
        self.db.flush()
        self.db.add(MaterialFile(material_id=mid, data=contents))
        self.db.commit()
        return mat

    def read_bytes(self, mat: Material) -> bytes:
        """The original upload, from the database or (older rows) from disk."""
        if mat.path.startswith("db:"):
            row = self.db.get(MaterialFile, mat.id)
            if row is None:
                raise OSError("The uploaded file is missing.")
            return bytes(row.data)
        with open(mat.path, "rb") as fh:
            return fh.read()

    def process(self, material_id: str) -> Material:
        """Extract and index a material. Never raises for bad files: marks failed."""
        mat = self.db.get(Material, material_id)
        if mat is None:
            raise NotFoundError("Material", material_id)
        self.db.query(Passage).filter(Passage.material_id == mat.id).delete()
        try:
            pages = extract_pages(mat.filename, self.read_bytes(mat))
            passages = chunk_pages(pages)
            if not passages:
                raise ExtractionError("No usable text found in the file.")
            for p in passages:
                self.db.add(
                    Passage(
                        id=str(uuid.uuid4()),
                        school_id=mat.school_id,
                        class_id=mat.class_id,
                        material_id=mat.id,
                        page=p.page,
                        ordinal=p.ordinal,
                        heading=p.heading[:255],
                        text=p.text,
                    )
                )
            mat.status, mat.error = "ready", None
            mat.pages, mat.passages_count = len(pages), len(passages)
        except (ExtractionError, OSError) as exc:
            self.db.rollback()
            mat = self.db.get(Material, material_id)
            mat.status, mat.error = "failed", str(exc)[:500]
        self.db.commit()
        return mat

    def retry_unfinished(self) -> int:
        ids = [
            m.id
            for m in self.db.query(Material.id).filter(Material.status == "processing")
        ]
        for mid in ids:
            self.process(mid)
        return len(ids)

    def list(self, actor: User, class_id: str) -> list[Material]:
        cls, _ = self.classes.access(actor, class_id)
        return (
            self.db.query(Material)
            .filter(Material.class_id == cls.id, Material.school_id == cls.school_id)
            .order_by(Material.created_at.desc())
            .all()
        )

    def get(self, actor: User, material_id: str) -> Material:
        mat = (
            self.db.query(Material)
            .filter(Material.id == material_id, Material.school_id == actor.school_id)
            .first()
            if actor.school_id
            else None
        )
        if mat is None:
            raise NotFoundError("Material", material_id)
        self.classes.access(actor, mat.class_id)
        return mat

    def page_text(self, actor: User, material_id: str, page: int) -> dict:
        mat = self.get(actor, material_id)
        rows = (
            self.db.query(Passage)
            .filter(Passage.material_id == mat.id, Passage.page == page)
            .order_by(Passage.ordinal)
            .all()
        )
        if not rows:
            raise NotFoundError("Page", str(page))
        return {
            "material_id": mat.id,
            "title": mat.title,
            "page": page,
            "pages": mat.pages,
            "passages": [
                {"id": r.id, "heading": r.heading, "text": r.text} for r in rows
            ],
        }

    def delete(self, actor: User, material_id: str) -> None:
        mat = self.get(actor, material_id)
        self.classes.access(actor, mat.class_id, need="teacher")
        self.db.query(Passage).filter(Passage.material_id == mat.id).delete()
        self.db.query(MaterialFile).filter(MaterialFile.material_id == mat.id).delete()
        path = mat.path
        self.db.delete(mat)
        self.db.commit()
        if path and not path.startswith("db:") and os.path.isfile(path):
            os.remove(path)

    def class_passages(self, class_id: str, school_id: str) -> list[Passage]:
        """All passages of ready materials in one class. Callers check access first."""
        return (
            self.db.query(Passage)
            .join(Material, Material.id == Passage.material_id)
            .filter(
                Passage.class_id == class_id,
                Passage.school_id == school_id,
                Material.status == "ready",
            )
            .all()
        )
