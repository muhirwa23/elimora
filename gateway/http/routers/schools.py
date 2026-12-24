"""Elimora schools, classes, invites, roster and consent — /api/v1/..."""

from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from data.database import get_db
from data.models import User
from gateway.http.dependencies import get_current_user
from gateway.http.routers._elimora_errors import domain_errors
from learning.classrooms.service import ClassroomService, role_of

router = APIRouter(tags=["elimora-schools"])


@router.get("/elimora/config")
def public_config():
    """What the sign-in page needs to know, without signing in."""
    import os

    from data.database import is_persistent_database

    return {
        "self_serve": os.getenv("ELIMORA_SELF_SERVE", "off").strip().lower()
        in ("on", "1", "true"),
        "persistent": is_persistent_database(),
    }


def _svc(db: Session = Depends(get_db)) -> ClassroomService:
    return ClassroomService(db)


class SchoolIn(BaseModel):
    name: str = Field(min_length=2, max_length=255)
    kind: str = "secondary"


class AdminInviteIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)


class ClassIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    subject: str = Field(default="", max_length=120)
    level: str = Field(default="", max_length=60)


class InviteIn(BaseModel):
    role: str
    class_id: Optional[str] = None
    email: Optional[str] = None
    needs_consent: bool = False


class JoinIn(BaseModel):
    invite: str


class ConsentIn(BaseModel):
    student_id: str
    parent_name: str = Field(min_length=2, max_length=255)
    parent_contact: str = Field(min_length=3, max_length=255)
    method: str = Field(min_length=2, max_length=60)
    note: Optional[str] = Field(default=None, max_length=500)


def _invite_out(inv) -> dict:
    return {
        "invite": inv.id,
        "role": inv.role,
        "class_id": inv.class_id,
        "email": inv.email,
        "expires_at": inv.expires_at.isoformat(),
    }


@router.get("/me")
def me(user: User = Depends(get_current_user), svc: ClassroomService = Depends(_svc)):
    school = None
    if user.school_id:
        with domain_errors():
            school = svc.get_school(user).to_dict()
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": role_of(user),
        "school": school,
        "needs_consent": bool(user.needs_consent),
        "consent_ok": svc.has_consent(user),
    }


@router.post("/schools")
def create_school(
    body: SchoolIn,
    user: User = Depends(get_current_user),
    svc: ClassroomService = Depends(_svc),
):
    with domain_errors():
        return svc.create_school(user, body.name, body.kind).to_dict()


@router.post("/schools/{school_id}/admin-invites")
def school_admin_invite(
    school_id: str,
    body: AdminInviteIn,
    user: User = Depends(get_current_user),
    svc: ClassroomService = Depends(_svc),
):
    with domain_errors():
        return _invite_out(svc.create_school_admin_invite(user, school_id, body.email))


@router.get("/classes")
def list_classes(
    user: User = Depends(get_current_user), svc: ClassroomService = Depends(_svc)
):
    return [{**c.to_dict(), "my_role": r} for c, r in svc.list_classes(user)]


@router.post("/classes")
def create_class(
    body: ClassIn,
    user: User = Depends(get_current_user),
    svc: ClassroomService = Depends(_svc),
):
    with domain_errors():
        return svc.create_class(user, body.name, body.subject, body.level).to_dict()


@router.get("/classes/{class_id}")
def get_class(
    class_id: str,
    user: User = Depends(get_current_user),
    svc: ClassroomService = Depends(_svc),
):
    with domain_errors():
        cls, role = svc.access(user, class_id)
        return {**cls.to_dict(), "my_role": role}


@router.get("/classes/{class_id}/roster")
def roster(
    class_id: str,
    user: User = Depends(get_current_user),
    svc: ClassroomService = Depends(_svc),
):
    with domain_errors():
        return svc.roster(user, class_id)


@router.post("/invites")
def create_invite(
    body: InviteIn,
    user: User = Depends(get_current_user),
    svc: ClassroomService = Depends(_svc),
):
    with domain_errors():
        return _invite_out(
            svc.create_invite(
                user, body.role, body.class_id, body.email, body.needs_consent
            )
        )


@router.post("/invites/join")
def join(
    body: JoinIn,
    user: User = Depends(get_current_user),
    svc: ClassroomService = Depends(_svc),
):
    with domain_errors():
        return svc.join_class(user, body.invite).to_dict()


@router.post("/consents")
def record_consent(
    body: ConsentIn,
    user: User = Depends(get_current_user),
    svc: ClassroomService = Depends(_svc),
):
    with domain_errors():
        rec = svc.record_consent(
            user,
            body.student_id,
            body.parent_name,
            body.parent_contact,
            body.method,
            body.note,
        )
        return {
            "id": rec.id,
            "student_id": rec.student_id,
            "given_at": rec.given_at.isoformat(),
        }
