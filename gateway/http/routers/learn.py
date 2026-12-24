"""Elimora materials, tutor, practice and dashboard — /api/v1/classes/{id}/..."""

import os
from typing import Optional
from urllib.parse import quote

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ai.tutor.service import TutorService
from config import settings
from content.materials.service import MaterialsService
from data.database import get_db
from data.models import User
from gateway.http.dependencies import get_current_user
from gateway.http.routers._elimora_errors import domain_errors
from learning.practice.service import PracticeService

router = APIRouter(tags=["elimora-learning"])

_MEDIA = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8",
}


def _materials(db: Session = Depends(get_db)) -> MaterialsService:
    return MaterialsService(db)


def _tutor(db: Session = Depends(get_db)) -> TutorService:
    return TutorService(db)


def _practice(db: Session = Depends(get_db)) -> PracticeService:
    return PracticeService(db)


# ── Materials ────────────────────────────────────────────────────────────────


@router.post("/classes/{class_id}/materials")
async def upload_material(
    class_id: str,
    request: Request,
    file: UploadFile = File(...),
    title: Optional[str] = Form(default=None),
    user: User = Depends(get_current_user),
    svc: MaterialsService = Depends(_materials),
):
    max_bytes = settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024
    raw_cl = request.headers.get("content-length")
    if raw_cl and raw_cl.isdigit() and int(raw_cl) > max_bytes + 1024 * 64:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "File too large")
    contents = await file.read(max_bytes + 1)
    if len(contents) > max_bytes:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "File too large")
    with domain_errors():
        mat = svc.upload(
            user, class_id, file.filename or "", file.content_type, contents, title
        )
    mat = await run_in_threadpool(svc.process, mat.id)
    if (
        mat.status == "ready"
    ):  # build the class search index now, not on the first question
        await run_in_threadpool(
            TutorService(svc.db).class_index, mat.class_id, mat.school_id
        )
    return mat.to_dict()


@router.get("/classes/{class_id}/materials")
def list_materials(
    class_id: str,
    user: User = Depends(get_current_user),
    svc: MaterialsService = Depends(_materials),
):
    with domain_errors():
        return [m.to_dict() for m in svc.list(user, class_id)]


@router.get("/materials/{material_id}/pages/{page}")
def material_page(
    material_id: str,
    page: int,
    user: User = Depends(get_current_user),
    svc: MaterialsService = Depends(_materials),
):
    with domain_errors():
        return svc.page_text(user, material_id, page)


@router.get("/materials/{material_id}/file")
def material_file(
    material_id: str,
    user: User = Depends(get_current_user),
    svc: MaterialsService = Depends(_materials),
):
    with domain_errors():
        mat = svc.get(user, material_id)
    # Never trust the uploader's content type: a file served as text/html from
    # our origin could run scripts. Map by extension, and only PDFs open inline.
    ext = os.path.splitext(mat.path)[1].lower()
    media = _MEDIA.get(ext, "application/octet-stream")
    try:
        data = svc.read_bytes(mat)
    except OSError:
        raise HTTPException(
            status_code=404, detail="The original file is no longer available"
        )
    disposition = "inline" if ext == ".pdf" else "attachment"
    return Response(
        content=data,
        media_type=media,
        headers={
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(mat.filename)}",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox",
        },
    )


@router.delete("/materials/{material_id}")
def delete_material(
    material_id: str,
    user: User = Depends(get_current_user),
    svc: MaterialsService = Depends(_materials),
):
    with domain_errors():
        svc.delete(user, material_id)
    return {"deleted": True}


# ── Tutor ────────────────────────────────────────────────────────────────────


class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=500)


class FlagIn(BaseModel):
    note: str = Field(default="", max_length=500)


@router.post("/classes/{class_id}/tutor/ask")
async def ask(
    class_id: str,
    body: AskIn,
    user: User = Depends(get_current_user),
    svc: TutorService = Depends(_tutor),
):
    with domain_errors():
        turn, event_id = await svc.ask(user, class_id, body.question)
    return {"event_id": event_id, "turn": turn.model_dump()}


@router.post("/classes/{class_id}/tutor/examples/{key_id}")
def teach_example(
    class_id: str,
    key_id: str,
    user: User = Depends(get_current_user),
    svc: TutorService = Depends(_tutor),
):
    with domain_errors():
        turn, event_id = svc.teach_example(user, class_id, key_id)
    return {"event_id": event_id, "turn": turn.model_dump()}


@router.post("/tutor/events/{event_id}/flag")
def flag(
    event_id: str,
    body: FlagIn,
    user: User = Depends(get_current_user),
    svc: TutorService = Depends(_tutor),
):
    with domain_errors():
        svc.flag(user, event_id, body.note)
    return {"flagged": True}


# ── Answer keys and questions (teacher) ──────────────────────────────────────


class AnswerKeyIn(BaseModel):
    topic: str = Field(min_length=1, max_length=255)
    problem: str = Field(min_length=1, max_length=2000)
    steps: list[str] = Field(min_length=1, max_length=18)
    final_answer: str = Field(min_length=1, max_length=500)


class QuestionIn(BaseModel):
    topic: str = ""
    prompt: str = Field(min_length=3, max_length=1000)
    choices: list[str]
    answer_index: int
    explanation: Optional[str] = None


class ReviewIn(BaseModel):
    status: str
    prompt: Optional[str] = None
    topic: Optional[str] = None
    explanation: Optional[str] = None
    choices: Optional[list[str]] = None
    answer_index: Optional[int] = None


class AnswerIn(BaseModel):
    chosen_index: int


@router.post("/classes/{class_id}/answer-keys")
def add_answer_key(
    class_id: str,
    body: AnswerKeyIn,
    user: User = Depends(get_current_user),
    svc: PracticeService = Depends(_practice),
):
    with domain_errors():
        return svc.add_answer_key(
            user, class_id, body.topic, body.problem, body.steps, body.final_answer
        ).to_dict()


@router.get("/classes/{class_id}/answer-keys")
def list_answer_keys(
    class_id: str,
    user: User = Depends(get_current_user),
    svc: PracticeService = Depends(_practice),
):
    with domain_errors():
        return [k.to_dict() for k in svc.list_answer_keys(user, class_id)]


@router.post("/classes/{class_id}/questions/generate")
def generate_questions(
    class_id: str,
    user: User = Depends(get_current_user),
    svc: PracticeService = Depends(_practice),
    tutor: TutorService = Depends(_tutor),
):
    with domain_errors():
        cls, _ = svc.classes.access(user, class_id, need="teacher")
        made = svc.generate_drafts(
            user, class_id, tutor.passage_refs(cls.id, cls.school_id)
        )
    return {"created": len(made), "questions": [q.to_dict() for q in made]}


@router.post("/classes/{class_id}/questions")
def add_question(
    class_id: str,
    body: QuestionIn,
    user: User = Depends(get_current_user),
    svc: PracticeService = Depends(_practice),
):
    with domain_errors():
        return svc.add_question(
            user,
            class_id,
            body.topic,
            body.prompt,
            body.choices,
            body.answer_index,
            body.explanation,
        ).to_dict()


@router.get("/classes/{class_id}/questions")
def list_questions(
    class_id: str,
    status: Optional[str] = None,
    user: User = Depends(get_current_user),
    svc: PracticeService = Depends(_practice),
):
    with domain_errors():
        return [q.to_dict() for q in svc.list_questions(user, class_id, status)]


@router.patch("/questions/{question_id}")
def review_question(
    question_id: str,
    body: ReviewIn,
    user: User = Depends(get_current_user),
    svc: PracticeService = Depends(_practice),
):
    with domain_errors():
        return svc.review_question(
            user, question_id, body.status, body.model_dump(exclude={"status"})
        ).to_dict()


# ── Student practice, mastery, dashboard ─────────────────────────────────────


@router.get("/classes/{class_id}/practice/today")
def today(
    class_id: str,
    user: User = Depends(get_current_user),
    svc: PracticeService = Depends(_practice),
):
    with domain_errors():
        return [q.to_dict(with_answer=False) for q in svc.daily_review(user, class_id)]


@router.post("/questions/{question_id}/answer")
def answer(
    question_id: str,
    body: AnswerIn,
    user: User = Depends(get_current_user),
    svc: PracticeService = Depends(_practice),
):
    with domain_errors():
        return svc.answer(user, question_id, body.chosen_index)


@router.get("/classes/{class_id}/mastery")
def mastery(
    class_id: str,
    student_id: Optional[str] = None,
    user: User = Depends(get_current_user),
    svc: PracticeService = Depends(_practice),
):
    with domain_errors():
        return svc.mastery(user, class_id, student_id)


@router.get("/classes/{class_id}/dashboard")
def dashboard(
    class_id: str,
    user: User = Depends(get_current_user),
    svc: PracticeService = Depends(_practice),
):
    with domain_errors():
        return svc.dashboard(user, class_id)
